import { describe, expect, it, vi } from 'vitest';
import { McpHttpClient, parseRpcReply, retryAfterSeconds } from './mcp-client.js';

const ENDPOINT = 'https://mcp.axioms.ai/mcp';

interface Sent {
  url: string;
  headers: Headers;
  body: unknown;
  rawBody: string;
}

type Responder = (msg: { id?: number; method: string; params?: { name?: string; arguments?: Record<string, unknown> } }, sent: Sent, n: number) => Response;

const sse = (obj: unknown, headers: Record<string, string> = {}, status = 200) =>
  new Response(`event: message\ndata: ${JSON.stringify(obj)}\n\n`, { status, headers: { 'content-type': 'text/event-stream', ...headers } });

const toolOk = (id: number | undefined, structured: unknown) =>
  sse({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(structured) }], structuredContent: structured } });

const toolErr = (id: number | undefined, structured: unknown, headers: Record<string, string> = {}) =>
  sse({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(structured) }], structuredContent: structured, isError: true } }, headers);

/** A scripted MCP server: handles initialize/notifications, delegates tools/call to `onTool`. */
function server(onTool: Responder) {
  const sent: Sent[] = [];
  let toolCalls = 0;
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawBody = String(init?.body ?? '');
    const entry: Sent = { url: String(input), headers: new Headers(init?.headers), body: JSON.parse(rawBody), rawBody };
    sent.push(entry);
    const msg = entry.body as { id?: number; method: string };
    if (msg.method === 'initialize') {
      return sse({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-06-18' } }, { 'mcp-session-id': `sess-${sent.length}` });
    }
    if (msg.method === 'notifications/initialized') return new Response(null, { status: 202 });
    return onTool(entry.body as never, entry, ++toolCalls);
  });
  return { fetch: fetchImpl as unknown as typeof fetch, sent };
}

function client(fetchImpl: typeof fetch, sleep = vi.fn(async () => {}), maxRetryAfterSec = 20) {
  return {
    sleep,
    client: new McpHttpClient({
      endpoint: ENDPOINT,
      apiKey: 'ax_live_test',
      service: 'axioms',
      clientName: 'productmatch-test',
      maxRetryAfterSec,
      fetch: fetchImpl,
      sleep,
    }),
  };
}

describe('McpHttpClient request shape', () => {
  it('opens a session, acknowledges it, then sends one tools/call with bearer auth and the session id', async () => {
    const s = server((msg) => toolOk(msg.id, { contract: 'axioms/1', status: 'ok' }));
    const { client: c } = client(s.fetch);

    const res = await c.callTool('axioms_consult', { category: 'mattresses', question: 'side sleeper' });

    expect(res).toEqual({ ok: true, data: { contract: 'axioms/1', status: 'ok' } });
    expect(s.sent.map((x) => (x.body as { method: string }).method)).toEqual(['initialize', 'notifications/initialized', 'tools/call']);

    const [init, ack, call] = s.sent;
    for (const req of s.sent) {
      expect(req.url).toBe(ENDPOINT);
      expect(req.headers.get('authorization')).toBe('Bearer ax_live_test');
      expect(req.headers.get('accept')).toBe('application/json, text/event-stream');
      expect(req.headers.get('content-type')).toBe('application/json');
      // Never a batch array.
      expect(Array.isArray(req.body)).toBe(false);
      expect(req.rawBody.trim().startsWith('{')).toBe(true);
    }
    expect(init.body).toMatchObject({
      jsonrpc: '2.0',
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', clientInfo: { name: 'productmatch-test' } },
    });
    expect(init.headers.get('mcp-session-id')).toBeNull();
    expect(ack.body).toEqual({ jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(ack.headers.get('mcp-session-id')).toBe('sess-1');
    expect(call.body).toMatchObject({
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { name: 'axioms_consult', arguments: { category: 'mattresses', question: 'side sleeper' } },
    });
    expect(typeof (call.body as { id: unknown }).id).toBe('number');
    expect(call.headers.get('mcp-session-id')).toBe('sess-1');
    expect(call.headers.get('mcp-protocol-version')).toBe('2025-06-18');
  });

  it('reuses the session for later calls', async () => {
    const s = server((msg) => toolOk(msg.id, { n: 1 }));
    const { client: c } = client(s.fetch);
    await c.callTool('axioms_check', { claim: 'a' });
    await c.callTool('axioms_check', { claim: 'b' });
    expect(s.sent.filter((x) => (x.body as { method: string }).method === 'initialize')).toHaveLength(1);
  });

  it('never has two requests in flight at once', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const s = server((msg) => toolOk(msg.id, { ok: true }));
    const slowFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      const res = await s.fetch(input, init);
      inFlight--;
      return res;
    }) as typeof fetch;
    const { client: c } = client(slowFetch);
    const results = await Promise.all([1, 2, 3, 4].map((n) => c.callTool('axioms_check', { claim: `c${n}` })));
    expect(results.every((r) => r.ok)).toBe(true);
    expect(maxInFlight).toBe(1);
  });

  it('reads plain JSON replies as well as SSE', async () => {
    const s = server(
      (msg) =>
        new Response(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: '{"status":"ok"}' }] } }), {
          headers: { 'content-type': 'application/json' },
        }),
    );
    const { client: c } = client(s.fetch);
    expect(await c.callTool('axioms_consult', {})).toEqual({ ok: true, data: { status: 'ok' } });
  });

  it('re-opens a lost session once (400 Mcp-Session-Id required)', async () => {
    const s = server((msg, _sent, n) =>
      n === 1 ? new Response('Bad Request: Mcp-Session-Id header is required (call initialize first)', { status: 400 }) : toolOk(msg.id, { ok: 1 }),
    );
    const { client: c } = client(s.fetch);
    expect(await c.callTool('axioms_consult', {})).toEqual({ ok: true, data: { ok: 1 } });
    expect(s.sent.filter((x) => (x.body as { method: string }).method === 'initialize')).toHaveLength(2);
  });
});

