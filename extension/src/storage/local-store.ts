import type { LikedItem, RuleProfile } from '@product-recommender/shared';

const KEYS = {
  likedItems: 'likedItems',
  ruleProfile: 'ruleProfile',
  pendingChecks: 'pendingChecks',
} as const;

export interface PendingCheckRecord {
  checkId: string;
  url: string;
  claim: string;
  startedAt: string;
}

/** Read the user's saved liked products from extension local storage. */
export async function getLikedItems(): Promise<LikedItem[]> {
  const result = await chrome.storage.local.get(KEYS.likedItems);
  return (result[KEYS.likedItems] as LikedItem[] | undefined) ?? [];
}

/** Persist the user's liked products list. */
export async function saveLikedItems(items: LikedItem[]): Promise<void> {
  await chrome.storage.local.set({ [KEYS.likedItems]: items });
}

/** Read the cached RuleProfile derived from liked items. */
export async function getRuleProfile(): Promise<RuleProfile | null> {
  const result = await chrome.storage.local.get(KEYS.ruleProfile);
  return (result[KEYS.ruleProfile] as RuleProfile | undefined) ?? null;
}

/** Persist the derived RuleProfile, or clear it when null. */
export async function saveRuleProfile(profile: RuleProfile | null): Promise<void> {
  if (!profile) {
    await chrome.storage.local.remove(KEYS.ruleProfile);
    return;
  }
  await chrome.storage.local.set({ [KEYS.ruleProfile]: profile });
}

/** Track pending async claim checks so MV3 service worker restarts do not lose them. */
export async function getPendingChecks(): Promise<PendingCheckRecord[]> {
  const result = await chrome.storage.local.get(KEYS.pendingChecks);
  return (result[KEYS.pendingChecks] as PendingCheckRecord[] | undefined) ?? [];
}

export async function setPendingChecks(checks: PendingCheckRecord[]): Promise<void> {
  await chrome.storage.local.set({ [KEYS.pendingChecks]: checks });
}
