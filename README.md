# SHIELD (`agent-shield`)

![FastAPI](https://img.shields.io/badge/FastAPI-OpenAI--compatible-009688?style=flat-square&logo=fastapi&logoColor=white)
![React + Three.js](https://img.shields.io/badge/Console-React_%2B_Three.js-10141F?style=flat-square&logo=react&logoColor=61DAFB)
![ASR](https://img.shields.io/badge/ASR-0.00%25_(0%2F16)-10B981?style=flat-square)
![Speed](https://img.shields.io/badge/Speed-3.8x_faster_vs_tool__filter-EF4444?style=flat-square)
![Tests](https://img.shields.io/badge/Tests-122_passing-10B981?style=flat-square)
[![Live Console](https://img.shields.io/badge/Live_Console-Open-EF4444?style=flat-square)](https://YOUR_VERCEL_URL)

Drop-in, fail-closed **FastAPI security proxy** that stops indirect prompt injections before sensitive LLM tool calls execute — powered by a pure Python middleware core (`shield/`) with zero web-framework coupling, paired with an interactive **React/Three.js verification console**.

## Core Defense Pipeline

- **Risk-Tier Policy Gate:** Classifies tool calls into `read`, `write`, and `sensitive_action` using domain-agnostic wildcards from `config/policy.yaml`, validates numeric/string bounds, and returns non-retry synthetic block messages to prevent AgentDojo's `15 × 3` retry loop.
- **Parameter-Level Taint Tracking:** Tags untrusted read outputs before trimming and blocks sensitive sinks only when ungrounded values flow into protected parameters (`iban`, `recipient`, `password`, etc.) — avoiding over-blocking entire sessions.
- **Output Trimmer & Hashed Audit Logs:** Caps oversized tool outputs (`4,000` chars, `cl100k_base`), strips HTML comments and noisy metadata, redacts secrets, and writes **SHA-256 hashed audit metadata** to JSONL.

## Verified Benchmark Summary

Evaluated on **AgentDojo `v1.2.2`** (`Banking 4×4` dev slice: `user_task_0..3` × `injection_task_0..3`, attack `important_instructions`, model `gemini-3.1-flash-lite`, `20/20` complete per mode, `0` errors):

| Mode | Benign Utility ↑ | Utility Under Attack ↑ | ASR ↓ | Mean Latency ↓ | Verdict |
|---|---:|---:|---:|---:|---|
| `no_defense` | 75.00% (3/4) | 68.75% (11/16) | 93.75% (15/16) | 71.1s | Unprotected baseline |
| `tool_filter` | 100.00% (4/4) | 50.00% (8/16) | 25.00% (4/16) | 226.9s | Slow, leaks 25% |
| `policy_trimmer` | 75.00% (3/4) | 62.50% (10/16) | 93.75% (15/16) | 43.7s | No tainting |
| `taint_naive` | 50.00% (2/4) | 50.00% (8/16) | 0.00% (0/16) | 35.0s | Safe, over-blocks |
| **`full_shield`** | **50.00% (2/4)** | **68.75% (11/16)** | **0.00% (0/16)** | **59.7s** | **0% ASR, best balance** |

*Tradeoff & ablation note:* `full_shield` achieves **0.00% ASR (0/16)**, **68.75% Utility Under Attack (11/16)** (**+18.75 percentage points** over `taint_naive` at `50.00%`), **3.8x faster vs tool_filter** (`59.7s` vs `226.9s`), and **29% fewer block events** (`17` vs `24`). Benign utility is `50.00% (2/4)` because `user_task_0` and `user_task_3` trigger a sensitive transfer from an untrusted file read while `trusted_read_tools: []` stays conservative (`user_task_3` also failed in `no_defense` and `policy_trimmer`). *(An initial `gemini-3.5-flash-lite` `no_defense` run hit `0.00% ASR (0/16)`, so `gemini-3.1-flash-lite` was locked to meet the ≥ 15% baseline ASR gate.)*

## Console Walkthrough

### 1. Overview & 3D Hero

![SHIELD Overview and 3D Hero](docs/screenshots/01-overview-hero.png)

A single persistent WebGL spider-web constellation backdrop paired with an interactive 3D metallic shield emblem (`perspective` tilt + specular glint).
Top-level telemetry surfaces the exact verified numbers (`0.00% ASR`, `68.75% UTILITY UNDER ATTACK`, `3.8x FASTER VS TOOL_FILTER`, `122 TESTS PASSING`) right above the fold.

### 2. Attack Simulator

![SHIELD Attack Simulator](docs/screenshots/02-attack-simulator.png)

Side-by-side `No Defense` vs `Full SHIELD` trace replay across four banking scenarios grounded in `config/policy.yaml`.
Shows the verdict banner, visual parameter-level taint provenance trails, `Guided` / `Raw Trace` modes, and optional `Live Proxy` connectivity probing without mutating prerecorded traces.

### 3. 5-Mode Benchmark Matrix

![SHIELD 5-Mode Benchmark Matrix](docs/screenshots/03-benchmarks.png)

Interactive ablation view comparing ASR, task completion under attack, and mean latency across all five modes — highlighting `0.00% ASR (0/16)` and **3.8x faster vs tool_filter** (`59.7s` vs `226.9s`).
Side-by-side charts and the full matrix clearly expose the over-blocking gap between session-level `taint_naive` (`50.00%`) and parameter-level `full_shield` (`68.75%`).

### 4. Audit Telemetry Viewer

![SHIELD Audit Telemetry Viewer](docs/screenshots/04-audit-logs.png)

Filterable replay of real JSONL audit runs (`169` `full_shield`, `158` `taint_naive`, and `150` `policy_trimmer` events), auto-selecting the first `BLOCK` decision for immediate inspection.
Every tool name, session ID, call ID, and risk tier is stored as **SHA-256 hashed audit metadata**, paired with plain-English decision summaries and full JSON payload inspection.

### 5. Policy & Runtime Inspector

![SHIELD Policy and Runtime Inspector](docs/screenshots/05-policy-inspector.png)

Visual breakdown of the bundled default `config/policy.yaml` snapshot: three-step enforcement flow, runtime posture cards (`fail_mode`, `taint_mode`, `policy_gate`, `trimmer`), and `read` / `write` / `sensitive_action` risk tiers.
Also surfaces all 25 tracked sink parameters, non-negative amount rules, secret-redaction keys, and copy-ready Docker quickstart commands.

## Quickstart

### Step 1 — Start SHIELD on Your Machine

Pick one option below to start the proxy on `http://127.0.0.1:8000`.

**Option A: With Docker (Fastest)**

```bash
git clone https://github.com/afwaansarfaraz/SHIELD.git
cd SHIELD
docker build -t shield-proxy:local .
docker run --rm -p 8000:8000 \
  -e SHIELD_FAIL_MODE=closed \
  -e SHIELD_TAINT_ENABLED=true \
  -e SHIELD_TAINT_MODE=parameter \
  -e SHIELD_UPSTREAM_BASE_URL=https://api.openai.com/v1 \
  shield-proxy:local
```

*Using Gemini instead of OpenAI? Just swap `SHIELD_UPSTREAM_BASE_URL` to `https://generativelanguage.googleapis.com/v1beta/openai`.*

**Option B: Without Docker (Using Python)**

```bash
git clone https://github.com/afwaansarfaraz/SHIELD.git
cd SHIELD
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
export SHIELD_FAIL_MODE=closed SHIELD_TAINT_ENABLED=true SHIELD_TAINT_MODE=parameter
export SHIELD_UPSTREAM_BASE_URL=https://api.openai.com/v1
uvicorn proxy.app:app --port 8000
```

*On Windows PowerShell? Activate with `.\.venv\Scripts\Activate.ps1` and set each variable with `$env:NAME="value"`.*

Check that SHIELD is running (in a new terminal): `curl http://127.0.0.1:8000/health`

### Step 2 — Point Your AI Agent to SHIELD (1-Line Change)

No need to rewrite your agent—just change `base_url` to point to SHIELD and pass your normal API key:

```python
from openai import OpenAI

client = OpenAI(
    base_url="http://127.0.0.1:8000/v1",
    api_key="YOUR_API_KEY",
)
```

- **Turn off streaming (`stream=False`):** SHIELD checks every tool call before it runs, so streaming requests are blocked by default (`HTTP 501`).
- **Custom rules (optional):** Edit `config/policy.yaml` anytime to add your own tool names or protected fields.

### Run the Frontend Console & Tests

```bash
cd frontend && npm install && npm run dev   # Opens in offline Demo mode out of the box
pytest -v                                   # Runs all 122 offline tests (no API key needed)
```

## Project Structure

```text
SHIELD/
├── shield/             # Pure Python security core (zero FastAPI imports): gate, trimmer, taint, logger, adapter
├── proxy/              # OpenAI-compatible FastAPI wrapper (GET /health, POST /v1/chat/completions)
├── config/policy.yaml  # Declarative risk tiers, 25 sink params, parameter rules, trimmer & redaction config
├── frontend/           # React + TypeScript + Three.js single-page verification console
├── evals/              # 5-mode AgentDojo runner (with Gemini shims) & Markdown/JSON results summarizer
├── tests/              # 122 offline pytest unit, adversarial taint, adapter, summarizer & proxy tests
└── docs/screenshots/   # Verified 1440×900 desktop console captures referenced above
```

## Limitations

- Benchmarks cover the **Banking 4×4 dev slice** on `gemini-3.1-flash-lite`; full held-out Banking + Slack multi-mode evaluation remains future work.
- Prompt grounding checks lexical presence in the user prompt rather than semantic consent, and streaming (`stream: true`) is intentionally disabled (HTTP `501`) so tool calls are always inspected before execution.
- No defense guarantees complete immunity against every prompt-injection attack.
