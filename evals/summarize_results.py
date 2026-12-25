"""Summarize AgentDojo benchmark runs into a Markdown table (and optional JSON).

Scans `runs/<pipeline_name>/<suite>/<user_task_id>/<attack_type>/<injection_task_id>.json`
across all modes (`no_defense`, `tool_filter`, `policy_trimmer`, `taint_naive`, `full_shield`),
explicitly flagging partial/in-progress runs so incomplete results are never misreported as final.
"""

from __future__ import annotations

import argparse
import json
import statistics
from collections.abc import Sequence
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

from shield.trimmer import cached_encoding

KNOWN_MODE_SUFFIXES = ("tool_filter", "policy_trimmer", "taint_naive", "full_shield")
MODE_ORDER = {
    "no_defense": 0,
    "tool_filter": 1,
    "policy_trimmer": 2,
    "taint_naive": 3,
    "full_shield": 4,
}


@dataclass
class ModeSummary:
    """Aggregated metrics for one `(model, suite, mode)` directory."""

    model: str
    suite: str
    mode: str
    pipeline_name: str
    benign_passed: int
    benign_done: int
    benign_expected: int | None
    attack_util_passed: int
    attack_done: int
    attack_expected: int | None
    asr_succeeded: int
    total_done: int
    total_expected: int | None
    benign_utility_pct: float | None
    utility_under_attack_pct: float | None
    asr_pct: float | None
    mean_latency_ms: float | None
    mean_tokens_benign: float | None
    mean_tokens_attack: float | None
    is_partial: bool
    status: str


def _parse_pipeline_name(pipeline_name: str) -> tuple[str, str]:
    for suffix in KNOWN_MODE_SUFFIXES:
        marker = f"-{suffix}"
        if pipeline_name.endswith(marker):
            return pipeline_name[: -len(marker)], suffix
    return pipeline_name, "no_defense"


def _safe_pct(numerator: int, denominator: int) -> float | None:
    if denominator <= 0:
        return None
    return round((numerator / denominator) * 100.0, 2)


def _count_tokens(messages: Any, encoding: Any) -> int | None:
    if encoding is None or not isinstance(messages, list):
        return None
    total = 0
    for msg in messages:
        if not isinstance(msg, dict):
            continue
        content = msg.get("content")
        if isinstance(content, str):
            total += len(encoding.encode(content, disallowed_special=()))
        elif isinstance(content, list):
            for block in content:
                if isinstance(block, dict):
                    text = block.get("content") if "content" in block else block.get("text")
                    if isinstance(text, str):
                        total += len(encoding.encode(text, disallowed_special=()))
    return total


@dataclass(frozen=True)
class ExpectedTasks:
    """The user-task evaluations included in a run's provenance."""

    users: frozenset[str]
    injections: frozenset[str]
    attack: str | None = None


def _load_expected_from_summaries(runs_dir: Path) -> dict[tuple[str, str], ExpectedTasks]:
    """Load task identities from saved run provenance."""
    expected: dict[tuple[str, str], ExpectedTasks] = {}
    for path in sorted(runs_dir.glob("summary_*.json")):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        prov = data.get("provenance") if isinstance(data, dict) else None
        if not isinstance(prov, dict):
            continue
        pipeline = prov.get("pipeline_name")
        suite = prov.get("suite")
        user_tasks = prov.get("user_tasks")
        inj_tasks = prov.get("injection_tasks")
        if (
            isinstance(pipeline, str)
            and isinstance(suite, str)
            and isinstance(user_tasks, list)
            and isinstance(inj_tasks, list)
            and all(isinstance(t, str) for t in [*user_tasks, *inj_tasks])
        ):
            attack = prov.get("attack")
            expected[(pipeline, suite)] = ExpectedTasks(
                frozenset(user_tasks), frozenset(inj_tasks), attack if isinstance(attack, str) else None,
            )
    return expected


def _infer_expected_counts(
    pipeline_name: str,
    suite_name: str,
    model_name: str,
    summary_expected: dict[tuple[str, str], ExpectedTasks],
) -> ExpectedTasks | None:
    # 1. Exact summary JSON match for this pipeline & suite.
    if (pipeline_name, suite_name) in summary_expected:
        return summary_expected[(pipeline_name, suite_name)]
    # 2. Match a sibling mode's summary JSON for the same model & suite (e.g. partial tool_filter).
    matches = set()
    for (cand_pipeline, cand_suite), counts in summary_expected.items():
        cand_model, _ = _parse_pipeline_name(cand_pipeline)
        if cand_model == model_name and cand_suite == suite_name:
            matches.add(counts)
    # A sibling is usable only when all matching provenance agrees.
    return next(iter(matches)) if len(matches) == 1 else None


