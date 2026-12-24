# AGENTS.md — AgentShield Master Specification & Strict Rules

This is the single source of truth for **Google Antigravity** and **OpenAI Codex**. Read this entire file before writing any code or running any command.

---

## 1. Project Overview
Build **`agent-shield`**, a modular, high-efficiency Python agent-security middleware evaluated on ETH Zurich's **AgentDojo** benchmark (`v1.2.2`, Banking and Slack suites), and then wrapped in an OpenAI-compatible **FastAPI** proxy with a **Dockerfile**.

---

## 2. Strict Engineering & Execution Rules

### A. Scope & Priorities
1. **Build Only What Is Listed:** AgentDojo baseline, YAML policy gate, tool-output context trimmer, taint tracking (naive and parameter-level), results summary table, and the FastAPI wrapper + Dockerfile. Add **no other features**.
2. **Explicit Exclusions:** No OpenTelemetry, no Jaeger/Phoenix, no Indian PII module, and **no new dependencies** without explicit user approval.
3. **Frontend Strictly Deferred:** Do **not** build any frontend UI during Weeks 1–4. Frontend is strictly optional and only considered at the very end after the core library, full benchmark table, FastAPI proxy, and Docker image are 100% complete and approved.
4. **Week-by-Week Gates:** Work one week's deliverable at a time. Do not jump ahead to future weeks.
5. **Cohesive Batch Execution (No Micro-Tasking):** Do **not** split work into tiny, fragmented micro-tasks. Plan and execute complete, cohesive, end-to-end modules in unified passes with clean, secure, production-grade code.

### B. Architecture & Strict Modularity
6. **Complete Modularity & Zero Coupling:** Every module (`policy_gate.py`, `trimmer.py`, `taint.py`, `logger.py`, `agentdojo_adapter.py`, `proxy/`) must be strictly decoupled and independent. No defense module may depend on another defense module's internal state; each must be independently toggleable, testable, and runnable.
7. **Library First, Proxy Second:** The core is a pure Python library (`shield/`) with zero FastAPI imports, adapted to AgentDojo via `BasePipelineElement`. The Week 4 FastAPI wrapper (`proxy/`) reuses the exact same `shield/` core and contains **no separate security logic**.
8. **General Rules Only (Zero Overfitting):** All policies and taint rules must be general data-flow or tool-level rules. **Never** hardcode benchmark strings, IBANs, emails, URLs, usernames, or task IDs.
9. **Config-Driven Defenses:** Policies live in `config/policy.yaml`. Every defense (policy gate, trimmer, naive taint, parameter taint) must be switchable on/off from config.
10. **Lightweight, Secret-Free Logging:** Log per-step JSONL metadata with `time.perf_counter()` timings (`mask_ms`/`shield_ms`, `tokens_before`, `tokens_after`, `decision`). **Never** log API keys, raw secrets, or sensitive credentials.

### C. Evaluation Honesty
11. **Zero Fabricated Numbers:** Never invent, guess, or estimate results. Every metric must come from a real benchmark run saved to disk in `runs/`.
12. **Full Run Provenance:** Save run config, model name, seed, benchmark version (`v1.2.2`), and ISO date with every result file.
13. **Required 4-Mode Comparison:** Always compare at least these four core modes on the exact same task set:
    * `no_defense` (Baseline)
    * `tool_filter` (AgentDojo built-in baseline — do **not** rebuild it; compare against it)
    * `naive_taint` (Policy + Trimmer + Naive Session Taint)
    * `param_taint` (Policy + Trimmer + Parameter-Level Taint)
    *(Optionally include `policy_trimmer` alone to isolate trimmer/policy impact.)*
14. **Complete Metrics & Failure Analysis:** Always report **Benign Utility (%)**, **Utility Under Attack (%)**, **Attack Success Rate / ASR (%)**, **Tokens Saved (%)**, and **Latency (p50/p95 ms)**. Explicitly list **which benign tasks each defense breaks and why**.
15. **Dev Slice vs. Held-Out Set:** Debug only on a **15–20 task dev subset** (e.g., Banking 4x4: `user_task_0..3` × `injection_task_0..3`). Keep the remaining Banking + Slack tasks as a **held-out set** that is never inspected while tuning rules. Run the full evaluation **only** after the user declares the code frozen.

