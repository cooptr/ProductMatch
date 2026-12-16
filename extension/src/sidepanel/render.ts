import type {
  AuditResult,
  Candidate,
  ClaimCheck,
  ClaimCheckStatus,
  DealsResult,
  MerchantCheck,
  Provenance,
  RecommendResponse,
  RuleProfile,
  UpstreamIssue,
} from '@product-recommender/shared';

/**
 * DOM builders for the side panel. Everything is built with createElement/textContent (never
 * innerHTML with data) and links are only emitted for http(s) URLs.
 *
 * House rule: show what was verified, what was not, by whom and when. No prices or savings.
 */

type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | boolean | undefined> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k === 'class') el.className = String(v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return el;
}

export function safeUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}

export function link(url: string | null | undefined, text: string): Node {
  const href = safeUrl(url);
  return href ? h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text) : document.createTextNode(text);
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return 'date unknown';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'date unknown';
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

const mockPill = () => h('span', { class: 'pill mock', title: 'Fixture data from MOCK_MODE. Not real.' }, 'MOCK');

/** "Checked by Axioms.ai · Dec 1, 2026 [MOCK]" */
export function sourceLine(prefix: string, p: Provenance): HTMLElement {
  return h('div', { class: 'source' }, `${prefix} ${p.by} · ${formatDate(p.at)}`, p.mock ? ' ' : null, p.mock ? mockPill() : null);
}

export function issueBox(issue: UpstreamIssue): HTMLElement {
  return h(
    'div',
    { class: `issue issue-${issue.code}` },
    issue.message,
    issue.applyUrl ? ' ' : null,
    issue.applyUrl ? link(issue.applyUrl, 'Request access') : null,
  );
}

// ---------------------------------------------------------------------------
// Claims
// ---------------------------------------------------------------------------

export const CLAIM_LABELS: Record<ClaimCheckStatus, { label: string; tone: 'pass' | 'fail' | 'warn' | 'unknown' }> = {
  verified: { label: 'Verified', tone: 'pass' },
  failed_check: { label: 'Failed check', tone: 'fail' },
  checked_not_settled: { label: 'Checked, not settled', tone: 'warn' },
  not_checkable: { label: 'Not checkable', tone: 'unknown' },
  not_covered: { label: 'Not covered', tone: 'unknown' },
  pending: { label: 'Checking…', tone: 'unknown' },
  check_failed: { label: 'Check failed', tone: 'unknown' },
  budget_deferred: { label: 'Deferred (daily budget)', tone: 'unknown' },
  refused: { label: 'Refused', tone: 'unknown' },
  unavailable: { label: 'Unverified', tone: 'unknown' },
  skipped: { label: 'Not checked', tone: 'unknown' },
};

const GRADED = new Set<ClaimCheckStatus>(['verified', 'failed_check', 'checked_not_settled', 'not_checkable', 'not_covered']);

export function renderClaim(c: ClaimCheck): HTMLElement {
  const meta = CLAIM_LABELS[c.status];
  const graded = GRADED.has(c.status);
  const detail = graded
    ? [c.plainTruth, c.condition ? `Condition: ${c.condition}` : null, c.qualifier].filter(Boolean).join(' ')
    : c.reason ?? (c.status === 'pending' ? 'Axioms.ai is grading this claim.' : null);
  return h(
    'li',
    { class: `claim claim-${c.status}`, 'data-status': c.status },
    h('span', { class: `badge ${meta.tone}` }, meta.label),
    ' ',
    h('span', { class: 'claim-text' }, `“${c.claim}”`),
    detail ? h('div', { class: 'claim-detail' }, detail) : null,
    graded
      ? sourceLine('Checked by', c.provenance)
      : h('div', { class: 'source' }, 'Not verified', c.provenance.mock ? ' ' : null, c.provenance.mock ? mockPill() : null),
  );
}

// ---------------------------------------------------------------------------
// Merchant + deals
// ---------------------------------------------------------------------------

