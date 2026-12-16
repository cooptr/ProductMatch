import type { SearchHit } from '@product-recommender/shared';

/** Step 4: the enriched web search. Chosen by SEARCH_PROVIDER. */
export interface SearchProvider {
  readonly label: string;
  readonly mock: boolean;
  search(query: string, maxResults: number): Promise<SearchHit[]>;
}

export class SearchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SearchError';
  }
}

type FetchLike = typeof fetch;

function keepHttp(hits: SearchHit[]): SearchHit[] {
  const seen = new Set<string>();
  return hits.filter((h) => {
    if (!/^https?:\/\//i.test(h.url) || seen.has(h.url)) return false;
    seen.add(h.url);
    return true;
  });
}

/** Tavily search API (https://docs.tavily.com). Free tier available. */
export class TavilySearch implements SearchProvider {
  readonly label = 'Tavily';
  readonly mock = false;

  constructor(private readonly opts: { apiKey: string; fetch?: FetchLike }) {}

  async search(query: string, maxResults: number): Promise<SearchHit[]> {
    const fetchImpl = this.opts.fetch ?? globalThis.fetch.bind(globalThis);
    const res = await fetchImpl('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.opts.apiKey}` },
      body: JSON.stringify({ query, max_results: maxResults, search_depth: 'basic', include_answer: false }),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text();
    if (!res.ok) throw new SearchError(`Tavily HTTP ${res.status}: ${text.slice(0, 200)}`);
    const body = JSON.parse(text) as { results?: Array<{ title?: string; url?: string; content?: string }> };
    return keepHttp(
      (body.results ?? []).map((r) => ({ title: r.title ?? '', url: r.url ?? '', snippet: r.content ?? '' })),
    ).slice(0, maxResults);
  }
}

/** Brave Search API (https://api.search.brave.com). */
export class BraveSearch implements SearchProvider {
  readonly label = 'Brave Search';
  readonly mock = false;

  constructor(private readonly opts: { apiKey: string; fetch?: FetchLike }) {}

  async search(query: string, maxResults: number): Promise<SearchHit[]> {
    const fetchImpl = this.opts.fetch ?? globalThis.fetch.bind(globalThis);
    const url = new URL('https://api.search.brave.com/res/v1/web/search');
    url.searchParams.set('q', query);
    url.searchParams.set('count', String(Math.min(maxResults, 20)));
    const res = await fetchImpl(url, {
      headers: { Accept: 'application/json', 'X-Subscription-Token': this.opts.apiKey },
      signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text();
    if (!res.ok) throw new SearchError(`Brave HTTP ${res.status}: ${text.slice(0, 200)}`);
    const body = JSON.parse(text) as { web?: { results?: Array<{ title?: string; url?: string; description?: string }> } };
    const strip = (s: string) => s.replace(/<[^>]+>/g, '');
    return keepHttp(
      (body.web?.results ?? []).map((r) => ({
        title: strip(r.title ?? ''),
        url: r.url ?? '',
        snippet: strip(r.description ?? ''),
      })),
    ).slice(0, maxResults);
  }
}
