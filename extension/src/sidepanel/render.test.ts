import type { Candidate, ClaimCheck, DealsResult, Provenance, RecommendResponse } from '@product-recommender/shared';
import { describe, expect, it, vi } from 'vitest';
import { CLAIM_LABELS, renderCandidate, renderClaim, renderDeals, renderResults, safeUrl } from './render';

const axioms = (mock = false): Provenance => ({ producer: 'axioms', by: 'Axioms.ai', at: '2026-12-01T12:00:00.000Z', mock });

const claim = (over: Partial<ClaimCheck>): ClaimCheck => ({
  claim: 'X is fragrance-free',
  status: 'verified',
  checkId: null,
  plainTruth: 'Ingredient list agrees.',
  provenance: axioms(),
  ...over,
});

const candidate = (over: Partial<Candidate> = {}): Candidate => ({
  id: 'c1',
  name: 'X Cream',
  url: 'https://www.shop.example/p/x',
  sourceTitle: 'X Cream',
  sourceSnippet: 's',
  fitReasons: ['Mentions ceramides'],
  claims: [claim({}), claim({ claim: 'X is clinically proven', status: 'failed_check', plainTruth: 'No evidence.' })],
  merchant: null,
  verifiedCount: 1,
  provenance: { producer: 'web_search', by: 'Tavily + Gemini', at: '2026-12-15T00:00:00.000Z', mock: false },
  ...over,
});

describe('claim rendering', () => {
  it('a graded claim names the verifier and the date', () => {
    const li = renderClaim(claim({}));
    expect(li.textContent).toContain('Verified');
    expect(li.textContent).toContain('Checked by Axioms.ai · Dec 1, 2026');
    expect(li.textContent).not.toContain('MOCK');
  });

  it('an ungraded claim says it is not verified, with the reason', () => {
    const li = renderClaim(
      claim({ status: 'unavailable', plainTruth: undefined, reason: 'Axioms.ai: daily cap reached. Resets at 4:00 PM PT.' }),
    );
    expect(li.textContent).toContain('Unverified');
    expect(li.textContent).toContain('Not verified');
    expect(li.textContent).toContain('daily cap');
    expect(li.textContent).not.toContain('Checked by');
  });

  it('every status has a label', () => {
    for (const status of Object.keys(CLAIM_LABELS) as Array<ClaimCheck['status']>) {
      expect(renderClaim(claim({ status })).querySelector('.badge')?.textContent).toBe(CLAIM_LABELS[status].label);
    }
  });

  it('mock data is labelled MOCK', () => {
    expect(renderClaim(claim({ provenance: axioms(true) })).textContent).toContain('MOCK');
    expect(renderCandidate(candidate({ provenance: { ...candidate().provenance, mock: true } })).textContent).toContain('MOCK');
  });

  it('claim text is inserted as text, not HTML', () => {
    const li = renderClaim(claim({ claim: '<img src=x onerror=alert(1)>' }));
    expect(li.querySelector('img')).toBeNull();
    expect(li.textContent).toContain('<img');
  });
});

describe('candidate rendering', () => {
  it('summarises verified claims and labels AI reasons as unverified', () => {
    const el = renderCandidate(candidate());
    expect(el.textContent).toContain('1 of 2 claims verified');
    expect(el.textContent).toContain('AI reading of the search result, not verified');
    expect(el.textContent).toContain('Found on shop.example');
  });

  it('never links a non-http URL', () => {
    const el = renderCandidate(candidate({ url: 'javascript:alert(1)' }));
    expect(el.querySelector('a')).toBeNull();
    expect(safeUrl('javascript:alert(1)')).toBeNull();
    expect(safeUrl('https://a.example/x')).toBe('https://a.example/x');
  });

  it('shows the SimplyCodes record with date, and offers codes only when some worked', () => {
    const onDeals = vi.fn();
    const merchant = {
      merchant: 'shop.example',
      status: 'ok' as const,
      name: 'Shop',
      testedCount: 10,
      workingCount: 4,
      workingRate: 0.4,
      lastVerifiedAt: '2026-12-01T00:00:00.000Z',
      freshness: 'measured' as const,
      provenance: { producer: 'simplycodes' as const, by: 'SimplyCodes', at: '2026-12-01T00:00:00.000Z', mock: false },
    };
    const el = renderCandidate(candidate({ merchant }), onDeals);
    expect(el.textContent).toContain('4 of 10 public codes worked (40%)');
    expect(el.textContent).toContain('Store record from SimplyCodes · Dec 1, 2026');
    el.querySelector<HTMLButtonElement>('[data-action="deals"]')!.click();
    expect(onDeals).toHaveBeenCalledWith('shop.example', expect.any(HTMLElement));

    const none = renderCandidate(candidate({ merchant: { ...merchant, workingCount: 0 } }), onDeals);
    expect(none.querySelector('[data-action="deals"]')).toBeNull();
  });

  it('a store SimplyCodes does not know is stated plainly', () => {
    const el = renderCandidate(
      candidate({
        merchant: {
          merchant: 'tiny.example',
          status: 'not_found',
          provenance: { producer: 'simplycodes', by: 'SimplyCodes', at: '2026-12-15T00:00:00.000Z', mock: false },
        },
      }),
    );
    expect(el.textContent).toContain('SimplyCodes has no record for tiny.example');
  });
});

describe('deals rendering', () => {
  it('is reveal-only: links to SimplyCodes, never prints a code', () => {
    const d: DealsResult = {
      merchant: 'shop.example',
      status: 'ok',
      capsule: '4 codes passed a checkout test.',
      offers: [
        { title: '10% off', codeRef: 'r1', status: 'green', verified: true, storeUrl: 'https://shop.example', revealUrl: 'https://simplycodes.com/r/1', lastVerifiedAt: '2026-12-01T00:00:00Z' },
      ],
      provenance: { producer: 'simplycodes', by: 'SimplyCodes', at: '2026-12-01T00:00:00Z', mock: false },
    };
    const el = renderDeals(d);
    const a = el.querySelector('a')!;
    expect(a.getAttribute('href')).toBe('https://simplycodes.com/r/1');
    expect(a.textContent).toBe('Reveal on SimplyCodes');
    expect(el.textContent).toContain('Codes verified by SimplyCodes · Dec 1, 2026');
    expect(el.textContent).toContain('Checkout-tested');
  });
});

describe('results rendering', () => {
  it('shows upstream issues and the no-prices note', () => {
    const r: RecommendResponse = {
      query: 'ceramide cream',
      candidates: [candidate()],
      droppedCount: 0,
      issues: [{ code: 'rate_capped', message: 'Axioms.ai: daily cap reached. Resets at 4:00 PM PT.', service: 'axioms' }],
      mock: false,
      generatedAt: '2026-12-15T00:00:00.000Z',
    };
    const el = renderResults(r);
    expect(el.textContent).toContain('daily cap reached');
    expect(el.textContent).toContain('Prices are not shown');
    expect(el.textContent).not.toMatch(/\$\d|save \d|% off/i);
  });
});
