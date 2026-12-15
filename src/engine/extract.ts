// Rule-based extraction: RawDoc -> ExtractedDoc (document type, party, line items,
// totals, commercial terms, technical parameters). Deterministic and explainable;
// the AI layer (src/ai) fills gaps on top of this.

import type { DocKind, ExtractedDoc, Grid, LineItem, RawDoc, Summary, Terms, TechParam } from './types';
import { isNumericCell, parseDate, parseNumber } from './util';

type Role = 'ref' | 'desc' | 'qty' | 'unit' | 'rate' | 'amount';

function roleOf(h: string): Role | null {
  const s = h.toLowerCase().trim();
  if (!s) return null;
  if (/desc|particular|item of work|scope of supply/.test(s)) return 'desc';
  if (/\b(qty|qnty|quantity|quan)\b/.test(s)) return 'qty';
  if (/rate|unit price|price/.test(s)) return 'rate';
  if (/amount|total|value|cost/.test(s)) return 'amount';
  if (/^(unit|units|uom|u\/m|unit of measure(ment)?)\b/.test(s)) return 'unit';
  if (/^(s\.?\s?no\.?|sr\.?( no\.?)?|sl\.?( no\.?)?|item( no\.?)?|no\.?|ref|#|pos)$/.test(s)) return 'ref';
  return null;
}

function itemHeader(row: string[]): Partial<Record<Role, number>> | null {
  const map: Partial<Record<Role, number>> = {};
  row.forEach((c, i) => {
    const r = roleOf(c);
    if (r && map[r] === undefined) map[r] = i;
  });
  const n = Object.keys(map).length;
  if (map.desc !== undefined && (map.qty !== undefined || map.rate !== undefined || map.amount !== undefined) && n >= 3) return map;
  return null;
}

function paramHeader(row: string[]): { name: number; value: number; kind: 'requirement' | 'offered' | 'value' } | null {
  const name = row.findIndex((c) => /^\s*(technical\s+)?parameters?\b|^\s*particulars?\s*$|^\s*characteristic/i.test(c));
  if (name < 0) return null;
  const value = row.findIndex((c, i) => i !== name && /require|specified|offered|guaranteed|value|data|vendor|bidder|confirm/i.test(c));
  if (value < 0) return null;
  const v = row[value].toLowerCase();
  const kind = /require|specified/.test(v) ? 'requirement' : /offered|guaranteed|vendor|bidder/.test(v) ? 'offered' : 'value';
  return { name, value, kind };
}

const SUMMARY_RE = /(sub[\s-]?total|grand total|^total\b|\btotal\b|gst|igst|cgst|sgst|vat|\btax\b|freight|transport|packing|p\s?&\s?f|forwarding|discount|round(ing)?[\s-]?off|insurance)/i;

function applySummary(summary: Summary, label: string, valueCell: string) {
  const l = label.toLowerCase();
  const val = parseNumber(valueCell);
  const pct = parseNumber((label.match(/(\d+(?:\.\d+)?)\s*%/) || [])[1]);
  const included = /incl|inclusive|included|free/i.test(valueCell) || /incl|inclusive/i.test(label);
  if (/sub[\s-]?total\s*[-–(]?\s*(?:[a-h]|section|part|[ivx]+)\b\)?\s*$/i.test(label.trim())) {
    return; // section sub-total (e.g. "Sub-total A"); the overall total comes later
  } else if (/discount|rebate|less:/.test(l)) {
    if (val !== null) summary.discountAmount ??= Math.abs(val);
    else if (pct !== null) summary.discountPct ??= pct;
    if (pct !== null) summary.discountPct ??= pct;
    return;
  } else if (/net (total|amount|value)/.test(l)) {
    summary.netTotal ??= val ?? undefined;
    return;
  } else if (/total\b.*\bexcl/.test(l)) {
    summary.subtotal ??= val ?? undefined;
  } else if (/grand total|total incl|including (gst|tax)|total with (gst|tax)|net payable|total amount payable/.test(l)) {
    summary.grandTotal ??= val ?? undefined;
  } else if (/gst|igst|cgst|sgst|vat|\btax\b/.test(l)) {
    if (pct !== null) summary.gstPct ??= pct;
    if (val !== null && val !== pct) summary.gstAmount ??= val;
  } else if (/packing|p\s?&\s?f|forwarding/.test(l)) {
    if (pct !== null) summary.pfPct ??= pct;
    if (val !== null && val !== pct) summary.pfAmount ??= val;
    if (included && val === null) summary.pfAmount ??= 0;
  } else if (/freight|transport/.test(l)) {
    if (included) summary.freightIncluded ??= true;
    else if (val !== null) {
      summary.freightAmount ??= val;
      summary.freightIncluded ??= false;
    }
  } else if (/sub[\s-]?total|^total\b|\btotal\b|basic/.test(l)) {
    summary.subtotal ??= val ?? undefined;
  }
}

function scanGrid(grid: Grid, out: { items: LineItem[]; params: { p: TechParam; kind: string }[]; summary: Summary; notes: string[] }) {
  const rows = grid.rows;
  let i = 0;
  while (i < rows.length) {
    const ih = itemHeader(rows[i]);
    const ph = ih ? null : paramHeader(rows[i]);
    // two-row headers: "Estimate (Rs.)" merged over "Rate | Amount" on the next row
    if (ih && rows[i + 1] && !rows[i + 1].some((c) => /\d{2,}/.test(c))) {
      rows[i + 1].forEach((c, k) => {
        const r = roleOf(c);
        if (r && ih[r] === undefined && !Object.values(ih).includes(k)) { ih[r] = k; }
      });
      if (rows[i + 1].some((c) => roleOf(c))) i++;
    }
    if (!ph && !ih) { i++; continue; }
    i++;
    for (; i < rows.length; i++) {
      const r = rows[i];
      if (itemHeader(r) || paramHeader(r)) break;
      if (ph) {
        const name = (r[ph.name] || '').trim();
        const value = (r[ph.value] || '').trim();
        if (!name && !value) continue;
        if (name && !value && r.filter(Boolean).length === 1) break; // section text after the table
        out.params.push({ p: { name, value }, kind: ph.kind });
        continue;
      }
      const h = ih!;
      const get = (role: Role) => (h[role] !== undefined ? (r[h[role]!] || '').trim() : '');
      let desc = get('desc');
      const ref = get('ref');
      const qty = parseNumber(get('qty'));
      const rate = parseNumber(get('rate'));
      const amountCell = get('amount') || [...r].reverse().find((c) => c && c !== desc) || '';
      const amount = isNumericCell(get('amount')) ? parseNumber(get('amount')) : null;
      if (!desc && ref && !isNumericCell(ref)) desc = ref;
      if (!desc && !ref && qty === null && amount === null) continue;
      if (desc && qty === null && rate === null && SUMMARY_RE.test(desc)) {
        applySummary(out.summary, desc, amountCell);
        continue;
      }
      if (desc && qty === null && rate === null && amount === null) {
        if (desc.length > 25) out.notes.push(desc);
        continue;
      }
      if (!desc) continue;
      out.items.push({
        ref: ref.replace(/\.$/, ''),
        description: desc,
        qty,
        unit: get('unit'),
        rate,
        amount,
        optional: /optional|alternate|alternative/i.test(desc) || undefined,
      });
    }
  }
}

// ---------------------------------------------------------------- terms

const LABELS: [keyof typeof FIELD, RegExp][] = [
  ['payment', /payment/],
  ['delivery', /deliver|completion period|lead time|dispatch schedule/],
  ['warranty', /warrant|guarantee period|defect liability/],
  ['validity', /validity|valid/],
  ['freight', /freight|transport/],
  ['pf', /packing|p\s?&\s?f|forwarding/],
  ['gst', /\bgst\b|\btax(es)?\b/],
  ['ld', /liquidated|\bld\b|penalt/],
  ['price', /price basis|prices?/],
];
const FIELD = { payment: 1, delivery: 1, warranty: 1, validity: 1, freight: 1, pf: 1, gst: 1, ld: 1, price: 1 };

function durationWeeks(s: string): number | undefined {
  const m = s.match(/(\d+(?:\.\d+)?)\s*(?:(?:-|to|–)\s*(\d+(?:\.\d+)?))?\s*(weeks?|wks?|days?|months?)/i);
  if (!m) return undefined;
  const n = Math.max(+m[1], m[2] ? +m[2] : 0);
  const u = m[3].toLowerCase();
  return u.startsWith('w') ? n : u.startsWith('d') ? Math.round((n / 7) * 10) / 10 : Math.round(n * 4.33 * 10) / 10;
}

export function extractTerms(text: string, summary: Summary = {}): Terms {
  const t: Terms = {};
  const clauses = text
    .replace(/([^.;:\n])\n(?=[a-z0-9(])/g, '$1 ')
    .split(/\n/)
    .flatMap((l) => l.split(/(?<=\.)\s+(?=[A-Z])|;\s+/))
    .map((c) => c.replace(/^[•\-*•\s]+/, '').trim())
    .filter((c) => c.length > 3);

  for (const clause of clauses) {
    const low = clause.toLowerCase();
    const labelMatch = low.match(/^([a-z][a-z &\/.()-]{1,32}?)\s*[:\-–]\s+/);
    const label = labelMatch ? labelMatch[1] : '';
    const fields = new Set<string>();
    if (label) LABELS.forEach(([f, re]) => re.test(label) && fields.add(f));
    if (!fields.size) {
      if (/advance|against (delivery|dispatch|proforma)|after commissioning/.test(low) && /%/.test(low)) fields.add('payment');
      else if (/deliver/.test(low) && /week|day|month/.test(low)) fields.add('delivery');
      if (/warrant|guarantee/.test(low) && /month|year/.test(low)) fields.add('warranty');
      if (/validity|valid for/.test(low) && /day|month/.test(low)) fields.add('validity');
      if (/freight|transport/.test(low)) fields.add('freight');
      if (/packing|p\s?&\s?f|forwarding/.test(low)) fields.add('pf');
      if (/\bgst\b/.test(low) && /%/.test(low)) fields.add('gst');
      if (/liquidated damages|\bld\b/.test(low)) fields.add('ld');
    }
    if (fields.has('price')) {
      if (/freight|for site|f\.o\.r/.test(low)) fields.add('freight');
      if (/packing|forwarding/.test(low)) fields.add('pf');
    }
    const inclusive = /includ|inclusive|for site|f\.?o\.?r\.?\s+(site|destination)|\bfree\b|borne by (us|vendor|supplier)/.test(low)
      && !/\bextra\b|exclud|at actuals?|to pay|not included|additional/.test(low);
    const extra = /\bextra\b|exclud|at actuals?|to pay|not included|additional/.test(low);
    for (const f of fields) {
      switch (f) {
        case 'payment': {
          if (t.paymentText) break;
          t.paymentText = clause;
          const adv = low.match(/(\d+(?:\.\d+)?)\s*%\s*(?:of [a-z ]+ )?(?:advance|with (?:the )?po|along with (?:the )?po|against (?:the )?po)/)
            || low.match(/advance[^.%\d]{0,30}?(\d+(?:\.\d+)?)\s*%/);
          t.advancePct = adv ? +adv[1] : /advance/.test(low) && !/%/.test(low) ? undefined : 0;
          break;
        }
        case 'delivery':
          if (t.deliveryWeeks === undefined) {
            const w = durationWeeks(low);
            if (w !== undefined) { t.deliveryWeeks = w; t.deliveryText = clause; }
          }
          break;
        case 'warranty':
          if (t.warrantyMonths === undefined) {
            const m = low.match(/(\d+)\s*(months?|years?|yrs?)/);
            if (m) { t.warrantyMonths = /y/.test(m[2]) ? +m[1] * 12 : +m[1]; t.warrantyText = clause; }
          }
          break;
        case 'validity':
          if (t.validityDays === undefined) {
            const m = low.match(/(\d+)\s*(days?|months?|weeks?)/);
            if (m) { t.validityDays = /m/.test(m[2][0]) ? +m[1] * 30 : /w/.test(m[2][0]) ? +m[1] * 7 : +m[1]; t.validityText = clause; }
          }
          break;
        case 'freight':
          t.freightText ??= clause;
          if (t.freightIncluded === undefined && (inclusive || extra)) t.freightIncluded = inclusive;
          if (t.freightAmount === undefined && extra) {
            const n = (clause.match(/\d[\d,]{3,}(\.\d+)?/) || [])[0];
            if (n) t.freightAmount = parseNumber(n) ?? undefined;
          }
          break;
        case 'pf': {
          t.pfText ??= clause;
          if (t.pfIncluded === undefined && (inclusive || extra)) t.pfIncluded = inclusive;
          const p = low.match(/(\d+(?:\.\d+)?)\s*%/);
          if (p && t.pfPct === undefined) t.pfPct = +p[1];
          break;
        }
        case 'gst': {
          const g = low.match(/(?:gst|tax)[^%\d]{0,14}(\d+(?:\.\d+)?)\s*%/) || low.match(/(\d+(?:\.\d+)?)\s*%\s*(?:gst|tax)/);
          if (g && t.gstPct === undefined) t.gstPct = +g[1];
          break;
        }
        case 'ld':
          t.ldText ??= clause;
          break;
      }
    }
  }
  // fall back to the price-table summary rows
  if (t.gstPct === undefined && summary.gstPct !== undefined) t.gstPct = summary.gstPct;
  if (t.pfPct === undefined && summary.pfPct !== undefined) t.pfPct = summary.pfPct;
  if (t.pfIncluded === undefined && summary.pfAmount !== undefined) t.pfIncluded = summary.pfAmount === 0;
  if (t.freightIncluded === undefined && summary.freightIncluded !== undefined) t.freightIncluded = summary.freightIncluded;
  if (t.freightAmount === undefined && summary.freightAmount !== undefined && !t.freightIncluded) t.freightAmount = summary.freightAmount;
  return t;
}

// ------------------------------------------------------- classification

export function classify(raw: RawDoc, paramKinds: string[]): DocKind {
  const name = raw.fileName.toLowerCase();
  const text = raw.text.toLowerCase();
  const score = { quotation: 0, specification: 0, boq: 0 };
  if (/quot|offer|bid|proposal|vendor|supplier/.test(name)) score.quotation += 4;
  if (/spec|tds|datasheet|data_sheet|technical|rfq|tender/.test(name)) score.specification += 4;
  if (/boq|bill.?of.?quant|estimate|\bbom\b/.test(name)) score.boq += 5;
  const count = (re: RegExp) => (text.match(re) || []).length;
  score.quotation += count(/quotation|our offer|offer no|quote no|we are pleased|authori[sz]ed signatory|kind attn|gstin|proforma/g);
  score.specification += count(/specification|\bshall\b|data sheet|scope of work|requirements?\b|bidders?\b/g) * 0.6;
  score.boq += count(/bill of quantities|\bboq\b|engineer'?s estimate|estimated rate|estimated amount/g) * 2;
  if (paramKinds.includes('requirement')) score.specification += 3;
  if (paramKinds.includes('offered')) score.quotation += 3;
  const best = (Object.entries(score) as [DocKind, number][]).sort((a, b) => b[1] - a[1])[0];
  return best[1] >= 2 ? best[0] : 'other';
}

const COMPANY_RE = /\b(pvt|private|ltd|limited|llp|inc|corp|corporation|works|engineering|engineers|industries|controls|systems|enterprises|company|technologies|tech|solutions|pumps|compressors|pneumatics|traders|fabricators|& co)\b/i;

function findParty(raw: RawDoc, kind: DocKind): string {
  const lines = raw.text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (kind === 'quotation') {
    for (const l of lines.slice(0, 8)) {
      if (/^(to|customer|client|kind attn|attn|ref|subject|m\/s)\b/i.test(l) || /fictional|client/i.test(l)) continue;
      if (COMPANY_RE.test(l) && l.length < 70) return l.split(/\s{2,}|\|/)[0].trim();
    }
    const first = lines.find((l) => !/^(to|ref|sub|date|dear)\b|quotation|offer|specification|bill of|^page\b/i.test(l));
    if (first && first.length <= 60 && !/\d{3,}/.test(first)) return first.split(/\s{2,}|\|/)[0].trim();
    const from = raw.fileName.replace(/\.[^.]+$/, '').replace(/^\d+[_\s-]*/, '').replace(/quotation|quote|offer/gi, '').replace(/[_-]+/g, ' ').trim();
    return from || 'Vendor';
  }
  return lines[0]?.slice(0, 80) || raw.fileName;
}

export function extractDoc(raw: RawDoc): ExtractedDoc {
  const acc = { items: [] as LineItem[], params: [] as { p: TechParam; kind: string }[], summary: {} as Summary, notes: [] as string[] };
  for (const g of raw.tables) scanGrid(g, acc);
  // the same table may be detected twice (e.g. sheet + text table); de-duplicate items
  const seen = new Set<string>();
  const items = acc.items.filter((it) => {
    const k = `${it.ref}|${it.description}|${it.qty}|${it.rate}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const kind = classify(raw, acc.params.map((p) => p.kind));
  const terms = extractTerms(raw.text, acc.summary);
  const text = raw.text;
  const dateLine = text.split('\n').find((l) => /\b(quotation|offer|quote)?\s*dated?\b/i.test(l) && parseDate(l));
  const date = parseDate(dateLine || '') || parseDate(text.slice(0, 1500));
  const refM = text.match(/(?:quotation|offer|quote|our)\s*(?:no\.?|ref\.?|number|reference)\s*[:\-]?\s*([A-Z0-9][A-Z0-9/\-.]{3,})/i)
    || text.match(/(?:enquiry ref|document no)\s*[:\-]?\s*([A-Z0-9][A-Z0-9/\-.]{3,})/i);
  const party = findParty(raw, kind);
  const notes = [...acc.notes];
  for (const l of text.split('\n')) if (/not in (our )?scope|excluded|by (client|purchaser|owner)|deviation/i.test(l) && !notes.includes(l.trim())) notes.push(l.trim());

  const warnings: string[] = [];
  if ((kind === 'quotation' || kind === 'boq') && !items.length) warnings.push('No priced line items found. Run AI extraction or check the file layout.');
  if (kind === 'quotation' && !acc.params.length) warnings.push('No technical particulars table found in this quotation.');
  let confidence = 0.2;
  if (items.length) confidence += 0.35;
  if (acc.summary.subtotal !== undefined) {
    const s = items.filter((i) => !i.optional).reduce((a, i) => a + (i.amount ?? 0), 0);
    if (Math.abs(s - acc.summary.subtotal) <= Math.max(1, s * 0.001)) confidence += 0.15;
    else confidence += 0.05;
  }
  const termCount = ['advancePct', 'deliveryWeeks', 'warrantyMonths', 'validityDays', 'gstPct'].filter((k) => (terms as any)[k] !== undefined).length;
  confidence += (termCount / 5) * 0.2;
  if (acc.params.length) confidence += 0.1;

  return {
    id: raw.id,
    fileName: raw.fileName,
    kind,
    party,
    ref: refM?.[1],
    date,
    currency: /usd|\$/i.test(text) && !/inr|rs\.?|₹/i.test(text) ? 'USD' : 'INR',
    items,
    summary: acc.summary,
    terms,
    techParams: acc.params.map((p) => p.p).filter((p) => p.name),
    notes: notes.slice(0, 12),
    project: (text.match(/\bproject\s*(?:name)?\s*[:\-]\s*([^\n|]+?)(?:\s{2,}|$)/im) || [])[1]?.trim(),
    client: (text.match(/\b(?:client|customer|owner|purchaser)\s*[:\-]\s*([^\n|]+?)(?:\s{2,}|$)/im) || [])[1]?.trim(),
    text,
    method: 'rules',
    confidence: Math.min(1, Math.round(confidence * 100) / 100),
    warnings,
  };
}
