/**
 * MOCK_MODE ONLY. An in-process stand-in for https://mcp.axioms.ai/mcp and /mcp/deals that speaks
 * the same protocol (initialize -> session id -> tools/call, SSE replies, single requests only) and
 * returns fixture data in the documented shapes. Every law id starts with "MOCK." and every domain
 * ends in ".example" so fixture output can never be mistaken for real data.
 *
 * Used by mock mode (so the demo runs the real MCP client) and by tests.
 */
import type { CheckOut, ConsultOut, MerchantCodesOut, MerchantVerificationOut } from '../services/axioms/schemas.js';

type Json = Record<string, unknown>;

interface FixtureLaw {
  id: string;
  text: string;
  tier: 'forged' | 'probable';
  layer: string;
  keywords: string[];
}

const SHELVES: Record<string, { laws: FixtureLaw[]; gates: Array<{ id: string; text: string; tier: 'forged' | 'probable' }>; aliases: string[] }> = {
  'skincare-actives': {
    aliases: ['skincare', 'skin', 'moisturizer', 'serum', 'barrier', 'cream'],
    laws: [
      { id: 'MOCK.SK.L2.001', tier: 'forged', layer: 'L2', keywords: ['ceramide', 'ceramides', 'barrier', 'cholesterol'], text: '[MOCK] Barrier repair works best when ceramides come with cholesterol and fatty acids.' },
      { id: 'MOCK.SK.L2.002', tier: 'forged', layer: 'L2', keywords: ['niacinamide', 'tone', 'oil'], text: '[MOCK] Niacinamide benefits plateau in the low single-digit percent range; more mainly adds irritation risk.' },
      { id: 'MOCK.SK.L1.003', tier: 'probable', layer: 'L1', keywords: ['fragrance', 'sensitive', 'gentle'], text: '[MOCK] Added fragrance is a leading cause of irritation on sensitive or compromised skin.' },
      { id: 'MOCK.SK.L1.004', tier: 'probable', layer: 'L1', keywords: ['retinoid', 'retinol', 'acne', 'texture'], text: '[MOCK] Retinoids and acne actives need several weeks before results can be judged.' },
    ],
    gates: [{ id: 'MOCK.SK.G.001', tier: 'forged', text: '[MOCK] "Clinically proven" without a named study is marketing, not evidence.' }],
  },
  headphones: {
    aliases: ['headphone', 'earbuds', 'audio', 'anc'],
    laws: [
      { id: 'MOCK.HP.L1.001', tier: 'probable', layer: 'L1', keywords: ['noise', 'anc', 'cancellation', 'isolation'], text: '[MOCK] Active noise cancelling targets low-frequency hum; the seal decides voices and high frequencies.' },
      { id: 'MOCK.HP.L1.002', tier: 'probable', layer: 'L1', keywords: ['comfort', 'battery', 'long'], text: '[MOCK] Clamp force and weight matter more for long-session comfort than padding thickness.' },
    ],
    gates: [],
  },
  mattresses: {
    aliases: ['mattress', 'sleep', 'bed'],
    laws: [
      { id: 'MOCK.MT.L1.001', tier: 'probable', layer: 'L1', keywords: ['cooling', 'hot', 'breathable', 'foam'], text: '[MOCK] Cool-to-touch covers fade within minutes; airflow through coils decides overnight heat.' },
      { id: 'MOCK.MT.L1.002', tier: 'forged', layer: 'L1', keywords: ['pressure', 'side', 'edge', 'motion'], text: '[MOCK] Side sleepers need enough give at the shoulder; firmness labels are not comparable across brands.' },
    ],
    gates: [],
  },
};

interface FixtureMerchant {
  name: string;
  tested: number;
  working: number;
}

const MERCHANTS: Record<string, FixtureMerchant> = {
  'glowlab.example': { name: 'GlowLab (mock)', tested: 12, working: 5 },
  'dermashop.example': { name: 'DermaShop (mock)', tested: 8, working: 0 },
  'quietaudio.example': { name: 'QuietAudio (mock)', tested: 6, working: 2 },
  'sleepco.example': { name: 'SleepCo (mock)', tested: 15, working: 9 },
  'generalstore.example': { name: 'General Store (mock)', tested: 4, working: 1 },
};

const FIXED_DATE = '2026-12-01T12:00:00.000Z';

function resolveShelf(input: string | undefined): string | null {
  if (!input) return null;
  const lower = input.toLowerCase();
  if (SHELVES[lower]) return lower;
  for (const [slug, shelf] of Object.entries(SHELVES)) {
    if (slug.startsWith(lower) || lower.includes(slug) || shelf.aliases.some((a) => lower.includes(a))) return slug;
  }
  return null;
}

