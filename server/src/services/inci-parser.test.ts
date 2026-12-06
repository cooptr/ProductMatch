import type { RuleProfile } from '@product-recommender/shared';
import { describe, expect, it } from 'vitest';
import { evaluateIngredientsAgainstProfile, parseInciList } from './inci-parser.js';

const sampleProfile: RuleProfile = {
  category: 'skincare-actives',
  traits: {
    category: 'skincare-actives',
    avoid: ['fragrance'],
    goals: ['barrier repair', 'brightening'],
    features: ['ceramide', 'niacinamide', 'tranexamic acid'],
  },
  laws: [],
  matchedTerms: [],
  unaddressedTerms: [],
  updatedAt: '2026-12-06T00:00:00.000Z',
};

describe('inci-parser', () => {
  it('flags fragrance and verifies ceramide + cholesterol pairing', () => {
    const parsed = parseInciList('Water, Glycerin, Ceramide NP, Cholesterol, Fragrance');
    const findings = evaluateIngredientsAgainstProfile(parsed, sampleProfile);

    expect(findings.find((f) => f.rule === 'Fragrance-Free Preference')?.status).toBe('fail');
    expect(findings.find((f) => f.rule === 'Barrier Lipid Pairing')?.status).toBe('pass');
  });
});
