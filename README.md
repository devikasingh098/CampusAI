# CampusAI — Experimental Editorial AI Campus Studio

CampusAI is a fast, editorial-style AI campus assistant powered by Flask and Google Gemini (`google-genai`). It helps students with Python, SQL, DBMS, Data Science, exam prep, and college information while transparently distinguishing verified records from demo placeholder entries.

## Features

- **Experimental Editorial Design System**: Warm cream (`#FFF9EF`), electric cobalt (`#304FFE`), tangerine (`#FF6838`), acid yellow (`#E9FF64`), deep ink (`#171717`), and white (`#FFFFFF`) with `Bricolage Grotesque`, `Plus Jakarta Sans`, and `JetBrains Mono`.
- **Single Source of Truth Knowledge Base (`chatbot/college_data.json` v2)**:
  - Structured categories (`Campus`, `Library`, `Admissions`, `Accounts`, `Timetables`, `Contact`, `Academics`), courses, and notices with explicit `status` (`verified`, `demo_placeholder`, `unavailable`, `system_feature`), `official_office`, `source_url`, and `last_updated` metadata.
  - Shared identically across Dashboard, Courses, Notices, Settings, and Gemini's `system_instruction`.
  - Placeholder entries are explicitly marked as **DEMO / UNVERIFIED** and never presented as confirmed real facts.
- **Full Multi-View Studio**:
  - **Studio Dashboard (`/`)**: Asymmetric hero with inline Ask CampusAI bar, starburst mascot, quick-action chips, recent chats, featured notice clipping, degree shortcuts, and student resources ledger.
  - **Ask AI Chat (`/chat`)**: Streaming SSE responses (`/chat/stream`) using `gemini-3.5-flash-lite` by default, clean EOF termination (no hung Thinking state), Stop generating, Retry/Regenerate, partial-text preservation on stream interruption, XSS-safe Markdown (headings, lists, tables, blockquotes, syntax-highlighted code blocks with copy buttons), `TTFT` + total latency telemetry, inline rename, and Markdown export.
  - **History Archive (`/history`)**: Private browser-side `localStorage` archive (gracefully degrades to session memory if storage is blocked/full) with search, pinned threads, delete, and 2-step clear confirmation.
  - **Courses Catalog (`/courses`)**: Asymmetric poster grid driven by `college_data.json` with live search, category filters, and one-click AI study prompts.
  - **Notices Broadsheet (`/notices`)**: Newspaper-style campus bulletin board with clear demo/unverified labels, official-office pointers, and category filters.
  - **Settings & Diagnostics (`/settings`)**: Response style selector (`Concise`, `Detailed`, `Study Coach`), live streaming toggle, Enter-to-send toggle, reduced motion toggle, separate **Server Health** (`Recheck` → `GET /api/health`) and on-demand **Gemini Connection** (`Test AI` → `POST /api/diagnostics/ping`), directory viewer, JSON export, and keyboard shortcuts (`Ctrl/Cmd + K`, `Alt + N`, `/`, `Esc`).
- **Security & Performance**:
  - Zero-build frontend (~36 KB gzipped total across HTML, CSS, and JS).
  - Strict `Content-Security-Policy` (`script-src 'self'` with no inline executable JS), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Permissions-Policy`.
  - Request body cap (`128 KB`), message cap (`4,000` chars), bounded history (`10` turns / `16,000` chars), strict role allowlist (drops injected `system` roles), prompt-injection rules, and sanitized error responses (zero secret/traceback leaks).
  - Best-effort per-warm-instance burst limiter (`RATE_LIMIT_PER_MIN`, default `20/min`) returning HTTP `429` with `Retry-After`. For global cross-instance rate limiting on Vercel, configure Vercel WAF / Firewall rate-limit rules.

## Installation & Local Development (Windows / macOS / Linux)

### 1. Clone the repository

```bash
git clone https://github.com/devikasingh098/CampusAI.git
cd CampusAI
```

### 2. Create a virtual environment and install pinned dependencies

```powershell
# Windows (PowerShell)
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

*(If PowerShell blocks script activation, run `.\.venv\Scripts\pip.exe install -r requirements.txt` and `.\.venv\Scripts\python.exe app.py` directly.)*

```bash
# macOS / Linux
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

### 3. Configure environment variables

Copy `.env.example` to `.env` and set your Gemini API key:

```env
GEMINI_API_KEY=your_gemini_api_key_here
# Optional overrides:
# GEMINI_MODEL=gemini-3.5-flash-lite
# RATE_LIMIT_PER_MIN=20
# FLASK_DEBUG=true
```

### 4. Run the application

```bash
python app.py
```

Open `http://127.0.0.1:5000`.

