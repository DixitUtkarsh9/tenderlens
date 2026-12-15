import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { analyze, DEFAULT_SETTINGS, localToday, extractDoc, parseFile, SUPPORTED, toHtml, toJson, toMarkdown, toWorkbook } from '../engine';
import type { AiNarrative, ExtractedDoc, Settings } from '../engine';
import type { LLM } from '../ai/llm';
import { extractWithAI, narrate } from '../ai/tasks';
import { fetchSample, loadAiConfig, loadParsers, loadXlsx, resolveLLM, SAMPLE_FILES, saveFile, storeAiConfig, type AiConfig } from './runtime';
import { Assistant, Commercial, Discrepancies, Documents, Optimisation, Overview, ReportView, SettingsView, Technical } from './views';

export type Tab = 'overview' | 'documents' | 'commercial' | 'technical' | 'discrepancies' | 'savings' | 'report' | 'ask' | 'settings';
const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'documents', label: 'Documents' },
  { id: 'commercial', label: 'Commercial' },
  { id: 'technical', label: 'Technical' },
  { id: 'discrepancies', label: 'Discrepancies' },
  { id: 'savings', label: 'Savings' },
  { id: 'report', label: 'Report' },
  { id: 'ask', label: 'Ask AI' },
  { id: 'settings', label: 'Settings' },
];

interface Progress { name: string; state: 'reading' | 'done' | 'error'; msg?: string }

function loadSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem('tl.settings') || 'null');
    if (s) return { ...DEFAULT_SETTINGS, ...s, analysisDate: localToday() };
  } catch { /* storage unavailable */ }
  return { ...DEFAULT_SETTINGS };
}

