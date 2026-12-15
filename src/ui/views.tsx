import { useEffect, useMemo, useRef, useState } from 'react';
import type { AiNarrative, Analysis, DocKind, ExtractedDoc, Settings, VendorEval } from '../engine';
import { fmtMoney, fmtShort, keyFigures, methodNotes, savingsTotal, toHtml, toMarkdown } from '../engine';
import type { LLM } from '../ai/llm';
import { ask, type ChatTurn } from '../ai/tasks';
import type { AiConfig } from './runtime';
import type { Tab } from './App';

const money = (a: Analysis, n: number | null | undefined) => fmtMoney(n, a.settings.currency);
const short = (a: Analysis, n: number | null | undefined) => fmtShort(n, a.settings.currency);
const cls = (s: string) => s.replace(/\s+/g, '-');

// ================================================================ Overview

export function Overview({ a, go }: { a: Analysis; go: (t: Tab) => void }) {
  const k = keyFigures(a);
  const rec = k.rec;
  const max = Math.max(...a.vendors.map((v) => v.evaluatedCost), a.estimateTotal ?? 0) * 1.04;
  const high = a.discrepancies.filter((d) => d.severity === 'High');
  return (
    <section>
      <p className="kicker">{a.project.client ? `${a.project.client} · ` : ''}{a.documents.length} documents · {a.vendors.length} quotations · evaluated {a.settings.analysisDate}</p>
      <h1 className="headline">{rec ? `Award to ${rec.name}${a.recommendation.conditions.length ? `, with ${a.recommendation.conditions.length} condition${a.recommendation.conditions.length > 1 ? 's' : ''}` : ''}` : 'No bid is technically acceptable'}</h1>
      <p className="lede">{a.recommendation.reasons.slice(2).join(' ') || a.recommendation.reasons.join(' ')}</p>

      <div className="figs">
        <div className="fig"><span>Engineer's estimate</span><strong>{short(a, a.estimateTotal)}</strong><em className="muted">ex-GST</em></div>
        <div className="fig"><span>Lowest evaluated (L1)</span><strong>{short(a, k.l1?.evaluatedCost)}</strong><em className={k.l1?.techStatus === 'Not acceptable' ? 'bad' : 'muted'}>{k.l1?.name} · {k.l1?.techStatus}</em></div>
        <div className="fig"><span>Recommended</span><strong>{short(a, rec?.evaluatedCost)}</strong><em className="muted">{rec?.name} · score {rec?.combinedScore}</em></div>
        <div className="fig"><span>Target after negotiation</span><strong>{short(a, k.negotiated)}</strong><em className="ok">saves {short(a, k.save)}</em></div>
        <div className="fig"><span>Discrepancies found</span><strong>{a.discrepancies.length}</strong><em className="bad">{k.high} high severity</em></div>
      </div>

      <div className="two">
        <div>
          <h2 className="sec">Evaluated cost per bid, normalised to the BOQ</h2>
          <div className="bars">
            {a.vendors.map((v) => {
              const loads = v.loadingMissing + Math.max(0, v.loadingQty);
              const addon = v.pf + v.freight;
              return (
                <div className="bar-row" key={v.id}>
                  <div className="bar-name">{v.name}<small><span className={`pill ${cls(v.techStatus)}`}>{v.techStatus}</span> L{v.rank}</small></div>
                  <div className="track" role="img" aria-label={`${v.name}: ${money(a, v.evaluatedCost)}`}>
                    <div className="seg base" style={{ width: `${(v.correctedBasic / max) * 100}%` }} />
                    <div className="seg load" style={{ width: `${(loads / max) * 100}%` }} />
                    <div className="seg addon" style={{ width: `${(addon / max) * 100}%` }} />
                    {a.estimateTotal ? <div className="est" data-l={v === a.vendors[0] ? 'estimate' : ''} style={{ left: `${(a.estimateTotal / max) * 100}%` }} /> : null}
                  </div>
                  <div className="bar-val">{short(a, v.evaluatedCost)}</div>
                </div>
              );
            })}
          </div>
          <div className="legend">
            <span><i style={{ background: 'var(--slate)' }} />Corrected quoted value</span>
            <span><i style={{ background: 'var(--red)' }} />Loading for missing scope</span>
            <span><i className="seg addon" />P&amp;F and freight</span>
            <span><i style={{ background: 'var(--ink)', width: 2 }} />Estimate</span>
          </div>

          <h2 className="sec">Techno-commercial score</h2>
          <p className="small muted">Weights {a.settings.weights.commercial}% commercial, {a.settings.weights.technical}% technical, {a.settings.weights.terms}% commercial terms. Change them in Settings.</p>
          <div className="grid-settings">
            {a.vendors.map((v) => (
              <div key={v.id}>
                <h3 style={{ fontFamily: 'var(--sans)', fontSize: 15 }}>{v.name} <span className="muted">· {v.combinedScore}</span></h3>
                {([['Commercial', v.commercialScore], ['Technical', v.techScore], ['Terms', v.termsScore]] as [string, number][]).map(([l, s]) => (
                  <div className="score" key={l}><span>{l}</span><div className="track"><div className="seg" style={{ width: `${s}%` }} /></div><span className="n">{s}</span></div>
                ))}
              </div>
            ))}
          </div>
        </div>

        <div>
          <h2 className="sec">Before award</h2>
          <div className="panel">
            <strong>{a.recommendation.headline}</strong>
            {a.recommendation.conditions.length ? <ul>{a.recommendation.conditions.map((c) => <li key={c}>{c}</li>)}</ul> : <p>No open conditions.</p>}
          </div>
          <h2 className="sec">High-severity findings</h2>
          <ul style={{ paddingLeft: 18, margin: 0 }}>
            {high.slice(0, 7).map((d) => <li key={d.id} style={{ margin: '6px 0' }}><b>{d.vendor}</b> · {d.category}: {d.finding}</li>)}
          </ul>
          {high.length > 7 && <p className="small muted">+{high.length - 7} more</p>}
          <button className="btn small" onClick={() => go('discrepancies')}>All {a.discrepancies.length} discrepancies</button>
          <h2 className="sec">Savings</h2>
          <ul style={{ paddingLeft: 18, margin: 0 }}>
            {a.opportunities.filter((o) => o.saving > 0).slice(0, 5).map((o) => <li key={o.id} style={{ margin: '6px 0' }}>{o.title}: <b>{short(a, o.saving)}</b> <span className="muted small">({o.confidence})</span></li>)}
          </ul>
          <button className="btn small" onClick={() => go('savings')}>Savings plan</button>
        </div>
      </div>
    </section>
  );
}