### 5. Run the automated test suite

```powershell
# Windows
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
node tests/test_xss.js
node --check static/js/script.js
```

## Updating College Information (Single-File Workflow)

All college records, courses, and notices live in **one file**: `chatbot/college_data.json`. You do **not** need to edit `index.html`, `script.js`, or `app.py` to update campus information.

1. Edit `chatbot/college_data.json` with your real institutional data.
2. For each confirmed record, set `"verified": true`, `"status": "verified"`, `"source_url"` (an `https://` official URL), and `"last_updated"` (ISO date, e.g. `"2026-12-26"`). Leave unconfirmed records marked `"verified": false`.
3. Validate before committing:
   ```powershell
   python scripts/validate_kb.py
   ```
   The validator blocks any `verified: true` entry that is missing a valid `source_url`, missing `last_updated`, or still contains placeholder text (`ABC College`, `Dr. ABC`, `+91-9876543210`, `abccollege.edu`, `Main Campus, City, State`), and prints the checklist of items awaiting official confirmation.
4. Commit and push to `main` — Vercel redeploys automatically and updates Dashboard, Courses, Notices, Settings, and Gemini grounding together.

## Observability & Rate Limiting on Vercel

- **Instance-local diagnostics**: Because Vercel serverless functions run across stateless containers, `/api/health`'s `ai_connection_status` and `metrics` are explicitly scoped as `"instance_local"`. A successful call on Instance A does not make Instance B report `"verified"` — the UI labels this clearly (`(this instance)`).
- **Privacy-safe structured logs**: Every `/chat`, `/chat/stream`, and `/api/diagnostics/ping` call emits a one-line JSON event (`{"event":"campusai_metric", ...}`) containing only `endpoint`, `outcome`, `status`, `model`, `total_ms`, and `ttft_ms`. **Zero** API keys, prompts, conversation history, responses, or client IPs are logged or stored.
- **Rate limiting evaluation**: No Redis or paid dependency was added.

| Option | Cross-Instance? | Cost | Recommendation |
| --- | --- | --- | --- |
| Built-in sliding-window limiter (`RATE_LIMIT_PER_MIN=20`) | No (warm instance only) | Free | Active default; blocks single-instance bursts |
| **Vercel WAF / Firewall rate-limit rules** | **Yes (global edge)** | Free tier / included | **Recommended next step** — zero code/deps |
| Upstash Redis | Yes (global) | Free tier w/ limits, paid at scale | Only needed for strict per-user quotas or billing |

## API Endpoints

| Method & Path | Purpose |
| --- | --- |
| `GET /`, `/chat`, `/history`, `/courses`, `/notices`, `/settings` | App shell (direct refresh supported). |
| `POST /chat/stream` | Server-Sent Events (SSE) streaming AI chat endpoint. |
| `POST /chat` | Synchronous AI chat endpoint (backwards compatible). |
| `GET /api/college-data` | Cached structured knowledge base JSON (`Cache-Control: public, max-age=300`). |
| `GET /api/health` | Server health, API key presence, KB summary, and warm-instance AI verification state (`no-store`). |
| `POST /api/diagnostics/ping` | On-demand live Gemini connectivity check (only called when you click **Test AI**). |

## Deployment (Vercel)

Configured via `vercel.json` (`@vercel/python`).

### Production Environment Variables

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `GEMINI_API_KEY` | **Yes** | — | Server-side Gemini API authentication (never exposed to frontend JS). |
| `GEMINI_MODEL` | No | `gemini-3.5-flash-lite` | Overrides the Gemini model used for generation and streaming. |
| `RATE_LIMIT_PER_MIN` | No | `20` | Best-effort per-instance burst limit per client IP on AI endpoints. |
| `FLASK_DEBUG` | No | `false` | Leave unset / `false` in production; enable only locally. |

> **Vercel Notes:** `/chat/stream` sets `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`, and `Content-Encoding: identity`, and omits hop-by-hop `Connection: keep-alive`. Streaming requests remain bounded by Vercel's function `maxDuration` limit; users can toggle **Stream responses live** off in Settings to fall back to `POST /chat`.

## Developer

**Devika Singh** — GitHub: https://github.com/devikasingh098

---
*CampusAI — Honest, fast, and designed like a creative studio.*
