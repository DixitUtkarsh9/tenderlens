// Techno-commercial evaluation: normalises every quotation against the BOQ baseline and
// produces the comparison matrix, technical compliance matrix, discrepancy register,
// vendor scores, cost-optimisation opportunities and a recommendation.

import type {
  Analysis, Discrepancy, ExtractedDoc, LineItem, MatrixCell, MatrixRow, Opportunity, Settings,
  TechCell, TechRow, Terms, VendorEval,
} from './types';
import { DEFAULT_SETTINGS } from './types';
import { compareParam, techScore } from './techcompare';
import { addDays, canonicalUnit, fmtMoney, median, shortDesc, similarity } from './util';

const ABBR: [RegExp, string][] = [
  [/\bdi\b/gi, 'ductile iron'], [/\bci\b/gi, 'cast iron'], [/\bnrv\b/gi, 'non return valve'],
  [/\bbfv\b/gi, 'butterfly valve'], [/\bemf\b|\bemfm\b|\bmag(netic)? flow ?meter\b/gi, 'electromagnetic flow meter'],
  [/\bmcc\b/gi, 'motor control centre'], [/\bvfd\b/gi, 'variable frequency drive'], [/\bi&c\b|\bi & c\b/gi, 'installation commissioning'],
  [/\bms\b/gi, 'mild steel'], [/\bal\b|\balu\b/gi, 'aluminium'], [/\brefrig\.?/gi, 'refrigerated'],
  [/\berection\b/gi, 'installation'], [/flowmeter/gi, 'flow meter'], [/\bnb\b/gi, 'mm'], [/\bgi\b/gi, 'galvanised iron'], [/center/gi, 'centre'],
];
const expand = (s: string) => ABBR.reduce((t, [re, r]) => t.replace(re, r), s);

interface Baseline { ref: string; description: string; unit: string; qty: number; estimateRate: number | null }

