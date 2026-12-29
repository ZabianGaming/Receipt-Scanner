import type { ReceiptSummary } from '@receipts/api/types';
import { api } from './api.ts';
import { findNames, itemsProblem } from './items.ts';
import { onSaved } from './queue.ts';
import { changeDraft, type Draft } from './store.ts';

/** How long to wait for the server. Offline, a receipt is judged by what is on this device. */
const PATIENCE = 5_000;
const NAMES = {
  merchant: 'Merchant', purchaseDate: 'Date', totalMinor: 'Total', categoryId: 'Category', picture: 'Picture',
} satisfies Partial<Record<keyof Draft['doubts'], string>>;

/** What should be looked at before this receipt is saved. Empty when nothing stands out. */
export function problemsOf({ fields, doubts, items, pages }: Draft): string[] {
  const doubted = new Set(Object.keys(doubts));
  if (!fields.merchant) doubted.add('merchant');
  if (!fields.purchaseDate) doubted.add('purchaseDate');
  const total = fields.totalMinor;
  // The review screen gives the total the sign of its tag, so a mismatch would be saved differently here.
  if (total === null || (fields.kind === 'return' && total > 0) || (fields.kind === 'purchase' && total < 0)) doubted.add('totalMinor');
  return [
    ...(pages.length === 1 && pages[0]!.receipts.length > 1 ? ['Several receipts'] : []),
    ...Object.entries(NAMES).filter(([name]) => doubted.has(name)).map(([, label]) => label),
    ...(itemsProblem(items, fields) ? ['Items'] : []),
  ];
}

/** Whether an earlier receipt that isn't uploaded yet looks like the same one. */
export function hasTwin(draft: Draft, drafts: Draft[]): boolean {
  const { purchaseDate, totalMinor, currency } = draft.fields;
  const source = draft.pages[0]?.source;
  return drafts.some((other) => {
    if (other.id === draft.id || other.state === 'reading' || other.createdAt > draft.createdAt || (other.createdAt === draft.createdAt && other.id > draft.id)) return false;
    // Receipts split from one scan share their source.
    const sameFile = other.pages.some((page) => page.source.sha256 === source?.sha256 && page.source.id !== source.id);
    const { fields } = other;
    return sameFile || (purchaseDate !== null && totalMinor !== null && fields.purchaseDate === purchaseDate && fields.totalMinor === totalMinor && fields.currency === currency);
  });
}

const keyOf = ({ id, pages, fields }: Draft) => JSON.stringify([id, pages[0]?.source.sha256, fields.purchaseDate, fields.totalMinor]);
const asked = new Map<string, Promise<ReceiptSummary[] | null>>();
const known = new Map<string, ReceiptSummary[]>();
// What was just saved can be a duplicate of what is still waiting.
onSaved(() => {
  asked.clear();
  known.clear();
});

/** Receipts on the server that look the same, or null when that isn't known. */
export function findSaved(draft: Draft): Promise<ReceiptSummary[] | null> {
  const key = keyOf(draft);
  const source = draft.pages[0]?.source;
  if (!source) return Promise.resolve(null);
  const before = asked.get(key);
  if (before) return before;
  const { purchaseDate: date, totalMinor: total } = draft.fields;
  const answer = api.duplicates({ sha256: source.sha256, source: source.id, ...(date && total !== null ? { date, total: String(total) } : {}) })
    .then(({ sameFile, similar }) => [...sameFile, ...similar.filter((s) => !sameFile.some((f) => f.id === s.id))])
    .catch(() => null);
  asked.set(key, answer);
  void answer.then((found) => {
    if (asked.get(key) !== answer) return;
    if (found) known.set(key, found);
    else asked.delete(key);
  });
  return answer;
}

/** Everything known by now that needs a look. */
export function reviewReasons(draft: Draft, drafts: Draft[]): string[] {
  return [...(known.get(keyOf(draft))?.length || hasTwin(draft, drafts) ? ['Possible duplicate'] : []), ...problemsOf(draft)];
}

/** Adds the known names of a store's items, unless the draft changed meanwhile. */
export async function addKnownNames({ id, version, items, fields: { merchant } }: Draft): Promise<void> {
  const found = await findNames(merchant, items);
  if (!found) return;
  await changeDraft(id, (d) => {
    if (d.state !== 'review' || d.version !== version || d.fields.merchant !== merchant) return;
    d.items = found.apply(d.items);
    if (found.complete) d.namedFor = merchant;
  });
}

const named = new Set<string>();
/** What the review screen also looks up: whether it was saved before, and the names of its items. */
export async function lookUp(draft: Draft): Promise<void> {
  if (!navigator.onLine) return;
  const key = `${draft.id} ${draft.version} ${draft.fields.merchant}`;
  const jobs: Promise<unknown>[] = [findSaved(draft)];
  if (draft.fields.merchant && draft.namedFor !== draft.fields.merchant && !named.has(key)) {
    named.add(key);
    jobs.push(addKnownNames(draft));
  }
  await Promise.race([Promise.allSettled(jobs), new Promise((resolve) => setTimeout(resolve, PATIENCE))]);
}
