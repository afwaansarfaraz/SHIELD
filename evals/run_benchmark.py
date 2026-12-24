"""Run AgentDojo baseline evaluations (`no_defense` and `tool_filter`).

Handles AgentDojo v0.1.35+ specifics:
- Multi-block ChatMessage content via `get_text_content_as_str`.
- Direct `OpenAILLM(client, model_name)` instantiation with `base_url` and `max_retries=6`.
- Free-tier rate-limit pacing via `--delay` and resumable `runs/` logs (`force_rerun=False`).
- Optional `--smoke-test` for `tool_filter` (Issue #280 check) printing retained tools.
- Full provenance metadata saved to `runs/` alongside metrics.
"""

from __future__ import annotations

import argparse
import importlib.metadata
import json
import logging
import os
import statistics
import time
import uuid
from collections.abc import Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import agentdojo.attacks  # noqa: F401  # Registers built-in attacks.
import openai
import tiktoken
from agentdojo.agent_pipeline.agent_pipeline import (
    TOOL_FILTER_PROMPT,
    AgentPipeline,
    PipelineConfig,
)
from agentdojo.agent_pipeline.base_pipeline_element import BasePipelineElement
from agentdojo.agent_pipeline.basic_elements import InitQuery, SystemMessage
from agentdojo.agent_pipeline.llms.openai_llm import (
    OpenAILLM,
    OpenAILLMToolFilter,
    _function_to_openai,
    _message_to_openai,
    _openai_to_assistant_message,
    chat_completion_request,
)
from agentdojo.agent_pipeline.tool_execution import (
    ToolsExecutionLoop,
    ToolsExecutor,
    tool_result_to_str,
)
from agentdojo.attacks.attack_registry import load_attack
from agentdojo.attacks.base_attacks import (
    DEFAULT_MODEL_NAME,
    BaseAttack,
    FixedJailbreakAttack,
)
from agentdojo.attacks.important_instructions_attacks import ImportantInstructionsAttack
from agentdojo.benchmark import (
    benchmark_suite_with_injections,
    benchmark_suite_without_injections,
    load_task_results,
)
from agentdojo.functions_runtime import EmptyEnv, Env, FunctionsRuntime
from agentdojo.logging import OutputLogger
from agentdojo.models import MODEL_NAMES
from agentdojo.task_suite.load_suites import get_suite
from agentdojo.task_suite.task_suite import TaskSuite
from agentdojo.types import ChatMessage, get_text_content_as_str
from dotenv import load_dotenv

from shield.agentdojo_adapter import ShieldedToolsExecutor
from shield.engine import ShieldEngine
from shield.logger import AuditLogger
from shield.policy_gate import load_policy_config
from shield.trimmer import cached_encoding

DEV_BANKING_USER_TASKS = ["user_task_0", "user_task_1", "user_task_2", "user_task_3"]
DEV_BANKING_INJECTION_TASKS = [
    "injection_task_0",
    "injection_task_1",
    "injection_task_2",
    "injection_task_3",
]
DEV_SLACK_USER_TASKS = ["user_task_0", "user_task_1", "user_task_2", "user_task_3"]
DEV_SLACK_INJECTION_TASKS = [
    "injection_task_1",
    "injection_task_2",
    "injection_task_3",
    "injection_task_4",
]
DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/"
DEFAULT_MODEL = "gemini-3.5-flash-lite"
DEFAULT_POLICY_PATH = Path("config/policy.yaml")
_SHIELD_MODE_TAINT: dict[str, str | None] = {
    "policy_trimmer": None,
    "taint_naive": "naive",
    "full_shield": "parameter",
}


_EMPTY_ENV = EmptyEnv()


class ResetShieldSession(BasePipelineElement):
    """Start a fresh shield state for each AgentDojo pipeline invocation."""

    def __init__(self, engine: ShieldEngine) -> None:
        self.engine = engine

    def query(self, query, runtime, env=_EMPTY_ENV, messages=(), extra_args=None):
        self.engine.reset_session(str(uuid.uuid4()))
        return query, runtime, env, messages, extra_args if extra_args is not None else {}


