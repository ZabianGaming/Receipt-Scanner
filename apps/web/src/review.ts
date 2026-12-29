import type { ReceiptFields, ReceiptSummary } from '@receipts/api/types';
import { openPicture, previewPicture, type Picture } from '@receipts/image-processing';
import { connectPicker, scanButton } from './add.ts';
import { api } from './api.ts';
import { goNext, openDrafts } from './batch.ts';
import { savedCategories } from './categories.ts';
import { byId, choose, h, icon, iconButton, message } from './dom.ts';
import { receiptForm } from './form.ts';
import { amountText, fullDate, plural } from './format.ts';
import { newDraft } from './import.ts';
import { findNames, isCorrected, itemsEditor, namesProblem } from './items.ts';
import { adjustPicture, keepPicture, openViewer, pictureTile, type ShownPicture } from './pictures.ts';
import { sendWaiting } from './queue.ts';
import { changePictures, onProgress, readWaiting } from './reader.ts';
import { back, go, savedMerchants, type View } from './router.ts';
import { steps } from './saved.ts';
import { addDrafts, changeDraft, onDraft, readDraft, readFile, removeDraft, type Draft, type DraftPage } from './store.ts';

const QUICK_WIDTH = 500;
const SHARP_WIDTH = 1600;
const TYPING_PAUSE = 400;

interface Preview {
  quick: Promise<ShownPicture>;
  /** Drawn on the first call. */
  sharp: () => Promise<ShownPicture>;
}

