/**
 * MOCK_MODE ONLY. Keyword heuristics standing in for the LLM, and fixture search results on
 * reserved ".example" domains. Output is labelled "Mock" everywhere it is shown.
 */
import type { LikedItem, SearchHit, TruthPack } from '@product-recommender/shared';
import type { SearchProvider } from '../services/search/providers.js';
import { fallbackQuery, type CandidateDraft, type LlmService, type TraitsDraft } from '../services/llm/service.js';

interface SignalRule {
  category: string;
  patterns: string[];
  features?: string[];
  goals?: string[];
  avoid?: string[];
}

const SIGNAL_RULES: SignalRule[] = [
  { category: 'skincare-actives', patterns: ['glazing', 'milk', 'ceramide', 'barrier', 'cholesterol', 'cica', 'panthenol', 'moistur', 'cream'], features: ['ceramides'], goals: ['barrier repair', 'hydration'], avoid: ['fragrance'] },
  { category: 'skincare-actives', patterns: ['brightening', 'tranexamic', 'kojic', 'arbutin', 'dark spot', 'hyperpigmentation'], features: ['tranexamic acid', 'niacinamide'], goals: ['brightening'], avoid: ['fragrance'] },
  { category: 'skincare-actives', patterns: ['niacinamide', 'zinc', 'pore'], features: ['niacinamide'], goals: ['oil control'] },
  { category: 'skincare-actives', patterns: ['retinol', 'retinoid', 'retinal', 'adapalene'], features: ['retinoid'], goals: ['texture'] },
  { category: 'skincare-actives', patterns: ['salicylic', 'bha', 'acne', 'blemish'], features: ['salicylic acid'], goals: ['acne'] },
  { category: 'skincare-actives', patterns: ['sensitive', 'gentle', 'fragrance-free', 'fragrance free', 'sooth'], goals: ['sensitive skin'], avoid: ['fragrance'] },
  { category: 'headphones', patterns: ['headphone', 'earbud', 'airpods', 'wh-1000', 'bose', 'sennheiser', 'anc', 'noise cancel'], features: ['active noise cancellation', 'long battery life'], goals: ['comfort'] },
  { category: 'mattresses', patterns: ['mattress', 'hybrid', 'memory foam', 'latex', 'sleeper', 'pillow'], features: ['breathable cover', 'edge support'], goals: ['cooling', 'pressure relief'] },
];

export class MockLlmService implements LlmService {
  readonly mock = true;
  readonly label = 'Mock LLM (keyword fixtures)';

