import type { LikedItem, RuleProfile } from '@product-recommender/shared';
import { Hono } from 'hono';
import { consultAxioms } from '../services/axioms-client.js';
import { extractTraitsFromLikedItems } from '../services/llm.js';

export const rulesRoute = new Hono();

/** Build a RuleProfile from the user's liked products via LLM trait extraction + axioms_consult. */
rulesRoute.post('/rules', async (c) => {
  const body = await c.req.json<{ items?: LikedItem[] }>();
  const items = body.items ?? [];
  if (items.length === 0) {
    return c.json({ error: 'Provide at least one liked item.' }, 400);
  }

  const traits = await extractTraitsFromLikedItems(items);
  const questionTerms = [
    ...traits.avoid.map((t) => `no-${t}`),
    ...traits.goals,
    ...traits.features,
  ].join(' ');

  const consult = await consultAxioms(traits.category, questionTerms);

  const profile: RuleProfile = {
    category: consult.category,
    traits,
    laws: consult.laws,
    matchedTerms: consult.matchedTerms,
    unaddressedTerms: consult.unaddressedTerms,
    updatedAt: new Date().toISOString(),
  };

  return c.json(profile);
});
