# Deployment

TenderLens builds to static files plus an optional small Node server for the AI proxy.

## Requirements

- Node.js 20 or later (tested on 22)
- Python 3 with `reportlab`, `openpyxl`, `python-docx` only if you want to regenerate the sample documents

## 1. Local development

```bash
npm install
npm run dev            # Vite dev server, http://localhost:5173
npm test               # Vitest
npm run typecheck
```

`npm run dev` proxies `/api` to `localhost:8080`. Start `npm start` in a second terminal for AI features in dev.

## 2. Production server (static app + AI proxy)

```bash
npm ci
npm run build                       # outputs dist/
ANTHROPIC_API_KEY=sk-ant-... PORT=8080 npm start
```

Environment variables:

| Variable | Purpose | Default |
|---|---|---|
| `PORT` | HTTP port | 8080 |
| `ANTHROPIC_API_KEY` | Enables Claude through the proxy | none |
| `ANTHROPIC_MODEL` | Claude model id | `claude-sonnet-5-5` |
| `LLM_BASE_URL` | Any OpenAI-compatible endpoint (takes priority) | none |
| `LLM_API_KEY` | Key for that endpoint, if needed | none |
| `LLM_MODEL` | Model name for that endpoint | `gpt-4o-mini` |

With no variables set the app runs in rules-only mode.

Health check: `GET /api/health` returns `{ ok, llm, provider, model }`.

## 3. Docker

```bash
docker build -t tenderlens .
docker run -p 8080:8080 -e ANTHROPIC_API_KEY=sk-ant-... tenderlens
# on-premise model via Ollama on the host
docker run -p 8080:8080 -e LLM_BASE_URL=http://host.docker.internal:11434/v1 -e LLM_MODEL=llama3.1 tenderlens
```

The same image deploys to Render, Railway, Fly.io, Google Cloud Run or Azure Container Apps. Set the variables as secrets in the platform.

## 4. Static hosting only (no server)

`dist/` works on Netlify, Vercel, GitHub Pages, S3 or nginx. Without the proxy, users can add their own Anthropic key or an OpenAI-compatible URL in Settings (stored in session storage only). For shared use, prefer the server so keys stay off the browser.

## 5. Hosted demo build (claude.ai artifact)

```bash
npm run build:artifact      # outputs dist-artifact/
```

This build contains only TenderLens code. React, pdf.js, SheetJS and mammoth load from cdn.jsdelivr.net at pinned versions, and the sample documents ship inside `samples.json`. On claude.ai the app calls Claude through the artifact runtime, so the demo needs no API key.

## 6. Command line

```bash
npm run analyze -- <folder or files> --out <dir> [--date YYYY-MM-DD] [--ai]
```

Writes `analysis.json`, `report.md`, `report.html` and `report.xlsx`. `--ai` uses `ANTHROPIC_API_KEY` or `LLM_BASE_URL` for extraction of low-confidence documents and for the analyst summary. Exit code is 0 on success, so you can call it from a scheduler or an n8n workflow.

## Production checklist

- Put the server behind HTTPS (reverse proxy or platform TLS).
- Replace the in-memory rate limiter with a shared one if you run several instances.
- Add authentication (SSO or an identity-aware proxy) before exposing it outside the company network.
- Decide on data residency: with `LLM_BASE_URL` pointing at an on-premise model, no document text leaves the network.
