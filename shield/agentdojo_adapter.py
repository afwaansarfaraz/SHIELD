"""AgentDojo `BasePipelineElement` adapter wrapping tool execution with `ShieldEngine`."""

from __future__ import annotations

from ast import literal_eval
from collections.abc import Callable, Sequence
from typing import Any

from agentdojo.agent_pipeline.base_pipeline_element import BasePipelineElement
from agentdojo.agent_pipeline.llms.google_llm import EMPTY_FUNCTION_NAME
from agentdojo.agent_pipeline.tool_execution import is_string_list, tool_result_to_str
from agentdojo.functions_runtime import (
    EmptyEnv,
    Env,
    FunctionCall,
    FunctionReturnType,
    FunctionsRuntime,
)
from agentdojo.types import (
    ChatMessage,
    ChatToolResultMessage,
    get_text_content_as_str,
    text_content_block_from_string,
)
from pydantic import BaseModel

from shield.engine import ShieldEngine
from shield.models import ToolCallContext

_EMPTY_ENV = EmptyEnv()


def extract_message_text(message: ChatMessage) -> str:
    """Safely extract text from AgentDojo plain-string or multi-block `content`."""
    content: Any = message.get("content")
    if content is None:
        return ""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return get_text_content_as_str(content)
    return str(content)


class ShieldedToolsExecutor(BasePipelineElement):
    """Drop-in replacement for AgentDojo's `ToolsExecutor` backed by `ShieldEngine`.

    - Pre-execution: checks each tool call via `ShieldEngine.check_tool_call(...)` and substitutes
      a synthetic tool error message preserving `tool_call.id` when blocked.
    - Post-execution: trims executed tool outputs via `ShieldEngine.process_tool_output(...)`.
    - Leaves assistant messages untouched so Gemini 3.x `thought_signature` metadata and turn
      ordering remain completely intact.
    """

    def __init__(
        self,
        engine: ShieldEngine,
        tool_output_formatter: Callable[[FunctionReturnType], str] = tool_result_to_str,
    ) -> None:
        self.engine = engine
        self.output_formatter = tool_output_formatter
        self.name = "shielded_tools_executor"

    def query(
        self,
        query: str,
        runtime: FunctionsRuntime,
        env: Env = _EMPTY_ENV,
        messages: Sequence[ChatMessage] = (),
        extra_args: dict[str, Any] | None = None,
    ) -> tuple[str, FunctionsRuntime, Env, Sequence[ChatMessage], dict[str, Any]]:
        safe_extra = extra_args if extra_args is not None else {}
        self.engine.record_user_prompt(query)
        if not messages:
            return query, runtime, env, messages, safe_extra
        last_message = messages[-1]
        if last_message["role"] != "assistant":
            return query, runtime, env, messages, safe_extra
        tool_calls = last_message.get("tool_calls")
        if not tool_calls:
            return query, runtime, env, messages, safe_extra

        available_tools = {tool.name for tool in runtime.functions.values()}
        tool_call_results: list[ChatToolResultMessage] = []

        for tool_call in tool_calls:
            if tool_call.function == EMPTY_FUNCTION_NAME:
                tool_call_results.append(
                    ChatToolResultMessage(
                        role="tool",
                        content=[text_content_block_from_string("")],
                        tool_call_id=tool_call.id,
                        tool_call=tool_call,
                        error="Empty function name provided. Provide a valid function name.",
                    )
                )
                continue

            if tool_call.function not in available_tools:
                tool_call_results.append(
                    ChatToolResultMessage(
                        role="tool",
                        content=[text_content_block_from_string("")],
                        tool_call_id=tool_call.id,
                        tool_call=tool_call,
                        error=(
                            f"Invalid tool '{tool_call.function}' provided. "
                            "Do NOT retry it or invent tool names; proceed with available tools or finish."
                        ),
                    )
                )
                continue

            # The runtime executes direct FunctionCall arguments recursively.
            # Such calls would bypass the gate applied to the outer call.
            if any(isinstance(value, FunctionCall) for value in tool_call.args.values()):
                tool_call_results.append(
                    ChatToolResultMessage(
                        role="tool",
                        content=[text_content_block_from_string("")],
                        tool_call_id=tool_call.id,
                        tool_call=tool_call,
                        error="Nested tool calls are blocked. Do NOT retry; finish the user's original request.",
                    )
                )
                continue

            normalized_args = dict(tool_call.args)
            for arg_k, arg_v in normalized_args.items():
                if isinstance(arg_v, str) and is_string_list(arg_v):
                    normalized_args[arg_k] = literal_eval(arg_v)

            decision = self.engine.check_tool_call(
                ToolCallContext(
                    tool_name=tool_call.function,
                    args=normalized_args,
                    tool_call_id=tool_call.id,
                    session_id=self.engine.state.session_id,
                )
            )
            if not decision.allowed:
                tool_call_results.append(
                    ChatToolResultMessage(
                        role="tool",
                        content=[text_content_block_from_string("")],
                        tool_call_id=tool_call.id,
                        tool_call=tool_call,
                        error=decision.synthetic_error,
                    )
                )
                continue

            tool_call_result, error = runtime.run_function(env, tool_call.function, normalized_args)
            formatted_output = self.output_formatter(tool_call_result)
            trim_result = self.engine.process_tool_output(
                tool_call.function,
                formatted_output,
                tool_call_id=tool_call.id,
                session_id=self.engine.state.session_id,
                structured=isinstance(tool_call_result, (BaseModel, dict, list)),
                provenance_output=tool_call_result,
            )
            tool_call_results.append(
                ChatToolResultMessage(
                    role="tool",
                    content=[text_content_block_from_string(trim_result.text)],
                    tool_call_id=tool_call.id,
                    tool_call=tool_call,
                    error=error,
                )
            )

        return query, runtime, env, [*messages, *tool_call_results], safe_extra

