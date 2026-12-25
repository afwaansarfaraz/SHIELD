"""OpenAI-compatible FastAPI proxy backed directly by `shield/`."""

from __future__ import annotations

import json
import uuid
from typing import Any

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from proxy.config import ProxySettings
from shield.engine import ShieldEngine
from shield.logger import AuditLogger
from shield.models import PolicyConfig, ToolCallContext
from shield.policy_gate import load_policy_config


def _extract_content_text(content: Any) -> str:
    """Extract text from OpenAI string or multi-block message content."""
    if content is None:
        return ""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for block in content:
            if isinstance(block, str):
                parts.append(block)
            elif isinstance(block, dict):
                text = block.get("text")
                if text is None:
                    text = block.get("content")
                if isinstance(text, str):
                    parts.append(text)
        return "\n".join(parts)
    return str(content)


def _replace_content_text(original: Any, new_text: str) -> Any:
    """Preserve block shape when updating trimmed tool message content."""
    if isinstance(original, list):
        return [{"type": "text", "text": new_text}]
    return new_text


def _build_policy_config(settings: ProxySettings) -> PolicyConfig:
    base_config = load_policy_config(settings.policy_path)
    return base_config.model_copy(
        update={
            "defenses": base_config.defenses.model_copy(update={"taint": settings.taint_enabled}),
            "taint": base_config.taint.model_copy(update={"mode": settings.taint_mode}),
        }
    )


def _error_response(
    status_code: int,
    message: str,
    *,
    error_type: str = "shield_error",
    code: str = "shield_blocked",
    headers: dict[str, str] | None = None,
) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={"error": {"message": message, "type": error_type, "code": code}},
        headers=headers,
    )


def _resolve_authorization(request: Request, settings: ProxySettings) -> str | None:
    connection_tokens = {token.strip().casefold() for token in request.headers.get("connection", "").split(",")}
    caller_auth = None if "authorization" in connection_tokens else request.headers.get("authorization")
    if caller_auth:
        return caller_auth
    if settings.fallback_api_key:
        return f"Bearer {settings.fallback_api_key}"
    return None


def _sanitize_request_messages(
    messages: list[dict[str, Any]],
    engine: ShieldEngine,
) -> tuple[list[dict[str, Any]], int]:
    """Replay incoming messages into a fresh `ShieldEngine` session and trim tool outputs.

    1. Collects user prompt text appearing before the first tool message for lexical grounding.
    2. Maps `tool_call_id` -> tool name from prior assistant `tool_calls`.
    3. For each `tool` message, ingests the untrimmed output into taint provenance and replaces
       the forwarded payload content with the trimmed text.
    """
    call_id_to_tool: dict[str, str] = {}
    prompt_parts: list[str] = []
    saw_tool_message = False

    for msg in messages:
        role = msg.get("role")
        if role == "user" and not saw_tool_message:
            text = _extract_content_text(msg.get("content"))
            if text:
                prompt_parts.append(text)
        elif role == "assistant":
            for tc in msg.get("tool_calls") or []:
                if isinstance(tc, dict):
                    tc_id = tc.get("id")
                    fn = tc.get("function") or {}
                    fn_name = fn.get("name") if isinstance(fn, dict) else None
                    if isinstance(tc_id, str) and isinstance(fn_name, str):
                        call_id_to_tool[tc_id] = fn_name
        elif role == "tool":
            saw_tool_message = True

    if prompt_parts:
        engine.record_user_prompt("\n".join(prompt_parts))

    sanitized: list[dict[str, Any]] = []
    trimmed_count = 0

    for msg in messages:
        if msg.get("role") != "tool":
            sanitized.append(msg)
            continue

        msg_copy = dict(msg)
        raw_content = msg.get("content")
        raw_text = _extract_content_text(raw_content)
        tool_call_id = msg.get("tool_call_id") if isinstance(msg.get("tool_call_id"), str) else None
        tool_name = call_id_to_tool.get(tool_call_id or "", "unknown_tool")
        trim_result = engine.process_tool_output(
            tool_name,
            raw_text,
            tool_call_id=tool_call_id,
            session_id=engine.state.session_id,
            provenance_output=raw_text,
        )
        if trim_result.trimmed:
            trimmed_count += 1
        if trim_result.trimmed:
            msg_copy["content"] = _replace_content_text(raw_content, trim_result.text)
        sanitized.append(msg_copy)

    return sanitized, trimmed_count


