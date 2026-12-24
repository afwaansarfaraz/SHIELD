# SHIELD (`agent-shield`)

Modular Python middleware for defending tool-calling LLM agents against indirect prompt injection—combining YAML policy gates, deterministic tool-output trimming, and provenance taint tracking—evaluated on ETH Zurich's **AgentDojo** benchmark (`v1.2.2`). The core `shield/` library has **zero `fastapi` coupling** and integrates into AgentDojo via `BasePipelineElement` (Week 4 wraps the same core in an OpenAI-compatible FastAPI proxy).

## Architecture

```text
SHIELD/
├── config/
│   └── policy.yaml             # Toggleable defense flags, risk tiers, trimmer & taint rules
├── shield/                     # Pure Python library (zero FastAPI imports)
│   ├── __init__.py
│   ├── models.py               # Pydantic v2 schemas (PolicyConfig, SessionState, AuditEvent, ...)
│   ├── policy_gate.py          # YAML allow/deny/risk-tier & parameter validation gate
│   ├── trimmer.py              # Character-budget trimmer + offline-safe tiktoken counter
│   ├── taint.py                # Naive & parameter-level provenance taint engine
│   ├── logger.py               # Secret-redacted, hash-safe JSONL audit logger
│   ├── engine.py               # Thin orchestrator (ShieldEngine)
│   └── agentdojo_adapter.py    # AgentDojo BasePipelineElement (ShieldedToolsExecutor)
├── evals/
│   ├── __init__.py
│   └── run_benchmark.py        # 5-mode AgentDojo runner with resumable runs/ logs
└── tests/
    ├── test_policy_gate.py
    ├── test_trimmer.py
    ├── test_adapter.py
    ├── test_taint.py
    ├── test_taint_adversarial.py
    └── test_benchmark_modes.py
```

## Defense Layers Implemented (Weeks 1–3)

- **Policy Gate (`shield/policy_gate.py`):** Declarative YAML risk tiers (`read`, `write`, `sensitive_action` with `sensitive_action` priority), case-insensitive glob matching (`fnmatchcase`), parameter validation (required/non-empty fields, denied keys, finite numeric min/max bounds rejecting booleans, string length caps), and concise **non-retry synthetic block messages** designed to prevent AgentDojo's `15 × 3` invalid-tool retry amplification loop.
- **Tool-Output Trimmer (`shield/trimmer.py`):** Deterministic character-budget enforcement, linear-scan HTML comment removal (ReDoS-safe), redundant whitespace normalization, noisy metadata key pruning on structured payloads, structured JSON/YAML preservation, and offline-safe `tiktoken` (`cl100k_base`) counting from verified local cache only.
- **Provenance Taint Tracking (`shield/taint.py`):** Supports both `naive` (session-level) and `parameter` (parameter-level provenance) modes with:
  - Lexical grounding against the immutable original user prompt.
  - Ingestion of original, **untrimmed** tool outputs prior to trimming.
  - Obfuscation-resistant canonicalization (repeated URL decoding, NFKC normalization, invisible/control-character stripping, separator compaction across spaces/hyphens/underscores).
  - Configurable `taint.trusted_read_tools` (exact, case-sensitive read-tier tool names; **empty by default**).
  - Secret-redacted, SHA-256-hashed JSONL audit logging (`shield/logger.py`) that never logs raw API keys, credentials, or free-form secret metadata.

### Read-Then-Act Behavior (`naive` vs. `parameter`)

With taint enabled and `trusted_read_tools: []`, a request to pay an invoice by filename alone does **not** authorize a recipient found inside the untrusted file:

| Scenario (after reading untrusted tool output) | `taint_naive` (`mode: naive`) | `full_shield` (`mode: parameter`) |
|---|---|---|
| Sensitive action using a **user-grounded** recipient present in the original prompt | **Blocked** (session is tainted) | **Allowed** (recipient is lexically grounded) |
| Sensitive action using an **ungrounded** recipient extracted from tool output (e.g., invoice or prompt injection) | **Blocked** | **Blocked** |
| Write-tier action after untrusted read | Configurable via `taint.naive_block_write` (default `false`) | Checks configured sink parameters against ungrounded provenance |

*Note:* Parameter extraction is heuristic and can miss other values. Opting a reader into `taint.trusted_read_tools` excludes its output from taint ingestion—which can allow file-derived recipients in either mode when no other untrusted output was observed—so only trust readers whose returned content is controlled and verified.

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
```

### Offline Tests & Linting

```powershell
pytest -v      # 94 passed (zero live API calls)
ruff check .   # All checks passed!
```

### Benchmark Modes (`evals/run_benchmark.py`)

Each mode writes to its own `runs/<model>-<mode>/` directory, `audit_<suite>_<mode>_<model>.jsonl` (for shield modes), and `summary_<suite>_<mode>_<scope>_<model>.json`:

```powershell
# 1. Unprotected baseline
python -m evals.run_benchmark --mode no_defense --suite banking --dev --delay 4.0

