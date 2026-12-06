import { describe, expect, it } from 'vitest';
import { extractProductFromDocument } from './extractor';

describe('extractProductFromDocument', () => {
  it('extracts JSON-LD metadata and INCI text from a product page', () => {
    document.body.innerHTML = `
      <script type="application/ld+json">
        {
          "@type": "Product",
          "name": "Barrier Milk Essence",
          "brand": { "name": "Example Brand" },
          "offers": { "price": "30.00", "priceCurrency": "USD" }
        }
      </script>
      <h1>Barrier Milk Essence</h1>
      <div class="product-ingredients">
        Ingredients: Water, Glycerin, Ceramide NP, Cholesterol, Beta-Glucan
      </div>
    `;

    const result = extractProductFromDocument(document, 'https://example.com/p/barrier-milk');
    expect(result.title).toBe('Barrier Milk Essence');
    expect(result.brand).toBe('Example Brand');
    expect(result.price).toBe('USD 30.00');
    expect(result.inciRaw).toContain('Ceramide NP');
  });
});
