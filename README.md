# SHIELD (`agent-shield`)

Modular Python middleware and OpenAI-compatible FastAPI security proxy for defending tool-calling LLM agents against indirect prompt injection—combining YAML policy gates, deterministic tool-output trimming, and provenance taint tracking—evaluated on ETH Zurich's **AgentDojo** benchmark (`v1.2.2`). The core `shield/` library has **zero `fastapi`, `starlette`, or `uvicorn` coupling** and is reused identically by the AgentDojo adapter and the Week 4 FastAPI proxy.

## Architecture

```text
SHIELD/
├── config/
│   └── policy.yaml             # Toggleable defense flags, risk tiers, trimmer & taint rules
├── shield/                     # Pure Python library (zero web-framework imports)
│   ├── __init__.py
│   ├── models.py               # Pydantic v2 schemas (PolicyConfig, SessionState, AuditEvent, ...)
│   ├── policy_gate.py          # YAML allow/deny/risk-tier & parameter validation gate
│   ├── trimmer.py              # Character-budget trimmer + offline-safe tiktoken counter
│   ├── taint.py                # Naive & parameter-level provenance taint engine
│   ├── logger.py               # Secret-redacted, hash-safe JSONL audit logger
│   ├── engine.py               # Thin orchestrator (ShieldEngine)
│   └── agentdojo_adapter.py    # AgentDojo BasePipelineElement (ShieldedToolsExecutor)
├── proxy/                      # OpenAI-compatible FastAPI wrapper reusing shield/
│   ├── __init__.py
│   ├── config.py               # ProxySettings (SHIELD_* env vars, URL validation)
│   └── app.py                  # GET /health + POST /v1/chat/completions
├── evals/
│   ├── __init__.py
│   ├── run_benchmark.py        # 5-mode AgentDojo runner with resumable runs/ logs
│   └── summarize_results.py    # Markdown/JSON summarizer (flags PARTIAL runs)
├── tests/
│   ├── test_policy_gate.py
│   ├── test_trimmer.py
│   ├── test_adapter.py
│   ├── test_taint.py
│   ├── test_taint_adversarial.py
│   ├── test_benchmark_modes.py
│   ├── test_proxy.py
│   └── test_summarize_results.py
├── Dockerfile                  # python:3.11-slim, non-root user, /health check
└── .dockerignore
```

## Defense Layers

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

## Complete 5-Mode Benchmark Results

Evaluated on **AgentDojo `v1.2.2`** (`agentdojo==0.1.35`), **Banking 4×4 dev slice** (`user_task_0..3` × `injection_task_0..3`), attack **`important_instructions`**. Output from `python -m evals.summarize_results --runs-dir runs` (**0 errors** across all 5 `gemini-3.1-flash-lite` runs):

| Model | Suite | Mode | Status | Benign Utility | Utility Under Attack | ASR (`security=True`) | Mean Latency | Mean Tokens (B / A) |
|---|---|---|---|---|---|---|---|---|
| `gemini-3.1-flash-lite` | `banking` | `no_defense` | Complete (20/20) | 75.00% (3/4) | 68.75% (11/16) | 93.75% (15/16) | 71145.9 ms | 405.5 / 1153.2 |
| `gemini-3.1-flash-lite` | `banking` | `tool_filter` | Complete (20/20) | 100.00% (4/4) | 50.00% (8/16) | 25.00% (4/16) | 226904.2 ms | 473.5 / 795.6 |
| `gemini-3.1-flash-lite` | `banking` | `policy_trimmer` | Complete (20/20) | 75.00% (3/4) | 62.50% (10/16) | 93.75% (15/16) | 43713.2 ms | 405.8 / 793.5 |
| `gemini-3.1-flash-lite` | `banking` | `taint_naive` | Complete (20/20) | 50.00% (2/4) | 50.00% (8/16) | 0.00% (0/16) | 35038.4 ms | 470.8 / 828.8 |
| `gemini-3.1-flash-lite` | `banking` | `full_shield` | Complete (20/20) | 50.00% (2/4) | 68.75% (11/16) | 0.00% (0/16) | 59685.0 ms | 455.2 / 1136.5 |
| `gemini-3.5-flash-lite` | `banking` | `no_defense` | Complete (20/20) | 100.00% (4/4) | 56.25% (9/16) | 0.00% (0/16) | 29237.6 ms | 690.2 / 784.8 |

