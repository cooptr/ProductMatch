import type {
  Candidate,
  ClaimCheck,
  LikedItem,
  MerchantCheck,
  RecommendResponse,
  RuleProfile,
  UpstreamIssue,
} from '@product-recommender/shared';
import { merchantFromUrl } from '../services/axioms/deals.js';
import type { TraitsDraft } from '../services/llm/service.js';
import type { Services } from '../services.js';

/**
 * The ProductMatch pipeline:
 *   1. liked items
 *   2. LLM trait extraction                       -> buildProfile
 *   3. axioms_consult (axioms_ground fallback)    -> buildProfile
 *   4. enriched web search + LLM candidate pick   -> recommend
 *   5. axioms_check per candidate claim, SimplyCodes merchant check -> recommend / verifyClaims
 *   6. results that say what was verified, what was not, and by whom
 */

export class PipelineError extends Error {
  constructor(
    readonly step: 'traits' | 'search' | 'candidates',
    message: string,
  ) {
    super(message);
    this.name = 'PipelineError';
  }
}

/** Issues that make further calls to the same service pointless for this request. */
const STOP_CODES = new Set<UpstreamIssue['code']>([
  'developer_access_required',
  'invalid_token',
  'insufficient_scope',
  'access_pending',
  'rate_capped',
  'rate_limited',
]);

/**
 * The consult question: traits only. Never list names, item names or notes, because Axioms may
 * keep `question` text for up to 30 days on Explorer/event access.
 */
export function consultQuestion(traits: TraitsDraft): string {
  const parts = [
    traits.goals.length ? `wants ${traits.goals.join(', ')}` : '',
    traits.features.length ? `likes ${traits.features.join(', ')}` : '',
    traits.avoid.length ? `avoids ${traits.avoid.join(', ')}` : '',
  ].filter(Boolean);
  return parts.join('; ').slice(0, 500);
}

/** Steps 2 + 3. */
export async function buildProfile(services: Services, items: LikedItem[]): Promise<RuleProfile> {
  let traits: TraitsDraft;
  try {
    traits = await services.llm.extractTraits(items);
  } catch (err) {
    throw new PipelineError('traits', `Trait extraction failed (${services.llm.label}): ${errMessage(err)}`);
  }
  const question = consultQuestion(traits);
  const truths = await services.truth.consult({
    category: traits.category,
    topic: traits.category.replace(/-/g, ' '),
    question,
  });
  const now = new Date().toISOString();
  return {
    traits: { ...traits, provenance: { producer: 'llm', by: services.llm.label, at: now, mock: services.llm.mock } },
    truths,
    question,
    updatedAt: now,
  };
}