export function analyze(docs: ExtractedDoc[], partial: Partial<Settings> = {}): Analysis {
  const settings: Settings = { ...DEFAULT_SETTINGS, ...partial, weights: { ...DEFAULT_SETTINGS.weights, ...(partial.weights || {}) } };
  const cur = settings.currency;
  const boq = docs.find((d) => d.kind === 'boq' && d.items.length);
  const spec = docs.find((d) => d.kind === 'specification');
  const quotes = docs.filter((d) => d.kind === 'quotation' && d.items.length);
  const discrepancies: Discrepancy[] = [];
  const add = (d: Omit<Discrepancy, 'id'>) => discrepancies.push({ id: `D-${String(discrepancies.length + 1).padStart(3, '0')}`, ...d });

  // ------------------------------------------------------------ baseline
  let baselineSource: Analysis['baselineSource'] = 'boq';
  let baseItems: LineItem[] = (boq?.items ?? []).filter((i) => !i.optional);
  if (!baseItems.length && spec?.items.length) { baseItems = spec.items.filter((i) => !i.optional); baselineSource = 'specification'; }
  if (!baseItems.length && quotes.length) { baseItems = quotes[0].items.filter((i) => !i.optional); baselineSource = 'quotation'; }
  const baseline: Baseline[] = baseItems.map((it, i) => ({
    ref: it.ref || String(i + 1),
    description: it.description,
    unit: canonicalUnit(it.unit).unit,
    qty: it.qty ?? 1,
    estimateRate: baselineSource === 'boq' ? it.rate ?? (it.amount && it.qty ? it.amount / it.qty : null) : null,
  }));
  for (const alt of (boq?.items ?? []).filter((i) => i.optional)) {
    add({ severity: 'Low', category: 'Scope', vendor: 'BOQ', item: shortDesc(alt.description),
      finding: 'Alternate / optional BOQ line kept out of the base evaluation.', action: 'Compare alternate offers separately once the base award is clear.' });
  }
  const label = (b: Baseline) => `${b.ref}. ${shortDesc(b.description, 44)}`;

  // ------------------------------------------------- spec vs BOQ (cross-document)
  const specQty: Record<string, number | null> = {};
  if (boq && spec?.items.length) {
    const pairs = matchItems(spec.items, baseline);
    for (const b of baseline) {
      const si = pairs.get(b.ref);
      specQty[b.ref] = si?.qty ?? null;
      if (si && si.qty !== null && si.qty !== b.qty) {
        add({
          severity: 'High', category: 'Cross-document', vendor: 'Spec vs BOQ', item: label(b),
          finding: `Specification scope lists ${si.qty} ${b.unit} but the BOQ has ${b.qty}. Vendors priced the BOQ quantity.`,
          impact: b.estimateRate ? (si.qty - b.qty) * b.estimateRate : undefined,
          action: 'Confirm the correct quantity with engineering and issue a BOQ corrigendum to all bidders.',
        });
      }
    }
    for (const si of spec.items) {
      if (![...pairs.values()].includes(si)) {
        add({ severity: 'Medium', category: 'Cross-document', vendor: 'Spec vs BOQ', item: shortDesc(si.description),
          finding: 'Item is in the specification scope but has no BOQ line.', action: 'Add a BOQ line or delete it from the scope.' });
      }
    }
  }
  const req: Terms = spec?.terms ?? {};

  // ------------------------------------------------------------ vendors
  interface Work {
    doc: ExtractedDoc; id: string; cells: Record<string, MatrixCell>; extras: LineItem[];
    stated: number; corrected: number; lineArith: number;
  }
  const works: Work[] = quotes.map((doc, n) => {
    const id = `V${n + 1}`;
    const pairs = matchItems(doc.items.filter((i) => !i.optional || true), baseline);
    const used = new Set([...pairs.values()]);
    const extras = doc.items.filter((i) => !used.has(i));
    const cells: Record<string, MatrixCell> = {};
    let stated = 0, corrected = 0, lineArith = 0;
    for (const b of baseline) {
      const it = pairs.get(b.ref);
      if (!it) {
        cells[b.ref] = { qty: null, unit: '', rate: null, amount: null, statedAmount: null, status: 'missing' };
        continue;
      }
      let status: MatrixCell['status'] = 'ok';
      let qty = it.qty ?? (it.amount !== null && it.rate ? it.amount / it.rate : b.qty);
      let rate = it.rate ?? (it.amount !== null && qty ? it.amount / qty : null);
      const statedAmount = it.amount ?? (rate !== null ? qty * rate : null);
      if (it.qty !== null && it.rate !== null && it.amount !== null) {
        const exp = it.qty * it.rate;
        if (Math.abs(it.amount - exp) > Math.max(1, exp * 0.001)) {
          status = 'arith';
          lineArith += it.amount - exp;
          add({ severity: 'High', category: 'Arithmetic', vendor: doc.party, item: label(b),
            finding: `Amount ${fmtMoney(it.amount, cur)} does not equal ${it.qty} × ${fmtMoney(it.rate, cur)} = ${fmtMoney(exp, cur)}.`,
            impact: it.amount - exp, action: 'Evaluate on the corrected amount and ask the vendor to confirm the unit rate in writing.' });
        }
      }
      stated += statedAmount ?? 0;
      corrected += rate !== null ? qty * rate : 0;
      // unit normalisation
      const vu = canonicalUnit(it.unit);
      if (it.unit && vu.unit === b.unit && vu.factor !== 1 && rate !== null) {
        add({ severity: 'Low', category: 'Unit', vendor: doc.party, item: label(b),
          finding: `Priced per "${it.unit}" against BOQ unit "${b.unit}". Normalised: ${qty} × ${vu.factor} = ${qty * vu.factor} ${b.unit} at ${fmtMoney(rate / vu.factor, cur)}/${b.unit}.`,
          action: 'No action for evaluation; state the BOQ unit in the purchase order.' });
        qty = qty * vu.factor;
        rate = rate / vu.factor;
      } else if (it.unit && b.unit && vu.unit !== b.unit) {
        status = status === 'ok' ? 'unit' : status;
        const amt = statedAmount ?? (rate !== null ? qty * rate : null);
        add({ severity: 'Medium', category: 'Unit', vendor: doc.party, item: label(b),
          finding: `Quoted ${qty} "${it.unit}" against BOQ ${b.qty} ${b.unit}; units cannot be converted. Evaluated on the quoted amount ${fmtMoney(amt, cur)} as covering the full BOQ quantity.`,
          action: 'Confirm in writing that the quoted amount covers the full BOQ quantity, or ask for a re-quote in the BOQ unit.' });
        if (amt !== null) { qty = b.qty; rate = amt / b.qty; }
      }
      if (Math.abs(qty - b.qty) > 1e-6) {
        status = status === 'ok' ? 'qty' : status;
        const diff = b.qty - qty;
        add({ severity: diff > 0 ? 'High' : 'Medium', category: 'Quantity', vendor: doc.party, item: label(b),
          finding: `Quoted ${round(qty)} ${b.unit} against BOQ ${b.qty} ${b.unit} (${diff > 0 ? 'short by' : 'excess of'} ${round(Math.abs(diff))}).`,
          impact: rate !== null ? diff * rate : undefined,
          action: diff > 0 ? 'Evaluation loads the shortfall at the vendor\'s own rate. Ask the vendor to quote the full quantity.' : 'Evaluate on BOQ quantity; confirm the rate applies to the BOQ quantity.' });
      }
      cells[b.ref] = { qty, unit: b.unit, rate, amount: rate !== null ? b.qty * rate : null, statedAmount, status };
    }
    for (const x of extras) {
      add({ severity: x.optional ? 'Low' : 'Medium', category: 'Scope', vendor: doc.party, item: shortDesc(x.description),
        finding: `${x.optional ? 'Optional item' : 'Item'} not in the BOQ: ${fmtMoney(x.amount ?? (x.qty ?? 1) * (x.rate ?? 0), cur)}${x.optional ? ' (excluded from evaluation)' : ''}.`,
        action: x.optional ? 'Decide whether the item is needed; use it as a negotiation lever if not.' : 'Confirm whether the item is already part of the BOQ scope; exclude from evaluation.' });
    }
    return { doc, id, cells, extras, stated, corrected, lineArith };
  });

  // ------------------------------------------------------ matrix + loading
  const matrix: MatrixRow[] = baseline.map((b) => ({
    ref: b.ref, description: b.description, unit: b.unit, qty: b.qty,
    estimateRate: b.estimateRate, estimateAmount: b.estimateRate !== null ? b.estimateRate * b.qty : null,
    specQty: specQty[b.ref] ?? undefined,
    cells: Object.fromEntries(works.map((w) => [w.id, w.cells[b.ref]])),
  }));

  // technical evaluation first (needed for "acceptable" benchmarks)
  const reqParams = spec?.techParams.length ? spec.techParams : unionParams(quotes);
  const tech: TechRow[] = reqParams.map((p) => ({
    parameter: p.name,
    requirement: spec?.techParams.length ? p.value : '',
    cells: {} as Record<string, TechCell>,
  }));
  const techByVendor: Record<string, TechCell[]> = {};
  for (const w of works) {
    techByVendor[w.id] = [];
    const noData = tech.length > 0 && w.doc.techParams.length === 0;
    if (noData) {
      add({ severity: 'High', category: 'Technical', vendor: w.doc.party,
        finding: `No technical particulars submitted: all ${tech.length} data-sheet parameters are unanswered, so the offer cannot be evaluated technically.`,
        action: 'Ask the vendor for the filled-in technical data sheet before evaluation.' });
    }
    for (const row of tech) {
      const match = bestParam(row.parameter, w.doc.techParams);
      const c = compareParam(row.requirement, match?.value ?? '', row.parameter);
      // a scope gap explains a missing value (e.g. flow meter not offered)
      if (c.status === 'Not stated') {
        const gap = matrix.find((m) => m.cells[w.id]?.status === 'missing' && similarity(expand(m.description), expand(row.parameter)) > 0.25);
        if (gap) c.note = `Item ${gap.ref} not quoted`;
      }
      row.cells[w.id] = c;
      techByVendor[w.id].push(c);
      if (c.status === 'Deviation') {
        add({ severity: 'High', category: 'Technical', vendor: w.doc.party, item: row.parameter,
          finding: `Offered ${c.offered} against requirement ${row.requirement || '—'}. ${c.note ?? ''}`.trim(),
          action: 'Seek compliance at no extra cost, or record a formal deviation with engineering approval.' });
      } else if (c.status === 'Not stated' && row.requirement && !noData) {
        add({ severity: 'Medium', category: 'Technical', vendor: w.doc.party, item: row.parameter,
          finding: `No value offered for "${row.parameter}" (required ${row.requirement}). ${c.note ?? ''}`.trim(),
          action: 'Request the guaranteed value / data sheet.' });
      } else if (c.status === 'Review') {
        add({ severity: 'Low', category: 'Technical', vendor: w.doc.party, item: row.parameter,
          finding: `Offered ${c.offered} against ${row.requirement || 'no stated requirement'}: ${c.note ?? 'needs review'}.`,
          action: 'Engineering to confirm acceptability.' });
      }
    }
  }
  const techStatus = (cells: TechCell[]): VendorEval['techStatus'] => {
    const dev = cells.filter((c) => c.status === 'Deviation').length;
    const open = cells.filter((c) => c.status === 'Not stated' || c.status === 'Review').length;
    if (dev === 0 && open === 0) return 'Acceptable';
    if (dev <= settings.maxDeviationsForConditional && dev + open <= settings.maxDeviationsForConditional + 2) return 'Conditional';
    return 'Not acceptable';
  };
  const statusOf: Record<string, VendorEval['techStatus']> = {};
  for (const w of works) statusOf[w.id] = tech.length ? techStatus(techByVendor[w.id]) : 'Conditional';

  // L1 and outliers per line
  for (const row of matrix) {
    const priced = works.filter((w) => row.cells[w.id].rate !== null);
    const min = Math.min(...priced.map((w) => row.cells[w.id].rate!));
    const minAcc = Math.min(...priced.filter((w) => statusOf[w.id] !== 'Not acceptable').map((w) => row.cells[w.id].rate!));
    for (const w of priced) {
      const c = row.cells[w.id];
      if (c.rate === min) { c.isL1 = true; row.l1Vendor ??= w.id; }
      if (c.rate === minAcc) row.l1AcceptableVendor ??= w.id;
      const others = priced.filter((o) => o !== w).map((o) => row.cells[o.id].rate!);
      const med = median(others);
      if (med && others.length >= 2 && c.rate! > med * (1 + settings.outlierPct / 100)) {
        c.outlier = true;
        add({ severity: 'Medium', category: 'Rate', vendor: w.doc.party, item: `${row.ref}. ${shortDesc(row.description, 44)}`,
          finding: `Rate ${fmtMoney(c.rate, cur)} is ${pct((c.rate! - med) / med)} above the median of other bids (${fmtMoney(med, cur)}).`,
          impact: (c.rate! - med) * row.qty, action: 'Negotiate towards the median rate or ask for a cost breakdown.' });
      }
    }
  }

  // ------------------------------------------------------ vendor evaluation
  const vendors: VendorEval[] = works.map((w) => {
    const d = w.doc;
    const t = d.terms;
    let loadingMissing = 0;
    const missingRefs: string[] = [];
    let loadingQty = 0;
    for (const row of matrix) {
      const c = row.cells[w.id];
      if (c.status === 'missing') {
        missingRefs.push(row.ref);
        const others = works.filter((o) => o !== w).map((o) => row.cells[o.id].rate).filter((r): r is number => r !== null);
        const loadRate = settings.missingItemLoading === 'max' && others.length ? Math.max(...others) : row.estimateRate ?? (others.length ? Math.max(...others) : 0);
        loadingMissing += loadRate * row.qty;
        add({ severity: 'High', category: 'Scope', vendor: d.party, item: `${row.ref}. ${shortDesc(row.description, 44)}`,
          finding: `Item not quoted. Loaded at ${fmtMoney(loadRate, cur)}/${row.unit} (${settings.missingItemLoading === 'max' ? 'highest other bid' : 'estimate'}) = ${fmtMoney(loadRate * row.qty, cur)}.`,
          impact: loadRate * row.qty, action: 'Ask the vendor to quote the item or confirm the exclusion in writing.' });
      } else if (c.rate !== null && c.qty !== null) {
        loadingQty += (row.qty - c.qty) * c.rate;
      }
    }
    const correctedBasic = w.corrected;
    const pfPct = t.pfIncluded ? 0 : t.pfPct ?? d.summary.pfPct;
    const pf = t.pfIncluded ? 0 : pfPct !== undefined ? (correctedBasic * pfPct) / 100 : d.summary.pfAmount ?? 0;
    let freight = t.freightIncluded ? 0 : t.freightAmount ?? d.summary.freightAmount ?? 0;
    if (t.freightIncluded === false && !freight) {
      freight = (correctedBasic * settings.unstatedFreightPct) / 100;
      add({ severity: 'Medium', category: 'Commercial', vendor: d.party,
        finding: `Freight is extra but no amount is stated ("${shortDesc(t.freightText ?? '', 60)}"). Loaded at ${settings.unstatedFreightPct}% of basic value = ${fmtMoney(freight, cur)}.`,
        impact: freight, action: 'Ask for a firm freight amount or FOR-site pricing.' });
    }
    const discount = d.summary.discountAmount ?? (d.summary.discountPct ? (correctedBasic * d.summary.discountPct) / 100 : 0);
    if (discount) {
      add({ severity: 'Low', category: 'Commercial', vendor: d.party, finding: `Discount of ${fmtMoney(discount, cur)}${d.summary.discountPct ? ` (${d.summary.discountPct}%)` : ''} offered on the quoted total; deducted in evaluation.`,
        action: 'Make sure the purchase order carries the discount; confirm it is unconditional.' });
    }
    const evaluatedCost = correctedBasic + loadingQty + loadingMissing + pf + freight - discount;
    const gstPct = t.gstPct ?? d.summary.gstPct ?? settings.defaultGstPct;
    const gstAmount = ((correctedBasic - discount + pf + freight) * gstPct) / 100;
    const weeks = t.deliveryWeeks ?? req.deliveryWeeks ?? 12;
    const advanceCost = ((t.advancePct ?? 0) / 100) * evaluatedCost * (settings.costOfCapitalPct / 100) * (weeks / 52);
    const quotedSubtotal = d.summary.subtotal ?? null;
    const statedNonOptional = d.items.filter((i) => !i.optional).reduce((s, i) => s + (i.amount ?? 0), 0);
    if (quotedSubtotal !== null && Math.abs(quotedSubtotal - statedNonOptional) > Math.max(1, statedNonOptional * 0.001)) {
      add({ severity: 'High', category: 'Arithmetic', vendor: d.party, finding: `Sub-total ${fmtMoney(quotedSubtotal, cur)} does not equal the sum of line amounts ${fmtMoney(statedNonOptional, cur)}.`,
        impact: quotedSubtotal - statedNonOptional, action: 'Evaluate on the recomputed total; get written confirmation.' });
    }
    const extrasValue = w.extras.filter((x) => !x.optional).reduce((s, x) => s + (x.amount ?? 0), 0);
    const arithmeticDelta = quotedSubtotal !== null ? quotedSubtotal - correctedBasic - extrasValue : w.lineArith;

    // commercial terms vs spec
    const checks: VendorEval['termsChecks'] = [];
    const chk = (labelTxt: string, has: boolean, ok: boolean, detail: string) => checks.push({ label: labelTxt, ok: has && ok, detail: has ? detail : 'Not stated' });
    const reqAdv = req.advancePct ?? 10;
    chk('Advance payment', t.advancePct !== undefined, (t.advancePct ?? 0) <= reqAdv, `${t.advancePct ?? 0}% (max ${reqAdv}%)`);
    if (req.deliveryWeeks !== undefined || t.deliveryWeeks !== undefined)
      chk('Delivery', t.deliveryWeeks !== undefined, (t.deliveryWeeks ?? 99) <= (req.deliveryWeeks ?? 99), `${t.deliveryWeeks} wk${req.deliveryWeeks ? ` (req ≤ ${req.deliveryWeeks})` : ''}`);
    if (req.warrantyMonths !== undefined || t.warrantyMonths !== undefined)
      chk('Warranty', t.warrantyMonths !== undefined, (t.warrantyMonths ?? 0) >= (req.warrantyMonths ?? 0), `${t.warrantyMonths} months${req.warrantyMonths ? ` (req ≥ ${req.warrantyMonths})` : ''}`);
    if (req.validityDays !== undefined || t.validityDays !== undefined)
      chk('Offer validity', t.validityDays !== undefined, (t.validityDays ?? 0) >= (req.validityDays ?? 0), `${t.validityDays} days${req.validityDays ? ` (req ≥ ${req.validityDays})` : ''}`);
    chk('Freight', t.freightIncluded !== undefined || freight > 0, t.freightIncluded === true || !req.freightIncluded, t.freightIncluded ? 'Included' : `Extra${t.freightAmount ?? d.summary.freightAmount ? ' ' + fmtMoney(freight, cur) : ', amount not stated'}`);
    chk('Packing & forwarding', t.pfIncluded !== undefined || pf > 0, t.pfIncluded === true || !req.pfIncluded, t.pfIncluded ? 'Included' : `Extra ${pfPct !== undefined ? pfPct + '%' : fmtMoney(pf, cur)}`);
    for (const c of checks) {
      if (!c.ok) {
        add({ severity: c.label === 'Advance payment' || c.label === 'Offer validity' ? 'Medium' : 'Low', category: 'Commercial', vendor: d.party,
          finding: `${c.label}: ${c.detail} does not meet the specification.`,
          action: c.label === 'Advance payment' ? 'Negotiate advance down to the specified limit, backed by an advance bank guarantee.'
            : c.label === 'Offer validity' ? 'Ask the vendor to extend validity to cover the approval cycle.'
            : 'Negotiate compliance with the specified commercial conditions.' });
      }
    }
    // tax
    const specGst = req.gstPct ?? settings.defaultGstPct;
    if (t.gstPct !== undefined && t.gstPct !== specGst) {
      add({ severity: 'Medium', category: 'Tax', vendor: d.party, finding: `GST quoted at ${t.gstPct}% while the specification applies ${specGst}%.`,
        impact: ((correctedBasic + pf + freight) * (specGst - t.gstPct)) / 100,
        action: 'Verify HSN codes and the applicable GST rate; a wrong rate shifts the landed cost and input-credit claim.' });
    }
    // validity expiry
    if (d.date && t.validityDays) {
      const expires = addDays(d.date, t.validityDays);
      if (expires < settings.analysisDate) {
        add({ severity: 'High', category: 'Validity', vendor: d.party, finding: `Offer dated ${d.date} with ${t.validityDays} days validity expired on ${expires}.`,
          action: 'Obtain a written validity extension before award; prices may be revised.' });
      }
    }
    const deviations = techByVendor[w.id].filter((c) => c.status === 'Deviation').length;
    return {
      id: w.id, name: d.party, fileName: d.fileName, ref: d.ref, date: d.date,
      quotedSubtotal, correctedBasic, arithmeticDelta, pf, freight, loadingMissing, loadingQty,
      discount, evaluatedCost, gstPct, gstAmount, totalWithGst: correctedBasic - discount + pf + freight + gstAmount, advanceCost,
      extras: w.extras, missingRefs,
      techScore: tech.length ? techScore(techByVendor[w.id]) : 0, deviations, techStatus: statusOf[w.id],
      termsScore: checks.length ? Math.round((checks.filter((c) => c.ok).length / checks.length) * 1000) / 10 : 0,
      termsChecks: checks, commercialScore: 0, combinedScore: 0, rank: 0, terms: t,
    };
  });

  const minCost = Math.min(...vendors.map((v) => v.evaluatedCost));
  const W = settings.weights;
  const wsum = W.commercial + W.technical + W.terms || 1;
  for (const v of vendors) {
    v.commercialScore = Math.round((minCost / v.evaluatedCost) * 1000) / 10;
    v.combinedScore = Math.round(((v.commercialScore * W.commercial + v.techScore * W.technical + v.termsScore * W.terms) / wsum) * 10) / 10;
  }
  [...vendors].sort((a, b) => a.evaluatedCost - b.evaluatedCost).forEach((v, i) => (v.rank = i + 1));

  // ------------------------------------------------------ recommendation
  const eligible = vendors.filter((v) => v.techStatus !== 'Not acceptable');
  const rec = [...eligible].sort((a, b) => b.combinedScore - a.combinedScore)[0] ?? null;
  const lowest = [...vendors].sort((a, b) => a.evaluatedCost - b.evaluatedCost)[0] ?? null;
  const lowestAcc = [...eligible].sort((a, b) => a.evaluatedCost - b.evaluatedCost)[0] ?? null;
  const reasons: string[] = [];
  const conditions: string[] = [];
  if (rec) {
    reasons.push(`Highest techno-commercial score ${rec.combinedScore}/100 (commercial ${rec.commercialScore}, technical ${rec.techScore}, terms ${rec.termsScore}; weights ${W.commercial}/${W.technical}/${W.terms}).`);
    reasons.push(`Evaluated cost ${fmtMoney(rec.evaluatedCost, cur)} ex-GST, rank L${rec.rank} of ${vendors.length}.`);
    if (lowest && lowest.id !== rec.id) {
      reasons.push(`${lowest.name} is L1 at ${fmtMoney(lowest.evaluatedCost, cur)} but is ${lowest.techStatus === 'Not acceptable' ? `technically not acceptable (${lowest.deviations} deviations)` : `lower on combined score (${lowest.combinedScore})`}.`);
    }
    if (lowestAcc && lowestAcc.id !== rec.id) {
      reasons.push(`${lowestAcc.name} is the lowest technically eligible bid (${fmtMoney(lowestAcc.evaluatedCost, cur)}), ${fmtMoney(rec.evaluatedCost - lowestAcc.evaluatedCost, cur)} cheaper, but ${lowestAcc.techStatus === 'Conditional' ? `is conditional (${lowestAcc.deviations} deviation${lowestAcc.deviations === 1 ? '' : 's'})` : 'scores lower'} and meets ${lowestAcc.termsChecks.filter((c) => c.ok).length}/${lowestAcc.termsChecks.length} commercial conditions.`);
    }
    if (rec.arithmeticDelta > 0) conditions.push(`Order on corrected values: quoted total overstated by ${fmtMoney(rec.arithmeticDelta, cur)}.`);
    rec.termsChecks.filter((c) => !c.ok).forEach((c) => conditions.push(`Bring ${c.label.toLowerCase()} in line with the specification (offered: ${c.detail}).`));
    tech.forEach((r) => { const c = r.cells[rec.id]; if (c.status === 'Deviation' || c.status === 'Not stated') conditions.push(`Resolve ${r.parameter}: offered ${c.offered}, required ${r.requirement}.`); });
    if (rec.missingRefs.length) conditions.push(`Obtain prices for items ${rec.missingRefs.join(', ')}.`);
  }
  const headline = rec
    ? `Recommend ${rec.name} at ${fmtMoney(rec.evaluatedCost, cur)} (ex-GST, evaluated)${conditions.length ? ', subject to conditions' : ''}.`
    : 'No technically acceptable offer. Re-tender or seek clarifications.';

  // ------------------------------------------------------ opportunities
  const opportunities = rec ? buildOpportunities(rec, vendors, matrix, settings, req, discrepancies) : [];

  const estimateTotal = baseline.some((b) => b.estimateRate !== null)
    ? baseline.reduce((s, b) => s + (b.estimateRate ?? 0) * b.qty, 0) : null;

  const sevOrder = { High: 0, Medium: 1, Low: 2 };
  discrepancies.sort((a, b) => sevOrder[a.severity] - sevOrder[b.severity]);
  discrepancies.forEach((d, i) => (d.id = `D-${String(i + 1).padStart(3, '0')}`));

  return {
    generatedAt: new Date().toISOString(),
    settings,
    project: {
      name: spec?.project || boq?.project || quotes[0]?.project || 'Untitled project',
      ref: spec?.ref || boq?.ref,
      client: spec?.client || boq?.client,
    },
    documents: docs,
    baselineSource,
    estimateTotal,
    vendors,
    matrix,
    tech,
    discrepancies,
    opportunities,
    recommendation: { vendorId: rec?.id ?? null, lowestEvaluatedId: lowest?.id ?? null, lowestAcceptableId: lowestAcc?.id ?? null, headline, reasons, conditions },
  };
}