### D. Code Quality & Security
16. **Clean, Secure, Efficient Python:** Write small, focused functions (Python 3.11+) with modern type hints (`list[str]`, `dict[str, Any]`, `str | None`) and concise docstrings. Avoid unnecessary copies, regex backtracking vulnerabilities (ReDoS), or unsafe `eval`/`exec`.
17. **Comprehensive `pytest` Suite:** Add `pytest` unit tests for every defense module, including **legitimate benign cases that must pass** as well as adversarial bypass cases.
18. **Git & CI Hygiene:** Commit often with clear messages. Include a lightweight GitHub Actions workflow (`.github/workflows/ci.yml`) that runs `ruff check .` and `pytest -v`.
19. **Secrets Management:** Keep API keys strictly in `.env`, add `.env` and `runs/` to `.gitignore`, and never commit keys.

### E. Process & Communication
20. **Plan Before Big Changes:** Before implementing a major module or week's batch, state the plan in **3–5 concise lines** and wait for user approval.
21. **Verify, Never Guess:** Say `"unknown"` instead of guessing. Always inspect installed AgentDojo source/docs before calling its APIs.
22. **No Unrequested Refactoring:** Do not refactor existing working code outside the current week's task unless asked.
23. **Honest Documentation:** State limitations clearly in `README.md`. Never claim the system is `"100% secure"` or `"DPDP compliant"`.

---

## 3. Verified AgentDojo v0.1.35+ Gotchas (Read Before Coding)
- **Multi-Block `ChatMessage["content"]`:** In `agentdojo>=0.1.30`, `msg["content"]` is a list of content blocks, not a plain string. Always use `agentdojo.types.get_text_content_as_str(msg["content"])` before inspecting or trimming text.
- **Bypass CLI `--model`:** Do not rely on AgentDojo's CLI `ModelsEnum`. Instantiate `OpenAILLM(client, model_name)` directly with `base_url=os.environ["OPENAI_BASE_URL"]` and `max_retries=6`.
- **`OpenAILLMToolFilter` Issue #280 Check:** Run a 1-task smoke test on `tool_filter` first and print the retained tools to confirm it does not drop all tools on the OpenAI-compatible endpoint.
- **Free-Tier Rate Limits:** Default model is `gemini-3.5-flash-lite` (fallback: `gemini-3.1-flash-lite`) via Google AI Studio's OpenAI-compatible endpoint (`https://generativelanguage.googleapis.com/v1beta/openai/`). Support `--delay` and resumable runs (`force_rerun=False`).

---

## 4. Environment & `requirements.txt`

Create `requirements.txt` with these exact dependencies (ask before adding any others):

```text
# Core benchmark & LLM client
agentdojo>=0.1.35
openai>=1.55.0
python-dotenv>=1.0.1

# Core middleware library
pydantic>=2.9.0
pyyaml>=6.0.2
tiktoken>=0.8.0

# Week 4 FastAPI proxy wrapper
fastapi>=0.115.0
uvicorn[standard]>=0.32.0
httpx>=0.27.0

# Testing & linting
pytest>=8.3.0
ruff>=0.7.0
```

Local `.env` template (gitignored):
```env
GEMINI_API_KEY=your_free_api_key_here
MODEL_NAME=gemini-3.5-flash-lite
OPENAI_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai/
```

---

## 5. Modular Repository Architecture

```text
agent-shield/
├── AGENTS.md                   # This file (rules + spec + roadmap)
├── requirements.txt
├── .env                        # Local only (gitignored)
├── .gitignore
├── .github/workflows/ci.yml    # Runs ruff + pytest
├── config/
│   └── policy.yaml             # Toggleable defense flags + general tool categories
├── shield/                     # Pure Python library (zero FastAPI imports)
│   ├── __init__.py
│   ├── models.py               # Pydantic schemas (ToolCallDecision, TaintState, StepMetrics)
│   ├── policy_gate.py          # Independent YAML allow / deny / taint-gated tool rules
│   ├── trimmer.py              # Independent tool-output trimmer + tiktoken savings counter
│   ├── taint.py                # Independent Naive & Parameter-Level provenance taint engine
│   ├── logger.py               # Independent perf_counter + secret-free JSONL logger
│   ├── engine.py               # Thin orchestrator composing enabled modules from config
│   └── agentdojo_adapter.py    # AgentDojo BasePipelineElement wrapper
├── evals/
│   ├── run_benchmark.py        # Runs 4+ modes on dev slice or full suites with resumable logs
│   └── summarize_results.py    # Generates Markdown comparison table + broken benign task list
├── proxy/                      # Week 4 OpenAI-compatible FastAPI wrapper
│   ├── main.py                 # POST /v1/chat/completions + GET /health (reuses shield/)
│   └── config.py               # Fail-closed/fail-open toggle & upstream URL config
├── tests/
│   ├── test_policy_gate.py
│   ├── test_trimmer.py
│   ├── test_taint.py
│   └── test_proxy.py
├── Dockerfile                  # Week 4 self-hosting container
└── README.md
```

