import type { ReceiptFields } from '@receipts/api/types';
import { scanButton } from './add.ts';
import { fileUrl } from './api.ts';
import { appliedCategory, categoryIcon, savedCategories } from './categories.ts';
import { loadReceipt } from './detail.ts';
import { h, icon } from './dom.ts';
import { amountText, fullDate } from './format.ts';
import { keptPicture } from './pictures.ts';
import { go, savedMerchants, type View } from './router.ts';
import { changeDraft, onDraft, readDraft } from './store.ts';

/** Shows how far a new receipt is. `current` is the step being done, or 3 after the last one. */
export function steps(current: number): HTMLOListElement {
  return h('ol', { class: 'steps', 'aria-label': 'Steps' }, ...['Scan', 'Review', 'Save'].map((name, i) =>
    h('li', { 'data-state': i < current ? 'done' : i === current ? 'current' : null, 'aria-current': i === current ? 'step' : null },
      h('span', { class: 'mark' }, i < current ? icon('check') : String(i + 1)), name)));
}

/** The screen after saving. The receipt may still be uploading, or waiting for a connection. */
export async function savedView(id: string): Promise<View> {
  const draft = await readDraft(id);
  if (draft && draft.state !== 'saving') {
    return {
      title: 'Receipt',
      nodes: [h('div', { class: 'body' }, h('p', {}, 'This receipt is not saved yet.'),
        h('button', { type: 'button', class: 'outline', onclick: () => go(`draft=${id}`, { replace: true }) }, 'Review it'))],
    };
  }
  const receipt = draft ? undefined : await loadReceipt(id);
  const fields: ReceiptFields = draft?.fields ?? receipt!;
  const applied = appliedCategory(fields, await savedMerchants(), await savedCategories());
  const category = receipt?.category || applied.label;

  const cleanups: (() => void)[] = [];
  const kept = keptPicture(id);
  const thumbnail = receipt?.files.find((file) => file.kind === 'thumbnail');
  let src = thumbnail && fileUrl(thumbnail.id);
  if (kept) {
    const url = URL.createObjectURL(kept);
    cleanups.push(() => URL.revokeObjectURL(url));
    src = url;
  }

  let waiting = Boolean(draft);
  const edit = async () => {
    if (!waiting) go(`receipt=${id}&edit=1`);
    else if (await changeDraft(id, (d) => (d.state = 'review'))) go(`draft=${id}`, { replace: true });
  };
  const more = () => (waiting ? edit() : go(`receipt=${id}`));
  const row = (symbol: SVGSVGElement, label: string, value: string | Node, onclick: () => unknown = edit) =>
    h('button', { type: 'button', class: 'field-row', onclick }, symbol, h('span', { class: 'name' }, label), h('span', { class: 'value' }, value), icon('chevron-right', 'chevron'));
  const rows = [
    row(icon('r-store', 'lead'), 'Merchant', fields.merchant || 'Not set'),
    row(icon('calendar-days', 'lead'), 'Date', fields.purchaseDate ? fullDate(fields.purchaseDate) : 'Not set'),
    row(icon('r-tag', 'lead'), 'Category', category ? h('span', { class: 'chip-value' }, icon(categoryIcon(applied.id)), category) : 'Not set'),
    row(icon('r-swap', 'lead'), 'Transaction', (fields.totalMinor ?? 0) < 0 ? 'Refund' : 'Expense'),
    row(icon('list-bullets', 'lead'), 'Additional details', '', more),
  ];

  const status = h('p', { role: 'status' });
  const update = async () => {
    const current = await readDraft(id);
    waiting = Boolean(current);
    status.textContent = !current ? '' : current.problem ? `${current.problem.text} The receipt is safe on this device.` : 'Uploading…';
    status.toggleAttribute('data-problem', Boolean(current?.problem));
    // A change made while it is being sent would be lost.
    for (const button of rows) button.disabled = waiting && !current?.problem;
  };
  cleanups.push(onDraft((changed) => {
    if (changed === id) void update();
  }));
  await update();

  const total = fields.totalMinor === null ? 'No total' : amountText(fields.totalMinor, fields.currency);
  return {
    title: 'Receipt saved',
    barTitle: true,
    nodes: [h('div', { class: 'body review' },
      steps(3),
      h('div', { class: 'card hero' },
        h('div', { class: 'page-tile' }, src && h('img', { src, alt: '' })),
        h('div', { class: 'saved-text' }, h('h2', {}, icon('circle-check-big'), 'Receipt saved'),
          h('p', {}, fields.merchant ? `${total} at ${fields.merchant}` : total),
          h('p', {}, [fields.purchaseDate && fullDate(fields.purchaseDate), category].filter(Boolean).join(' · ')), status)),
      h('h2', { class: 'group-title' }, 'Receipt details'),
      h('div', { class: 'card saved-rows' }, ...rows),
      h('button', { type: 'button', class: 'outline big', onclick: () => go('', { replace: true }) }, icon('file-text'), 'View in Receipts'),
      scanButton('Scan another receipt', 'primary big'))],
    leave: () => cleanups.forEach((cleanup) => cleanup()),
  };
}
