import type { ClaimCheck, PageProduct, RecommendResponse, ServerInfo } from '@product-recommender/shared';
import {
  activeList,
  addItem,
  createList,
  deleteList,
  itemsKey,
  removeItem,
  renameList,
  selectList,
  setProfile,
  setResults,
  updateResults,
  type ListsState,
  type Result,
} from '../storage/lists';
import { loadState, updateState } from '../storage/local-store';
import { API_BASE_URL } from '../config';
import { auditPageProduct, buildRuleProfile, fetchDeals, fetchRecommendations, getServerInfo, pollCheck } from './api';
import { h, renderAudit, renderDeals, renderProfile, renderResults } from './render';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const el = {
  banner: $<HTMLDivElement>('mode-banner'),
  listSelect: $<HTMLSelectElement>('list-select'),
  listNew: $<HTMLButtonElement>('list-new'),
  listRename: $<HTMLButtonElement>('list-rename'),
  listDelete: $<HTMLButtonElement>('list-delete'),
  listForm: $<HTMLFormElement>('list-form'),
  listName: $<HTMLInputElement>('list-name'),
  listFormSubmit: $<HTMLButtonElement>('list-form-submit'),
  listFormCancel: $<HTMLButtonElement>('list-form-cancel'),
  listError: $<HTMLDivElement>('list-error'),
  itemsHeading: $<HTMLHeadingElement>('items-heading'),
  likedForm: $<HTMLFormElement>('add-liked-form'),
  likedInput: $<HTMLInputElement>('liked-name'),
  addLikedBtn: $<HTMLButtonElement>('add-liked-btn'),
  saveCurrentBtn: $<HTMLButtonElement>('save-current-btn'),
  likedList: $<HTMLUListElement>('liked-list'),
  itemsError: $<HTMLDivElement>('items-error'),
  goal: $<HTMLInputElement>('goal'),
  findBtn: $<HTMLButtonElement>('find-btn'),
  progress: $<HTMLOListElement>('progress'),
  findError: $<HTMLDivElement>('find-error'),
  profileOut: $<HTMLDivElement>('profile-output'),
  resultsOut: $<HTMLDivElement>('results-output'),
  auditClaim: $<HTMLInputElement>('audit-claim'),
  auditBtn: $<HTMLButtonElement>('audit-page-btn'),
  auditError: $<HTMLDivElement>('audit-error'),
  auditOut: $<HTMLDivElement>('audit-output'),
};

let state: ListsState;
let busy = false;
let listFormMode: 'create' | 'rename' = 'create';
let deleteArmedUntil = 0;
const polling = new Set<string>();

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function renderBanner(info: ServerInfo | null, error?: string): void {
  el.banner.hidden = false;
  if (error) {
    el.banner.className = 'banner error-banner';
    el.banner.textContent = error;
  } else if (info?.mode === 'mock') {
    el.banner.className = 'banner mock-banner';
    el.banner.textContent =
      'MOCK MODE: the server is using fixture data. Nothing below is a real product, truth, verification or deal.';
  } else {
    el.banner.hidden = true;
  }
}

function render(): void {
  const list = activeList(state);

  el.listSelect.replaceChildren(
    ...state.lists.map((l) => {
      const opt = h('option', { value: l.id }, `${l.name} (${l.items.length})`);
      opt.selected = l.id === list.id;
      return opt;
    }),
  );
  el.itemsHeading.textContent = `Favorites in “${list.name}”`;

  el.likedList.replaceChildren(
    ...list.items.map((item) => {
      const remove = h('button', { type: 'button', class: 'icon-btn', title: `Remove ${item.name}`, 'aria-label': `Remove ${item.name}` }, '✕');
      remove.disabled = busy;
      remove.addEventListener('click', () => void mutate((s) => removeItem(s, list.id, item.id), el.itemsError));
      return h('li', { class: 'item-row' }, h('span', { class: 'item-name' }, item.name, item.inciText ? h('span', { class: 'muted' }, ' · specs saved') : null), remove);
    }),
  );
  if (list.items.length === 0) {
    el.likedList.replaceChildren(h('li', { class: 'muted' }, 'No favorites yet. Add products this person enjoyed.'));
  }

  el.profileOut.replaceChildren(list.profile ? renderProfile(list.profile) : '');
  el.resultsOut.replaceChildren(list.lastResults ? renderResults(list.lastResults, onShowDeals) : '');

  for (const b of [el.listNew, el.listRename, el.listDelete, el.addLikedBtn, el.saveCurrentBtn, el.findBtn, el.auditBtn]) b.disabled = busy;
  el.listSelect.disabled = busy;
  el.likedInput.disabled = busy;
  el.findBtn.disabled = busy || list.items.length === 0;
  el.findBtn.textContent = busy ? 'Working…' : list.profile ? 'Find matches again' : 'Find matches';
  el.listDelete.textContent = Date.now() < deleteArmedUntil ? `Delete “${list.name}”?` : 'Delete';
}

