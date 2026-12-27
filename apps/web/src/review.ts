import type { ReceiptFields, ReceiptSummary } from '@receipts/api/types';
import { openPicture, previewPicture, type Picture } from '@receipts/image-processing';
import { connectPicker } from './add.ts';
import { api } from './api.ts';
import { savedCategories } from './categories.ts';
import { byId, choose, h, icon, iconButton, message } from './dom.ts';
import { receiptForm } from './form.ts';
import { amountText, fullDate } from './format.ts';
import { newDraft } from './import.ts';
import { adjustPicture, openViewer, type ShownPicture } from './pictures.ts';
import { sendWaiting } from './queue.ts';
import { changePictures, onProgress, readWaiting } from './reader.ts';
import { back, go, savedMerchants, type View } from './router.ts';
import { addDrafts, changeDraft, onDraft, readDraft, readFile, removeDraft, type Draft, type DraftPage } from './store.ts';

const QUICK_WIDTH = 500;
const SHARP_WIDTH = 1600;
const TYPING_PAUSE = 400;

interface Preview {
  quick: Promise<ShownPicture>;
  /** Drawn on the first call. */
  sharp: () => Promise<ShownPicture>;
}

/** The screen for checking a new receipt before it is saved. */
export async function reviewView(id: string): Promise<View> {
  let draft = await readDraft(id);
  if (!draft) return { title: 'Receipt', nodes: [h('div', { class: 'body' }, h('p', {}, 'This receipt was already saved or removed.'))] };
  const cleanups: (() => void)[] = [];
  const previews = new Map<string, Preview>();
  const urls: string[] = [];
  let left = false;
  cleanups.push(() => {
    left = true;
    urls.forEach((url) => URL.revokeObjectURL(url));
  });

  // Typing is written after a short pause, because a draft also holds its pictures.
  let unsaved: { names: Set<keyof ReceiptFields>; fields: ReceiptFields } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const writeTyping = async () => {
    clearTimeout(timer);
    const typed = unsaved;
    unsaved = undefined;
    if (!typed) return;
    await changeDraft(id, (d) => {
      for (const name of typed.names) {
        Object.assign(d.fields, { [name]: typed.fields[name] });
        if (!d.typed.includes(name)) d.typed.push(name);
        delete d.doubts[name];
      }
    });
  };
  const onHide = () => void writeTyping();
  document.addEventListener('visibilitychange', onHide);
  cleanups.push(() => document.removeEventListener('visibilitychange', onHide), onHide);

  const form = receiptForm({
    merchants: await savedMerchants(),
    categories: await savedCategories(),
    printed: () => ({ text: draft?.merchantText ?? '', recognized: (draft?.recognition.merchant as { status?: string } | undefined)?.status === 'matched' ? (draft?.recognition.read as ReceiptFields).merchant : '' }),
    onInput(names, fields) {
      unsaved = { names: new Set([...(unsaved?.names ?? []), ...names]), fields };
      clearTimeout(timer);
      timer = setTimeout(() => void writeTyping(), TYPING_PAUSE);
    },
  });

  const progressText = h('p', { role: 'status' });
  const progressPart = h('span');
  const progress = h('div', { class: 'progress', 'data-unknown': true }, progressPart);
  const reading = h('div', { class: 'reading' }, progressText, progress,
    h('button', { type: 'button', class: 'plain outline', onclick: () => void changeDraft(id, (d) => { if (d.state === 'reading') d.state = 'review'; }) }, 'Stop and fill in by hand'));
  const notices = h('div', { class: 'actions' });
  // Never replaced, because a choice made in the open picker would be lost with it.
  const addPage = h('label', { class: 'plain picker add-page' },
    connectPicker(h('input', { type: 'file', accept: byId<HTMLInputElement>('add').accept, multiple: true }), id), icon('plus'), 'Add picture');
  const pages = h('div', { class: 'pages' }, addPage);
  const save = h('button', { type: 'button', class: 'primary', onclick: () => void saveReceipt() }, 'Save');

  const showProgress = (text: string, part: number | null) => {
    progressText.textContent = text;
    progress.toggleAttribute('data-unknown', part === null);
    progressPart.style.width = part === null ? '' : `${Math.round(part * 100)}%`;
  };
  cleanups.push(onProgress((p) => p.id === id && showProgress(p.text, p.part)));

  async function saveReceipt(): Promise<void> {
    const fields = form.read();
    if (!fields) return;
    clearTimeout(timer);
    unsaved = undefined;
    const alias = form.alias();
    const saved = await changeDraft(id, (d) => {
      d.fields = fields;
      if (alias) d.alias = alias;
      else delete d.alias;
      d.state = 'saving';
      // Details may have changed since an earlier attempt, but the pictures are the same.
      delete d.problem;
    });
    if (!saved) return;
    void sendWaiting();
    back();
  }

  async function remove(): Promise<void> {
    const answer = await choose('Discard this receipt?', 'Its picture and details will be removed from this device.', [{ label: 'Discard receipt', icon: 'trash-2', danger: true }]);
    if (answer !== 0) return;
    unsaved = undefined;
    await removeDraft(id);
    back();
  }

  async function adjust(page: DraftPage): Promise<void> {
    const change = await adjustPicture(await readFile(page.imageId), page.rotation, page.crop);
    if (!change) return;
    await changePictures(id, (d) => {
      const target = d.pages.find((p) => p.id === page.id);
      // Text that came with a PDF covers the whole page, so a smaller part is read from the picture.
      if (target) Object.assign(target, change, { receipts: [], embedded: null });
    });
  }

  async function split(page: DraftPage): Promise<void> {
    const drafts = page.receipts.map((crop, i) => newDraft([{ ...page, id: crypto.randomUUID(), crop, receipts: [], embedded: null, text: null }], i));
    await addDrafts(drafts);
    await removeDraft(id);
    void readWaiting();
    go('', { replace: true });
  }

  const keyOf = (page: DraftPage) => `${page.id} ${page.rotation} ${JSON.stringify(page.crop)}`;
  const isShown = (key: string) => !left && Boolean(draft?.pages.some((p) => keyOf(p) === key));
  let work: Promise<unknown> = Promise.resolve();

  /** A quick picture for this screen, then a sharp one for the viewer, so a tap doesn't have to wait. */
  function preview(page: DraftPage): Preview {
    const key = keyOf(page);
    const known = previews.get(key);
    if (known) return known;
    const draw = async (picture: Picture, size: number): Promise<ShownPicture> => {
      if (!isShown(key)) {
        previews.delete(key);
        throw new Error('This picture is no longer shown.');
      }
      const { blob, width, height } = await previewPicture(picture, page.crop ?? { x: 0, y: 0, width: picture.width, height: picture.height }, size);
      const src = URL.createObjectURL(blob);
      urls.push(src);
      if (left) URL.revokeObjectURL(src);
      return { src, width, height };
    };
    // Photos are large, so only one is open at a time.
    const next = <T>(job: () => Promise<T>): Promise<T> => {
      const result = work.then(job);
      work = result.catch(() => {});
      return result;
    };
    let opened: Picture | undefined;
    const open = async () => (opened ??= await openPicture(await readFile(page.imageId), page.rotation));
    let sharp: Promise<ShownPicture> | undefined;
    const made: Preview = {
      quick: next(async () => draw(await open(), QUICK_WIDTH)),
      sharp: () => (sharp ??= next(async () => {
        try {
          return await draw(await open(), SHARP_WIDTH);
        } finally {
          opened = undefined;
        }
      })),
    };
    // Before the receipt is found in the photo, a sharp picture would soon be replaced.
    if (page.crop) made.sharp().catch(() => {});
    else made.quick.then(() => (opened = undefined), () => {});
    previews.set(key, made);
    return made;
  }

  /** Hides the add button while pictures beside it still change size, so it can't move away from a finger. */
  async function placeAddButton(current: Draft): Promise<void> {
    const finding = current.state === 'reading' && current.pages.some((page) => !page.crop);
    addPage.classList.toggle('waiting', finding || !settled);
    if (finding || settled) return;
    const key = shownPages;
    await Promise.allSettled(current.pages.map((page) => preview(page).quick));
    if (key !== shownPages) return;
    settled = true;
    // The picture itself appears one step later.
    requestAnimationFrame(() => requestAnimationFrame(() => key === shownPages && addPage.classList.remove('waiting')));
  }

  let settled = false;
  let shownPages = '';
  function showPages(current: Draft): void {
    const key = JSON.stringify(current.pages.map((p) => [p.id, p.rotation, p.crop]));
    if (key === shownPages) return;
    shownPages = key;
    settled = false;
    while (addPage.previousSibling) addPage.previousSibling.remove();
    addPage.before(
      ...current.pages.map((page, i) => {
        const { quick, sharp } = preview(page);
        const view = h('button', { type: 'button', 'aria-label': `View picture ${i + 1}`, disabled: true }, h('span', { class: 'placeholder' }));
        quick.then(async (picture) => {
          const image = h('img', { ...picture, alt: `Picture ${i + 1}` });
          await image.decode();
          view.replaceChildren(image);
          view.addEventListener('click', () => openViewer([{ ...picture, sharper: sharp() }]));
          view.disabled = false;
        }).catch(() => {});
        return h('div', { class: 'page-tile' },
          view,
          h('div', { class: 'page-tools' },
            iconButton('r-crop', `Adjust picture ${i + 1}`, () => void adjust(page)),
            current.pages.length > 1 && iconButton('trash-2', `Remove picture ${i + 1}`, () => void changePictures(id, (d) => { d.pages = d.pages.filter((p) => p.id !== page.id); }))));
      }),
    );
  }

  let checked = '';
  let duplicates: ReceiptSummary[] = [];
  /** Looks for a receipt that was saved before. It is only a hint, so problems are ignored. */
  async function checkDuplicates(current: Draft): Promise<void> {
    const { purchaseDate: date, totalMinor: total } = current.fields;
    const [{ source }] = current.pages as [DraftPage];
    const key = JSON.stringify([source.sha256, date, total]);
    if (key === checked) return;
    checked = key;
    const found = await api.duplicates({ sha256: source.sha256, source: source.id, ...(date && total !== null ? { date, total: String(total) } : {}) }).catch(() => null);
    if (!found || key !== checked) return;
    duplicates = [...found.sameFile, ...found.similar.filter((s) => !found.sameFile.some((f) => f.id === s.id))];
    if (draft) showNotices(draft);
  }

  function showNotices(current: Draft): void {
    const notice = (text: string, ...actions: (Node | false)[]) => h('p', { class: 'notice' }, h('span', {}, text), ...actions);
    const [first] = current.pages;
    const several = current.pages.length === 1 && first && first.receipts.length > 1 ? first : undefined;
    const twin = duplicates[0];
    notices.replaceChildren(...[
      several && notice(`This looks like ${several.receipts.length} receipts.`, h('button', { type: 'button', onclick: () => void split(several) }, `Split into ${several.receipts.length}`)),
      twin && notice(`This may already be saved: ${twin.merchant || 'Unknown merchant'}${twin.purchaseDate ? `, ${fullDate(twin.purchaseDate)}` : ''}, ${amountText(twin.totalMinor, twin.currency)}.`,
        h('a', { href: `/receipts/?receipt=${twin.id}`, onclick: (event: Event) => { event.preventDefault(); go(`receipt=${twin.id}`); } }, 'View it')),
      current.state === 'review' && current.doubts.picture && notice(current.doubts.picture),
    ].filter((node): node is HTMLParagraphElement => Boolean(node)));
    notices.hidden = !notices.childElementCount;
  }

  function update(current: Draft): void {
    draft = current;
    reading.hidden = current.state !== 'reading';
    save.disabled = current.state === 'reading';
    showPages(current);
    void placeAddButton(current);
    showNotices(current);
    if (!unsaved) form.show(current.fields, current.state === 'review' ? current.doubts : {});
    if (current.state === 'review') void checkDuplicates(current);
  }
  showProgress('Waiting to read this receipt…', null);
  update(draft);
  cleanups.push(onDraft(async (changed) => {
    if (changed !== id) return;
    const current = await readDraft(id);
    if (current && current.state !== 'saving') update(current);
  }));

  return {
    title: 'New receipt',
    actions: [iconButton('trash-2', 'Discard receipt', () => void remove().catch((error) => alert(message(error)))), save],
    nodes: [h('div', { class: 'body' }, reading, notices, pages, form.element)],
    leave: () => cleanups.forEach((cleanup) => cleanup()),
  };
}
