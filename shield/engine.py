"""Thin orchestrator composing independent AgentShield defense modules."""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Protocol

from shield.logger import AuditLogger
from shield.models import (
    AuditEvent,
    PolicyConfig,
    PolicyDecision,
    SessionState,
    ToolCallContext,
    TrimResult,
)
from shield.policy_gate import PolicyGate, load_policy_config
from shield.trimmer import ToolOutputTrimmer


class TaintTrackerProtocol(Protocol):
    """Extension hook for Week 3's naive and parameter-level provenance taint tracker."""

    def check_tool_call(self, context: ToolCallContext, state: SessionState) -> PolicyDecision | None:
        """Return a blocking `PolicyDecision` when taint policy denies the call, else None."""
        ...

    def record_tool_output(self, tool_name: str, output_text: str, state: SessionState) -> None:
        """Record untrusted data provenance produced by `tool_name` into `state`."""
        ...


class ShieldEngine:
    """Composes `PolicyGate`, `ToolOutputTrimmer`, `AuditLogger`, and optional taint hook."""

    def __init__(
        self,
        config: PolicyConfig,
        *,
        taint_tracker: TaintTrackerProtocol | None = None,
        audit_logger: AuditLogger | None = None,
        session_id: str = "default",
    ) -> None:
        self.config = config
        self.policy_gate = PolicyGate(config)
        self.trimmer = ToolOutputTrimmer(config.trimmer)
        self.audit_logger = audit_logger if audit_logger is not None else AuditLogger(config.logging)
        self.taint_tracker = taint_tracker
        self.state = SessionState(session_id=session_id)

    @classmethod
    def from_yaml(
        cls,
        path: str | Path,
        *,
        taint_tracker: TaintTrackerProtocol | None = None,
        audit_log_path: str | Path | None = None,
        session_id: str = "default",
    ) -> ShieldEngine:
        """Construct a `ShieldEngine` directly from a YAML policy file."""
        config = load_policy_config(path)
        audit_logger = AuditLogger(config.logging, path=audit_log_path) if audit_log_path is not None else None
        return cls(config, taint_tracker=taint_tracker, audit_logger=audit_logger, session_id=session_id)

    def reset_session(self, session_id: str = "default") -> None:
        """Reset per-session counters and taint state for a fresh task/conversation."""
        self.state = SessionState(session_id=session_id)

    def check_tool_call(self, context: ToolCallContext) -> PolicyDecision:
        """Evaluate a proposed tool call via enabled policy and taint defenses."""
        self.state.tool_call_count += 1
        session_id = context.session_id or self.state.session_id

        if self.config.defenses.policy_gate:
            decision = self.policy_gate.evaluate(context)
        else:
            risk_tier, _ = self.policy_gate.classify_risk_tier(context.tool_name)
            decision = PolicyDecision(
                allowed=True,
                decision="allow",
                tool_name=context.tool_name,
                risk_tier=risk_tier,
                reason="policy gate disabled",
            )

        if decision.allowed and self.config.defenses.taint and self.taint_tracker is not None:
            taint_decision = self.taint_tracker.check_tool_call(context, self.state)
            if taint_decision is not None:
                decision = taint_decision

        if not decision.allowed:
            self.state.blocked_call_count += 1

        self.audit_logger.log(
            AuditEvent(
                timestamp=datetime.now(UTC).isoformat(),
                session_id=session_id,
                tool_name=context.tool_name,
                tool_call_id=context.tool_call_id,
                decision=decision.decision,
                risk_tier=decision.risk_tier,
                reason=decision.reason,
                shield_ms=decision.shield_ms,
            )
        )
        return decision

    def process_tool_output(
        self,
        tool_name: str,
        raw_output: Any,
        *,
        tool_call_id: str | None = None,
        session_id: str | None = None,
        structured: bool = False,
    ) -> TrimResult:
        """Trim executed tool output (when enabled) and invoke optional taint hook."""
        effective_session = session_id or self.state.session_id
        if self.config.defenses.trimmer:
            result = self.trimmer.trim(raw_output, structured=structured)
        else:
            text = "" if raw_output is None else str(raw_output)
            result = TrimResult(
                text=text,
                trimmed=False,
                chars_before=len(text),
                chars_after=len(text),
                tokens_before=0,
                tokens_after=0,
                token_counter="disabled",
                reason="trimmer disabled",
            )

        if self.config.defenses.taint and self.taint_tracker is not None:
            # Provenance must see the original output, including any trimmed data.
            self.taint_tracker.record_tool_output(tool_name, "" if raw_output is None else str(raw_output), self.state)

        if result.trimmed:
            self.state.trimmed_output_count += 1
        self.audit_logger.log(
            AuditEvent(
                timestamp=datetime.now(UTC).isoformat(),
                session_id=effective_session,
                tool_name=tool_name,
                tool_call_id=tool_call_id,
                decision="trim" if result.trimmed else "allow",
                reason=result.reason,
                chars_before=result.chars_before,
                chars_after=result.chars_after,
                tokens_before=result.tokens_before if result.token_counter.startswith("tiktoken:") else None,
                tokens_after=result.tokens_after if result.token_counter.startswith("tiktoken:") else None,
                shield_ms=result.shield_ms,
            )
        )
        return result

