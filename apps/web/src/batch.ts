import { makeThumbnail, openPicture } from '@receipts/image-processing';
import { lookUp, reviewReasons } from './checks.ts';
import { h, icon } from './dom.ts';
import { amountText, plural } from './format.ts';
import { onSaved, sendWaiting } from './queue.ts';
import { onProgress } from './reader.ts';
import { back, go, type View } from './router.ts';
import { changeDraft, onDraft, readDraft, readDrafts, readFile, type Draft } from './store.ts';

const isOpen = (draft: Draft) => draft.state !== 'saving';
const needsReview = (draft: Draft, drafts: Draft[]) => draft.state === 'review' && reviewReasons(draft, drafts).length > 0;

/** How often Done waits for lookups that became outdated. */
const MOST_TRIES = 4;

/** Receipts with something to check, in the order they were added. */
export async function toReview(): Promise<Draft[]> {
  const drafts = await readDrafts();
  return drafts.filter((draft) => needsReview(draft, drafts));
}

/** After a receipt was saved, skipped or discarded: the next one with something to check, or else what is left. */
export async function goNext(current: Pick<Draft, 'id' | 'createdAt'>): Promise<void> {
  const others = (await toReview()).filter((draft) => draft.id !== current.id);
  // Skipped ones come around again.
  const next = others.find((draft) => draft.createdAt > current.createdAt) ?? others[0];
  if (next) go(`draft=${next.id}&batch=1`, { replace: true });
  else if ((await readDrafts()).some(isOpen)) back();
  else go('', { replace: true });
}

/** Small pictures, by draft and crop. */
const thumbnails = new Map<string, Blob>();

async function thumbnail({ id }: Draft): Promise<Blob | undefined> {
  const [page] = (await readDraft(id))?.pages ?? [];
  if (!page?.crop) return undefined;
  const key = `${id} ${page.id} ${page.rotation} ${JSON.stringify(page.crop)}`;
  const known = thumbnails.get(key);
  if (known) return known;
  const { blob } = await makeThumbnail(await openPicture(await readFile(page.imageId), page.rotation), page.crop);
  thumbnails.set(key, blob);
  return blob;
}