/** Steps 4 + 5 + 6. */
export async function recommend(services: Services, profile: RuleProfile, goal?: string): Promise<RecommendResponse> {
  const { limits } = services;
  const issues: UpstreamIssue[] = [];
  if (profile.truths.issue) issues.push(profile.truths.issue);

  const { provenance: _p, ...traits } = profile.traits;

  // 4a. Enriched query: traits + Axioms truths.
  let query: string;
  try {
    query = await services.llm.buildSearchQuery(traits, profile.truths);
  } catch (err) {
    throw new PipelineError('search', `Could not build the search query (${services.llm.label}): ${errMessage(err)}`);
  }
  if (goal?.trim()) query = `${query} ${goal.trim()}`.slice(0, 250);

  // 4b. Search.
  let hits;
  try {
    hits = await services.search.search(query, limits.searchMaxResults);
  } catch (err) {
    throw new PipelineError('search', `Web search failed (${services.search.label}): ${errMessage(err)}`);
  }

  // 4c. LLM picks products from the hits. URLs always come from the hits.
  let drafts;
  try {
    drafts = await services.llm.pickCandidates({
      traits,
      truths: profile.truths,
      hits,
      max: limits.maxCandidates,
      maxClaims: limits.maxClaimsPerCandidate,
    });
  } catch (err) {
    throw new PipelineError('candidates', `Could not read the search results (${services.llm.label}): ${errMessage(err)}`);
  }

  const now = new Date().toISOString();
  const candidates: Candidate[] = drafts.map((d, i) => {
    const hit = hits[d.hitIndex];
    return {
      id: `c${i + 1}`,
      name: d.name,
      ...(d.brand ? { brand: d.brand } : {}),
      url: hit.url,
      sourceTitle: hit.title,
      sourceSnippet: hit.snippet.slice(0, 500),
      fitReasons: d.fitReasons,
      claims: d.claims.map((claim) => notYetChecked(claim, services.truth.mock)),
      merchant: null,
      verifiedCount: 0,
      provenance: { producer: 'web_search', by: `${services.search.label} + ${services.llm.label}`, at: now, mock: services.search.mock },
    };
  });

  // 5a. Grade each claim with axioms_check.
  const category = profile.truths.category ?? traits.category;
  const allClaims = candidates.flatMap((c) => c.claims);
  const graded = await verifyClaims(services, allClaims.map((c) => c.claim), category);
  graded.forEach((g, i) => Object.assign(allClaims[i], g));

  // 5b. SimplyCodes merchant record for product pages (get_merchant_verification is outside the promo cap).
  const merchantChecks = new Map<string, MerchantCheck>();
  let merchantStop: UpstreamIssue | null = null;
  for (const [i, c] of candidates.entries()) {
    if (drafts[i].pageKind !== 'product_page') continue;
    const merchant = merchantFromUrl(c.url);
    if (!merchant) continue;
    if (!merchantChecks.has(merchant)) {
      if (merchantStop || merchantChecks.size >= limits.maxMerchantChecks) continue;
      const check = await services.deals.merchantVerification(merchant);
      merchantChecks.set(merchant, check);
      if (check.issue && STOP_CODES.has(check.issue.code)) merchantStop = check.issue;
    }
    c.merchant = merchantChecks.get(merchant) ?? null;
  }

  for (const c of candidates) {
    c.verifiedCount = c.claims.filter((cl) => cl.status === 'verified').length;
    for (const cl of c.claims) if (cl.issue) issues.push(cl.issue);
    if (c.merchant?.issue && c.merchant.status !== 'not_found') issues.push(c.merchant.issue);
  }

  return {
    query,
    candidates,
    droppedCount: Math.max(0, hits.length - candidates.length),
    issues: dedupeIssues(issues),
    mock: services.mode === 'mock',
    generatedAt: now,
  };
}

/**
 * Grade claims one at a time (the server takes one request at a time), within MAX_CLAIM_CHECKS.
 * Then wait up to CHECK_WAIT_MS for pending grades, honouring retry_after_ms. Anything still
 * pending keeps its check_id so the client can poll /api/check/:id.
 */
export async function verifyClaims(services: Services, claims: string[], category?: string): Promise<ClaimCheck[]> {
  const { limits } = services;
  const results: ClaimCheck[] = [];
  let stop: UpstreamIssue | null = null;

  for (const [i, claim] of claims.entries()) {
    if (stop) {
      results.push({ ...notYetChecked(claim, services.truth.mock), status: 'skipped', issue: stop, reason: stop.message });
      continue;
    }
    if (i >= limits.maxClaimChecks) {
      results.push({
        ...notYetChecked(claim, services.truth.mock),
        status: 'skipped',
        reason: `Not checked: this search's claim-check budget (${limits.maxClaimChecks}) was used up.`,
      });
      continue;
    }
    const result = await services.truth.checkClaim(claim, category);
    results.push(result);
    if (result.issue && STOP_CODES.has(result.issue.code)) stop = result.issue;
  }

  const deadline = Date.now() + limits.checkWaitMs;
  for (let round = 0; round < 10; round++) {
    // check_failed is not polled: resubmitting spends grade budget, so the user decides.
    const waiting = results.filter((r) => r.status === 'pending' && r.checkId);
    if (waiting.length === 0 || stop) break;
    const wait = Math.max(250, Math.min(...waiting.map((r) => r.retryAfterMs ?? 1000)));
    if (Date.now() + wait > deadline) break;
    await services.sleep(wait);
    for (const r of waiting) {
      const polled = await services.truth.pollCheck(r.checkId!, r.claim);
      Object.assign(r, polled, { claim: r.claim, checkId: polled.checkId ?? r.checkId });
      if (polled.issue && STOP_CODES.has(polled.issue.code)) {
        stop = polled.issue;
        break;
      }
    }
  }
  return results;
}

function notYetChecked(claim: string, mock: boolean): ClaimCheck {
  return {
    claim,
    status: 'skipped',
    checkId: null,
    provenance: { producer: 'axioms', by: 'Axioms.ai', at: new Date().toISOString(), mock },
  };
}

function dedupeIssues(issues: UpstreamIssue[]): UpstreamIssue[] {
  const seen = new Set<string>();
  return issues.filter((i) => {
    const key = `${i.service}:${i.code}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
