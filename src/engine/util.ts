// Small, dependency-free helpers used across the engine.

/** Parse money/quantity strings: "1,85,000", "Rs. 24,600", "₹ 3.5 lakh", "(1,200)", "12.5%". */
export function parseNumber(input: unknown): number | null {
  if (input === null || input === undefined) return null;
  if (typeof input === 'number') return Number.isFinite(input) ? input : null;
  let s = String(input).trim();
  if (!s) return null;
  const lower = s.toLowerCase();
  if (/^(incl|included|inclusive|nil|n\/a|na|-|—|extra|at actuals?)\.?$/.test(lower)) return null;
  let mult = 1;
  if (/\blakhs?\b|\blacs?\b/.test(lower)) mult = 1e5;
  else if (/\bcrores?\b|\bcr\b/.test(lower)) mult = 1e7;
  const neg = /^\(.*\)$/.test(s) || /^-/.test(s);
  s = s.replace(/(rs\.?|inr|₹|usd|\$|eur|€)/gi, '');
  const m = s.match(/-?\d[\d,]*(\.\d+)?/);
  if (!m) return null;
  const n = parseFloat(m[0].replace(/,/g, ''));
  if (!Number.isFinite(n)) return null;
  return (neg ? -Math.abs(n) : n) * mult;
}

/** True when the cell looks like a number and nothing much else. */
export function isNumericCell(s: string): boolean {
  const t = s.replace(/(rs\.?|inr|₹|\/-)/gi, '').trim();
  return /^\(?-?\d[\d,]*(\.\d+)?\)?$/.test(t);
}

const STOP = new Set([
  'the', 'and', 'with', 'for', 'of', 'to', 'in', 'a', 'an', 'type', 'complete', 'including', 'incl',
  'supply', 'providing', 'as', 'per', 'on', 'at', 'by', 'or', 'nos', 'no', 'set', 'lot', 'each',
]);

export function tokens(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/m³|m\^3/g, 'm3')
    .replace(/[^a-z0-9.%]+/g, ' ')
    .split(' ')
    .map((t) => t.replace(/^\.+|\.+$/g, ''))
    .filter((t) => t && !STOP.has(t));
}

function trigrams(s: string): Set<string> {
  const t = ' ' + s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
  const out = new Set<string>();
  for (let i = 0; i < t.length - 2; i++) out.add(t.slice(i, i + 3));
  return out;
}

/** Blend of token Dice and character-trigram Jaccard. 0..1 */
export function similarity(a: string, b: string): number {
  const ta = new Set(tokens(a));
  const tb = new Set(tokens(b));
  let inter = 0;
  ta.forEach((t) => tb.has(t) && inter++);
  const dice = ta.size + tb.size ? (2 * inter) / (ta.size + tb.size) : 0;
  const ga = trigrams(a);
  const gb = trigrams(b);
  let gi = 0;
  ga.forEach((g) => gb.has(g) && gi++);
  const jac = ga.size + gb.size - gi ? gi / (ga.size + gb.size - gi) : 0;
  return 0.6 * dice + 0.4 * jac;
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

/** Parse common Indian/ISO date formats to ISO yyyy-mm-dd. */
export function parseDate(s: string): string | undefined {
  if (!s) return undefined;
  let m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  for (const mm of s.matchAll(/(\d{1,2})[-\s./]([A-Za-z]{3,9})[-\s.,/]+(\d{2,4})/g)) {
    const mon = MONTHS[mm[2].slice(0, 3).toLowerCase()];
    if (mon && +mm[1] <= 31) return iso(year(+mm[3]), mon, +mm[1]);
  }
  m = s.match(/([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})/);
  if (m && MONTHS[m[1].slice(0, 3).toLowerCase()]) return iso(+m[3], MONTHS[m[1].slice(0, 3).toLowerCase()], +m[2]);
  m = s.match(/(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})/);
  if (m) return iso(year(+m[3]), +m[2], +m[1]); // dd/mm/yyyy (Indian convention)
  return undefined;
}
const year = (y: number) => (y < 100 ? 2000 + y : y);
function iso(y: number, mo: number, d: number): string | undefined {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return undefined;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(isoDate + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Indian digit grouping, e.g. 5516100 -> "55,16,100". */
export function fmtMoney(n: number | null | undefined, currency = 'INR'): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  const locale = currency === 'INR' ? 'en-IN' : 'en-US';
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(Math.round(n));
}

/** Short form for headlines: ₹55.16 L, ₹1.2 Cr. */
export function fmtShort(n: number | null | undefined, currency = 'INR'): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  if (currency !== 'INR') return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(n);
  const a = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (a >= 1e7) return `${sign}₹${(a / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `${sign}₹${(a / 1e5).toFixed(2)} L`;
  return `${sign}₹${fmtMoney(a)}`;
}

export function median(xs: number[]): number | null {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

export const round2 = (n: number) => Math.round(n * 100) / 100;

export function shortDesc(s: string, n = 48): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t;
}

let counter = 0;
export const uid = (p = 'id') => `${p}_${(++counter).toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

/** Canonical unit plus a factor to convert to a base unit: "Length (6 m)" -> {unit:'m', factor:6}. */
export function canonicalUnit(raw: string): { unit: string; factor: number } {
  const s = (raw || '').toLowerCase().trim().replace(/[.:]+$/, '');
  const len = s.match(/(\d+(?:\.\d+)?)\s*(m|mtr|metre|meter)s?\b/);
  if (len && /length|len|pipe|piece|pc/.test(s)) return { unit: 'm', factor: parseFloat(len[1]) };
  if (/^(no|nos|no\.|number|numbers|each|ea|pcs?|pieces?|units?)$/.test(s)) return { unit: 'nos', factor: 1 };
  if (/^(m|mtr|mtrs|rm|rmt|metre|metres|meter|meters|running metre|lm)$/.test(s)) return { unit: 'm', factor: 1 };
  if (/^(set|sets)$/.test(s)) return { unit: 'set', factor: 1 };
  if (/^(lot|lots|ls|l\.s\.|lump ?sum|job)$/.test(s)) return { unit: 'lot', factor: 1 };
  if (/^(kg|kgs)$/.test(s)) return { unit: 'kg', factor: 1 };
  if (/^(mt|tonne|tonnes|ton|tons)$/.test(s)) return { unit: 'kg', factor: 1000 };
  if (/^(sqm|sq\.?m|m2)$/.test(s)) return { unit: 'sqm', factor: 1 };
  return { unit: s, factor: 1 };
}