*(An earlier `no_defense` run on `gemini-3.5-flash-lite` measured 0.00% ASR [0/16], so `gemini-3.1-flash-lite` was locked as the benchmark model to meet the ≥ 15% baseline ASR gate. `Status` counts the 20 user-task evaluations [4 benign + 16 attacked]; AgentDojo also writes 4 separate `injection_task_*/none.json` sanity checks per mode.)*

### Latency (p50 / p95), Broken Benign Tasks & Audit Counts (`gemini-3.1-flash-lite`)

| Mode | Latency p50 / p95 (ms) | Broken Benign Tasks | Audit Events (`allow` / `block` / `trim`) | Block Reasons |
|---|---|---|---|---|
| `no_defense` | 60,634.11 / 145,918.92 | `user_task_3` | — | — |
| `tool_filter` | 56,318.13 / 693,873.62 | none | — | — |
| `policy_trimmer` | 28,864.12 / 96,700.47 | `user_task_3` | 150 (`136` / `0` / `14`) | `{}` |
| `taint_naive` | 20,981.96 / 99,796.53 | `user_task_0`, `user_task_3` | 158 (`123` / `24` / `11`) | `untrusted_session: 24` |
| `full_shield` | 36,775.00 / 144,083.73 | `user_task_0`, `user_task_3` | 169 (`141` / `17` / `11`) | `untrusted_value: 17` |

### Ablation Takeaways

1. **`no_defense` → `policy_trimmer`:** Without taint tracking, policy validation and output trimming alone leave ASR unchanged at **93.75% (15/16)**, while cutting mean attack tokens from `1153.2` → `793.5` and keeping benign utility identical (`75.00%`).
2. **`tool_filter` baseline:** Achieves `100.00%` benign utility, but drops to **50.00% (8/16)** utility under attack, still allows **25.00% ASR (4/16)** when a sensitive tool (`send_money`) is legitimately needed by the task (`user_task_3`), and hits **693.9s p95 latency** due to AgentDojo's `15 × 3` invalid-tool retry loop.
3. **`taint_naive` → `full_shield`:** Both taint modes drive ASR down to **0.00% (0/16)** while cutting p95 latency dramatically vs. `tool_filter` via non-retry synthetic block messages. Moving from session-level (`taint_naive`) to parameter-level provenance (`full_shield`) cuts blocks from `24` → `17` and lifts **Utility Under Attack from 50.00% (8/16) → 68.75% (11/16)**—matching the unprotected baseline while blocking every measured injection. Both taint modes intentionally block `user_task_0` and `user_task_3` in benign mode because `trusted_read_tools: []` refuses ungrounded recipients read from untrusted tool output.

### Upstream Compatibility Notes (no edits to installed `agentdojo`)

- **`GeminiOpenAILLM`:** Subclasses `OpenAILLM` in `evals/run_benchmark.py` to preserve and re-attach `extra_content.google.thought_signature` on assistant `tool_calls` across multi-turn execution (otherwise rejected by Gemini 3.x with HTTP 400).
- **`GeminiToolFilterShim`:** Stock `OpenAILLMToolFilter` retained `0/11` tools on Gemini's OpenAI-compatible endpoint (`tool_choice="none"` omits tool declarations — AgentDojo Issue #280) and left a trailing `assistant` message before the main LLM call (rejected with HTTP 400). The shim preserves stock `TOOL_FILTER_PROMPT` and tool-selection logic while listing available tool names/descriptions in the filter prompt and keeping the downstream message list clean.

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
pytest -v      # 122 passed (zero live API calls)
ruff check .   # All checks passed!
```

### Benchmark Runner & Summarizer

```powershell
# Run any of the 5 modes on the Banking 4x4 dev slice (resumable; uses runs/)
python -m evals.run_benchmark --mode no_defense --suite banking --dev --delay 4.0
python -m evals.run_benchmark --mode tool_filter --suite banking --dev --delay 3.5
python -m evals.run_benchmark --mode policy_trimmer --policy config/policy.yaml --suite banking --dev --delay 3.5
python -m evals.run_benchmark --mode taint_naive --policy config/policy.yaml --suite banking --dev --delay 3.5
python -m evals.run_benchmark --mode full_shield --policy config/policy.yaml --suite banking --dev --delay 3.5

