/** Shared domain models exchanged between the MV3 extension and backend API. */

export interface LikedItem {
  id: string;
  name: string;
  url?: string;
  inciText?: string;
  notes?: string;
}

export interface ExtractedTraits {
  category: string;
  avoid: string[];
  goals: string[];
  features: string[];
}

export interface AxiomsLaw {
  id: string;
  tier: 'forged' | 'probable' | string;
  layer: string;
  title: string;
  summary: string;
}

export interface RuleProfile {
  category: string;
  traits: ExtractedTraits;
  laws: AxiomsLaw[];
  matchedTerms: string[];
  unaddressedTerms: string[];
  updatedAt: string;
}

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
  checkId?: string;
}

export type ClaimGradeState =
  | 'pending'
  | 'verified'
  | 'failed_check'
  | 'not_checkable'
  | 'checked_not_settled'
  | 'not_covered'
  | 'budget_deferred'
  | 'check_failed'
  | 'refused';

export interface CheckStatusResponse {
  checkId: string;
  status: ClaimGradeState;
  retryAfterMs?: number;
  plainTruth?: string;
  condition?: string;
  reason?: string;
}

export interface ProductRecommendation {
  name: string;
  brand?: string;
  price?: string;
  url?: string;
  matchedRules: string[];
  notes: string;
}

export interface RecommendResponse {
  recommendations: ProductRecommendation[];
  querySummary: string;
}
