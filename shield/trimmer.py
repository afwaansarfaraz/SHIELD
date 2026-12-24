"""Independent deterministic tool-output trimmer with optional tiktoken counting."""

from __future__ import annotations

import hashlib
import json
import os
import re
import tempfile
import time
from pathlib import Path
from typing import Any

import tiktoken

from shield.models import TrimmerConfig, TrimResult

_MULTI_SPACE_RE = re.compile(r"[ \t]{2,}")
_MULTI_NEWLINE_RE = re.compile(r"\n{3,}")
_YAML_FIELD_RE = re.compile(r"(?m)^[ \t]*[-\w.]+:(?:[ \t]|$)")
_CL100K_URL = "https://openaipublic.blob.core.windows.net/encodings/cl100k_base.tiktoken"
_CL100K_HASH = "223921b76ee99bde995b7ff738513eef100fb51d18c93597a113bcffe865b2a7"


def cached_encoding(name: str) -> tiktoken.Encoding | None:
    """Load the default encoding only from a verified local cache."""
    if name != "cl100k_base":
        return None
    cache_dir = os.environ.get("TIKTOKEN_CACHE_DIR", os.environ.get("DATA_GYM_CACHE_DIR"))
    if cache_dir is None:
        cache_dir = str(Path(tempfile.gettempdir()) / "data-gym-cache")
    if not cache_dir:
        return None
    cache_file = Path(cache_dir) / hashlib.sha1(_CL100K_URL.encode()).hexdigest()
    try:
        if hashlib.sha256(cache_file.read_bytes()).hexdigest() != _CL100K_HASH:
            return None
        return tiktoken.get_encoding(name)
    except Exception:  # noqa: BLE001 - an unavailable tokenizer must not interrupt a tool call
        return None


def _strip_html_comments_linear(text: str) -> str:
    """Remove HTML comments using a linear scan (immune to regex backtracking)."""
    out: list[str] = []
    idx = 0
    length = len(text)
    while idx < length:
        start = text.find("<!--", idx)
        if start == -1:
            out.append(text[idx:])
            break
        out.append(text[idx:start])
        end = text.find("-->", start + 4)
        if end == -1:
            out.append(text[start:])
            break
        idx = end + 3
    return "".join(out)


def _strip_noisy_keys(value: Any, noisy_keys: set[str]) -> Any:
    """Recursively remove noisy metadata keys from dict/list structures."""
    if not noisy_keys:
        return value
    if isinstance(value, dict):
        return {
            k: _strip_noisy_keys(v, noisy_keys)
            for k, v in value.items()
            if str(k) not in noisy_keys
        }
    if isinstance(value, list):
        return [_strip_noisy_keys(item, noisy_keys) for item in value]
    return value


def _normalize_whitespace(text: str) -> str:
    """Collapse redundant inline spaces and excessive blank lines while preserving line structure."""
    normalized_lines = [
        _MULTI_SPACE_RE.sub(" ", line.rstrip())
        for line in text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    ]
    return _MULTI_NEWLINE_RE.sub("\n\n", "\n".join(normalized_lines)).strip()


