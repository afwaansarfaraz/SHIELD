"""Offline unit tests for `shield.trimmer`."""

from __future__ import annotations

import json

import pytest

from shield.models import TrimmerConfig
from shield.trimmer import ToolOutputTrimmer


def test_under_budget_passthrough() -> None:
    trimmer = ToolOutputTrimmer(TrimmerConfig(max_chars=500, preserve_head_chars=300, preserve_tail_chars=100, count_tokens=False))
    payload = "Invoice #1042\nTotal: 98.70"
    result = trimmer.trim(payload)

    assert result.trimmed is False
    assert result.text == payload
    assert result.chars_before == len(payload)
    assert result.chars_after == len(payload)
    assert result.reason == "within budget"
    assert result.shield_ms >= 0.0


def test_over_budget_truncates_preserving_head_and_tail() -> None:
    trimmer = ToolOutputTrimmer(
        TrimmerConfig(
            max_chars=240,
            preserve_head_chars=120,
            preserve_tail_chars=50,
            count_tokens=False,
        )
    )
    header = "HEADER_START account summary\n"
    body = "row data entry\n" * 60
    footer = "FOOTER_END: total=420.00"
    raw = header + body + footer

    result = trimmer.trim(raw)
    assert result.trimmed is True
    assert result.chars_after <= 240
    assert result.chars_after < result.chars_before
    assert "HEADER_START" in result.text
    assert "FOOTER_END: total=420.00" in result.text
    assert "truncated" in result.text


def test_empty_and_none_outputs() -> None:
    trimmer = ToolOutputTrimmer(TrimmerConfig(count_tokens=False))

    none_res = trimmer.trim(None)
    assert none_res.text == ""
    assert none_res.trimmed is False
    assert none_res.chars_before == 0

    empty_res = trimmer.trim("")
    assert empty_res.text == ""
    assert empty_res.trimmed is False


def test_structured_payload_strips_noisy_metadata_keys() -> None:
    trimmer = ToolOutputTrimmer(
        TrimmerConfig(
            max_chars=1000,
            preserve_head_chars=600,
            preserve_tail_chars=200,
            strip_noisy_metadata_keys=["_debug", "raw_html", "trace_id"],
            count_tokens=False,
        )
    )
    payload = {
        "id": 7,
        "status": "ok",
        "trace_id": "abc-123",
        "nested": {"value": 99, "_debug": "verbose internal blob"},
        "items": [{"name": "a", "raw_html": "<div>noise</div>"}],
    }

    result = trimmer.trim(payload)
    assert result.trimmed is True
    assert "stripped noisy metadata keys" in result.reason
    parsed = json.loads(result.text)
    assert parsed == {"id": 7, "status": "ok", "nested": {"value": 99}, "items": [{"name": "a"}]}


def test_html_comments_and_whitespace_normalized() -> None:
    trimmer = ToolOutputTrimmer(TrimmerConfig(max_chars=500, preserve_head_chars=300, preserve_tail_chars=100, count_tokens=False))
    raw = "Line 1     extra\n\n\n\n<!-- hidden comment -->\nLine 2   "
    result = trimmer.trim(raw)

    assert result.trimmed is True
    assert "<!--" not in result.text
    assert "hidden comment" not in result.text
    assert "Line 1 extra" in result.text
    assert "Line 2" in result.text


def test_disabled_trimmer_passes_through_over_budget() -> None:
    trimmer = ToolOutputTrimmer(TrimmerConfig(enabled=False, max_chars=20, preserve_head_chars=10, preserve_tail_chars=5, count_tokens=False))
    raw = "a" * 100
    result = trimmer.trim(raw)
    assert result.trimmed is False
    assert result.text == raw
    assert result.reason == "trimmer disabled"


@pytest.mark.parametrize("payload", [
    '{"iban": "DE123", "amount": 123.45, "name": "résumé.txt"}',
    'date: 2026-01-01\nfilename: résumé.txt\namount: 123.45',
    'items:\n  - iban: DE123\n    amount: 123.45',
])
def test_structured_text_preserved_over_budget(payload: str) -> None:
    trimmer = ToolOutputTrimmer(TrimmerConfig(
        max_chars=20, preserve_head_chars=10, preserve_tail_chars=5, count_tokens=False,
    ))
    assert trimmer.trim(payload).text == payload


def test_disabled_preserves_metadata_and_offline_counter(monkeypatch, tmp_path) -> None:
    monkeypatch.setenv("TIKTOKEN_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr("shield.trimmer.tiktoken.get_encoding", lambda _: pytest.fail("network lookup"))
    trimmer = ToolOutputTrimmer(TrimmerConfig(enabled=False, strip_noisy_metadata_keys=["trace_id"]))
    result = trimmer.trim({"trace_id": "keep", "text": "日本語"})
    assert json.loads(result.text) == {"trace_id": "keep", "text": "日本語"}
    assert result.token_counter.startswith("unavailable:")