function buildOpportunities(rec: VendorEval, vendors: VendorEval[], matrix: MatrixRow[], s: Settings, req: Terms, disc: Discrepancy[]): Opportunity[] {
  const cur = s.currency;
  const ops: Opportunity[] = [];
  const add = (o: Omit<Opportunity, 'id'>) => ops.push({ id: `O-${ops.length + 1}`, ...o });
  const eligible = vendors.filter((v) => v.techStatus !== 'Not acceptable');

  if (rec.arithmeticDelta > 0) {
    add({ type: 'Correction', title: 'Correct arithmetic errors before PO', saving: rec.arithmeticDelta, confidence: 'High',
      detail: `${rec.name}'s quoted sub-total is ${fmtMoney(rec.arithmeticDelta, cur)} higher than qty × rate. Issue the PO on corrected line amounts.` });
  }
  // negotiation to best eligible line rate
  const lines: string[] = [];
  let neg = 0;
  for (const row of matrix) {
    const mine = row.cells[rec.id];
    if (mine.rate === null) continue;
    const best = eligible.filter((v) => v.id !== rec.id).map((v) => ({ v, r: row.cells[v.id].rate })).filter((x) => x.r !== null && x.r < mine.rate!)
      .sort((a, b) => a.r! - b.r!)[0];
    if (best) {
      const sv = (mine.rate - best.r!) * row.qty;
      neg += sv;
      lines.push(`item ${row.ref} to ${fmtMoney(best.r, cur)} (${best.v.name}, saves ${fmtMoney(sv, cur)})`);
    }
  }
  if (neg > 0) {
    add({ type: 'Negotiation', title: 'Match the lowest technically eligible line rates', saving: neg, confidence: 'Medium',
      detail: `Use competing eligible bids as benchmarks: ${lines.join('; ')}.` });
  }
  // stretch: all bids including non-compliant
  let stretch = 0;
  for (const row of matrix) {
    const mine = row.cells[rec.id];
    if (mine.rate === null) continue;
    const minAll = Math.min(...vendors.map((v) => row.cells[v.id].rate ?? Infinity));
    const minEl = Math.min(mine.rate, ...eligible.map((v) => row.cells[v.id].rate ?? Infinity));
    if (minAll < minEl) stretch += (minEl - minAll) * row.qty;
  }
  if (stretch > 0) {
    add({ type: 'Negotiation', title: 'Stretch target from non-compliant bids', saving: stretch, confidence: 'Low',
      detail: 'Bids that failed technical evaluation still show where the market is on comparable items (valves, pipes, installation). Use them as a soft reference only; their pump prices reflect a lower specification.' });
  }
  if (rec.pf > 0 || rec.freight > 0) {
    add({ type: 'Commercial terms', title: 'Ask for packing, forwarding and freight to be absorbed', saving: rec.pf + rec.freight, confidence: 'Medium',
      detail: `The specification asks for FOR-site, inclusive prices. ${rec.name} adds ${rec.pf ? `P&F ${fmtMoney(rec.pf, cur)}` : ''}${rec.pf && rec.freight ? ' and ' : ''}${rec.freight ? `freight ${fmtMoney(rec.freight, cur)}` : ''}.` });
  }
  const reqAdv = req.advancePct ?? 10;
  if ((rec.terms.advancePct ?? 0) > reqAdv) {
    const excess = ((rec.terms.advancePct! - reqAdv) / 100) * rec.evaluatedCost * (s.costOfCapitalPct / 100) * ((rec.terms.deliveryWeeks ?? 12) / 52);
    add({ type: 'Commercial terms', title: `Reduce advance from ${rec.terms.advancePct}% to ${reqAdv}%`, saving: excess, confidence: 'Medium',
      detail: `Financing cost of the extra advance at ${s.costOfCapitalPct}% p.a. over ${rec.terms.deliveryWeeks ?? 12} weeks.` });
  }
  // split award (alternative, not additive)
  if (eligible.length > 1) {
    let split = 0;
    const award: Record<string, string[]> = {};
    for (const row of matrix) {
      const opts = eligible.map((v) => ({ v, a: row.cells[v.id].amount })).filter((x) => x.a !== null).sort((a, b) => a.a! - b.a!);
      if (!opts.length) continue;
      split += opts[0].a!;
      (award[opts[0].v.name] ||= []).push(row.ref);
    }
    const recLines = matrix.reduce((t, row) => t + (row.cells[rec.id].amount ?? 0), 0);
    const saving = recLines - split;
    if (saving > 0 && Object.keys(award).length > 1) {
      add({ type: 'Award strategy', title: 'Split award by lowest eligible line price (alternative)', saving, confidence: 'Low',
        detail: `${Object.entries(award).map(([n, r]) => `${n}: items ${r.join(', ')}`).join(' | ')}. Splits single-point responsibility for performance guarantees; consider only for loosely coupled items (pipes, valves, instruments). Not additive with negotiation savings.` });
    }
  }
  // optional extras offered by anyone
  for (const v of vendors) for (const x of v.extras.filter((e) => e.optional)) {
    add({ type: 'Scope', title: `Decide on optional item from ${v.name}`, saving: 0, confidence: 'Low',
      detail: `"${shortDesc(x.description, 70)}" at ${fmtMoney(x.amount, cur)}. If spares are needed, ask the recommended vendor for a matching offer or bundle it as a negotiation lever.` });
  }
  // budget / estimate
  const over = matrix.filter((r) => r.estimateRate && r.cells[rec.id].rate !== null && r.cells[rec.id].rate! > r.estimateRate * (1 + s.estimateVariancePct / 100));
  if (over.length) {
    add({ type: 'Budget', title: 'Lines above engineer\'s estimate', saving: over.reduce((t, r) => t + (r.cells[rec.id].rate! - r.estimateRate!) * r.qty, 0), confidence: 'Medium',
      detail: over.map((r) => `item ${r.ref} at ${pct((r.cells[rec.id].rate! - r.estimateRate!) / r.estimateRate!)} over estimate`).join('; ') + '. Ask for a cost breakdown.' });
  }
  const below = matrix.filter((r) => r.estimateRate && vendors.every((v) => r.cells[v.id].rate === null || r.cells[v.id].rate! < r.estimateRate! * 0.9));
  if (below.length) {
    add({ type: 'Budget', title: 'Estimate is high on some lines', saving: 0, confidence: 'Low',
      detail: `Every bid is >10% below the estimate on items ${below.map((r) => r.ref).join(', ')}. Update the cost database for future estimates.` });
  }
  const scopeExposure = disc.filter((d) => d.category === 'Cross-document' && d.impact && d.impact > 0);
  if (scopeExposure.length) {
    add({ type: 'Scope', title: 'Budget for scope gaps between spec and BOQ', saving: 0, confidence: 'High',
      detail: `${scopeExposure.map((d) => d.item).join('; ')}: about ${fmtMoney(scopeExposure.reduce((t, d) => t + (d.impact || 0), 0), cur)} at estimate rates is not in any price. Resolve before award to avoid a variation order.` });
  }
  return ops;
}