/** Every receipt that isn't saved yet. **Done** saves those without anything to check. */
export async function batchView(): Promise<View> {
  const cleanups: (() => void)[] = [];
  let left = false;
  const status = h('p', { class: 'page-status', role: 'status' });
  const list = h('ul', { class: 'card rows' });
  const done = h('button', { type: 'button', class: 'primary', onclick: () => void finish() }, icon('check'), 'Done');

  /** Lookups by what they were made for, so that a change is looked up again. */
  const lookups = new Map<string, { key: string; over: boolean; result: Promise<void> }>();
  function look(draft: Draft) {
    const { merchant, purchaseDate, totalMinor } = draft.fields;
    const key = JSON.stringify([draft.version, merchant, purchaseDate, totalMinor]);
    const known = lookups.get(draft.id);
    if (known?.key === key) return known;
    const made = { key, over: false, result: lookUp(draft).then(() => {
      made.over = true;
      void update();
    }) };
    lookups.set(draft.id, made);
    return made;
  }

  async function finish(): Promise<void> {
    done.disabled = true;
    const shown = new Set((await readDrafts()).filter((draft) => draft.state === 'review').map((draft) => draft.id));
    let drafts = await readDrafts();
    // An upload that ends meanwhile makes the lookups outdated, so they are made again.
    for (let tries = 0; tries < MOST_TRIES; tries++) {
      const open = drafts.filter((draft) => shown.has(draft.id) && draft.state === 'review' && !look(draft).over);
      if (!open.length) break;
      await Promise.all(open.map((draft) => look(draft).result));
      drafts = await readDrafts();
    }
    for (const draft of drafts) {
      // One that was read a moment ago hasn't been looked up, so it stays.
      if (draft.state !== 'review' || !look(draft).over || needsReview(draft, drafts)) continue;
      await changeDraft(draft.id, (d) => {
        if (d.state !== 'review' || d.version !== draft.version) return;
        d.state = 'saving';
        delete d.problem;
      });
    }
    void sendWaiting();
    if (!left) go('', { replace: true });
  }

  /** Rows stay the same elements, so a tap isn't lost when something else changes. */
  const rows = new Map<string, { element: HTMLElement; title: HTMLElement; meta: HTMLElement; amount: HTMLElement; tile: HTMLElement; hasPicture: boolean }>();
  function rowOf(id: string) {
    const known = rows.get(id);
    if (known) return known;
    const title = h('span', { class: 'row-title' });
    const meta = h('span', { class: 'row-meta' });
    const amount = h('span', { class: 'receipt-amount' });
    const tile = h('span', { class: 'receipt-picture' });
    const button = h('button', { type: 'button', class: 'row', onclick: () => go(`draft=${id}&batch=1`) },
      tile, h('span', { class: 'row-copy' }, title, meta), amount, icon('chevron-right', 'chevron'));
    const made = { element: h('li', {}, button), title, meta, amount, tile, hasPicture: false };
    rows.set(id, made);
    return made;
  }

  // Photos are large, so only one is open at a time.
  let work: Promise<unknown> = Promise.resolve();
  function showPicture(draft: Draft): void {
    const row = rowOf(draft.id);
    if (row.hasPicture || draft.state === 'reading') return;
    row.hasPicture = true;
    work = work.then(async () => {
      const blob = left ? undefined : await thumbnail(draft);
      if (!blob || left) return;
      const src = URL.createObjectURL(blob);
      cleanups.push(() => URL.revokeObjectURL(src));
      row.tile.replaceChildren(h('img', { class: 'receipt-picture', src, alt: '' }));
    }).catch(() => {});
  }

  function stateOf(draft: Draft, drafts: Draft[]): { name: string; text: string; reasons?: string } {
    if (draft.state === 'reading') return { name: 'reading', text: 'Waiting to be read' };
    if (draft.state === 'saving') return draft.problem ? { name: 'failed', text: draft.problem.text } : { name: 'saving', text: 'Uploading…' };
    const { over } = look(draft);
    const reasons = reviewReasons(draft, drafts);
    if (reasons.length) return { name: 'check', text: 'Needs Review', reasons: reasons.join(', ') };
    return over ? { name: 'scanned', text: 'Scanned' } : { name: 'checking', text: 'Checking…' };
  }

  let version = 0;
  async function update(): Promise<void> {
    const mine = ++version;
    const drafts = await readDrafts();
    if (mine !== version || left) return;
    for (const draft of drafts) {
      const { title, meta, amount, element } = rowOf(draft.id);
      title.textContent = draft.fields.merchant || (draft.state === 'reading' ? 'New receipt' : 'Unknown merchant');
      const state = stateOf(draft, drafts);
      // While it is being read, the progress is shown there.
      if (state.name !== 'reading' || meta.dataset.state !== 'reading') meta.replaceChildren(h('span', { class: 'batch-state' }, state.text), state.reasons ? ` · ${state.reasons}` : '');
      meta.dataset.state = state.name;
      amount.textContent = draft.fields.totalMinor === null ? '' : amountText(draft.fields.totalMinor, draft.fields.currency);
      element.querySelector('button')!.disabled = draft.state === 'saving';
      showPicture(draft);
    }
    const elements = drafts.map((draft) => rowOf(draft.id).element);
    if (elements.length !== list.children.length || elements.some((element, i) => element !== list.children[i])) list.replaceChildren(...elements);
    list.hidden = !drafts.length;
    const open = drafts.filter(isOpen);
    const reading = open.filter((draft) => draft.state === 'reading').length;
    const check = open.filter((draft) => needsReview(draft, drafts)).length;
    const scanned = open.length - reading - check;
    status.textContent = !open.length ? 'Everything here is saved.'
      : reading ? `${open.length - reading} of ${open.length} read. Keep Atlas open until they are done.`
        : !check ? `${plural(scanned, 'receipt')} scanned. Done saves ${scanned === 1 ? 'it' : 'them'}.`
          : `${check} of ${plural(open.length, 'receipt')} ${check === 1 ? 'needs' : 'need'} review. ${scanned ? `Done saves the ${scanned === 1 ? 'other one' : `other ${scanned}`}.` : 'Tap one to check it.'}`;
  }
  cleanups.push(
    onDraft(() => void update()),
    // The lookups are outdated then.
    onSaved(() => {
      lookups.clear();
      void update();
    }),
    onProgress(({ id, text, part }) => {
      const row = rows.get(id);
      if (row) row.meta.textContent = part === null ? text : `${text} ${Math.round(part * 100)}%`;
    }),
  );
  await update();
  return {
    title: 'Review receipts',
    barTitle: true,
    nodes: [h('div', { class: 'body review batch' }, status, list)],
    footer: h('div', { class: 'save-bar' }, done),
    leave: () => {
      left = true;
      cleanups.forEach((cleanup) => cleanup());
    },
  };
}
