import type { ClaimCheck, ClaimCheckStatus, ClaimGradeState, TruthPack, UpstreamIssue } from '@product-recommender/shared';
import { TtlCache } from '../../cache/store.js';
import type { McpHttpClient } from './mcp-client.js';
import { CHECK_ID_PATTERN, type CheckOut, type ConsultArgs, type ConsultOut, type GroundArgs } from './schemas.js';

/** Step 3 and step 5 of the pipeline: category truths and claim grading (Axioms.ai Truth & Verification). */
export interface TruthService {
  readonly mock: boolean;
  consult(input: { category: string; topic: string; question: string }): Promise<TruthPack>;
  /** Start (or fetch a cached grade for) one atomic claim. */
  checkClaim(claim: string, category?: string): Promise<ClaimCheck>;
  /** Poll a pending check by its check_id. */
  pollCheck(checkId: string, claim?: string): Promise<ClaimCheck>;
}

const PACK_TTL_MS = 6 * 60 * 60 * 1000;
const VERIFIER = 'Axioms.ai';

export class AxiomsTruthService implements TruthService {
  private readonly packs = new TtlCache();

  /** `mock` only labels output: in MOCK_MODE the client talks to the in-process fixture server. */
  constructor(
    private readonly client: McpHttpClient,
    readonly mock = false,
  ) {}

  async consult(input: { category: string; topic: string; question: string }): Promise<TruthPack> {
    const question = input.question.slice(0, 500);
    const key = `consult:${input.category}:${question}`;
    const cached = this.packs.get<TruthPack>(key);
    if (cached) return cached;

    // 1. axioms_consult on the LLM's category slug, with the question (better answers per the docs).
    let args: ConsultArgs = { category: input.category.slice(0, 80), question };
    let result = await this.client.callTool<ConsultOut>('axioms_consult', args);

    // 2. If that slug is not served, let Axioms resolve free text to its closest category.
    if (result.ok && result.data.status === 'not_covered' && input.topic.trim()) {
      args = { topic: input.topic.slice(0, 200), question };
      result = await this.client.callTool<ConsultOut>('axioms_consult', args);
    }
    if (!result.ok) return unavailablePack(result.issue, this.mock);

    let out = result.data;
    let tool: TruthPack['tool'] = 'axioms_consult';

    // 3. A covered shelf whose question matched no laws: ground in the whole shelf instead, passing the
    //    question as `context` (which Axioms never stores).
    if (out.status === 'ok' && out.pack && out.pack.laws.length === 0) {
      const groundArgs: GroundArgs = { category: out.pack.category, context: question };
      const grounded = await this.client.callTool<ConsultOut>('axioms_ground', groundArgs);
      if (grounded.ok && grounded.data.status === 'ok' && grounded.data.pack) {
        out = grounded.data;
        tool = 'axioms_ground';
      }
    }

    if (out.error === 'rate_capped') {
      return unavailablePack(
        {
        code: 'rate_capped',
        service: 'axioms',
        message: `Axioms.ai: daily cap reached. Resets ${out.resets_at ? `at ${out.resets_at}` : 'at 4:00 PM PT'}.`,
        ...(out.resets_at ? { resetsAt: out.resets_at } : {}),
        },
        this.mock,
      );
    }

    const pack = toTruthPack(out, tool, this.mock);
    if (pack.status === 'ok') this.packs.set(key, pack, PACK_TTL_MS);
    return pack;
  }

  async checkClaim(claim: string, category?: string): Promise<ClaimCheck> {
    const text = claim.trim().slice(0, 6000);
    const result = await this.client.callTool<CheckOut>('axioms_check', {
      claim: text,
      ...(category ? { category: category.slice(0, 80) } : {}),
    });
    if (!result.ok) return unavailableCheck(text, result.issue, this.mock);
    return toClaimCheck(result.data, text, null, this.mock);
  }