function setError(target: HTMLElement, message = ''): void {
  target.textContent = message;
}

/** Apply a list operation, persist it, re-render; show its validation error if it has one. */
async function mutate(op: (s: ListsState) => Result, errorEl: HTMLElement): Promise<boolean> {
  let error = '';
  state = await updateState((s) => {
    const r = op(s);
    if (!r.ok) {
      error = r.error;
      return s;
    }
    return r.state;
  });
  setError(errorEl, error);
  render();
  return !error;
}

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

function openListForm(mode: 'create' | 'rename'): void {
  listFormMode = mode;
  el.listForm.hidden = false;
  el.listName.value = mode === 'rename' ? activeList(state).name : '';
  el.listFormSubmit.textContent = mode === 'rename' ? 'Rename' : 'Create';
  el.listName.focus();
  setError(el.listError);
}

el.listNew.addEventListener('click', () => openListForm('create'));
el.listRename.addEventListener('click', () => openListForm('rename'));
el.listFormCancel.addEventListener('click', () => {
  el.listForm.hidden = true;
  setError(el.listError);
});
el.listForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = el.listName.value;
  const id = activeList(state).id;
  const ok = await mutate((s) => (listFormMode === 'rename' ? renameList(s, id, name) : createList(s, name)), el.listError);
  if (ok) el.listForm.hidden = true;
});

el.listSelect.addEventListener('change', () => {
  const id = el.listSelect.value;
  deleteArmedUntil = 0;
  el.auditOut.textContent = 'Uses the traits of the selected list.';
  void mutate((s) => selectList(s, id), el.listError);
});

// Two-step delete instead of confirm(): first click arms, second click (within 4s) deletes.
el.listDelete.addEventListener('click', () => {
  if (Date.now() < deleteArmedUntil) {
    deleteArmedUntil = 0;
    const id = activeList(state).id;
    void mutate((s) => deleteList(s, id), el.listError);
    return;
  }
  deleteArmedUntil = Date.now() + 4000;
  render();
  setTimeout(render, 4100);
});

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------

el.likedForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = el.likedInput.value;
  const id = activeList(state).id;
  if (await mutate((s) => addItem(s, id, { name }), el.itemsError)) el.likedInput.value = '';
});

function extractActiveTab(): Promise<PageProduct> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type: 'EXTRACT_ACTIVE_PAGE' }, (res) => {
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      if (!res?.ok) return reject(new Error(res?.error ?? 'Failed to read the current page.'));
      resolve(res.product as PageProduct);
    });
  });
}

el.saveCurrentBtn.addEventListener('click', async () => {
  setError(el.itemsError);
  try {
    const product = await extractActiveTab();
    const id = activeList(state).id;
    await mutate((s) => addItem(s, id, { name: product.title, url: product.url, inciText: product.inciRaw }), el.itemsError);
  } catch (err) {
    setError(el.itemsError, err instanceof Error ? err.message : String(err));
  }
});

// ---------------------------------------------------------------------------
// Find matches: traits -> truths -> search -> verification
// ---------------------------------------------------------------------------

const STEPS = ['Reading what the favorites share (AI)', 'Asking Axioms.ai for category truths', 'Searching the web and checking claims and stores'];

function showProgress(done: number): void {
  el.progress.hidden = false;
  el.progress.replaceChildren(
    ...STEPS.map((s, i) => h('li', { class: i < done ? 'done' : i === done ? 'active' : '' }, s)),
  );
}

