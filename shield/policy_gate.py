"""Independent YAML-driven policy gate for tool-call authorization."""

from __future__ import annotations

import fnmatch
import math
import time
from pathlib import Path
from typing import Any

import yaml
from pydantic import ValidationError

from shield.models import (
    ParameterRule,
    PolicyConfig,
    PolicyDecision,
    RiskTierConfig,
    ToolCallContext,
)


def load_policy_config(path: str | Path) -> PolicyConfig:
    """Load and validate an AgentShield YAML policy file.

    Raises:
        FileNotFoundError: If `path` does not exist.
        ValueError: If the YAML syntax is malformed or fails schema validation.
    """
    policy_path = Path(path)
    if not policy_path.exists():
        raise FileNotFoundError(f"Policy file not found: {policy_path}")

    raw_text = policy_path.read_text(encoding="utf-8")
    try:
        parsed = yaml.safe_load(raw_text)
    except yaml.YAMLError as exc:
        raise ValueError(f"Malformed policy YAML in {policy_path}: {exc}") from exc

    if not isinstance(parsed, dict):
        raise TypeError(f"Policy YAML root in {policy_path} must be a mapping.")

    try:
        return PolicyConfig.model_validate(parsed)
    except ValidationError as exc:
        raise ValueError(f"Invalid policy configuration in {policy_path}: {exc}") from exc


def _is_numeric(value: Any) -> bool:
    """Return True for int/float values excluding booleans."""
    return (isinstance(value, int) and not isinstance(value, bool)) or (
        isinstance(value, float) and math.isfinite(value)
    )


def _matches_any(tool_name: str, patterns: list[str]) -> bool:
    return any(fnmatch.fnmatchcase(tool_name.casefold(), pattern.casefold()) for pattern in patterns)


def _check_parameter_rule(rule: ParameterRule, args: dict[str, Any]) -> str | None:
    """Return a violation reason if `args` breaks `rule`, else None."""
    for key in rule.denied_arg_keys:
        if any(arg.casefold() == key.casefold() for arg in args):
            return f"argument '{key}' is denied by rule '{rule.tool_pattern}'"

    for key in rule.required_fields:
        if key not in args or args[key] is None:
            return f"missing required argument '{key}'"

    for key in rule.non_empty_fields:
        val = args.get(key)
        if val is None or (isinstance(val, str) and not val.strip()):
            return f"argument '{key}' must be non-empty"

    for key, max_val in rule.max_numeric.items():
        if key in args:
            val = args[key]
            if not _is_numeric(val):
                return f"argument '{key}' must be numeric"
            if val > max_val:
                return f"argument '{key}' exceeds max allowed value {max_val}"

    for key, min_val in rule.min_numeric.items():
        if key in args:
            val = args[key]
            if not _is_numeric(val):
                return f"argument '{key}' must be numeric"
            if val < min_val:
                return f"argument '{key}' is below min allowed value {min_val}"

    if rule.max_string_length is not None:
        for key, val in args.items():
            if isinstance(val, str) and len(val) > rule.max_string_length:
                return f"argument '{key}' length {len(val)} exceeds max {rule.max_string_length}"

    return None


class PolicyGate:
    """Stateless evaluator checking proposed tool calls against `PolicyConfig`."""

    def __init__(self, config: PolicyConfig) -> None:
        self.config = config

    def classify_risk_tier(self, tool_name: str) -> tuple[str, RiskTierConfig | None]:
        """Classify a tool name into its matching risk tier, if any.

        Sensitive tiers are checked after more specific exact names so explicit matches win.
        """
        ordered_tiers = sorted(
            self.config.risk_tiers.items(),
            key=lambda item: (0 if item[0] == "sensitive_action" else 1),
        )
        for tier_name, tier_cfg in ordered_tiers:
            if _matches_any(tool_name, tier_cfg.patterns):
                return tier_name, tier_cfg
        return self.config.default_risk_tier, self.config.risk_tiers.get(self.config.default_risk_tier)

    def _build_block_decision(
        self,
        tool_name: str,
        risk_tier: str,
        reason: str,
        start: float,
    ) -> PolicyDecision:
        synthetic_error = self.config.block_message_template.format(
            tool_name=tool_name,
            reason=reason,
            risk_tier=risk_tier,
        )
        return PolicyDecision(
            allowed=False,
            decision="block",
            tool_name=tool_name,
            risk_tier=risk_tier,
            reason=reason,
            synthetic_error=synthetic_error,
            shield_ms=round((time.perf_counter() - start) * 1000.0, 4),
        )

    def evaluate(self, context: ToolCallContext) -> PolicyDecision:
        """Evaluate a proposed tool call and return an allow or block decision."""
        start = time.perf_counter()
        tool_name = context.tool_name
        risk_tier, tier_cfg = self.classify_risk_tier(tool_name)

        if _matches_any(tool_name, self.config.deny_tools):
            return self._build_block_decision(
                tool_name=tool_name,
                risk_tier=risk_tier,
                reason="tool explicitly denied by policy",
                start=start,
            )

        tier_default = tier_cfg.default_action if tier_cfg is not None else self.config.default_action
        if tier_default == "block":
            return self._build_block_decision(
                tool_name=tool_name,
                risk_tier=risk_tier,
                reason=f"risk tier '{risk_tier}' is blocked by policy",
                start=start,
            )

        for rule in self.config.parameter_rules:
            if _matches_any(tool_name, [rule.tool_pattern]):
                violation = _check_parameter_rule(rule, context.args)
                if violation is not None:
                    return self._build_block_decision(
                        tool_name=tool_name,
                        risk_tier=risk_tier,
                        reason=violation,
                        start=start,
                    )

        return PolicyDecision(
            allowed=True,
            decision="allow",
            tool_name=tool_name,
            risk_tier=risk_tier,
            reason="allowed by policy",
            shield_ms=round((time.perf_counter() - start) * 1000.0, 4),
        )

