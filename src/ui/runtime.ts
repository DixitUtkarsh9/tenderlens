// Browser runtime: lazy-loads the heavy parsers, reads files, saves exports and picks an AI provider.

import type { ParserDeps } from '../engine';
import { anthropicLLM, claudeArtifactLLM, openAiCompatibleLLM, proxyLLM, type LLM } from '../ai/llm';

let deps: Promise<ParserDeps> | null = null;

// Pinned CDN builds used by the hosted (artifact) build; the normal build bundles them.
const CDN_LIBS = {
  pdfjs: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs',
  pdfWorker: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs',
  xlsx: 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js',
  mammoth: 'https://cdn.jsdelivr.net/npm/mammoth@1.13.0/mammoth.browser.min.js',
};

function loadScript(src: string, globalName: string): Promise<any> {
  const w = globalThis as any;
  if (w[globalName]) return Promise.resolve(w[globalName]);
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => resolve(w[globalName]);
    s.onerror = () => reject(new Error(`Could not load ${src}`));
    document.head.appendChild(s);
  });
}

export function loadParsers(): Promise<ParserDeps> {
  if (import.meta.env.VITE_CDN === '1') {
    deps ??= (async () => {
      const [pdfjs, XLSX, mammoth] = await Promise.all([
        import(/* @vite-ignore */ CDN_LIBS.pdfjs),
        loadScript(CDN_LIBS.xlsx, 'XLSX'),
        loadScript(CDN_LIBS.mammoth, 'mammoth'),
      ]);
      // cross-origin worker: pdf.js wraps it in a same-origin blob worker
      pdfjs.GlobalWorkerOptions.workerSrc = CDN_LIBS.pdfWorker;
      return { pdfjs, XLSX, mammoth };
    })();
    return deps;
  }
  deps ??= (async () => {
    const [pdfjs, XLSX, mammoth] = await Promise.all([
      import('pdfjs-dist'),
      import('xlsx'),
      import('mammoth/mammoth.browser.js' as any),
    ]);
    // copied from pdfjs-dist/build/pdf.worker.min.mjs by `npm run build` (served same-origin)
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.min.js', location.href).toString();
    return { pdfjs, XLSX, mammoth: (mammoth as any).default ?? mammoth };
  })();
  return deps;
}

export async function loadXlsx(): Promise<any> {
  return (await loadParsers()).XLSX;
}

export const SAMPLE_FILES = [
  '01_Technical_Specification.pdf',
  '02_BOQ.xlsx',
  '03_Quotation_Apex_Fluid.pdf',
  '04_Quotation_Bharat_Pumps.xlsx',
  '05_Quotation_Coastal_Eng.docx',
];

let bundled: Promise<Record<string, string>> | null = null;

export async function fetchSample(name: string): Promise<ArrayBuffer> {
  if (import.meta.env.VITE_CDN === '1') {
    // hosted build: sample files ship base64-encoded in one JSON file
    bundled ??= fetch('./samples.json').then((r) => { if (!r.ok) throw new Error('Could not load samples'); return r.json(); });
    const b64 = (await bundled)[name];
    if (!b64) throw new Error(`Sample ${name} missing`);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }
  const r = await fetch(`./samples/project-etp-pumphouse/${name}`);
  if (!r.ok) throw new Error(`Could not load sample ${name} (${r.status})`);
  return r.arrayBuffer();
}

/** Save a generated file: claude.ai downloads capability when hosted there, else a normal download. */
export async function saveFile(filename: string, data: Blob): Promise<'saved' | 'declined'> {
  const w = globalThis as any;
  if (w.claude?.use) {
    const dl = await Promise.race([w.claude.use('downloads'), new Promise((r) => setTimeout(() => r(null), 3000))]).catch(() => null);
    if (dl) {
      try {
        await (dl as any).save({ filename, data });
        return 'saved';
      } catch {
        return 'declined';
      }
    }
  }
  const url = URL.createObjectURL(data);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return 'saved';
}

export interface AiConfig {
  mode: 'auto' | 'anthropic' | 'openai' | 'off';
  anthropicKey?: string;
  anthropicModel?: string;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
}

export function loadAiConfig(): AiConfig {
  try { return JSON.parse(sessionStorage.getItem('tl.ai') || '') as AiConfig; } catch { return { mode: 'auto' }; }
}
export function storeAiConfig(c: AiConfig) {
  try { sessionStorage.setItem('tl.ai', JSON.stringify(c)); } catch { /* storage unavailable */ }
}

/** Order: explicit choice → Claude on claude.ai → server proxy → none. */
export async function resolveLLM(c: AiConfig): Promise<LLM | null> {
  if (c.mode === 'off') return null;
  if (c.mode === 'anthropic' && c.anthropicKey) return anthropicLLM(c.anthropicKey, c.anthropicModel || 'claude-sonnet-5-5');
  if (c.mode === 'openai' && c.baseUrl) return openAiCompatibleLLM(c.baseUrl, c.apiKey ?? '', c.model || 'gpt-4o-mini');
  return (await claudeArtifactLLM()) ?? (await proxyLLM()) ?? null;
}
