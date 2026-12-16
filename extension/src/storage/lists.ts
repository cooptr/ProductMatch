import type { FavoriteList, LikedItem, RecommendResponse, RuleProfile } from '@product-recommender/shared';

/**
 * Named favorite lists ("Me", "Mom", "Sam's gift"). Pure functions over an immutable state so they
 * are easy to test; `local-store.ts` persists the state in chrome.storage.local.
 */

export const STATE_VERSION = 2;
export const MAX_LISTS = 20;
export const MAX_ITEMS_PER_LIST = 50;
export const MAX_NAME_LENGTH = 40;
export const DEFAULT_LIST_NAME = 'Me';

export interface ListsState {
  version: typeof STATE_VERSION;
  lists: FavoriteList[];
  activeListId: string;
}

export type Result = { ok: true; state: ListsState } | { ok: false; error: string };

export interface Env {
  now: () => string;
  newId: () => string;
}

export const defaultEnv: Env = {
  now: () => new Date().toISOString(),
  newId: () => crypto.randomUUID(),
};

function emptyList(name: string, env: Env): FavoriteList {
  const now = env.now();
  return { id: env.newId(), name, items: [], profile: null, lastResults: null, createdAt: now, updatedAt: now };
}

export function initialState(env: Env = defaultEnv): ListsState {
  const list = emptyList(DEFAULT_LIST_NAME, env);
  return { version: STATE_VERSION, lists: [list], activeListId: list.id };
}

export function activeList(state: ListsState): FavoriteList {
  return state.lists.find((l) => l.id === state.activeListId) ?? state.lists[0];
}

/** A key that changes whenever a list's items change, used to drop stale async results. */
export function itemsKey(list: FavoriteList): string {
  return list.items.map((i) => `${i.id}:${i.name}:${i.url ?? ''}:${i.inciText?.length ?? 0}`).join('|');
}

export function normalizeName(name: string): string {
  return name.replace(/\s+/g, ' ').trim();
}

export function validateListName(state: ListsState, rawName: string, exceptId?: string): string | null {
  const name = normalizeName(rawName);
  if (!name) return 'Give the list a name.';
  if (name.length > MAX_NAME_LENGTH) return `Keep list names to ${MAX_NAME_LENGTH} characters.`;
  if (state.lists.some((l) => l.id !== exceptId && l.name.toLowerCase() === name.toLowerCase())) {
    return `There is already a list called "${name}".`;
  }
  return null;
}

function replaceList(state: ListsState, list: FavoriteList): ListsState {
  return { ...state, lists: state.lists.map((l) => (l.id === list.id ? list : l)) };
}

function findList(state: ListsState, id: string): FavoriteList | undefined {
  return state.lists.find((l) => l.id === id);
}

export function createList(state: ListsState, rawName: string, env: Env = defaultEnv): Result {
  if (state.lists.length >= MAX_LISTS) return { ok: false, error: `You can keep up to ${MAX_LISTS} lists.` };
  const error = validateListName(state, rawName);
  if (error) return { ok: false, error };
  const list = emptyList(normalizeName(rawName), env);
  return { ok: true, state: { ...state, lists: [...state.lists, list], activeListId: list.id } };
}

export function renameList(state: ListsState, id: string, rawName: string, env: Env = defaultEnv): Result {
  const list = findList(state, id);
  if (!list) return { ok: false, error: 'That list no longer exists.' };
  const error = validateListName(state, rawName, id);
  if (error) return { ok: false, error };
  return { ok: true, state: replaceList(state, { ...list, name: normalizeName(rawName), updatedAt: env.now() }) };
}

/** Delete a list. Deleting the last one leaves a fresh empty "Me" list, so there is always one. */
export function deleteList(state: ListsState, id: string, env: Env = defaultEnv): Result {
  if (!findList(state, id)) return { ok: false, error: 'That list no longer exists.' };
  const remaining = state.lists.filter((l) => l.id !== id);
  if (remaining.length === 0) return { ok: true, state: initialState(env) };
  const activeListId = state.activeListId === id ? remaining[0].id : state.activeListId;
  return { ok: true, state: { ...state, lists: remaining, activeListId } };
}

export function selectList(state: ListsState, id: string): Result {
  if (!findList(state, id)) return { ok: false, error: 'That list no longer exists.' };
  return { ok: true, state: { ...state, activeListId: id } };
}

/**
 * Add an item (or update the same product, matched by URL or name). Changing the items makes the
 * list's traits and results stale, so both are cleared.
 */
