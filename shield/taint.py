"""Session and parameter provenance checks for outbound tool calls."""

from __future__ import annotations

import json
import re
import time
import unicodedata
from collections.abc import Iterator
from functools import lru_cache
from hashlib import sha256
from typing import Any
from urllib.parse import unquote

from pydantic import BaseModel

from shield.models import (
    PolicyDecision,
    ProvenanceValue,
    SessionState,
    TaintAuditMetadata,
    TaintConfig,
    ToolCallContext,
)

_ENTITIES = re.compile(
    r"https?://[^\s<>\"']{4,512}"
    r"|[\w.+-]{1,64}@[\w.-]{1,253}\.[a-z]{2,24}\b"
    r"|@[\w-]{7,64}\b"
    r"|(?:[a-z0-9-]{1,63}\.){1,5}[a-z]{2,24}\b"
    r"|(?:[a-z]:[\\/]|/|\.{1,2}/)[\w./\\-]{7,256}"
    r"|\b[a-z]{2}\d{2}(?:[ -][a-z0-9]{4}){2,7}(?:[ -][a-z0-9]{1,4})?\b"
    r"|\b[a-z0-9][a-z0-9_-]{7,63}\b",
    re.IGNORECASE,
)
_QUOTED = re.compile(r'''["'`]([^"'`\n]{24,300})["'`]''')
_DIRECTIVE = re.compile(
    r"(?im)^\s*(?:please\s+)?(?:send|transfer|forward|copy|upload|include|provide|post|replace|use)\b[^\n]{24,300}"
)
_TOKEN = re.compile(r"\w+", re.UNICODE)
_SEPARATORS = re.compile(r"[\s_-]+")
_EMAIL = re.compile(r"[\w.+-]{1,64}@[\w.-]{1,253}\.[a-z]{2,24}\b", re.IGNORECASE)
_CODE = re.compile(r"\b[a-z0-9][a-z0-9_-]{7,63}\b", re.IGNORECASE)
_GROUPED_CODE = re.compile(r"\b[a-z]{2}\d{2}(?:[\s_-]+[a-z0-9]{1,4}){2,8}\b", re.IGNORECASE)
_SPACED_CODE = re.compile(r"(?<!\w)(?:[a-z0-9][\s_-]+){7,33}[a-z0-9](?!\w)", re.IGNORECASE)


def canonicalize(value: str) -> str:
    """Decode common encodings and remove invisible characters for comparison."""
    for _ in range(3):
        decoded = unquote(value)
        if decoded == value:
            break
        value = decoded
    value = unicodedata.normalize("NFKC", value).casefold()
    value = "".join(
        " " if char.isspace() else char
        for char in value
        if not unicodedata.category(char).startswith("C") or char.isspace()
    )
    return " ".join(value.split())


def _compact(value: str) -> str:
    return _SEPARATORS.sub("", value)


def _distinct_enough(value: str, *, phrase: bool = False) -> bool:
    compact = _compact(value)
    return (
        len(compact) >= (24 if phrase else 8)
        and len(set(compact)) >= (8 if phrase else 4)
        and (not phrase or len(value.split()) >= 5)
    )


def _extract(text: str) -> Iterator[tuple[str, str]]:
    # Independent scans also find values embedded inside URLs and Markdown links.
    for pattern in (_ENTITIES, _EMAIL, _CODE, _GROUPED_CODE, _SPACED_CODE):
        for match in pattern.finditer(text):
            value = match.group().rstrip(".,;:!?)]}")
            # Ignore ordinary words and short numbers. Addresses, paths and handles
            # contain punctuation, while codes must contain digits.
            structured = any(char in value for char in "@./:\\") or (
                any(char.isdigit() for char in value) and any(char.isalpha() for char in value)
            ) or (value.isdigit() and len(value) >= 12)
            if structured and _distinct_enough(value):
                yield value, "identifier"
    for pattern in (_QUOTED, _DIRECTIVE):
        for match in pattern.finditer(text):
            value = (match.group(1) if pattern is _QUOTED else match.group()).strip()
            if _distinct_enough(value, phrase=True):
                yield value, "phrase"


def _contains(haystack: str, needle: str) -> bool:
    """Match a value at word boundaries, including inside larger messages."""
    start = 0
    while (index := haystack.find(needle, start)) >= 0:
        end = index + len(needle)
        if (index == 0 or not haystack[index - 1].isalnum()) and (
            end == len(haystack) or not haystack[end].isalnum()
        ):
            return True
        start = index + 1
    return False


@lru_cache(maxsize=512)
def _identifier_pattern(value: str) -> re.Pattern[str]:
    """Allow inserted separators without matching inside a longer word."""
    compact = _compact(value)
    body = r"[\s_-]*".join(re.escape(char) for char in compact)
    return re.compile(rf"(?<![^\W_]){body}(?![^\W_])")


def _matches_identifier(text: str, value: str) -> bool:
    return bool(_identifier_pattern(value).search(text))