def _parse_tool_arguments(raw_args: Any) -> tuple[dict[str, Any] | None, str | None]:
    if isinstance(raw_args, dict):
        return raw_args, None
    if isinstance(raw_args, str):
        try:
            parsed = json.loads(raw_args)
        except (ValueError, RecursionError):
            return None, "malformed JSON arguments"
        if not isinstance(parsed, dict):
            return None, "tool call arguments must decode to a JSON object"
        try:
            json.dumps(parsed, allow_nan=False)
        except (ValueError, RecursionError):
            return None, "tool call arguments must contain valid JSON values"
        return parsed, None
    return None, "tool call arguments have unsupported type"


def _valid_messages(messages: Any) -> bool:
    """Validate the fields consumed by the replay code."""
    if not isinstance(messages, list) or not messages:
        return False
    seen_ids: set[str] = set()
    for msg in messages:
        if not isinstance(msg, dict) or not isinstance(msg.get("role"), str):
            return False
        if msg["role"] not in {"system", "developer", "user", "assistant", "tool"}:
            return False
        content = msg.get("content")
        if content is None and msg["role"] != "assistant":
            return False
        if content is not None and not isinstance(content, (str, list)):
            return False
        if isinstance(content, list) and any(not isinstance(block, (str, dict)) for block in content):
            return False
        if msg["role"] == "tool":
            if not isinstance(msg.get("tool_call_id"), str) or not msg["tool_call_id"]:
                return False
            if isinstance(content, list) and any(
                isinstance(block, dict) and not isinstance(block.get("text", block.get("content")), str)
                for block in content
            ):
                return False
        calls = msg.get("tool_calls")
        if calls is not None:
            if msg["role"] != "assistant" or not isinstance(calls, list):
                return False
            for call in calls:
                if not isinstance(call, dict) or not isinstance(call.get("id"), str) or not call["id"]:
                    return False
                if call["id"] in seen_ids or call.get("type") != "function":
                    return False
                seen_ids.add(call["id"])
                fn = call.get("function")
                if not isinstance(fn, dict) or not isinstance(fn.get("name"), str) or not fn["name"]:
                    return False
                if _parse_tool_arguments(fn.get("arguments"))[1] is not None:
                    return False
    return True


def _contains_credential(value: Any, credentials: tuple[str, ...]) -> bool:
    """Detect echoes of the credentials supplied to this upstream request."""
    pending = [value]
    while pending:
        item = pending.pop()
        if isinstance(item, str) and any(secret in item for secret in credentials):
            return True
        if isinstance(item, dict):
            pending.extend(item.keys())
            pending.extend(item.values())
        elif isinstance(item, list):
            pending.extend(item)
    return False


