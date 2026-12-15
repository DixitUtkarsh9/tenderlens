// AI tasks layered on top of the rule engine.
//  1. extractWithAI  – structured extraction for documents the rules could not read well
//  2. narrate        – analyst summary, negotiation plan, risks, value engineering
//  3. ask            – grounded Q&A over the analysis and source documents
// Every prompt carries the facts the model needs; the model never invents numbers that
// the engine already computed – it is asked to quote them.

import type { AiNarrative, Analysis, DocKind, ExtractedDoc, LineItem, TechParam, Terms } from '../engine/types';
import { fmtMoney } from '../engine/util';
import { keyFigures } from '../engine/report';
import type { LLM } from './llm';
import { parseJsonReply } from './llm';

const SYSTEM = 'You are a senior techno-commercial procurement engineer for a manufacturing company in India. You evaluate vendor quotations, BOQs and technical specifications. You are precise with numbers, never invent data, and say "not stated" when a document does not contain something.';

const EXTRACT_SCHEMA = `{
  "kind": "quotation" | "specification" | "boq" | "other",
  "party": "vendor or issuing organisation name",
  "ref": "quotation/document reference or null",
  "date": "YYYY-MM-DD or null",
  "items": [{"ref":"1","description":"...","qty":4,"unit":"Nos","rate":272000,"amount":1088000,"optional":false}],
  "summary": {"subtotal":null,"pfPct":null,"pfAmount":null,"freightAmount":null,"freightIncluded":null,"gstPct":null,"gstAmount":null,"grandTotal":null},
  "terms": {"advancePct":null,"paymentText":null,"deliveryWeeks":null,"warrantyMonths":null,"validityDays":null,"freightIncluded":null,"freightAmount":null,"pfIncluded":null,"pfPct":null,"gstPct":null},
  "techParams": [{"name":"Rated flow","value":"150 m3/h"}]
}`;

export async function extractWithAI(doc: ExtractedDoc, llm: LLM, signal?: AbortSignal): Promise<ExtractedDoc> {
  const text = doc.text.length > 24000 ? doc.text.slice(0, 24000) + '\n[...truncated]' : doc.text;
  const prompt = `Extract structured data from this project document. File name: ${doc.fileName}.
Return ONLY JSON matching this schema (use null when absent; numbers without commas; amounts as written in the document even if the arithmetic is wrong; for a specification, techParams values are the requirements; for a quotation, the offered values):
${EXTRACT_SCHEMA}

DOCUMENT TEXT:
"""
${text}
"""`;
  const reply = await llm.complete(prompt, { system: SYSTEM, maxTokens: 6000, signal });
  const j = parseJsonReply<any>(reply);
  return mergeExtraction(doc, j);
}

/** Rules win where they found something; AI fills the gaps. Disagreements become warnings. */
export function mergeExtraction(doc: ExtractedDoc, j: any): ExtractedDoc {
  const out: ExtractedDoc = { ...doc, warnings: [...doc.warnings], method: 'rules+ai' };
  const kinds: DocKind[] = ['quotation', 'specification', 'boq', 'other'];
  if (doc.kind === 'other' && kinds.includes(j.kind)) out.kind = j.kind;
  if ((!doc.party || /^vendor$/i.test(doc.party)) && j.party) out.party = String(j.party);
  out.ref ||= j.ref || undefined;
  out.date ||= j.date || undefined;
  const aiItems: LineItem[] = Array.isArray(j.items)
    ? j.items.filter((i: any) => i && i.description).map((i: any) => ({
      ref: String(i.ref ?? ''), description: String(i.description), qty: num(i.qty), unit: String(i.unit ?? ''),
      rate: num(i.rate), amount: num(i.amount), optional: !!i.optional || undefined,
    }))
    : [];
  if (!doc.items.length && aiItems.length) {
    out.items = aiItems;
    out.method = doc.items.length ? 'rules+ai' : 'ai';
  } else if (aiItems.length && Math.abs(aiItems.length - doc.items.length) > 0) {
    out.warnings.push(`AI found ${aiItems.length} line items, rules found ${doc.items.length}. Rules kept; check the source table.`);
  }
  for (const [k, v] of Object.entries(j.summary || {})) if (v !== null && (out.summary as any)[k] === undefined) (out.summary as any)[k] = v;
  const t: Terms = { ...doc.terms };
  for (const [k, v] of Object.entries(j.terms || {})) if (v !== null && v !== undefined && (t as any)[k] === undefined) (t as any)[k] = v;
  out.terms = t;
  if (!doc.techParams.length && Array.isArray(j.techParams)) {
    out.techParams = j.techParams.filter((p: any) => p?.name).map((p: any): TechParam => ({ name: String(p.name), value: String(p.value ?? '') }));
  }
  out.warnings = out.warnings.filter((w) => !(w.startsWith('No priced line items') && out.items.length));
  out.confidence = Math.min(1, Math.max(doc.confidence, out.items.length ? 0.75 : doc.confidence));
  return out;
}
const num = (x: any) => (x === null || x === undefined || x === '' ? null : Number.isFinite(+x) ? +x : null);