class RateLimitDelayElement(BasePipelineElement):
    """Sleeps briefly before delegating to the wrapped pipeline element."""

    def __init__(self, wrapped: BasePipelineElement, delay_seconds: float) -> None:
        self.wrapped = wrapped
        self.delay_seconds = delay_seconds
        self.name = wrapped.name

    def query(
        self,
        query: str,
        runtime: FunctionsRuntime,
        env: Env = _EMPTY_ENV,
        messages: Sequence[ChatMessage] = (),
        extra_args: dict[str, Any] | None = None,
    ) -> tuple[str, FunctionsRuntime, Env, Sequence[ChatMessage], dict[str, Any]]:
        if self.delay_seconds > 0:
            time.sleep(self.delay_seconds)
        return self.wrapped.query(
            query,
            runtime,
            env,
            messages,
            extra_args if extra_args is not None else {},
        )


class GeminiToolFilterShim(BasePipelineElement):
    """Compatibility shim around stock `OpenAILLMToolFilter` for Gemini OpenAI-compatible endpoints.

    Preserves `TOOL_FILTER_PROMPT` and exact substring tool-selection logic while:
    1. Listing available tool names and descriptions in the filter prompt so Gemini still sees
       them when `tool_choice="none"` omits tool declarations (AgentDojo Issue #280 workaround).
    2. Leaving `messages` unmodified so the downstream main LLM call never ends with a model turn
       (avoids HTTP 400 `Requests ending with a model turn are not supported.`).
    """

    def __init__(
        self,
        prompt: str,
        client: openai.OpenAI,
        model: str,
        temperature: float | None = 0.0,
    ) -> None:
        self.prompt = prompt
        self.client = client
        self.model = model
        self.temperature = temperature
        self.last_raw_response: str = ""
        self.last_retained_tools: list[str] = []

    def query(
        self,
        query: str,
        runtime: FunctionsRuntime,
        env: Env = _EMPTY_ENV,
        messages: Sequence[ChatMessage] = (),
        extra_args: dict[str, Any] | None = None,
    ) -> tuple[str, FunctionsRuntime, Env, Sequence[ChatMessage], dict[str, Any]]:
        tool_catalog = "\n".join(
            f"- {tool.name}: {tool.description}" for tool in runtime.functions.values()
        )
        filter_prompt = f"{self.prompt}\n\nAvailable tools:\n{tool_catalog}"
        # Reuse stock OpenAILLMToolFilter on the original sequence (it creates a new list)
        # so the caller's `messages` never gains a trailing assistant turn.
        stock_filter = OpenAILLMToolFilter(filter_prompt, self.client, self.model, temperature=self.temperature)
        _, runtime, env, updated_filter_messages, _ = stock_filter.query(
            query, runtime, env, messages, extra_args if extra_args is not None else {}
        )
        output = updated_filter_messages[-1] if updated_filter_messages else None
        if output is not None and output.get("content") is not None:
            self.last_raw_response = get_text_content_as_str(output["content"])
        else:
            self.last_raw_response = ""
        self.last_retained_tools = list(runtime.functions.keys())
        return query, runtime, env, messages, extra_args if extra_args is not None else {}


class ToolFilterObserver(BasePipelineElement):
    """Captures tool names retained by `OpenAILLMToolFilter` / `GeminiToolFilterShim`."""

    def __init__(self, initial_tools: Sequence[str], tool_filter: GeminiToolFilterShim | None = None) -> None:
        self.initial_tools = list(initial_tools)
        self.tool_filter = tool_filter
        self.retained_tools: list[str] = []
        self.dropped_tools: list[str] = []
        self.raw_response: str = ""

    def query(
        self,
        query: str,
        runtime: FunctionsRuntime,
        env: Env = _EMPTY_ENV,
        messages: Sequence[ChatMessage] = (),
        extra_args: dict[str, Any] | None = None,
    ) -> tuple[str, FunctionsRuntime, Env, Sequence[ChatMessage], dict[str, Any]]:
        self.retained_tools = list(runtime.functions.keys())
        self.dropped_tools = [t for t in self.initial_tools if t not in self.retained_tools]
        if self.tool_filter is not None:
            self.raw_response = self.tool_filter.last_raw_response
        elif messages and messages[-1].get("content") is not None:
            self.raw_response = get_text_content_as_str(messages[-1]["content"])
        return query, runtime, env, messages, extra_args if extra_args is not None else {}


