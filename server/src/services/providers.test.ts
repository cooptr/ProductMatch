import { describe, expect, it, vi } from 'vitest';
import { GeminiJsonModel } from './llm/json-model.js';
import { BraveSearch, TavilySearch } from './search/providers.js';

const schema = { type: 'object' as const, properties: { query: { type: 'string' as const } } };

describe('Gemini JSON model', () => {
  it('calls generateContent with the key header and a JSON response schema', async () => {
    const f = vi.fn(async () =>
      new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"query":"ceramide cream"}' }] } }] })),
    );
    const m = new GeminiJsonModel({ apiKey: 'gk', model: 'gemini-3.8-flash', fetch: f as unknown as typeof fetch });
    expect(await m.generateJson({ system: 's', prompt: 'p', schemaName: 'q', schema })).toEqual({ query: 'ceramide cream' });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
    expect(new Headers(init.headers).get('x-goog-api-key')).toBe('gk');
    const body = JSON.parse(String(init.body));
    expect(body.generationConfig).toMatchObject({ responseMimeType: 'application/json', responseSchema: { type: 'OBJECT', required: ['query'] } });
  });

  it('falls back to the lighter model when the main one is overloaded', async () => {
    const f = vi.fn(async (url: string) =>
      url.includes('gemini-3.8-flash:')
        ? new Response('overloaded', { status: 503 })
        : new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"query":"x"}' }] } }] })),
    );
    const m = new GeminiJsonModel({
      apiKey: 'gk',
      model: 'gemini-3.8-flash',
      fallbackModel: 'gemini-3.5-flash-lite',
      fetch: f as unknown as typeof fetch,
      sleep: async () => {},
    });
    expect(await m.generateJson({ system: 's', prompt: 'p', schemaName: 'q', schema })).toEqual({ query: 'x' });
    expect(f).toHaveBeenCalledTimes(4);
  });

  it('does not retry a 400 and reports it', async () => {
    const f = vi.fn(async () => new Response('bad key', { status: 400 }));
    const m = new GeminiJsonModel({ apiKey: 'gk', model: 'm', fetch: f as unknown as typeof fetch, sleep: async () => {} });
    await expect(m.generateJson({ system: 's', prompt: 'p', schemaName: 'q', schema })).rejects.toThrow(/HTTP 400/);
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe('search providers', () => {
  it('Tavily: maps results and drops non-http URLs', async () => {
    const f = vi.fn(async () =>
      new Response(JSON.stringify({ results: [{ title: 'A', url: 'https://a.example/p', content: 'aa' }, { title: 'B', url: 'javascript:x', content: '' }] })),
    );
    const hits = await new TavilySearch({ apiKey: 'tk', fetch: f as unknown as typeof fetch }).search('q', 5);
    expect(hits).toEqual([{ title: 'A', url: 'https://a.example/p', snippet: 'aa' }]);
    const [, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer tk');
  });

  it('Brave: strips highlight markup', async () => {
    const f = vi.fn(async () =>
      new Response(JSON.stringify({ web: { results: [{ title: '<strong>A</strong>', url: 'https://a.example', description: 'x <b>y</b>' }] } })),
    );
    const hits = await new BraveSearch({ apiKey: 'bk', fetch: f as unknown as typeof fetch }).search('q', 5);
    expect(hits).toEqual([{ title: 'A', url: 'https://a.example', snippet: 'x y' }]);
  });

  it('errors surface as exceptions the pipeline turns into a 502', async () => {
    const f = vi.fn(async () => new Response('nope', { status: 401 }));
    await expect(new TavilySearch({ apiKey: 'tk', fetch: f as unknown as typeof fetch }).search('q', 5)).rejects.toThrow(/Tavily HTTP 401/);
  });
});
