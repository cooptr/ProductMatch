import type { AppConfig } from './config.js';
import { createFakeAxiomsFetch } from './mock/fake-axioms-server.js';
import { MockLlmService, MockSearch } from './mock/mock-providers.js';
import { SimplyCodesDealsService, type DealsService } from './services/axioms/deals.js';
import { McpHttpClient } from './services/axioms/mcp-client.js';
import { AxiomsTruthService, type TruthService } from './services/axioms/truth.js';
import { GeminiJsonModel, OpenAiJsonModel } from './services/llm/json-model.js';
import { LiveLlmService, type LlmService } from './services/llm/service.js';
import { BraveSearch, TavilySearch, type SearchProvider } from './services/search/providers.js';

export const VERSION = '1.0.0';

export interface Services {
  mode: AppConfig['mode'];
  llm: LlmService;
  search: SearchProvider;
  truth: TruthService;
  deals: DealsService;
  limits: AppConfig['pipeline'] & { searchMaxResults: number };
  sleep: (ms: number) => Promise<void>;
}

/**
 * Wire providers from config. In live mode every provider is real and nothing below the `mock`
 * branch is reachable; config validation refuses MOCK_MODE=true while real keys are set.
 */
export function createServices(config: AppConfig, overrides: { fetch?: typeof fetch; sleep?: (ms: number) => Promise<void> } = {}): Services {
  const sleep = overrides.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const mock = config.mode === 'mock';

  const mcpFetch = mock
    ? createFakeAxiomsFetch({ truthUrl: config.axioms.truthUrl, dealsUrl: config.axioms.dealsUrl })
    : overrides.fetch;
  const apiKey = mock ? 'mock-key-not-real' : config.axioms.apiKey;
  const clientCommon = {
    apiKey,
    clientName: config.axioms.clientName,
    clientVersion: VERSION,
    maxRetryAfterSec: config.axioms.maxRetryAfterSec,
    timeoutMs: config.axioms.timeoutMs,
    sleep,
    ...(mcpFetch ? { fetch: mcpFetch } : {}),
  };
  const truthClient = new McpHttpClient({ ...clientCommon, endpoint: config.axioms.truthUrl, service: 'axioms' });
  const dealsClient = new McpHttpClient({ ...clientCommon, endpoint: config.axioms.dealsUrl, service: 'simplycodes' });

  let llm: LlmService;
  let search: SearchProvider;
  if (mock) {
    llm = new MockLlmService();
    search = new MockSearch();
  } else {
    const fetchOpt = overrides.fetch ? { fetch: overrides.fetch } : {};
    llm = new LiveLlmService(
      config.llm.provider === 'gemini'
        ? new GeminiJsonModel({ apiKey: config.llm.apiKey, model: config.llm.model, fallbackModel: config.llm.fallbackModel, ...fetchOpt })
        : new OpenAiJsonModel({ apiKey: config.llm.apiKey, model: config.llm.model, baseUrl: config.llm.baseUrl ?? 'https://api.openai.com/v1', ...fetchOpt }),
    );
    search =
      config.search.provider === 'tavily'
        ? new TavilySearch({ apiKey: config.search.apiKey, ...fetchOpt })
        : new BraveSearch({ apiKey: config.search.apiKey, ...fetchOpt });
  }

  return {
    mode: config.mode,
    llm,
    search,
    truth: new AxiomsTruthService(truthClient, mock),
    deals: new SimplyCodesDealsService(dealsClient, mock),
    limits: { ...config.pipeline, searchMaxResults: config.search.maxResults },
    sleep,
  };
}
