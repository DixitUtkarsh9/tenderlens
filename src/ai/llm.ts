// Provider abstraction. The app works without any model (rules only); when a provider is
// available the AI layer adds extraction for messy documents, an analyst narrative and Q&A.

export interface LLM {
  id: 'claude-artifact' | 'proxy' | 'anthropic' | 'openai' | 'none';
  label: string;
  model: string;
  complete(prompt: string, opts?: { system?: string; maxTokens?: number; signal?: AbortSignal; onText?: (t: string) => void }): Promise<string>;
}

/** Claude, when the app runs as a published artifact on claude.ai (uses the viewer's Claude). */
export async function claudeArtifactLLM(): Promise<LLM | null> {
  const w = globalThis as any;
  if (!w.claude?.use) return null;
  const sample = await Promise.race([
    w.claude.use('sample'),
    new Promise((r) => setTimeout(() => r(null), 8000)),
  ]).catch(() => null);
  if (!sample) return null;
  return {
    id: 'claude-artifact',
    label: 'Claude (claude.ai)',
    model: 'Claude',
    async complete(prompt, opts = {}) {
      const input = (opts.system ? `${opts.system}\n\n` : '') + prompt;
      const r = await (sample as any)(input, {
        modelTier: 'default',
        signal: opts.signal,
        onText: opts.onText ? ({ text }: { text: string }) => opts.onText!(text) : undefined,
      });
      return r.text as string;
    },
  };
}

/** Server-side proxy (/api/llm) — keeps the API key on the server. See server/server.mjs. */
export async function proxyLLM(base = ''): Promise<LLM | null> {
  try {
    const r = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(2500) });
    if (!r.ok) return null;
    const h = await r.json();
    if (!h.llm) return null;
    return {
      id: 'proxy',
      label: `Server (${h.provider})`,
      model: h.model,
      async complete(prompt, opts = {}) {
        const res = await fetch(`${base}/api/llm`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ prompt, system: opts.system, maxTokens: opts.maxTokens }),
          signal: opts.signal,
        });
        if (!res.ok) throw new Error(`LLM proxy error ${res.status}: ${await res.text()}`);
        const j = await res.json();
        opts.onText?.(j.text);
        return j.text;
      },
    };
  } catch {
    return null;
  }
}

/** Direct Anthropic Messages API (Node CLI, or browser with a user-supplied key). */
export function anthropicLLM(apiKey: string, model = 'claude-sonnet-5-5'): LLM {
  return {
    id: 'anthropic',
    label: 'Anthropic API',
    model,
    async complete(prompt, opts = {}) {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
        },
        body: JSON.stringify({
          model,
          max_tokens: opts.maxTokens ?? 4000,
          system: opts.system,
          messages: [{ role: 'user', content: prompt }],
        }),
        signal: opts.signal,
      });
      if (!res.ok) throw new Error(`Anthropic API ${res.status}: ${await res.text()}`);
      const j = await res.json();
      const text = (j.content || []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('');
      opts.onText?.(text);
      return text;
    },
  };
}

/** Any OpenAI-compatible endpoint: OpenAI, Azure OpenAI, Ollama (http://localhost:11434/v1), vLLM, LM Studio. */
export function openAiCompatibleLLM(baseUrl: string, apiKey: string, model: string): LLM {
  return {
    id: 'openai',
    label: `OpenAI-compatible (${new URL(baseUrl).host})`,
    model,
    async complete(prompt, opts = {}) {
      const res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
        body: JSON.stringify({
          model,
          max_tokens: opts.maxTokens ?? 4000,
          temperature: 0.1,
          messages: [...(opts.system ? [{ role: 'system', content: opts.system }] : []), { role: 'user', content: prompt }],
        }),
        signal: opts.signal,
      });
      if (!res.ok) throw new Error(`LLM ${res.status}: ${await res.text()}`);
      const j = await res.json();
      const text = j.choices?.[0]?.message?.content ?? '';
      opts.onText?.(text);
      return text;
    },
  };
}

/** Pull the first JSON object/array out of a model reply. */
export function parseJsonReply<T = any>(text: string): T {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fence ? fence[1] : text;
  const start = body.search(/[[{]/);
  if (start < 0) throw new Error('Model reply contained no JSON');
  const open = body[start];
  const close = open === '{' ? '}' : ']';
  const end = body.lastIndexOf(close);
  return JSON.parse(body.slice(start, end + 1));
}