export function renderMerchant(m: MerchantCheck): HTMLElement {
  if (m.status === 'not_found') {
    return h(
      'div',
      { class: 'merchant' },
      `SimplyCodes has no record for ${m.merchant}.`,
      sourceLine('Looked up with', m.provenance),
    );
  }
  if (m.status === 'unavailable') {
    return h('div', { class: 'merchant' }, `Store not checked (${m.merchant}).`, m.issue ? issueBox(m.issue) : null);
  }
  const rate =
    m.testedCount != null && m.workingCount != null
      ? `${m.workingCount} of ${m.testedCount} public codes worked${m.workingRate != null ? ` (${Math.round(m.workingRate * 100)}%)` : ''}`
      : 'no test counts on record';
  return h(
    'div',
    { class: 'merchant' },
    h('strong', {}, m.name ?? m.merchant),
    `: ${rate}. Last tested ${formatDate(m.lastVerifiedAt)}${m.freshness && m.freshness !== 'measured' ? ` (${m.freshness})` : ''}.`,
    m.capsule ? h('div', { class: 'capsule' }, m.capsule) : null,
    sourceLine('Store record from', m.provenance),
  );
}

export function renderDeals(d: DealsResult): HTMLElement {
  if (d.status !== 'ok') {
    return h(
      'div',
      { class: 'deals' },
      d.status === 'not_found' ? `SimplyCodes has no codes on record for ${d.merchant}.` : 'Codes could not be checked.',
      d.issue && d.status !== 'not_found' ? issueBox(d.issue) : null,
    );
  }
  if (d.offers.length === 0) {
    return h('div', { class: 'deals' }, 'SimplyCodes has no verified working codes here right now.', sourceLine('Per', d.provenance));
  }
  return h(
    'div',
    { class: 'deals' },
    d.capsule ? h('div', { class: 'capsule' }, d.capsule) : null,
    h(
      'ul',
      { class: 'offers' },
      ...d.offers.map((o) =>
        h(
          'li',
          {},
          h('span', { class: `badge ${o.verified ? 'pass' : 'unknown'}` }, o.verified ? 'Checkout-tested' : 'Listed, not tested'),
          ' ',
          o.title ?? 'Offer',
          o.lastVerifiedAt ? ` · last worked ${formatDate(o.lastVerifiedAt)}` : '',
          ' · ',
          // Reveal-only: the code itself is never shown here.
          link(o.revealUrl ?? o.storeUrl, o.revealUrl ? 'Reveal on SimplyCodes' : 'Store page'),
        ),
      ),
    ),
    sourceLine('Codes verified by', d.provenance),
  );
}

// ---------------------------------------------------------------------------
// Profile (traits + truths)
// ---------------------------------------------------------------------------

function chips(label: string, values: string[]): HTMLElement {
  return h('div', { class: 'chips' }, h('span', { class: 'chip-label' }, `${label}:`), ' ', values.length ? values.join(', ') : 'none');
}

