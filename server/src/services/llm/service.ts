import type { ExtractedTraits, LikedItem, SearchHit, TruthPack } from '@product-recommender/shared';
import type { JsonModel, MiniSchema } from './json-model.js';

export type TraitsDraft = Omit<ExtractedTraits, 'provenance'>;

/** What the LLM proposes for one search hit. The URL is taken from the hit, never from the LLM. */
export interface CandidateDraft {
  hitIndex: number;
  name: string;
  brand: string;
  pageKind: 'product_page' | 'article' | 'other';
  fitReasons: string[];
  /** Atomic factual claims the source makes about the product, to grade with axioms_check. */
  claims: string[];
}

/** Steps 2 and 4b of the pipeline. */
export interface LlmService {
  readonly label: string;
  readonly mock: boolean;
  extractTraits(items: LikedItem[]): Promise<TraitsDraft>;
  buildSearchQuery(traits: TraitsDraft, truths: TruthPack): Promise<string>;
  pickCandidates(input: {
    traits: TraitsDraft;
    truths: TruthPack;
    hits: SearchHit[];
    max: number;
    maxClaims: number;
  }): Promise<CandidateDraft[]>;
}

// ---------------------------------------------------------------------------
// Schemas + prompts
// ---------------------------------------------------------------------------

const strArray = (description: string): MiniSchema => ({ type: 'array', items: { type: 'string' }, description });

const TRAITS_SCHEMA: MiniSchema = {
  type: 'object',
  properties: {
    category: {
      type: 'string',
      description: 'Lowercase hyphenated shopping-category slug, e.g. skincare-actives, mattresses, headphones.',
    },
    summary: { type: 'string', description: 'One sentence: what these items have in common. No personal details.' },
    avoid: strArray('Ingredients, materials or properties the items consistently avoid.'),
    goals: strArray('What the items are for (outcomes the person wants).'),
    features: strArray('Concrete shared features, specs or ingredients.'),
  },
};

const QUERY_SCHEMA: MiniSchema = {
  type: 'object',
  properties: { query: { type: 'string', description: 'One web search query, under 200 characters.' } },
};

const CANDIDATES_SCHEMA: MiniSchema = {
  type: 'object',
  properties: {
    candidates: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          hitIndex: { type: 'integer', description: 'Index [n] of the search result this product comes from.' },
          name: { type: 'string' },
          brand: { type: 'string', description: 'Empty string if the result does not name one.' },
          pageKind: { type: 'string', enum: ['product_page', 'article', 'other'] },
          fitReasons: strArray('Short reasons it fits the traits, each grounded in the result text.'),
          claims: strArray('Atomic factual claims the result text makes about this product.'),
        },
      },
    },
  },
};

const SYSTEM = [
  'You are the analysis step of a shopping assistant with a strict honesty rule:',
  'never invent facts, prices, savings, ratings or URLs. Use only the text you are given.',
  'Never include names or personal details of the shopper or gift recipient in your output.',
  'Answer with JSON matching the schema.',
].join(' ');