// ================================================================ Documents

const KINDS: DocKind[] = ['quotation', 'boq', 'specification', 'other'];

export function Documents({ docs, onPick, update, remove, aiExtract, hasAi }: {
  docs: ExtractedDoc[]; progress: unknown; onPick: () => void; update: (id: string, p: Partial<ExtractedDoc>) => void;
  remove: (id: string) => void; aiExtract: (id: string) => Promise<void>; hasAi: boolean;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  return (
    <section>
      <p className="kicker">Ingestion and extraction</p>
      <h1 className="headline">{docs.length ? `${docs.length} documents read` : 'Add project documents'}</h1>
      <p className="lede">Each file is parsed in the browser and classified as a quotation, BOQ or specification. Correct the type or vendor name if needed; the evaluation updates at once. Use AI extraction for scans of tables or unusual layouts.</p>
      <div className="drop" style={{ margin: '14px 0' }}>
        <button className="btn primary" onClick={onPick}>Choose files</button> <span>or drag them here · PDF, XLSX, XLS, CSV, DOCX, TXT</span>
      </div>
      {docs.map((d) => (
        <article className="doc" key={d.id}>
          <div className="doc-head">
            <h3>{d.fileName}</h3>
            <label className="f">Type
              <select value={d.kind} onChange={(e) => update(d.id, { kind: e.target.value as DocKind })}>
                {KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
            </label>
            <label className="f">Party
              <input type="text" value={d.party} onChange={(e) => update(d.id, { party: e.target.value })} />
            </label>
            <button className="btn small" disabled={busy === d.id} onClick={async () => { setBusy(d.id); await aiExtract(d.id); setBusy(null); }}>
              {busy === d.id ? 'Extracting…' : hasAi ? 'Re-extract with AI' : 'Set up AI'}
            </button>
            <button className="btn small" onClick={() => remove(d.id)} aria-label={`Remove ${d.fileName}`}>Remove</button>
          </div>
          <p className="conf">
            {d.items.length} line items · {d.techParams.length} technical parameters · ref {d.ref ?? '—'} · dated {d.date ?? '—'} · method {d.method} · confidence {Math.round(d.confidence * 100)}%
          </p>
          {d.warnings.map((w) => <p className="warn small" key={w}>{w}</p>)}
          <details>
            <summary>Extracted data</summary>
            {d.items.length > 0 && (
              <div className="scroll"><table>
                <thead><tr><th>#</th><th>Description</th><th className="n">Qty</th><th>Unit</th><th className="n">Rate</th><th className="n">Amount</th></tr></thead>
                <tbody>{d.items.map((i, n) => (
                  <tr key={n}><td>{i.ref}</td><td>{i.description}{i.optional ? <span className="sub">optional</span> : null}</td><td className="n">{i.qty ?? '—'}</td><td>{i.unit}</td><td className="n">{fmtMoney(i.rate)}</td><td className="n">{fmtMoney(i.amount)}</td></tr>
                ))}</tbody>
              </table></div>
            )}
            <dl className="kv" style={{ marginTop: 12 }}>
              {termRows(d).map(([k, v]) => <FragmentKV key={k} k={k} v={v} />)}
            </dl>
            {d.techParams.length > 0 && (
              <table style={{ marginTop: 12 }}><thead><tr><th>Parameter</th><th>{d.kind === 'specification' ? 'Requirement' : 'Offered'}</th></tr></thead>
                <tbody>{d.techParams.map((p) => <tr key={p.name}><td>{p.name}</td><td>{p.value}</td></tr>)}</tbody></table>
            )}
            {d.notes.length > 0 && <><p><b>Notes and exclusions</b></p><ul>{d.notes.map((n) => <li key={n}>{n}</li>)}</ul></>}
          </details>
          <details><summary>Source text</summary><div className="rawtext">{d.text}</div></details>
        </article>
      ))}
    </section>
  );
}

function FragmentKV({ k, v }: { k: string; v: string }) {
  return <><dt>{k}</dt><dd>{v}</dd></>;
}

function termRows(d: ExtractedDoc): [string, string][] {
  const t = d.terms;
  const s = d.summary;
  const rows: [string, string | undefined][] = [
    ['Sub-total', s.subtotal !== undefined ? fmtMoney(s.subtotal) : undefined],
    ['GST', t.gstPct !== undefined ? `${t.gstPct}%` : undefined],
    ['Payment', t.paymentText],
    ['Advance', t.advancePct !== undefined ? `${t.advancePct}%` : undefined],
    ['Delivery', t.deliveryText ?? (t.deliveryWeeks ? `${t.deliveryWeeks} weeks` : undefined)],
    ['Warranty', t.warrantyText],
    ['Validity', t.validityText],
    ['Freight', t.freightIncluded === undefined ? t.freightText : t.freightIncluded ? 'Included' : `Extra${t.freightAmount ? ' ' + fmtMoney(t.freightAmount) : ''}`],
    ['Packing & forwarding', t.pfIncluded === undefined ? t.pfText : t.pfIncluded ? 'Included' : `Extra${t.pfPct !== undefined ? ' ' + t.pfPct + '%' : ''}`],
    ['LD', t.ldText],
  ];
  return rows.filter((r): r is [string, string] => !!r[1]);
}

// ================================================================ Commercial

function commercialRows(a: Analysis): [string, (v: VendorEval) => string, boolean?][] {
  return [
    ['Quoted sub-total', (v) => money(a, v.quotedSubtotal)],
    ['Arithmetic correction', (v) => (v.arithmeticDelta ? money(a, -v.arithmeticDelta) : '0')],
    ['Corrected basic value', (v) => money(a, v.correctedBasic)],
    ['Loading: quantity difference', (v) => money(a, v.loadingQty)],
    ['Loading: items not quoted', (v) => money(a, v.loadingMissing)],
    ['Packing & forwarding', (v) => money(a, v.pf)],
    ['Freight', (v) => money(a, v.freight)],
    ['Less: discount offered', (v) => (v.discount ? money(a, -v.discount) : '0')],
    ['Evaluated cost, ex-GST', (v) => money(a, v.evaluatedCost), true],
    ['Rank', (v) => `L${v.rank}`],
    ['GST quoted', (v) => `${v.gstPct}% · ${money(a, v.gstAmount)}`],
    ['Total with GST, as quoted', (v) => money(a, v.totalWithGst)],
    ['Financing cost of advance', (v) => money(a, v.advanceCost)],
  ];
}

export function Commercial({ a }: { a: Analysis }) {
  const V = a.vendors;
  const recId = a.recommendation.vendorId;
  const termLabels = [...new Set(V.flatMap((v) => v.termsChecks.map((t) => t.label)))];
  const l1 = V.find((v) => v.id === a.recommendation.lowestEvaluatedId);
  return (
    <section>
      <p className="kicker">Comparative statement</p>
      <h1 className="headline">{l1 ? `${l1.name} is L1 at ${short(a, l1.evaluatedCost)} after corrections and loading` : 'Commercial comparison'}</h1>
      <p className="lede">All bids are brought to the same scope: arithmetic corrected, rates converted to BOQ units, missing items loaded at the highest other bid, shortfalls loaded at the vendor's own rate, P&amp;F and freight added. GST is shown separately.</p>

      <h2 className="sec">Bid comparison</h2>
      <div className="scroll"><table>
        <thead><tr><th></th>{V.map((v) => <th key={v.id} className={`n ${v.id === recId ? 'rec' : ''}`}>{v.name}{v.id === recId ? <span className="sub">recommended</span> : null}</th>)}</tr></thead>
        <tbody>{commercialRows(a).map(([l, f, tot]) => (
          <tr key={l} className={tot ? 'total' : ''}><td>{l}</td>{V.map((v) => <td key={v.id} className={`n ${v.id === recId ? 'rec' : ''}`}>{f(v)}</td>)}</tr>
        ))}</tbody>
      </table></div>

      <h2 className="sec">Line-item rates per BOQ unit</h2>
      <p className="small muted">Green: lowest rate. Red: more than {a.settings.outlierPct}% above the median of the other bids. Amounts are BOQ quantity × normalised rate.</p>
      <div className="scroll"><table>
        <thead><tr><th>#</th><th>Item</th><th className="n">BOQ qty</th><th className="n">Estimate</th>{V.map((v) => <th key={v.id} className="n">{v.name}</th>)}</tr></thead>
        <tbody>
          {a.matrix.map((r) => (
            <tr key={r.ref}>
              <td>{r.ref}</td>
              <td>{r.description}{r.specQty != null && r.specQty !== r.qty ? <span className="sub bad">Spec says {r.specQty} {r.unit}</span> : null}</td>
              <td className="n">{r.qty} {r.unit}</td>
              <td className="n">{money(a, r.estimateRate)}</td>
              {V.map((v) => {
                const c = r.cells[v.id];
                if (c.rate === null) return <td key={v.id} className="n miss">not quoted</td>;
                return (
                  <td key={v.id} className={`n ${c.isL1 ? 'l1' : ''} ${c.outlier ? 'outl' : ''}`}>
                    {money(a, c.rate)}
                    {c.status === 'qty' && <span className="sub warn">quoted qty {c.qty}</span>}
                    {c.status === 'arith' && <span className="sub bad">amount mis-totalled</span>}
                  </td>
                );
              })}
            </tr>
          ))}
          <tr className="total"><td></td><td>Total at BOQ quantities</td><td></td><td className="n">{money(a, a.estimateTotal)}</td>
            {V.map((v) => <td key={v.id} className="n">{money(a, a.matrix.reduce((s, r) => s + (r.cells[v.id].amount ?? 0), 0))}</td>)}</tr>
        </tbody>
      </table></div>

      <h2 className="sec">Commercial terms against the specification</h2>
      <div className="scroll"><table>
        <thead><tr><th>Term</th>{V.map((v) => <th key={v.id}>{v.name}</th>)}</tr></thead>
        <tbody>{termLabels.map((l) => (
          <tr key={l}><td>{l}</td>{V.map((v) => { const t = v.termsChecks.find((x) => x.label === l); return <td key={v.id} className={t?.ok ? 'ok' : 'bad'}>{t ? `${t.ok ? '✓' : '✗'} ${t.detail}` : '—'}</td>; })}</tr>
        ))}
          <tr><td>Payment terms</td>{V.map((v) => <td key={v.id} className="small">{v.terms.paymentText ?? '—'}</td>)}</tr>
          <tr><td>Optional / extra items</td>{V.map((v) => <td key={v.id} className="small">{v.extras.length ? v.extras.map((x) => `${x.description} (${money(a, x.amount)})`).join('; ') : '—'}</td>)}</tr>
        </tbody>
      </table></div>
    </section>
  );
}

// ================================================================ Technical

export function Technical({ a }: { a: Analysis }) {
  const V = a.vendors;
  return (
    <section>
      <p className="kicker">Technical compliance</p>
      <h1 className="headline">{V.filter((v) => v.techStatus === 'Acceptable').map((v) => v.name).join(' and ') || 'No bid'} {V.filter((v) => v.techStatus === 'Acceptable').length === 1 ? 'meets' : 'meet'} every specified parameter</h1>
      <p className="lede">{a.tech.length} parameters from the technical data sheet, checked against each vendor's offered values. Numeric limits, IE and IP ratings, insulation classes and material grades are compared by rule; anything ambiguous is marked for engineering review.</p>
      <div className="figs">
        {V.map((v) => (
          <div className="fig" key={v.id}><span>{v.name}</span><strong>{v.techScore}</strong>
            <em><span className={`pill ${cls(v.techStatus)}`}>{v.techStatus}</span> {v.deviations} deviation{v.deviations === 1 ? '' : 's'}</em></div>
        ))}
      </div>
      <div className="scroll"><table>
        <thead><tr><th>Parameter</th><th>Requirement</th>{V.map((v) => <th key={v.id}>{v.name}</th>)}</tr></thead>
        <tbody>{a.tech.map((t) => (
          <tr key={t.parameter}>
            <td>{t.parameter}</td><td>{t.requirement || '—'}</td>
            {V.map((v) => {
              const c = t.cells[v.id];
              return <td key={v.id} className={`st-${cls(c.status)}`}>{c.offered} <span className={`pill ${cls(c.status)}`}>{c.status}</span>{c.note && c.status !== 'Compliant' ? <span className="sub">{c.note}</span> : null}</td>;
            })}
          </tr>
        ))}</tbody>
      </table></div>
    </section>
  );
}

// ================================================================ Discrepancies

export function Discrepancies({ a }: { a: Analysis }) {
  const [sev, setSev] = useState('All');
  const [cat, setCat] = useState('All');
  const [ven, setVen] = useState('All');
  const [q, setQ] = useState('');
  const cats = [...new Set(a.discrepancies.map((d) => d.category))];
  const vens = [...new Set(a.discrepancies.map((d) => d.vendor))];
  const rows = a.discrepancies.filter((d) =>
    (sev === 'All' || d.severity === sev) && (cat === 'All' || d.category === cat) && (ven === 'All' || d.vendor === ven) &&
    (!q || `${d.finding} ${d.item} ${d.action}`.toLowerCase().includes(q.toLowerCase())));
  const byCat = cats.map((c) => [c, a.discrepancies.filter((d) => d.category === c).length] as const).sort((x, y) => y[1] - x[1]);
  const maxC = Math.max(...byCat.map((x) => x[1]));
  return (
    <section>
      <p className="kicker">Discrepancy register</p>
      <h1 className="headline">{a.discrepancies.length} discrepancies, {a.discrepancies.filter((d) => d.severity === 'High').length} of them high severity</h1>
      <p className="lede">Arithmetic, quantity, unit, scope, rate, technical, commercial, tax and validity checks across every quotation, plus cross-checks between the specification and the BOQ.</p>
      <div className="bars" style={{ maxWidth: 620, margin: '16px 0', gap: 2 }}>
        {byCat.map(([c, n]) => (
          <div className="bar-row" key={c} style={{ gridTemplateColumns: 'minmax(0,130px) minmax(0,1fr) 30px' }}>
            <button className="btn small" style={{ border: 0, justifyContent: 'start', padding: 0 }} onClick={() => setCat(cat === c ? 'All' : c)}>{c}</button>
            <div className="track" style={{ height: 14 }}><div className="seg base" style={{ width: `${(n / maxC) * 100}%`, background: cat === c ? 'var(--red)' : undefined }} /></div>
            <span className="bar-val">{n}</span>
          </div>
        ))}
      </div>
      <div className="filters">
        <label className="f">Severity<select value={sev} onChange={(e) => setSev(e.target.value)}>{['All', 'High', 'Medium', 'Low'].map((x) => <option key={x}>{x}</option>)}</select></label>
        <label className="f">Category<select value={cat} onChange={(e) => setCat(e.target.value)}>{['All', ...cats].map((x) => <option key={x}>{x}</option>)}</select></label>
        <label className="f">Vendor<select value={ven} onChange={(e) => setVen(e.target.value)}>{['All', ...vens].map((x) => <option key={x}>{x}</option>)}</select></label>
        <label className="f" style={{ flex: '1 1 200px' }}>Search<input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. validity, pipe, GST" /></label>
      </div>
      <p className="small muted">{rows.length} shown</p>
      <table className="stack">
        <thead><tr><th>ID</th><th>Severity</th><th>Category</th><th>Vendor</th><th>Item</th><th>Finding</th><th className="n">Impact</th><th>Action</th></tr></thead>
        <tbody>{rows.map((d) => (
          <tr key={d.id}>
            <td style={{ whiteSpace: 'nowrap' }}>{d.id}</td><td><span className={`pill ${d.severity}`}>{d.severity}</span></td><td>{d.category}</td><td>{d.vendor}</td>
            <td>{d.item ?? ''}</td><td>{d.finding}</td><td className="n">{d.impact ? money(a, d.impact) : ''}</td><td className="small">{d.action}</td>
          </tr>
        ))}</tbody>
      </table>
    </section>
  );
}

// ================================================================ Optimisation

export function Optimisation({ a }: { a: Analysis }) {
  const k = keyFigures(a);
  const save = savingsTotal(a);
  const maxS = Math.max(...a.opportunities.map((o) => o.saving), 1);
  return (
    <section>
      <p className="kicker">Cost optimisation</p>
      <h1 className="headline">{save > 0 ? `${short(a, save)} can be negotiated off the recommended bid` : 'Savings plan'}</h1>
      <p className="lede">Savings are measured against {k.rec?.name ?? 'the recommended vendor'}'s evaluated cost. The headline adds only high and medium confidence items; the split-award option is an alternative and is not added.</p>
      <div className="target">
        <div><span>Recommended, evaluated</span><strong>{short(a, k.rec?.evaluatedCost)}</strong></div>
        <div><span>Addressable savings</span><strong className="ok">−{short(a, save)}</strong></div>
        <div><span>Negotiation target</span><strong>{short(a, k.negotiated)}</strong></div>
        <div><span>vs estimate</span><strong>{a.estimateTotal && k.negotiated ? `${(((k.negotiated - a.estimateTotal) / a.estimateTotal) * 100).toFixed(1)}%` : '—'}</strong></div>
      </div>
      {a.opportunities.map((o) => (
        <div className="opp" key={o.id}>
          <div>
            <div className="tags"><span className="pill Low">{o.type}</span><span className={`pill ${o.confidence === 'High' ? 'Compliant' : o.confidence === 'Medium' ? 'Review' : 'Low'}`}>{o.confidence} confidence</span></div>
            <h3 style={{ marginTop: 6 }}>{o.title}</h3>
          </div>
          <div className="amt">{o.saving > 0 ? short(a, o.saving) : '—'}</div>
          {o.saving > 0 && <div className="track" style={{ gridColumn: '1/-1', height: 8 }}><div className="seg" style={{ width: `${(o.saving / maxS) * 100}%`, background: o.type === 'Award strategy' ? 'var(--line)' : 'var(--slate)' }} /></div>}
          <p>{o.detail}</p>
        </div>
      ))}
    </section>
  );
}

// ================================================================ Report

export function ReportView({ a, exportAs, flash }: { a: Analysis; exportAs: (k: 'xlsx' | 'html' | 'md' | 'json') => void; flash: (m: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!host.current) return;
    const root = host.current.shadowRoot ?? host.current.attachShadow({ mode: 'open' });
    const html = toHtml(a);
    const style = (html.match(/<style>([\s\S]*?)<\/style>/) || [])[1] ?? '';
    const body = (html.match(/<body>([\s\S]*?)<\/body>/) || [])[1] ?? '';
    root.innerHTML = `<style>:host{display:block;background:#fff;color:#121212;color-scheme:light}${style.replace(/\bbody\b/g, ':host')}</style>${body}`;
  }, [a]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(toMarkdown(a)); flash('Markdown copied'); } catch { flash('Copy was blocked by the browser'); }
  };
  return (
    <section>
      <p className="kicker">Structured report</p>
      <h1 className="headline">Evaluation report</h1>
      <p className="lede">The same report in four formats: Excel workbook (seven sheets), printable HTML, Markdown and JSON for other systems.</p>
      <div className="actions" style={{ margin: '12px 0' }}>
        <button className="btn primary" onClick={() => exportAs('xlsx')}>Excel workbook</button>
        <button className="btn" onClick={() => exportAs('html')}>HTML report</button>
        <button className="btn" onClick={() => exportAs('md')}>Markdown</button>
        <button className="btn" onClick={() => exportAs('json')}>JSON</button>
        <button className="btn" onClick={copy}>Copy Markdown</button>
      </div>
      <div className="report-host" ref={host} />
    </section>
  );
}