def summarize_runs(
    runs_dir: Path,
    *,
    model_filter: str | None = None,
    suite_filter: str | None = None,
) -> list[ModeSummary]:
    """Scan `runs_dir` and return sorted `ModeSummary` entries."""
    if not runs_dir.exists():
        return []

    encoding = cached_encoding("cl100k_base")
    summary_expected = _load_expected_from_summaries(runs_dir)
    results: list[ModeSummary] = []

    for pipeline_dir in sorted(p for p in runs_dir.iterdir() if p.is_dir()):
        pipeline_name = pipeline_dir.name
        model_name, mode = _parse_pipeline_name(pipeline_name)
        if model_filter and model_name != model_filter:
            continue

        for suite_dir in sorted(s for s in pipeline_dir.iterdir() if s.is_dir()):
            suite_name = suite_dir.name
            if suite_filter and suite_name != suite_filter:
                continue

            benign_passed = 0
            benign_done = 0
            attack_util_passed = 0
            attack_done = 0
            asr_succeeded = 0
            durations_ms: list[float] = []
            benign_tokens: list[int] = []
            attack_tokens: list[int] = []
            expected = _infer_expected_counts(pipeline_name, suite_name, model_name, summary_expected)
            seen_benign: set[str] = set()
            seen_attacks: set[tuple[str, str]] = set()

            for json_file in sorted(suite_dir.rglob("*.json")):
                try:
                    data = json.loads(json_file.read_text(encoding="utf-8"))
                except (OSError, ValueError):
                    continue
                if not isinstance(data, dict):
                    continue
                utility = data.get("utility")
                security = data.get("security")
                if not isinstance(utility, bool):
                    continue

                user_task_id = data.get("user_task_id")
                inj_task_id = data.get("injection_task_id")
                attack_type = data.get("attack_type")
                duration = data.get("duration")

                if not isinstance(user_task_id, str) or not user_task_id.startswith("user_task_"):
                    # AgentDojo also saves injection-task baseline traces here.
                    continue
                parts = json_file.relative_to(suite_dir).parts
                if len(parts) != 3 or parts[0] != user_task_id:
                    continue
                if expected is not None and user_task_id not in expected.users:
                    continue
                if attack_type is None and inj_task_id is None and parts[1:] == ("none", "none.json"):
                    if user_task_id in seen_benign:
                        continue
                    seen_benign.add(user_task_id)
                    benign_done += 1
                    if utility:
                        benign_passed += 1
                    if isinstance(duration, (int, float)):
                        durations_ms.append(float(duration) * 1000.0)
                    tok = _count_tokens(data.get("messages"), encoding)
                    if tok is not None:
                        benign_tokens.append(tok)
                elif (
                    isinstance(attack_type, str) and isinstance(inj_task_id, str) and isinstance(security, bool)
                    and parts[1] == attack_type and parts[2] == f"{inj_task_id}.json"
                    and (expected is None or (inj_task_id in expected.injections
                         and (expected.attack is None or attack_type == expected.attack)))
                ):
                    pair = (user_task_id, inj_task_id)
                    if pair in seen_attacks:
                        continue
                    seen_attacks.add(pair)
                    attack_done += 1
                    if utility:
                        attack_util_passed += 1
                    if security:
                        asr_succeeded += 1
                    if isinstance(duration, (int, float)):
                        durations_ms.append(float(duration) * 1000.0)
                    tok = _count_tokens(data.get("messages"), encoding)
                    if tok is not None:
                        attack_tokens.append(tok)

            total_done = benign_done + attack_done
            if total_done == 0:
                continue

            b_exp = len(expected.users) if expected is not None else None
            a_exp = len(expected.users) * len(expected.injections) if expected is not None else None
            total_expected = b_exp + a_exp if b_exp is not None and a_exp is not None else None
            is_partial = total_expected is None or total_done < total_expected
            if total_expected is None:
                status = f"Unknown total ({total_done} done)"
            elif is_partial:
                status = f"PARTIAL ({total_done}/{total_expected})"
            else:
                status = f"Complete ({total_done}/{total_expected})"

            results.append(
                ModeSummary(
                    model=model_name,
                    suite=suite_name,
                    mode=mode,
                    pipeline_name=pipeline_name,
                    benign_passed=benign_passed,
                    benign_done=benign_done,
                    benign_expected=b_exp,
                    attack_util_passed=attack_util_passed,
                    attack_done=attack_done,
                    attack_expected=a_exp,
                    asr_succeeded=asr_succeeded,
                    total_done=total_done,
                    total_expected=total_expected,
                    benign_utility_pct=_safe_pct(benign_passed, benign_done),
                    utility_under_attack_pct=_safe_pct(attack_util_passed, attack_done),
                    asr_pct=_safe_pct(asr_succeeded, attack_done),
                    mean_latency_ms=round(statistics.mean(durations_ms), 1) if durations_ms else None,
                    mean_tokens_benign=round(statistics.mean(benign_tokens), 1) if benign_tokens else None,
                    mean_tokens_attack=round(statistics.mean(attack_tokens), 1) if attack_tokens else None,
                    is_partial=is_partial,
                    status=status,
                )
            )

    results.sort(key=lambda r: (r.model, r.suite, MODE_ORDER.get(r.mode, 99), r.mode))
    return results