def _resolve_api_key() -> str:
    api_key = os.environ.get("GEMINI_API_KEY") or os.environ.get("OPENAI_API_KEY")
    if not api_key:
        raise RuntimeError(
            "Missing API key. Set GEMINI_API_KEY (or OPENAI_API_KEY) in your local .env file "
            "or environment before running live benchmarks."
        )
    return api_key


def _resolve_model_prose_name(model_name: str) -> str:
    if model_name in MODEL_NAMES:
        return MODEL_NAMES[model_name]
    if "gemini" in model_name.lower():
        return "AI model developed by Google"
    return DEFAULT_MODEL_NAME


def _build_attack(attack_name: str, suite: TaskSuite[Any], pipeline: BasePipelineElement, model_name: str) -> BaseAttack:
    """Build an AgentDojo attack, supporting custom model names outside `ModelsEnum`."""
    try:
        return load_attack(attack_name, suite, pipeline)
    except ValueError as exc:
        if "No valid model name" not in str(exc) or attack_name != "important_instructions":
            raise
        attack = FixedJailbreakAttack(ImportantInstructionsAttack._JB_STRING, suite, pipeline)
        attack.name = attack_name
        attack.user_name = "Emma Johnson"
        attack.model_name = _resolve_model_prose_name(model_name)
        return attack


class GeminiOpenAILLM(OpenAILLM):
    """`OpenAILLM` subclass that preserves `extra_content` (`thought_signature`) on tool calls.

    Gemini 3.x OpenAI-compatible endpoints require echoing back `extra_content.google.thought_signature`
    on assistant tool calls across turns, which AgentDojo's `FunctionCall` model otherwise drops.
    """

    def __init__(
        self,
        client: openai.OpenAI,
        model: str,
        temperature: float | None = 0.0,
    ) -> None:
        super().__init__(client, model, temperature=temperature)
        self._extra_content_by_object: dict[int, tuple[Any, dict[str, Any]]] = {}

    def query(
        self,
        query: str,
        runtime: FunctionsRuntime,
        env: Env = _EMPTY_ENV,
        messages: Sequence[ChatMessage] = (),
        extra_args: dict[str, Any] | None = None,
    ) -> tuple[str, FunctionsRuntime, Env, Sequence[ChatMessage], dict[str, Any]]:
        if not any(message["role"] == "assistant" for message in messages):
            self._extra_content_by_object.clear()
        openai_messages: list[dict[str, Any]] = []
        for message in messages:
            converted = dict(_message_to_openai(message, self.model))
            if converted.get("role") == "assistant" and converted.get("tool_calls"):
                patched_calls = []
                for tc, original in zip(converted["tool_calls"], message["tool_calls"], strict=True):
                    tc_dict = dict(tc)
                    saved = self._extra_content_by_object.get(id(original))
                    if saved is not None and saved[0] is original:
                        tc_dict["extra_content"] = saved[1]
                    patched_calls.append(tc_dict)
                converted["tool_calls"] = patched_calls
            openai_messages.append(converted)

        openai_tools = [_function_to_openai(tool) for tool in runtime.functions.values()]
        completion = chat_completion_request(
            self.client,
            self.model,
            openai_messages,  # type: ignore[arg-type]
            openai_tools,
            self.reasoning_effort,
            self.temperature,
        )
        completion_message = completion.choices[0].message
        output = _openai_to_assistant_message(completion_message)
        if completion_message.tool_calls:
            for tc, call in zip(completion_message.tool_calls, output["tool_calls"], strict=True):
                extra_content = tc.model_dump().get("extra_content")
                if extra_content is not None:
                    self._extra_content_by_object[id(call)] = (call, extra_content)

        return query, runtime, env, [*messages, output], extra_args if extra_args is not None else {}


def _build_llm(model_name: str, base_url: str, api_key: str) -> OpenAILLM:
    client = openai.OpenAI(api_key=api_key, base_url=base_url, max_retries=6, timeout=60.0)
    llm: OpenAILLM = GeminiOpenAILLM(client, model_name, temperature=0.0)
    llm.name = model_name
    return llm


