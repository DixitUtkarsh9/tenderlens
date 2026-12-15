// Format parsers: turn a file (ArrayBuffer) into RawDoc { text, tables }.
// Library handles are injected so the same code runs in the browser and in Node (CLI/tests).

import type { Grid, RawDoc } from './types';
import { uid } from './util';

export interface ParserDeps {
  pdfjs?: any;     // pdfjs-dist module (browser build or legacy Node build)
  XLSX: any;       // SheetJS
  mammoth: any;    // mammoth (DOCX -> HTML)
}

export const SUPPORTED = ['pdf', 'xlsx', 'xls', 'xlsm', 'csv', 'docx', 'txt', 'md'];

export async function parseFile(fileName: string, data: ArrayBuffer, deps: ParserDeps): Promise<RawDoc> {
  const ext = (fileName.split('.').pop() || '').toLowerCase();
  const base = { id: uid('doc'), fileName, ext, sizeBytes: data.byteLength };
  switch (ext) {
    case 'pdf':
      return { ...base, ...(await parsePdf(data, deps.pdfjs)) };
    case 'xlsx': case 'xls': case 'xlsm': case 'csv':
      return { ...base, ...parseSheet(data, deps.XLSX, ext) };
    case 'docx':
      return { ...base, ...(await parseDocx(data, deps.mammoth)) };
    case 'txt': case 'md':
      return { ...base, ...parseText(new TextDecoder().decode(data)) };
    default:
      throw new Error(`Unsupported file type .${ext}. Supported: ${SUPPORTED.join(', ')}`);
  }
}

// ------------------------------------------------------------------ PDF

interface Cell { x: number; x2: number; y: number; size: number; text: string; page: number }
interface Line { y: number; page: number; size: number; cells: Cell[] }

const HEADER_WORDS = /\b(description|particulars|qty|quantity|unit|uom|rate|price|amount|total|parameter|requirement|offered|value|s\.?\s?no|sr|sl|item)\b/i;

async function parsePdf(data: ArrayBuffer, pdfjs: any): Promise<Omit<RawDoc, 'id' | 'fileName' | 'ext'>> {
  if (!pdfjs) throw new Error('PDF support is not loaded');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data), isEvalSupported: false, useSystemFonts: true }).promise;
  const lines: Line[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const items: Cell[] = tc.items
      .filter((it: any) => typeof it.str === 'string' && it.str.trim())
      .map((it: any) => {
        const [a, b, , , e, f] = it.transform;
        const size = Math.hypot(a, b) || it.height || 10;
        return { x: e, x2: e + (it.width || 0), y: f, size, text: it.str, page: p };
      });
    // group into lines by y (top to bottom)
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const pageLines: Line[] = [];
    for (const it of items) {
      const ln = pageLines.find((l) => Math.abs(l.y - it.y) <= Math.max(2, it.size * 0.3));
      if (ln) ln.cells.push(it);
      else pageLines.push({ y: it.y, page: p, size: it.size, cells: [it] });
    }
    for (const ln of pageLines) {
      ln.cells.sort((a, b) => a.x - b.x);
      // merge runs that belong to the same cell (small horizontal gap)
      const merged: Cell[] = [];
      for (const c of ln.cells) {
        const last = merged[merged.length - 1];
        if (last && c.x - last.x2 < Math.max(3, c.size * 0.9)) {
          last.text += (c.x - last.x2 > c.size * 0.15 ? ' ' : '') + c.text;
          last.x2 = c.x2;
          last.size = Math.max(last.size, c.size);
        } else merged.push({ ...c });
      }
      ln.cells = merged;
      ln.size = Math.max(...merged.map((c) => c.size));
    }
    pageLines.sort((a, b) => b.y - a.y);
    lines.push(...pageLines);
  }
  const text = lines.map((l) => l.cells.map((c) => c.text.trim()).join('  ')).join('\n');
  return { text, tables: pdfTables(lines), pages: doc.numPages };
}

