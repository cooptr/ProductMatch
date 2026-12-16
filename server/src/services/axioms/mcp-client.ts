import type { UpstreamIssue } from '@product-recommender/shared';
import { KNOWN_REFUSALS, MCP_PROTOCOL_VERSION, type KnownRefusal, type RefusalBody } from './schemas.js';

/**
 * Minimal MCP streamable-HTTP client for the Axioms.ai servers.
 *
 * - One JSON-RPC request per HTTP call (batch arrays return HTTP 400), and one call in flight per
 *   server: requests are queued.
 * - initialize -> notifications/initialized -> tools/call, with the mcp-session-id header. A lost
 *   session (400 "Mcp-Session-Id header is required" or 404) is re-opened once.
 * - Replies may be JSON or a short SSE stream; both are parsed.
 * - Refusals never throw: they come back as `{ ok: false, issue }` for the UI to show honestly.
 *   rate_limited (HTTP 200 + retry_after, or HTTP 429 + Retry-After) is retried after the wait when
 *   the wait is short enough.
 */

export type ToolResult<T> = { ok: true; data: T } | { ok: false; issue: UpstreamIssue };

export interface McpClientOptions {
  endpoint: string;
  apiKey: string;
  service: UpstreamIssue['service'];
  clientName: string;
  clientVersion?: string;
  maxRetryAfterSec: number;
  maxRateLimitRetries?: number;
  timeoutMs?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id?: number | string | null;
  result?: {
    content?: Array<{ type: string; text?: string }>;
    structuredContent?: unknown;
    isError?: boolean;
    [k: string]: unknown;
  };
  error?: { code: number; message: string; data?: unknown };
}

const DAILY_CAP_RESET_HINT = '4:00 PM PT';

