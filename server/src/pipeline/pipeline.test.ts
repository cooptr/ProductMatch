import type { ClaimCheck, TruthPack } from '@product-recommender/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../config.js';
import { createServices, type Services } from '../services.js';
import { sanitizeCandidates } from '../services/llm/service.js';
import type { TruthService } from '../services/axioms/truth.js';
import { makeProfile } from '../test/fixtures.js';
import { buildProfile, consultQuestion, recommend, verifyClaims } from './pipeline.js';

// Sleeping advances a faked clock, so CHECK_WAIT_MS deadlines behave as in real time, instantly.
const instant = async (ms = 0) => {
  vi.setSystemTime(Date.now() + ms);
};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

function mockServices(env: Record<string, string> = {}): Services {
  return createServices(loadConfig({ MOCK_MODE: 'true', ...env }), { sleep: instant });
}

const LIKED = [
  { id: '1', name: "Mom's favourite: rhode Glazing Milk", notes: 'for Mom, she has sensitive skin' },
  { id: '2', name: 'CeraVe fragrance-free moisturizing cream with ceramides' },
];

describe('pipeline in mock mode (whole flow, no keys)', () => {
  it('steps 2-3: extracts traits, then consults Axioms with a question built from traits only', async () => {
    const services = mockServices();
    const profile = await buildProfile(services, LIKED);

    expect(profile.traits.category).toBe('skincare-actives');
    expect(profile.traits.features).toContain('ceramides');
    expect(profile.traits.avoid).toContain('fragrance');
    expect(profile.traits.provenance).toMatchObject({ producer: 'llm', mock: true });

    expect(profile.truths.status).toBe('ok');
    expect(profile.truths.tool).toBe('axioms_consult');
    expect(profile.truths.laws.length).toBeGreaterThan(0);
    expect(profile.truths.laws.every((l) => l.id.startsWith('MOCK.'))).toBe(true);
    expect(profile.truths.provenance).toMatchObject({ producer: 'axioms', by: 'Axioms.ai', mock: true });

    // Axioms may store `question` for 30 days: no names or notes from the list may leak into it.
    expect(profile.question).not.toMatch(/mom|rhode|cerave/i);
  });

  it('steps 4-6: search, candidates from real hit URLs, every claim graded or honestly unresolved', async () => {
    const services = mockServices();
    const profile = await buildProfile(services, LIKED);
    const res = await recommend(services, profile);

    expect(res.mock).toBe(true);
    expect(res.candidates.length).toBeGreaterThan(1);
    const hits = await services.search.search(res.query, 20);
    for (const c of res.candidates) {
      expect(hits.map((h) => h.url)).toContain(c.url);
      expect(c.provenance.mock).toBe(true);
      for (const claim of c.claims) {
        expect(claim.provenance).toMatchObject({ by: 'Axioms.ai', mock: true });
        expect(['verified', 'failed_check', 'not_checkable', 'checked_not_settled', 'not_covered', 'pending']).toContain(claim.status);
        if (claim.status === 'pending') expect(claim.checkId).toMatch(/^chk_[0-9a-f]{32}$/);
      }
    }

    const glow = res.candidates.find((c) => c.url.includes('glowlab'))!;
    expect(glow.claims.map((c) => c.status)).toEqual(['verified', 'failed_check']);
    expect(glow.verifiedCount).toBe(1);
    expect(glow.merchant).toMatchObject({ status: 'ok', verdict: 'VERIFIED_OK', provenance: { by: 'SimplyCodes', mock: true } });

    // Pending grades are polled within CHECK_WAIT_MS; the slow fixture one is handed to the client.
    const derma = res.candidates.find((c) => c.url.includes('dermashop'))!;
    expect(derma.claims[0].status).toBe('checked_not_settled');
    expect(derma.claims[1].status).toBe('pending');

    // A store SimplyCodes does not know is shown as such, not as an error.
    const unknown = res.candidates.find((c) => c.url.includes('unknown-shop'))!;
    expect(unknown.merchant).toMatchObject({ status: 'not_found', issue: { code: 'merchant_not_found' } });
    expect(res.issues.find((i) => i.code === 'merchant_not_found')).toBeUndefined();

    // Listicles are dropped, never turned into a product.
    expect(res.candidates.find((c) => c.url.includes('reviews.example'))).toBeUndefined();
    expect(res.droppedCount).toBeGreaterThan(0);
  });

  it('a pending check can be polled to a grade afterwards', async () => {
    const services = mockServices();
    const [first] = await verifyClaims({ ...services, limits: { ...services.limits, checkWaitMs: 0 } }, ['Serum bottle is made from recycled glass']);
    expect(first.status).toBe('pending');
    let polled: ClaimCheck = first;
    for (let i = 0; i < 10 && polled.status === 'pending'; i++) polled = await services.truth.pollCheck(first.checkId!, first.claim);
    expect(polled.status).toBe('checked_not_settled');
    expect(polled.checkId).toBe(first.checkId);
  });

  it('stops spending calls once Axioms says rate_capped, and marks the rest as skipped', async () => {
    const services = mockServices();
    const truth: TruthService = {
      mock: false,
      consult: vi.fn(),
      pollCheck: vi.fn(),
      checkClaim: vi.fn(async (claim: string) => ({
        claim,
        status: 'unavailable' as const,
        checkId: null,
        issue: { code: 'rate_capped' as const, message: 'cap', service: 'axioms' as const, resetsAt: '2026-12-16T00:00:00Z' },
        provenance: { producer: 'axioms' as const, by: 'Axioms.ai', at: '', mock: false },
      })),
    };
    const res = await verifyClaims({ ...services, truth }, ['a', 'b', 'c']);
    expect(truth.checkClaim).toHaveBeenCalledTimes(1);
    expect(res.map((r) => r.status)).toEqual(['unavailable', 'skipped', 'skipped']);
    expect(res[2].issue?.code).toBe('rate_capped');
  });

  it('respects MAX_CLAIM_CHECKS', async () => {
    const services = mockServices({ MAX_CLAIM_CHECKS: '1' });
    const res = await verifyClaims(services, ['X is fragrance-free', 'Y is fragrance-free']);
    expect(res[0].status).toBe('verified');
    expect(res[1].status).toBe('skipped');
    expect(res[1].reason).toMatch(/budget/);
  });

  it('when Axioms is unavailable, the profile says so instead of inventing truths', async () => {
    const services = mockServices();
    const down: TruthPack = {
      status: 'unavailable',
      category: null,
      packId: null,
      generatedAt: null,
      laws: [],
      gates: [],
      matchedTerms: [],
      unaddressedTerms: [],
      liveLookup: false,
      tool: null,
      issue: { code: 'developer_access_required', message: 'no access', service: 'axioms' },
      provenance: { producer: 'axioms', by: 'Axioms.ai', at: '', mock: false },
    };
    const profile = await buildProfile({ ...services, truth: { ...services.truth, consult: async () => down } as TruthService }, LIKED);
    expect(profile.truths.laws).toEqual([]);
    expect(profile.truths.issue?.code).toBe('developer_access_required');
    const res = await recommend(services, profile);
    expect(res.issues.map((i) => i.code)).toContain('developer_access_required');
  });

  it('falls back from an unserved category slug to a free-text topic', async () => {
    const services = mockServices();
    const pack = await services.truth.consult({ category: 'face-moisturizers', topic: 'skin cream', question: 'barrier' });
    expect(pack.status).toBe('ok');
    expect(pack.category).toBe('skincare-actives');
  });
});

