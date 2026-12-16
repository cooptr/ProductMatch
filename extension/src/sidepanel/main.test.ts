/**
 * Drives the real side-panel controller (main.ts) in jsdom with chrome.* and fetch stubbed:
 * mock banner, multiple lists, the find flow, and polling of a pending claim.
 */
import type { RecommendResponse, RuleProfile } from '@product-recommender/shared';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const store: Record<string, unknown> = {};
const prov = (producer: 'llm' | 'axioms' | 'web_search', by: string) => ({ producer, by, at: '2026-12-01T00:00:00.000Z', mock: true });

const profile: RuleProfile = {
  traits: { category: 'skincare-actives', summary: '[MOCK] Barrier care', avoid: ['fragrance'], goals: ['barrier repair'], features: ['ceramides'], provenance: prov('llm', 'Mock LLM') },
  truths: {
    status: 'ok',
    category: 'skincare-actives',
    packId: 'MOCK-PACK',
    generatedAt: '2026-12-01T00:00:00.000Z',
    laws: [{ id: 'MOCK.1', tier: 'forged', layer: 'L2', text: '[MOCK] Ceramides need cholesterol.' }],
    gates: [],
    matchedTerms: [],
    unaddressedTerms: [],
    liveLookup: false,
    tool: 'axioms_consult',
    provenance: prov('axioms', 'Axioms.ai'),
  },
  question: 'wants barrier repair',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

const checkId = `chk_${'1'.repeat(32)}`;
const results: RecommendResponse = {
  query: 'ceramides',
  generatedAt: '2026-12-15T00:00:00.000Z',
  mock: true,
  droppedCount: 0,
  issues: [],
  candidates: [
    {
      id: 'c1',
      name: 'GlowLab Cream',
      url: 'https://glowlab.example/products/x',
      sourceTitle: 'GlowLab Cream',
      sourceSnippet: '',
      fitReasons: ['[MOCK] mentions ceramides'],
      claims: [{ claim: 'GlowLab Cream bottle is recycled glass', status: 'pending', checkId, retryAfterMs: 10, provenance: prov('axioms', 'Axioms.ai') }],
      merchant: null,
      verifiedCount: 0,
      provenance: prov('web_search', 'Mock search'),
    },
  ],
};

const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const path = new URL(url).pathname;
  const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
  if (path === '/api/info') return json({ ok: true, mode: 'mock', version: '1', llm: 'Mock LLM', search: 'Mock search' });
  if (path === '/api/rules') {
    const body = JSON.parse(String(init?.body));
    expect(body.items.map((i: { name: string }) => i.name)).toEqual(['Silk pillowcase']);
    return json(profile);
  }
  if (path === '/api/recommend') return json(results);
  if (path.startsWith('/api/check/')) {
    return json({ claim: '', status: 'verified', checkId, plainTruth: '[MOCK] ok', provenance: prov('axioms', 'Axioms.ai') });
  }
  return new Response('{"error":"nope"}', { status: 404 });
});

beforeAll(async () => {
  const html = readFileSync(resolve(__dirname, '../../sidepanel.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('<script'));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get: async (keys: string[]) => Object.fromEntries(keys.filter((k) => k in store).map((k) => [k, store[k]])),
        set: async (o: Record<string, unknown>) => Object.assign(store, structuredClone(o)),
        remove: async (keys: string[]) => keys.forEach((k) => delete store[k]),
      },
    },
    runtime: { sendMessage: vi.fn(), lastError: undefined },
  });
  store.likedItems = [{ id: 'legacy1', name: 'rhode Glazing Milk' }]; // v1 data, to be migrated
  await import('./main');
  await vi.waitFor(() => expect(document.getElementById('mode-banner')!.hidden).toBe(false));
});

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const submit = (id: string) => $<HTMLFormElement>(id).dispatchEvent(new Event('submit', { cancelable: true }));
const listNames = () => Array.from($<HTMLSelectElement>('list-select').options).map((o) => o.textContent);

describe('side panel', () => {
  it('shows the MOCK banner when the server is in mock mode', () => {
    expect($('mode-banner').textContent).toMatch(/MOCK MODE/);
  });

  it('migrates the old single list into "Me"', () => {
    expect(listNames()).toEqual(['Me (1)']);
    expect($('liked-list').textContent).toContain('rhode Glazing Milk');
  });

  it('creates and renames a list, rejecting duplicates', async () => {
    $<HTMLButtonElement>('list-new').click();
    $<HTMLInputElement>('list-name').value = 'Mom';
    submit('list-form');
    await vi.waitFor(() => expect(listNames()).toEqual(['Me (1)', 'Mom (0)']));
    expect($('items-heading').textContent).toContain('Mom');

    $<HTMLButtonElement>('list-new').click();
    $<HTMLInputElement>('list-name').value = 'mom';
    submit('list-form');
    await vi.waitFor(() => expect($('list-error').textContent).toMatch(/already/));
    $<HTMLButtonElement>('list-form-cancel').click();

    $<HTMLButtonElement>('list-rename').click();
    $<HTMLInputElement>('list-name').value = "Mom's birthday";
    submit('list-form');
    await vi.waitFor(() => expect(listNames()).toEqual(['Me (1)', "Mom's birthday (0)"]));
  });

  it('runs the search for the selected list only, then polls the pending claim to a grade', async () => {
    $<HTMLInputElement>('liked-name').value = 'Silk pillowcase';
    submit('add-liked-form');
    await vi.waitFor(() => expect($('liked-list').textContent).toContain('Silk pillowcase'));
    expect($('liked-list').textContent).not.toContain('rhode');

    $<HTMLButtonElement>('find-btn').click();
    await vi.waitFor(() => expect($('results-output').textContent).toContain('GlowLab Cream'));
    expect($('profile-output').textContent).toContain('AI-extracted, not verified');
    expect($('profile-output').textContent).toContain('Axioms.ai');
    expect($('results-output').textContent).toContain('Checking…');

    await vi.waitFor(() => expect($('results-output').textContent).toContain('1 of 1 claims verified'), { timeout: 4000 });
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes(`/api/check/${checkId}`))).toBe(true);
  });

  it('switching lists shows each list’s own items and results', async () => {
    const select = $<HTMLSelectElement>('list-select');
    select.value = select.options[0].value;
    select.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect($('items-heading').textContent).toContain('“Me”'));
    expect($('results-output').textContent).toBe('');
    expect($('liked-list').textContent).toContain('rhode');
  });

  it('delete needs two clicks', async () => {
    $<HTMLButtonElement>('list-delete').click();
    expect($('list-delete').textContent).toMatch(/Delete “Me”\?/);
    $<HTMLButtonElement>('list-delete').click();
    await vi.waitFor(() => expect(listNames()).toEqual(["Mom's birthday (1)"]));
  });
});