function clip(s: string | undefined, n: number): string {
  return (s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
}

export function traitsPrompt(items: LikedItem[]): string {
  const lines = items.slice(0, 25).map((item, i) =>
    [
      `[${i + 1}] ${clip(item.name, 200)}`,
      item.url ? `    url: ${clip(item.url, 300)}` : '',
      item.notes ? `    notes: ${clip(item.notes, 300)}` : '',
      item.inciText ? `    ingredients/specs: ${clip(item.inciText, 1200)}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
  );
  return [
    'These are products one person enjoyed. Find the traits they share so we can find similar products.',
    'If the items span several categories, use the category most of them share.',
    '',
    ...lines,
  ].join('\n');
}

function truthsBlock(truths: TruthPack): string {
  if (truths.status !== 'ok' || truths.laws.length === 0) return 'Category truths: none available.';
  return [
    `Category truths from Axioms.ai (${truths.category}):`,
    ...truths.laws.map((l) => `- ${clip(l.text, 300)}`),
    ...truths.gates.map((g) => `- Rule-out test: ${clip(g.text, 300)}`),
  ].join('\n');
}

function traitsBlock(t: TraitsDraft): string {
  return [
    `Category: ${t.category}`,
    `Summary: ${t.summary}`,
    `Avoid: ${t.avoid.join(', ') || 'none'}`,
    `Goals: ${t.goals.join(', ') || 'none'}`,
    `Features: ${t.features.join(', ') || 'none'}`,
  ].join('\n');
}

export function queryPrompt(traits: TraitsDraft, truths: TruthPack): string {
  return [
    'Write one web search query that finds specific products (not brands in general) a shopper with these traits would like.',
    'Use the category truths to pick the attributes that actually matter. Plain keywords, no site: operators.',
    '',
    traitsBlock(traits),
    '',
    truthsBlock(truths),
  ].join('\n');
}

export function candidatesPrompt(input: { traits: TraitsDraft; truths: TruthPack; hits: SearchHit[]; max: number; maxClaims: number }): string {
  return [
    `Pick up to ${input.max} distinct, specific products from the search results below that fit the shopper's traits.`,
    'Skip results that do not name a specific product. Skip anything that conflicts with "Avoid" or a rule-out test.',
    'pageKind: product_page if the URL looks like a store or brand page selling the product, article for reviews/lists, else other.',
    'fitReasons: at most 3, each tied to words in that result. Do not claim anything the result does not say.',
    `claims: up to ${input.maxClaims} short, atomic, checkable statements the result makes about the product that matter for the traits`,
    '(e.g. "<product> is fragrance-free"). Name the product in each claim. Do not restate general category truths.',
    '',
    traitsBlock(input.traits),
    '',
    truthsBlock(input.truths),
    '',
    'Search results:',
    ...input.hits.map((h, i) => `[${i}] ${clip(h.title, 200)}\n    ${clip(h.url, 300)}\n    ${clip(h.snippet, 700)}`),
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Output validation: the model's JSON is untrusted.
// ---------------------------------------------------------------------------

function strings(value: unknown, max: number, len = 200): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const v of value) {
    if (typeof v !== 'string') continue;
    const s = clip(v, len);
    if (s && !out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

export function sanitizeTraits(raw: unknown): TraitsDraft {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const category =
    clip(typeof r.category === 'string' ? r.category : '', 80)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'general';
  return {
    category,
    summary: clip(typeof r.summary === 'string' ? r.summary : '', 200),
    avoid: strings(r.avoid, 8, 60),
    goals: strings(r.goals, 8, 60),
    features: strings(r.features, 10, 60),
  };
}

export function sanitizeCandidates(raw: unknown, hitCount: number, max: number, maxClaims: number): CandidateDraft[] {
  const list = (raw && typeof raw === 'object' ? (raw as { candidates?: unknown }).candidates : undefined) ?? [];
  if (!Array.isArray(list)) return [];
  const seen = new Set<number>();
  const out: CandidateDraft[] = [];
  for (const c of list) {
    if (!c || typeof c !== 'object') continue;
    const r = c as Record<string, unknown>;
    const idx = Number(r.hitIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx >= hitCount || seen.has(idx)) continue;
    const name = clip(typeof r.name === 'string' ? r.name : '', 160);
    if (!name) continue;
    seen.add(idx);
    const kind = r.pageKind === 'product_page' || r.pageKind === 'article' ? r.pageKind : 'other';
    out.push({
      hitIndex: idx,
      name,
      brand: clip(typeof r.brand === 'string' ? r.brand : '', 80),
      pageKind: kind,
      fitReasons: strings(r.fitReasons, 3, 200),
      claims: strings(r.claims, maxClaims, 300),
    });
    if (out.length >= max) break;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Live implementation
// ---------------------------------------------------------------------------

export class LiveLlmService implements LlmService {
  readonly mock = false;
  readonly label: string;

  constructor(private readonly model: JsonModel) {
    this.label = model.label;
  }

  async extractTraits(items: LikedItem[]): Promise<TraitsDraft> {
    const raw = await this.model.generateJson({ system: SYSTEM, prompt: traitsPrompt(items), schemaName: 'traits', schema: TRAITS_SCHEMA });
    return sanitizeTraits(raw);
  }

  async buildSearchQuery(traits: TraitsDraft, truths: TruthPack): Promise<string> {
    const raw = (await this.model.generateJson({
      system: SYSTEM,
      prompt: queryPrompt(traits, truths),
      schemaName: 'query',
      schema: QUERY_SCHEMA,
    })) as { query?: unknown };
    const q = clip(typeof raw?.query === 'string' ? raw.query : '', 200);
    return q || fallbackQuery(traits);
  }

  async pickCandidates(input: { traits: TraitsDraft; truths: TruthPack; hits: SearchHit[]; max: number; maxClaims: number }): Promise<CandidateDraft[]> {
    if (input.hits.length === 0) return [];
    const raw = await this.model.generateJson({
      system: SYSTEM,
      prompt: candidatesPrompt(input),
      schemaName: 'candidates',
      schema: CANDIDATES_SCHEMA,
    });
    return sanitizeCandidates(raw, input.hits.length, input.max, input.maxClaims);
  }
}

/** Deterministic query from traits, used when the LLM returns nothing usable. */
export function fallbackQuery(traits: TraitsDraft): string {
  return [
    ...traits.features.slice(0, 3),
    ...traits.goals.slice(0, 2),
    ...traits.avoid.slice(0, 2).map((a) => `${a}-free`),
    traits.category.replace(/-/g, ' '),
  ]
    .join(' ')
    .slice(0, 200);
}
