"""Configuration for the SHIELD OpenAI-compatible FastAPI proxy."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator

DEFAULT_UPSTREAM_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai"
DEFAULT_POLICY_PATH = Path("config/policy.yaml")
DEFAULT_AUDIT_LOG_PATH = Path("runs/proxy_audit.jsonl")


class ProxySettings(BaseModel):
    """Runtime settings loaded from environment variables (never logs secrets)."""

    model_config = ConfigDict(hide_input_in_errors=True)

    upstream_base_url: str = DEFAULT_UPSTREAM_BASE_URL
    policy_path: Path = DEFAULT_POLICY_PATH
    audit_log_path: Path = DEFAULT_AUDIT_LOG_PATH
    fail_mode: Literal["closed", "open"] = "closed"
    taint_enabled: bool = True
    taint_mode: Literal["naive", "parameter"] = "parameter"
    request_timeout_seconds: float = Field(default=60.0, gt=0.0)
    fallback_api_key: str | None = Field(default=None, exclude=True, repr=False)

    @field_validator("upstream_base_url")
    @classmethod
    def validate_upstream_url(cls, value: str) -> str:
        parts = urlsplit(value)
        if (parts.scheme not in {"http", "https"} or not parts.hostname or parts.username is not None
                or parts.password is not None or parts.query or parts.fragment):
            raise ValueError("upstream URL must be an HTTP(S) base URL without credentials or query")
        return value.rstrip("/")

    @classmethod
    def from_env(cls) -> ProxySettings:
        """Build `ProxySettings` from `SHIELD_*` / standard API environment variables."""
        raw_fail_mode = os.environ.get("SHIELD_FAIL_MODE", "closed").strip().lower()
        fail_mode: Literal["closed", "open"] = "open" if raw_fail_mode == "open" else "closed"

        raw_taint_mode = os.environ.get("SHIELD_TAINT_MODE", "parameter").strip().lower()
        taint_mode: Literal["naive", "parameter"] = "naive" if raw_taint_mode == "naive" else "parameter"

        raw_taint_enabled = os.environ.get("SHIELD_TAINT_ENABLED", "true").strip().lower()
        taint_enabled = raw_taint_enabled not in {"0", "false", "no", "off"}

        upstream = os.environ.get("SHIELD_UPSTREAM_BASE_URL") or os.environ.get(
            "OPENAI_BASE_URL", DEFAULT_UPSTREAM_BASE_URL
        )
        policy_path = Path(os.environ.get("SHIELD_POLICY_PATH", str(DEFAULT_POLICY_PATH)))
        audit_log_path = Path(os.environ.get("SHIELD_AUDIT_LOG_PATH", str(DEFAULT_AUDIT_LOG_PATH)))
        timeout = float(os.environ.get("SHIELD_UPSTREAM_TIMEOUT", "60.0"))
        fallback_key = (os.environ.get("SHIELD_UPSTREAM_API_KEY") or os.environ.get("GEMINI_API_KEY")
                        or os.environ.get("OPENAI_API_KEY"))

        return cls(
            upstream_base_url=upstream.rstrip("/"),
            policy_path=policy_path,
            audit_log_path=audit_log_path,
            fail_mode=fail_mode,
            taint_enabled=taint_enabled,
            taint_mode=taint_mode,
            request_timeout_seconds=timeout,
            fallback_api_key=fallback_key,
        )


