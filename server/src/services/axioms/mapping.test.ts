import { describe, expect, it } from 'vitest';
import { merchantFromUrl, toRevealOffer } from './deals.js';
import type { CheckOut, GradedClaimOut } from './schemas.js';
import { toClaimCheck, toTruthPack } from './truth.js';

const part = (state: GradedClaimOut['state'], truth: string): GradedClaimOut => ({
  index: 0,
  text: 'x',
  state,
  plain_truth: truth,
  tier: 'probable',
  what_would_change: null,
  qualifier: null,
  condition: null,
  reason: null,
  recheck_by: null,
  reuse_until: '2027-01-01',
  graded_at: '2026-12-10T00:00:00Z',
});

describe('axioms_check mapping', () => {
  it('pending is never a grade: keeps check_id and retry_after_ms', () => {
    const out: CheckOut = { contract: 'axioms/1', status: 'pending', check_id: `chk_${'a'.repeat(32)}`, source: 'fresh', claims: [], retry_after_ms: 2500 };
    const c = toClaimCheck(out, 'X is vegan');
    expect(c).toMatchObject({ status: 'pending', checkId: `chk_${'a'.repeat(32)}`, retryAfterMs: 2500, claim: 'X is vegan' });
    expect(c.plainTruth).toBeUndefined();
  });

  it('a claim split into parts is verified only if every part is', () => {
    const out: CheckOut = {
      contract: 'axioms/1',
      status: 'graded',
      check_id: null,
      source: 'cache',
      claims: [part('verified', 'A.'), part('failed_check', 'B is false.')],
      graded_at: '2026-12-10T00:00:00Z',
    };
    const c = toClaimCheck(out, 'A and B');
    expect(c.status).toBe('failed_check');
    expect(c.plainTruth).toBe('A. B is false.');
    expect(c.provenance).toMatchObject({ by: 'Axioms.ai', at: '2026-12-10T00:00:00Z' });
  });

  it('budget_deferred / check_failed / refused pass through as non-grades', () => {
    for (const status of ['budget_deferred', 'check_failed', 'refused', 'not_covered'] as const) {
      const c = toClaimCheck({ contract: 'axioms/1', status, check_id: null, source: 'fresh', claims: [], reason: 'r' }, 'x');
      expect(c.status).toBe(status);
      expect(c.reason).toBe('r');
    }
  });

  it('consult not_covered has no laws and no tool', () => {
    const p = toTruthPack({ contract: 'axioms/1', status: 'not_covered', reason: 'shelf_not_served' }, 'axioms_consult');
    expect(p).toMatchObject({ status: 'not_covered', laws: [], tool: null, reason: 'shelf_not_served' });
  });
});

describe('SimplyCodes mapping', () => {
  it('strips literal codes from offers', () => {
    const offer = toRevealOffer({ code: 'SECRET', code_ref: 'r1', status: 'green', verified: true, store_url: 'https://s.example', reveal_url: 'https://r.example' });
    expect(offer).not.toHaveProperty('code');
    expect(JSON.stringify(offer)).not.toContain('SECRET');
    expect(offer.revealUrl).toBe('https://r.example');
  });

  it('merchantFromUrl uses the exact host (minus www.) and rejects non-http', () => {
    expect(merchantFromUrl('https://www.casper.com/mattresses/x')).toBe('casper.com');
    expect(merchantFromUrl('https://us.yotoplay.com/p')).toBe('us.yotoplay.com');
    expect(merchantFromUrl('javascript:alert(1)')).toBeNull();
    expect(merchantFromUrl('not a url')).toBeNull();
  });
});