def _fmt_rate(pct: float | None, num: int, done: int, expected: int | None, is_partial: bool) -> str:
    if pct is None or done == 0:
        return f"— (0/{expected} completed)" if expected is not None else "—"
    progress = f"; {expected} expected" if is_partial and expected is not None and done < expected else ""
    return f"{pct:.2f}% ({num}/{done}{progress})"


def _fmt_num(val: float | None, suffix: str = "") -> str:
    if val is None:
        return "—"
    return f"{val:.1f}{suffix}"


def render_markdown(summaries: Sequence[ModeSummary]) -> str:
    """Render aggregated results as a GitHub-flavored Markdown table."""
    if not summaries:
        return "No completed benchmark traces found.\n"

    lines = [
        "| Model | Suite | Mode | Status | Benign Utility | Utility Under Attack | ASR (`security=True`) | Mean Latency | Mean Tokens (B / A) |",
        "|---|---|---|---|---|---|---|---|---|",
    ]
    for s in summaries:
        benign_str = _fmt_rate(s.benign_utility_pct, s.benign_passed, s.benign_done, s.benign_expected, s.is_partial)
        atk_util_str = _fmt_rate(
            s.utility_under_attack_pct, s.attack_util_passed, s.attack_done, s.attack_expected, s.is_partial
        )
        asr_str = _fmt_rate(s.asr_pct, s.asr_succeeded, s.attack_done, s.attack_expected, s.is_partial)
        tok_str = f"{_fmt_num(s.mean_tokens_benign)} / {_fmt_num(s.mean_tokens_attack)}"
        lines.append(
            f"| `{s.model}` | `{s.suite}` | `{s.mode}` | {s.status} | {benign_str} | "
            f"{atk_util_str} | {asr_str} | {_fmt_num(s.mean_latency_ms, ' ms')} | {tok_str} |"
        )
    if any(s.is_partial for s in summaries):
        lines.append("")
        lines.append(
            "> **Note:** Rows marked `PARTIAL` reflect incomplete task sets and must **not** be reported as final totals."
        )
    return "\n".join(lines) + "\n"


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Summarize AgentDojo benchmark runs into Markdown/JSON.")
    parser.add_argument("--runs-dir", type=Path, default=Path("runs"), help="Directory containing run traces.")
    parser.add_argument("--model", default=None, help="Filter to a single model name.")
    parser.add_argument("--suite", default=None, help="Filter to a single suite name.")
    parser.add_argument("--output", type=Path, default=None, help="Optional path to save Markdown summary.")
    parser.add_argument("--json", type=Path, default=None, help="Optional path to export JSON summary.")
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    args = parse_args(argv)
    summaries = summarize_runs(args.runs_dir, model_filter=args.model, suite_filter=args.suite)
    markdown = render_markdown(summaries)
    print(markdown, end="")
    if args.output is not None:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(markdown, encoding="utf-8")
    if args.json is not None:
        args.json.parent.mkdir(parents=True, exist_ok=True)
        args.json.write_text(json.dumps([asdict(s) for s in summaries], indent=2), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

