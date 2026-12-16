/**
 * All runtime configuration comes from environment variables, validated once at startup.
 * `loadConfig` collects every problem and throws a single readable error listing them.
 */

export type LlmProviderName = 'gemini' | 'openai';
export type SearchProviderName = 'tavily' | 'brave';

export interface AppConfig {
  mode: 'live' | 'mock';
  nodeEnv: string;
  port: number;
  host: string;
  /** Exact origins allowed by CORS. Empty in dev means "any chrome-extension:// origin + localhost". */
  corsOrigins: string[];
  rateLimitPerMinute: number;
  axioms: {
    apiKey: string;
    truthUrl: string;
    dealsUrl: string;
    clientName: string;
    /** Longest Retry-After we will sit through inside one request before giving up. */
    maxRetryAfterSec: number;
    timeoutMs: number;
  };
  llm: {
    provider: LlmProviderName;
    apiKey: string;
    model: string;
    fallbackModel: string | null;
    baseUrl: string | null;
  };
  search: {
    provider: SearchProviderName;
    apiKey: string;
    maxResults: number;
  };
  pipeline: {
    maxCandidates: number;
    maxClaimsPerCandidate: number;
    maxClaimChecks: number;
    maxMerchantChecks: number;
    /** How long /api/recommend waits for pending axioms_check grades before handing check_ids to the client. */
    checkWaitMs: number;
  };
}