export default function App() {
  const [docs, setDocs] = useState<ExtractedDoc[]>([]);
  const [isSample, setIsSample] = useState(false);
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [tab, setTab] = useState<Tab>(() => (TABS.some((t) => '#' + t.id === location.hash) ? (location.hash.slice(1) as Tab) : 'overview'));
  const [progress, setProgress] = useState<Progress[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [aiCfg, setAiCfg] = useState<AiConfig>(loadAiConfig);
  const [llm, setLlm] = useState<LLM | null>(null);
  const [llmChecked, setLlmChecked] = useState(false);
  const [narrative, setNarrative] = useState<AiNarrative | null>(null);
  const [narrBusy, setNarrBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const analysis = useMemo(() => {
    if (!docs.some((d) => d.kind === 'quotation' && d.items.length)) return null;
    const a = analyze(docs, settings);
    if (narrative) a.ai = narrative;
    return a;
  }, [docs, settings, narrative]);

  useEffect(() => { try { localStorage.setItem('tl.settings', JSON.stringify({ ...settings, analysisDate: undefined })); } catch { /* ignore */ } }, [settings]);
  useEffect(() => {
    const on = () => { const h = location.hash.slice(1) as Tab; if (TABS.some((t) => t.id === h)) setTab(h); };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  const go = (t: Tab) => { setTab(t); try { history.replaceState(null, '', '#' + t); } catch { location.hash = t; } window.scrollTo({ top: 0 }); };

  useEffect(() => {
    let live = true;
    setLlmChecked(false);
    resolveLLM(aiCfg).then((l) => { if (live) { setLlm(l); setLlmChecked(true); } });
    storeAiConfig(aiCfg);
    return () => { live = false; };
  }, [aiCfg]);

  const flash = (m: string) => { setToast(m); setTimeout(() => setToast(''), 2600); };

  const ingest = useCallback(async (files: { name: string; data: () => Promise<ArrayBuffer> }[], replace: boolean, sample = false) => {
    setBusy(true);
    setError('');
    setProgress(files.map((f) => ({ name: f.name, state: 'reading' })));
    try {
      const deps = await loadParsers();
      const out: ExtractedDoc[] = [];
      for (const [i, f] of files.entries()) {
        try {
          const ext = (f.name.split('.').pop() || '').toLowerCase();
          if (!SUPPORTED.includes(ext)) throw new Error(`.${ext} not supported`);
          const raw = await parseFile(f.name, await f.data(), deps);
          const d = extractDoc(raw);
          out.push(d);
          setProgress((p) => p.map((x, k) => (k === i ? { ...x, state: 'done', msg: `${d.kind}, ${d.items.length} lines` } : x)));
        } catch (e) {
          setProgress((p) => p.map((x, k) => (k === i ? { ...x, state: 'error', msg: (e as Error).message } : x)));
        }
      }
      setNarrative(null);
      setIsSample(sample);
      setDocs((prev) => (replace ? out : [...prev, ...out]));
      if (out.length) flash(`${out.length} document${out.length > 1 ? 's' : ''} analysed`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, []);

  const loadSample = useCallback(() => ingest(SAMPLE_FILES.map((n) => ({ name: n, data: () => fetchSample(n) })), true, true), [ingest]);
  useEffect(() => { loadSample(); }, [loadSample]);

  const onFiles = (list: FileList | null) => {
    if (!list?.length) return;
    const files = [...list].map((f) => ({ name: f.name, data: () => f.arrayBuffer() }));
    ingest(files, isSample);
  };

  const updateDoc = (id: string, patch: Partial<ExtractedDoc>) => {
    setNarrative(null);
    setDocs((ds) => ds.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  };
  const removeDoc = (id: string) => { setNarrative(null); setDocs((ds) => ds.filter((d) => d.id !== id)); };
  const aiExtract = async (id: string) => {
    if (!llm) return go('settings');
    const d = docs.find((x) => x.id === id);
    if (!d) return;
    try {
      const nd = await extractWithAI(d, llm);
      updateDoc(id, nd);
      flash('AI extraction merged');
    } catch (e) {
      setError(`AI extraction failed: ${(e as Error).message}`);
    }
  };
  const runNarrative = async () => {
    if (!analysis || !llm) return;
    setNarrBusy(true);
    setError('');
    try { setNarrative(await narrate({ ...analysis, ai: undefined }, llm)); }
    catch (e) { setError(`AI summary failed: ${(e as Error).message}`); }
    finally { setNarrBusy(false); }
  };

  const slug = (analysis?.project.name || 'evaluation').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);
  const exportAs = async (kind: 'xlsx' | 'html' | 'md' | 'json') => {
    if (!analysis) return;
    let blob: Blob;
    if (kind === 'xlsx') {
      const XLSX = await loadXlsx();
      const buf = XLSX.write(toWorkbook(analysis, XLSX), { type: 'array', bookType: 'xlsx' });
      blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    } else if (kind === 'html') blob = new Blob([toHtml(analysis)], { type: 'text/html' });
    else if (kind === 'md') blob = new Blob([toMarkdown(analysis)], { type: 'text/markdown' });
    else blob = new Blob([toJson(analysis)], { type: 'application/json' });
    const r = await saveFile(`${slug}-evaluation.${kind}`, blob);
    flash(r === 'saved' ? `Exported ${kind.toUpperCase()}` : 'Download cancelled');
  };

  const counts: Partial<Record<Tab, number>> = analysis ? {
    documents: docs.length,
    discrepancies: analysis.discrepancies.length,
    savings: analysis.opportunities.filter((o) => o.saving > 0).length,
  } : { documents: docs.length };

  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDrag(false); }}
      onDrop={(e) => { e.preventDefault(); setDrag(false); onFiles(e.dataTransfer.files); }}
    >
      <header className="top">
        <div className="wrap">
          <div className="topbar">
            <span className="brand">TenderLens</span>
            <div className="proj">
              {analysis ? <><b>{analysis.project.name}</b> · {analysis.project.ref ?? ''} · {analysis.vendors.length} bids</> : 'Manufacturing project intelligence'}
            </div>
            <div className="actions">
              <button className="btn primary" onClick={() => fileInput.current?.click()} disabled={busy}>Add documents</button>
              <button className="btn" onClick={loadSample} disabled={busy}>Load sample</button>
              <button className="btn" onClick={() => exportAs('xlsx')} disabled={!analysis}>Export Excel</button>
            </div>
            <input ref={fileInput} type="file" multiple hidden accept={SUPPORTED.map((s) => '.' + s).join(',')}
              onChange={(e) => { onFiles(e.target.files); e.target.value = ''; }} />
          </div>
          <nav className="tabs" role="tablist" aria-label="Sections">
            {TABS.map((t) => (
              <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => go(t.id)}>
                {t.label}{counts[t.id] ? <span className="count">{counts[t.id]}</span> : null}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main className="wrap">
        {isSample && (
          <div className="notice">
            <span><b>Sample project loaded.</b> Fictional pump-house package: one specification, one BOQ and three vendor quotations in PDF, Excel and Word.</span>
            <button className="btn small" onClick={() => { setDocs([]); setIsSample(false); setNarrative(null); go('documents'); }}>Start a new evaluation</button>
          </div>
        )}
        {error && <div className="err" role="alert">{error}</div>}
        {busy && (
          <div className="progress" aria-live="polite">
            {progress.map((p) => <div key={p.name}>{p.state === 'reading' ? '⏳' : p.state === 'done' ? '✓' : '✗'} {p.name} <span className="muted">{p.msg ?? 'reading…'}</span></div>)}
          </div>
        )}
        {drag && <div className="drop on">Drop quotations, BOQs or specifications to add them</div>}

        {!analysis && tab !== 'documents' && tab !== 'settings' && !busy ? (
          <Empty onPick={() => fileInput.current?.click()} onSample={loadSample} docs={docs} goDocs={() => go('documents')} />
        ) : null}

        {tab === 'overview' && analysis && <Overview a={analysis} go={go} />}
        {tab === 'documents' && (
          <Documents docs={docs} progress={progress} onPick={() => fileInput.current?.click()} update={updateDoc} remove={removeDoc}
            aiExtract={aiExtract} hasAi={!!llm} />
        )}
        {tab === 'commercial' && analysis && <Commercial a={analysis} />}
        {tab === 'technical' && analysis && <Technical a={analysis} />}
        {tab === 'discrepancies' && analysis && <Discrepancies a={analysis} />}
        {tab === 'savings' && analysis && <Optimisation a={analysis} />}
        {tab === 'report' && analysis && <ReportView a={analysis} exportAs={exportAs} flash={flash} />}
        {tab === 'ask' && analysis && (
          <Assistant a={analysis} llm={llm} checked={llmChecked} narrative={narrative} narrBusy={narrBusy} runNarrative={runNarrative} goSettings={() => go('settings')} />
        )}
        {tab === 'settings' && <SettingsView settings={settings} setSettings={setSettings} aiCfg={aiCfg} setAiCfg={setAiCfg} llm={llm} checked={llmChecked} />}
      </main>
      <footer className="wrap small muted" style={{ padding: '0 20px 28px' }}>TenderLens · build {import.meta.env.VITE_BUILD}</footer>
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

function Empty({ onPick, onSample, docs, goDocs }: { onPick: () => void; onSample: () => void; docs: ExtractedDoc[]; goDocs: () => void }) {
  return (
    <section>
      <p className="kicker">Techno-commercial evaluation</p>
      <h1 className="headline">Drop in the quotations. Get the comparative statement.</h1>
      <p className="lede">Add vendor quotations plus the BOQ and technical specification (PDF, Excel, Word, CSV or text). TenderLens extracts line items and terms, normalises units, loads missing scope, checks technical compliance and lists every discrepancy and saving.</p>
      {docs.length ? <p className="warn">{docs.length} document(s) loaded but no priced quotation yet. <button className="btn small" onClick={goDocs}>Review documents</button></p> : null}
      <div className="drop" style={{ marginTop: 18 }}>
        <p>Drag files anywhere on this page, or</p>
        <div className="actions" style={{ justifyContent: 'center' }}>
          <button className="btn primary" onClick={onPick}>Choose files</button>
          <button className="btn" onClick={onSample}>Load sample project</button>
        </div>
        <p className="small">Files are read in your browser. Text goes to an AI model only when you use an AI feature.</p>
      </div>
    </section>
  );
}