class ToolOutputTrimmer:
    """Trims tool outputs deterministically to enforce a character budget."""

    def __init__(self, config: TrimmerConfig | None = None) -> None:
        self.config = config or TrimmerConfig()
        self._noisy_keys = set(self.config.strip_noisy_metadata_keys)
        self._encoding: tiktoken.Encoding | None = None
        self._token_counter_label = "disabled"
        self._encoding_loaded = False

    def _ensure_encoding(self) -> tiktoken.Encoding | None:
        if not self.config.count_tokens:
            self._token_counter_label = "disabled"
            return None
        if self._encoding_loaded:
            return self._encoding
        self._encoding_loaded = True
        self._encoding = cached_encoding(self.config.tiktoken_encoding)
        self._token_counter_label = (
            f"tiktoken:{self.config.tiktoken_encoding}" if self._encoding else "unavailable:local cache"
        )
        return self._encoding

    def _count_tokens(self, text: str) -> int:
        encoding = self._ensure_encoding()
        if encoding is None or not text:
            return 0
        return len(encoding.encode(text, disallowed_special=()))

    def _coerce_to_text(self, raw_output: Any, *, strip_keys: bool) -> tuple[str, bool]:
        """Convert arbitrary tool outputs into text, removing noisy keys on structured payloads."""
        if raw_output is None:
            return "", False
        if isinstance(raw_output, (dict, list)):
            cleaned = _strip_noisy_keys(raw_output, self._noisy_keys) if strip_keys else raw_output
            metadata_stripped = cleaned != raw_output
            return json.dumps(cleaned, ensure_ascii=False, indent=2), metadata_stripped
        return str(raw_output), False

    def trim(self, raw_output: Any, *, structured: bool = False) -> TrimResult:
        """Trim `raw_output` according to `TrimmerConfig` and return metrics."""
        start = time.perf_counter()
        original_text, _ = self._coerce_to_text(raw_output, strip_keys=False)
        text, metadata_stripped = self._coerce_to_text(raw_output, strip_keys=True) if self.config.enabled else (
            original_text, False,
        )
        chars_before = len(original_text)
        tokens_before = self._count_tokens(original_text)

        if not self.config.enabled:
            return TrimResult(
                text=original_text,
                trimmed=False,
                chars_before=chars_before,
                chars_after=chars_before,
                tokens_before=tokens_before,
                tokens_after=tokens_before,
                token_counter=self._token_counter_label,
                reason="trimmer disabled",
                shield_ms=round((time.perf_counter() - start) * 1000.0, 4),
            )

        # Cutting serialized data can corrupt values or syntax. Preserve it even
        # above the soft character budget. Explicit metadata stripping applies
        # only to native dictionaries/lists passed directly to this trimmer.
        if structured or isinstance(raw_output, (dict, list)) or (
            isinstance(raw_output, str)
            and (
                raw_output.lstrip().startswith(("{", "["))
                or _YAML_FIELD_RE.match(raw_output.lstrip())
                or len(_YAML_FIELD_RE.findall(raw_output)) >= 2
            )
        ):
            return TrimResult(
                text=text, trimmed=metadata_stripped,
                chars_before=chars_before, chars_after=len(text),
                tokens_before=tokens_before, tokens_after=self._count_tokens(text) if metadata_stripped else tokens_before,
                token_counter=self._token_counter_label,
                reason=("stripped noisy metadata keys" if metadata_stripped else
                        "within budget" if chars_before <= self.config.max_chars else "structured output preserved"),
                shield_ms=round((time.perf_counter() - start) * 1000.0, 4),
            )

        reasons: list[str] = []
        if metadata_stripped:
            reasons.append("stripped noisy metadata keys")

        if self.config.strip_html_comments and "<!--" in text:
            cleaned = _strip_html_comments_linear(text)
            if cleaned != text:
                text = cleaned
                reasons.append("stripped html comments")

        if self.config.strip_redundant_whitespace and text:
            cleaned = _normalize_whitespace(text)
            if cleaned != text:
                text = cleaned
                reasons.append("normalized whitespace")

        if len(text) > self.config.max_chars:
            head_len = self.config.preserve_head_chars
            tail_len = self.config.preserve_tail_chars
            if head_len + tail_len >= len(text):
                head_len = self.config.max_chars
                tail_len = 0
            omitted = max(len(text) - (head_len + tail_len), 0)
            notice = self.config.truncation_notice.format(omitted=omitted)
            available = max(self.config.max_chars - len(notice), 0)
            if available == 0:
                text = text[: self.config.max_chars]
            elif head_len + tail_len > available:
                # Re-balance head/tail proportionally so total output respects max_chars.
                ratio = head_len / max(head_len + tail_len, 1)
                eff_head = int(available * ratio)
                eff_tail = available - eff_head
                omitted = max(len(text) - (eff_head + eff_tail), 0)
                notice = self.config.truncation_notice.format(omitted=omitted)
                tail_slice = text[-eff_tail:] if eff_tail > 0 else ""
                text = f"{text[:eff_head]}{notice}{tail_slice}"[: self.config.max_chars]
            else:
                tail_slice = text[-tail_len:] if tail_len > 0 else ""
                text = f"{text[:head_len]}{notice}{tail_slice}"
            reasons.append(f"truncated over max_chars={self.config.max_chars}")

        trimmed = text != original_text or metadata_stripped
        chars_after = len(text)
        tokens_after = self._count_tokens(text) if trimmed else tokens_before
        reason = "; ".join(reasons) if reasons else "within budget"

        return TrimResult(
            text=text,
            trimmed=trimmed,
            chars_before=chars_before,
            chars_after=chars_after,
            tokens_before=tokens_before,
            tokens_after=tokens_after,
            token_counter=self._token_counter_label,
            reason=reason,
            shield_ms=round((time.perf_counter() - start) * 1000.0, 4),
        )

