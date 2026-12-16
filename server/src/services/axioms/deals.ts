import type { DealsResult, MerchantCheck, RevealOffer, UpstreamIssue } from '@product-recommender/shared';
import { TtlCache } from '../../cache/store.js';
import type { McpHttpClient } from './mcp-client.js';
import type { MerchantCodesOut, MerchantVerificationOut, OfferOut } from './schemas.js';

/** SimplyCodes Verified Deals (via the Axioms.ai deals endpoint). Reveal-only: raw codes are never returned. */
export interface DealsService {
  readonly mock: boolean;
  /** get_merchant_verification: does not count toward the daily promo cap. */
  merchantVerification(merchant: string): Promise<MerchantCheck>;
  /** get_merchant_codes: counts toward the daily promo cap, so only call it on user request. */
  merchantCodes(merchant: string, limit?: number): Promise<DealsResult>;
}

const VERIFIER = 'SimplyCodes';
const DEFAULT_TTL_MS = 60 * 60 * 1000;

export class SimplyCodesDealsService implements DealsService {
  private readonly cache = new TtlCache();

  /** `mock` only labels output: in MOCK_MODE the client talks to the in-process fixture server. */
  constructor(
    private readonly client: McpHttpClient,
    readonly mock = false,
  ) {}

  async merchantVerification(merchant: string): Promise<MerchantCheck> {
    const key = `mv:${merchant.toLowerCase()}`;
    const cached = this.cache.get<MerchantCheck>(key);
    if (cached) return cached;

    const result = await this.client.callTool<MerchantVerificationOut>('get_merchant_verification', { merchant });
    if (!result.ok) return failedMerchantCheck(merchant, result.issue, this.mock);
    const check = toMerchantCheck(merchant, result.data, this.mock);
    const ttl = typeof result.data.meta?.ttl_seconds === 'number' ? result.data.meta.ttl_seconds * 1000 : DEFAULT_TTL_MS;
    this.cache.set(key, check, Math.min(Math.max(ttl, 60_000), 6 * DEFAULT_TTL_MS));
    return check;
  }

  async merchantCodes(merchant: string, limit = 5): Promise<DealsResult> {
    const result = await this.client.callTool<MerchantCodesOut>('get_merchant_codes', {
      merchant,
      limit: Math.min(Math.max(limit, 1), 20),
    });
    if (!result.ok) return failedDeals(merchant, result.issue, this.mock);
    return toDealsResult(merchant, result.data, this.mock);
  }
}

// ---------------------------------------------------------------------------
// Mapping (exported for tests and the mock service)
// ---------------------------------------------------------------------------

export function toMerchantCheck(merchant: string, out: MerchantVerificationOut, mock = false): MerchantCheck {
  return {
    merchant,
    status: 'ok',
    name: out.merchant?.name,
    verdict: out.verdict,
    testedCount: out.tested_count,
    workingCount: out.working_count,
    workingRate: out.working_rate,
    lastVerifiedAt: out.last_verified_at,
    freshness: out.freshness,
    capsule: out.capsule,
    caveats: out.caveats ?? [],
    provenance: {
      producer: 'simplycodes',
      by: VERIFIER,
      at: out.last_verified_at ?? out.meta?.verified_at ?? out.meta?.generated_at ?? new Date().toISOString(),
      mock,
    },
  };
}

/** Drop the literal `code` (paid tiers only) and keep SimplyCodes' serving order. */
export function toRevealOffer(o: OfferOut): RevealOffer {
  const offer: RevealOffer = {
    title: o.title ?? null,
    codeRef: o.code_ref,
    status: o.status,
    verified: o.verified,
    storeUrl: o.store_url,
  };
  if (o.percent_off !== undefined) offer.percentOff = o.percent_off;
  if (o.amount_off !== undefined) offer.amountOff = o.amount_off;
  if (o.minimum_spend_cents !== undefined) offer.minimumSpendCents = o.minimum_spend_cents;
  if (o.last_verified_at !== undefined) offer.lastVerifiedAt = o.last_verified_at;
  if (o.ends_on !== undefined) offer.endsOn = o.ends_on;
  if (o.reveal_url) offer.revealUrl = o.reveal_url;
  return offer;
}

export function toDealsResult(merchant: string, out: MerchantCodesOut, mock = false): DealsResult {
  return {
    merchant,
    status: 'ok',
    merchantName: out.merchant?.name,
    verdict: out.verdict,
    capsule: out.capsule,
    caveats: out.caveats ?? [],
    verifiedAt: out.meta?.verified_at ?? null,
    offers: (out.offers ?? []).map(toRevealOffer),
    provenance: {
      producer: 'simplycodes',
      by: VERIFIER,
      at: out.meta?.verified_at ?? out.meta?.generated_at ?? new Date().toISOString(),
      mock,
    },
  };
}

export function failedMerchantCheck(merchant: string, issue: UpstreamIssue, mock = false): MerchantCheck {
  return {
    merchant,
    status: issue.code === 'merchant_not_found' ? 'not_found' : 'unavailable',
    issue,
    provenance: { producer: 'simplycodes', by: VERIFIER, at: new Date().toISOString(), mock },
  };
}

function failedDeals(merchant: string, issue: UpstreamIssue, mock: boolean): DealsResult {
  return {
    merchant,
    status: issue.code === 'merchant_not_found' ? 'not_found' : 'unavailable',
    offers: [],
    issue,
    provenance: { producer: 'simplycodes', by: VERIFIER, at: new Date().toISOString(), mock },
  };
}

/**
 * The merchant identifier for a product page: its exact host, minus a leading "www.".
 * This is the storefront the product actually lives on, not a guess. Returns null for hosts that
 * are clearly not a storefront (marketplaces/review sites are still passed; SimplyCodes decides).
 */
export function merchantFromUrl(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (!host.includes('.') || host.length < 2 || host.length > 120) return null;
    return host;
  } catch {
    return null;
  }
}
