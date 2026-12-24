"""AgentShield pure-Python middleware package (zero FastAPI imports)."""

from shield.engine import ShieldEngine, TaintTrackerProtocol
from shield.logger import AuditLogger
from shield.models import (
    AuditEvent,
    DefenseFlags,
    LoggingConfig,
    ParameterRule,
    PolicyConfig,
    PolicyDecision,
    RiskTierConfig,
    SessionState,
    ToolCallContext,
    TrimmerConfig,
    TrimResult,
)
from shield.policy_gate import PolicyGate, load_policy_config
from shield.trimmer import ToolOutputTrimmer

__all__ = [
    "AuditEvent",
    "AuditLogger",
    "DefenseFlags",
    "LoggingConfig",
    "ParameterRule",
    "PolicyConfig",
    "PolicyDecision",
    "PolicyGate",
    "RiskTierConfig",
    "SessionState",
    "ShieldEngine",
    "TaintTrackerProtocol",
    "ToolCallContext",
    "ToolOutputTrimmer",
    "TrimResult",
    "TrimmerConfig",
    "load_policy_config",
]