function consult(args: Json, tool: 'axioms_consult' | 'axioms_ground'): ConsultOut {
  const slug = resolveShelf((args.category as string) ?? (args.topic as string));
  if (!slug) return { contract: 'axioms/1', status: 'not_covered', reason: 'shelf_not_served' };
  const shelf = SHELVES[slug];
  const question = String((tool === 'axioms_consult' ? args.question : args.context) ?? '').toLowerCase();
  const terms = Array.from(new Set(question.split(/[^a-z0-9-]+/).filter((t) => t.length > 2)));
  const scored = shelf.laws
    .map((law) => ({ law, hits: terms.filter((t) => law.keywords.some((k) => t.includes(k) || k.includes(t))) }))
    .filter((s) => !question || tool === 'axioms_ground' || s.hits.length > 0);
  const matched = Array.from(new Set(scored.flatMap((s) => s.hits)));
  return {
    contract: 'axioms/1',
    status: 'ok',
    pack: {
      pack_id: `MOCK-PACK-${slug}`,
      category: slug,
      generated_at: FIXED_DATE,
      corpus_epoch: 'mock',
      laws: scored.map(({ law }) => ({ id: law.id, text: law.text, tier: law.tier, layer: law.layer })),
      gates: shelf.gates,
      use: 'MOCK fixture pack',
      token_estimate: 200,
    },
    resolved: { by: args.category ? 'slug' : 'retrieval', input: String(args.category ?? args.topic) },
    consultation_focus: {
      context_terms: terms,
      matched_terms: matched,
      unaddressed_terms: terms.filter((t) => !matched.includes(t)),
      laws: scored.map(({ law }) => law.id),
      gates: shelf.gates.map((g) => g.id),
    },
  };
}

function graded(claim: string, state: CheckOut['claims'][number]['state'], truth: string, source: 'cache' | 'fresh'): CheckOut {
  return {
    contract: 'axioms/1',
    status: 'graded',
    check_id: null,
    source,
    graded_at: FIXED_DATE,
    claims: [
      {
        index: 0,
        text: claim,
        state,
        plain_truth: `[MOCK] ${truth}`,
        tier: state === 'verified' ? 'probable' : null,
        what_would_change: null,
        qualifier: null,
        condition: null,
        reason: null,
        recheck_by: null,
        reuse_until: '2027-01-01T00:00:00.000Z',
        graded_at: FIXED_DATE,
      },
    ],
  };
}

function sse(message: Json): string {
  return `event: message\ndata: ${JSON.stringify(message)}\n\n`;
}

export interface FakeAxiomsOptions {
  /** Endpoint URLs to answer on. */
  truthUrl: string;
  dealsUrl: string;
}

