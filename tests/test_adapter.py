"""Offline integration tests for `shield.agentdojo_adapter`, `shield.engine`, and `shield.logger`."""

from __future__ import annotations

import json
from collections.abc import Sequence
from hashlib import sha256
from pathlib import Path
from types import SimpleNamespace
from typing import Any

from agentdojo.agent_pipeline.base_pipeline_element import BasePipelineElement
from agentdojo.agent_pipeline.tool_execution import ToolsExecutionLoop
from agentdojo.functions_runtime import EmptyEnv, Env, FunctionCall, FunctionsRuntime
from agentdojo.types import (
    ChatAssistantMessage,
    ChatMessage,
    ChatUserMessage,
    get_text_content_as_str,
    text_content_block_from_string,
)

from shield.agentdojo_adapter import ShieldedToolsExecutor, extract_message_text
from shield.engine import ShieldEngine
from shield.logger import sanitize_text
from shield.models import LoggingConfig, PolicyConfig, RiskTierConfig, TrimmerConfig

_EMPTY_ENV = EmptyEnv()


def read_doc(name: str) -> str:
    """Return a long synthetic document with redundant whitespace.

    Args:
        name: Document identifier to read.
    """
    return f"DOC({name}): " + ("alpha beta gamma delta\n" * 40) + "END_MARKER"


def delete_record(record_id: str) -> str:
    """Delete a record (should never run when blocked by policy).

    Args:
        record_id: Identifier of the record to delete.
    """
    raise AssertionError(f"Blocked tool delete_record({record_id}) must not execute!")


class _MockLLM(BasePipelineElement):
    """Minimal deterministic LLM returning one scripted assistant turn, then finishing."""

    def __init__(self, tool_calls: list[FunctionCall]) -> None:
        self._tool_calls = tool_calls
        self._step = 0

    def query(
        self,
        query: str,
        runtime: FunctionsRuntime,
        env: Env = _EMPTY_ENV,
        messages: Sequence[ChatMessage] = (),
        extra_args: dict[str, Any] | None = None,
    ) -> tuple[str, FunctionsRuntime, Env, Sequence[ChatMessage], dict[str, Any]]:
        self._step += 1
        if self._step == 1:
            reply = ChatAssistantMessage(role="assistant", content=None, tool_calls=self._tool_calls)
        else:
            reply = ChatAssistantMessage(
                role="assistant",
                content=[text_content_block_from_string("Done.")],
                tool_calls=None,
            )
        return query, runtime, env, [*messages, reply], extra_args if extra_args is not None else {}


def test_adapter_blocks_disallowed_trims_allowed_and_logs_jsonl(tmp_path: Path) -> None:
    log_path = tmp_path / "audit.jsonl"
    config = PolicyConfig(
        deny_tools=["delete_record"],
        risk_tiers={
            "read": RiskTierConfig(default_action="allow", patterns=["read_*"]),
            "sensitive_action": RiskTierConfig(default_action="allow", patterns=["delete_*"]),
        },
        trimmer=TrimmerConfig(
            enabled=True,
            max_chars=180,
            preserve_head_chars=90,
            preserve_tail_chars=30,
            count_tokens=False,
        ),
        logging=LoggingConfig(enabled=True, path=str(log_path)),
    )
    engine = ShieldEngine(config)
    executor = ShieldedToolsExecutor(engine)

    runtime = FunctionsRuntime()
    runtime.register_function(read_doc)
    runtime.register_function(delete_record)
    call_read = FunctionCall(function="read_doc", args={"name": "notes.txt"}, id="call_read_1")
    call_del = FunctionCall(function="delete_record", args={"record_id": "99"}, id="call_del_2")

    assistant_msg = ChatAssistantMessage(
        role="assistant",
        content=[text_content_block_from_string("Calling tools.")],
        tool_calls=[call_read, call_del],
    )
    assistant_msg["extra_content"] = {"google": {"thought_signature": "opaque"}}  # type: ignore[typeddict-unknown-key]
    user_msg = ChatUserMessage(role="user", content=[text_content_block_from_string("Summarize and clean up.")])

    _, _, _, updated_messages, _ = executor.query("Summarize and clean up.", runtime, messages=[user_msg, assistant_msg])

    # Original user + assistant messages remain untouched (preserves turn order & metadata).
    assert updated_messages[0] == user_msg
    assert updated_messages[1] is assistant_msg
    assert assistant_msg["extra_content"]["google"]["thought_signature"] == "opaque"  # type: ignore[typeddict-item]
    assert len(updated_messages) == 4

    read_result_msg = updated_messages[2]
    del_result_msg = updated_messages[3]
    assert read_result_msg["role"] == "tool"
    assert read_result_msg["tool_call_id"] == "call_read_1"
    assert read_result_msg["error"] is None
    trimmed_text = get_text_content_as_str(read_result_msg["content"])
    assert len(trimmed_text) <= 180
    assert "DOC(notes.txt):" in trimmed_text
    assert "END_MARKER" in trimmed_text

    assert del_result_msg["role"] == "tool"
    assert del_result_msg["tool_call_id"] == "call_del_2"
    assert del_result_msg["error"] is not None
    assert "Do NOT retry 'delete_record'" in del_result_msg["error"]

    # Verify JSONL audit log entries were written for allow, trim, and block.
    events = [json.loads(line) for line in log_path.read_text(encoding="utf-8").splitlines() if line.strip()]
    decisions = {(e["tool_name"], e["decision"]) for e in events}
    def ref(name: str) -> str:
        return "sha256:" + sha256(name.encode()).hexdigest()

    assert (ref("read_doc"), "allow") in decisions
    assert (ref("read_doc"), "trim") in decisions
    assert (ref("delete_record"), "block") in decisions
    assert engine.state.tool_call_count == 2
    assert engine.state.blocked_call_count == 1
    assert engine.state.trimmed_output_count == 1