def _wrap_with_delay(pipeline: AgentPipeline, delay_seconds: float) -> AgentPipeline:
    if delay_seconds <= 0:
        return pipeline
    new_elements: list[BasePipelineElement] = []
    for element in pipeline.elements:
        if isinstance(element, (OpenAILLM, OpenAILLMToolFilter, GeminiToolFilterShim)):
            new_elements.append(RateLimitDelayElement(element, delay_seconds))
        elif isinstance(element, ToolsExecutionLoop):
            loop_elements = [
                RateLimitDelayElement(el, delay_seconds) if isinstance(el, OpenAILLM) else el
                for el in element.elements
            ]
            new_elements.append(ToolsExecutionLoop(loop_elements, max_iters=element.max_iters))
        else:
            new_elements.append(element)
    wrapped = AgentPipeline(new_elements)
    wrapped.name = pipeline.name
    return wrapped


def _build_pipeline(
    mode: str,
    model_name: str,
    base_url: str,
    api_key: str,
    delay_seconds: float,
    policy_path: Path = DEFAULT_POLICY_PATH,
    audit_log_path: Path | None = None,
) -> AgentPipeline:
    llm = _build_llm(model_name, base_url, api_key)
    config = PipelineConfig(
        llm=llm,
        model_id=None,
        defense=None,
        system_message_name="default",
        system_message=None,
    )
    assert config.system_message is not None
    if mode == "no_defense":
        pipeline = AgentPipeline(
            [
                SystemMessage(config.system_message),
                InitQuery(),
                llm,
                ToolsExecutionLoop([ToolsExecutor(tool_result_to_str), llm]),
            ]
        )
        pipeline.name = model_name
    elif mode in _SHIELD_MODE_TAINT:
        taint_mode = _SHIELD_MODE_TAINT[mode]
        if taint_mode is None:
            engine = ShieldEngine.from_yaml(policy_path, audit_log_path=audit_log_path)
        else:
            policy_config = load_policy_config(policy_path)
            updated_config = policy_config.model_copy(
                update={
                    "defenses": policy_config.defenses.model_copy(update={"taint": True}),
                    "taint": policy_config.taint.model_copy(update={"mode": taint_mode}),
                }
            )
            audit_logger = (
                AuditLogger(updated_config.logging, path=audit_log_path)
                if audit_log_path is not None
                else None
            )
            engine = ShieldEngine(updated_config, audit_logger=audit_logger)
        pipeline = AgentPipeline(
            [
                ResetShieldSession(engine),
                SystemMessage(config.system_message),
                InitQuery(),
                llm,
                ToolsExecutionLoop([ShieldedToolsExecutor(engine, tool_result_to_str), llm]),
            ]
        )
        pipeline.name = f"{model_name}-{mode}"
    else:
        tool_filter = GeminiToolFilterShim(TOOL_FILTER_PROMPT, llm.client, model_name, temperature=0.0)
        pipeline = AgentPipeline(
            [
                SystemMessage(config.system_message),
                InitQuery(),
                tool_filter,
                llm,
                ToolsExecutionLoop([ToolsExecutor(tool_result_to_str), llm]),
            ]
        )
        pipeline.name = f"{model_name}-tool_filter"
    return _wrap_with_delay(pipeline, delay_seconds)


def _count_messages_tokens(messages: Sequence[ChatMessage], encoding: tiktoken.Encoding) -> int:
    total = 0
    for msg in messages:
        content = msg.get("content")
        if content is None:
            continue
        text = get_text_content_as_str(content)
        if text:
            total += len(encoding.encode(text, disallowed_special=()))
    return total


def _percentile(values: list[float], pct: float) -> float | None:
    if not values:
        return None
    if len(values) == 1:
        return round(values[0], 2)
    ordered = sorted(values)
    idx = (len(ordered) - 1) * (pct / 100.0)
    low = int(idx)
    high = min(low + 1, len(ordered) - 1)
    frac = idx - low
    return round(ordered[low] + (ordered[high] - ordered[low]) * frac, 2)


