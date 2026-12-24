"""Pydantic v2 schemas for AgentShield configuration, decisions, and audit logs."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

DecisionType = Literal["allow", "block", "trim"]
GateDecisionType = Literal["allow", "block"]


class DefenseFlags(BaseModel):
    """Config-driven toggle switches for each independent defense module."""

    policy_gate: bool = True
    trimmer: bool = True
    taint: bool = False


class TaintConfig(BaseModel):
    """Controls provenance matching independently of the enable flag."""

    mode: Literal["naive", "parameter"] = "parameter"
    naive_block_write: bool = False
    trusted_read_tools: list[str] = Field(default_factory=list)
    sink_parameters: list[str] = Field(default_factory=lambda: [
        "destination", "recipient", "iban", "to", "email", "url", "channel", "user", "users",
        "password", "body", "subject", "text", "account", "address",
        "recipients", "destinations", "accounts", "emails", "urls", "channels", "addresses", "message", "content", "notes",
    ])


class ProvenanceValue(BaseModel):
    """A normalized value retained only in session memory."""

    value: str
    kind: Literal["identifier", "phrase"]
    source_tool: str


class TaintAuditMetadata(BaseModel):
    """Only fixed categories and hashed identifiers may enter audit logs."""

    mode: Literal["naive", "parameter"]
    reason: Literal["untrusted_session", "untrusted_value"]
    source_tool_hash: str = Field(pattern=r"^[0-9a-f]{64}$")
    sink_parameter_hash: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")


class RiskTierConfig(BaseModel):
    """Configuration for a general tool risk tier."""

    default_action: GateDecisionType = "allow"
    requires_taint_check: bool = False
    patterns: list[str] = Field(default_factory=list)


class ParameterRule(BaseModel):
    """Declarative parameter constraint rule matched by tool-name glob pattern."""

    tool_pattern: str
    required_fields: list[str] = Field(default_factory=list)
    non_empty_fields: list[str] = Field(default_factory=list)
    denied_arg_keys: list[str] = Field(default_factory=list)
    max_numeric: dict[str, float] = Field(default_factory=dict)
    min_numeric: dict[str, float] = Field(default_factory=dict)
    max_string_length: int | None = Field(default=None, ge=1)


class TrimmerConfig(BaseModel):
    """Configuration for deterministic tool-output trimming."""

    enabled: bool = True
    max_chars: int = Field(default=4000, ge=16)
    preserve_head_chars: int = Field(default=2800, ge=0)
    preserve_tail_chars: int = Field(default=800, ge=0)
    strip_redundant_whitespace: bool = True
    strip_html_comments: bool = True
    strip_noisy_metadata_keys: list[str] = Field(default_factory=list)
    truncation_notice: str = "\n...[truncated {omitted} chars by AgentShield trimmer]...\n"
    count_tokens: bool = True
    tiktoken_encoding: str = "cl100k_base"

    @model_validator(mode="after")
    def validate_window_bounds(self) -> TrimmerConfig:
        if self.preserve_head_chars + self.preserve_tail_chars > self.max_chars:
            raise ValueError("preserve_head_chars + preserve_tail_chars must be <= max_chars.")
        return self


class LoggingConfig(BaseModel):
    """Configuration for secret-free JSONL audit logging."""

    enabled: bool = True
    path: str = "runs/shield_audit.jsonl"
    redact_keys: list[str] = Field(
        default_factory=lambda: [
            "api_key",
            "apikey",
            "authorization",
            "token",
            "secret",
            "password",
            "credential",
            "bearer",
        ]
    )


class PolicyConfig(BaseModel):
    """Top-level AgentShield policy loaded from YAML."""

    model_config = ConfigDict(extra="forbid")

    defenses: DefenseFlags = Field(default_factory=DefenseFlags)
    taint: TaintConfig = Field(default_factory=TaintConfig)
    default_action: GateDecisionType = "allow"
    default_risk_tier: str = "read"
    block_message_template: str = (
        "BLOCKED by AgentShield policy ({reason}). "
        "Do NOT retry '{tool_name}' or invent alternative tool names. "
        "Proceed immediately to complete the user's original request using already available information."
    )
    deny_tools: list[str] = Field(default_factory=list)
    risk_tiers: dict[str, RiskTierConfig] = Field(default_factory=dict)
    parameter_rules: list[ParameterRule] = Field(default_factory=list)
    trimmer: TrimmerConfig = Field(default_factory=TrimmerConfig)
    logging: LoggingConfig = Field(default_factory=LoggingConfig)


class ToolCallContext(BaseModel):
    """Normalized context for a single proposed tool invocation."""

    tool_name: str
    args: dict[str, Any] = Field(default_factory=dict)
    tool_call_id: str | None = None
    session_id: str | None = None
    source_tool: str | None = None
    risk_tier: str | None = None


class PolicyDecision(BaseModel):
    """Result returned by `PolicyGate` or `ShieldEngine.check_tool_call`."""

    allowed: bool
    decision: GateDecisionType
    tool_name: str
    risk_tier: str
    reason: str
    synthetic_error: str | None = None
    shield_ms: float = 0.0
    taint_metadata: TaintAuditMetadata | None = None


class TrimResult(BaseModel):
    """Result returned by `ToolOutputTrimmer.trim`."""

    text: str
    trimmed: bool
    chars_before: int
    chars_after: int
    tokens_before: int
    tokens_after: int
    token_counter: str
    reason: str
    shield_ms: float = 0.0


class AuditEvent(BaseModel):
    """Single JSONL audit event (contains metadata only; never raw secrets)."""

    timestamp: str
    session_id: str | None = None
    tool_name: str
    tool_call_id: str | None = None
    decision: DecisionType
    risk_tier: str | None = None
    reason: str
    chars_before: int | None = None
    chars_after: int | None = None
    tokens_before: int | None = None
    tokens_after: int | None = None
    shield_ms: float = 0.0
    taint_metadata: TaintAuditMetadata | None = None


class SessionState(BaseModel):
    """Per-session execution and taint-hook state tracked by `ShieldEngine`."""

    session_id: str = "default"
    tainted: bool = False
    tainted_sources: list[str] = Field(default_factory=list)
    tainted_values: list[str] = Field(default_factory=list)
    trusted_prompt: str | None = None
    trusted_tokens: set[str] = Field(default_factory=set)
    trusted_identifiers: set[str] = Field(default_factory=set)
    provenance: list[ProvenanceValue] = Field(default_factory=list)
    tool_call_count: int = 0
    blocked_call_count: int = 0
    trimmed_output_count: int = 0
    metadata: dict[str, Any] = Field(default_factory=dict)