el.findBtn.addEventListener('click', async () => {
  const list = activeList(state);
  if (list.items.length === 0) return;
  const listId = list.id;
  const key = itemsKey(list);
  busy = true;
  setError(el.findError);
  render();
  try {
    // Reuse the stored traits + truths unless Axioms could not be reached last time.
    let profile = list.profile && list.profile.truths.status !== 'unavailable' ? list.profile : null;
    if (!profile) {
      showProgress(0);
      profile = await buildRuleProfile(list.items);
      const built = profile;
      state = await updateState((s) => setProfile(s, listId, built, key));
      render();
    }
    showProgress(2);
    const results = await fetchRecommendations(profile, el.goal.value.trim() || undefined);
    state = await updateState((s) => setResults(s, listId, results, key));
    showProgress(3);
    void pollPending(listId, results);
  } catch (err) {
    setError(el.findError, err instanceof Error ? err.message : String(err));
  } finally {
    busy = false;
    el.progress.hidden = true;
    render();
  }
});

/** Poll /api/check/:id for claims Axioms is still grading, updating the stored results in place. */
async function pollPending(listId: string, results: RecommendResponse): Promise<void> {
  const runKey = `${listId}:${results.generatedAt}`;
  if (polling.has(runKey)) return;
  polling.add(runKey);
  try {
    let current = results;
    for (let attempt = 0; attempt < 20; attempt++) {
      const pending = current.candidates.flatMap((c) => c.claims).filter((c) => c.status === 'pending' && c.checkId);
      if (pending.length === 0) return;
      const wait = Math.max(1500, Math.min(...pending.map((c) => c.retryAfterMs ?? 2000)));
      await new Promise((r) => setTimeout(r, wait));
      const updates = new Map<string, ClaimCheck>();
      for (const c of pending) {
        try {
          updates.set(c.checkId!, await pollCheck(c.checkId!, c.claim));
        } catch {
          // Network hiccup: try again next round.
        }
      }
      state = await updateState((s) =>
        updateResults(s, listId, results.generatedAt, (r) => ({
          ...r,
          candidates: r.candidates.map((cand) => {
            const claims = cand.claims.map((cl) => {
              const u = cl.checkId ? updates.get(cl.checkId) : undefined;
              return u ? { ...u, claim: cl.claim, checkId: u.checkId ?? cl.checkId } : cl;
            });
            return { ...cand, claims, verifiedCount: claims.filter((cl) => cl.status === 'verified').length };
          }),
        })),
      );
      const stored = state.lists.find((l) => l.id === listId)?.lastResults;
      if (!stored || stored.generatedAt !== results.generatedAt) return; // replaced by a newer run
      current = stored;
      if (!busy) render();
    }
  } finally {
    polling.delete(runKey);
  }
}

async function onShowDeals(merchant: string, mount: HTMLElement): Promise<void> {
  mount.replaceChildren(h('div', { class: 'muted small' }, 'Asking SimplyCodes…'));
  try {
    mount.replaceChildren(renderDeals(await fetchDeals(merchant)));
  } catch (err) {
    mount.replaceChildren(h('div', { class: 'error' }, err instanceof Error ? err.message : String(err)));
  }
}

// ---------------------------------------------------------------------------
// Audit the current page
// ---------------------------------------------------------------------------

el.auditBtn.addEventListener('click', async () => {
  setError(el.auditError);
  const profile = activeList(state).profile;
  if (!profile) {
    setError(el.auditError, 'Run “Find matches” for this list first, so there are traits to check against.');
    return;
  }
  el.auditBtn.disabled = true;
  el.auditOut.textContent = 'Checking this page…';
  try {
    const product = await extractActiveTab();
    el.auditOut.replaceChildren(renderAudit(await auditPageProduct(product, profile, el.auditClaim.value.trim() || undefined)));
  } catch (err) {
    el.auditOut.textContent = '';
    setError(el.auditError, err instanceof Error ? err.message : String(err));
  } finally {
    el.auditBtn.disabled = busy;
  }
});

// ---------------------------------------------------------------------------

async function init(): Promise<void> {
  state = await loadState();
  render();
  try {
    renderBanner(await getServerInfo());
  } catch (err) {
    renderBanner(null, `${err instanceof Error ? err.message : String(err)} (server: ${API_BASE_URL})`);
  }
  // Resume polling for checks that were still pending when the panel was closed.
  for (const l of state.lists) if (l.lastResults) void pollPending(l.id, l.lastResults);
}

void init();
