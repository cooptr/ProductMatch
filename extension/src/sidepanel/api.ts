import type {
  AuditResult,
  CheckStatusResponse,
  LikedItem,
  PageProduct,
  RecommendResponse,
  RuleProfile,
} from '@product-recommender/shared';

const DEFAULT_API_BASE = 'http://localhost:3000/api';

async function postJson<TResponse>(path: string, body: unknown, apiBase = DEFAULT_API_BASE): Promise<TResponse> {
  const res = await fetch(`${apiBase}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`API ${path} failed (${res.status}): ${text}`);
  }
  return (await res.json()) as TResponse;
}

/** Build or refresh a RuleProfile from the user's liked products. */
export function buildRuleProfile(items: LikedItem[]): Promise<RuleProfile> {
  return postJson<RuleProfile>('/rules', { items });
}

/** Audit the active product page against the user's RuleProfile. */
export function auditPageProduct(
  product: PageProduct,
  profile: RuleProfile,
  claimToVerify?: string,
): Promise<AuditResult> {
  return postJson<AuditResult>('/audit', { product, profile, claimToVerify });
}

/** Poll an async axioms_check job until a terminal state or timeout. */
export async function getCheckStatus(
  checkId: string,
  apiBase = DEFAULT_API_BASE,
): Promise<CheckStatusResponse> {
  const res = await fetch(`${apiBase}/check/${encodeURIComponent(checkId)}`);
  if (!res.ok) {
    throw new Error(`Check status failed (${res.status})`);
  }
  return (await res.json()) as CheckStatusResponse;
}

/** Search the web for live products matching the user's RuleProfile. */
export function fetchRecommendations(profile: RuleProfile, goal?: string): Promise<RecommendResponse> {
  return postJson<RecommendResponse>('/recommend', { profile, goal });
}
