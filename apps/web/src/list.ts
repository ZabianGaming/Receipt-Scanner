import type { Category, MerchantSummary, ReceiptKind, ReceiptPage, ReceiptSummary, Sort, Total } from '@receipts/api/types';
import { loadCategories, savedCategories } from './categories.ts';
import { api, fileUrl, Offline, SignInRequired } from './api.ts';
import { byId, choose, h, icon, message, openSheet } from './dom.ts';
import { amountInput, amountText, fullDate, KIND_NAMES, monthName, plural, readAmount, shortDate } from './format.ts';
import { periodDays, periodOf, periodPicker, type Period } from './period.ts';
import { sendWaiting } from './queue.ts';
import { go, loadMerchants, savedMerchants } from './router.ts';
import { changeDraft, onDraft, readCache, readDrafts, removeDraft, writeCache, type Draft } from './store.ts';

const SORT_NAMES: Record<Sort, string> = {
  newest: 'Newest first', oldest: 'Oldest first', added: 'Recently added', highest: 'Highest total', lowest: 'Lowest total', merchant: 'Merchant A–Z',
};
const FILTERS = ['merchant', 'category', 'kind', 'from', 'to', 'min', 'max', 'sort', 'q'];
/** An exchange is found by both. */
const KIND_FILTERS: Partial<Record<ReceiptKind, string>> = { purchase: 'Purchases', return: 'Returns' };
const SEARCH_PAUSE = 300;

/** Whichever of the receipt picture or an icon can be shown. */
function picture(receipt: ReceiptSummary): Node {
  const fallback = () => h('span', { class: 'icon-tile', 'data-tint': 'violet' }, icon('receipt'));
  if (!receipt.thumbnailId) return fallback();
  const image = h('img', { class: 'receipt-picture', alt: '', loading: 'lazy', src: fileUrl(receipt.thumbnailId) });
  image.addEventListener('error', () => image.replaceWith(fallback()));
  return image;
}

export function receiptRow(receipt: ReceiptSummary, date: (iso: string) => string = shortDate): HTMLLIElement {
  const search = `receipt=${receipt.id}`;
  const open = (event: MouseEvent) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    go(search);
  };
  const total = receipt.totalMinor;
  const amountClass = `receipt-amount${total === null ? ' unknown' : total < 0 ? ' refund' : ''}`;
  return h('li', {},
    h('a', { class: 'row', href: `/receipts/?${search}`, onclick: open }, picture(receipt),
      h('span', { class: 'row-copy' }, h('span', { class: 'row-title' }, receipt.merchant || 'Unknown merchant'),
        h('span', { class: 'row-meta' }, [receipt.purchaseDate ? date(receipt.purchaseDate) : 'No date', receipt.category, receipt.kind && receipt.kind !== 'purchase' && KIND_NAMES[receipt.kind]].filter(Boolean).join(' · '))),
      h('span', { class: amountClass }, amountText(total, receipt.currency))));
}

let query = new URLSearchParams();
let shown: ReceiptSummary[] = [];
let next: string | null = null;
let version = 0;
let loading = false;
let merchants: MerchantSummary[] = [];
let categories: Category[] = [];

/** The month or year the list is limited to, if any. */
export const shownPeriod = (): Period | null => periodOf(query.get('from'), query.get('to'));

function renderResults(): void {
  const sort = query.get('sort') ?? 'newest';
  const grouped = sort === 'newest' || sort === 'oldest';
  const groups: { title: string; receipts: ReceiptSummary[] }[] = [];
  for (const receipt of shown) {
    const title = !grouped ? SORT_NAMES[sort as Sort] : receipt.purchaseDate ? monthName(receipt.purchaseDate) : 'Unknown date';
    if (groups.at(-1)?.title !== title) groups.push({ title, receipts: [] });
    groups.at(-1)!.receipts.push(receipt);
  }
  byId('results').replaceChildren(...groups.map(({ title, receipts }) =>
    h('section', {}, h('div', { class: 'section-heading month-heading' }, h('h2', {}, title)),
      h('ul', { class: 'card rows' }, ...receipts.map((receipt) => receiptRow(receipt, grouped ? shortDate : fullDate))))));
}

const isFiltered = () => FILTERS.some((name) => name !== 'sort' && query.has(name));

function renderStatus(count: number | null, note = '', totals: Total[] | null = null): void {
  let text = note;
  if (!text && count !== null) {
    if (!count) text = isFiltered() ? 'No receipts match.' : 'No receipts yet. Tap Add Receipt to add your first one.';
    else if (isFiltered()) text = [plural(count, 'receipt'), ...(totals ?? []).map(({ minor, currency }) => amountText(minor, currency))].join(' · ');
  }
  byId('list-status').textContent = text;
}

function apiQuery(): URLSearchParams {
  const wanted = new URLSearchParams();
  for (const name of FILTERS) if (query.get(name)) wanted.set(name, query.get(name)!);
  return wanted;
}