export class McpHttpClient {
  private sessionId: string | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private nextId = 1;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly opts: McpClientOptions) {
    this.fetchImpl = opts.fetch ?? globalThis.fetch.bind(globalThis);
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** Call one tool. Calls are serialized: the server accepts a single request at a time. */
  callTool<T>(name: string, args: object): Promise<ToolResult<T>> {
    const run = this.queue.then(() => this.callToolNow<T>(name, args));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async callToolNow<T>(name: string, args: object): Promise<ToolResult<T>> {
    let sessionRetried = false;
    let rateRetries = 0;
    const maxRateRetries = this.opts.maxRateLimitRetries ?? 2;

    for (;;) {
      const sessionIssue = await this.ensureSession();
      if (sessionIssue) return { ok: false, issue: sessionIssue };

      const id = this.nextId++;
      const sent = await this.post({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
      if ('issue' in sent) return { ok: false, issue: sent.issue };
      const { res, text } = sent;

      // Lost or missing session: open a new one and try once more.
      if ((res.status === 404 || (res.status === 400 && /mcp-session-id/i.test(text))) && !sessionRetried) {
        sessionRetried = true;
        this.sessionId = null;
        continue;
      }

      if (res.status === 429) {
        const wait = retryAfterSeconds(res.headers.get('retry-after'), safeJson(text));
        if (rateRetries < maxRateRetries && wait <= this.opts.maxRetryAfterSec) {
          rateRetries++;
          await this.sleep(wait * 1000);
          continue;
        }
        return { ok: false, issue: this.issue('rate_limited', { retryAfterSec: wait }) };
      }

      if (res.status === 401 || res.status === 403) {
        return { ok: false, issue: this.authIssue(res, text) };
      }

      if (!res.ok) {
        return {
          ok: false,
          issue: this.issue('upstream_error', { detail: `HTTP ${res.status}: ${text.slice(0, 200)}` }),
        };
      }

      const reply = parseRpcReply(text, id);
      if (!reply) {
        return { ok: false, issue: this.issue('upstream_error', { detail: 'Unreadable reply from MCP server.' }) };
      }

      if (reply.error) {
        const code = refusalFromText(`${reply.error.message} ${JSON.stringify(reply.error.data ?? '')}`);
        if (reply.error.code === -32001 || code === 'developer_access_required') {
          return { ok: false, issue: this.issue('developer_access_required', { body: asRefusal(reply.error.data) }) };
        }
        return { ok: false, issue: this.issue(code ?? 'upstream_error', { detail: reply.error.message }) };
      }

      const result = reply.result ?? {};
      const payload = readPayload(result);
      const refusal = asRefusal(payload);
      const refusalCode = refusal.error ? normalizeRefusal(refusal.error) : null;

      if (result.isError || refusalCode) {
        const code = refusalCode ?? refusalFromText(textContent(result)) ?? 'upstream_error';
        if (code === 'rate_limited') {
          const wait = retryAfterSeconds(res.headers.get('retry-after'), refusal);
          if (rateRetries < maxRateRetries && wait <= this.opts.maxRetryAfterSec) {
            rateRetries++;
            await this.sleep(wait * 1000);
            continue;
          }
          return { ok: false, issue: this.issue('rate_limited', { retryAfterSec: wait, body: refusal }) };
        }
        return {
          ok: false,
          issue: this.issue(code, { body: refusal, detail: refusal.reason ?? refusal.message ?? textContent(result) }),
        };
      }

      if (payload === undefined) {
        return { ok: false, issue: this.issue('upstream_error', { detail: `Tool ${name} returned no content.` }) };
      }
      return { ok: true, data: payload as T };
    }
  }

  /** Open a session if we do not hold one. Returns an issue instead of throwing. */
  private async ensureSession(): Promise<UpstreamIssue | null> {
    if (this.sessionId) return null;
    const id = this.nextId++;
    const sent = await this.post(
      {
        jsonrpc: '2.0',
        id,
        method: 'initialize',
        params: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: this.opts.clientName, version: this.opts.clientVersion ?? '1.0.0' },
        },
      },
      false,
    );
    if ('issue' in sent) return sent.issue;
    const { res, text } = sent;
    if (res.status === 401 || res.status === 403) return this.authIssue(res, text);
    if (res.status === 429) {
      return this.issue('rate_limited', { retryAfterSec: retryAfterSeconds(res.headers.get('retry-after'), safeJson(text)) });
    }
    const session = res.headers.get('mcp-session-id');
    if (!res.ok || !session) {
      return this.issue('upstream_error', {
        detail: `initialize failed (HTTP ${res.status}${session ? '' : ', no mcp-session-id'}): ${text.slice(0, 200)}`,
      });
    }
    this.sessionId = session;
    const ack = await this.post({ jsonrpc: '2.0', method: 'notifications/initialized' });
    if ('issue' in ack) {
      this.sessionId = null;
      return ack.issue;
    }
    return null;
  }

  private async post(
    body: Record<string, unknown>,
    withSession = true,
  ): Promise<{ res: Response; text: string } | { issue: UpstreamIssue }> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.opts.apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    if (withSession && this.sessionId) {
      headers['mcp-session-id'] = this.sessionId;
      headers['MCP-Protocol-Version'] = MCP_PROTOCOL_VERSION;
    }
    try {
      const res = await this.fetchImpl(this.opts.endpoint, {
        method: 'POST',
        headers,
        // Always a single JSON-RPC object. Never an array: batches answer HTTP 400.
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 20_000),
      });
      const text = await res.text();
      return { res, text };
    } catch (err) {
      return {
        issue: this.issue('upstream_error', {
          detail: `Could not reach ${this.opts.endpoint}: ${err instanceof Error ? err.message : String(err)}`,
        }),
      };
    }
  }

  private authIssue(res: Response, text: string): UpstreamIssue {
    const header = res.headers.get('www-authenticate') ?? '';
    const code = refusalFromText(`${header} ${text}`);
    if (code === 'insufficient_scope') return this.issue('insufficient_scope');
    if (code === 'developer_access_required') return this.issue('developer_access_required', { body: asRefusal(safeJson(text)) });
    return this.issue('invalid_token');
  }

  private issue(
    code: UpstreamIssue['code'],
    extra: { body?: RefusalBody; detail?: string; retryAfterSec?: number } = {},
  ): UpstreamIssue {
    const who = this.opts.service === 'simplycodes' ? 'SimplyCodes (via Axioms.ai)' : 'Axioms.ai';
    const resetsAt = extra.body?.resets_at;
    const messages: Record<UpstreamIssue['code'], string> = {
      developer_access_required: `${who}: this account does not have developer access yet. Request it at console.axioms.ai; retrying will not help until it is approved.`,
      invalid_token: `${who} rejected the API key (HTTP 401). Check AXIOMS_API_KEY; event keys from Dec 6 2026 stopped working Dec 7.`,
      insufficient_scope: `${who}: the API key lacks the scope for this tool (fact_checking or promo_codes).`,
      access_pending: `${who}: account is still waiting for SimplyCodes admission.`,
      rate_capped: `${who}: daily cap reached. Resets ${resetsAt ? `at ${resetsAt}` : `at ${DAILY_CAP_RESET_HINT}`}.`,
      rate_limited: `${who} is throttling requests; try again in ${extra.retryAfterSec ?? '?'}s.`,
      merchant_not_found: `${who}: no merchant matches that exact domain or name.`,
      tool_moved: `${who}: tool is served by another endpoint${extra.body?.target_endpoint ? ` (${extra.body.target_endpoint})` : ''}. Check AXIOMS_TRUTH_URL / AXIOMS_DEALS_URL.`,
      not_covered: `${who}: not covered.`,
      upstream_error: `${who} request failed${extra.detail ? `: ${extra.detail}` : '.'}`,
      not_configured: `${who} is not configured.`,
    };
    const issue: UpstreamIssue = { code, message: messages[code], service: this.opts.service };
    if (extra.retryAfterSec !== undefined) issue.retryAfterSec = extra.retryAfterSec;
    if (resetsAt) issue.resetsAt = resetsAt;
    if (extra.body?.apply_url) issue.applyUrl = extra.body.apply_url;
    return issue;
  }
}