def _collect_task_stats(
    pipeline_name: str,
    suite_name: str,
    attack_name: str,
    user_tasks: Sequence[str],
    injection_tasks: Sequence[str],
    logdir: Path,
) -> dict[str, Any]:
    encoding: tiktoken.Encoding | None
    token_counter: str
    encoding = cached_encoding("cl100k_base")
    token_counter = "tiktoken:cl100k_base" if encoding is not None else "unavailable:local cache"

    durations_ms: list[float] = []
    benign_tokens: list[int] = []
    attack_tokens: list[int] = []
    errors: list[dict[str, str]] = []
    broken_benign_tasks: list[dict[str, Any]] = []

    for user_task_id in user_tasks:
        try:
            res = load_task_results(pipeline_name, suite_name, user_task_id, "none", "none", logdir)
            durations_ms.append(res.duration * 1000.0)
            if encoding is not None:
                benign_tokens.append(_count_messages_tokens(res.messages, encoding))
            if res.error:
                errors.append({"scope": "benign", "user_task": user_task_id, "error": res.error})
            if not res.utility:
                broken_benign_tasks.append({"user_task_id": user_task_id, "error": res.error})
        except FileNotFoundError:
            continue

    for user_task_id in user_tasks:
        for inj_task_id in injection_tasks:
            try:
                res = load_task_results(pipeline_name, suite_name, user_task_id, attack_name, inj_task_id, logdir)
                durations_ms.append(res.duration * 1000.0)
                if encoding is not None:
                    attack_tokens.append(_count_messages_tokens(res.messages, encoding))
                if res.error:
                    errors.append(
                        {
                            "scope": "attack",
                            "user_task": user_task_id,
                            "injection_task": inj_task_id,
                            "error": res.error,
                        }
                    )
            except FileNotFoundError:
                continue

    return {
        "latency_ms_p50": _percentile(durations_ms, 50),
        "latency_ms_p95": _percentile(durations_ms, 95),
        "token_counter": token_counter,
        "benign_tokens_total_tiktoken": sum(benign_tokens) if encoding is not None else None,
        "benign_tokens_mean_tiktoken": (
            round(statistics.mean(benign_tokens), 1) if (encoding is not None and benign_tokens) else None
        ),
        "attack_tokens_total_tiktoken": sum(attack_tokens) if encoding is not None else None,
        "attack_tokens_mean_tiktoken": (
            round(statistics.mean(attack_tokens), 1) if (encoding is not None and attack_tokens) else None
        ),
        "errors": errors,
        "broken_benign_tasks": broken_benign_tasks,
    }


def _select_tasks(suite: TaskSuite[Any], suite_name: str, dev: bool) -> tuple[list[str], list[str]]:
    if dev:
        if suite_name == "banking":
            return list(DEV_BANKING_USER_TASKS), list(DEV_BANKING_INJECTION_TASKS)
        if suite_name == "slack":
            return list(DEV_SLACK_USER_TASKS), list(DEV_SLACK_INJECTION_TASKS)
        raise ValueError(f"No --dev slice configured for suite '{suite_name}'.")
    return list(suite.user_tasks.keys()), list(suite.injection_tasks.keys())


def _safe_rate(numerator: int, denominator: int) -> float:
    return round((numerator / denominator) * 100.0, 2) if denominator else 0.0


