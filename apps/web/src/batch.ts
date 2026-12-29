import { makeThumbnail, openPicture } from '@receipts/image-processing';
import { scanButton } from './add.ts';
import { h, icon } from './dom.ts';
import { amountText, plural } from './format.ts';
import { onProgress } from './reader.ts';
import { go, type View } from './router.ts';
import { onDraft, readDraft, readDrafts, readFile, type Draft } from './store.ts';

const isOpen = (draft: Draft) => draft.state !== 'saving';

/** Receipts that still have to be reviewed, in the order they were added. */
export const openDrafts = async (): Promise<Draft[]> => (await readDrafts()).filter(isOpen);

/** The one to review after `current`. Those that are already read come first, and skipped ones come around again. */
export function nextOf(drafts: Draft[], current: Pick<Draft, 'id' | 'createdAt'>): Draft | undefined {
  const others = drafts.filter((draft) => draft.id !== current.id);
  const inTurn = [...others.filter((d) => d.createdAt > current.createdAt), ...others.filter((d) => d.createdAt <= current.createdAt)];
  return inTurn.find((draft) => draft.state === 'review') ?? inTurn[0];
}

// The screens take each other's place, so going back always leads to the list.
export const goBatch = (): void => go('page=batch', { replace: true });
export async function goNext(current: Pick<Draft, 'id' | 'createdAt'>): Promise<void> {
  const next = nextOf(await openDrafts(), current);
  if (next) go(`draft=${next.id}&batch=1`, { replace: true });
  else goBatch();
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

function stateOf(draft: Draft): string {
  if (draft.state === 'reading') return 'Waiting to be read';
  if (draft.state === 'saving') return draft.problem?.text ?? 'Uploading…';
  const count = Object.keys(draft.doubts).length;
  return count ? `Ready · Check ${plural(count, 'detail')}` : 'Ready';
}

/** Every receipt that isn't saved yet, to go through one after the other. */
export async function batchView(): Promise<View> {
  const cleanups: (() => void)[] = [];
  let left = false;
  const status = h('p', { class: 'page-status', role: 'status' });
  const list = h('ul', { class: 'card rows' });
  const done = h('div', { class: 'actions' },
    h('button', { type: 'button', class: 'outline big', onclick: () => go('', { replace: true }) }, icon('file-text'), 'View in Receipts'),
    scanButton('Add more receipts', 'primary big'));
  const start = h('button', { type: 'button', class: 'primary', onclick: async () => {
    const [first] = (await openDrafts()).filter((draft) => draft.state === 'review');
    if (first) go(`draft=${first.id}&batch=1`, { replace: true });
  } }, icon('check'), 'Start reviewing');
  const footer = h('div', { class: 'save-bar' }, start);

  /** Rows stay the same elements, so a tap isn't lost when something else changes. */
  const rows = new Map<string, { element: HTMLElement; title: HTMLElement; meta: HTMLElement; amount: HTMLElement; tile: HTMLElement; hasPicture: boolean }>();
  function rowOf(id: string) {
    const known = rows.get(id);
    if (known) return known;
    const title = h('span', { class: 'row-title' });
    const meta = h('span', { class: 'row-meta' });
    const amount = h('span', { class: 'receipt-amount' });
    const tile = h('span', { class: 'receipt-picture' });
    const button = h('button', { type: 'button', class: 'row', onclick: () => go(`draft=${id}&batch=1`, { replace: true }) },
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

  let version = 0;
  async function update(): Promise<void> {
    const mine = ++version;
    const drafts = await readDrafts();
    if (mine !== version || left) return;
    for (const draft of drafts) {
      const { title, meta, amount, element } = rowOf(draft.id);
      title.textContent = draft.fields.merchant || (draft.state === 'reading' ? 'New receipt' : 'Unknown merchant');
      // While it is being read, the progress is shown there.
      if (draft.state !== 'reading' || meta.dataset.state !== 'reading') meta.textContent = stateOf(draft);
      meta.dataset.state = draft.state;
      meta.classList.toggle('problem', Boolean(draft.problem));
      amount.textContent = draft.fields.totalMinor === null ? '' : amountText(draft.fields.totalMinor, draft.fields.currency);
      element.querySelector('button')!.disabled = draft.state === 'saving';
      showPicture(draft);
    }
    const elements = drafts.map((draft) => rowOf(draft.id).element);
    if (elements.length !== list.children.length || elements.some((element, i) => element !== list.children[i])) list.replaceChildren(...elements);
    list.hidden = !drafts.length;
    const open = drafts.filter(isOpen);
    const ready = open.filter((draft) => draft.state === 'review').length;
    status.textContent = !open.length ? 'All receipts are reviewed.'
      : ready < open.length ? `${ready} of ${open.length} read. Keep Atlas open until they are done, or start with the ones that are ready.`
        : `${plural(ready, 'receipt')} ready to review.`;
    start.disabled = !ready;
    footer.hidden = !open.length;
    done.hidden = Boolean(open.length);
  }
  cleanups.push(
    onDraft(() => void update()),
    onProgress(({ id, text, part }) => {
      const row = rows.get(id);
      if (row) row.meta.textContent = part === null ? text : `${text} ${Math.round(part * 100)}%`;
    }),
  );
  await update();
  return {
    title: 'Review receipts',
    barTitle: true,
    nodes: [h('div', { class: 'body review batch' }, status, list, done)],
    footer,
    leave: () => {
      left = true;
      cleanups.forEach((cleanup) => cleanup());
    },
  };
}
