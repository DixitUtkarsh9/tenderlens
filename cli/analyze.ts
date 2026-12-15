// TenderLens CLI – run the full pipeline on a folder of project documents.
//
//   npx tsx cli/analyze.ts samples/project-etp-pumphouse --out sample-outputs --date 2026-12-16
//   ANTHROPIC_API_KEY=... npx tsx cli/analyze.ts <folder> --ai
//   LLM_BASE_URL=http://localhost:11434/v1 LLM_MODEL=llama3.1 npx tsx cli/analyze.ts <folder> --ai
//
// Writes analysis.json, report.md, report.html and report.xlsx to the output folder.

import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import * as XLSX from 'xlsx';
import mammoth from 'mammoth';
import { analyze, extractDoc, parseFile, SUPPORTED, toHtml, toJson, toMarkdown, toWorkbook, fmtMoney, keyFigures } from '../src/engine';
import type { ExtractedDoc } from '../src/engine';
import { anthropicLLM, openAiCompatibleLLM, type LLM } from '../src/ai/llm';
import { extractWithAI, narrate } from '../src/ai/tasks';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const opt = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const inputs = args.filter((a, i) => !a.startsWith('--') && !['--out', '--date'].includes(args[i - 1]));
if (!inputs.length) {
  console.error('Usage: tsx cli/analyze.ts <folder|files...> [--out dir] [--date YYYY-MM-DD] [--ai]');
  process.exit(1);
}
const outDir = opt('out') ?? 'out';
const files = inputs.flatMap((p) => (statSync(p).isDirectory() ? readdirSync(p).map((f) => join(p, f)) : [p]))
  .filter((f) => SUPPORTED.includes((f.split('.').pop() || '').toLowerCase()))
  .sort();

function llmFromEnv(): LLM | null {
  if (process.env.LLM_BASE_URL) return openAiCompatibleLLM(process.env.LLM_BASE_URL, process.env.LLM_API_KEY ?? '', process.env.LLM_MODEL ?? 'gpt-4o-mini');
  if (process.env.ANTHROPIC_API_KEY) return anthropicLLM(process.env.ANTHROPIC_API_KEY, process.env.ANTHROPIC_MODEL ?? 'claude-sonnet-5-5');
  return null;
}

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const llm = flag('ai') ? llmFromEnv() : null;
if (flag('ai') && !llm) console.warn('! --ai given but no ANTHROPIC_API_KEY or LLM_BASE_URL set; running rules only.');

const docs: ExtractedDoc[] = [];
for (const f of files) {
  const buf = readFileSync(f);
  const raw = await parseFile(basename(f), buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), { pdfjs, XLSX, mammoth });
  let d = extractDoc(raw);
  if (llm && (d.kind === 'other' || d.warnings.length || d.confidence < 0.7)) {
    try { d = await extractWithAI(d, llm); } catch (e) { console.warn(`  AI extraction failed for ${d.fileName}: ${(e as Error).message}`); }
  }
  console.log(`  ${d.fileName.padEnd(36)} ${d.kind.padEnd(13)} ${String(d.items.length).padStart(3)} lines  ${Math.round(d.confidence * 100)}%  ${d.party}`);
  docs.push(d);
}

const analysis = analyze(docs, opt('date') ? { analysisDate: opt('date')! } : {});
if (llm) {
  try { analysis.ai = await narrate(analysis, llm); } catch (e) { console.warn(`  AI narrative failed: ${(e as Error).message}`); }
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'analysis.json'), toJson(analysis));
writeFileSync(join(outDir, 'report.md'), toMarkdown(analysis));
writeFileSync(join(outDir, 'report.html'), toHtml(analysis));
XLSX.writeFile(toWorkbook(analysis, XLSX), join(outDir, 'report.xlsx'));

const k = keyFigures(analysis);
const c = analysis.settings.currency;
console.log(`\n${analysis.recommendation.headline}`);
console.log(`L1 evaluated: ${k.l1?.name} ${fmtMoney(k.l1?.evaluatedCost, c)} | addressable savings ${fmtMoney(k.save, c)}`);
console.log(`Discrepancies: ${k.high} high, ${k.medium} medium, ${k.low} low | opportunities: ${analysis.opportunities.length}`);
console.log(`Reports written to ${outDir}/`);