// ---------------------------------------------------------------- matching

function matchItems(items: LineItem[], baseline: Baseline[]): Map<string, LineItem> {
  const pairs: { b: Baseline; it: LineItem; s: number }[] = [];
  for (const it of items) for (const b of baseline) {
    let s = similarity(expand(it.description), expand(b.description));
    if (it.ref && it.ref === b.ref) s += 0.25;
    if (s >= 0.35) pairs.push({ b, it, s });
  }
  pairs.sort((a, b) => b.s - a.s);
  const out = new Map<string, LineItem>();
  const used = new Set<LineItem>();
  for (const p of pairs) {
    if (out.has(p.b.ref) || used.has(p.it)) continue;
    out.set(p.b.ref, p.it);
    used.add(p.it);
  }
  return out;
}

function bestParam(name: string, params: { name: string; value: string }[]) {
  let best: { name: string; value: string } | undefined;
  let bs = 0.45;
  for (const p of params) {
    const s = similarity(name, p.name);
    if (s > bs) { bs = s; best = p; }
  }
  return best;
}

function unionParams(quotes: ExtractedDoc[]) {
  const out: { name: string; value: string }[] = [];
  for (const q of quotes) for (const p of q.techParams) if (!out.some((o) => similarity(o.name, p.name) > 0.7)) out.push({ name: p.name, value: '' });
  return out;
}

const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;
const round = (x: number) => Math.round(x * 100) / 100;
