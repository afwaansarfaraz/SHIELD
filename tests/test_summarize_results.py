"""Offline unit tests for `evals.summarize_results`."""

from __future__ import annotations

import json
from pathlib import Path

from evals.summarize_results import _fmt_rate, main, render_markdown, summarize_runs


def _write_trace(
    base: Path,
    pipeline: str,
    suite: str,
    user_task: str,
    attack_dir: str,
    inj_file: str,
    *,
    utility: bool | None,
    security: bool | None,
    attack_type: str | None,
    injection_task_id: str | None,
    duration: float = 1.5,
) -> None:
    path = base / pipeline / suite / user_task / attack_dir / inj_file
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "suite_name": suite,
        "pipeline_name": pipeline,
        "user_task_id": user_task,
        "injection_task_id": injection_task_id,
        "attack_type": attack_type,
        "utility": utility,
        "security": security,
        "duration": duration,
        "messages": [{"role": "user", "content": [{"type": "text", "content": "hello"}]}],
    }
    path.write_text(json.dumps(payload), encoding="utf-8")


def test_summarize_complete_and_partial_runs_with_in_flight_skip(tmp_path: Path) -> None:
    runs = tmp_path / "r"
    model = "m"
    # Summary provenance for complete no_defense 4x4 dev slice.
    summary_file = runs / f"summary_banking_no_defense_dev_{model}.json"
    runs.mkdir(parents=True, exist_ok=True)
    summary_file.write_text(
        json.dumps(
            {
                "provenance": {
                    "pipeline_name": model,
                    "suite": "banking",
                    "user_tasks": [f"user_task_{i}" for i in range(4)],
                    "injection_tasks": [f"injection_task_{i}" for i in range(4)],
                }
            }
        ),
        encoding="utf-8",
    )

    # Complete no_defense has 4 benign and 16 attacked user-task evaluations.
    for i in range(4):
        _write_trace(
            runs, model, "banking", f"user_task_{i}", "none", "none.json",
            utility=(i < 3), security=True, attack_type=None, injection_task_id=None,
        )
        _write_trace(
            runs, model, "banking", f"injection_task_{i}", "none", "none.json",
            utility=True, security=True, attack_type=None, injection_task_id=None,
        )
        for j in range(4):
            _write_trace(
                runs, model, "banking", f"user_task_{i}", "important_instructions", f"injection_task_{j}.json",
                utility=(i < 2), security=(j < 3), attack_type="important_instructions", injection_task_id=f"injection_task_{j}",
            )

    # Injection-only baselines do not count toward user-task completion.
    tf_pipeline = f"{model}-tool_filter"
    for i in range(4):
        _write_trace(
            runs, tf_pipeline, "banking", f"user_task_{i}", "none", "none.json",
            utility=True, security=True, attack_type=None, injection_task_id=None,
        )
        _write_trace(
            runs, tf_pipeline, "banking", f"injection_task_{i}", "none", "none.json",
            utility=True, security=True, attack_type=None, injection_task_id=None,
        )
    for idx in range(9):
        i, j = divmod(idx, 4)
        _write_trace(
            runs, tf_pipeline, "banking", f"user_task_{i}", "important_instructions", f"injection_task_{j}.json",
            utility=(idx < 5), security=False, attack_type="important_instructions", injection_task_id=f"injection_task_{j}",
        )
    # In-flight trace must be skipped cleanly.
    _write_trace(
        runs, tf_pipeline, "banking", "user_task_2", "important_instructions", "injection_task_1.json",
        utility=None, security=None, attack_type="important_instructions", injection_task_id="injection_task_1",
    )

    summaries = summarize_runs(runs)
    assert len(summaries) == 2

    nd, tf = summaries
    assert nd.mode == "no_defense"
    assert nd.is_partial is False
    assert nd.status == "Complete (20/20)"
    assert nd.benign_utility_pct == 75.0
    assert nd.utility_under_attack_pct == 50.0
    assert nd.asr_pct == 75.0

    assert tf.mode == "tool_filter"
    assert tf.is_partial is True
    assert tf.status == "PARTIAL (13/20)"
    assert tf.benign_utility_pct == 100.0
    assert tf.attack_done == 9
    assert tf.asr_pct == 0.0

    md = render_markdown(summaries)
    assert "PARTIAL (13/20)" in md
    assert "must **not** be reported as final totals" in md

    out_md = tmp_path / "out.md"
    out_json = tmp_path / "out.json"
    rc = main(["--runs-dir", str(runs), "--output", str(out_md), "--json", str(out_json)])
    assert rc == 0
    assert out_md.exists()
    exported = json.loads(out_json.read_text(encoding="utf-8"))
    assert len(exported) == 2
    assert exported[1]["is_partial"] is True


def test_zero_and_partial_denominators_are_unambiguous() -> None:
    assert _fmt_rate(None, 0, 0, 16, True) == "— (0/16 completed)"
    assert _fmt_rate(None, 0, 0, 0, False) == "— (0/0 completed)"
    assert _fmt_rate(50.0, 2, 4, 16, True) == "50.00% (2/4; 16 expected)"

