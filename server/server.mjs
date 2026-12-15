// TenderLens server: serves the built web app and proxies LLM calls so API keys stay on
// the server. Document parsing and analysis run in the browser; only the text the user
// chooses to send to the AI passes through here.
//
//   ANTHROPIC_API_KEY=sk-ant-...  node server/server.mjs
//   LLM_BASE_URL=http://localhost:11434/v1 LLM_MODEL=llama3.1 node server/server.mjs   (Ollama / OpenAI-compatible)

import express from 'express';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, '..', 'dist');
const PORT = Number(process.env.PORT || 8080);

const provider = process.env.LLM_BASE_URL ? 'openai-compatible' : process.env.ANTHROPIC_API_KEY ? 'anthropic' : null;
const model = process.env.LLM_MODEL || process.env.ANTHROPIC_MODEL || (provider === 'anthropic' ? 'claude-sonnet-5-5' : 'gpt-4o-mini');

const app = express();
app.use(express.json({ limit: '4mb' }));

// naive in-memory rate limit: 30 LLM calls per IP per 10 minutes
const hits = new Map();
function limited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 600_000);
  list.push(now);
  hits.set(ip, list);
  return list.length > 30;
}

app.get('/api/health', (_req, res) => res.json({ ok: true, llm: !!provider, provider, model }));

app.post('/api/llm', async (req, res) => {
  if (!provider) return res.status(503).json({ error: 'No LLM configured on the server' });
  if (limited(req.ip)) return res.status(429).json({ error: 'Rate limit exceeded' });
  const { prompt, system, maxTokens = 4000 } = req.body || {};
  if (typeof prompt !== 'string' || !prompt) return res.status(400).json({ error: 'prompt required' });
  try {
    let text = '';
    if (provider === 'anthropic') {
      const r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model, max_tokens: Math.min(maxTokens, 8000), system, messages: [{ role: 'user', content: prompt }] }),
      });
      if (!r.ok) return res.status(502).json({ error: `Upstream ${r.status}`, detail: await r.text() });
      const j = await r.json();
      text = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
    } else {
      const r = await fetch(`${process.env.LLM_BASE_URL.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(process.env.LLM_API_KEY ? { authorization: `Bearer ${process.env.LLM_API_KEY}` } : {}) },
        body: JSON.stringify({ model, max_tokens: Math.min(maxTokens, 8000), temperature: 0.1,
          messages: [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt }] }),
      });
      if (!r.ok) return res.status(502).json({ error: `Upstream ${r.status}`, detail: await r.text() });
      const j = await r.json();
      text = j.choices?.[0]?.message?.content ?? '';
    }
    res.json({ text, model });
  } catch (e) {
    res.status(500).json({ error: String(e?.message || e) });
  }
});

app.use(express.static(dist, { maxAge: '1h', index: 'index.html' }));
app.get('*', (_req, res) => res.sendFile(join(dist, 'index.html')));

app.listen(PORT, () => console.log(`TenderLens on http://localhost:${PORT}  (LLM: ${provider ? `${provider}/${model}` : 'none – rules only'})`));