/** Rebuild tables from positioned lines using header cells as column anchors. */
function pdfTables(lines: Line[]): Grid[] {
  const grids: Grid[] = [];
  let i = 0;
  while (i < lines.length) {
    const ln = lines[i];
    const hits = ln.cells.filter((c) => HEADER_WORDS.test(c.text) && c.text.length < 40).length;
    if (ln.cells.length < 2 || hits < 2) { i++; continue; }
    const anchors = ln.cells.map((c) => c.x);
    const textCol = widestTextColumn(ln.cells);
    const rows: string[][] = [ln.cells.map((c) => c.text.trim())];
    let maxSize = ln.size;
    let prev = ln;
    let j = i + 1;
    for (; j < lines.length; j++) {
      const cur = lines[j];
      if (cur.size > maxSize * 1.3 && cur.cells.length === 1) break;            // a heading
      if (cur.cells[0].x < anchors[0] - 8) break;                               // left of the table
      const samePage = cur.page === prev.page;
      const gap = samePage ? prev.y - cur.y : 0;
      if (samePage && gap > Math.max(30, maxSize * 3.2)) break;                 // big vertical gap
      if (!samePage && !cur.cells.every((c) => anchors.some((a) => Math.abs(a - c.x) < 8))) break;
      const nextHits = cur.cells.filter((c) => HEADER_WORDS.test(c.text) && c.text.length < 40).length;
      if (nextHits >= 2 && cur.cells.length >= 2 && cur.cells.every((c) => !/\d{3,}/.test(c.text))) break; // new table header
      const row: string[] = anchors.map(() => '');
      for (const c of cur.cells) {
        let k = 0;
        for (let a = 0; a < anchors.length; a++) if (anchors[a] <= c.x + 4) k = a;
        row[k] = row[k] ? row[k] + ' ' + c.text.trim() : c.text.trim();
      }
      const onlyText = row.every((v, k) => (k === textCol ? !!v : !v));
      const contGap = samePage && gap < maxSize * 1.7;
      if (onlyText && rows.length > 1 && contGap) {
        const last = rows[rows.length - 1];
        last[textCol] = (last[textCol] + ' ' + row[textCol]).trim();
      } else rows.push(row);
      maxSize = Math.max(maxSize, Math.min(cur.size, ln.size * 1.4));
      prev = cur;
    }
    if (rows.length > 1) grids.push({ name: `PDF table p${ln.page}`, rows });
    i = j;
  }
  return grids;
}

function widestTextColumn(header: Cell[]): number {
  const idx = header.findIndex((c) => /description|particulars|parameter/i.test(c.text));
  return idx >= 0 ? idx : Math.min(1, header.length - 1);
}

// ------------------------------------------------------------ XLSX / CSV

function parseSheet(data: ArrayBuffer, XLSX: any, ext: string): Omit<RawDoc, 'id' | 'fileName' | 'ext'> {
  const wb = ext === 'csv'
    ? XLSX.read(new TextDecoder().decode(data), { type: 'string', raw: true })
    : XLSX.read(new Uint8Array(data), { type: 'array', cellDates: false });
  const tables: Grid[] = [];
  const textParts: string[] = [];
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    const rows: string[][] = XLSX.utils
      .sheet_to_json(ws, { header: 1, raw: false, defval: '', blankrows: false })
      .map((r: any[]) => r.map((v) => String(v ?? '').replace(/\s+/g, ' ').trim()));
    tables.push({ name, rows });
    textParts.push(`# ${name}`);
    for (const r of rows) {
      const cells = r.filter(Boolean);
      if (cells.length) textParts.push(cells.join('  '));
    }
  }
  return { text: textParts.join('\n'), tables };
}

// ------------------------------------------------------------------ DOCX

async function parseDocx(data: ArrayBuffer, mammoth: any): Promise<Omit<RawDoc, 'id' | 'fileName' | 'ext'>> {
  const input = typeof Buffer !== 'undefined' && typeof window === 'undefined'
    ? { buffer: Buffer.from(data) }
    : { arrayBuffer: data };
  const { value: html } = await mammoth.convertToHtml(input);
  return htmlToDoc(html);
}

const decode = (s: string) =>
  s.replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ').trim();

export function htmlToDoc(html: string): { text: string; tables: Grid[] } {
  const tables: Grid[] = [];
  const text: string[] = [];
  const parts = html.split(/(<table[\s\S]*?<\/table>)/i);
  for (const part of parts) {
    if (/^<table/i.test(part)) {
      const rows: string[][] = [];
      for (const tr of part.match(/<tr[\s\S]*?<\/tr>/gi) || []) {
        const cells = (tr.match(/<t[dh][\s\S]*?<\/t[dh]>/gi) || []).map(decode);
        rows.push(cells);
        text.push(cells.filter(Boolean).join('  '));
      }
      tables.push({ name: `Table ${tables.length + 1}`, rows });
    } else {
      for (const block of part.match(/<(p|h\d|li)[^>]*>[\s\S]*?<\/\1>/gi) || []) {
        const t = decode(block);
        if (t) text.push(t);
      }
    }
  }
  return { text: text.join('\n'), tables };
}

// ------------------------------------------------------------------ TXT

export function parseText(src: string): { text: string; tables: Grid[] } {
  const lines = src.split(/\r?\n/);
  const rows = lines
    .map((l) => (l.includes('|') ? l.split('|') : l.includes('\t') ? l.split('\t') : l.split(/\s{2,}/)).map((c) => c.trim()))
    .filter((r) => r.filter(Boolean).length >= 2);
  return { text: lines.join('\n'), tables: rows.length ? [{ name: 'Text table', rows }] : [] };
}