/** The screen for checking a new receipt before it is saved. In a batch, the next one follows. */
export async function reviewView(id: string, inBatch = false): Promise<View> {
  let draft = await readDraft(id);
  if (!draft) return { title: 'Receipt', nodes: [h('div', { class: 'body' }, h('p', {}, 'This receipt was already saved or removed.'))] };
  const { createdAt } = draft;
  const others = inBatch ? (await openDrafts()).filter((d) => d.id !== id).length : 0;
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
    readTotal: () => (draft?.recognition.read as ReceiptFields | undefined)?.totalMinor ?? null,
    onInput(names, fields) {
      unsaved = { names: new Set([...(unsaved?.names ?? []), ...names]), fields };
      clearTimeout(timer);
      timer = setTimeout(() => void writeTyping(), TYPING_PAUSE);
    },
  });

  const items = itemsEditor({
    onChange: (changed) => void changeDraft(id, (d) => {
      if (isCorrected(d.items, changed)) d.itemsCorrected = true;
      d.items = changed;
      d.itemsTyped = true;
    }),
    async suggest() {
      const current = await readDraft(id);
      if (!current) return '';
      const found = await findNames(current.fields.merchant, current.items, true);
      if (found) await changeDraft(id, (d) => (d.items = found.apply(d.items)));
      return namesProblem(found, current.items);
    },
  });
  /** Stores that were asked about on this screen, so a failure isn't repeated over and over. */
  const asked = new Set<string>();
  async function nameItems({ version, state, namedFor, fields: { merchant }, items: unnamed }: Draft): Promise<void> {
    // While the store is being typed, its name isn't known yet.
    if (state !== 'review' || namedFor === merchant || asked.has(merchant) || document.activeElement?.closest('[data-field="merchant"]')) return;
    asked.add(merchant);
    const found = await findNames(merchant, unnamed);
    if (!found) return;
    await changeDraft(id, (d) => {
      if (d.version !== version || d.fields.merchant !== merchant) return;
      d.items = found.apply(d.items);
      if (found.complete) d.namedFor = merchant;
    });
  }

  const progressText = h('p', { role: 'status' });
  const progressPart = h('span');
  const progress = h('div', { class: 'progress', 'data-unknown': true }, progressPart);
  const reading = h('div', { class: 'card reading' }, progressText, progress,
    h('button', { type: 'button', class: 'outline', onclick: () => void changeDraft(id, (d) => { if (d.state === 'reading') d.state = 'review'; }) }, 'Stop and fill in by hand'));
  const notices = h('div', { class: 'actions' });
  // Never replaced, because a choice made in the open picker would be lost with it.
  const addPage = h('label', { class: 'picker add-page' },
    connectPicker(h('input', { type: 'file', accept: byId<HTMLInputElement>('add').accept, multiple: true }), id), icon('plus'), 'Add photo');
  const pages = h('div', { class: 'pages' }, addPage);
  const hero = h('div', { class: 'card hero' }, pages, form.total);
  const progressSteps = h('div');
  const save = h('button', { type: 'button', class: 'primary', onclick: () => void saveReceipt() }, icon('check'), others ? 'Save and next' : 'Save receipt');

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
    if (inBatch) await goNext({ id, createdAt });
    else go(`saved=${id}`, { replace: true });
  }

  async function remove(): Promise<void> {
    const answer = await choose('Discard this receipt?', 'Its picture and details will be removed from this device.', [{ label: 'Discard receipt', icon: 'trash-2', danger: true }]);
    if (answer !== 0) return;
    unsaved = undefined;
    await removeDraft(id);
    if (inBatch) await goNext({ id, createdAt });
    else back();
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

  async function openMenu(): Promise<void> {
    const current = draft?.pages ?? [];
    const number = (i: number) => (current.length > 1 ? ` ${i + 1}` : '');
    const actions = [
      ...current.map((page, i) => ({ label: `Crop or turn picture${number(i)}`, icon: 'r-crop', run: () => adjust(page) })),
      ...(current.length > 1 ? current.map((page, i) => ({ label: `Remove picture${number(i)}`, icon: 'trash-2', run: () => changePictures(id, (d) => { d.pages = d.pages.filter((p) => p.id !== page.id); }) })) : []),
      { label: 'Discard receipt', icon: 'trash-2', danger: true, run: remove },
    ];
    const answer = await choose('Receipt', '', actions);
    if (answer !== null) await actions[answer]!.run();
  }

  async function split(page: DraftPage): Promise<void> {
    const drafts = page.receipts.map((crop, i) => newDraft([{ ...page, id: crypto.randomUUID(), crop, receipts: [], embedded: null, text: null }], i));
    await addDrafts(drafts);
    await removeDraft(id);
    void readWaiting();
    go('page=batch', { replace: true });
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
      if (size === QUICK_WIDTH && page.id === draft?.pages[0]?.id) keepPicture(id, blob);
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

  let shownPages = '';
  function showPages(current: Draft): void {
    const key = JSON.stringify(current.pages.map((p) => [p.id, p.rotation, p.crop]));
    if (key === shownPages) return;
    shownPages = key;
    hero.toggleAttribute('data-several', current.pages.length > 1);
    while (addPage.previousSibling) addPage.previousSibling.remove();
    addPage.before(...current.pages.map((page, i) => {
      const slot = pictureTile(`View picture ${i + 1}`, undefined, () => {});
      const { quick, sharp } = preview(page);
      quick.then(async (picture) => {
        const tile = pictureTile(`View picture ${i + 1}`, picture.src, () => openViewer([{ ...picture, sharper: sharp() }]));
        await tile.querySelector('img')!.decode();
        slot.replaceWith(tile);
      }).catch(() => {});
      return slot;
    }));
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

  let shownStep = -1;
  function update(current: Draft): void {
    draft = current;
    const step = current.state === 'reading' ? 0 : 1;
    if (shownStep !== step) progressSteps.replaceChildren(steps((shownStep = step)));
    reading.hidden = current.state !== 'reading';
    save.disabled = current.state === 'reading';
    showPages(current);
    showNotices(current);
    if (!unsaved) form.show(current.fields, current.state === 'review' ? current.doubts : {});
    items.element.hidden = current.state === 'reading';
    items.show(current.items, current.fields);
    if (current.state === 'review') void checkDuplicates(current);
    void nameItems(current);
  }
  showProgress('Waiting to read this receipt…', null);
  update(draft);
  cleanups.push(onDraft(async (changed) => {
    if (changed !== id) return;
    const current = await readDraft(id);
    if (current && current.state !== 'saving') update(current);
  }));

  return {
    title: 'Review receipt',
    barTitle: true,
    actions: [iconButton('ellipsis', 'More', () => void openMenu().catch((error) => alert(message(error))))],
    nodes: [h('div', { class: 'body review' }, progressSteps, others > 0 && h('p', { class: 'batch-left' }, `${plural(others, 'more receipt')} after this one`), hero, reading, notices, form.banner, form.element, items.element)],
    footer: h('div', { class: 'save-bar' },
      others ? h('button', { type: 'button', class: 'outline', onclick: () => void writeTyping().then(() => goNext({ id, createdAt })) }, 'Skip for now') : !inBatch && scanButton('Scan another', 'outline'), save),
    leave: () => cleanups.forEach((cleanup) => cleanup()),
  };
}
