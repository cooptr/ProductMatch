import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createServices } from './services.js';

const EXT = `chrome-extension://${'b'.repeat(32)}`;

function app(env: Record<string, string> = {}) {
  const config = loadConfig({ MOCK_MODE: 'true', ...env });
  return createApp(config, createServices(config, { sleep: async () => {} }));
}

const post = (a: ReturnType<typeof app>, path: string, body: unknown, headers: Record<string, string> = {}) =>
  a.request(path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

describe('HTTP API', () => {
  it('/health reports the mode so mock can never pass for live', async () => {
    const res = await app().request('/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, mode: 'mock' });
  });

  it('CORS: allows the configured extension origin only', async () => {
    const a = app({ CORS_ALLOWED_ORIGINS: EXT });
    const ok = await a.request('/api/info', { headers: { Origin: EXT } });
    expect(ok.headers.get('access-control-allow-origin')).toBe(EXT);
    const other = await a.request('/api/info', { headers: { Origin: 'https://evil.example' } });
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
    const otherExt = await a.request('/api/info', { headers: { Origin: `chrome-extension://${'c'.repeat(32)}` } });
    expect(otherExt.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('CORS dev default: any extension and localhost, nothing else', async () => {
    const a = app();
    expect((await a.request('/api/info', { headers: { Origin: EXT } })).headers.get('access-control-allow-origin')).toBe(EXT);
    expect((await a.request('/api/info', { headers: { Origin: 'http://localhost:5173' } })).headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    expect((await a.request('/api/info', { headers: { Origin: 'https://site.example' } })).headers.get('access-control-allow-origin')).toBeNull();
  });

  it('validates bodies with 400s', async () => {
    const a = app();
    expect((await post(a, '/api/rules', { items: [] })).status).toBe(400);
    expect((await post(a, '/api/recommend', {})).status).toBe(400);
    expect((await post(a, '/api/deals', { merchant: 'x' })).status).toBe(400);
    expect((await a.request('/api/check/not-a-check-id')).status).toBe(400);
    const bad = await a.request('/api/rules', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{nope' });
    expect(bad.status).toBe(400);
  });

  it('rules -> recommend round trip over HTTP', async () => {
    const a = app();
    const profile = await (await post(a, '/api/rules', { items: [{ id: '1', name: 'Fragrance-free ceramide barrier cream' }] })).json();
    expect(profile.truths.status).toBe('ok');
    const res = await post(a, '/api/recommend', { profile });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.mock).toBe(true);
    expect(body.candidates.length).toBeGreaterThan(0);
  });

  it('deals are reveal-only: the literal code never leaves the server', async () => {
    const res = await post(app(), '/api/deals', { merchant: 'glowlab.example' });
    const text = await res.text();
    expect(text).not.toContain('MOCKSECRET10');
    const body = JSON.parse(text);
    expect(body.offers[0]).toMatchObject({ revealUrl: expect.stringMatching(/^https:\/\//), verified: true });
    expect(body.offers[0]).not.toHaveProperty('code');
    expect(body.provenance).toMatchObject({ by: 'SimplyCodes', mock: true });
  });

  it('deals for an unknown merchant report merchant_not_found', async () => {
    const body = await (await post(app(), '/api/deals', { merchant: 'nope.example' })).json();
    expect(body).toMatchObject({ status: 'not_found', offers: [], issue: { code: 'merchant_not_found' } });
  });

  it('audit checks a user claim and the page merchant', async () => {
    const a = app();
    const profile = await (await post(a, '/api/rules', { items: [{ id: '1', name: 'Fragrance-free ceramide cream' }] })).json();
    const res = await post(a, '/api/audit', {
      product: { url: 'https://www.glowlab.example/products/x', title: 'X Cream', inciRaw: 'Water, Ceramide NP, Cholesterol', claims: [] },
      profile,
      claim: 'X Cream is fragrance-free',
    });
    const body = await res.json();
    expect(body.claimChecks[0].status).toBe('verified');
    expect(body.merchant).toMatchObject({ merchant: 'glowlab.example', status: 'ok' });
    expect(body.findings.find((f: { rule: string }) => f.rule === 'Barrier Lipid Pairing').status).toBe('pass');
  });

  it('rate-limits POSTs per client', async () => {
    const a = app({ RATE_LIMIT_PER_MINUTE: '2' });
    const h = { 'x-forwarded-for': '203.0.113.9' };
    expect((await post(a, '/api/deals', { merchant: 'glowlab.example' }, h)).status).toBe(200);
    expect((await post(a, '/api/deals', { merchant: 'glowlab.example' }, h)).status).toBe(200);
    const third = await post(a, '/api/deals', { merchant: 'glowlab.example' }, h);
    expect(third.status).toBe(429);
    expect(third.headers.get('retry-after')).toBeTruthy();
  });
});
