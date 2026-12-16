import { defaultEnv, loadFrom, type ListsState } from './lists';

/** chrome.storage.local persistence for the favorite lists. */

const KEY = 'productmatch.lists.v2';
const LEGACY_KEYS = ['likedItems', 'ruleProfile', 'pendingChecks'];

let cache: ListsState | null = null;
let queue: Promise<unknown> = Promise.resolve();

export async function loadState(): Promise<ListsState> {
  if (cache) return cache;
  const raw = await chrome.storage.local.get([KEY, 'likedItems']);
  const state = loadFrom({ state: raw[KEY], legacyItems: raw.likedItems }, defaultEnv);
  if (!raw[KEY]) {
    await chrome.storage.local.set({ [KEY]: state });
    await chrome.storage.local.remove(LEGACY_KEYS);
  }
  cache = state;
  return state;
}

/**
 * Read-modify-write, serialized so two handlers (e.g. a finished search and a poll) cannot
 * overwrite each other's changes.
 */
export function updateState(fn: (state: ListsState) => ListsState): Promise<ListsState> {
  const run = queue.then(async () => {
    const next = fn(await loadState());
    cache = next;
    await chrome.storage.local.set({ [KEY]: next });
    return next;
  });
  queue = run.catch(() => undefined);
  return run;
}