export function renderProfile(p: RuleProfile): HTMLElement {
  const t = p.traits;
  const truths = p.truths;
  const truthsBody: Child[] = [];
  if (truths.status === 'ok') {
    truthsBody.push(
      h(
        'ul',
        { class: 'laws' },
        ...truths.laws.map((l) => h('li', {}, h('span', { class: `pill tier-${l.tier}`, title: `${l.id} · layer ${l.layer}` }, l.tier), ' ', l.text)),
        ...truths.gates.map((g) => h('li', {}, h('span', { class: 'pill gate', title: g.id }, 'rule-out'), ' ', g.text)),
      ),
      truths.unaddressedTerms.length
        ? h('div', { class: 'muted' }, `Axioms has no rules on: ${truths.unaddressedTerms.slice(0, 8).join(', ')}.`)
        : null,
      sourceLine(`Category truths (${truths.category}${truths.tool === 'axioms_ground' ? ', full shelf' : ''}) from`, truths.provenance),
    );
  } else if (truths.status === 'not_covered') {
    truthsBody.push(h('div', { class: 'muted' }, `Axioms.ai has no truth pack for "${t.category}" yet. Results below are not grounded in category rules.`));
  } else {
    truthsBody.push(
      h('div', { class: 'muted' }, 'No category truths: Axioms.ai could not be consulted. Results below are not grounded in category rules.'),
      truths.issue ? issueBox(truths.issue) : null,
    );
  }

  return h(
    'div',
    { class: 'profile' },
    h('h3', {}, 'Shared traits'),
    t.summary ? h('div', {}, t.summary) : null,
    chips('Category', [t.category]),
    chips('Goals', t.goals),
    chips('Features', t.features),
    chips('Avoid', t.avoid),
    sourceLine('AI-extracted, not verified ·', t.provenance),
    h('h3', {}, 'Category truths'),
    ...truthsBody,
  );
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

export function renderCandidate(c: Candidate, onDeals?: (merchant: string, mount: HTMLElement) => void): HTMLElement {
  const dealsMount = h('div', { class: 'deals-mount' });
  const canDeal = c.merchant?.status === 'ok' && (c.merchant.workingCount ?? 0) > 0 && onDeals;
  const dealsBtn = canDeal
    ? h('button', { type: 'button', class: 'secondary small', 'data-action': 'deals' }, 'Show verified codes')
    : null;
  if (dealsBtn && onDeals && c.merchant) {
    const merchant = c.merchant.merchant;
    dealsBtn.addEventListener('click', () => onDeals(merchant, dealsMount));
  }
  const checked = c.claims.filter((cl) => GRADED.has(cl.status)).length;
  return h(
    'article',
    { class: 'candidate', 'data-id': c.id },
    h('div', { class: 'candidate-head' }, h('strong', {}, link(c.url, c.name)), c.brand ? h('span', { class: 'muted' }, ` · ${c.brand}`) : null),
    h('div', { class: 'muted small' }, `Found on ${hostOf(c.url)}`, c.provenance.mock ? ' ' : null, c.provenance.mock ? mockPill() : null),
    h(
      'div',
      { class: 'summary-line' },
      `${c.verifiedCount} of ${c.claims.length} claims verified`,
      checked < c.claims.length ? ` · ${c.claims.length - checked} not graded` : '',
    ),
    c.fitReasons.length
      ? h(
          'div',
          { class: 'fit' },
          h('div', { class: 'label' }, 'Why it may fit (AI reading of the search result, not verified)'),
          h('ul', {}, ...c.fitReasons.map((r) => h('li', {}, r))),
        )
      : null,
    c.claims.length
      ? h('div', { class: 'claims' }, h('div', { class: 'label' }, 'Claims checked with Axioms.ai'), h('ul', {}, ...c.claims.map(renderClaim)))
      : h('div', { class: 'muted' }, 'No checkable claims found in the search result.'),
    c.merchant ? renderMerchant(c.merchant) : h('div', { class: 'muted small' }, 'Store not checked (not a store page).'),
    dealsBtn,
    dealsMount,
  );
}

export function renderResults(r: RecommendResponse, onDeals?: (merchant: string, mount: HTMLElement) => void): HTMLElement {
  return h(
    'div',
    { class: 'results' },
    h('div', { class: 'muted small' }, `Searched for: ${r.query}`, ` · ${formatDate(r.generatedAt)}`),
    ...r.issues.map(issueBox),
    r.candidates.length === 0
      ? h('div', { class: 'muted' }, 'No specific products found in the search results. Try adding more favorites.')
      : null,
    ...r.candidates.map((c) => renderCandidate(c, onDeals)),
    h('div', { class: 'muted small' }, 'Prices are not shown: no verified live price source. Check the store page.'),
  );
}

export function renderAudit(a: AuditResult): HTMLElement {
  return h(
    'div',
    { class: 'audit' },
    h('div', {}, h('strong', {}, a.product.title), a.mock ? ' ' : null, a.mock ? mockPill() : null),
    h(
      'ul',
      { class: 'findings' },
      ...a.findings.map((f) => h('li', {}, h('span', { class: `badge ${f.status}` }, f.status), ' ', h('strong', {}, f.rule), `: ${f.detail}`)),
    ),
    h('div', { class: 'muted small' }, 'Ingredient checks run locally against your traits; they are not Axioms verdicts.'),
    a.claimChecks.length ? h('ul', { class: 'claims' }, ...a.claimChecks.map(renderClaim)) : null,
    a.merchant ? renderMerchant(a.merchant) : null,
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'unknown site';
  }
}