export function addItem(state: ListsState, listId: string, item: Omit<LikedItem, 'id'> & { id?: string }, env: Env = defaultEnv): Result {
  const list = findList(state, listId);
  if (!list) return { ok: false, error: 'That list no longer exists.' };
  const name = normalizeName(item.name);
  if (!name) return { ok: false, error: 'Enter a product name.' };
  const idx = list.items.findIndex(
    (i) => (item.url && i.url === item.url) || i.name.toLowerCase() === name.toLowerCase(),
  );
  if (idx < 0 && list.items.length >= MAX_ITEMS_PER_LIST) {
    return { ok: false, error: `A list can hold up to ${MAX_ITEMS_PER_LIST} items.` };
  }
  const next: LikedItem = {
    ...(idx >= 0 ? list.items[idx] : {}),
    ...item,
    name,
    id: idx >= 0 ? list.items[idx].id : item.id ?? env.newId(),
    addedAt: idx >= 0 ? list.items[idx].addedAt ?? env.now() : env.now(),
  };
  const items = idx >= 0 ? list.items.map((i, n) => (n === idx ? next : i)) : [...list.items, next];
  return { ok: true, state: replaceList(state, { ...list, items, profile: null, lastResults: null, updatedAt: env.now() }) };
}

export function removeItem(state: ListsState, listId: string, itemId: string, env: Env = defaultEnv): Result {
  const list = findList(state, listId);
  if (!list) return { ok: false, error: 'That list no longer exists.' };
  if (!list.items.some((i) => i.id === itemId)) return { ok: true, state };
  return {
    ok: true,
    state: replaceList(state, {
      ...list,
      items: list.items.filter((i) => i.id !== itemId),
      profile: null,
      lastResults: null,
      updatedAt: env.now(),
    }),
  };
}

/**
 * Store traits + truths for a list, but only if its items are still the ones the profile was built
 * from (the user may have edited the list while the request was in flight).
 */
export function setProfile(state: ListsState, listId: string, profile: RuleProfile, builtFromKey: string): ListsState {
  const list = findList(state, listId);
  if (!list || itemsKey(list) !== builtFromKey) return state;
  return replaceList(state, { ...list, profile, lastResults: null });
}

/** Store a match run, under the same staleness guard. */
export function setResults(state: ListsState, listId: string, results: RecommendResponse, builtFromKey: string): ListsState {
  const list = findList(state, listId);
  if (!list || itemsKey(list) !== builtFromKey) return state;
  return replaceList(state, { ...list, lastResults: results });
}

/** Apply `fn` to the stored results of a list if they are still the run identified by `generatedAt`. */
export function updateResults(
  state: ListsState,
  listId: string,
  generatedAt: string,
  fn: (r: RecommendResponse) => RecommendResponse,
): ListsState {
  const list = findList(state, listId);
  if (!list?.lastResults || list.lastResults.generatedAt !== generatedAt) return state;
  return replaceList(state, { ...list, lastResults: fn(list.lastResults) });
}

// ---------------------------------------------------------------------------
// Loading / migration
// ---------------------------------------------------------------------------

function isList(v: unknown): v is FavoriteList {
  const l = v as FavoriteList;
  return Boolean(l) && typeof l.id === 'string' && typeof l.name === 'string' && Array.isArray(l.items);
}

/**
 * Turn whatever is in storage into a valid state: the v2 state if present, otherwise the v1
 * single-list keys (`likedItems`) migrated into a "Me" list. The v1 rule profile has an older shape
 * and is dropped; it is rebuilt on the next search.
 */
export function loadFrom(raw: { state?: unknown; legacyItems?: unknown }, env: Env = defaultEnv): ListsState {
  const s = raw.state as Partial<ListsState> | undefined;
  if (s && s.version === STATE_VERSION && Array.isArray(s.lists)) {
    const lists = s.lists.filter(isList).map((l) => ({
      ...l,
      items: l.items.filter((i) => i && typeof i.id === 'string' && typeof i.name === 'string'),
      profile: l.profile ?? null,
      lastResults: l.lastResults ?? null,
    }));
    if (lists.length > 0) {
      const activeListId = lists.some((l) => l.id === s.activeListId) ? (s.activeListId as string) : lists[0].id;
      return { version: STATE_VERSION, lists, activeListId };
    }
  }
  const state = initialState(env);
  if (Array.isArray(raw.legacyItems)) {
    const items = (raw.legacyItems as LikedItem[])
      .filter((i) => i && typeof i.name === 'string' && i.name.trim())
      .slice(0, MAX_ITEMS_PER_LIST)
      .map((i) => ({ ...i, id: typeof i.id === 'string' ? i.id : env.newId() }));
    state.lists[0] = { ...state.lists[0], items };
  }
  return state;
}
