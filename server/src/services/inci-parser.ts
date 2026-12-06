import type { AuditFinding, RuleProfile } from '@product-recommender/shared';

const FRAGRANCE_TOKENS = [
  'fragrance',
  'parfum',
  'aroma',
  'linalool',
  'limonene',
  'geraniol',
  'citronellol',
  'eugenol',
];

/** Split and normalize a raw INCI comma-separated string. */
export function parseInciList(inciRaw?: string): string[] {
  if (!inciRaw) return [];
  return inciRaw
    .split(',')
    .map((part) => part.replace(/\([^)]*\)/g, '').trim().toLowerCase())
    .filter(Boolean);
}

function hasAnyToken(ingredients: string[], tokens: string[]): string | undefined {
  return ingredients.find((ing) => tokens.some((tok) => ing.includes(tok)));
}

/**
 * Evaluate a product's parsed INCI list against the user's RuleProfile.
 * Keeps deterministic checks fast and free of LLM calls.
 */
export function evaluateIngredientsAgainstProfile(
  ingredients: string[],
  profile: RuleProfile,
): AuditFinding[] {
  if (ingredients.length === 0) {
    return [
      {
        rule: 'INCI Availability',
        status: 'unknown',
        detail: 'No ingredient list was extracted from this page.',
      },
    ];
  }

  const findings: AuditFinding[] = [];

  if (profile.traits.avoid.some((term) => term.toLowerCase().includes('fragrance'))) {
    const foundFragrance = hasAnyToken(ingredients, FRAGRANCE_TOKENS);
    findings.push(
      foundFragrance
        ? {
            rule: 'Fragrance-Free Preference',
            status: 'fail',
            detail: `Contains "${foundFragrance}".`,
          }
        : {
            rule: 'Fragrance-Free Preference',
            status: 'pass',
            detail: 'No common fragrance or sensitizing aromatic components detected.',
          },
    );
  }

  if (profile.traits.features.length > 0) {
    const matchedFeatures = profile.traits.features.filter((feature) =>
      ingredients.some((ing) => ing.includes(feature.toLowerCase())),
    );
    findings.push({
      rule: 'Preferred Features / Actives Overlap',
      status: matchedFeatures.length > 0 ? 'pass' : 'warn',
      detail:
        matchedFeatures.length > 0
          ? `Matches: ${matchedFeatures.join(', ')}.`
          : `None of your target features (${profile.traits.features.join(', ')}) appeared in the extracted list.`,
    });
  }

  const hasCeramide = Boolean(hasAnyToken(ingredients, ['ceramide']));
  const hasCholesterol = Boolean(hasAnyToken(ingredients, ['cholesterol']));
  if (hasCeramide) {
    findings.push({
      rule: 'Barrier Lipid Pairing',
      status: hasCholesterol ? 'pass' : 'warn',
      detail: hasCholesterol
        ? 'Ceramides are paired with cholesterol for physiological barrier repair.'
        : 'Contains ceramides, but cholesterol was not spotted in the INCI list.',
    });
  }

  return findings;
}
