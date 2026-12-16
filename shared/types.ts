/**
 * Shared domain models exchanged between the MV3 extension and the backend API.
 *
 * Provenance rule: anything shown to the user carries who produced it (LLM, web search,
 * Axioms.ai, SimplyCodes), when, and whether it came from mock fixtures.
 */

// ---------------------------------------------------------------------------
// Favorites
// ---------------------------------------------------------------------------

export interface LikedItem {
  id: string;
  name: string;
  url?: string;
  /** Ingredient / spec text captured from the product page, if any. */
  inciText?: string;
  notes?: string;
  addedAt?: string;
}

/** A named list of favorites ("Me", "Mom", "Sam's gift"), each with its own traits. */
export interface FavoriteList {
  id: string;
  name: string;
  items: LikedItem[];
  /** Traits + truths built from `items`. Cleared whenever the items change. */
  profile: RuleProfile | null;
  /** Last match run for this list, kept so switching lists does not lose results. */
  lastResults: RecommendResponse | null;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Provenance
// ---------------------------------------------------------------------------

export type Producer = 'llm' | 'web_search' | 'axioms' | 'simplycodes';

export interface Provenance {
  producer: Producer;
  /** Human label, e.g. "Gemini (gemini-3.8-flash)", "Axioms.ai", "SimplyCodes". */
  by: string;
  /** ISO timestamp of when the producer answered (or the verifier's own date when it gives one). */
  at: string;
  /** True when this came from fixture data (MOCK_MODE). Never true in live mode. */
  mock: boolean;
}

/** A failure from an upstream service, expressed as an honest state rather than a crash. */
export interface UpstreamIssue {
  code:
    | 'developer_access_required'
    | 'invalid_token'
    | 'insufficient_scope'
    | 'access_pending'
    | 'rate_capped'
    | 'rate_limited'
    | 'merchant_not_found'
    | 'tool_moved'
    | 'not_covered'
    | 'upstream_error'
    | 'not_configured';
  message: string;
  /** Seconds to wait (rate_limited). */
  retryAfterSec?: number;
  /** When a daily cap resets (rate_capped). */
  resetsAt?: string;
  applyUrl?: string;
  service: 'axioms' | 'simplycodes' | 'llm' | 'web_search';
}

// ---------------------------------------------------------------------------
// Step 2: traits (LLM)
// ---------------------------------------------------------------------------

export interface ExtractedTraits {
  /** Category slug to consult Axioms with, e.g. "skincare-actives", "mattresses". */
  category: string;
  /** One-sentence description of what the liked items have in common. */
  summary: string;
  avoid: string[];
  goals: string[];
  features: string[];
  provenance: Provenance;
}

// ---------------------------------------------------------------------------
// Step 3: truths (axioms_consult / axioms_ground)
// ---------------------------------------------------------------------------

export interface AxiomsLaw {
  id: string;
  tier: 'forged' | 'probable' | string;
  layer: string;
  text: string;
}

export interface AxiomsGate {
  id: string;
  tier: 'forged' | 'probable' | string;
  text: string;
}

export interface TruthPack {
  status: 'ok' | 'not_covered' | 'refused' | 'unavailable';
  /** Category slug Axioms resolved to (may differ from the LLM's guess). */
  category: string | null;
  packId: string | null;
  generatedAt: string | null;
  laws: AxiomsLaw[];
  gates: AxiomsGate[];
  matchedTerms: string[];
  /** Open axes the shelf does not address. */
  unaddressedTerms: string[];
  /** Axioms asked for live facts (price, stock, recalls). */
  liveLookup: boolean;
  /** Which tool produced the laws. */
  tool: 'axioms_consult' | 'axioms_ground' | null;
  reason?: string;
  issue?: UpstreamIssue;
  provenance: Provenance;
}

export interface RuleProfile {
  traits: ExtractedTraits;
  truths: TruthPack;
  /** The question sent to axioms_consult (kept so the user can see it). */
  question: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Step 5: verification (axioms_check, SimplyCodes)
// ---------------------------------------------------------------------------

export type ClaimGradeState =
  | 'verified'
  | 'failed_check'
  | 'not_checkable'
  | 'checked_not_settled'
  | 'not_covered';

/** Overall state of one claim check, including non-grade states. */
export type ClaimCheckStatus =
  | ClaimGradeState
  | 'pending'
  | 'check_failed'
  | 'budget_deferred'
  | 'refused'
  | 'unavailable'
  | 'skipped';

export interface ClaimCheck {
  claim: string;
  status: ClaimCheckStatus;
  checkId: string | null;
  retryAfterMs?: number;
  plainTruth?: string | null;
  tier?: string | null;
  condition?: string | null;
  qualifier?: string | null;
  whatWouldChange?: string | null;
  reason?: string | null;
  gradedAt?: string | null;
  issue?: UpstreamIssue;
  provenance: Provenance;
}

export type SimplyCodesVerdict = 'VERIFIED_OK' | 'CONFIDENT_NO' | 'UNTESTED' | 'WITHHELD';

export interface MerchantCheck {
  /** The identifier we sent (exact host from the product URL, minus a leading "www."). */
  merchant: string;
  status: 'ok' | 'not_found' | 'unavailable';
  name?: string;
  verdict?: SimplyCodesVerdict;
  testedCount?: number | null;
  workingCount?: number | null;
  workingRate?: number | null;
  lastVerifiedAt?: string | null;
  freshness?: 'measured' | 'unmeasured' | 'stale';
  capsule?: string;
  caveats?: string[];
  issue?: UpstreamIssue;
  provenance: Provenance;
}

/** A promo offer as we show it: reveal-only, never the raw code. */
export interface RevealOffer {
  title: string | null;
  codeRef: string | null;
  status: 'green' | 'yellow' | 'red' | 'untested';
  verified: boolean;
  percentOff?: number;
  amountOff?: number;
  minimumSpendCents?: number;
  lastVerifiedAt?: string | null;
  endsOn?: string;
  revealUrl?: string;
  storeUrl: string;
}

export interface DealsResult {
  merchant: string;
  status: 'ok' | 'not_found' | 'unavailable';
  merchantName?: string;
  verdict?: SimplyCodesVerdict;
  capsule?: string;
  caveats?: string[];
  verifiedAt?: string | null;
  offers: RevealOffer[];
  issue?: UpstreamIssue;
  provenance: Provenance;
}

// ---------------------------------------------------------------------------
// Steps 4 + 6: candidates and results
// ---------------------------------------------------------------------------

export interface SearchHit {
  title: string;
  url: string;
  snippet: string;
}

export interface Candidate {
  id: string;
  name: string;
  brand?: string;
  /** Always one of the URLs the web search returned; never written by the LLM. */
  url: string;
  sourceTitle: string;
  sourceSnippet: string;
  /** Why the LLM thinks it fits. Unverified by definition. */
  fitReasons: string[];
  claims: ClaimCheck[];
  merchant: MerchantCheck | null;
  /** Counts of claim states, for a quick summary badge. */
  verifiedCount: number;
  provenance: Provenance;
}

export interface RecommendResponse {
  query: string;
  candidates: Candidate[];
  /** Search results the LLM did not turn into candidates, for transparency. */
  droppedCount: number;
  issues: UpstreamIssue[];
  mock: boolean;
  generatedAt: string;
}

// ---------------------------------------------------------------------------
// Page audit
// ---------------------------------------------------------------------------

export interface PageProduct {
  url: string;
  title: string;
  brand?: string;
  price?: string;
  inciRaw?: string;
  claims: string[];
}

export type AuditStatus = 'pass' | 'warn' | 'fail' | 'unknown';

export interface AuditFinding {
  rule: string;
  status: AuditStatus;
  detail: string;
}

export interface AuditResult {
  product: PageProduct;
  parsedIngredients: string[];
  findings: AuditFinding[];
  claimChecks: ClaimCheck[];
  merchant: MerchantCheck | null;
  mock: boolean;
}

// ---------------------------------------------------------------------------
// Service info
// ---------------------------------------------------------------------------

export interface ServerInfo {
  ok: true;
  mode: 'live' | 'mock';
  version: string;
  llm: string;
  search: string;
}