/** Loads the list from the start. The unfiltered list appears at once from the saved copy. */
export async function refreshList(): Promise<void> {
  const mine = ++version;
  const wanted = apiQuery();
  const plain = !wanted.size;
  if (plain && !shown.length) {
    const saved = await readCache<ReceiptPage>('list');
    if (mine !== version) return;
    if (saved && !shown.length) {
      shown = saved.receipts;
      renderResults();
    }
  }
  try {
    const page = await api.list(wanted);
    if (mine !== version) return;
    ({ next } = page);
    const changed = JSON.stringify(page.receipts) !== JSON.stringify(shown);
    shown = page.receipts;
    if (changed) renderResults();
    renderStatus(page.count, '', page.totals);
    if (plain) await writeCache('list', page);
  } catch (error) {
    if (mine !== version) return;
    next = null;
    if (!plain) {
      shown = [];
      renderResults();
    }
    const offline = error instanceof Offline || error instanceof SignInRequired;
    renderStatus(null, offline && plain && shown.length ? 'Showing the receipts saved on this device.' : message(error));
  }
}

async function loadMore(): Promise<void> {
  if (!next || loading) return;
  loading = true;
  const mine = version;
  try {
    const wanted = apiQuery();
    wanted.set('cursor', next);
    const page = await api.list(wanted);
    if (mine !== version) return;
    ({ next } = page);
    shown = [...shown, ...page.receipts];
    renderResults();
  } catch (error) {
    if (mine === version) renderStatus(null, message(error));
  } finally {
    loading = false;
  }
}

function setFilters(changes: Record<string, string | null>): void {
  const wanted = apiQuery();
  for (const [name, value] of Object.entries(changes)) {
    if (value) wanted.set(name, value);
    else wanted.delete(name);
  }
  go(wanted.toString(), { replace: true });
}

function renderChips(): void {
  const merchant = query.get('merchant');
  const [from, to, min, max] = ['from', 'to', 'min', 'max'].map((name) => query.get(name));
  const dollars = (minor: string) => amountText(Number(minor), 'USD');
  const active: [string, Record<string, null>][] = [];
  if (merchant) active.push([merchants.find((m) => m.id === merchant)?.name ?? 'Merchant', { merchant: null }]);
  const category = query.get('category');
  if (category) active.push([category === 'none' ? 'No category' : (categories.find((c) => c.id === category)?.name ?? 'Category'), { category: null }]);
  const kind = query.get('kind') as ReceiptKind | null;
  if (kind) active.push([KIND_FILTERS[kind] ?? kind, { kind: null }]);
  const period = shownPeriod();
  if (!period && (from || to)) active.push([from && to ? `${fullDate(from)} – ${fullDate(to)}` : from ? `From ${fullDate(from)}` : `Until ${fullDate(to!)}`, { from: null, to: null }]);
  if (min || max) active.push([min && max ? `${dollars(min)} – ${dollars(max)}` : min ? `At least ${dollars(min)}` : `At most ${dollars(max!)}`, { min: null, max: null }]);
  const sort = query.get('sort') as Sort | null;
  if (sort && sort !== 'newest') active.push([SORT_NAMES[sort] ?? sort, { sort: null }]);
  byId('chips').replaceChildren(
    periodPicker(period, (next) => setFilters(next ? periodDays(next) : { from: null, to: null }), { all: true, label: from || to ? 'Some dates' : 'All dates' }),
    h('button', { type: 'button', class: 'chip', 'aria-haspopup': 'dialog', onclick: openFilters }, 'Filter and sort'),
    ...active.map(([label, clear]) => h('button', { type: 'button', class: 'chip', 'aria-pressed': 'true', 'aria-label': `Remove filter: ${label}`, onclick: () => setFilters(clear) }, `${label}  ✕`)),
  );
}

