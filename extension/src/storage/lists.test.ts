import type { RecommendResponse, RuleProfile } from '@product-recommender/shared';
import { describe, expect, it } from 'vitest';
import {
  activeList,
  addItem,
  createList,
  deleteList,
  initialState,
  itemsKey,
  loadFrom,
  MAX_LISTS,
  removeItem,
  renameList,
  selectList,
  setProfile,
  setResults,
  updateResults,
  type Env,
  type ListsState,
  type Result,
} from './lists';

function testEnv(): Env {
  let n = 0;
  return { now: () => '2026-12-15T00:00:00.000Z', newId: () => `id${++n}` };
}

function ok(r: Result): ListsState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

const profile = { traits: { category: 'x' }, truths: { status: 'ok' } } as unknown as RuleProfile;
const results = { generatedAt: 'run1', candidates: [], query: 'q', droppedCount: 0, issues: [], mock: true } as RecommendResponse;

describe('favorite lists', () => {
  it('starts with one empty "Me" list, selected', () => {
    const s = initialState(testEnv());
    expect(s.lists.map((l) => l.name)).toEqual(['Me']);
    expect(activeList(s).items).toEqual([]);
  });

  it('creates lists and selects the new one', () => {
    const env = testEnv();
    let s = initialState(env);
    s = ok(createList(s, '  Mom  ', env));
    s = ok(createList(s, "Sam's gift", env));
    expect(s.lists.map((l) => l.name)).toEqual(['Me', 'Mom', "Sam's gift"]);
    expect(activeList(s).name).toBe("Sam's gift");
  });

  it('rejects empty, too long and duplicate (case-insensitive) names', () => {
    const env = testEnv();
    const s = ok(createList(initialState(env), 'Mom', env));
    expect(createList(s, '   ', env)).toMatchObject({ ok: false, error: expect.stringMatching(/name/) });
    expect(createList(s, 'x'.repeat(41), env)).toMatchObject({ ok: false });
    expect(createList(s, 'mom', env)).toMatchObject({ ok: false, error: expect.stringMatching(/already/) });
  });

  it('caps the number of lists', () => {
    const env = testEnv();
    let s = initialState(env);
    for (let i = 1; i < MAX_LISTS; i++) s = ok(createList(s, `L${i}`, env));
    expect(createList(s, 'one more', env).ok).toBe(false);
  });

  it('renames a list, allowing a case change of its own name but not another list’s name', () => {
    const env = testEnv();
    let s = ok(createList(initialState(env), 'mom', env));
    const momId = activeList(s).id;
    s = ok(renameList(s, momId, 'Mom', env));
    expect(activeList(s).name).toBe('Mom');
    expect(renameList(s, momId, 'me', env)).toMatchObject({ ok: false });
    expect(renameList(s, 'nope', 'X', env)).toMatchObject({ ok: false });
  });

  it('selects lists independently and keeps each list’s items separate', () => {
    const env = testEnv();
    let s = initialState(env);
    const meId = activeList(s).id;
    s = ok(addItem(s, meId, { name: 'Running shoes' }, env));
    s = ok(createList(s, 'Mom', env));
    const momId = activeList(s).id;
    s = ok(addItem(s, momId, { name: 'Silk scarf' }, env));
    expect(activeList(s).items.map((i) => i.name)).toEqual(['Silk scarf']);
    s = ok(selectList(s, meId));
    expect(activeList(s).items.map((i) => i.name)).toEqual(['Running shoes']);
    expect(selectList(s, 'missing').ok).toBe(false);
  });

  it('deleting the active list selects another; deleting the last leaves a fresh "Me"', () => {
    const env = testEnv();
    let s = initialState(env);
    const meId = activeList(s).id;
    s = ok(createList(s, 'Mom', env));
    const momId = activeList(s).id;
    s = ok(deleteList(s, momId, env));
    expect(s.lists.map((l) => l.id)).toEqual([meId]);
    expect(s.activeListId).toBe(meId);
    s = ok(addItem(s, meId, { name: 'thing' }, env));
    s = ok(deleteList(s, meId, env));
    expect(s.lists).toHaveLength(1);
    expect(activeList(s)).toMatchObject({ name: 'Me', items: [] });
    expect(activeList(s).id).not.toBe(meId);
  });

  it('deleting a non-active list keeps the selection', () => {
    const env = testEnv();
    let s = initialState(env);
    const meId = activeList(s).id;
    s = ok(createList(s, 'Mom', env));
    const momId = activeList(s).id;
    s = ok(selectList(s, meId));
    s = ok(deleteList(s, momId, env));
    expect(s.activeListId).toBe(meId);
  });

  it('adding the same product again (by URL or name) updates it instead of duplicating', () => {
    const env = testEnv();
    let s = initialState(env);
    const id = s.activeListId;
    s = ok(addItem(s, id, { name: 'Cream', url: 'https://a.example/cream' }, env));
    s = ok(addItem(s, id, { name: 'Cream v2', url: 'https://a.example/cream', inciText: 'Water, Ceramide NP' }, env));
    s = ok(addItem(s, id, { name: 'CREAM V2' }, env));
    expect(activeList(s).items).toHaveLength(1);
    expect(activeList(s).items[0]).toMatchObject({ name: 'CREAM V2', inciText: 'Water, Ceramide NP' });
    expect(addItem(s, id, { name: '  ' }, env).ok).toBe(false);
  });

  it('each list stores its own traits; changing items clears that list’s traits and results only', () => {
    const env = testEnv();
    let s = initialState(env);
    const meId = s.activeListId;
    s = ok(addItem(s, meId, { name: 'A' }, env));
    s = ok(createList(s, 'Mom', env));
    const momId = s.activeListId;
    s = ok(addItem(s, momId, { name: 'B' }, env));

    const meKey = itemsKey(s.lists.find((l) => l.id === meId)!);
    const momKey = itemsKey(s.lists.find((l) => l.id === momId)!);
    s = setProfile(s, meId, profile, meKey);
    s = setProfile(s, momId, profile, momKey);
    s = setResults(s, momId, results, momKey);

    s = ok(addItem(s, meId, { name: 'C' }, env));
    expect(s.lists.find((l) => l.id === meId)!.profile).toBeNull();
    expect(s.lists.find((l) => l.id === momId)!.profile).toBe(profile);
    expect(s.lists.find((l) => l.id === momId)!.lastResults).toBe(results);

    const itemId = s.lists.find((l) => l.id === momId)!.items[0].id;
    s = ok(removeItem(s, momId, itemId, env));
    expect(s.lists.find((l) => l.id === momId)!).toMatchObject({ items: [], profile: null, lastResults: null });
  });

  it('drops a profile or results built from items that have since changed (race guard)', () => {
    const env = testEnv();
    let s = ok(addItem(initialState(env), 'id1', { name: 'A' }, env));
    const staleKey = itemsKey(activeList(s));
    s = ok(addItem(s, 'id1', { name: 'B' }, env));
    expect(setProfile(s, 'id1', profile, staleKey)).toBe(s);
    expect(setResults(s, 'id1', results, staleKey)).toBe(s);
  });

  it('updateResults only touches the run it was started for', () => {
    const env = testEnv();
    let s = ok(addItem(initialState(env), 'id1', { name: 'A' }, env));
    s = setResults(s, 'id1', results, itemsKey(activeList(s)));
    const touched = updateResults(s, 'id1', 'run1', (r) => ({ ...r, query: 'updated' }));
    expect(activeList(touched).lastResults?.query).toBe('updated');
    expect(updateResults(s, 'id1', 'older-run', (r) => ({ ...r, query: 'x' }))).toBe(s);
  });
});

