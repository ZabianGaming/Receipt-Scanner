import type { ReceiptDetail, ReceiptFields, ReceiptItem } from '@receipts/api/types';
import { imagePath } from '@receipts/archive-format';
import { textToOcrDocument } from '@receipts/ocr-core';
import { parseReceipt } from '@receipts/receipt-parser';
import { api, Conflict, fileUrl } from './api.ts';
import { savedCategories } from './categories.ts';
import { choose, h, icon, iconButton, message } from './dom.ts';
import { receiptForm } from './form.ts';
import { amountText, clock, fullDate, KIND_NAMES, longDate, milliText, today } from './format.ts';
import { findNames, itemsEditor, itemsList, namesProblem } from './items.ts';
import { openViewer, pictureTile } from './pictures.ts';
import { saveFiles } from './save.ts';
import { back, go, loadMerchants, render, savedMerchants, type View } from './router.ts';
import { readCache, writeCache } from './store.ts';
import { toItem } from './suggest.ts';

const KEPT = 30;

/** Keeps recently opened receipts readable offline. Their pictures are not kept. */
async function remember(receipt: ReceiptDetail): Promise<void> {
  const recent = (await readCache<ReceiptDetail[]>('recent')) ?? [];
  await writeCache('recent', [receipt, ...recent.filter((r) => r.id !== receipt.id)].slice(0, KEPT));
}

export async function loadReceipt(id: string): Promise<ReceiptDetail> {
  try {
    const receipt = await api.receipt(id);
    await remember(receipt);
    return receipt;
  } catch (error) {
    const saved = (await readCache<ReceiptDetail[]>('recent'))?.find((r) => r.id === id);
    // Copies kept by an earlier version have no items.
    if (saved) return { ...saved, items: saved.items ?? [] };
    throw error;
  }
}

export async function detailView(id: string): Promise<View> {
  const receipt = await loadReceipt(id);
  const archive = receipt.files.filter((file) => file.kind === 'archive');
  const pictures = archive.map((file) => ({ src: fileUrl(file.id), width: file.width, height: file.height }));
  const fact = (label: string, value: string | null | undefined) => (value ? [h('dt', {}, label), h('dd', {}, value)] : []);
  const money = (minor: number | null) => (minor === null ? null : amountText(minor, receipt.currency));
  const { fuelMinor, gallonsMilli, gallonPriceMilli } = receipt;
  const fuel = [
    gallonsMilli && `${milliText(gallonsMilli)} gal`, gallonPriceMilli && `$${milliText(gallonPriceMilli)} per gallon`,
    fuelMinor && fuelMinor !== receipt.totalMinor && money(fuelMinor),
  ].filter(Boolean).join(', ');
  const status = h('p', { class: 'page-status', role: 'status' });
  const attempt = (action: () => Promise<unknown>) => async () => {
    status.textContent = '';
    status.classList.remove('problem');
    try {
      await action();
    } catch (error) {
      status.classList.add('problem');
      status.textContent = message(error);
    }
  };
  const download = attempt(async () => {
    status.textContent = 'Downloading…';
    const files: File[] = [];
    for (const [i, file] of archive.entries()) files.push(new File([await api.file(file.id)], imagePath(receipt, i + 1).split('/').at(-1)!, { type: file.mime }));
    await saveFiles(files);
    status.textContent = '';
  });
  const trash = attempt(async () => {
    if ((await choose('Move to trash?', 'You can restore it from Settings.', [{ label: 'Move to trash', icon: 'trash-2', danger: true }])) !== 0) return;
    await api.trash(id);
    back();
  });
  const restore = attempt(async () => {
    await api.restore(id);
    await render();
  });
  const purge = attempt(async () => {
    if ((await choose('Delete forever?', 'The receipt and its pictures will be gone. This cannot be undone.', [{ label: 'Delete forever', icon: 'trash-2', danger: true }])) !== 0) return;
    await api.purge(id);
    back();
  });
  const merchant = receipt.merchant || 'Unknown merchant';
  return {
    title: merchant,
    actions: receipt.deletedAt ? [] : [iconButton('pencil', 'Edit', () => go(`receipt=${id}&edit=1`))],
    nodes: [h('div', { class: 'body' },
      receipt.deletedAt && h('p', { class: 'notice' }, h('span', {}, 'This receipt is in the trash.'), h('button', { type: 'button', onclick: restore }, 'Restore')),
      h('div', {},
        h('h1', {}, merchant),
        h('p', { class: `total${(receipt.totalMinor ?? 0) < 0 ? ' refund' : ''}` }, amountText(receipt.totalMinor, receipt.currency))),
      status,
      h('dl', { class: 'card facts' },
        ...fact('Date', receipt.purchaseDate ? longDate(receipt.purchaseDate) + (receipt.purchaseTime ? `, ${clock(receipt.purchaseTime)}` : '') : 'Unknown'),
        ...fact('Category', receipt.category || 'None'), ...fact('Fuel', fuel),
        ...fact('Type', receipt.kind === 'purchase' ? null : KIND_NAMES[receipt.kind]),
        ...fact('Subtotal', money(receipt.subtotalMinor)), ...fact('Tax', money(receipt.taxMinor)), ...fact('Store', receipt.storeNumber && `#${receipt.storeNumber.replace(/^#/, '')}`),
        ...fact('Address', receipt.address),
        ...fact('Added', fullDate(today(new Date(receipt.createdAt)))),
        ...(receipt.notes ? [h('dt', {}, 'Notes'), h('dd', { class: 'note' }, receipt.notes)] : [])),
      receipt.items.length > 0 && itemsList(id, receipt.items, receipt.currency),
      h('div', { class: 'picture-stack' }, ...pictures.map((picture, i) => {
        const image = h('img', { ...picture, alt: `Receipt picture ${i + 1}`, loading: i ? 'lazy' : 'eager' });
        image.addEventListener('error', () => image.closest('button')?.replaceWith(h('p', { class: 'card empty-card' }, icon('triangle-alert'), 'Connect to the internet to see this picture.')));
        return h('button', { type: 'button', 'aria-label': `Open picture ${i + 1}`, onclick: () => openViewer(pictures) }, image);
      })),
      receipt.ocrText && h('details', { class: 'card completed' }, h('summary', { class: 'row' }, 'Text on the receipt'), h('pre', { class: 'printed' }, receipt.ocrText)),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'outline', onclick: download }, archive.length > 1 ? 'Download pictures' : 'Download picture'),
        receipt.deletedAt
          ? h('button', { type: 'button', class: 'calendar-danger', onclick: purge }, 'Delete forever')
          : h('button', { type: 'button', class: 'calendar-danger', onclick: trash }, 'Move to trash')))],
  };
}

