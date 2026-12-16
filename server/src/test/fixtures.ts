import type { ExtractedTraits, RuleProfile, TruthPack } from '@product-recommender/shared';

export function makeTraits(overrides: Partial<ExtractedTraits> = {}): ExtractedTraits {
  return {
    category: 'skincare-actives',
    summary: 'Barrier-repair skincare',
    avoid: ['fragrance'],
    goals: ['barrier repair', 'brightening'],
    features: ['ceramide', 'niacinamide', 'tranexamic acid'],
    provenance: { producer: 'llm', by: 'test', at: '2026-12-06T00:00:00.000Z', mock: true },
    ...overrides,
  };
}

export function makeTruths(overrides: Partial<TruthPack> = {}): TruthPack {
  return {
    status: 'ok',
    category: 'skincare-actives',
    packId: 'MOCK-PACK',
    generatedAt: '2026-12-01T00:00:00.000Z',
    laws: [],
    gates: [],
    matchedTerms: [],
    unaddressedTerms: [],
    liveLookup: false,
    tool: 'axioms_consult',
    provenance: { producer: 'axioms', by: 'Axioms.ai', at: '2026-12-01T00:00:00.000Z', mock: true },
    ...overrides,
  };
}

export function makeProfile(overrides: Partial<RuleProfile> = {}): RuleProfile {
  return {
    traits: makeTraits(),
    truths: makeTruths(),
    question: 'wants barrier repair',
    updatedAt: '2026-12-06T00:00:00.000Z',
    ...overrides,
  };
}
