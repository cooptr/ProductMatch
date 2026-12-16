import type { LikedItem, PageProduct, RuleProfile } from '@product-recommender/shared';

/** Request-body validation. Returns a value or a message for a 400. */
export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const optStr = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;

export function checkItems(body: unknown): Checked<LikedItem[]> {
  const items = isObj(body) ? body.items : undefined;
  if (!Array.isArray(items) || items.length === 0) return { ok: false, error: 'Provide at least one liked item in "items".' };
  if (items.length > 50) return { ok: false, error: 'At most 50 liked items per request.' };
  const out: LikedItem[] = [];
  for (const [i, raw] of items.entries()) {
    if (!isObj(raw)) return { ok: false, error: `items[${i}] must be an object.` };
    const name = optStr(raw.name, 300);
    if (!name) return { ok: false, error: `items[${i}].name is required.` };
    const item: LikedItem = { id: optStr(raw.id, 100) ?? String(i), name };
    const url = optStr(raw.url, 2048);
    if (url && /^https?:\/\//i.test(url)) item.url = url;
    const inci = optStr(raw.inciText, 4000);
    if (inci) item.inciText = inci;
    const notes = optStr(raw.notes, 500);
    if (notes) item.notes = notes;
    out.push(item);
  }
  return { ok: true, value: out };
}

export function checkProfile(value: unknown): Checked<RuleProfile> {
  if (!isObj(value) || !isObj(value.traits) || !isObj(value.truths)) {
    return { ok: false, error: '"profile" is required (build it with POST /api/rules first).' };
  }
  const t = value.traits;
  const arr = (v: unknown) => Array.isArray(v) && v.every((s) => typeof s === 'string');
  if (typeof t.category !== 'string' || !arr(t.avoid) || !arr(t.goals) || !arr(t.features)) {
    return { ok: false, error: '"profile.traits" is malformed; rebuild the profile.' };
  }
  const truths = value.truths;
  if (!Array.isArray(truths.laws) || !Array.isArray(truths.gates)) {
    return { ok: false, error: '"profile.truths" is malformed; rebuild the profile.' };
  }
  return { ok: true, value: value as unknown as RuleProfile };
}

export function checkProduct(value: unknown): Checked<PageProduct> {
  if (!isObj(value)) return { ok: false, error: '"product" is required.' };
  const url = optStr(value.url, 2048);
  const title = optStr(value.title, 300);
  if (!url || !/^https?:\/\//i.test(url) || !title) return { ok: false, error: '"product" needs an http(s) url and a title.' };
  const product: PageProduct = {
    url,
    title,
    claims: Array.isArray(value.claims) ? value.claims.filter((c): c is string => typeof c === 'string').slice(0, 10) : [],
  };
  const brand = optStr(value.brand, 120);
  if (brand) product.brand = brand;
  const price = optStr(value.price, 60);
  if (price) product.price = price;
  const inci = optStr(value.inciRaw, 6000);
  if (inci) product.inciRaw = inci;
  return { ok: true, value: product };
}

/** A merchant identifier: an exact storefront domain or a brand name, 2..120 chars. */
export function checkMerchant(value: unknown): Checked<string> {
  const m = optStr(value, 200);
  if (!m || m.length < 2 || m.length > 120) return { ok: false, error: '"merchant" must be 2 to 120 characters.' };
  if (/[<>"'`\n]/.test(m)) return { ok: false, error: '"merchant" contains invalid characters.' };
  return { ok: true, value: m };
}
