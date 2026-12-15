import { describe, expect, it, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import * as XLSX from 'xlsx';
import mammoth from 'mammoth';
import {
  analyze, canonicalUnit, compareParam, extractDoc, extractTerms, parseDate, parseFile, parseNumber, similarity,
} from '../src/engine';
import type { Analysis, ExtractedDoc } from '../src/engine';
import { mergeExtraction } from '../src/ai/tasks';
import { parseJsonReply } from '../src/ai/llm';

describe('util', () => {
  it('parses Indian-format money', () => {
    expect(parseNumber('2,72,000')).toBe(272000);
    expect(parseNumber('Rs. 1,45,000/-')).toBe(145000);
    expect(parseNumber('3.5 lakh')).toBe(350000);
    expect(parseNumber('Included')).toBeNull();
    expect(parseNumber('(1,200)')).toBe(-1200);
  });
  it('parses dates', () => {
    expect(parseDate('Date: 20-Nov-2026')).toBe('2026-11-20');
    expect(parseDate('05/10/2026')).toBe('2026-10-05');
    expect(parseDate('2026-12-01')).toBe('2026-12-01');
  });
  it('normalises units', () => {
    expect(canonicalUnit('Length (6 m)')).toEqual({ unit: 'm', factor: 6 });
    expect(canonicalUnit('Nos.')).toEqual({ unit: 'nos', factor: 1 });
    expect(canonicalUnit('RMT')).toEqual({ unit: 'm', factor: 1 });
  });
  it('scores similar descriptions higher', () => {
    expect(similarity('Butterfly valve DN200 PN16', 'Butterfly valve DN 200, PN16 rating')).toBeGreaterThan(0.5);
    expect(similarity('Butterfly valve DN200', 'Ultrasonic level transmitter')).toBeLessThan(0.2);
  });
});

describe('terms extraction', () => {
  it('reads payment, delivery, warranty, validity, freight, P&F and GST', () => {
    const t = extractTerms(`Payment terms: 30% advance with PO, balance against proforma
Delivery: 10-12 weeks from date of PO.
Warranty: 2 years from commissioning
Validity: 45 days
Freight: included up to site. Packing & forwarding: 1% extra.
GST: 18% extra`);
    expect(t.advancePct).toBe(30);
    expect(t.deliveryWeeks).toBe(12);
    expect(t.warrantyMonths).toBe(24);
    expect(t.validityDays).toBe(45);
    expect(t.freightIncluded).toBe(true);
    expect(t.pfIncluded).toBe(false);
    expect(t.pfPct).toBe(1);
    expect(t.gstPct).toBe(18);
  });
  it('does not mistake payment milestones for delivery', () => {
    const t = extractTerms('Payment: 10% advance, 90% against delivery');
    expect(t.deliveryWeeks).toBeUndefined();
    expect(t.advancePct).toBe(10);
  });
});

describe('technical comparison', () => {
  const s = (r: string, o: string) => compareParam(r, o).status;
  it('handles numeric limits', () => {
    expect(s('>= 150 m3/h', '155 m3/h')).toBe('Exceeds');
    expect(s('>= 78 %', '76 %')).toBe('Deviation');
    expect(s('<= 1500 rpm', '1475 rpm')).toBe('Compliant');
    expect(s('<= 1500 rpm', '2900 rpm')).toBe('Deviation');
  });
  it('handles rating scales and materials', () => {
    expect(s('IE3 or better', 'IE2')).toBe('Deviation');
    expect(s('IE3 or better', 'IE4')).toBe('Exceeds');
    expect(s('IP54 or better', 'IP42')).toBe('Deviation');
    expect(s('IP54 or better', 'IP55')).toBe('Exceeds');
    expect(s('SS316', 'SS304')).toBe('Deviation');
    expect(s('CI FG260 or better', 'SG iron')).toBe('Exceeds');
    expect(s('Class F', 'Class F')).toBe('Compliant');
  });
  it('flags text mismatches and missing values', () => {
    expect(s('Cartridge type', 'Gland packing')).toBe('Deviation');
    expect(s('Cartridge type', '')).toBe('Not stated');
    expect(s('PN16', 'Complied')).toBe('Compliant');
  });
});

describe('AI merge', () => {
  it('fills gaps without overriding rule results', () => {
    const base: ExtractedDoc = {
      id: 'x', fileName: 'q.pdf', kind: 'other', party: 'Vendor', currency: 'INR', items: [], summary: {}, terms: { gstPct: 18 },
      techParams: [], notes: [], method: 'rules', confidence: 0.2, warnings: ['No priced line items found.'], text: '',
    };
    const m = mergeExtraction(base, parseJsonReply('```json\n{"kind":"quotation","party":"Acme Ltd","items":[{"ref":"1","description":"Pump","qty":2,"unit":"Nos","rate":10,"amount":20}],"terms":{"gstPct":12,"advancePct":10}}\n```'));
    expect(m.kind).toBe('quotation');
    expect(m.party).toBe('Acme Ltd');
    expect(m.items).toHaveLength(1);
    expect(m.terms.gstPct).toBe(18);
    expect(m.terms.advancePct).toBe(10);
    expect(m.method).toBe('ai');
  });
});

describe('sample project end to end', () => {
  let a: Analysis;
  beforeAll(async () => {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const dir = join(__dirname, '..', 'samples', 'project-etp-pumphouse');
    const docs: ExtractedDoc[] = [];
    for (const f of readdirSync(dir).sort()) {
      const b = readFileSync(join(dir, f));
      docs.push(extractDoc(await parseFile(f, b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), { pdfjs, XLSX, mammoth })));
    }
    a = analyze(docs, { analysisDate: '2026-12-16' });
  });

  it('classifies every document', () => {
    expect(a.documents.map((d) => d.kind)).toEqual(['specification', 'boq', 'quotation', 'quotation', 'quotation']);
    expect(a.vendors.map((v) => v.name)).toEqual(['Apex Fluid Systems Pvt Ltd', 'Bharat Pumps & Controls', 'Coastal Engineering Works']);
  });

  it('computes evaluated costs with corrections and loadings', () => {
    const [A, B, C] = a.vendors;
    expect(a.estimateTotal).toBe(5600000);
    expect(A.arithmeticDelta).toBe(10000);
    expect(A.evaluatedCost).toBe(5516100 + 55161);
    expect(B.loadingMissing).toBe(256000);   // 2 flow meters at highest other bid
    expect(B.loadingQty).toBe(76000);        // 20 m pipe at own rate
    expect(B.evaluatedCost).toBe(4729800 + 256000 + 76000 + 94596 + 120000);
    expect(C.evaluatedCost).toBe(5506800);   // optional spares excluded
    expect(B.rank).toBe(1);
  });

  it('normalises the per-length pipe price', () => {
    const pipe = a.matrix.find((r) => r.ref === '5')!;
    expect(pipe.cells.V3.rate).toBeCloseTo(4100);
    expect(pipe.cells.V3.qty).toBe(120);
  });

  it('grades technical compliance', () => {
    expect(a.vendors.map((v) => v.techStatus)).toEqual(['Acceptable', 'Not acceptable', 'Conditional']);
    expect(a.vendors[1].deviations).toBe(6);
  });

  it('finds the planted discrepancies', () => {
    const has = (cat: string, re: RegExp) => a.discrepancies.some((d) => d.category === cat && re.test(d.finding + d.vendor + (d.item ?? '')));
    expect(has('Cross-document', /4 nos but the BOQ has 3/)).toBe(true);
    expect(has('Arithmetic', /2,71,600/)).toBe(true);
    expect(has('Quantity', /short by 20/)).toBe(true);
    expect(has('Scope', /flow meter/i)).toBe(true);
    expect(has('Validity', /expired/)).toBe(true);
    expect(has('Tax', /12%/)).toBe(true);
    expect(has('Technical', /IP42/)).toBe(true);
    expect(has('Rate', /Installation/)).toBe(true);
  });

  it('recommends the best eligible techno-commercial bid', () => {
    expect(a.recommendation.vendorId).toBe('V1');
    expect(a.recommendation.lowestEvaluatedId).toBe('V2');
    expect(a.recommendation.lowestAcceptableId).toBe('V3');
    const neg = a.opportunities.find((o) => o.type === 'Negotiation' && o.confidence === 'Medium')!;
    expect(neg.saving).toBe(160500);
  });
});