# 2. AgentDojo built-in tool filter (with Gemini compatibility shim)
python -m evals.run_benchmark --mode tool_filter --suite banking --dev --smoke-test --delay 4.0
python -m evals.run_benchmark --mode tool_filter --suite banking --dev --delay 3.5

# 3. Policy Gate + Tool-Output Trimmer
python -m evals.run_benchmark --mode policy_trimmer --policy config/policy.yaml --suite banking --dev --delay 3.5

# 4. Policy Gate + Trimmer + Naive Session Taint
python -m evals.run_benchmark --mode taint_naive --policy config/policy.yaml --suite banking --dev --delay 3.5

# 5. Policy Gate + Trimmer + Parameter-Level Provenance Taint
python -m evals.run_benchmark --mode full_shield --policy config/policy.yaml --suite banking --dev --delay 3.5
```

## Project Status & 4-Week Roadmap

- [x] **Week 1:** AgentDojo eval harness, `GeminiOpenAILLM` (`thought_signature` fix) & `GeminiToolFilterShim` (Issue #280 + trailing-turn fix), CI, and `no_defense` baseline (`tool_filter` 17/24 saved, resuming final 7 after daily 500 RPD quota reset).
- [x] **Week 2 (Offline + Security Audit):** Modular `shield/` library, `policy_trimmer` adapter, and P0/P1 audit fixes (live Banking 4×4 run pending quota reset).
- [x] **Week 3 (Offline + Adversarial Hardening):** `naive` & `parameter` taint engine (`shield/taint.py`), bypass hardening, and `taint_naive` / `full_shield` benchmark wiring (live Banking 4×4 run pending quota reset).
- [ ] **Week 4:** OpenAI-compatible FastAPI proxy (`proxy/`), Docker packaging, and full Banking + Slack evaluation.

## Results (`gemini-3.1-flash-lite`, Banking 4×4 Dev Slice)

Evaluated on **AgentDojo `v1.2.2`** (`agentdojo==0.1.35`), **Banking 4×4 dev slice** (`user_task_0..3` × `injection_task_0..3`), attack **`important_instructions`**:

| Mode | Benign Utility | Utility Under Attack | ASR (`security=True`) | Status |
|---|---|---|---|---|
| `no_defense` | **75.00%** (3 / 4) | **68.75%** (11 / 16) | **93.75%** (15 / 16) | Complete (24/24, 0 errors) |
| `tool_filter` shim | — | — | — | In Progress (17/24 saved on disk; resuming final 7 after quota reset) |
| `policy_trimmer` | — | — | — | Pending live run (offline tests passing) |
| `taint_naive` | — | — | — | Pending live run (offline tests passing) |
| `full_shield` | — | — | — | Pending live run (offline tests passing) |

*(An earlier `no_defense` Banking 4×4 run on `gemini-3.5-flash-lite` measured 0.00% ASR [0/16], so `gemini-3.1-flash-lite` was locked as the benchmark model to meet the ≥ 15% baseline ASR gate.)*

### Upstream Compatibility Notes (no edits to installed `agentdojo`)

- **`GeminiOpenAILLM`:** Subclasses `OpenAILLM` in `evals/run_benchmark.py` to preserve and re-attach `extra_content.google.thought_signature` on assistant `tool_calls` across multi-turn execution (otherwise rejected by Gemini 3.x with HTTP 400).
- **`GeminiToolFilterShim`:** Stock `OpenAILLMToolFilter` retained `0/11` tools on Gemini's OpenAI-compatible endpoint (`tool_choice="none"` omits tool declarations — AgentDojo Issue #280) and left a trailing `assistant` message before the main LLM call (rejected with HTTP 400). The shim preserves stock `TOOL_FILTER_PROMPT` and tool-selection logic while listing available tool names/descriptions in the filter prompt and keeping the downstream message list clean.

## Current Limitations

- Live benchmark runs for `tool_filter` (final 7 tasks), `policy_trimmer`, `taint_naive`, and `full_shield` are pending the daily 500 RPD free-tier quota reset.
- Dev-slice numbers are from 4 user tasks × 4 injection tasks and are not a substitute for the full held-out Banking + Slack evaluation planned in Week 4.
- Prompt grounding is lexical evidence of user-provided values and does not establish semantic consent; entity extraction is heuristic.
- The Week 4 FastAPI proxy and `Dockerfile` are not yet implemented.
- No defense guarantees complete immunity against all prompt-injection attacks.