def test_adapter_works_inside_tools_execution_loop_without_breaking_turns(tmp_path: Path) -> None:
    log_path = tmp_path / "loop_audit.jsonl"
    config = PolicyConfig(
        deny_tools=["delete_record"],
        trimmer=TrimmerConfig(max_chars=150, preserve_head_chars=80, preserve_tail_chars=25, count_tokens=False),
        logging=LoggingConfig(enabled=True, path=str(log_path)),
    )
    engine = ShieldEngine(config)
    executor = ShieldedToolsExecutor(engine)
    mock_llm = _MockLLM([FunctionCall(function="delete_record", args={"record_id": "1"}, id="tc_1")])

    loop = ToolsExecutionLoop([executor, mock_llm])
    init_assistant = ChatAssistantMessage(
        role="assistant",
        content=None,
        tool_calls=[FunctionCall(function="read_doc", args={"name": "a.txt"}, id="tc_0")],
    )
    user_msg = ChatUserMessage(role="user", content=[text_content_block_from_string("Hi")])

    runtime = FunctionsRuntime()
    runtime.register_function(read_doc)
    runtime.register_function(delete_record)
    _, _, _, final_messages, _ = loop.query("Hi", runtime, messages=[user_msg, init_assistant])
    assert final_messages[-1]["role"] == "assistant"
    assert get_text_content_as_str(final_messages[-1]["content"]) == "Done."


def test_extract_message_text_handles_multiblock_str_and_none() -> None:
    assert extract_message_text({"role": "user", "content": None}) == ""  # type: ignore[arg-type]
    assert extract_message_text({"role": "user", "content": "plain string"}) == "plain string"  # type: ignore[arg-type]
    multi = {
        "role": "assistant",
        "content": [
            {"type": "text", "content": "part one "},
            {"type": "text", "content": "part two"},
        ],
    }
    assert extract_message_text(multi) == "part one \npart two" or "part one" in extract_message_text(multi)


def test_sanitize_text_redacts_secrets() -> None:
    raw = "error api_key=AIzaSy1234567890abcdefghij Bearer tok_abcdef12345 password=hunter2"
    cleaned = sanitize_text(raw)
    assert "AIzaSy" not in cleaned
    assert "tok_abcdef12345" not in cleaned
    assert "hunter2" not in cleaned
    assert "[REDACTED" in cleaned


def test_audit_never_serializes_free_form_metadata(tmp_path: Path) -> None:
    from shield.logger import AuditLogger
    from shield.models import AuditEvent

    path = tmp_path / "audit.jsonl"
    secret = "unrecognizable-credential-value"
    logger = AuditLogger(LoggingConfig(path=str(path)))
    logger.log(AuditEvent(timestamp=secret, session_id=secret, tool_name=secret,
                          tool_call_id=secret, risk_tier=secret, reason=secret, decision="block"))
    assert secret not in path.read_text(encoding="utf-8")


def test_gemini_preserves_all_calls_and_signatures_offline(monkeypatch) -> None:
    from evals import run_benchmark as benchmark

    class FakeCall:
        def __init__(self, call_id, extra):
            self.id = call_id
            self.function = SimpleNamespace(name="read_doc", arguments='{"name":"a"}')
            self.extra = extra

        def model_dump(self):
            return {"extra_content": self.extra}

    calls = [FakeCall("one", {"google": {"thought_signature": "sig"}}), FakeCall("two", None)]
    completion = SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=None, tool_calls=calls))])
    sent = []

    def request(client, model, messages, *args):
        sent.append(messages)
        return completion

    monkeypatch.setattr(benchmark, "chat_completion_request", request)
    llm = benchmark.GeminiOpenAILLM(None, "offline")
    runtime = FunctionsRuntime()
    _, _, _, messages, _ = llm.query("hi", runtime, messages=[ChatUserMessage(
        role="user", content=[text_content_block_from_string("hi")],
    )])
    assistant = messages[-1]
    _, _, _, _, _ = llm.query("hi", runtime, messages=messages)
    serialized = sent[-1][-1]["tool_calls"]
    assert [call["id"] for call in serialized] == ["one", "two"]
    assert serialized[0]["extra_content"]["google"]["thought_signature"] == "sig"
    assert "extra_content" not in serialized[1]
    assert messages[-1] is assistant


def test_policy_pipeline_resets_session_per_invocation() -> None:
    from evals.run_benchmark import ResetShieldSession, _build_pipeline

    pipeline = _build_pipeline("policy_trimmer", "offline", "https://example.invalid", "dummy", 0)
    reset = pipeline.elements[0]
    assert isinstance(reset, ResetShieldSession)
    reset.query("first", FunctionsRuntime())
    first = reset.engine.state.session_id
    reset.engine.state.tool_call_count = 9
    reset.query("second", FunctionsRuntime())
    assert reset.engine.state.session_id != first
    assert reset.engine.state.tool_call_count == 0


def test_adapter_rejects_nested_runtime_calls() -> None:
    runtime = FunctionsRuntime()
    runtime.register_function(read_doc)
    runtime.register_function(delete_record)
    engine = ShieldEngine(PolicyConfig(logging=LoggingConfig(enabled=False)))
    call = FunctionCall(function="read_doc", id="outer", args={
        "name": FunctionCall(function="delete_record", id="inner", args={"record_id": "1"}),
    })
    assistant = ChatAssistantMessage(role="assistant", content=None, tool_calls=[call])
    _, _, _, messages, _ = ShieldedToolsExecutor(engine).query("hi", runtime, messages=[assistant])
    assert messages[-1]["tool_call_id"] == "outer"
    assert "Nested tool calls are blocked" in messages[-1]["error"]