export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}\nSee server/.env.example.`);
    this.name = 'ConfigError';
  }
}

type Env = Record<string, string | undefined>;

const REAL_KEY_VARS = [
  'AXIOMS_API_KEY',
  'GEMINI_API_KEY',
  'OPENAI_API_KEY',
  'TAVILY_API_KEY',
  'BRAVE_SEARCH_API_KEY',
] as const;

export function loadConfig(env: Env = process.env): AppConfig {
  const problems: string[] = [];
  const str = (name: string, fallback = ''): string => (env[name] ?? '').trim() || fallback;

  const int = (name: string, fallback: number, min: number, max: number): number => {
    const raw = str(name);
    if (!raw) return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) {
      problems.push(`${name} must be an integer between ${min} and ${max} (got "${raw}").`);
      return fallback;
    }
    return n;
  };

  const bool = (name: string): boolean => {
    const raw = str(name).toLowerCase();
    if (!raw || raw === 'false' || raw === '0' || raw === 'no') return false;
    if (raw === 'true' || raw === '1' || raw === 'yes') return true;
    problems.push(`${name} must be true or false (got "${raw}").`);
    return false;
  };

  const url = (name: string, fallback: string): string => {
    const raw = str(name, fallback);
    try {
      const u = new URL(raw);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('bad protocol');
      return raw;
    } catch {
      problems.push(`${name} must be a full http(s) URL (got "${raw}").`);
      return fallback;
    }
  };

  const nodeEnv = str('NODE_ENV', 'development');
  const mock = bool('MOCK_MODE');
  const mode: AppConfig['mode'] = mock ? 'mock' : 'live';

  if (mock) {
    const setKeys = REAL_KEY_VARS.filter((k) => str(k));
    if (setKeys.length > 0) {
      problems.push(
        `MOCK_MODE=true but real keys are set (${setKeys.join(', ')}). Mock data must never mix with real data: ` +
          'unset MOCK_MODE to run live, or unset the keys to demo with fixtures.',
      );
    }
  }

  const llmProviderRaw = str('LLM_PROVIDER', 'gemini').toLowerCase();
  if (llmProviderRaw !== 'gemini' && llmProviderRaw !== 'openai') {
    problems.push(`LLM_PROVIDER must be "gemini" or "openai" (got "${llmProviderRaw}").`);
  }
  const llmProvider: LlmProviderName = llmProviderRaw === 'openai' ? 'openai' : 'gemini';

  const searchProviderRaw = str('SEARCH_PROVIDER', 'tavily').toLowerCase();
  if (searchProviderRaw !== 'tavily' && searchProviderRaw !== 'brave') {
    problems.push(`SEARCH_PROVIDER must be "tavily" or "brave" (got "${searchProviderRaw}").`);
  }
  const searchProvider: SearchProviderName = searchProviderRaw === 'brave' ? 'brave' : 'tavily';

  const llmKeyVar = llmProvider === 'gemini' ? 'GEMINI_API_KEY' : 'OPENAI_API_KEY';
  const searchKeyVar = searchProvider === 'tavily' ? 'TAVILY_API_KEY' : 'BRAVE_SEARCH_API_KEY';

  if (!mock) {
    const required: Array<[string, string]> = [
      ['AXIOMS_API_KEY', 'one Axioms.ai key for both MCP servers, from console.axioms.ai/account/keys'],
      [llmKeyVar, `key for LLM_PROVIDER=${llmProvider}`],
      [searchKeyVar, `key for SEARCH_PROVIDER=${searchProvider}`],
    ];
    for (const [name, why] of required) {
      if (!str(name)) problems.push(`${name} is required in live mode (${why}). Or set MOCK_MODE=true to demo with fixtures.`);
    }
    if (str('AXIOMS_API_KEY') && /\s/.test(str('AXIOMS_API_KEY'))) {
      problems.push('AXIOMS_API_KEY contains whitespace; paste the key exactly.');
    }
  }

  const corsOrigins = str('CORS_ALLOWED_ORIGINS')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  for (const origin of corsOrigins) {
    if (origin === '*') {
      problems.push('CORS_ALLOWED_ORIGINS must list exact origins, not "*".');
    } else if (!/^(chrome-extension:\/\/[a-p]{32}|https?:\/\/[^/\s]+)$/.test(origin)) {
      problems.push(`CORS_ALLOWED_ORIGINS entry "${origin}" is not an origin (expected chrome-extension://<32-char id> or http(s)://host).`);
    }
  }
  if (nodeEnv === 'production' && corsOrigins.length === 0) {
    problems.push(
      'CORS_ALLOWED_ORIGINS is required when NODE_ENV=production (e.g. chrome-extension://<your extension id>).',
    );
  }

  const config: AppConfig = {
    mode,
    nodeEnv,
    port: int('PORT', 3000, 1, 65535),
    host: str('HOST', '0.0.0.0'),
    corsOrigins,
    rateLimitPerMinute: int('RATE_LIMIT_PER_MINUTE', 30, 0, 10_000),
    axioms: {
      apiKey: str('AXIOMS_API_KEY'),
      truthUrl: url('AXIOMS_TRUTH_URL', 'https://mcp.axioms.ai/mcp'),
      dealsUrl: url('AXIOMS_DEALS_URL', 'https://mcp.axioms.ai/mcp/deals'),
      clientName: str('AXIOMS_CLIENT_NAME', 'productmatch'),
      maxRetryAfterSec: int('AXIOMS_MAX_RETRY_AFTER_SEC', 20, 0, 300),
      timeoutMs: int('AXIOMS_TIMEOUT_MS', 20_000, 1000, 120_000),
    },
    llm: {
      provider: llmProvider,
      apiKey: str(llmKeyVar),
      model:
        llmProvider === 'gemini' ? str('GEMINI_MODEL', 'gemini-3.8-flash') : str('OPENAI_MODEL', 'gpt-5-mini'),
      fallbackModel: llmProvider === 'gemini' ? str('GEMINI_FALLBACK_MODEL', 'gemini-3.5-flash-lite') || null : null,
      baseUrl: llmProvider === 'openai' ? url('OPENAI_BASE_URL', 'https://api.openai.com/v1') : null,
    },
    search: {
      provider: searchProvider,
      apiKey: str(searchKeyVar),
      maxResults: int('SEARCH_MAX_RESULTS', 8, 1, 20),
    },
    pipeline: {
      maxCandidates: int('MAX_CANDIDATES', 5, 1, 10),
      maxClaimsPerCandidate: int('MAX_CLAIMS_PER_CANDIDATE', 2, 0, 5),
      maxClaimChecks: int('MAX_CLAIM_CHECKS', 8, 0, 30),
      maxMerchantChecks: int('MAX_MERCHANT_CHECKS', 5, 0, 10),
      checkWaitMs: int('CHECK_WAIT_MS', 6000, 0, 60_000),
    },
  };

  if (problems.length > 0) throw new ConfigError(problems);
  return config;
}

/** Human summary for the startup log. Never prints key values. */
export function describeConfig(config: AppConfig): string {
  const lines = [
    `mode=${config.mode}${config.mode === 'mock' ? ' (FIXTURE DATA, nothing is real)' : ''}`,
    `llm=${config.mode === 'mock' ? 'mock' : `${config.llm.provider}:${config.llm.model}`}`,
    `search=${config.mode === 'mock' ? 'mock' : config.search.provider}`,
    `cors=${config.corsOrigins.length ? config.corsOrigins.join(',') : 'any chrome-extension:// + localhost (dev default)'}`,
    `rateLimit=${config.rateLimitPerMinute || 'off'}/min/ip`,
  ];
  return lines.join(' ');
}