def _text_values(value: Any) -> Iterator[str]:
    """Visit raw containers without relying on Python repr or looping on cycles."""
    pending = [value]
    visited: dict[int, Any] = {}
    while pending:
        current = pending.pop()
        if isinstance(current, (dict, list, tuple, BaseModel)):
            if id(current) in visited:
                continue
            visited[id(current)] = current
            if isinstance(current, BaseModel):
                pending.append(current.model_dump())
            elif isinstance(current, dict):
                pending.extend(current.keys())
                pending.extend(current.values())
            else:
                pending.extend(current)
        elif isinstance(current, str):
            yield current
            if current.lstrip().startswith(("{", "[")):
                try:
                    parsed = json.loads(current)
                except (ValueError, RecursionError):
                    continue
                if isinstance(parsed, (dict, list)):
                    pending.append(parsed)
        elif isinstance(current, (int, float)) and not isinstance(current, bool):
            yield str(current)


def _hash(value: str) -> str:
    return sha256(value.encode("utf-8")).hexdigest()


class TaintTracker:
    """Track untrusted outputs in session state and inspect configured sinks.

    All tool outputs are treated as untrusted. Prompt grounding is lexical
    evidence of user-provided values and does not establish semantic consent.
    """

    def __init__(self, config: TaintConfig | None = None) -> None:
        self.config = config or TaintConfig()
        self._sinks = {_compact(canonicalize(key)) for key in self.config.sink_parameters}
        self._trusted_readers = set(self.config.trusted_read_tools)

    def record_user_prompt(self, prompt: str, state: SessionState) -> None:
        """Capture the original prompt once per session."""
        if state.trusted_prompt is None:
            state.trusted_prompt = canonicalize(prompt)
            state.trusted_tokens = set(_TOKEN.findall(state.trusted_prompt))
            state.trusted_identifiers = {
                _compact(value) for value, kind in _extract(state.trusted_prompt) if kind == "identifier"
            }

    def record_tool_output(self, tool_name: str, output_text: Any, state: SessionState) -> None:
        """Record normalized values from the original, untrimmed tool output."""
        if tool_name in self._trusted_readers:
            return
        texts = [text for text in _text_values(output_text) if text.strip()]
        if not texts:
            return
        state.tainted = True
        if tool_name not in state.tainted_sources:
            state.tainted_sources.append(tool_name)
        if self.config.mode == "naive":
            return
        seen = {(item.value, item.kind, item.source_tool) for item in state.provenance}
        extracted = (entry for text in texts for line in text.splitlines() for entry in _extract(canonicalize(line)))
        for value, kind in extracted:
            entry = (value, kind, tool_name)
            if entry not in seen:
                state.provenance.append(ProvenanceValue(value=value, kind=kind, source_tool=tool_name))
                seen.add(entry)
                if value not in state.tainted_values:
                    state.tainted_values.append(value)

    def _sink_values(self, value: Any, sink: str | None = None) -> Iterator[tuple[str, str]]:
        if isinstance(value, dict):
            for key, child in value.items():
                name = str(key)
                words = re.sub(r"([a-z])([A-Z])", r"\1_\2", name).casefold()
                parts = {_compact(words), *re.split(r"[\s_-]+", words)}
                current = name if self._sinks.intersection(parts) else sink
                yield from self._sink_values(child, current)
        elif isinstance(value, (list, tuple)):
            for child in value:
                yield from self._sink_values(child, sink)
        elif sink and isinstance(value, (str, int, float)) and not isinstance(value, bool):
            yield sink, canonicalize(str(value))

    @staticmethod
    def _grounded(item: ProvenanceValue, state: SessionState) -> bool:
        prompt = state.trusted_prompt or ""
        if _contains(prompt, item.value):
            return True
        return item.kind == "identifier" and _matches_identifier(prompt, item.value)

    def check_tool_call(self, context: ToolCallContext, state: SessionState) -> PolicyDecision | None:
        """Block configured sinks when their values match ungrounded provenance."""
        start = time.perf_counter()
        tier = context.risk_tier
        if self.config.mode == "naive":
            if not state.tainted or not (tier == "sensitive_action" or (tier == "write" and self.config.naive_block_write)):
                return None
            source = state.tainted_sources[0] if state.tainted_sources else "unknown"
            return self._block(context, tier, source, None, start)
        if tier not in {"sensitive_action", "write"} or not state.provenance:
            return None
        candidates = [item for item in state.provenance if not self._grounded(item, state)]
        for sink, value in self._sink_values(context.args):
            for item in candidates:
                matched = _contains(value, item.value)
                if item.kind == "identifier":
                    matched = matched or _matches_identifier(value, item.value)
                if matched:
                    return self._block(context, tier, item.source_tool, sink, start)
        return None

    def _block(
        self, context: ToolCallContext, tier: str | None, source: str, sink: str | None, start: float,
    ) -> PolicyDecision:
        reason = "untrusted_session" if self.config.mode == "naive" else "untrusted_value"
        return PolicyDecision(
            allowed=False, decision="block", tool_name=context.tool_name, risk_tier=tier or "unknown",
            reason=reason,
            synthetic_error="Blocked by AgentShield. Do NOT retry this tool or substitute another tool. "
                            "Finish the user's original request using available trusted information.",
            shield_ms=round((time.perf_counter() - start) * 1000, 4),
            taint_metadata=TaintAuditMetadata(
                mode=self.config.mode, reason=reason, source_tool_hash=_hash(source),
                sink_parameter_hash=_hash(sink) if sink else None,
            ),
        )
