# CampusAI — Experimental Editorial AI Campus Studio

CampusAI is a fast, playful, editorial-style AI campus assistant powered by Flask and Google Gemini (`google-genai`). It helps students with college info, admissions, courses, notices, Python, DBMS, Data Science, and everyday academic questions.

## What's New

- **Experimental Editorial Design System**: Warm cream (`#FFF9EF`), electric cobalt (`#304FFE`), tangerine (`#FF6838`), acid yellow (`#E9FF64`), deep ink (`#171717`), and white (`#FFFFFF`) with `Bricolage Grotesque`, `Plus Jakarta Sans`, and `JetBrains Mono`.
- **Full Multi-View Studio**:
  - **Studio Dashboard (`/`)**: Asymmetric editorial hero with inline Ask CampusAI command bar, custom starburst mascot, quick-action chips, recent chats, pinned campus dispatch, degree shortcuts, and verified student resources.
  - **Ask AI Chat (`/chat`)**: Streaming SSE responses (`/chat/stream`), XSS-safe Markdown rendering (headings, lists, tables, blockquotes), syntax-highlighted code blocks with copy buttons, regenerate & stop streaming, multi-turn conversation history, latency telemetry (`TTFT` + total), and Markdown export.
  - **History Archive (`/history`)**: Instant local search, pinned threads, inline rename, delete, clear all (2-step inline confirm), and JSON export.
  - **Courses Catalog (`/courses`)**: Asymmetric poster grid built around the degrees in `chatbot/college_data.json` with live search, category filters, and one-click AI study prompts.
  - **Notices Broadsheet (`/notices`)**: Newspaper-inspired campus bulletin board with featured admissions dispatch and category filters.
  - **Settings & Diagnostics (`/settings`)**: Response style selector (`Concise`, `Detailed`, `Study Coach`), live streaming toggle, Enter-to-send toggle, reduced motion toggle, live `/api/health` diagnostics, college directory viewer, and keyboard shortcuts (`Ctrl/Cmd + K`, `Alt + N`, `/`, `Esc`).
- **Performance & Reliability**:
  - Zero-build frontend (~35 KB gzipped total across HTML, CSS, and JS).
  - Lazy, thread-safe Gemini client initialization (never crashes on startup if `GEMINI_API_KEY` is unset).
  - In-memory caching of `chatbot/college_data.json` injected directly into Gemini's `system_instruction`.
  - Intentional responsive mobile layout with sticky top bar, floating bottom studio dock, and `100dvh` viewport locking.

## Installation & Local Development

### 1. Clone the repository

```bash
git clone https://github.com/devikasingh098/CampusAI.git
cd CampusAI
```

### 2. Create a virtual environment and install dependencies

```bash
python -m venv .venv
# Windows
.venv\Scripts\activate
# macOS / Linux
source .venv/bin/activate

pip install -r requirements.txt
```

### 3. Configure environment variables

Copy `.env.example` to `.env` and add your Gemini API key:

```env
GEMINI_API_KEY=your_gemini_api_key_here
# Optional: override model (defaults to gemini-3.5-flash)
# GEMINI_MODEL=gemini-3.5-flash
```

### 4. Run the application

```bash
python app.py
```

Open `http://127.0.0.1:5000`.

## API Endpoints

- `GET /`, `/chat`, `/history`, `/courses`, `/notices`, `/settings` — Serve the app shell (direct refresh supported).
- `POST /chat/stream` — Server-Sent Events (SSE) streaming AI chat endpoint.
- `POST /chat` — Synchronous AI chat endpoint (preserved for backwards compatibility).
- `GET /api/college-data` — Cached campus directory JSON.
- `GET /api/health` — Live backend configuration and streaming readiness check.

## Deployment

Configured for Vercel via `vercel.json` (`@vercel/python`).

### Production Environment Variables

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `GEMINI_API_KEY` | **Yes** | — | Authenticates server-side calls to the Gemini API (never exposed to frontend JS). |
| `GEMINI_MODEL` | No | `gemini-3.5-flash` | Overrides the Gemini model used for generation and streaming. |
| `FLASK_DEBUG` | No | `false` | Leave unset / `false` in production; only enable locally for debugging. |

> **Vercel Streaming Note:** `/chat/stream` uses Server-Sent Events (`text/event-stream`) with `X-Accel-Buffering: no`. Streaming requests are still bounded by Vercel's function `maxDuration` limit, and if a proxy buffers chunks, users can toggle **Stream responses live** off in Settings to fall back to `POST /chat`.

## Developer

**Devika Singh** — GitHub: https://github.com/devikasingh098

---
*CampusAI — Making campus information smarter, faster, and more memorable.*
