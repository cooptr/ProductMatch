import type {
  AuditResult,
  ClaimCheck,
  DealsResult,
  LikedItem,
  PageProduct,
  RecommendResponse,
  RuleProfile,
  ServerInfo,
} from '@product-recommender/shared';
import { API_BASE_URL } from '../config';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, init?: RequestInit, base = API_BASE_URL): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, init);
  } catch {
    throw new ApiError(`Can't reach the ProductMatch server at ${base}. Is it running?`, 0);
  }
  const text = await res.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!res.ok) {
    const msg = (body as { error?: string } | null)?.error ?? `Server error (${res.status}).`;
    throw new ApiError(msg, res.status);
  }
  return body as T;
}

const postJson = <T>(path: string, body: unknown) =>
  request<T>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const getServerInfo = () => request<ServerInfo>('/api/info');

/** Steps 2-3: traits (LLM) + truths (axioms_consult). */
export const buildRuleProfile = (items: LikedItem[]) => postJson<RuleProfile>('/api/rules', { items });

/** Steps 4-6: search, candidates and verification. */
export const fetchRecommendations = (profile: RuleProfile, goal?: string) =>
  postJson<RecommendResponse>('/api/recommend', { profile, goal });

/** Poll one pending axioms_check. */
export const pollCheck = (checkId: string, claim: string) =>
  request<ClaimCheck>(`/api/check/${encodeURIComponent(checkId)}?claim=${encodeURIComponent(claim.slice(0, 1500))}`);

/** Reveal-only SimplyCodes offers for one merchant (counts toward the daily promo cap). */
export const fetchDeals = (merchant: string) => postJson<DealsResult>('/api/deals', { merchant });

export const auditPageProduct = (product: PageProduct, profile: RuleProfile, claim?: string) =>
  postJson<AuditResult>('/api/audit', { product, profile, claim });
