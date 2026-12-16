/**
 * Request and response shapes for the Axioms.ai MCP tools, in one place so they are easy to correct.
 *
 * Source: https://developers.axioms.ai/tools.json and https://developers.axioms.ai/llms-full.txt,
 * fetched 2026-12-15. Tool input/output schemas below are transcribed from those files.
 *
 * NOT in the published schemas (inferred from the docs' prose + the Dec 6 2026 event handout, so
 * double-check against a live call): the exact body of a refusal. The docs say refusals arrive as
 * HTTP 200 tool results with `isError: true` and `structuredContent.error` set to a code such as
 * `rate_limited` (+ `retry_after` seconds and a Retry-After header), `developer_access_required`
 * (+ `apply_url`), `tool_moved` (+ `target_endpoint`), `merchant_not_found`, `rate_capped`
 * (+ `resets_at`), `access_pending` (+ `apply_url`). `RefusalBody` is our tolerant reading of that.
 */

export const TRUTH_TOOLS = ['axioms_ground', 'axioms_consult', 'axioms_check'] as const;
export const DEALS_TOOLS = [
  'axioms_resolve_checkout',
  'verify_promo_code',
  'get_merchant_codes',
  'get_merchant_verification',
  'report_code_outcome',
] as const;
export type TruthToolName = (typeof TRUTH_TOOLS)[number];
export type DealsToolName = (typeof DEALS_TOOLS)[number];

export const MCP_PROTOCOL_VERSION = '2025-06-18';

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

/** axioms_consult: one of category | topic, plus optional question (<= 500 chars). */
export interface ConsultArgs {
  category?: string; // 1..80
  topic?: string; // 1..200
  question?: string; // <= 500
}

/** axioms_ground: exactly one of category | topic, plus optional context (<= 500 chars, never stored). */
export interface GroundArgs {
  category?: string;
  topic?: string;
  context?: string;
}

/** axioms_check: exactly one of claim | check_id | url | sku; category is a hint. */
export interface CheckArgs {
  claim?: string; // 1..6000
  check_id?: string; // ^chk_[0-9a-f]{32}$
  category?: string;
}

export const CHECK_ID_PATTERN = /^chk_[0-9a-f]{32}$/;

export interface MerchantArgs {
  /** Exact storefront domain or full brand name. Never a guessed domain. 2..120 chars. */
  merchant: string;
}

export interface MerchantCodesArgs extends MerchantArgs {
  limit?: number; // 1..20, default 10
}

// ---------------------------------------------------------------------------
// Outputs
// ---------------------------------------------------------------------------

export interface TruthPackOut {
  pack_id: string;
  category: string;
  generated_at: string;
  corpus_epoch: string;
  laws: Array<{ id: string; text: string; tier: 'forged' | 'probable'; layer: string }>;
  gates: Array<{ id: string; text: string; tier: 'forged' | 'probable' }>;
  gates_note?: string;
  use: string;
  token_estimate: number;
}

/** Output of axioms_consult and axioms_ground (same schema). */
export interface ConsultOut {
  contract: 'axioms/1';
  status: 'ok' | 'not_covered' | 'refused';
  pack?: TruthPackOut;
  resolved?: { by: 'slug' | 'prefix' | 'alias' | 'retrieval'; input: string };
  provenance?: { ring: 1 | 2 | 3; generation: string; verification_status: 'forged_verified' | 'baseline_unverified' };
  reason?: string;
  consultation_focus?: {
    context_terms: string[];
    matched_terms: string[];
    unaddressed_terms: string[];
    laws: string[];
    gates: string[];
    live_lookup?: true;
    live_kinds?: string[];
  };
  /** Daily cap on unique laws. */
  error?: 'rate_capped';
  limit?: 'unique_laws_daily';
  daily_cap?: number;
  resets_at?: string;
  console_url?: string;
}

export type ClaimStateOut = 'verified' | 'failed_check' | 'not_checkable' | 'checked_not_settled' | 'not_covered';

export interface GradedClaimOut {
  index: number;
  text: string;
  state: ClaimStateOut;
  plain_truth: string | null;
  tier: string | null;
  what_would_change: string | null;
  qualifier: string | null;
  condition: string | null;
  reason: string | null;
  recheck_by: string | null;
  reuse_until: string;
  graded_at: string;
  headline?: string | null;
  receipts?: Array<{ url?: string | null; quote?: string | null; verified_at?: string | null }>;
}

export interface CheckOut {
  contract: 'axioms/1';
  status: 'graded' | 'pending' | 'not_covered' | 'check_failed' | 'budget_deferred' | 'refused';
  check_id: string | null;
  source: 'cache' | 'fresh';
  /** Empty until graded. pending is never a grade. */
  claims: GradedClaimOut[];
  unresolved?: Array<{ index: number; text: string; status: 'check_failed'; retry_after_ms: number }>;
  graded_at?: string;
  reuse_until?: string;
  retry_after_ms?: number;
  held?: boolean;
  reason?: string;
  note?: string;
}

export type VerdictOut = 'VERIFIED_OK' | 'CONFIDENT_NO' | 'UNTESTED' | 'WITHHELD';

export interface SimplyCodesMetaOut {
  verified_at: string | null;
  ttl_seconds: number | 'unmeasured';
  freshness: 'measured' | 'unmeasured' | 'stale';
  source: 'simplycodes_scssl';
  methodology_url: string;
  attribution_guidance: string;
  generated_at: string;
}

export interface MerchantOut {
  name: string;
  slug: string;
  domain: string | null;
  id: number | null;
}

export interface MerchantVerificationOut {
  merchant: MerchantOut;
  tier: string;
  verdict: VerdictOut;
  tested_count: number | null;
  working_count: number | null;
  working_rate: number | null;
  last_verified_at: string | null;
  sensing_coverage_pct: number | null;
  freshness: 'measured' | 'unmeasured' | 'stale';
  capsule: string;
  caveats: string[];
  meta: SimplyCodesMetaOut;
}

export interface OfferOut {
  /** Literal code: paid tiers only. We never forward it. */
  code?: string;
  code_ref: string | null;
  title?: string | null;
  offer_type?: string | null;
  percent_off?: number;
  amount_off?: number;
  storewide?: boolean;
  minimum_spend_cents?: number;
  status: 'green' | 'yellow' | 'red' | 'untested';
  verified: boolean;
  last_verified_at?: string | null;
  ends_on?: string;
  action_kind?: 'reveal_code' | 'store_page';
  store_url: string;
  reveal_url?: string;
}

export interface MerchantCodesOut {
  merchant: MerchantOut;
  tier: string;
  keyed: boolean;
  serving_mode: 'literal' | 'reveal';
  verdict: VerdictOut;
  channels_observed: string[];
  capsule: string;
  offers: OfferOut[];
  caveats: string[];
  meta: SimplyCodesMetaOut;
  deals?: unknown[];
  store_url?: string;
}

// ---------------------------------------------------------------------------
// Refusals (shape partly inferred, see header)
// ---------------------------------------------------------------------------

export interface RefusalBody {
  error?: string;
  reason?: string;
  message?: string;
  retry_after?: number;
  resets_at?: string;
  apply_url?: string;
  target_endpoint?: string;
}

/** Codes we map to honest UI states. Anything else becomes upstream_error. */
export const KNOWN_REFUSALS = [
  'developer_access_required',
  'invalid_token',
  'insufficient_scope',
  'access_pending',
  'rate_capped',
  'rate_limited',
  'merchant_not_found',
  'tool_moved',
] as const;
export type KnownRefusal = (typeof KNOWN_REFUSALS)[number];