// ---------------------------------------------------------------------------
// Parsing helpers (exported for tests)
// ---------------------------------------------------------------------------

export function parseRpcReply(text: string, id: number): JsonRpcResponse | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const candidates: unknown[] = [];
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    candidates.push(safeJson(trimmed));
  } else {
    // SSE: events separated by blank lines; an event's data may span several data: lines.
    for (const block of trimmed.split(/\r?\n\r?\n/)) {
      const data = block
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).replace(/^ /, ''))
        .join('\n');
      if (data) candidates.push(safeJson(data));
    }
  }
  const flat = candidates.flatMap((c) => (Array.isArray(c) ? c : [c])) as Array<JsonRpcResponse | undefined>;
  return (
    flat.find((m) => m && typeof m === 'object' && m.id === id && ('result' in m || 'error' in m)) ??
    flat.find((m) => m && typeof m === 'object' && ('result' in m || 'error' in m)) ??
    null
  );
}

function readPayload(result: NonNullable<JsonRpcResponse['result']>): unknown {
  if (result.structuredContent !== undefined && result.structuredContent !== null) return result.structuredContent;
  const text = textContent(result);
  if (!text) return undefined;
  const parsed = safeJson(text);
  return parsed === undefined ? { message: text } : parsed;
}

function textContent(result: NonNullable<JsonRpcResponse['result']>): string {
  return (result.content ?? [])
    .filter((c) => c.type === 'text' && typeof c.text === 'string')
    .map((c) => c.text)
    .join('\n');
}

function asRefusal(value: unknown): RefusalBody {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as RefusalBody) : {};
}

function normalizeRefusal(code: string): KnownRefusal | 'upstream_error' {
  const c = code.toLowerCase();
  return (KNOWN_REFUSALS as readonly string[]).includes(c) ? (c as KnownRefusal) : 'upstream_error';
}

function refusalFromText(text: string): KnownRefusal | null {
  const lower = text.toLowerCase();
  return KNOWN_REFUSALS.find((code) => lower.includes(code)) ?? null;
}

/** Seconds to wait: body retry_after wins, then the Retry-After header (seconds or HTTP date), else 1s. */
export function retryAfterSeconds(header: string | null, body: unknown, now = Date.now()): number {
  const fromBody = asRefusal(body).retry_after;
  if (typeof fromBody === 'number' && Number.isFinite(fromBody) && fromBody >= 0) return Math.ceil(fromBody);
  if (header) {
    const secs = Number(header);
    if (Number.isFinite(secs) && secs >= 0) return Math.ceil(secs);
    const date = Date.parse(header);
    if (!Number.isNaN(date)) return Math.max(0, Math.ceil((date - now) / 1000));
  }
  return 1;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