describe('McpHttpClient error states', () => {
  it('developer_access_required (tool result) keeps the apply_url and does not throw', async () => {
    const s = server((msg) => toolErr(msg.id, { error: 'developer_access_required', apply_url: 'https://console.axioms.ai/' }));
    const { client: c } = client(s.fetch);
    const res = await c.callTool('axioms_consult', {});
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.issue.code).toBe('developer_access_required');
    expect(res.issue.applyUrl).toBe('https://console.axioms.ai/');
    expect(res.issue.message).toMatch(/developer access/);
  });

  it('developer_access_required as JSON-RPC error -32001', async () => {
    const s = server((msg) => sse({ jsonrpc: '2.0', id: msg.id, error: { code: -32001, message: 'developer_access_required' } }));
    const { client: c } = client(s.fetch);
    const res = await c.callTool('axioms_check', { claim: 'x' });
    expect(!res.ok && res.issue.code).toBe('developer_access_required');
  });

  it('invalid_token: HTTP 401 at initialize', async () => {
    const f = vi.fn(async () => new Response('{"error":"invalid_token"}', { status: 401, headers: { 'www-authenticate': 'Bearer error="invalid_token"' } }));
    const { client: c } = client(f as unknown as typeof fetch);
    const res = await c.callTool('axioms_consult', {});
    expect(!res.ok && res.issue.code).toBe('invalid_token');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('rate_capped: no retry, reports when the cap resets', async () => {
    const s = server((msg) => toolErr(msg.id, { error: 'rate_capped', resets_at: '2026-12-16T00:00:00Z' }));
    const { client: c, sleep } = client(s.fetch);
    const res = await c.callTool('get_merchant_codes', { merchant: 'casper.com' });
    expect(!res.ok && res.issue.code).toBe('rate_capped');
    expect(!res.ok && res.issue.resetsAt).toBe('2026-12-16T00:00:00Z');
    expect(sleep).not.toHaveBeenCalled();
    expect(s.sent.filter((x) => (x.body as { method: string }).method === 'tools/call')).toHaveLength(1);
  });

  it('rate_capped inside a successful consult payload (no isError) is still a refusal', async () => {
    const s = server((msg) => toolOk(msg.id, { contract: 'axioms/1', status: 'refused', error: 'rate_capped', resets_at: 'tomorrow' }));
    const { client: c } = client(s.fetch);
    const res = await c.callTool('axioms_consult', {});
    expect(!res.ok && res.issue.code).toBe('rate_capped');
  });

  it('rate_limited (HTTP 200 + retry_after + Retry-After): waits retry_after seconds, then retries', async () => {
    const s = server((msg, _sent, n) =>
      n === 1 ? toolErr(msg.id, { error: 'rate_limited', retry_after: 3 }, { 'retry-after': '3' }) : toolOk(msg.id, { status: 'ok' }),
    );
    const { client: c, sleep } = client(s.fetch);
    const res = await c.callTool('axioms_check', { claim: 'x' });
    expect(res).toEqual({ ok: true, data: { status: 'ok' } });
    expect(sleep).toHaveBeenCalledWith(3000);
  });

  it('rate_limited uses the Retry-After header when the body has no retry_after', async () => {
    const s = server((msg, _sent, n) =>
      n === 1 ? toolErr(msg.id, { error: 'rate_limited' }, { 'retry-after': '7' }) : toolOk(msg.id, { status: 'ok' }),
    );
    const { client: c, sleep } = client(s.fetch);
    await c.callTool('axioms_check', { claim: 'x' });
    expect(sleep).toHaveBeenCalledWith(7000);
  });

  it('rate_limited with a wait longer than AXIOMS_MAX_RETRY_AFTER_SEC returns the issue instead of waiting', async () => {
    const s = server((msg) => toolErr(msg.id, { error: 'rate_limited', retry_after: 120 }, { 'retry-after': '120' }));
    const { client: c, sleep } = client(s.fetch, vi.fn(async () => {}), 20);
    const res = await c.callTool('axioms_check', { claim: 'x' });
    expect(!res.ok && res.issue).toMatchObject({ code: 'rate_limited', retryAfterSec: 120 });
    expect(sleep).not.toHaveBeenCalled();
  });

  it('rate_limited gives up after the retry limit', async () => {
    const s = server((msg) => toolErr(msg.id, { error: 'rate_limited', retry_after: 1 }));
    const { client: c, sleep } = client(s.fetch);
    const res = await c.callTool('axioms_check', { claim: 'x' });
    expect(!res.ok && res.issue.code).toBe('rate_limited');
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it('HTTP 429 with Retry-After is retried', async () => {
    const s = server((msg, _sent, n) =>
      n === 1 ? new Response('{"error":"rate_limited"}', { status: 429, headers: { 'retry-after': '2' } }) : toolOk(msg.id, { ok: 1 }),
    );
    const { client: c, sleep } = client(s.fetch);
    expect((await c.callTool('axioms_check', { claim: 'x' })).ok).toBe(true);
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it('merchant_not_found is reported, not thrown', async () => {
    const s = server((msg) => toolErr(msg.id, { error: 'merchant_not_found', reason: 'no match' }));
    const { client: c } = client(s.fetch);
    const res = await c.callTool('get_merchant_verification', { merchant: 'not-a-store.com' });
    expect(!res.ok && res.issue.code).toBe('merchant_not_found');
  });

  it('a refusal only present as text content is still classified', async () => {
    const s = server((msg) => sse({ jsonrpc: '2.0', id: msg.id, result: { isError: true, content: [{ type: 'text', text: 'merchant_not_found: try the exact domain' }] } }));
    const { client: c } = client(s.fetch);
    const res = await c.callTool('get_merchant_codes', { merchant: 'x.com' });
    expect(!res.ok && res.issue.code).toBe('merchant_not_found');
  });

  it('network failures become upstream_error', async () => {
    const f = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    const { client: c } = client(f as unknown as typeof fetch);
    const res = await c.callTool('axioms_consult', {});
    expect(!res.ok && res.issue.code).toBe('upstream_error');
  });
});

describe('helpers', () => {
  it('retryAfterSeconds prefers the body, then header seconds, then header date', () => {
    expect(retryAfterSeconds('9', { retry_after: 4 })).toBe(4);
    expect(retryAfterSeconds('9', {})).toBe(9);
    const now = Date.parse('2026-12-15T00:00:00Z');
    expect(retryAfterSeconds('Tue, 15 Dec 2026 00:00:30 GMT', undefined, now)).toBe(30);
    expect(retryAfterSeconds(null, undefined)).toBe(1);
  });

  it('parseRpcReply picks the reply with the matching id from a multi-event stream', () => {
    const text = [
      'event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}',
      'event: message\ndata: {"jsonrpc":"2.0","id":5,"result":{"ok":true}}',
    ].join('\n\n');
    expect(parseRpcReply(text, 5)?.result).toEqual({ ok: true });
  });
});
