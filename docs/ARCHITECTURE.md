# Architecture

## Overview

```mermaid
flowchart LR
  subgraph Input
    A[PDF] & B[XLSX / CSV] & C[DOCX] & D[TXT]
  end
  subgraph Engine["src/engine (TypeScript, browser + Node)"]
    P[parsers.ts<br/>text + table grids] --> X[extract.ts<br/>classify, line items,<br/>totals, terms, tech params]
    X --> N[analyze.ts<br/>BOQ baseline, item matching,<br/>unit normalisation, loadings]
    N --> T[techcompare.ts<br/>rule-based compliance]
    N --> R[report.ts<br/>XLSX, HTML, MD, JSON]
  end
  subgraph AI["src/ai"]
    L[llm.ts<br/>provider abstraction] --> K[tasks.ts<br/>AI extraction, narrative, Q&A]
  end
  A & B & C & D --> P
  X -. low confidence .-> K
  K -. fills gaps .-> X
  N --> K
  N --> UI[src/ui React app]
  N --> CLI[cli/analyze.ts]
  UI -- /api/llm --> S[server/server.mjs<br/>static + LLM proxy]
  S --> M[(Anthropic API or<br/>OpenAI-compatible / Ollama)]
```

The engine holds all business logic and has no UI or network dependency. The same code runs in the browser (React app), in Node (CLI and tests) and could run in a backend worker without change. Parser libraries (pdf.js, SheetJS, mammoth) are injected, so each runtime picks its own build.

## Processing pipeline

1. **Parse** (`parsers.ts`). Each format becomes a `RawDoc` with full text and a list of table grids.
   - PDF: pdf.js gives text runs with x/y positions. The parser groups runs into lines, merges runs within a cell, then rebuilds tables by using header cells as column anchors. It merges wrapped description lines into the row above and stops a table at a heading, a large vertical gap or a new header.
   - Excel/CSV: every sheet becomes a grid; preamble rows stay in the grid and the extractor finds the header row.
   - Word: mammoth converts to HTML; tables become grids and paragraphs become text lines.
2. **Extract** (`extract.ts`). Finds item tables (description plus qty, rate or amount columns) and parameter tables (parameter plus requirement or offered columns) anywhere in a grid. Splits summary rows (sub-total, GST, P&F, freight, grand total) from items. Reads commercial terms clause by clause, using the clause label first ("Delivery:", "Payment terms:") so "80% against delivery" does not count as a delivery period. Classifies the document and scores extraction confidence.
3. **AI extraction (optional)** (`ai/tasks.ts`). For a document with low confidence, no line items or an unknown type, the model returns JSON in a fixed schema. `mergeExtraction` keeps every value the rules found and fills only the gaps; it records disagreements as warnings.
4. **Analyse** (`analyze.ts`).
   - Baseline: the BOQ, else the specification scope, else the first quotation.
   - Cross-checks the specification scope against the BOQ.
   - Matches each quotation line to the baseline (item number bonus + token/trigram similarity with abbreviation expansion: DI, CI, NRV, MCC, VFD), one-to-one, best score first.
   - Recomputes qty x rate, normalises units, records arithmetic, quantity, unit and scope findings.
   - Technical comparison per parameter, then technical status per vendor.
   - L1 per line and rate outliers against the median of the other bids.
   - Evaluated cost, GST, advance-payment financing cost, terms checks, validity expiry.
   - Scores, ranking, recommendation, cost-optimisation opportunities.
5. **Report** (`report.ts`). Markdown, standalone printable HTML, a 7-sheet Excel workbook and JSON.
6. **AI narrative and Q&A**. The model receives a compact fact sheet (`factSheet()`) of computed figures plus source text, and must quote those figures rather than compute its own.

## Evaluation method

| Step | Rule |
|---|---|
| Arithmetic | Line amount must equal qty x rate within 0.1%. Evaluation uses the corrected amount. Sub-total is checked against the sum of lines. |
| Units | Units map to canonical forms (nos, m, set, lot, kg, sqm). "Length (6 m)" converts with factor 6. Non-convertible units raise a finding. |
| Quantity | Evaluation uses BOQ quantity x vendor rate. A shortfall becomes a loading at the vendor's own rate. |
| Missing items | Loaded at the highest rate quoted by other bidders (the spec's stated rule), or at the engineer's estimate (setting). |
| Evaluated cost | Corrected basic + loadings + P&F + freight, ex-GST. GST shows separately because the buyer claims input credit. |
| Technical status | Acceptable: no deviations or open points. Conditional: up to N deviations (default 2). Otherwise Not acceptable, which blocks recommendation. |
| Scores | Commercial = lowest evaluated / this evaluated x 100. Technical = compliant share (Review counts half). Terms = share of commercial conditions met. Combined = weighted (default 60/30/10). |
| Recommendation | Highest combined score among bids that are not technically unacceptable, with reasons and conditions. |
| Savings | Only high and medium confidence items add to the headline; the split award is an alternative and is not added. |

All thresholds live in `Settings` and the UI exposes them.

## AI providers

`src/ai/llm.ts` defines one `LLM` interface with four implementations:

| Provider | When used |
|---|---|
| Claude on claude.ai | The hosted demo runs as a claude.ai artifact and calls Claude through the artifact runtime. No key needed. |
| Server proxy | Self-hosted: `server/server.mjs` exposes `/api/llm` and keeps `ANTHROPIC_API_KEY` or `LLM_*` variables server-side, with a per-IP rate limit. |
| Anthropic API | Browser with a user key (session storage only) or the CLI with `ANTHROPIC_API_KEY`. |
| OpenAI-compatible | OpenAI, Azure OpenAI, Ollama, vLLM, LM Studio through `/chat/completions`. Lets a plant run fully on-premise. |

Without a provider every computation still runs; AI extraction, the analyst summary and Q&A switch off.

## Data handling

Files never leave the browser for parsing or analysis. Text goes to a model only when the user triggers an AI feature, and only to the provider configured. The server stores nothing.

## Design choices

- **Rules first, AI second.** Procurement decisions need numbers someone can audit. The engine computes and explains every figure; the model reads messy input and writes prose.
- **One engine, three front ends.** Web app, CLI and tests call the same functions, so the test suite covers what users see.
- **Client-side processing.** No upload service to secure, and the demo works as a static page.

## Extending

- New document format: add a parser that returns `{ text, tables }`.
- New technical scale (e.g. ATEX zone, SIL level): add a case to `scaled()` in `techcompare.ts`.
- New check: push a `Discrepancy` in `analyze.ts`; it appears in the UI, reports and AI context automatically.
- Persistence and workflow: store `ExtractedDoc[]` and `Settings` per project; `analyze()` is a pure function, so results recompute on load.
