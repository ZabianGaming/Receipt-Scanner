import type { Category, MerchantSummary } from '@receipts/api/types';
import { api } from './api.ts';
import { categorySelect, loadCategories, savedCategories } from './categories.ts';
import { choose, h, icon, iconButton, message, openSheet } from './dom.ts';
import { exportEverything } from './export.ts';
import { fullDate, plural, today } from './format.ts';
import { receiptRow } from './list.ts';
import { sendWaiting } from './queue.ts';
import { go, loadMerchants, render, savedMerchants, type View } from './router.ts';
import { saveFiles } from './save.ts';
import { clearCache, readDrafts } from './store.ts';

export async function merchantsView(): Promise<View> {
  const [merchants, categories] = await Promise.all([loadMerchants().catch(savedMerchants), loadCategories().catch(savedCategories)]);
  const describe = (m: MerchantSummary) => [categories.find((c) => c.id === m.categoryId)?.name, plural(m.count, 'receipt'), m.lastDate && `last ${fullDate(m.lastDate)}`].filter(Boolean).join(' · ');
  return {
    title: 'Merchants',
    nodes: [h('div', { class: 'body' }, h('h1', {}, 'Merchants'),
      merchants.length
        ? h('ul', { class: 'card rows' }, ...merchants.map((merchant) => h('li', { class: 'alias' },
          h('button', { type: 'button', class: 'row', onclick: () => go(`merchant=${merchant.id}`) },
            h('span', { class: 'row-copy' }, h('span', { class: 'row-title' }, merchant.name),
              h('span', { class: 'row-meta' }, describe(merchant)))),
          iconButton('pencil', `Edit ${merchant.name}`, () => editMerchant(merchant, merchants, categories)))))
        : h('p', { class: 'card empty-card' }, 'Merchants appear here as you save receipts.'))],
  };
}

function editMerchant(merchant: MerchantSummary, merchants: MerchantSummary[], categories: Category[]): void {
  const name = h('input', { value: merchant.name, maxlength: '120', autocomplete: 'off' });
  const category = categorySelect(categories, merchant.categoryId, 'None');
  const others = merchants.filter((m) => m.id !== merchant.id);
  const into = h('select', {}, h('option', { value: '' }, 'Choose a merchant'), ...others.map((m) => h('option', { value: m.id }, m.name)));
  const problem = h('p', { class: 'problem', role: 'alert' });
  openSheet(merchant.name, (close) => {
    const attempt = async (action: () => Promise<unknown>) => {
      problem.textContent = '';
      try {
        await action();
        await render();
        close();
      } catch (error) {
        problem.textContent = message(error);
      }
    };
    return [
      problem,
      h('form', { class: 'form', onsubmit: (event: Event) => { event.preventDefault(); void attempt(() => api.saveMerchant(merchant.id, name.value, category.value || null)); } },
        h('label', {}, 'Name', name), h('label', {}, 'Usual category', category), h('button', { type: 'submit', class: 'primary' }, 'Save')),
      merchant.aliases.length > 0 && h('div', {}, h('h3', {}, 'Also printed as'),
        ...merchant.aliases.map((alias) => h('div', { class: 'alias' }, alias, iconButton('trash-2', `Forget ${alias}`, () => void attempt(() => api.removeAlias(merchant.id, alias)))))),
      others.length > 0 && h('form', { class: 'form', onsubmit: (event: Event) => { event.preventDefault(); if (into.value) void attempt(() => api.mergeMerchant(merchant.id, into.value)); } },
        h('label', {}, 'Same store as', into), h('p', {}, `Moves its receipts there and removes “${merchant.name}” from this list.`), h('button', { type: 'submit', class: 'outline' }, 'Merge')),
    ];
  });
}

export async function trashView(): Promise<View> {
  const { receipts, next } = await api.list(new URLSearchParams({ trash: '1', sort: 'added' }));
  return {
    title: 'Trash',
    nodes: [h('div', { class: 'body' }, h('h1', {}, 'Trash'),
      h('p', { class: 'usage' }, 'Receipts stay here until you delete them forever. Open one to restore or delete it.'),
      receipts.length ? h('ul', { class: 'card rows' }, ...receipts.map((receipt) => receiptRow(receipt, fullDate))) : h('p', { class: 'card empty-card' }, 'The trash is empty.'),
      next && h('p', { class: 'usage' }, 'Showing the 40 most recent.'))],
  };
}

async function describeStorage(): Promise<string> {
  const kept = (await navigator.storage?.persisted?.().catch(() => false)) ?? false;
  const usage = (await navigator.storage?.estimate?.().catch(() => undefined))?.usage ?? 0;
  const size = usage ? ` Atlas uses about ${Math.max(1, Math.round(usage / 1024 / 1024))} MB here.` : '';
  return (kept ? 'New receipts are protected from automatic cleanup until they upload.' : 'This device may clear new receipts if it runs low on space, so upload them soon.') + size;
}

export async function settingsView(): Promise<View> {
  const drafts = await readDrafts();
  const waiting = drafts.filter((d) => d.state === 'saving').length;
  const status = h('p', { class: 'usage', role: 'status' });
  let exporting = false;

  const runExport = async () => {
    if (exporting) return;
    exporting = true;
    try {
      const { file, receipts, pictures } = await exportEverything((text) => (status.textContent = text));
      const name = `receipts-export-${today()}.zip`;
      // A separate tap is needed, because iOS only opens the share sheet right after one.
      const save = h('button', { type: 'button', class: 'primary', onclick: () => void saveFiles([new File([file], name, { type: 'application/zip' })]) }, 'Save the file');
      status.replaceChildren(`Ready: ${receipts} receipts and ${pictures} pictures, ${Math.max(1, Math.round(file.size / 1024 / 1024))} MB. `, save);
    } catch (error) {
      status.textContent = message(error);
    } finally {
      exporting = false;
    }
  };
  const signOut = async () => {
    const unsent = (await readDrafts()).length;
    const note = unsent ? `${unsent} new ${unsent === 1 ? 'receipt has' : 'receipts have'} not been uploaded. They stay on this device until you sign in again.` : 'Receipts shown on this device will be removed from it. Nothing is deleted from the cloud.';
    if ((await choose('Sign out of Atlas?', `This also signs out Notes and Calendar. ${note}`, [{ label: 'Sign out', icon: 'user' }])) !== 0) return;
    await clearCache();
    location.assign('/cdn-cgi/access/logout');
  };
  const action = (label: string, name: string, onclick: () => void, note?: string) =>
    h('li', {}, h('button', { type: 'button', class: 'row', onclick }, icon(name), h('span', { class: 'row-copy' }, h('span', { class: 'row-title' }, label), note && h('span', { class: 'row-meta' }, note))));
  return {
    title: 'Settings',
    nodes: [h('div', { class: 'body' }, h('h1', {}, 'Settings'),
      h('ul', { class: 'card rows' },
        action('Upload now', 'refresh-cw', () => void sendWaiting(true).then(render), waiting ? `${waiting} waiting` : 'Everything is uploaded'),
        action('Export everything', 'r-download', () => void runExport(), 'One ZIP with all pictures, tables and records'),
        action('Merchants', 'r-store', () => go('page=merchants')),
        action('Categories', 'r-tag', () => go('page=categories')),
        action('Trash', 'trash-2', () => go('page=trash')),
        action('Sign out', 'user', () => void signOut())),
      status,
      h('p', { class: 'usage' }, await describeStorage()),
      h('p', { class: 'usage' }, 'Receipts are read on this device. Pictures and details go only to your own Atlas storage.'))],
  };
}