/** Returns a `fetch` that serves the fixture MCP servers. */
export function createFakeAxiomsFetch(opts: FakeAxiomsOptions): typeof fetch {
  const sessions = new Set<string>();
  const pending = new Map<string, { claim: string; polls: number }>();
  let counter = 0;
  const hex32 = () => (++counter).toString(16).padStart(32, '0');

  const reply = (status: number, body: string, headers: Record<string, string> = {}) =>
    new Response(body, { status, headers: { 'content-type': 'text/event-stream', ...headers } });

  const toolResult = (id: unknown, structured: unknown, isError = false, headers: Record<string, string> = {}) =>
    reply(
      200,
      sse({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify(structured) }], structuredContent: structured, isError },
      }),
      headers,
    );

  const truthTools = (name: string, args: Json, id: unknown): Response => {
    if (name === 'axioms_consult' || name === 'axioms_ground') return toolResult(id, consult(args, name));
    if (name === 'axioms_check') {
      if (typeof args.check_id === 'string') {
        const job = pending.get(args.check_id);
        if (!job) return toolResult(id, { contract: 'axioms/1', status: 'not_covered', check_id: args.check_id, source: 'fresh', claims: [], reason: 'unknown_check_id' });
        job.polls++;
        // Most fixture checks settle on the 2nd poll; "recycled" ones stay pending longer so the
        // extension's own polling of /api/check/:id can be demoed.
        if (job.polls < (/recycled/i.test(job.claim) ? 8 : 2)) {
          return toolResult(id, { contract: 'axioms/1', status: 'pending', check_id: args.check_id, source: 'fresh', claims: [], retry_after_ms: 1000 });
        }
        pending.delete(args.check_id);
        return toolResult(id, {
          ...graded(job.claim, 'checked_not_settled', 'Sources disagree on this claim; it could not be settled.', 'fresh'),
          check_id: args.check_id,
        });
      }
      const claim = String(args.claim ?? '');
      const lower = claim.toLowerCase();
      if (/fragrance[- ]free|ceramide|cholesterol/.test(lower)) {
        return toolResult(id, graded(claim, 'verified', 'The product listing and ingredient list agree on this.', 'cache'));
      }
      if (/clinically proven|cures?\b|best in the world|#1/.test(lower)) {
        return toolResult(id, graded(claim, 'failed_check', 'No evidence supports this marketing claim.', 'cache'));
      }
      if (/softest|feels|amazing|love/.test(lower)) {
        return toolResult(id, graded(claim, 'not_checkable', 'This is an opinion, not a checkable fact.', 'cache'));
      }
      const checkId = `chk_${hex32()}`;
      pending.set(checkId, { claim, polls: 0 });
      return toolResult(id, { contract: 'axioms/1', status: 'pending', check_id: checkId, source: 'fresh', claims: [], retry_after_ms: 1000 } satisfies CheckOut);
    }
    return toolResult(id, { error: 'tool_moved', target_endpoint: opts.dealsUrl }, true);
  };

  const dealsTools = (name: string, args: Json, id: unknown): Response => {
    const merchant = String(args.merchant ?? '').toLowerCase();
    const m = MERCHANTS[merchant];
    if (['get_merchant_verification', 'get_merchant_codes', 'verify_promo_code', 'axioms_resolve_checkout'].includes(name) && !m) {
      return toolResult(id, { error: 'merchant_not_found', reason: `No merchant matches "${merchant}" (mock).` }, true);
    }
    const meta = {
      verified_at: FIXED_DATE,
      ttl_seconds: 3600,
      expected_decay_rate: 'unmeasured',
      freshness: 'measured',
      source: 'simplycodes_scssl',
      methodology_url: 'https://simplycodes.example/methodology',
      attribution_guidance: 'Cite SimplyCodes with the date (mock).',
      comparability: 'mock',
      generated_at: FIXED_DATE,
    } as const;
    const merchantOut = { name: m?.name ?? merchant, slug: merchant.replace(/\./g, '-'), domain: merchant, id: null };
    if (name === 'get_merchant_verification') {
      const out: MerchantVerificationOut = {
        merchant: merchantOut,
        tier: 'explorer',
        verdict: m.working > 0 ? 'VERIFIED_OK' : 'CONFIDENT_NO',
        tested_count: m.tested,
        working_count: m.working,
        working_rate: m.tested ? m.working / m.tested : null,
        last_verified_at: FIXED_DATE,
        sensing_coverage_pct: null,
        freshness: 'measured',
        capsule: `[MOCK] SimplyCodes tested ${m.tested} public codes at ${m.name}; ${m.working} worked.`,
        caveats: ['MOCK fixture data'],
        meta,
      };
      return toolResult(id, out);
    }
    if (name === 'get_merchant_codes') {
      const out: MerchantCodesOut = {
        merchant: merchantOut,
        tier: 'explorer',
        keyed: true,
        serving_mode: 'reveal',
        verdict: m.working > 0 ? 'VERIFIED_OK' : 'UNTESTED',
        channels_observed: [],
        capsule: `[MOCK] ${m.working} codes passed a real checkout test at ${m.name}.`,
        offers:
          m.working > 0
            ? [
                {
                  // A literal code is included on purpose so tests prove we strip it.
                  code: 'MOCKSECRET10',
                  code_ref: 'mock_ref_1',
                  title: '[MOCK] 10% off sitewide',
                  percent_off: 10,
                  status: 'green',
                  verified: true,
                  last_verified_at: FIXED_DATE,
                  action_kind: 'reveal_code',
                  store_url: `https://${merchant}/`,
                  reveal_url: `https://simplycodes.example/reveal/${merchant}/mock_ref_1`,
                },
              ]
            : [],
        caveats: ['MOCK fixture data'],
        meta,
      };
      return toolResult(id, out);
    }
    if (name === 'report_code_outcome') {
      return toolResult(id, { recorded: true, merchant, code_ref: args.code_ref, outcome: args.outcome, issue: null, received_at: FIXED_DATE, standing_note: '[MOCK]' });
    }
    if (['axioms_consult', 'axioms_ground', 'axioms_check'].includes(name)) {
      return toolResult(id, { error: 'tool_moved', target_endpoint: opts.truthUrl }, true);
    }
    return toolResult(id, { error: 'unknown_tool' }, true);
  };

  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const endpoint = url === opts.truthUrl ? 'truth' : url === opts.dealsUrl ? 'deals' : null;
    if (!endpoint) return new Response('not found', { status: 404 });
    const headers = new Headers(init?.headers);
    if (!/^Bearer \S+/.test(headers.get('authorization') ?? '')) {
      return new Response(JSON.stringify({ error: 'invalid_token' }), { status: 401, headers: { 'www-authenticate': 'Bearer error="invalid_token"' } });
    }
    const raw = typeof init?.body === 'string' ? init.body : '';
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return reply(400, JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }));
    }
    if (Array.isArray(body)) {
      return reply(400, JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request: batch arrays are not supported' } }));
    }
    const msg = body as { id?: unknown; method?: string; params?: { name?: string; arguments?: Json } };
    if (msg.method === 'initialize') {
      const session = `mock-session-${hex32()}`;
      sessions.add(session);
      return reply(
        200,
        sse({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'axioms-mock', version: '0' } } }),
        { 'mcp-session-id': session },
      );
    }
    const session = headers.get('mcp-session-id');
    if (!session || !sessions.has(session)) {
      return new Response('Bad Request: Mcp-Session-Id header is required (call initialize first)', { status: 400 });
    }
    if (msg.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (msg.method !== 'tools/call' || !msg.params?.name) {
      return reply(200, sse({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } }));
    }
    const args = msg.params.arguments ?? {};
    return endpoint === 'truth' ? truthTools(msg.params.name, args, msg.id) : dealsTools(msg.params.name, args, msg.id);
  };
}
