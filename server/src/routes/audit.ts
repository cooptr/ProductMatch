import type { AuditResult, PageProduct, RuleProfile } from '@product-recommender/shared';
import { Hono } from 'hono';
import { startClaimCheck } from '../services/axioms-client.js';
import { evaluateIngredientsAgainstProfile, parseInciList } from '../services/inci-parser.js';

export const auditRoute = new Hono();

/** Audit a product page against the user's RuleProfile and optionally start an async claim check. */
auditRoute.post('/audit', async (c) => {
  const body = await c.req.json<{
    product?: PageProduct;
    profile?: RuleProfile;
    claimToVerify?: string;
  }>();

  if (!body.product || !body.profile) {
    return c.json({ error: 'Both product and profile are required.' }, 400);
  }

  const parsedIngredients = parseInciList(body.product.inciRaw);
  const findings = evaluateIngredientsAgainstProfile(parsedIngredients, body.profile);

  let checkId: string | undefined;
  if (body.claimToVerify?.trim()) {
    const claimWithUrl = `${body.claimToVerify.trim()} (${body.product.url})`;
    const started = await startClaimCheck(claimWithUrl, body.profile.category);
    checkId = started.checkId;
  }

  const result: AuditResult = {
    product: body.product,
    parsedIngredients,
    findings,
    checkId,
  };

  return c.json(result);
});