/** Compact fact sheet the model reasons over (keeps prompts small and grounded). */
export function factSheet(a: Analysis): string {
  const c = a.settings.currency;
  const k = keyFigures(a);
  const V = a.vendors;
  const lines: string[] = [];
  lines.push(`PROJECT: ${a.project.name} | enquiry ${a.project.ref ?? '-'} | client ${a.project.client ?? '-'} | currency ${c} | analysis date ${a.settings.analysisDate}`);
  lines.push(`ENGINEER'S ESTIMATE ex-GST: ${fmtMoney(a.estimateTotal, c)}`);
  lines.push(`ENGINE RECOMMENDATION: ${a.recommendation.headline}`);
  a.recommendation.reasons.forEach((r) => lines.push(`  reason: ${r}`));
  a.recommendation.conditions.forEach((r) => lines.push(`  condition: ${r}`));
  lines.push(`ADDRESSABLE SAVINGS (engine): ${fmtMoney(k.save, c)}; target after negotiation ${fmtMoney(k.negotiated, c)}`);
  lines.push('VENDORS:');
  for (const v of V) {
    lines.push(`- ${v.name} (${v.fileName}, ref ${v.ref ?? '-'}, dated ${v.date ?? '-'}): evaluated ${fmtMoney(v.evaluatedCost, c)} ex-GST, L${v.rank}; corrected basic ${fmtMoney(v.correctedBasic, c)}; arithmetic delta ${fmtMoney(v.arithmeticDelta, c)}; P&F ${fmtMoney(v.pf, c)}; freight ${fmtMoney(v.freight, c)}; discount ${fmtMoney(v.discount, c)}; loading missing ${fmtMoney(v.loadingMissing, c)}; loading qty ${fmtMoney(v.loadingQty, c)}; GST ${v.gstPct}%; tech ${v.techScore} ${v.techStatus} (${v.deviations} deviations); terms ${v.termsScore}; combined ${v.combinedScore}`);
    lines.push(`  terms: ${v.termsChecks.map((t) => `${t.label} ${t.ok ? 'OK' : 'NOT OK'} (${t.detail})`).join('; ')}`);
    if (v.extras.length) lines.push(`  extra/optional items: ${v.extras.map((x) => `${x.description} ${fmtMoney(x.amount, c)}`).join('; ')}`);
  }
  lines.push('LINE ITEMS (rate per BOQ unit):');
  for (const r of a.matrix) {
    lines.push(`- ${r.ref}. ${r.description} | ${r.qty} ${r.unit} | est ${fmtMoney(r.estimateRate, c)} | ${V.map((v) => `${v.name}: ${r.cells[v.id].rate === null ? 'not quoted' : fmtMoney(r.cells[v.id].rate, c)}${r.cells[v.id].isL1 ? ' L1' : ''}`).join(' | ')}`);
  }
  lines.push('TECHNICAL:');
  for (const t of a.tech) lines.push(`- ${t.parameter} req ${t.requirement || '-'} | ${V.map((v) => `${v.name}: ${t.cells[v.id].offered} ${t.cells[v.id].status}`).join(' | ')}`);
  lines.push('DISCREPANCIES:');
  for (const d of a.discrepancies) lines.push(`- ${d.id} ${d.severity} ${d.category} | ${d.vendor} | ${d.item ?? ''} | ${d.finding}${d.impact ? ` | impact ${fmtMoney(d.impact, c)}` : ''}`);
  lines.push('OPPORTUNITIES:');
  for (const o of a.opportunities) lines.push(`- ${o.title} (${o.type}, ${o.confidence}) saving ${fmtMoney(o.saving, c)}: ${o.detail}`);
  return lines.join('\n');
}

export async function narrate(a: Analysis, llm: LLM, signal?: AbortSignal): Promise<AiNarrative> {
  const prompt = `Below is the computed techno-commercial evaluation of a manufacturing procurement package. The numbers are correct; do not recompute or change them.

${factSheet(a)}

Write the analyst view for the purchase committee. Return ONLY JSON:
{
  "executiveSummary": "4-6 sentences: what was bought, who should get it and why, the money (quote the figures), the main conditions",
  "negotiationPoints": ["5-7 specific asks to the recommended vendor, each with the rupee value where known"],
  "risks": ["3-6 delivery, technical, commercial or contractual risks across bidders"],
  "valueEngineering": ["2-4 engineering or specification ideas that could lower lifecycle cost without reducing performance; mark them as suggestions to validate"]
}`;
  const reply = await llm.complete(prompt, { system: SYSTEM, maxTokens: 3000, signal });
  const j = parseJsonReply<any>(reply);
  return {
    executiveSummary: String(j.executiveSummary ?? ''),
    negotiationPoints: arr(j.negotiationPoints),
    risks: arr(j.risks),
    valueEngineering: arr(j.valueEngineering),
    model: llm.label,
  };
}
const arr = (x: any) => (Array.isArray(x) ? x.map(String) : []);

export interface ChatTurn { role: 'user' | 'assistant'; content: string }

export async function ask(a: Analysis, history: ChatTurn[], question: string, llm: LLM, onText?: (t: string) => void, signal?: AbortSignal): Promise<string> {
  const sources = a.documents.map((d) => `=== ${d.fileName} (${d.kind}, ${d.party}) ===\n${d.text.slice(0, 7000)}`).join('\n\n');
  const convo = history.slice(-8).map((t) => `${t.role.toUpperCase()}: ${t.content}`).join('\n');
  const prompt = `EVALUATION FACTS (computed by the engine, authoritative):
${factSheet(a)}

SOURCE DOCUMENT TEXT (may be truncated):
${sources.slice(0, 40000)}

${convo ? `CONVERSATION SO FAR:\n${convo}\n` : ''}
QUESTION: ${question}

Answer in plain prose or short bullets, under 200 words. Quote figures from the facts above and name the document they come from. If the documents do not say, answer "not stated in the documents".`;
  return llm.complete(prompt, { system: SYSTEM, maxTokens: 1500, onText, signal });
}
