import type { AuditResult, ServerInfo } from '@product-recommender/shared';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import type { AppConfig } from './config.js';
import { buildProfile, PipelineError, recommend, verifyClaims } from './pipeline/pipeline.js';
import { merchantFromUrl } from './services/axioms/deals.js';
import { CHECK_ID_PATTERN } from './services/axioms/schemas.js';
import { evaluateIngredientsAgainstProfile, parseInciList } from './services/inci-parser.js';
import { VERSION, type Services } from './services.js';
import { checkItems, checkMerchant, checkProduct, checkProfile } from './validate.js';

export function createApp(config: AppConfig, services: Services): Hono {
  const app = new Hono();

  // --- CORS: exact origins in production; any extension + localhost in development. ---
  const allowOrigin = (origin: string): string | null => {
    if (!origin) return null;
    if (config.corsOrigins.length > 0) return config.corsOrigins.includes(origin) ? origin : null;
    return /^chrome-extension:\/\/[a-p]{32}$/.test(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
      ? origin
      : null;
  };
  app.use(
    '/api/*',
    cors({ origin: (origin) => allowOrigin(origin), allowMethods: ['GET', 'POST', 'OPTIONS'], allowHeaders: ['Content-Type'], maxAge: 600 }),
  );
  app.use('/api/*', bodyLimit({ maxSize: 200 * 1024, onError: (c) => c.json({ error: 'Request body too large.' }, 413) }));

  // --- Simple per-IP rate limit on the endpoints that spend upstream quota. ---
  const hits = new Map<string, { windowStart: number; count: number }>();
  app.use('/api/*', async (c, next) => {
    if (c.req.method !== 'POST' || config.rateLimitPerMinute === 0) return next();
    const ip = clientIp(c);
    const now = Date.now();
    const entry = hits.get(ip);
    if (!entry || now - entry.windowStart > 60_000) {
      hits.set(ip, { windowStart: now, count: 1 });
      if (hits.size > 10_000) hits.clear();
      return next();
    }
    if (++entry.count > config.rateLimitPerMinute) {
      c.header('Retry-After', String(Math.ceil((entry.windowStart + 60_000 - now) / 1000)));
      return c.json({ error: 'Too many requests; slow down.' }, 429);
    }
    return next();
  });

  // --- Health / info ---
  const info = (): ServerInfo => ({
    ok: true,
    mode: services.mode,
    version: VERSION,
    llm: services.llm.label,
    search: services.search.label,
  });
  app.get('/health', (c) => c.json(info()));
  app.get('/api/info', (c) => c.json(info()));

  // --- Steps 2 + 3: traits + truths ---
  app.post('/api/rules', async (c) => {
    const items = checkItems(await readJson(c));
    if (!items.ok) return c.json({ error: items.error }, 400);
    return c.json(await buildProfile(services, items.value));
  });

  // --- Steps 4 + 5 + 6: search, candidates, verification ---
  app.post('/api/recommend', async (c) => {
    const body = (await readJson(c)) as { profile?: unknown; goal?: unknown } | null;
    const profile = checkProfile(body?.profile);
    if (!profile.ok) return c.json({ error: profile.error }, 400);
    const goal = typeof body?.goal === 'string' ? body.goal.slice(0, 120) : undefined;
    return c.json(await recommend(services, profile.value, goal));
  });

  // --- Poll a pending axioms_check ---
  app.get('/api/check/:id', async (c) => {
    const checkId = c.req.param('id');
    if (!CHECK_ID_PATTERN.test(checkId)) return c.json({ error: 'Invalid check id.' }, 400);
    const claim = (c.req.query('claim') ?? '').slice(0, 6000);
    return c.json(await services.truth.pollCheck(checkId, claim));
  });

  // --- Reveal-only deals for one named merchant (counts toward the daily promo cap) ---
  app.post('/api/deals', async (c) => {
    const body = (await readJson(c)) as { merchant?: unknown } | null;
    const merchant = checkMerchant(body?.merchant);
    if (!merchant.ok) return c.json({ error: merchant.error }, 400);
    return c.json(await services.deals.merchantCodes(merchant.value, 5));
  });

  // --- Audit the page the user is on ---
  app.post('/api/audit', async (c) => {
    const body = (await readJson(c)) as { product?: unknown; profile?: unknown; claim?: unknown } | null;
    const product = checkProduct(body?.product);
    if (!product.ok) return c.json({ error: product.error }, 400);
    const profile = checkProfile(body?.profile);
    if (!profile.ok) return c.json({ error: profile.error }, 400);
    const claim = typeof body?.claim === 'string' ? body.claim.trim().slice(0, 1000) : '';

    const parsedIngredients = parseInciList(product.value.inciRaw);
    const findings = evaluateIngredientsAgainstProfile(parsedIngredients, profile.value);
    // The user's claim is checked as text. Axioms answers not_covered for bare URLs (spec index unbuilt).
    const claimChecks = claim
      ? await verifyClaims(services, [claim], profile.value.truths.category ?? profile.value.traits.category)
      : [];
    const merchantId = merchantFromUrl(product.value.url);
    const merchant = merchantId ? await services.deals.merchantVerification(merchantId) : null;

    const result: AuditResult = {
      product: product.value,
      parsedIngredients,
      findings,
      claimChecks,
      merchant,
      mock: services.mode === 'mock',
    };
    return c.json(result);
  });

  app.notFound((c) => c.json({ error: 'Not found.' }, 404));
  app.onError((err, c) => {
    if (err instanceof PipelineError) return c.json({ error: err.message, step: err.step }, 502);
    if (err instanceof BadJson) return c.json({ error: 'Body must be JSON.' }, 400);
    console.error('[productmatch] unhandled error', err);
    return c.json({ error: 'Internal error.' }, 500);
  });

  return app;
}

class BadJson extends Error {}

async function readJson(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new BadJson();
  }
}

function clientIp(c: Context): string {
  // Behind Cloud Run / a proxy the client is the first X-Forwarded-For hop.
  const fwd = c.req.header('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim();
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  return env?.incoming?.socket?.remoteAddress ?? 'unknown';
}
