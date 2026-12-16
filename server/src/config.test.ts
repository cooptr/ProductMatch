import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config.js';

function problems(env: Record<string, string>): string[] {
  try {
    loadConfig(env);
    return [];
  } catch (err) {
    if (err instanceof ConfigError) return err.problems;
    throw err;
  }
}

describe('loadConfig', () => {
  it('live mode (the default) requires the Axioms, LLM and search keys, naming each one', () => {
    const p = problems({});
    expect(p.join('\n')).toMatch(/AXIOMS_API_KEY is required/);
    expect(p.join('\n')).toMatch(/GEMINI_API_KEY is required/);
    expect(p.join('\n')).toMatch(/TAVILY_API_KEY is required/);
  });

  it('asks for the key of the chosen provider', () => {
    const p = problems({ AXIOMS_API_KEY: 'a', LLM_PROVIDER: 'openai', SEARCH_PROVIDER: 'brave' }).join('\n');
    expect(p).toMatch(/OPENAI_API_KEY/);
    expect(p).toMatch(/BRAVE_SEARCH_API_KEY/);
    expect(p).not.toMatch(/GEMINI_API_KEY/);
  });

  it('mock mode needs no keys', () => {
    const c = loadConfig({ MOCK_MODE: 'true' });
    expect(c.mode).toBe('mock');
  });

  it('refuses MOCK_MODE together with real keys, so mock data never mixes with real', () => {
    expect(problems({ MOCK_MODE: 'true', AXIOMS_API_KEY: 'ax_live_x' }).join('\n')).toMatch(/MOCK_MODE=true but real keys are set \(AXIOMS_API_KEY\)/);
  });

  it('production requires explicit CORS origins and rejects "*"', () => {
    expect(problems({ MOCK_MODE: 'true', NODE_ENV: 'production' }).join('\n')).toMatch(/CORS_ALLOWED_ORIGINS is required/);
    expect(problems({ MOCK_MODE: 'true', CORS_ALLOWED_ORIGINS: '*' }).join('\n')).toMatch(/not "\*"/);
    const ok = loadConfig({ MOCK_MODE: 'true', NODE_ENV: 'production', CORS_ALLOWED_ORIGINS: `chrome-extension://${'a'.repeat(32)}` });
    expect(ok.corsOrigins).toHaveLength(1);
  });

  it('validates numbers, booleans and URLs', () => {
    const p = problems({ MOCK_MODE: 'maybe', PORT: 'abc', AXIOMS_TRUTH_URL: 'not a url' }).join('\n');
    expect(p).toMatch(/MOCK_MODE must be true or false/);
    expect(p).toMatch(/PORT must be an integer/);
    expect(p).toMatch(/AXIOMS_TRUTH_URL must be a full http\(s\) URL/);
  });

  it('defaults to the documented endpoints and the Gemini model the owner already uses', () => {
    const c = loadConfig({ AXIOMS_API_KEY: 'a', GEMINI_API_KEY: 'g', TAVILY_API_KEY: 't' });
    expect(c.axioms.truthUrl).toBe('https://mcp.axioms.ai/mcp');
    expect(c.axioms.dealsUrl).toBe('https://mcp.axioms.ai/mcp/deals');
    expect(c.llm).toMatchObject({ provider: 'gemini', model: 'gemini-3.8-flash', fallbackModel: 'gemini-3.5-flash-lite' });
  });
});
