"""Independent secret-free JSONL audit logger for AgentShield."""

from __future__ import annotations

import json
import re
from datetime import UTC, datetime
from hashlib import sha256
from pathlib import Path

from shield.models import AuditEvent, LoggingConfig

_BEARER_RE = re.compile(r"(?i)\bbearer\s+[A-Za-z0-9._\-]{8,}")
_API_KEY_PREFIX_RE = re.compile(r"\b(?:AIza|sk-)[A-Za-z0-9_\-]{12,}")
_KV_SECRET_RE = re.compile(
    r"(?i)\b(api_key|apikey|authorization|token|secret|password|credential)\s*[:=]\s*[^\s,;\"']+"
)


def _reason_category(event: AuditEvent) -> str:
    """Return fixed labels without serializing potentially sensitive reasons."""
    if event.decision != "block":
        return {"allow": "allowed", "trim": "trimmed"}[event.decision]
    if event.taint_metadata is not None:
        return event.taint_metadata.reason
    if event.reason.startswith("tool explicitly denied"):
        return "tool denied"
    if event.reason.startswith("risk tier"):
        return "risk tier blocked"
    if event.reason.startswith("missing required"):
        return "required argument missing"
    return "policy blocked"


def sanitize_text(text: str, extra_redact_keys: tuple[str, ...] = ()) -> str:
    """Redact credential-like tokens and key/value secrets from log metadata strings."""
    cleaned = _BEARER_RE.sub("Bearer [REDACTED]", text)
    cleaned = _API_KEY_PREFIX_RE.sub("[REDACTED_KEY]", cleaned)
    cleaned = _KV_SECRET_RE.sub(lambda m: f"{m.group(1)}=[REDACTED]", cleaned)
    if extra_redact_keys:
        for key in extra_redact_keys:
            escaped = re.escape(key)
            cleaned = re.sub(
                rf"(?i)\b({escaped})\s*[:=]\s*[^\s,;\"']+",
                lambda m: f"{m.group(1)}=[REDACTED]",
                cleaned,
            )
    return cleaned


class AuditLogger:
    """Appends structured, secret-free `AuditEvent` records to a JSONL file."""

    def __init__(self, config: LoggingConfig | None = None, path: str | Path | None = None) -> None:
        self.config = config or LoggingConfig()
        self.path = Path(path) if path is not None else Path(self.config.path)

    def log(self, event: AuditEvent) -> None:
        """Write metadata only, using opaque references for free-form identifiers."""
        if not self.config.enabled:
            return
        # Free-form strings can contain arbitrary credentials that pattern-based
        # redaction cannot recognize. Never serialize them into the audit file.
        record = event.model_dump(exclude_none=True, exclude={
            "timestamp", "session_id", "tool_name", "tool_call_id", "risk_tier", "reason",
        })
        try:
            record["timestamp"] = datetime.fromisoformat(event.timestamp).astimezone(UTC).isoformat()
        except ValueError:
            record["timestamp"] = datetime.now(UTC).isoformat()
        for key in ("session_id", "tool_name", "tool_call_id", "risk_tier"):
            value = getattr(event, key)
            if value is not None:
                record[key] = "sha256:" + sha256(value.encode("utf-8")).hexdigest()
        record["reason"] = _reason_category(event)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.path.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(record, ensure_ascii=False) + "\n")