describe('LLM output is untrusted', () => {
  it('drops candidates that point at search results that do not exist, and duplicates', () => {
    const drafts = sanitizeCandidates(
      {
        candidates: [
          { hitIndex: 0, name: 'A', brand: '', pageKind: 'product_page', fitReasons: ['x'], claims: ['A is vegan'] },
          { hitIndex: 7, name: 'Invented', brand: '', pageKind: 'product_page', fitReasons: [], claims: [] },
          { hitIndex: 0, name: 'Dup', brand: '', pageKind: 'product_page', fitReasons: [], claims: [] },
          { hitIndex: 1, name: '', brand: '', pageKind: 'weird', fitReasons: [], claims: [] },
          { hitIndex: 1, name: 'B', brand: 'b', pageKind: 'weird', fitReasons: 'nope', claims: ['1', '2', '3', '4'] },
        ],
      },
      2,
      5,
      2,
    );
    expect(drafts.map((d) => d.name)).toEqual(['A', 'B']);
    expect(drafts[1].pageKind).toBe('other');
    expect(drafts[1].fitReasons).toEqual([]);
    expect(drafts[1].claims).toHaveLength(2);
  });

  it('consultQuestion is built only from trait lists', () => {
    const q = consultQuestion({ ...makeProfile().traits, summary: 'Gift for Sam Smith' });
    expect(q).not.toMatch(/sam/i);
    expect(q).toMatch(/barrier repair/);
  });
});

describe('live mode wiring', () => {
  const liveEnv = {
    AXIOMS_API_KEY: 'ax_live_x',
    GEMINI_API_KEY: 'g',
    TAVILY_API_KEY: 't',
  };

  it('uses no mock provider when real keys are set', () => {
    const services = createServices(loadConfig(liveEnv), { fetch: vi.fn() as unknown as typeof fetch });
    expect(services.mode).toBe('live');
    expect(services.llm.mock).toBe(false);
    expect(services.search.mock).toBe(false);
    expect(services.truth.mock).toBe(false);
    expect(services.deals.mock).toBe(false);
    expect(services.llm.label).toMatch(/Gemini/);
    expect(services.search.label).toBe('Tavily');
  });

  it('sends Axioms calls to the configured real endpoint with the real key (no fixture server)', async () => {
    const f = vi.fn(async () => new Response('{"error":"invalid_token"}', { status: 401 }));
    const services = createServices(loadConfig(liveEnv), { fetch: f as unknown as typeof fetch, sleep: instant });
    const check = await services.truth.checkClaim('X is fragrance-free');
    expect(check.status).toBe('unavailable');
    expect(check.issue?.code).toBe('invalid_token');
    expect(check.provenance.mock).toBe(false);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://mcp.axioms.ai/mcp');
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer ax_live_x');
  });

  it('picks providers from env', () => {
    const services = createServices(
      loadConfig({ AXIOMS_API_KEY: 'a', LLM_PROVIDER: 'openai', OPENAI_API_KEY: 'o', SEARCH_PROVIDER: 'brave', BRAVE_SEARCH_API_KEY: 'b' }),
    );
    expect(services.llm.label).toMatch(/OpenAI/);
    expect(services.search.label).toBe('Brave Search');
  });
});