describe('edge-case project', () => {
  let a: Analysis;
  const docs: ExtractedDoc[] = [];
  beforeAll(async () => {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const dir = join(__dirname, '..', 'samples', 'edge-cases-compressed-air');
    for (const f of readdirSync(dir).filter((f) => !f.endsWith('.md')).sort()) {
      const b = readFileSync(join(dir, f));
      docs.push(extractDoc(await parseFile(f, b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), { pdfjs, XLSX, mammoth })));
    }
    a = analyze(docs, { analysisDate: '2026-12-16' });
  });
  const doc = (re: RegExp) => docs.find((d) => re.test(d.fileName))!;

  it('reads a two-row BOQ header, skips section sub-totals and keeps the alternate out of the baseline', () => {
    const boq = doc(/BOQ/);
    expect(boq.items.find((i) => i.ref === '1')!.rate).toBe(3200000);
    expect(boq.summary.subtotal).toBe(10211000);
    expect(a.matrix).toHaveLength(10);
    expect(a.estimateTotal).toBe(10211000);
  });
  it('reads prose commercial conditions from a Word spec', () => {
    const t = doc(/Spec/).terms;
    expect([t.advancePct, t.deliveryWeeks, t.warrantyMonths, t.validityDays, t.freightIncluded, t.gstPct]).toEqual([10, 14, 24, 120, true, 18]);
  });
  it('parses the CSV quote with its own numbering, lakh notation, odd units and a discount', () => {
    const k = doc(/Kaveri/);
    expect(k.items).toHaveLength(10);
    expect(k.date).toBe('2026-12-02');
    expect(k.items.find((i) => /sequencer/i.test(i.description))!.rate).toBe(520000);
    const v = a.vendors.find((x) => /Kaveri/.test(x.name))!;
    expect(v.discount).toBe(198590);
    expect(v.freight).toBeCloseTo(9929500 * 0.015);
    expect(a.matrix.find((r) => r.ref === '1')!.cells[v.id].rate).toBe(3150000);   // matched by description, not by its serial no.
    expect(a.matrix.find((r) => r.ref === '5')!.cells[v.id].rate).toBe(2050);      // "Al pipe", RMT
  });
  it('reads the text quote: prose terms, missing item, alternate', () => {
    const n = doc(/Nilgiri/);
    expect([n.terms.validityDays, n.terms.warrantyMonths, n.terms.advancePct]).toEqual([90, 24, 25]);
    const v = a.vendors.find((x) => /NILGIRI/.test(x.name))!;
    expect(v.missingRefs).toEqual(['9']);
    expect(v.extras.some((x) => x.optional)).toBe(true);
  });
  it('handles the two-page PDF, a non-convertible unit, excess quantity, overstated sub-total and expiry', () => {
    const v = a.vendors.find((x) => /Orion/.test(x.name))!;
    expect(doc(/Orion_Pneumatics/).items).toHaveLength(10);
    expect(v.arithmeticDelta).toBe(50000);
    expect(a.matrix.find((r) => r.ref === '4')!.cells[v.id].amount).toBe(236000);
    expect(v.techStatus).toBe('Not acceptable');
    expect(a.discrepancies.some((d) => d.category === 'Validity' && /Orion/.test(d.vendor))).toBe(true);
  });
  it('treats "or better" on accuracy as a smaller-is-better limit', () => {
    const row = a.tech.find((t) => /accuracy/i.test(t.parameter))!;
    const st = Object.fromEntries(a.vendors.map((v) => [v.name.split(' ')[0], row.cells[v.id].status]));
    expect(st).toMatchObject({ Kaveri: 'Compliant', Orion: 'Deviation' });
  });
  it('keeps the cover letter and the prose quote out of the comparison', () => {
    expect(doc(/Cover/).kind).toBe('other');
    expect(doc(/Zenith/).items).toHaveLength(0);
    expect(doc(/Zenith/).party).toBe('Zenith Air Tech');
    expect(a.vendors).toHaveLength(3);
  });
});
