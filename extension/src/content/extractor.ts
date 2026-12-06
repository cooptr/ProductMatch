import type { PageProduct } from '@product-recommender/shared';

interface JsonLdProduct {
  '@type'?: string | string[];
  name?: string;
  brand?: string | { name?: string };
  offers?: { price?: string | number; priceCurrency?: string } | Array<{ price?: string | number; priceCurrency?: string }>;
}

function readJsonLdProduct(doc: Document): JsonLdProduct | null {
  const scripts = doc.querySelectorAll('script[type="application/ld+json"]');
  for (const script of scripts) {
    try {
      const parsed = JSON.parse(script.textContent ?? '');
      const candidates = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of candidates) {
        const types = Array.isArray(item?.['@type']) ? item['@type'] : [item?.['@type']];
        if (types.includes('Product')) {
          return item as JsonLdProduct;
        }
      }
    } catch {
      // Ignore malformed JSON-LD blocks from third-party widgets.
    }
  }
  return null;
}

function extractInciText(doc: Document): string | undefined {
  const selectors = [
    '[data-testid*="ingredient" i]',
    '[id*="ingredient" i]',
    '[class*="ingredient" i]',
  ];
  for (const selector of selectors) {
    const el = doc.querySelector(selector);
    const text = el?.textContent?.trim();
    if (text && text.includes(',') && text.length > 20) {
      return text.replace(/^ingredients\s*:\s*/i, '');
    }
  }
  return undefined;
}

/**
 * Pure DOM extractor so unit tests can run against saved HTML fixtures without Chrome globals.
 */
export function extractProductFromDocument(doc: Document, url: string): PageProduct {
  const jsonLd = readJsonLdProduct(doc);
  const title =
    jsonLd?.name?.trim() ||
    doc.querySelector('h1')?.textContent?.trim() ||
    doc.title.trim();

  const brand =
    typeof jsonLd?.brand === 'string'
      ? jsonLd.brand
      : jsonLd?.brand?.name;

  const offer = Array.isArray(jsonLd?.offers) ? jsonLd.offers[0] : jsonLd?.offers;
  const price =
    offer?.price !== undefined
      ? `${offer.priceCurrency ?? ''} ${offer.price}`.trim()
      : undefined;

  const claims = Array.from(doc.querySelectorAll('h1, h2, [class*="benefit" i] li'))
    .map((el) => el.textContent?.trim() ?? '')
    .filter((text) => text.length > 10 && text.length < 240)
    .slice(0, 6);

  return {
    url,
    title,
    brand,
    price,
    inciRaw: extractInciText(doc),
    claims,
  };
}

// When injected via chrome.scripting.executeScript, expose the extracted PageProduct on globalThis.
if (typeof document !== 'undefined' && typeof location !== 'undefined') {
  (globalThis as { __productExtracted?: PageProduct }).__productExtracted =
    extractProductFromDocument(document, location.href);
}