  async pollCheck(checkId: string, claim = ''): Promise<ClaimCheck> {
    if (!CHECK_ID_PATTERN.test(checkId)) {
      return unavailableCheck(claim, { code: 'upstream_error', service: 'axioms', message: 'Invalid check_id.' }, this.mock);
    }
    const result = await this.client.callTool<CheckOut>('axioms_check', { check_id: checkId });
    if (!result.ok) return { ...unavailableCheck(claim, result.issue, this.mock), checkId };
    return toClaimCheck(result.data, claim, checkId, this.mock);
  }
}

// ---------------------------------------------------------------------------
// Mapping (exported for tests and the mock service)
// ---------------------------------------------------------------------------

export function toTruthPack(out: ConsultOut, tool: TruthPack['tool'], mock = false): TruthPack {
  const focus = out.consultation_focus;
  const status: TruthPack['status'] = out.status === 'ok' && out.pack ? 'ok' : out.status === 'ok' ? 'refused' : out.status;
  return {
    status,
    category: out.pack?.category ?? null,
    packId: out.pack?.pack_id ?? null,
    generatedAt: out.pack?.generated_at ?? null,
    laws: (out.pack?.laws ?? []).map((l) => ({ id: l.id, tier: l.tier, layer: l.layer, text: l.text })),
    gates: (out.pack?.gates ?? []).map((g) => ({ id: g.id, tier: g.tier, text: g.text })),
    matchedTerms: focus?.matched_terms ?? [],
    unaddressedTerms: focus?.unaddressed_terms ?? [],
    liveLookup: Boolean(focus?.live_lookup),
    tool: status === 'ok' ? tool : null,
    ...(out.reason ? { reason: out.reason } : {}),
    provenance: { producer: 'axioms', by: VERIFIER, at: out.pack?.generated_at ?? new Date().toISOString(), mock },
  };
}

function unavailablePack(issue: UpstreamIssue, mock: boolean): TruthPack {
  return {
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
    issue,
    provenance: { producer: 'axioms', by: VERIFIER, at: new Date().toISOString(), mock },
  };
}

const STATE_SEVERITY: ClaimGradeState[] = [
  'failed_check',
  'checked_not_settled',
  'not_checkable',
  'not_covered',
  'verified',
];

/**
 * Map an axioms_check answer to one ClaimCheck. `pending` is never a grade. If Axioms split our
 * claim into several atomic claims, the claim counts as verified only when every part is verified.
 */
export function toClaimCheck(out: CheckOut, claim: string, knownCheckId: string | null = null, mock = false): ClaimCheck {
  const now = new Date().toISOString();
  const base = {
    claim: claim || out.claims?.[0]?.text || '',
    checkId: out.check_id ?? knownCheckId,
    provenance: { producer: 'axioms' as const, by: VERIFIER, at: out.graded_at ?? now, mock },
  };

  if (out.status === 'graded' && out.claims && out.claims.length > 0) {
    const worst = STATE_SEVERITY.find((s) => out.claims.some((c) => c.state === s)) ?? 'not_covered';
    const parts = out.claims;
    const lead = parts.find((c) => c.state === worst) ?? parts[0];
    return {
      ...base,
      status: worst,
      plainTruth: parts.length > 1 ? parts.map((c) => c.plain_truth).filter(Boolean).join(' ') || null : lead.plain_truth,
      tier: lead.tier,
      condition: lead.condition,
      qualifier: lead.qualifier,
      whatWouldChange: lead.what_would_change,
      reason: lead.reason,
      gradedAt: lead.graded_at ?? out.graded_at ?? null,
      provenance: { ...base.provenance, at: lead.graded_at ?? out.graded_at ?? now },
    };
  }

  const status: ClaimCheckStatus =
    out.status === 'graded' ? 'not_covered' : out.status === 'pending' ? 'pending' : out.status;
  return {
    ...base,
    status,
    ...(out.retry_after_ms !== undefined ? { retryAfterMs: out.retry_after_ms } : {}),
    reason: out.reason ?? out.note ?? null,
  };
}

export function unavailableCheck(claim: string, issue: UpstreamIssue, mock = false): ClaimCheck {
  return {
    claim,
    status: 'unavailable',
    checkId: null,
    issue,
    reason: issue.message,
    provenance: { producer: 'axioms', by: VERIFIER, at: new Date().toISOString(), mock },
  };
}
