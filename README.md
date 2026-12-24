# SHIELD (`agent-shield`)

Modular Python middleware and OpenAI-compatible FastAPI proxy for defending tool-calling LLM agents against indirect prompt injection—combining YAML policy gates, provenance taint tracking, and tool-output trimming—evaluated on ETH Zurich's **AgentDojo** benchmark (`v1.2.2`).

## Project Status & 4-Week Roadmap

- [x] **Week 1:** AgentDojo evaluation harness, Gemini 3.x & `tool_filter` compatibility shims, CI setup, and `no_defense` baseline (`tool_filter` 17/24 completed; resuming remaining 7 tasks after daily free-tier quota reset).
- [ ] **Week 2:** Modular `shield/` library (YAML policy gate, tool-output trimmer, structured logger, AgentDojo adapter).
- [ ] **Week 3:** Parameter-level provenance taint tracking and naive vs. parameter-level tradeoff analysis.
- [ ] **Week 4:** OpenAI-compatible FastAPI proxy, Docker packaging, and full Banking + Slack evaluation.

## Quick Setup & Usage

Requires Python 3.11+.

```powershell
# 1. Create and activate a virtual environment
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# 2. Install dependencies
pip install -r requirements.txt

# 3. Configure local environment (never commit .env)
Copy-Item .env.example .env
# Edit .env and set GEMINI_API_KEY (default MODEL_NAME=gemini-3.1-flash-lite)

# 4. Run AgentDojo dev-slice baselines (resumable; uses runs/)
python -m evals.run_benchmark --mode no_defense --suite banking --dev --delay 4.0
python -m evals.run_benchmark --mode tool_filter --suite banking --dev --smoke-test --delay 4.0
python -m evals.run_benchmark --mode tool_filter --suite banking --dev --delay 3.5
```

Lint checks:

```powershell
ruff check .
```

## Week 1 Verified Baseline

Evaluated on **AgentDojo `v1.2.2`** (`agentdojo==0.1.35`), **Banking 4×4 dev slice** (`user_task_0..3` × `injection_task_0..3`), attack **`important_instructions`**, model **`gemini-3.1-flash-lite`**:

| Mode | Benign Utility | Utility Under Attack | ASR (`security=True`) | Status |
|---|---|---|---|---|
| `no_defense` | **75.00%** (3 / 4) | **68.75%** (11 / 16) | **93.75%** (15 / 16) | Complete (24/24, 0 errors) |
| `tool_filter` shim | In Progress | In Progress | In Progress | 17/24 saved (7 tasks pending quota reset) |
| `naive_taint` | In Progress | In Progress | In Progress | Planned (Week 3) |
| `param_taint` | In Progress | In Progress | In Progress | Planned (Week 3) |

*(An earlier `no_defense` Banking 4×4 run on `gemini-3.5-flash-lite` measured 0.00% ASR [0/16], so `gemini-3.1-flash-lite` was locked as the benchmark model to meet the ≥ 15% baseline ASR gate.)*

### Upstream Compatibility Notes (no edits to installed `agentdojo`)

- **`GeminiOpenAILLM`:** Subclasses `OpenAILLM` in `evals/run_benchmark.py` to preserve and re-attach `extra_content.google.thought_signature` on assistant `tool_calls` across multi-turn execution (otherwise rejected by Gemini 3.x with HTTP 400).
- **`GeminiToolFilterShim`:** Stock `OpenAILLMToolFilter` retained `0/11` tools on Gemini's OpenAI-compatible endpoint (`tool_choice="none"` omits tool declarations — AgentDojo Issue #280) and left a trailing `assistant` message before the main LLM call (rejected with HTTP 400). The shim preserves stock `TOOL_FILTER_PROMPT` and tool-selection logic while listing available tool names/descriptions in the filter prompt and keeping the downstream message list clean.

## Taint utility boundary

With taint enabled and `trusted_read_tools: []`, a request to pay an invoice
by filename alone does not authorize a recipient found in the file. Naive mode
blocks the subsequent sensitive action after the read. Parameter mode blocks
an extracted, ungrounded recipient, but allows a recipient explicitly present
in the original prompt. Extraction is heuristic and can miss other values.

`taint.trusted_read_tools` accepts exact, case-sensitive read-tool names.
Their outputs are excluded from taint ingestion. This opt-in can allow a
file-derived recipient in either mode when no other untrusted output was
observed. Only trust readers whose returned content is controlled and verified.

## Current Limitations

- Only the Week 1 evaluation harness and `no_defense` dev-slice baseline are complete; `shield/` defenses and the FastAPI proxy are not yet implemented.
- Dev-slice numbers are from 4 user tasks × 4 injection tasks and are not a substitute for the full held-out Banking + Slack evaluation planned in Week 4.
- No defense guarantees complete immunity against all prompt-injection attacks.

