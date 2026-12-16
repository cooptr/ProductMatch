/**
 * A provider-neutral "give me JSON that matches this schema" call. Providers: Gemini (default) and
 * any OpenAI-compatible chat-completions API. Chosen by LLM_PROVIDER.
 */

/** Tiny schema language both providers can express. */
export type MiniSchema =
  | { type: 'string'; enum?: string[]; description?: string }
  | { type: 'integer' | 'number' | 'boolean'; description?: string }
  | { type: 'array'; items: MiniSchema; description?: string }
  | { type: 'object'; properties: Record<string, MiniSchema>; description?: string };

export interface JsonModel {
  /** e.g. "Gemini (gemini-3.8-flash)". */
  readonly label: string;
  generateJson(req: { system: string; prompt: string; schemaName: string; schema: MiniSchema }): Promise<unknown>;
}

export class LlmError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'LlmError';
  }
}

type FetchLike = typeof fetch;

// ---------------------------------------------------------------------------
// Gemini (REST, no SDK)
// ---------------------------------------------------------------------------

function toGeminiSchema(s: MiniSchema): Record<string, unknown> {
  const out: Record<string, unknown> = { type: s.type.toUpperCase() };
  if (s.description) out.description = s.description;
  if (s.type === 'string' && s.enum) out.enum = s.enum;
  if (s.type === 'array') out.items = toGeminiSchema(s.items);
  if (s.type === 'object') {
    out.properties = Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, toGeminiSchema(v)]));
    out.required = Object.keys(s.properties);
    out.propertyOrdering = Object.keys(s.properties);
  }
  return out;
}

export class GeminiJsonModel implements JsonModel {
  readonly label: string;

  constructor(
    private readonly opts: {
      apiKey: string;
      model: string;
      fallbackModel?: string | null;
      fetch?: FetchLike;
      sleep?: (ms: number) => Promise<void>;
      baseUrl?: string;
    },
  ) {
    this.label = `Gemini (${opts.model})`;
  }

  async generateJson(req: { system: string; prompt: string; schemaName: string; schema: MiniSchema }): Promise<unknown> {
    const fetchImpl = this.opts.fetch ?? globalThis.fetch.bind(globalThis);
    const sleep = this.opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
    const models = [...new Set([this.opts.model, this.opts.fallbackModel].filter((m): m is string => Boolean(m)))];
    const base = this.opts.baseUrl ?? 'https://generativelanguage.googleapis.com/v1beta';
    const errors: string[] = [];

    for (const model of models) {
      // Free-tier models are often briefly overloaded: a few tries per model, then the fallback.
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const res = await fetchImpl(`${base}/models/${encodeURIComponent(model)}:generateContent`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.opts.apiKey },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: req.system }] },
              contents: [{ role: 'user', parts: [{ text: req.prompt }] }],
              generationConfig: {
                temperature: 0.2,
                responseMimeType: 'application/json',
                responseSchema: toGeminiSchema(req.schema),
              },
            }),
            signal: AbortSignal.timeout(45_000),
          });
          const body = await res.text();
          if (!res.ok) {
            const retryable = res.status === 429 || res.status >= 500;
            throw new LlmError(`Gemini ${model} HTTP ${res.status}: ${body.slice(0, 200)}`, retryable);
          }
          const parsed = JSON.parse(body) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> }; finishReason?: string }>;
          };
          const text = parsed.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
          if (!text) throw new LlmError(`Gemini ${model} returned no text (${parsed.candidates?.[0]?.finishReason ?? 'no candidates'}).`, false);
          return JSON.parse(text);
        } catch (err) {
          const e = err instanceof LlmError ? err : new LlmError(err instanceof Error ? err.message : String(err), true);
          errors.push(e.message);
          if (!e.retryable) break;
          await sleep(500 * 2 ** attempt);
        }
      }
    }
    throw new LlmError(`LLM call failed: ${errors.join(' | ')}`, false);
  }
}

// ---------------------------------------------------------------------------
// OpenAI-compatible chat completions
// ---------------------------------------------------------------------------

function toJsonSchema(s: MiniSchema): Record<string, unknown> {
  const out: Record<string, unknown> = { type: s.type };
  if (s.description) out.description = s.description;
  if (s.type === 'string' && s.enum) out.enum = s.enum;
  if (s.type === 'array') out.items = toJsonSchema(s.items);
  if (s.type === 'object') {
    out.properties = Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, toJsonSchema(v)]));
    out.required = Object.keys(s.properties);
    out.additionalProperties = false;
  }
  return out;
}

export class OpenAiJsonModel implements JsonModel {
  readonly label: string;

  constructor(private readonly opts: { apiKey: string; model: string; baseUrl: string; fetch?: FetchLike }) {
    this.label = `OpenAI-compatible (${opts.model})`;
  }

  async generateJson(req: { system: string; prompt: string; schemaName: string; schema: MiniSchema }): Promise<unknown> {
    const fetchImpl = this.opts.fetch ?? globalThis.fetch.bind(globalThis);
    const res = await fetchImpl(`${this.opts.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.opts.apiKey}` },
      body: JSON.stringify({
        model: this.opts.model,
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: req.prompt },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: { name: req.schemaName, strict: true, schema: toJsonSchema(req.schema) },
        },
      }),
      signal: AbortSignal.timeout(60_000),
    });
    const body = await res.text();
    if (!res.ok) throw new LlmError(`LLM HTTP ${res.status}: ${body.slice(0, 200)}`, res.status === 429 || res.status >= 500);
    const parsed = JSON.parse(body) as { choices?: Array<{ message?: { content?: string } }> };
    const text = parsed.choices?.[0]?.message?.content;
    if (!text) throw new LlmError('LLM returned no content.', false);
    return JSON.parse(text);
  }
}
