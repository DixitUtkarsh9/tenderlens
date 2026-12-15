// Technical compliance: compares a vendor's offered value with the spec requirement.
// Understands numeric limits (>=, <=, min, max, "or better"), efficiency classes (IE1-IE5),
// ingress protection (IPxx), insulation classes, pressure ratings (PNxx) and a small
// material hierarchy (CI < SG iron < SS304 < SS316 < Duplex).

import type { TechCell, TechStatus } from './types';
import { parseNumber, similarity } from './util';

type Op = 'min' | 'max' | 'eq';

function opOf(req: string): Op {
  const s = req.toLowerCase();
  if (/(>=|≥|\bmin(imum)?\b|not less than|at least|or (better|higher|more|above)|and above|\+$)/.test(s)) return 'min';
  if (/(<=|≤|\bmax(imum)?\b|not more than|not exceeding|or (less|lower|below)|up to|within|\bbetter than\b)/.test(s)) return 'max';
  return 'eq';
}

const INSUL: Record<string, number> = { a: 105, e: 120, b: 130, f: 155, h: 180 };
const MATERIALS: [RegExp, number, string][] = [
  [/duplex/, 7, 'Duplex SS'],
  [/ss\s?316l/, 6.5, 'SS316L'],
  [/ss\s?316|aisi\s?316|cf8m/, 6, 'SS316'],
  [/ss\s?304|aisi\s?304|cf8\b/, 5, 'SS304'],
  [/sg iron|ductile iron|\bdi\b|sg\s?500/, 4, 'SG iron'],
  [/carbon steel|\bcs\b|wcb/, 4, 'Carbon steel'],
  [/fg\s?260|ci\s?fg\s?260/, 3, 'CI FG260'],
  [/fg\s?200|ci\s?fg\s?200/, 2, 'CI FG200'],
  [/cast iron|\bci\b/, 2, 'Cast iron'],
];

function material(s: string): number | null {
  const l = s.toLowerCase();
  for (const [re, rank] of MATERIALS) if (re.test(l)) return rank;
  return null;
}

/** Pulls a comparable value out of a string using the scale that fits. */
function scaled(s: string): { scale: string; v: number | number[] } | null {
  const l = s.toLowerCase();
  let m = l.match(/\bie\s?([1-5])\b/);
  if (m) return { scale: 'ie', v: +m[1] };
  m = l.match(/\bip\s?(\d)(\d)\b/);
  if (m) return { scale: 'ip', v: [+m[1], +m[2]] };
  m = l.match(/\bclass\s*[-:]?\s*([abefh])\b/);
  if (m && /insul|class/.test(l)) return { scale: 'insul', v: INSUL[m[1]] };
  m = l.match(/\bpn\s?(\d+)/);
  if (m) return { scale: 'pn', v: +m[1] };
  const mat = material(l);
  if (mat !== null) return { scale: 'mat', v: mat };
  return null;
}

function unitOf(s: string): string {
  const m = s.toLowerCase().replace(/m³/g, 'm3').match(/-?\d[\d,.]*\s*([a-z%/³0-9]+(?:\/[a-z]+)?)/);
  return m ? m[1].replace(/hr$/, 'h') : '';
}

const YES = /^(yes|complied|compliant|confirmed|as per (spec|specification|tender|rfq)|agreed|accepted|ok)\b/i;

export function compareParam(requirement: string, offered: string, name = ''): TechCell {
  const off = (offered || '').trim();
  const req = (requirement || '').trim();
  const cell = (status: TechStatus, note?: string): TechCell => ({ offered: off || '—', status, note });
  if (!off || /^(-|—|n\/?a|not offered|not quoted|nil)$/i.test(off)) return cell('Not stated', 'Value not given in the offer');
  if (!req) return cell('Review', 'No requirement in the specification');
  if (YES.test(off)) return cell('Compliant', 'Vendor confirmation only, no value given');

  let op = opOf(req);
  // for accuracy, tolerance, losses, noise and similar, "or better" means a smaller number
  if (op === 'min' && /\bor better\b/i.test(req) && /±|\+\/-|accura|toleran|error|deviation|loss|noise|consumption|specific power|dew point|vibration/i.test(req + ' ' + name)) op = 'max';
  const rs = scaled(req);
  const os = scaled(off);
  if (rs && os && rs.scale === os.scale) {
    let cmp: number;
    if (rs.scale === 'ip') {
      const [a1, b1] = rs.v as number[];
      const [a2, b2] = os.v as number[];
      cmp = a2 >= a1 && b2 >= b1 ? (a2 === a1 && b2 === b1 ? 0 : 1) : -1;
    } else cmp = Math.sign((os.v as number) - (rs.v as number));
    const better = op === 'min' || op === 'eq' ? cmp : -cmp; // ratings: higher is better
    if (better === 0) return cell('Compliant');
    if (better > 0) return cell('Exceeds', 'Better than specified');
    return cell('Deviation', `Lower grade than required (${req})`);
  }

  const rn = parseNumber(req.replace(/^[^\d-]*?(?=\d)/, ''));
  const on = parseNumber(off.replace(/^[^\d-]*?(?=\d)/, ''));
  if (rn !== null && on !== null) {
    const ru = unitOf(req);
    const ou = unitOf(off);
    if (ru && ou && ru !== ou && !(ru.startsWith(ou) || ou.startsWith(ru))) return cell('Review', `Units differ (${ru} vs ${ou})`);
    const tol = Math.abs(rn) * 0.01;
    if (op === 'min') {
      if (on + tol < rn) return cell('Deviation', `Below minimum ${rn}${ru ? ' ' + ru : ''}`);
      return on > rn + tol ? cell('Exceeds', 'Above the minimum') : cell('Compliant');
    }
    if (op === 'max') {
      if (on - tol > rn) return cell('Deviation', `Above maximum ${rn}${ru ? ' ' + ru : ''}`);
      return cell('Compliant');
    }
    if (Math.abs(on - rn) <= tol) return cell('Compliant');
    return cell('Review', 'Differs from the specified value; confirm acceptability');
  }

  const a = req.toLowerCase().replace(/\bor (better|equivalent|higher)\b/g, '').trim();
  const b = off.toLowerCase().trim();
  if (a && (b.includes(a) || a.includes(b))) return cell('Compliant');
  const sim = similarity(a, b);
  if (sim >= 0.5) return cell('Compliant', 'Wording differs slightly');
  if (/equivalent|equal|similar|or better/.test(b)) return cell('Review', 'Offered as equivalent; needs engineering review');
  if (sim < 0.2) return cell('Deviation', 'Different type from the one specified');
  return cell('Review', 'Partial match; needs engineering review');
}

export function techScore(cells: TechCell[]): number {
  if (!cells.length) return 0;
  const pts = cells.reduce((s, c) => s + (c.status === 'Compliant' || c.status === 'Exceeds' ? 1 : c.status === 'Review' ? 0.5 : 0), 0);
  return Math.round((pts / cells.length) * 1000) / 10;
}
