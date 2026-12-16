#!/usr/bin/env node
/**
 * End-to-end run of the built server in MOCK_MODE, over real HTTP, through the whole pipeline:
 *   health -> rules (traits + axioms_consult) -> recommend (search, candidates, axioms_check,
 *   merchant checks) -> poll pending checks -> reveal-only deals -> page audit.
 *
 * Requires `npm run build` first. Uses no keys and makes no external calls.
 * Usage: npm run e2e:mock
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const entry = resolve(root, 'server/dist/index.js');
if (!existsSync(entry)) {
  console.error('server/dist/index.js missing: run `npm run build` first.');
  process.exit(1);
}

const PORT = 3999;
const BASE = `http://127.0.0.1:${PORT}`;
const EXT_ORIGIN = `chrome-extension://${'a'.repeat(32)}`;

// A clean env: no real keys may leak in from the caller's shell.
const env = {
  PATH: process.env.PATH,
  MOCK_MODE: 'true',
  NODE_ENV: 'production',
  PORT: String(PORT),
  HOST: '127.0.0.1',
  CORS_ALLOWED_ORIGINS: EXT_ORIGIN,
  CHECK_WAIT_MS: '2500',
};
const server = spawn(process.execPath, [entry], { cwd: resolve(root, 'server/dist'), env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
server.stdout.on('data', (d) => (log += d));
server.stderr.on('data', (d) => (log += d));

let failures = 0;
function check(label, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`);
  if (!cond) failures++;
}

async function call(path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', origin: EXT_ORIGIN },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, json: text ? JSON.parse(text) : null };
}

try {
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(`${BASE}/health`);
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  const health = await call('/health');
  check('health is up and says mock', health.status === 200 && health.json.mode === 'mock', JSON.stringify(health.json));
  const info = await call('/api/info');
  check('CORS allows the configured extension', info.headers.get('access-control-allow-origin') === EXT_ORIGIN);

  // Step 1: liked items for a list called "Mom".
  const items = [
    { id: '1', name: 'rhode Glazing Milk', notes: 'Mom loves it' },
    { id: '2', name: 'CeraVe fragrance-free moisturizing cream with ceramides' },
  ];

  // Steps 2-3.
  const rules = await call('/api/rules', { items });
  const profile = rules.json;
  check('traits extracted', rules.status === 200 && profile.traits.category === 'skincare-actives', `features: ${profile.traits.features.join(', ')}`);
  check('truths from axioms_consult', profile.truths.status === 'ok' && profile.truths.laws.length > 0, `${profile.truths.laws.length} laws, pack ${profile.truths.packId}`);
  check('consult question carries no names/notes', !/mom|rhode|cerave/i.test(profile.question), profile.question);
  check('traits and truths labelled mock', profile.traits.provenance.mock && profile.truths.provenance.mock);

  // Steps 4-6.
  const rec = await call('/api/recommend', { profile });
  const r = rec.json;
  check('recommend ok', rec.status === 200 && r.mock === true, `query: ${r.query}`);
  check('candidates found', r.candidates.length >= 2, r.candidates.map((c) => c.name).join(' | '));
  const statuses = r.candidates.flatMap((c) => c.claims.map((cl) => cl.status));
  check('claims graded by axioms_check', statuses.includes('verified') && statuses.includes('failed_check'), statuses.join(','));
  check('every claim is mock-labelled and attributed', r.candidates.every((c) => c.claims.every((cl) => cl.provenance.mock && cl.provenance.by === 'Axioms.ai')));
  const merchants = r.candidates.map((c) => c.merchant?.status ?? 'none');
  check('merchant checks ran (incl. merchant_not_found)', merchants.includes('ok') && merchants.includes('not_found'), merchants.join(','));

  // Poll anything still pending, as the extension does.
  const pending = r.candidates.flatMap((c) => c.claims).filter((c) => c.status === 'pending');
  check('at least one check left pending for the client to poll', pending.length > 0, `${pending.length} pending`);
  for (const p of pending) {
    let last = p;
    for (let i = 0; i < 12 && last.status === 'pending'; i++) {
      await new Promise((res) => setTimeout(res, 200));
      last = (await call(`/api/check/${p.checkId}?claim=${encodeURIComponent(p.claim)}`)).json;
    }
    check(`pending check ${p.checkId.slice(0, 12)}… resolves by polling`, last.status !== 'pending', last.status);
  }

  // Reveal-only deals.
  const deals = await call('/api/deals', { merchant: 'glowlab.example' });
  check('deals are reveal-only (no literal code in response)', deals.status === 200 && !deals.text.includes('MOCKSECRET10') && Boolean(deals.json.offers[0]?.revealUrl));
  const nf = await call('/api/deals', { merchant: 'unknown-store.example' });
  check('unknown merchant -> merchant_not_found', nf.json.issue?.code === 'merchant_not_found');

  // Page audit.
  const audit = await call('/api/audit', {
    product: { url: 'https://glowlab.example/products/barrier-repair-cream', title: 'GlowLab Barrier Repair Cream', inciRaw: 'Water, Ceramide NP, Cholesterol', claims: [] },
    profile,
    claim: 'GlowLab Barrier Repair Cream is fragrance-free',
  });
  check('audit grades the claim and checks the store', audit.json.claimChecks?.[0]?.status === 'verified' && audit.json.merchant?.status === 'ok');

  // Validation.
  check('bad input -> 400', (await call('/api/rules', { items: [] })).status === 400);
} catch (err) {
  console.error(err);
  failures++;
} finally {
  server.kill('SIGTERM');
}

if (failures) {
  console.error(`\n${failures} check(s) failed. Server log:\n${log}`);
  process.exit(1);
}
console.log('\nEnd-to-end mock run passed.');