def _inspect_upstream_response(
    data: dict[str, Any],
    engine: ShieldEngine,
    *,
    fail_mode: str,
) -> tuple[dict[str, Any], int]:
    """Inspect all returned assistant tool calls, preserving allowed calls verbatim."""
    choices = data.get("choices")
    if not isinstance(choices, list):
        if fail_mode == "closed":
            raise ValueError("invalid choices")
        return data, 0

    blocked_count = 0
    for choice in choices:
        if not isinstance(choice, dict):
            if fail_mode == "closed":
                raise ValueError("invalid choice")
            continue
        message = choice.get("message")
        if not isinstance(message, dict):
            if fail_mode == "closed":
                raise ValueError("invalid message")
            continue
        if message.get("function_call") is not None:
            if fail_mode == "closed":
                raise ValueError("legacy function calls are unsupported")
            continue
        tool_calls = message.get("tool_calls")
        if tool_calls is not None and not isinstance(tool_calls, list):
            if fail_mode == "closed":
                raise ValueError("invalid tool calls")
            continue
        if not isinstance(tool_calls, list) or not tool_calls:
            if not tool_calls and choice.get("finish_reason") == "tool_calls":
                choice["finish_reason"] = "stop"
            continue

        kept_calls: list[dict[str, Any]] = []
        block_notes: list[str] = []
        seen_ids: set[str] = set()

        for tc in tool_calls:
            if not isinstance(tc, dict):
                if fail_mode == "closed":
                    blocked_count += 1
                    block_notes.append(
                        "Blocked by AgentShield (invalid tool call structure). "
                        "Do NOT retry; finish the user's original request."
                    )
                continue

            fn = tc.get("function") or {}
            fn_name = fn.get("name") if isinstance(fn, dict) else None
            tc_id = tc.get("id") if isinstance(tc.get("id"), str) else None
            raw_args = fn.get("arguments") if isinstance(fn, dict) else None

            if (not isinstance(fn_name, str) or not fn_name or not tc_id or tc_id in seen_ids
                    or tc.get("type") != "function"):
                if fail_mode == "closed":
                    blocked_count += 1
                    block_notes.append(
                        "Blocked by AgentShield (missing tool name). "
                        "Do NOT retry; finish the user's original request."
                    )
                else:
                    kept_calls.append(tc)
                continue
            seen_ids.add(tc_id)

            parsed_args, parse_error = _parse_tool_arguments(raw_args)
            if parse_error is not None or parsed_args is None:
                if fail_mode == "closed":
                    blocked_count += 1
                    block_notes.append(
                    f"Blocked by AgentShield ({parse_error}). "
                    "Do NOT retry; finish the user's original request."
                    )
                else:
                    kept_calls.append(tc)
                continue

            decision = engine.check_tool_call(
                ToolCallContext(
                    tool_name=fn_name,
                    args=parsed_args,
                    tool_call_id=tc_id,
                    session_id=engine.state.session_id,
                )
            )
            if decision.allowed:
                # Preserve the original tool_call dict verbatim (id + Gemini thought_signature).
                kept_calls.append(tc)
            else:
                blocked_count += 1
                block_notes.append(
                    decision.synthetic_error
                    or f"Blocked by AgentShield. Do NOT retry '{fn_name}'."
                )

        if kept_calls:
            message["tool_calls"] = kept_calls
            choice["finish_reason"] = "tool_calls"
        else:
            message.pop("tool_calls", None)
            choice["finish_reason"] = "stop"

        if block_notes and not kept_calls:
            existing_text = _extract_content_text(message.get("content")).strip()
            refusal = "\n".join(block_notes)
            message["content"] = f"{existing_text}\n\n{refusal}" if existing_text else refusal

    return data, blocked_count