function openFilters(): void {
  const value = (name: string) => query.get(name) ?? '';
  const amount = (name: string) => h('input', { inputmode: 'decimal', placeholder: 'Any', value: value(name) && amountInput(Number(value(name))) });
  const inputs = {
    sort: h('select', {}, ...Object.entries(SORT_NAMES).map(([key, label]) => h('option', { value: key }, label))),
    merchant: h('select', {}, h('option', { value: '' }, 'All merchants'), ...merchants.filter((m) => m.count || m.id === value('merchant')).map((m) => h('option', { value: m.id }, `${m.name} (${m.count})`))),
    category: h('select', {}, h('option', { value: '' }, 'All categories'), ...categories.map((c) => h('option', { value: c.id }, c.name)), h('option', { value: 'none' }, 'No category')),
    kind: h('select', {}, h('option', { value: '' }, 'Purchases and returns'), ...Object.entries(KIND_FILTERS).map(([key, label]) => h('option', { value: key }, label))),
    from: h('input', { type: 'date', value: value('from') }),
    to: h('input', { type: 'date', value: value('to') }),
    min: amount('min'),
    max: amount('max'),
  };
  inputs.sort.value = value('sort') || 'newest';
  inputs.merchant.value = value('merchant');
  inputs.category.value = value('category');
  inputs.kind.value = value('kind');
  const cents = (input: HTMLInputElement) => {
    const minor = readAmount(input.value);
    input.toggleAttribute('data-wrong', minor === undefined);
    input.setAttribute('aria-invalid', String(minor === undefined));
    return minor;
  };
  openSheet('Filter and sort', (close) => [
    h('form', { class: 'form', novalidate: true, onsubmit: (event: Event) => {
      event.preventDefault();
      const min = cents(inputs.min);
      const max = cents(inputs.max);
      if (min === undefined || max === undefined) return;
      close();
      setFilters({
        sort: inputs.sort.value === 'newest' ? null : inputs.sort.value, merchant: inputs.merchant.value, category: inputs.category.value, kind: inputs.kind.value, from: inputs.from.value, to: inputs.to.value,
        min: min === null ? null : String(min), max: max === null ? null : String(max),
      });
    } },
      h('label', {}, 'Sort', inputs.sort), h('label', {}, 'Merchant', inputs.merchant), h('label', {}, 'Category', inputs.category), h('label', {}, 'Type', inputs.kind),
      h('div', { class: 'pair' }, h('label', {}, 'From', inputs.from), h('label', {}, 'To', inputs.to)),
      h('div', { class: 'pair' }, h('label', {}, 'Lowest total', inputs.min), h('label', {}, 'Highest total', inputs.max)),
      h('button', { type: 'submit', class: 'primary wide' }, 'Show receipts')),
  ]);
}

/** What to do with a receipt that could not be uploaded. */
async function waitingChoices(draft: Draft): Promise<void> {
  const answer = await choose(draft.fields.merchant || 'Receipt', draft.problem?.text ?? 'Waiting to upload. It is safe on this device.', [
    { label: 'Try again', icon: 'refresh-cw' },
    { label: 'Edit', icon: 'pencil' },
    { label: 'Discard', icon: 'trash-2', danger: true },
  ]);
  if (answer === 0) void sendWaiting(true);
  if (answer === 1) {
    await changeDraft(draft.id, (d) => (d.state = 'review'));
    go(`draft=${draft.id}`);
  }
  if (answer === 2 && (await choose('Discard this receipt?', 'It was not uploaded, so it will be gone.', [{ label: 'Discard receipt', icon: 'trash-2', danger: true }])) === 0) await removeDraft(draft.id);
}

async function renderWaiting(): Promise<void> {
  const drafts = await readDrafts();
  const describe = (draft: Draft) => {
    if (draft.state === 'reading') return 'Reading…';
    if (draft.state === 'review') return 'Check and save';
    return draft.problem?.text ?? 'Uploading…';
  };
  byId('waiting').replaceChildren(...(drafts.length ? [
    h('div', { class: 'section-heading month-heading' }, h('h2', {}, 'Not saved yet'), drafts.filter((draft) => draft.state !== 'saving').length > 1
      ? h('button', { type: 'button', class: 'plain', onclick: () => go('page=batch') }, 'Review all')
      : h('span', { class: 'section-note' }, String(drafts.length))),
    h('ul', { class: 'card rows' }, ...drafts.map((draft) => {
      const open = () => (draft.state === 'saving' ? void waitingChoices(draft) : go(`draft=${draft.id}`));
      return h('li', {}, h('button', { type: 'button', class: 'row', onclick: open },
        h('span', { class: 'icon-tile', 'data-tint': draft.problem ? 'red' : draft.state === 'review' ? 'amber' : 'violet' }, icon(draft.problem ? 'triangle-alert' : draft.state === 'review' ? 'pencil' : 'refresh-cw')),
        h('span', { class: 'row-copy' }, h('span', { class: 'row-title' }, draft.fields.merchant || 'New receipt'), h('span', { class: `row-meta${draft.problem ? ' problem' : ''}` }, describe(draft))),
        draft.fields.totalMinor !== null && h('span', { class: 'receipt-amount' }, amountText(draft.fields.totalMinor, draft.fields.currency)), icon('chevron-right', 'chevron')));
    })),
  ] : []));
}

export function showList(wanted: URLSearchParams): void {
  const before = apiQuery().toString();
  query = wanted;
  const search = byId<HTMLInputElement>('search');
  if (document.activeElement !== search) search.value = query.get('q') ?? '';
  if (apiQuery().toString() !== before) shown = [];
  renderChips();
  void renderWaiting();
  void refreshList();
}

export async function refreshMerchants(): Promise<void> {
  [merchants, categories] = await Promise.all([savedMerchants(), savedCategories()]);
  renderChips();
  [merchants, categories] = await Promise.all([loadMerchants().catch(() => merchants), loadCategories().catch(() => categories)]);
  renderChips();
}

export function startList(): void {
  const search = byId<HTMLInputElement>('search');
  let timer: ReturnType<typeof setTimeout>;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => setFilters({ q: search.value.trim() }), SEARCH_PAUSE);
  });
  search.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') search.blur();
  });
  new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) void loadMore();
  }, { root: byId('list-scroll'), rootMargin: '800px' }).observe(byId('more'));
  onDraft(() => void renderWaiting());
}
