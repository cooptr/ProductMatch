export interface SearchSnippet {
  title: string;
  url: string;
  snippet: string;
}

/**
 * Search the live web for product INCI lists or rule-matched alternatives.
 * Can be backed by Gemini Search grounding, Tavily, Brave Search, or Serper.
 */
export async function searchWebProducts(query: string): Promise<SearchSnippet[]> {
  // TODO: Connect a live search provider using process.env.SEARCH_API_KEY.
  return [
    {
      title: 'Example Rule-Matched Product (Connect Search API)',
      url: 'https://example.com',
      snippet: `Pending live search provider for query: "${query}"`,
    },
  ];
}
