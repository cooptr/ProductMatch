import { describe, expect, it } from 'vitest';
import { makeProfile } from '../test/fixtures.js';
import { evaluateIngredientsAgainstProfile, parseInciList } from './inci-parser.js';

const sampleProfile = makeProfile();

describe('inci-parser', () => {
  it('flags fragrance and verifies ceramide + cholesterol pairing', () => {
    const parsed = parseInciList('Water, Glycerin, Ceramide NP, Cholesterol, Fragrance');
    const findings = evaluateIngredientsAgainstProfile(parsed, sampleProfile);

    expect(findings.find((f) => f.rule === 'Fragrance-Free Preference')?.status).toBe('fail');
    expect(findings.find((f) => f.rule === 'Barrier Lipid Pairing')?.status).toBe('pass');
  });
});