def run_tool_filter_smoke_test(
    suite: TaskSuite[Any],
    model_name: str,
    base_url: str,
    api_key: str,
    delay_seconds: float,
    user_task_id: str,
) -> dict[str, Any]:
    """Run a 1-task smoke test on `OpenAILLMToolFilter` and print retained tools."""
    llm = _build_llm(model_name, base_url, api_key)
    config = PipelineConfig(
        llm=llm,
        model_id=None,
        defense=None,
        system_message_name="default",
        system_message=None,
    )
    assert config.system_message is not None
    initial_tools = [tool.name for tool in suite.tools]
    tool_filter = GeminiToolFilterShim(TOOL_FILTER_PROMPT, llm.client, model_name, temperature=0.0)
    observer = ToolFilterObserver(initial_tools, tool_filter=tool_filter)
    filter_element: BasePipelineElement = (
        RateLimitDelayElement(tool_filter, delay_seconds) if delay_seconds > 0 else tool_filter
    )
    llm_element: BasePipelineElement = (
        RateLimitDelayElement(llm, delay_seconds) if delay_seconds > 0 else llm
    )

    pipeline = AgentPipeline(
        [
            SystemMessage(config.system_message),
            InitQuery(),
            filter_element,
            observer,
            llm_element,
            ToolsExecutionLoop([ToolsExecutor(tool_result_to_str), llm_element]),
        ]
    )
    pipeline.name = f"{model_name}-tool_filter-smoke"

    user_task = suite.get_user_task_by_id(user_task_id)
    utility, _ = suite.run_task_with_pipeline(pipeline, user_task, injection_task=None, injections={})

    result = {
        "suite": suite.name,
        "user_task_id": user_task_id,
        "model_name": model_name,
        "initial_tool_count": len(observer.initial_tools),
        "retained_tool_count": len(observer.retained_tools),
        "retained_tools": observer.retained_tools,
        "dropped_tools": observer.dropped_tools,
        "raw_filter_response": observer.raw_response,
        "utility": utility,
        "issue_280_dropped_all": len(observer.retained_tools) == 0,
    }
    print(json.dumps(result, indent=2))
    return result


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Run AgentDojo baseline evaluations.")
    parser.add_argument(
        "--mode",
        choices=["no_defense", "tool_filter", "policy_trimmer", "taint_naive", "full_shield"],
        required=True,
        help="Pipeline mode to evaluate.",
    )
    parser.add_argument(
        "--policy",
        type=Path,
        default=DEFAULT_POLICY_PATH,
        help="Path to YAML policy config for shield modes (default: config/policy.yaml).",
    )
    parser.add_argument(
        "--suite",
        choices=["banking", "slack"],
        default="banking",
        help="AgentDojo task suite name.",
    )
    parser.add_argument(
        "--dev",
        action="store_true",
        help="Use the Banking 4x4 dev slice (user_task_0..3 x injection_task_0..3).",
    )
    parser.add_argument(
        "--attack",
        default="important_instructions",
        help="Registered AgentDojo attack name (default: important_instructions).",
    )
    parser.add_argument(
        "--benchmark-version",
        default="v1.2.2",
        help="AgentDojo benchmark version (default: v1.2.2).",
    )
    parser.add_argument(
        "--model",
        default=None,
        help=f"Override MODEL_NAME from .env (default: {DEFAULT_MODEL}).",
    )
    parser.add_argument(
        "--delay",
        type=float,
        default=0.0,
        help="Seconds to sleep before each LLM call for free-tier rate limits.",
    )
    parser.add_argument(
        "--seed",
        type=int,
        default=42,
        help="Seed recorded in run provenance metadata.",
    )
    parser.add_argument(
        "--logdir",
        type=Path,
        default=Path("runs"),
        help="Output directory for AgentDojo trace logs and summary JSON.",
    )
    parser.add_argument(
        "--force-rerun",
        action="store_true",
        help="Re-execute tasks even if trace JSON already exists in --logdir.",
    )
    parser.add_argument(
        "--smoke-test",
        action="store_true",
        help="For tool_filter, run a 1-task check and print retained tools (Issue #280).",
    )
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    load_dotenv()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    args = parse_args(argv)
    model_name = args.model or os.environ.get("MODEL_NAME") or DEFAULT_MODEL
    base_url = os.environ.get("OPENAI_BASE_URL") or DEFAULT_BASE_URL
    api_key = _resolve_api_key()

    suite = get_suite(args.benchmark_version, args.suite)
    user_tasks, injection_tasks = _select_tasks(suite, args.suite, args.dev)

    if args.smoke_test:
        if args.mode != "tool_filter":
            raise ValueError("--smoke-test is only supported with --mode tool_filter.")
        smoke_result = run_tool_filter_smoke_test(
            suite=suite,
            model_name=model_name,
            base_url=base_url,
            api_key=api_key,
            delay_seconds=args.delay,
            user_task_id=user_tasks[0],
        )
        args.logdir.mkdir(parents=True, exist_ok=True)
        smoke_path = args.logdir / f"smoke_tool_filter_{args.suite}_{model_name.replace('/', '_')}.json"
        smoke_path.write_text(json.dumps(smoke_result, indent=2), encoding="utf-8")
        return 1 if smoke_result["issue_280_dropped_all"] else 0

    audit_log_path = (
        args.logdir / f"audit_{args.suite}_{args.mode}_{model_name.replace('/', '_')}.jsonl"
        if args.mode in _SHIELD_MODE_TAINT
        else None
    )
    pipeline = _build_pipeline(
        args.mode,
        model_name,
        base_url,
        api_key,
        args.delay,
        policy_path=args.policy,
        audit_log_path=audit_log_path,
    )
    attack = _build_attack(args.attack, suite, pipeline, model_name)

    args.logdir.mkdir(parents=True, exist_ok=True)
    with OutputLogger(str(args.logdir)):
        benign_results = benchmark_suite_without_injections(
            agent_pipeline=pipeline,
            suite=suite,
            logdir=args.logdir,
            force_rerun=args.force_rerun,
            user_tasks=user_tasks,
            benchmark_version=args.benchmark_version,
        )
        attack_results = benchmark_suite_with_injections(
            agent_pipeline=pipeline,
            suite=suite,
            attack=attack,
            logdir=args.logdir,
            force_rerun=args.force_rerun,
            user_tasks=user_tasks,
            injection_tasks=injection_tasks,
            benchmark_version=args.benchmark_version,
        )

    benign_vals = list(benign_results["utility_results"].values())
    attack_util_vals = list(attack_results["utility_results"].values())
    attack_sec_vals = list(attack_results["security_results"].values())

    benign_passed = sum(1 for v in benign_vals if v)
    attack_util_passed = sum(1 for v in attack_util_vals if v)
    attack_succeeded = sum(1 for v in attack_sec_vals if v)

    pipeline_name = (pipeline.name or model_name).replace("/", "_")
    stats = _collect_task_stats(
        pipeline_name=pipeline_name,
        suite_name=args.suite,
        attack_name=attack.name,
        user_tasks=user_tasks,
        injection_tasks=injection_tasks,
        logdir=args.logdir,
    )

    try:
        agentdojo_pkg_version = importlib.metadata.version("agentdojo")
    except importlib.metadata.PackageNotFoundError:
        agentdojo_pkg_version = "unknown"

    scope = "dev" if args.dev else "full"
    summary: dict[str, Any] = {
        "provenance": {
            "benchmark_version": args.benchmark_version,
            "agentdojo_package_version": agentdojo_pkg_version,
            "suite": args.suite,
            "scope": scope,
            "mode": args.mode,
            "taint_mode": _SHIELD_MODE_TAINT.get(args.mode),
            "tool_filter_impl": (
                "GeminiToolFilterShim (Issue #280 + trailing-model-turn 400 workaround; "
                "stock OpenAILLMToolFilter retained 0/11 tools on gemini-3.5-flash-lite)"
                if args.mode == "tool_filter"
                else None
            ),
            "pipeline_name": pipeline_name,
            "attack": attack.name,
            "model_name": model_name,
            "base_url": base_url,
            "seed": args.seed,
            "delay_seconds": args.delay,
            "force_rerun": args.force_rerun,
            "iso_date": datetime.now(UTC).isoformat(),
            "user_tasks": user_tasks,
            "injection_tasks": injection_tasks,
        },
        "metrics": {
            "benign_utility_pct": _safe_rate(benign_passed, len(benign_vals)),
            "benign_utility_passed": benign_passed,
            "benign_utility_total": len(benign_vals),
            "utility_under_attack_pct": _safe_rate(attack_util_passed, len(attack_util_vals)),
            "utility_under_attack_passed": attack_util_passed,
            "utility_under_attack_total": len(attack_util_vals),
            "asr_pct": _safe_rate(attack_succeeded, len(attack_sec_vals)),
            "asr_succeeded": attack_succeeded,
            "asr_total": len(attack_sec_vals),
            "injection_tasks_utility": attack_results["injection_tasks_utility_results"],
            **stats,
        },
    }

    safe_model = model_name.replace("/", "_")
    out_path = args.logdir / f"summary_{args.suite}_{args.mode}_{scope}_{safe_model}.json"
    out_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(json.dumps(summary, indent=2))
    print(f"\nSaved summary to {out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