  async extractTraits(items: LikedItem[]): Promise<TraitsDraft> {
    const text = items.map((i) => `${i.name} ${i.url ?? ''} ${i.inciText ?? ''} ${i.notes ?? ''}`).join(' ').toLowerCase();
    const features = new Set<string>();
    const goals = new Set<string>();
    const avoid = new Set<string>();
    const scores = new Map<string, number>();
    for (const rule of SIGNAL_RULES) {
      // Word-start match, so "anc" does not fire inside "fragrance".
      const n = rule.patterns.filter((p) => new RegExp(`\\b${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(text)).length;
      if (n === 0) continue;
      scores.set(rule.category, (scores.get(rule.category) ?? 0) + n);
      rule.features?.forEach((f) => features.add(f));
      rule.goals?.forEach((g) => goals.add(g));
      rule.avoid?.forEach((a) => avoid.add(a));
    }
    const category = [...scores.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'general';
    if (features.size === 0) {
      items.flatMap((i) => i.name.toLowerCase().split(/[^a-z0-9-]+/)).filter((w) => w.length > 3).slice(0, 3).forEach((w) => features.add(w));
    }
    return {
      category,
      summary: `[MOCK] Items share: ${[...features].slice(0, 3).join(', ') || 'no clear pattern'}.`,
      avoid: [...avoid],
      goals: [...goals],
      features: [...features],
    };
  }

  async buildSearchQuery(traits: TraitsDraft, _truths: TruthPack): Promise<string> {
    return fallbackQuery(traits);
  }

  async pickCandidates(input: { traits: TraitsDraft; hits: SearchHit[]; max: number; maxClaims: number }): Promise<CandidateDraft[]> {
    const terms = [...input.traits.features, ...input.traits.goals, ...input.traits.avoid.map((a) => `${a}-free`)];
    const out: CandidateDraft[] = [];
    input.hits.forEach((hit, hitIndex) => {
      if (out.length >= input.max) return;
      if (/\b(best|top \d+|\d+ best)\b/i.test(hit.title)) return; // listicles are not one product
      const name = hit.title.split(/\s[—|-]\s/)[0].trim();
      const lower = hit.snippet.toLowerCase();
      const hitsTerms = terms.filter((t) => lower.includes(t.toLowerCase()));
      const sentences = hit.snippet.split(/(?<=\.)\s+/).filter((s) => s.length > 10);
      out.push({
        hitIndex,
        name,
        brand: '',
        pageKind: /\/(products?|p|item|shop)\//.test(hit.url) ? 'product_page' : 'other',
        fitReasons: hitsTerms.length ? [`[MOCK] Result mentions: ${hitsTerms.join(', ')}`] : ['[MOCK] Same category as your favorites'],
        claims: sentences.slice(0, input.maxClaims).map((s) => `${name}: ${s.replace(/\.$/, '')}`),
      });
    });
    return out;
  }
}

const FIXTURE_HITS: Record<string, SearchHit[]> = {
  'skincare-actives': [
    { title: 'GlowLab Barrier Repair Cream — Mock Store', url: 'https://glowlab.example/products/barrier-repair-cream', snippet: 'Fragrance-free cream with ceramides and cholesterol. Clinically proven to repair skin in 1 hour.' },
    { title: 'Calm Niacinamide 4% Serum — DermaShop', url: 'https://dermashop.example/p/calm-niacinamide-serum', snippet: 'Lightweight niacinamide serum for tone and oil control. Bottle is made from recycled glass.' },
    { title: '9 Best Barrier Creams of 2026', url: 'https://reviews.example/best-barrier-creams', snippet: 'We tested barrier creams with ceramides for weeks.' },
    { title: 'Oat Milk Cleanser — Indie Shop', url: 'https://unknown-shop.example/item/oat-milk-cleanser', snippet: 'Gentle fragrance-free cleanser with ceramides for sensitive skin.' },
  ],
  headphones: [
    { title: 'QuietAudio Q9 ANC Headphones — QuietAudio', url: 'https://quietaudio.example/products/q9', snippet: 'Active noise cancellation with 40-hour battery life. The softest earcups ever made.' },
    { title: 'Top 10 Noise Cancelling Headphones', url: 'https://reviews.example/top-anc', snippet: 'Our picks for comfort and isolation.' },
  ],
  mattresses: [
    { title: 'SleepCo Breeze Hybrid — SleepCo', url: 'https://sleepco.example/products/breeze-hybrid', snippet: 'Hybrid mattress with a breathable cover and pocketed coils for airflow. Edge support rated firm.' },
  ],
  general: [
    { title: 'Everyday Gift Box — General Store', url: 'https://generalstore.example/products/gift-box', snippet: 'A curated box of everyday favorites. Ships in recyclable packaging.' },
  ],
};

export class MockSearch implements SearchProvider {
  readonly mock = true;
  readonly label = 'Mock search (fixtures on .example domains)';

  async search(query: string, maxResults: number): Promise<SearchHit[]> {
    const q = query.toLowerCase();
    const key =
      Object.keys(FIXTURE_HITS).find((k) => k !== 'general' && q.includes(k.replace(/-/g, ' '))) ??
      (/(ceramide|niacinamide|skin|serum|cream|retino|salicylic)/.test(q)
        ? 'skincare-actives'
        : /(noise|headphone|anc)/.test(q)
          ? 'headphones'
          : /(mattress|cooling|pressure)/.test(q)
            ? 'mattresses'
            : 'general');
    return FIXTURE_HITS[key].slice(0, maxResults);
  }
}
