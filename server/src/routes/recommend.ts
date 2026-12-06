import type { RecommendResponse, RuleProfile } from '@product-recommender/shared';
import { Hono } from 'hono';
import { rankSearchResultsWithRules } from '../services/llm.js';
import { searchWebProducts } from '../services/web-search.js';

export const recommendRoute = new Hono();

/** Find live products on the web matching the user's RuleProfile. */
recommendRoute.post('/recommend', async (c) => {
  const body = await c.req.json<{ profile?: RuleProfile; goal?: string }>();
  if (!body.profile) {
    return c.json({ error: 'RuleProfile is required.' }, 400);
  }

  const queryParts = [
    ...body.profile.traits.avoid.map((a) => `${a} free`),
    ...body.profile.traits.goals,
    ...body.profile.traits.features,
    body.goal ?? body.profile.category,
  ];
  const querySummary = queryParts.filter(Boolean).join(' ');

  const snippets = await searchWebProducts(querySummary);
  const recommendations = await rankSearchResultsWithRules(snippets, body.profile);

  const response: RecommendResponse = {
    recommendations,
    querySummary,
  };

  return c.json(response);
});
