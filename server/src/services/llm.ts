import type {
  ExtractedTraits,
  LikedItem,
  ProductRecommendation,
  RuleProfile,
} from '@product-recommender/shared';

interface SignalRule {
  category?: string;
  patterns: string[];
  features?: string[];
  goals?: string[];
  avoid?: string[];
}

const SIGNAL_RULES: SignalRule[] = [
  // Skincare
  {
    category: 'skincare-actives',
    patterns: ['glazing', 'milk', 'ceramide', 'barrier', 'cholesterol', 'beta-glucan', 'cica', 'panthenol'],
    features: ['ceramides', 'beta-glucan', 'panthenol'],
    goals: ['barrier repair', 'hydration'],
    avoid: ['fragrance'],
  },
  {
    category: 'skincare-actives',
    patterns: ['faded', 'brightening', 'tranexamic', 'kojic', 'arbutin', 'dark spot', 'hyperpigmentation', 'under eye'],
    features: ['tranexamic acid', 'niacinamide', 'alpha-arbutin', 'kojic acid'],
    goals: ['brightening', 'hyperpigmentation'],
    avoid: ['fragrance'],
  },
  {
    category: 'skincare-actives',
    patterns: ['niacinamide', 'zinc', 'pore'],
    features: ['niacinamide'],
    goals: ['oil control', 'tone evening'],
  },
  {
    category: 'skincare-actives',
    patterns: ['retinol', 'retinoid', 'retinal', 'adapalene', 'tretinoin'],
    features: ['retinoid'],
    goals: ['cell turnover', 'texture'],
  },
  {
    category: 'skincare-actives',
    patterns: ['salicylic', 'bha', 'acne', 'blemish', 'clarifying'],
    features: ['salicylic acid'],
    goals: ['acne', 'pore clearing'],
  },
  {
    category: 'skincare-actives',
    patterns: ['glycolic', 'lactic', 'mandelic', 'aha', 'exfoliat'],
    features: ['alpha-hydroxy acid'],
    goals: ['exfoliation', 'texture'],
  },
  {
    category: 'skincare-actives',
    patterns: ['vitamin c', 'ascorbic', 'ascorbyl'],
    features: ['vitamin c'],
    goals: ['brightening', 'antioxidant protection'],
  },
  {
    category: 'skincare-actives',
    patterns: ['hyaluronic', 'hyaluronate', 'glycerin', 'hydrat', 'squalane'],
    features: ['hyaluronic acid'],
    goals: ['hydration'],
  },
  {
    category: 'skincare-actives',
    patterns: ['azelaic'],
    features: ['azelaic acid'],
    goals: ['redness', 'hyperpigmentation'],
  },
  {
    category: 'skincare-actives',
    patterns: ['spf', 'sunscreen', 'uv', 'zinc oxide', 'avobenzone'],
    features: ['uv filters'],
    goals: ['sun protection'],
  },
  {
    category: 'skincare-actives',
    patterns: ['cleanser', 'wash', 'cleansing'],
    goals: ['gentle cleansing'],
    avoid: ['harsh sulfates'],
  },
  {
    category: 'skincare-actives',
    patterns: ['sensitive', 'gentle', 'fragrance-free', 'fragrance free', 'calm', 'sooth'],
    goals: ['sensitive skin'],
    avoid: ['fragrance'],
  },
  // Audio / Headphones
  {
    category: 'headphones',
    patterns: ['headphone', 'earbud', 'airpods', 'wh-1000', 'bose', 'sennheiser', 'anc', 'noise cancel'],
    features: ['active noise cancellation', 'multipoint bluetooth', 'long battery life'],
    goals: ['comfort', 'sound clarity'],
  },
  // Mattresses / Sleep
  {
    category: 'mattresses',
    patterns: ['mattress', 'hybrid', 'memory foam', 'latex', 'sleeper', 'tempur', 'purple', 'saatva'],
    features: ['edge support', 'breathable cover', 'motion isolation'],
    goals: ['pressure relief', 'cooling'],
  },
];

function collectUnique(target: Set<string>, values?: string[]): void {
  if (!values) return;
  for (const val of values) target.add(val);
}

/**
 * Extract shared traits, target attributes, and shopping category from the user's liked items.
 * Replace the heuristic fallback below with your Gemini Flash / OpenAI mini / Claude Haiku SDK call.
 */
export async function extractTraitsFromLikedItems(items: LikedItem[]): Promise<ExtractedTraits> {
  if (items.length === 0) {
    return { category: 'general-products', avoid: [], goals: [], features: [] };
  }

  // TODO: Call your configured LLM with a strict JSON schema prompt over `items`.
  const combined = items
    .map((i) => `${i.name} ${i.url ?? ''} ${i.inciText ?? ''} ${i.notes ?? ''}`)
    .join(' ')
    .toLowerCase();

  const features = new Set<string>();
  const goals = new Set<string>();
  const avoid = new Set<string>();
  const categoryScores = new Map<string, number>();

  for (const rule of SIGNAL_RULES) {
    const matchCount = rule.patterns.filter((p) => combined.includes(p)).length;
    if (matchCount > 0) {
      if (rule.category) {
        categoryScores.set(rule.category, (categoryScores.get(rule.category) ?? 0) + matchCount);
      }
      collectUnique(features, rule.features);
      collectUnique(goals, rule.goals);
      collectUnique(avoid, rule.avoid);
    }
  }

  const topCategory =
    Array.from(categoryScores.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'general-products';

  // Check explicit INCI text for fragrance absence or presence on skincare items.
  const hasInci = items.some((i) => Boolean(i.inciText?.trim()));
  if (topCategory === 'skincare-actives' && hasInci && !/\b(fragrance|parfum)\b/i.test(combined)) {
    avoid.add('fragrance');
  }

  if (features.size === 0 && goals.size === 0) {
    const keywords = items
      .flatMap((i) => i.name.toLowerCase().split(/[^a-z0-9-]+/))
      .filter((w) => w.length > 2)
      .slice(0, 4);
    for (const kw of keywords) features.add(kw);
    goals.add('value & reliability');
  }

  return {
    category: topCategory,
    avoid: Array.from(avoid),
    goals: Array.from(goals),
    features: Array.from(features),
  };
}

/** Summarize search snippets into structured ProductRecommendation objects. */
export async function rankSearchResultsWithRules(
  snippets: Array<{ title: string; url: string; snippet: string }>,
  profile: RuleProfile,
): Promise<ProductRecommendation[]> {
  // TODO: Use your LLM to filter and explain how each candidate satisfies `profile`.
  return snippets.slice(0, 5).map((item) => ({
    name: item.title,
    url: item.url,
    matchedRules: profile.traits.features.slice(0, 3),
    notes: item.snippet,
  }));
}