// ================================================================ Assistant

const SUGGESTIONS = [
  'Why is the cheapest bid not recommended?',
  'Draft a negotiation email to the recommended vendor.',
  'Which deviations need engineering sign-off?',
  'What is our exposure if the spec quantity for level transmitters is correct?',
  'Summarise each vendor in two lines for the purchase committee.',
];

export function Assistant({ a, llm, checked, narrative, narrBusy, runNarrative, goSettings }: {
  a: Analysis; llm: LLM | null; checked: boolean; narrative: AiNarrative | null; narrBusy: boolean; runNarrative: () => void; goSettings: () => void;
}) {
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [q, setQ] = useState('');
  const [pending, setPending] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const send = async (question: string) => {
    if (!llm || !question.trim() || busy) return;
    setBusy(true); setErr(''); setQ('');
    const hist = [...turns, { role: 'user' as const, content: question }];
    setTurns(hist);
    try {
      const ans = await ask(a, turns, question, llm, (t) => setPending(t));
      setTurns([...hist, { role: 'assistant', content: ans }]);
    } catch (e) {
      setErr((e as Error).message);
    } finally { setPending(''); setBusy(false); }
  };
  if (!checked) return <p className="muted">Checking for an AI model…</p>;
  if (!llm) {
    return (
      <section>
        <p className="kicker">AI analyst</p>
        <h1 className="headline">Connect a model to ask questions</h1>
        <p className="lede">The evaluation above runs without AI. To get an analyst summary and Q&amp;A, open this app on claude.ai, run it with the server proxy, or add an Anthropic key or an OpenAI-compatible endpoint (such as a local Ollama) in Settings.</p>
        <button className="btn primary" onClick={goSettings}>Open settings</button>
      </section>
    );
  }
  return (
    <section>
      <p className="kicker">AI analyst · {llm.label}</p>
      <h1 className="headline">Ask about this evaluation</h1>
      <p className="lede">Answers are grounded in the computed evaluation and the source text. Check figures against the tables before you rely on them.</p>
      <h2 className="sec">Analyst summary</h2>
      {narrative ? (
        <div className="aiout">
          <p>{narrative.executiveSummary}</p>
          <div className="two">
            <div><h3>Negotiation points</h3><ul>{narrative.negotiationPoints.map((x) => <li key={x}>{x}</li>)}</ul></div>
            <div><h3>Risks</h3><ul>{narrative.risks.map((x) => <li key={x}>{x}</li>)}</ul></div>
          </div>
          {narrative.valueEngineering.length > 0 && <><h3>Value engineering ideas</h3><ul>{narrative.valueEngineering.map((x) => <li key={x}>{x}</li>)}</ul></>}
          <p className="small muted">Included in exported reports. <button className="btn small" onClick={runNarrative} disabled={narrBusy}>Regenerate</button></p>
        </div>
      ) : (
        <button className="btn red" onClick={runNarrative} disabled={narrBusy}>{narrBusy ? 'Writing summary…' : 'Generate analyst summary'}</button>
      )}
      <h2 className="sec">Questions</h2>
      <div className="suggest">{SUGGESTIONS.map((s) => <button key={s} className="btn small" onClick={() => send(s)} disabled={busy}>{s}</button>)}</div>
      <div className="chat" aria-live="polite">
        {turns.map((t, i) => <div key={i} className={`msg ${t.role}`}>{t.content}</div>)}
        {busy && <div className="msg assistant">{pending || 'Thinking…'}</div>}
      </div>
      {err && <div className="err">{err}</div>}
      <form className="ask" onSubmit={(e) => { e.preventDefault(); send(q); }}>
        <input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask about prices, deviations, terms or documents" aria-label="Question" />
        <button className="btn primary" disabled={busy || !q.trim()}>Ask</button>
      </form>
    </section>
  );
}