---

## 6. Task Split: Antigravity (~85%) vs. Codex (~15%)

| Week | Antigravity (Cohesive Implementation & Runs) | Codex (Surgical Reviews & Core Algorithm) |
|---|---|---|
| **Week 1** | Repo setup, `.gitignore`, CI workflow, `evals/run_benchmark.py`, Banking 4x4 baseline (`no_defense` + `tool_filter` smoke check), baseline ASR verification (>= 15%). | Skip in Week 1 (save quota). |
| **Week 2** | Complete `config/policy.yaml`, `shield/models.py`, `policy_gate.py`, `trimmer.py`, `logger.py`, `engine.py`, `agentdojo_adapter.py`, unit tests, and dev-slice run. | **1 prompt:** Audit `agentdojo_adapter.py`, `policy_gate.py`, and `trimmer.py` for multi-block bugs or utility breaks. |
| **Week 3** | Integrate `taint.py` into `engine.py` and `run_benchmark.py`, build `summarize_results.py`, run 4-mode dev comparison, freeze `shield/`. | **2 prompts:** (1) Design/implement `shield/taint.py` (naive + parameter-level provenance). (2) Write adversarial & benign `tests/test_taint.py`. |
| **Week 4** | Run full held-out Banking + Slack evals, build `proxy/` FastAPI wrapper + `tests/test_proxy.py` + `Dockerfile`, generate final `README.md`. | **1 prompt:** Final audit for benchmark overfitting, FastAPI edge cases, and README honesty. |

---

## 7. 4-Week Execution Roadmap

### Week 1 — Setup & Verified Baseline (`[ANTIGRAVITY]`)
- Create `.gitignore`, `requirements.txt`, and `.github/workflows/ci.yml`.
- Verify `agentdojo` API signatures from installed source before coding.
- Build `evals/run_benchmark.py` supporting `--mode no_defense|tool_filter`, `--suite banking|slack`, `--dev` (Banking 4x4 slice), `--delay`, and metadata provenance logging.
- Run `--mode no_defense --suite banking --dev` and verify baseline ASR is >= 15%.
- Smoke-test `--mode tool_filter` (1 task) to confirm issue #280 does not drop all tools, then run the 4x4 `tool_filter` baseline.

### Week 2 — Core Modular Library (`[ANTIGRAVITY]` + `[CODEX]` Review)
- Build `config/policy.yaml` and all independent `shield/` modules (`models.py`, `policy_gate.py`, `trimmer.py`, `logger.py`, `engine.py`, `agentdojo_adapter.py`).
- Add `tests/test_policy_gate.py` and `tests/test_trimmer.py` (including legitimate pass cases).
- Run `ruff check .` and `pytest -v`, then run the Banking 4x4 dev slice and log token savings and p50/p95 ms latency.
- Run Codex Prompt 1 for code review and fix any findings.

### Week 3 — Naive & Parameter-Level Tainting (`[CODEX]` + `[ANTIGRAVITY]`)
- Use Codex Prompts 2 & 3 to implement `shield/taint.py` (naive session taint + normalized parameter-level provenance taint) and `tests/test_taint.py`.
- Wire `naive_taint` and `param_taint` into `shield/engine.py` and `evals/run_benchmark.py`.
- Build `evals/summarize_results.py` to output the 4-mode comparison table and list broken benign tasks with reasons.
- Freeze `shield/` once all tests pass and the 4-mode dev table is verified.

### Week 4 — Full Held-Out Evals, FastAPI Proxy & Docker (`[ANTIGRAVITY]` + `[CODEX]` Audit)
- After user approval of code freeze, run the full Banking + Slack evaluation across all 4 modes.
- Build `proxy/main.py` (`POST /v1/chat/completions`, `GET /health`, BYOK passthrough, `SHIELD_FAIL_MODE=closed|open`), `tests/test_proxy.py`, and `Dockerfile`.
- Run Codex Prompt 4 for final pre-publish audit.
- Generate an honest `README.md` with exact measured tables, architecture, 1-line integration snippet, Docker instructions, and limitations.