describe('loading from storage', () => {
  it('migrates v1 single-list items into a "Me" list and drops the old-shape profile', () => {
    const s = loadFrom({ legacyItems: [{ id: 'a', name: 'Glazing Milk' }, { name: '' }, { name: 'No id' }] }, testEnv());
    expect(s.lists).toHaveLength(1);
    expect(activeList(s).name).toBe('Me');
    expect(activeList(s).items.map((i) => i.name)).toEqual(['Glazing Milk', 'No id']);
    expect(activeList(s).items.every((i) => typeof i.id === 'string')).toBe(true);
    expect(activeList(s).profile).toBeNull();
  });

  it('keeps a valid v2 state and repairs a dangling active id', () => {
    const env = testEnv();
    const s = ok(createList(initialState(env), 'Mom', env));
    const loaded = loadFrom({ state: { ...s, activeListId: 'gone' } }, env);
    expect(loaded.lists.map((l) => l.name)).toEqual(['Me', 'Mom']);
    expect(loaded.activeListId).toBe(loaded.lists[0].id);
  });

  it('falls back to a fresh state on garbage', () => {
    expect(loadFrom({ state: { version: 2, lists: [{ nope: true }] } }, testEnv()).lists.map((l) => l.name)).toEqual(['Me']);
    expect(loadFrom({ state: 'junk' }, testEnv()).lists).toHaveLength(1);
  });
});