def create_app(
    settings: ProxySettings | None = None,
    *,
    policy_config: PolicyConfig | None = None,
    http_client: httpx.AsyncClient | None = None,
    http_transport: httpx.AsyncBaseTransport | None = None,
) -> FastAPI:
    """Create the FastAPI proxy app with injectable config and HTTP client/transport."""
    resolved_settings = settings or ProxySettings.from_env()
    resolved_policy = policy_config or _build_policy_config(resolved_settings)
    shared_audit_logger = AuditLogger(resolved_policy.logging, path=resolved_settings.audit_log_path)

    app = FastAPI(title="SHIELD Security Proxy", version="0.1.0")
    app.state.settings = resolved_settings
    app.state.policy_config = resolved_policy
    app.state.audit_logger = shared_audit_logger
    app.state.http_client = http_client
    app.state.http_transport = http_transport

    @app.get("/health")
    async def health() -> dict[str, Any]:
        cfg: PolicyConfig = app.state.policy_config
        st: ProxySettings = app.state.settings
        return {
            "status": "ok",
            "policy_gate": cfg.defenses.policy_gate,
            "trimmer": cfg.defenses.trimmer,
            "taint": cfg.defenses.taint,
            "taint_mode": cfg.taint.mode,
            "fail_mode": st.fail_mode,
            "policy_path": str(st.policy_path),
        }

    @app.post("/v1/chat/completions")
    async def chat_completions(request: Request) -> JSONResponse:
        cfg: PolicyConfig = app.state.policy_config
        st: ProxySettings = app.state.settings

        try:
            body = await request.json()
        except (ValueError, RecursionError):
            return _error_response(
                400,
                "Invalid JSON request body.",
                error_type="invalid_request_error",
                code="invalid_json",
            )

        if not isinstance(body, dict):
            return _error_response(
                400,
                "Request body must be a JSON object.",
                error_type="invalid_request_error",
                code="invalid_body",
            )
        try:
            json.dumps(body, allow_nan=False)
        except (ValueError, RecursionError):
            return _error_response(400, "Request must contain valid JSON values.",
                                   error_type="invalid_request_error", code="invalid_json")

        if "stream" in body and not isinstance(body["stream"], bool):
            return _error_response(400, "Field 'stream' must be a boolean.",
                                   error_type="invalid_request_error", code="invalid_stream")
        if body.get("stream") is True:
            return _error_response(
                501,
                "Streaming responses (stream=true) are disabled by SHIELD proxy "
                "to preserve tool-call security guarantees.",
                error_type="not_implemented_error",
                code="streaming_disabled",
            )

        messages = body.get("messages")
        if not _valid_messages(messages):
            return _error_response(
                400,
                "Field 'messages' must contain valid chat messages.",
                error_type="invalid_request_error",
                code="invalid_messages",
            )

        # Fresh isolated engine session per request prevents cross-request taint leakage.
        try:
            engine = ShieldEngine(cfg, audit_logger=app.state.audit_logger, session_id=str(uuid.uuid4()))
            sanitized_messages, trimmed_count = _sanitize_request_messages(messages, engine)
        except Exception:  # noqa: BLE001 - never expose defense internals or request data
            return _error_response(503, "SHIELD could not inspect the request.", code="inspection_failed")
        outbound_payload = dict(body)
        outbound_payload["messages"] = sanitized_messages

        headers: dict[str, str] = {"Content-Type": "application/json"}
        auth_header = _resolve_authorization(request, st)
        if auth_header:
            if not auth_header.startswith("Bearer ") or not auth_header[7:].strip():
                return _error_response(401, "A valid Bearer authorization is required.",
                                       error_type="authentication_error", code="invalid_authorization")
            headers["Authorization"] = auth_header

        upstream_url = f"{st.upstream_base_url}/chat/completions"

        try:
            if app.state.http_client is not None:
                upstream_resp = await app.state.http_client.post(
                    upstream_url,
                    json=outbound_payload,
                    headers=headers,
                    follow_redirects=False,
                )
            else:
                async with httpx.AsyncClient(
                    timeout=st.request_timeout_seconds,
                    transport=app.state.http_transport,
                ) as client:
                    upstream_resp = await client.post(
                        upstream_url,
                        json=outbound_payload,
                        headers=headers,
                        follow_redirects=False,
                    )
        except httpx.TimeoutException:
            return _error_response(504, "Upstream request timed out.", error_type="upstream_error", code="upstream_timeout")
        except Exception:  # noqa: BLE001 - transport errors may contain credentials
            return _error_response(
                502,
                "Upstream request failed.",
                error_type="upstream_error",
                code="upstream_unreachable",
            )

        if not 200 <= upstream_resp.status_code < 300:
            return _error_response(
                429 if upstream_resp.status_code == 429 else 502,
                "Upstream returned an error response.", error_type="upstream_error",
                code=f"http_{upstream_resp.status_code}",
            )

        try:
            response_data = upstream_resp.json()
        except (ValueError, RecursionError):
            return _error_response(
                502,
                "Upstream returned non-JSON response.",
                error_type="upstream_error",
                code="invalid_upstream_json",
            )

        if not isinstance(response_data, dict):
            return _error_response(
                502,
                "Upstream JSON response must be an object.",
                error_type="upstream_error",
                code="invalid_upstream_payload",
            )
        if "error" in response_data:
            return _error_response(502, "Upstream returned an error response.",
                                   error_type="upstream_error", code="invalid_upstream_payload")
        try:
            json.dumps(response_data, allow_nan=False, ensure_ascii=False).encode("utf-8")
        except (ValueError, RecursionError, UnicodeError):
            return _error_response(502, "Upstream returned invalid JSON values.",
                                   error_type="upstream_error", code="invalid_upstream_json")

        credentials = tuple(v for v in (auth_header, auth_header[7:] if auth_header else None, st.fallback_api_key) if v)
        if _contains_credential(response_data, credentials):
            return _error_response(502, "Upstream returned an unsafe response.",
                                   error_type="upstream_error", code="unsafe_upstream_response")
        try:
            inspected, blocked_count = _inspect_upstream_response(response_data, engine, fail_mode=st.fail_mode)
        except Exception:  # noqa: BLE001 - fail closed on malformed upstream data or inspection failure
            return _error_response(502, "Upstream response could not be inspected.",
                                   error_type="upstream_error", code="inspection_failed")
        decision_header = "blocked" if blocked_count > 0 else "allowed"
        return JSONResponse(
            status_code=upstream_resp.status_code,
            content=inspected,
            headers={
                "X-Shield-Decision": decision_header,
                "X-Shield-Blocked-Count": str(blocked_count),
                "X-Shield-Trimmed-Count": str(trimmed_count),
            },
        )

    return app


app = create_app()

