import type { LikedItem, PageProduct, RuleProfile } from '@product-recommender/shared';
import { getLikedItems, getRuleProfile, saveLikedItems, saveRuleProfile } from '../storage/local-store';
import { auditPageProduct, buildRuleProfile, fetchRecommendations } from './api';

const likedForm = document.getElementById('add-liked-form') as HTMLFormElement;
const likedInput = document.getElementById('liked-name') as HTMLInputElement;
const saveCurrentBtn = document.getElementById('save-current-btn') as HTMLButtonElement;
const likedListEl = document.getElementById('liked-list') as HTMLUListElement;
const buildRulesBtn = document.getElementById('build-rules-btn') as HTMLButtonElement;
const rulesOutputEl = document.getElementById('rules-output') as HTMLDivElement;
const auditPageBtn = document.getElementById('audit-page-btn') as HTMLButtonElement;
const auditOutputEl = document.getElementById('audit-output') as HTMLDivElement;
const recommendBtn = document.getElementById('recommend-btn') as HTMLButtonElement;
const recommendOutputEl = document.getElementById('recommend-output') as HTMLDivElement;

function extractActiveTab(): Promise<PageProduct> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type: 'EXTRACT_ACTIVE_PAGE' }, (res) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (!res?.ok) {
        reject(new Error(res?.error ?? 'Failed to read current page.'));
        return;
      }
      resolve(res.product as PageProduct);
    });
  });
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderLikedItems(items: LikedItem[]): void {
  likedListEl.innerHTML = '';
  for (const item of items) {
    const li = document.createElement('li');
    li.className = 'liked-row';

    const label = document.createElement('span');
    label.className = 'liked-name';
    label.textContent = item.inciText ? `${item.name} (specs saved)` : item.name;

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'icon-btn';
    removeBtn.title = `Remove ${item.name}`;
    removeBtn.textContent = '✕';
    removeBtn.addEventListener('click', () => {
      void removeLikedItem(item.id);
    });

    li.append(label, removeBtn);
    likedListEl.appendChild(li);
  }
}

function renderRules(profile: RuleProfile | null): void {
  if (!profile) {
    rulesOutputEl.textContent = 'Add liked products and click "Build Rules".';
    return;
  }
  const lawsHtml = profile.laws
    .map(
      (law) =>
        `<li><strong>${escapeHtml(law.title)}</strong> (${escapeHtml(law.tier)}): ${escapeHtml(law.summary)}</li>`,
    )
    .join('');
  rulesOutputEl.innerHTML = `
    <div><strong>Category:</strong> ${escapeHtml(profile.category)}</div>
    <div><strong>Avoid:</strong> ${escapeHtml(profile.traits.avoid.join(', ') || 'none')}</div>
    <div><strong>Goals:</strong> ${escapeHtml(profile.traits.goals.join(', ') || 'none')}</div>
    <div><strong>Features:</strong> ${escapeHtml(profile.traits.features.join(', ') || 'none')}</div>
    <ul class="list">${lawsHtml}</ul>
  `;
}

async function rebuildRules(items: LikedItem[]): Promise<void> {
  if (items.length === 0) {
    await saveRuleProfile(null);
    renderRules(null);
    return;
  }
  rulesOutputEl.textContent = 'Extracting traits and querying Axioms...';
  try {
    const profile = await buildRuleProfile(items);
    await saveRuleProfile(profile);
    renderRules(profile);
  } catch (err) {
    rulesOutputEl.textContent = err instanceof Error ? err.message : String(err);
  }
}

async function removeLikedItem(id: string): Promise<void> {
  const items = (await getLikedItems()).filter((item) => item.id !== id);
  await saveLikedItems(items);
  renderLikedItems(items);

  if (items.length === 0) {
    await saveRuleProfile(null);
    renderRules(null);
    return;
  }
  if (await getRuleProfile()) {
    await rebuildRules(items);
  }
}

async function init(): Promise<void> {
  renderLikedItems(await getLikedItems());
  renderRules(await getRuleProfile());
}

likedForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = likedInput.value.trim();
  if (!name) return;
  const items = await getLikedItems();
  items.push({ id: crypto.randomUUID(), name });
  await saveLikedItems(items);
  likedInput.value = '';
  renderLikedItems(items);
  if (await getRuleProfile()) {
    await rebuildRules(items);
  }
});

saveCurrentBtn.addEventListener('click', async () => {
  try {
    const product = await extractActiveTab();
    const items = await getLikedItems();
    const existingIndex = items.findIndex(
      (i) => (i.url && i.url === product.url) || i.name.toLowerCase() === product.title.toLowerCase(),
    );
    const nextItem: LikedItem = {
      id: existingIndex >= 0 ? items[existingIndex].id : crypto.randomUUID(),
      name: product.title,
      url: product.url,
      inciText: product.inciRaw,
    };
    if (existingIndex >= 0) {
      items[existingIndex] = nextItem;
    } else {
      items.push(nextItem);
    }
    await saveLikedItems(items);
    renderLikedItems(items);
    if (await getRuleProfile()) {
      await rebuildRules(items);
    }
  } catch (err) {
    auditOutputEl.textContent = err instanceof Error ? err.message : String(err);
  }
});

buildRulesBtn.addEventListener('click', async () => {
  const items = await getLikedItems();
  if (items.length === 0) {
    rulesOutputEl.textContent = 'Add at least one liked product first.';
    return;
  }
  await rebuildRules(items);
});

auditPageBtn.addEventListener('click', async () => {
  const profile = await getRuleProfile();
  if (!profile) {
    auditOutputEl.textContent = 'Build rules first.';
    return;
  }
  auditOutputEl.textContent = 'Auditing current page...';
  try {
    const product = await extractActiveTab();
    const audit = await auditPageProduct(product, profile);
    auditOutputEl.innerHTML = audit.findings
      .map(
        (f) =>
          `<div><span class="badge ${escapeHtml(f.status)}">${escapeHtml(f.status)}</span> <strong>${escapeHtml(f.rule)}</strong>: ${escapeHtml(f.detail)}</div>`,
      )
      .join('');
  } catch (err) {
    auditOutputEl.textContent = err instanceof Error ? err.message : String(err);
  }
});

recommendBtn.addEventListener('click', async () => {
  const profile = await getRuleProfile();
  if (!profile) {
    recommendOutputEl.textContent = 'Build rules first.';
    return;
  }
  recommendOutputEl.textContent = 'Searching live products...';
  try {
    const { recommendations } = await fetchRecommendations(profile);
    recommendOutputEl.innerHTML =
      recommendations
        .map((r) => `<div><strong>${escapeHtml(r.name)}</strong> — ${escapeHtml(r.notes)}</div>`)
        .join('') || 'No matches found yet.';
  } catch (err) {
    recommendOutputEl.textContent = err instanceof Error ? err.message : String(err);
  }
});

void init();
