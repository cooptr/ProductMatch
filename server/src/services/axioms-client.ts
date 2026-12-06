import type { AxiomsLaw, CheckStatusResponse } from '@product-recommender/shared';
import { sharedCache } from '../cache/store.js';

export interface ConsultResult {
  category: string;
  laws: AxiomsLaw[];
  matchedTerms: string[];
  unaddressedTerms: string[];
}

interface LawEntry {
  category: string;
  keywords: string[];
  law: AxiomsLaw;
}

const TRUTH_PACK_TTL_MS = 1000 * 60 * 60 * 6; // 6 hours

const LAWS_BANK: LawEntry[] = [
  {
    category: 'skincare-actives',
    keywords: ['niacinamide', 'hyperpigmentation', 'brightening', 'oil', 'tone', 'barrier'],
    law: {
      id: 'SK.L2.ActBiochem.V03.003',
      tier: 'forged',
      layer: 'L2',
      title: 'Niacinamide saturates at 2-5%',
      summary: '2% reduces sebum/TEWL and 5% targets hyperpigmentation; higher concentrations add irritation risk.',
    },
  },
  {
    category: 'skincare-actives',
    keywords: ['ceramides', 'ceramide', 'barrier', 'hydration', 'cholesterol', 'cleansing', 'sulfates'],
    law: {
      id: 'SLK.L2.BarrierBio.V01.006',
      tier: 'forged',
      layer: 'L2',
      title: 'Biphasic barrier lipid repair clock',
      summary: 'Full de novo lipid repair takes ~72h+ (longer after harsh cleansing) and relies on ceramides, cholesterol, and fatty acids.',
    },
  },
  {
    category: 'skincare-actives',
    keywords: ['kojic', 'arbutin', 'tranexamic', 'brightening', 'hyperpigmentation'],
    law: {
      id: 'SLK.L2.DoseResponse.V01.009',
      tier: 'forged',
      layer: 'L2',
      title: 'Tyrosinase inhibition plateaus at Ki saturation',
      summary: 'Competitive brighteners like kojic acid show diminishing returns above saturation; balanced blends beat extreme single percentages.',
    },
  },
  {
    category: 'skincare-actives',
    keywords: ['vitamin', 'ascorbic', 'alpha-hydroxy', 'exfoliation', 'sensitive', 'fragrance'],
    law: {
      id: 'SLK.L1.3.5',
      tier: 'probable',
      layer: 'L1',
      title: 'Low-pH stinging tracks barrier depletion, not efficacy',
      summary: 'Stinging from low-pH actives (e.g. L-ascorbic acid) reflects acidity on ceramide-depleted skin rather than stronger results.',
    },
  },
  {
    category: 'skincare-actives',
    keywords: ['retinoid', 'retinol', 'acne', 'salicylic', 'cell', 'turnover'],
    law: {
      id: 'SK.L1.M.I',
      tier: 'probable',
      layer: 'L1',
      title: 'Actives require multi-week timelines',
      summary: 'Buyers often judge actives within days even though retinoids and acne treatments take weeks to show full response.',
    },
  },
  {
    category: 'headphones',
    keywords: ['noise', 'anc', 'comfort', 'bluetooth', 'battery', 'sound'],
    law: {
      id: 'HP.L1.ANC.001',
      tier: 'probable',
      layer: 'L1',
      title: 'Passive seal governs high-frequency isolation',
      summary: 'Active noise cancellation targets low-frequency hum; earcup clamp and seal decide voices and higher frequencies.',
    },
  },
  {
    category: 'mattresses',
    keywords: ['cooling', 'pressure', 'motion', 'edge', 'breathable', 'foam'],
    law: {
      id: 'MT.L1.THERM.001',
      tier: 'probable',
      layer: 'L1',
      title: 'Surface phase-change fades; airflow decides heat retention',
      summary: 'Cool-to-the-touch covers equalize in minutes; coil airflow and foam density determine overnight temperature.',
    },
  },
  {
    category: 'general-products',
    keywords: ['value', 'reliability', 'warranty', 'specs'],
    law: {
      id: 'GEN.L1.SPEC.001',
      tier: 'probable',
      layer: 'L1',
      title: 'Verify primary specs over marketing superlatives',
      summary: 'Compare measurable specs, materials, and return policies rather than headline promotional claims.',
    },
  },
];

/**
 * Adapter around the Axioms.ai MCP / API layer.
 * Replace the local Truth Pack matching below with your live MCP client / HTTP transport.
 */
export async function consultAxioms(category: string, question: string): Promise<ConsultResult> {
  const cacheKey = `consult:${category}:${question.toLowerCase()}`;
  const cached = sharedCache.get<ConsultResult>(cacheKey);
  if (cached) return cached;

  // TODO: Wire up live MCP client call to `axioms_consult({ category, question })`.
  const tokens = Array.from(new Set(question.toLowerCase().split(/[\s,]+/).filter(Boolean)));
  const categoryLaws = LAWS_BANK.filter((entry) => entry.category === category);
  const pool = categoryLaws.length > 0 ? categoryLaws : LAWS_BANK;

  const scored = pool
    .map((entry) => {
      const hits = entry.keywords.filter((kw) => tokens.some((t) => t.includes(kw) || kw.includes(t)));
      return { entry, hits };
    })
    .filter((item) => item.hits.length > 0)
    .sort((a, b) => b.hits.length - a.hits.length);

  const selected = (scored.length > 0 ? scored : pool.slice(0, 2).map((entry) => ({ entry, hits: [] }))).slice(0, 4);

  const matchedSet = new Set(selected.flatMap((s) => s.hits));
  const matchedTerms = tokens.filter((t) => Array.from(matchedSet).some((m) => t.includes(m) || m.includes(t)));
  const unaddressedTerms = tokens.filter((t) => !matchedTerms.includes(t));

  const result: ConsultResult = {
    category,
    matchedTerms,
    unaddressedTerms,
    laws: selected.map((s) => s.entry.law),
  };

  sharedCache.set(cacheKey, result, TRUTH_PACK_TTL_MS);
  return result;
}

/**
 * Start an async claim verification job with `axioms_check`.
 * Always include the product's https:// URL inside `claimText` so Axioms can fetch the record.
 */
export async function startClaimCheck(claimText: string, category?: string): Promise<CheckStatusResponse> {
  // TODO: Wire up MCP client call to `axioms_check({ claim: claimText, category })`.
  void claimText;
  void category;
  return {
    checkId: `chk_${crypto.randomUUID().replaceAll('-', '')}`,
    status: 'pending',
    retryAfterMs: 3000,
  };
}

/** Poll an existing `axioms_check` job by its `check_id`. */
export async function pollClaimCheck(checkId: string): Promise<CheckStatusResponse> {
  // TODO: Wire up MCP client call to `axioms_check({ check_id: checkId })`.
  return {
    checkId,
    status: 'not_checkable',
    reason: 'Stub Axioms client is active; connect MCP credentials to enable live claim grading.',
  };
}