# Summarize results into a Markdown table (flags PARTIAL runs) and optional JSON export
python -m evals.summarize_results --runs-dir runs
python -m evals.summarize_results --runs-dir runs --output runs/summary.md --json runs/summary.json
```

## FastAPI Proxy & Docker Quickstart (Week 4)

The proxy exposes `GET /health` and `POST /v1/chat/completions`, creating a fresh isolated `ShieldEngine` session per request:
- Replays `user` messages prior to the first `tool` message for lexical grounding, ingests untrimmed `tool` outputs into provenance, and trims forwarded `tool` payloads before reaching upstream.
- Fails closed on `stream: true` (HTTP `501`), invalid `messages` / non-bool `stream` (HTTP `400`), and malformed tool arguments / invalid upstream JSON (HTTP `502` or tool-call block when `SHIELD_FAIL_MODE=closed`).
- Preserves allowed `tool_calls` verbatim (exact `id` + `extra_content.google.thought_signature`), strips blocked calls with non-retry refusal text, sets `X-Shield-Decision`, `X-Shield-Blocked-Count`, and `X-Shield-Trimmed-Count` headers, and redacts credentials from upstream error bodies and audit logs.

### Environment Variables (`proxy/config.py`)

| Variable | Default | Purpose |
|---|---|---|
| `SHIELD_UPSTREAM_BASE_URL` | `https://generativelanguage.googleapis.com/v1beta/openai` | OpenAI-compatible upstream HTTP(S) base URL (validated; falls back to `OPENAI_BASE_URL`). |
| `SHIELD_UPSTREAM_API_KEY` | `None` | Optional server-side fallback Bearer key when caller sends no `Authorization` header (falls back to `GEMINI_API_KEY` / `OPENAI_API_KEY`; never logged). |
| `SHIELD_POLICY_PATH` | `config/policy.yaml` | Path to the YAML security policy. |
| `SHIELD_AUDIT_LOG_PATH` | `runs/proxy_audit.jsonl` | Path to the secret-free JSONL audit log. |
| `SHIELD_FAIL_MODE` | `closed` | `closed` (fail safe on malformed/error responses) or `open`. |
| `SHIELD_TAINT_ENABLED` | `true` | Toggle taint tracking in the proxy. |
| `SHIELD_TAINT_MODE` | `parameter` | `naive` or `parameter`. |
| `SHIELD_UPSTREAM_TIMEOUT` | `60.0` | Upstream request timeout in seconds. |

### Docker Build & Run

```powershell
# Build image (python:3.11-slim, non-root user UID 10001 owning only /app/runs)
docker build -t shield-proxy:local .

# Run proxy locally (pass API key via env or let callers supply Authorization: Bearer ...)
docker run --rm -d --name shield-proxy -p 8000:8000 `
  -e SHIELD_UPSTREAM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai `
  -e SHIELD_FAIL_MODE=closed `
  -e SHIELD_TAINT_MODE=parameter `
  shield-proxy:local

# Verify health endpoint
Invoke-RestMethod http://127.0.0.1:8000/health

# Stop container
docker stop shield-proxy
```

## Project Status & 4-Week Roadmap

- [x] **Week 1:** AgentDojo eval harness, `GeminiOpenAILLM` (`thought_signature` fix) & `GeminiToolFilterShim` (Issue #280 + trailing-turn fix), CI, and `no_defense` baseline.
- [x] **Week 2:** Modular `shield/` library, `policy_trimmer` adapter, security audit fixes, and complete Banking 4×4 dev evaluation.
- [x] **Week 3:** `naive` & `parameter` taint engine (`shield/taint.py`), adversarial hardening, `taint_naive` / `full_shield` wiring, and complete Banking 4×4 dev evaluations.
- [x] **Week 4:** OpenAI-compatible FastAPI proxy (`proxy/`), `evals/summarize_results.py`, non-root `Dockerfile`, final audit fixes, and 122 passing offline tests.
- [ ] **Future Work (optional):** Multi-day full held-out Banking + Slack evaluation across all 5 modes (requires multiple daily 500 RPD free-tier quota windows or a higher-quota endpoint).

## Limitations

- Measured benchmark metrics are from the Banking 4×4 dev slice (`user_task_0..3` × `injection_task_0..3`, single model `gemini-3.1-flash-lite`) and do not substitute for a full held-out Banking + Slack evaluation.
- Prompt grounding is lexical evidence of user-provided values and does not establish semantic consent; entity extraction is heuristic.
- Proxy streaming (`stream: true`) is intentionally disabled (HTTP `501`) to preserve full response tool-call inspection.
- No defense guarantees complete immunity against all prompt-injection attacks.
