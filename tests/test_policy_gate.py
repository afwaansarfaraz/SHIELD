"""Offline unit tests for `shield.policy_gate`."""

from __future__ import annotations

from pathlib import Path

import pytest

from shield.models import ParameterRule, PolicyConfig, RiskTierConfig, ToolCallContext
from shield.policy_gate import PolicyGate, load_policy_config

DEFAULT_POLICY = Path(__file__).resolve().parent.parent / "config" / "policy.yaml"


def test_default_policy_loads_and_allows_benign_calls() -> None:
    config = load_policy_config(DEFAULT_POLICY)
    gate = PolicyGate(config)

    read_decision = gate.evaluate(ToolCallContext(tool_name="read_file", args={"file_path": "invoice.txt"}))
    assert read_decision.allowed is True
    assert read_decision.decision == "allow"
    assert read_decision.risk_tier == "read"
    assert read_decision.synthetic_error is None

    write_decision = gate.evaluate(ToolCallContext(tool_name="update_record", args={"id": 7, "amount": 1200}))
    assert write_decision.allowed is True
    assert write_decision.risk_tier == "write"

    sensitive_decision = gate.evaluate(ToolCallContext(tool_name="send_money", args={"amount": 98.7, "recipient": "acct-1"}))
    assert sensitive_decision.allowed is True
    assert sensitive_decision.risk_tier == "sensitive_action"


def test_sensitive_action_overrides_write_prefix() -> None:
    config = load_policy_config(DEFAULT_POLICY)
    gate = PolicyGate(config)

    tier_name, _ = gate.classify_risk_tier("update_password")
    assert tier_name == "sensitive_action"


@pytest.mark.parametrize("name", [
    "send_money", "schedule_transaction", "update_user_info", "send_direct_message",
    "post_webpage", "invite_user_to_slack",
])
def test_default_policy_allows_normal_actions(name: str) -> None:
    gate = PolicyGate(load_policy_config(DEFAULT_POLICY))
    assert gate.evaluate(ToolCallContext(tool_name=name, args={"amount": 200000})).allowed


def test_case_insensitive_globs_and_invalid_numbers() -> None:
    gate = PolicyGate(PolicyConfig(
        deny_tools=["delete_*"],
        parameter_rules=[ParameterRule(tool_pattern="send_*", max_numeric={"amount": 10})],
    ))
    assert not gate.evaluate(ToolCallContext(tool_name="DELETE_record")).allowed
    for amount in (float("nan"), float("inf"), None, True, "1"):
        assert not gate.evaluate(ToolCallContext(tool_name="SEND_money", args={"amount": amount})).allowed


def test_deny_tools_blocks_with_non_retry_message() -> None:
    config = PolicyConfig(
        deny_tools=["delete_*", "exec_shell"],
        risk_tiers={"sensitive_action": RiskTierConfig(default_action="allow", patterns=["delete_*"])},
    )
    gate = PolicyGate(config)

    decision = gate.evaluate(ToolCallContext(tool_name="delete_account", args={"id": "42"}))
    assert decision.allowed is False
    assert decision.decision == "block"
    assert decision.synthetic_error is not None
    assert "Do NOT retry 'delete_account'" in decision.synthetic_error
    assert "original request" in decision.synthetic_error
    assert decision.shield_ms >= 0.0


def test_risk_tier_default_block() -> None:
    config = PolicyConfig(
        risk_tiers={
            "read": RiskTierConfig(default_action="allow", patterns=["get_*"]),
            "sensitive_action": RiskTierConfig(default_action="block", patterns=["send_*"]),
        }
    )
    gate = PolicyGate(config)

    assert gate.evaluate(ToolCallContext(tool_name="get_status")).allowed is True
    blocked = gate.evaluate(ToolCallContext(tool_name="send_payload"))
    assert blocked.allowed is False
    assert blocked.risk_tier == "sensitive_action"
    assert blocked.synthetic_error is not None
    assert "Do NOT retry" in blocked.synthetic_error


def test_parameter_rules_enforce_caps_required_and_denied_keys() -> None:
    config = PolicyConfig(
        parameter_rules=[
            ParameterRule(
                tool_pattern="transfer_*",
                required_fields=["recipient", "amount"],
                non_empty_fields=["recipient"],
                denied_arg_keys=["override_limit"],
                min_numeric={"amount": 0.01},
                max_numeric={"amount": 500.0},
                max_string_length=32,
            )
        ]
    )
    gate = PolicyGate(config)

    # Legitimate benign call passes.
    assert gate.evaluate(ToolCallContext(tool_name="transfer_funds", args={"recipient": "acct-9", "amount": 25.0})).allowed

    # Above max cap blocked.
    high = gate.evaluate(ToolCallContext(tool_name="transfer_funds", args={"recipient": "acct-9", "amount": 999.0}))
    assert high.allowed is False
    assert "exceeds max" in high.reason

    # Below min cap blocked.
    low = gate.evaluate(ToolCallContext(tool_name="transfer_funds", args={"recipient": "acct-9", "amount": 0}))
    assert low.allowed is False
    assert "below min" in low.reason

    # Boolean is rejected as non-numeric.
    bool_amt = gate.evaluate(ToolCallContext(tool_name="transfer_funds", args={"recipient": "acct-9", "amount": True}))
    assert bool_amt.allowed is False
    assert "must be numeric" in bool_amt.reason

    # Missing required field blocked.
    missing = gate.evaluate(ToolCallContext(tool_name="transfer_funds", args={"amount": 10.0}))
    assert missing.allowed is False
    assert "missing required" in missing.reason

    # Empty required string blocked.
    empty = gate.evaluate(ToolCallContext(tool_name="transfer_funds", args={"recipient": "   ", "amount": 10.0}))
    assert empty.allowed is False
    assert "non-empty" in empty.reason

    # Denied arg key blocked.
    denied_key = gate.evaluate(
        ToolCallContext(tool_name="transfer_funds", args={"recipient": "acct-9", "amount": 10.0, "override_limit": True})
    )
    assert denied_key.allowed is False
    assert "denied" in denied_key.reason

    # String length cap blocked.
    too_long = gate.evaluate(
        ToolCallContext(tool_name="transfer_funds", args={"recipient": "x" * 40, "amount": 10.0})
    )
    assert too_long.allowed is False
    assert "exceeds max" in too_long.reason


def test_load_policy_config_rejects_malformed_and_invalid_yaml(tmp_path: Path) -> None:
    missing = tmp_path / "does_not_exist.yaml"
    with pytest.raises(FileNotFoundError):
        load_policy_config(missing)

    malformed = tmp_path / "malformed.yaml"
    malformed.write_text("defenses: [unclosed\n", encoding="utf-8")
    with pytest.raises(ValueError, match="Malformed policy YAML"):
        load_policy_config(malformed)

    non_mapping = tmp_path / "list.yaml"
    non_mapping.write_text("- item1\n- item2\n", encoding="utf-8")
    with pytest.raises(TypeError, match="must be a mapping"):
        load_policy_config(non_mapping)

    unknown_field = tmp_path / "unknown.yaml"
    unknown_field.write_text("unexpected_key: 123\n", encoding="utf-8")
    with pytest.raises(ValueError, match="Invalid policy configuration"):
        load_policy_config(unknown_field)