// ================================================================ Settings

export function SettingsView({ settings, setSettings, aiCfg, setAiCfg, llm, checked }: {
  settings: Settings; setSettings: (s: Settings) => void; aiCfg: AiConfig; setAiCfg: (c: AiConfig) => void; llm: LLM | null; checked: boolean;
}) {
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setSettings({ ...settings, [k]: v });
  const w = settings.weights;
  const [draft, setDraft] = useState<AiConfig>(aiCfg);
  const notes = useMemo(() => methodNotes({ settings, baselineSource: 'boq', matrix: [] } as unknown as Analysis), [settings]);
  return (
    <section>
      <p className="kicker">Settings</p>
      <h1 className="headline">Evaluation rules</h1>
      <p className="lede">Changes apply to the current evaluation immediately and are remembered in this browser.</p>
      <h2 className="sec">Scoring weights</h2>
      <div className="grid-settings">
        {(['commercial', 'technical', 'terms'] as const).map((k) => (
          <label className="f" key={k}>{k[0].toUpperCase() + k.slice(1)}: {w[k]}
            <input type="range" min={0} max={100} step={5} value={w[k]} onChange={(e) => set('weights', { ...w, [k]: +e.target.value })} />
          </label>
        ))}
      </div>
      <h2 className="sec">Thresholds</h2>
      <div className="grid-settings">
        <label className="f">Analysis date (validity checks)<input type="date" value={settings.analysisDate} onChange={(e) => set('analysisDate', e.target.value)} /></label>
        <label className="f">Rate outlier, % above median<input type="number" min={1} max={100} value={settings.outlierPct} onChange={(e) => set('outlierPct', +e.target.value)} /></label>
        <label className="f">Flag lines above estimate by, %<input type="number" min={1} max={100} value={settings.estimateVariancePct} onChange={(e) => set('estimateVariancePct', +e.target.value)} /></label>
        <label className="f">Cost of capital, % p.a.<input type="number" min={0} max={40} value={settings.costOfCapitalPct} onChange={(e) => set('costOfCapitalPct', +e.target.value)} /></label>
        <label className="f">Max deviations for "Conditional"<input type="number" min={0} max={10} value={settings.maxDeviationsForConditional} onChange={(e) => set('maxDeviationsForConditional', +e.target.value)} /></label>
        <label className="f">Freight load when "extra" with no amount, %<input type="number" min={0} max={10} step={0.5} value={settings.unstatedFreightPct} onChange={(e) => set('unstatedFreightPct', +e.target.value)} /></label>
        <label className="f">Load items not quoted at
          <select value={settings.missingItemLoading} onChange={(e) => set('missingItemLoading', e.target.value as Settings['missingItemLoading'])}>
            <option value="max">Highest other bid</option><option value="estimate">Engineer's estimate</option>
          </select></label>
      </div>
      <details><summary>How the evaluation works</summary><ul>{notes.map((n) => <li key={n}>{n}</li>)}</ul></details>

      <h2 className="sec">AI model</h2>
      <p>{!checked ? 'Checking…' : llm ? <>Using <b>{llm.label}</b>{llm.model ? ` · ${llm.model}` : ''}.</> : 'No model connected. The rule engine still runs everything except AI extraction, summary and Q&A.'}</p>
      <div className="grid-settings">
        <label className="f">Provider
          <select value={draft.mode} onChange={(e) => setDraft({ ...draft, mode: e.target.value as AiConfig['mode'] })}>
            <option value="auto">Automatic (claude.ai or server proxy)</option>
            <option value="anthropic">Anthropic API key</option>
            <option value="openai">OpenAI-compatible endpoint (OpenAI, Azure, Ollama)</option>
            <option value="off">Off</option>
          </select></label>
        {draft.mode === 'anthropic' && <>
          <label className="f">API key<input type="password" value={draft.anthropicKey ?? ''} onChange={(e) => setDraft({ ...draft, anthropicKey: e.target.value })} autoComplete="off" /></label>
          <label className="f">Model<input type="text" value={draft.anthropicModel ?? 'claude-sonnet-5-5'} onChange={(e) => setDraft({ ...draft, anthropicModel: e.target.value })} /></label>
        </>}
        {draft.mode === 'openai' && <>
          <label className="f">Base URL<input type="url" value={draft.baseUrl ?? ''} placeholder="http://localhost:11434/v1" onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })} /></label>
          <label className="f">API key (if needed)<input type="password" value={draft.apiKey ?? ''} onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })} autoComplete="off" /></label>
          <label className="f">Model<input type="text" value={draft.model ?? ''} placeholder="llama3.1" onChange={(e) => setDraft({ ...draft, model: e.target.value })} /></label>
        </>}
      </div>
      <p className="small muted">Keys stay in this browser tab's session storage and go only to the provider you choose. For shared deployments, use the server proxy so keys never reach the browser.</p>
      <button className="btn primary" onClick={() => setAiCfg(draft)}>Apply AI settings</button>
    </section>
  );
}