export async function editView(id: string): Promise<View> {
  let receipt = await api.receipt(id);
  const matched = (receipt.recognition.merchant as { status?: string } | undefined)?.status === 'matched';
  const form = receiptForm({
    merchants: await savedMerchants(),
    categories: await savedCategories(),
    readTotal: () => (receipt.recognition.read as ReceiptFields | undefined)?.totalMinor ?? null,
    onInput: () => showItems(items),
    printed: () => ({ text: receipt.merchantText, recognized: matched ? String((receipt.recognition.read as ReceiptFields | undefined)?.merchant ?? '') : receipt.merchant }),
  });
  let items = receipt.items;
  const showItems = (next: ReceiptItem[]) => editor.show((items = next), form.current());
  async function nameItems(): Promise<void> {
    const found = await findNames(receipt.merchant, items);
    if (found) showItems(found.apply(items));
  }
  const editor = itemsEditor({
    onChange: showItems,
    async suggest() {
      const asked = items;
      const found = await findNames(form.current().merchant, asked, true);
      if (found) showItems(found.apply(items));
      return namesProblem(found, asked);
    },
    find: () => {
      const found = parseReceipt(textToOcrDocument(receipt.ocrText)).items.map(toItem);
      // Shown first, then named.
      if (found.length) setTimeout(() => void nameItems());
      return found;
    },
  });
  form.show(receipt);
  showItems(items);
  if (items.some((item) => !item.name)) void nameItems();
  const status = h('p', { class: 'page-status problem', role: 'alert' });
  const save = h('button', { type: 'button', class: 'primary', onclick: () => void submit() }, icon('check'), 'Save changes');

  async function submit(): Promise<void> {
    const fields = form.read();
    if (!fields) return;
    status.textContent = '';
    save.disabled = true;
    try {
      await remember(await api.update(id, receipt.revision, fields, items, form.alias()));
      // The choice may have become the store's usual category.
      void loadMerchants().catch(() => {});
      back();
    } catch (error) {
      if (error instanceof Conflict) {
        receipt = error.receipt;
        const answer = await choose('Changed somewhere else', 'This receipt was changed on another device after you opened it.', [
          { label: 'Save my version', note: 'Replaces the other changes', icon: 'pencil' },
          { label: 'Use the other version', note: 'Drops the changes on this screen', icon: 'refresh-cw' },
        ]);
        save.disabled = false;
        if (answer === 0) return submit();
        if (answer === 1) {
          form.show(receipt);
          showItems(receipt.items);
        }
        return;
      }
      status.textContent = message(error);
      save.disabled = false;
    }
  }
  const files = receipt.files.filter((file) => file.kind === 'archive').map((file) => ({ src: fileUrl(file.id), width: file.width, height: file.height }));
  return {
    title: 'Edit receipt',
    barTitle: true,
    nodes: [h('div', { class: 'body review' }, status,
      h('div', { class: 'card hero' }, h('div', { class: 'pages' }, pictureTile('View picture', files[0]?.src, () => openViewer(files))), form.total),
      form.element, editor.element)],
    footer: h('div', { class: 'save-bar' }, save),
  };
}
