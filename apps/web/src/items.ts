import type { Purchase, ReceiptFields, ReceiptItem } from '@receipts/api/types';
import { expectedSum, sumItems } from '@receipts/receipt-parser';
import { api } from './api.ts';
import { h, icon, message, openSheet } from './dom.ts';
import { amountInput, amountText, fullDate, plural, readAmount, readMilli } from './format.ts';
import { go } from './router.ts';

const MOST_OPEN = 10;

const quantityText = ({ quantityMilli, unit }: Pick<ReceiptItem, 'quantityMilli' | 'unit'>) => `${quantityMilli / 1000}${unit && ` ${unit}`}`;
/** "2 at $1.50", or nothing for a single thing. */
function priceEach(item: Pick<ReceiptItem, 'quantityMilli' | 'unit' | 'minor'>, currency: string): string {
  if (item.quantityMilli === 1000 && !item.unit) return '';
  return quantityText(item) + (item.minor === null ? '' : ` at ${amountText(Math.round((item.minor * 1000) / item.quantityMilli), currency)}${item.unit && ` per ${item.unit}`}`);
}
const priceText = (minor: number | null, currency: string) => (minor === null ? 'No price' : amountText(minor, currency));

function itemRow(item: ReceiptItem, currency: string, onclick: () => void): HTMLLIElement {
  const { name, text } = item;
  const details = [name && name !== text && text, priceEach(item, currency)].filter(Boolean).join(' · ');
  return h('li', {}, h('button', { type: 'button', class: 'item', onclick },
    h('span', { class: 'row-copy' },
      h('span', { class: 'item-name' }, name || text),
      details && h('span', { class: 'row-meta' }, details),
      item.suggested && h('span', { class: 'suggested' }, 'Suggested name')),
    h('span', { class: `receipt-amount${item.minor === null ? ' unknown' : item.minor < 0 ? ' refund' : ''}` }, priceText(item.minor, currency))));
}

/** The items of a saved receipt. Tapping one shows when it was bought before. */
export function itemsList(receiptId: string, items: ReceiptItem[], currency: string): HTMLElement {
  return h('details', { class: 'card more items', open: items.length <= MOST_OPEN },
    h('summary', { class: 'field-row' }, icon('list-bullets', 'lead'), h('span', { class: 'name' }, 'Items'), h('span', { class: 'value' }, String(items.length)), icon('chevron-right', 'chevron')),
    h('ul', {}, ...items.map((item, i) => itemRow(item, currency, () => void showPurchases(receiptId, item, i)))));
}

async function showPurchases(receiptId: string, item: ReceiptItem, position: number): Promise<void> {
  const list = h('div', { role: 'status' }, 'Looking for earlier purchases…');
  const dialog = openSheet(item.name || item.text, () => [
    item.name && item.name !== item.text && h('p', { class: 'usage' }, `Printed as “${item.text}”`),
    list,
  ]);
  const row = (purchase: Purchase) => h('li', {}, h('button', { type: 'button', class: 'item', disabled: purchase.receiptId === receiptId, onclick: () => {
    dialog.close();
    go(`receipt=${purchase.receiptId}`);
  } },
  h('span', { class: 'row-copy' }, h('span', { class: 'item-name' }, purchase.purchaseDate ? fullDate(purchase.purchaseDate) : 'Unknown date'),
    h('span', { class: 'row-meta' }, [purchase.merchant, priceEach(purchase, purchase.currency), purchase.receiptId === receiptId && 'this receipt'].filter(Boolean).join(' · '))),
  h('span', { class: 'receipt-amount' }, priceText(purchase.minor, purchase.currency))));
  try {
    const purchases = await api.purchases(receiptId, position);
    list.replaceChildren(h('p', { class: 'usage' }, `Bought ${purchases.length === 1 ? 'once' : `${purchases.length} times`}`), h('ul', { class: 'card items purchases' }, ...purchases.map(row)));
  } catch (error) {
    list.textContent = message(error);
  }
}

function editItem(item: ReceiptItem | null, done: (item: ReceiptItem | null) => void): void {
  const name = h('input', { value: item?.name ?? '', maxlength: '120', autocomplete: 'off', autocapitalize: 'words', placeholder: item ? item.text : 'Name' });
  const price = h('input', { value: amountInput(item?.minor ?? null), inputmode: 'decimal', autocomplete: 'off', placeholder: '0.00' });
  const quantity = h('input', { value: String((item?.quantityMilli ?? 1000) / 1000), inputmode: 'decimal', autocomplete: 'off' });
  const discount = h('input', { type: 'checkbox', checked: (item?.minor ?? 0) < 0 });
  const problem = h('p', { class: 'problem', role: 'alert' });
  openSheet(item ? 'Edit item' : 'Add item', (close) => {
    const save = () => {
      const typed = name.value.trim();
      const minor = readAmount(price.value);
      const quantityMilli = readMilli(quantity.value) || undefined;
      const wrong = !typed && !item ? 'Enter a name.' : minor === undefined ? 'Enter a price such as 12.34.' : quantityMilli === undefined ? 'Enter a quantity such as 2 or 1.25.' : '';
      problem.textContent = wrong;
      if (wrong) return;
      // Clearing a suggestion keeps the printed text, so that it isn't suggested again.
      const kept = typed || (item?.name ? item.text : '');
      done({
        text: item?.text ?? kept, code: item?.code ?? '', name: kept, suggested: false,
        quantityMilli: quantityMilli!, unit: item?.unit ?? '', minor: minor && discount.checked ? -minor : minor!,
      });
      close();
    };
    return [
      item && h('p', { class: 'usage' }, `Printed as “${item.text}”${item.code && item.code !== item.text ? `, code ${item.code}` : ''}`),
      item?.suggested && h('p', { class: 'usage' }, 'This name is a suggestion.'),
      problem,
      h('form', { class: 'form', novalidate: true, onsubmit: (event: Event) => { event.preventDefault(); save(); } },
        h('label', {}, 'Name', name),
        h('div', { class: 'pair' }, h('label', {}, 'Price', price), h('label', {}, item?.unit ? `Quantity (${item.unit})` : 'Quantity', quantity)),
        h('label', { class: 'check' }, discount, 'Discount or return'),
        h('button', { type: 'submit', class: 'primary' }, item ? 'Done' : 'Add item')),
      item && h('button', { type: 'button', class: 'calendar-danger wide remove', onclick: () => { done(null); close(); } }, 'Remove item'),
    ];
  });
}

/** Why the items should be checked, or an empty text. */
export function itemsProblem(items: ReceiptItem[], fields: ReceiptFields): string {
  const unread = items.filter((item) => item.minor === null).length;
  if (unread) return `${plural(unread, 'price')} couldn't be read. Tap an item to fill it in.`;
  const sum = sumItems(items);
  const expected = expectedSum({ subtotal: fields.subtotalMinor, total: fields.totalMinor, tax: fields.taxMinor });
  if (sum === null || expected === null || sum === expected) return '';
  return `These add up to ${amountText(sum, fields.currency)}, but the ${fields.subtotalMinor === null ? 'total before tax' : 'subtotal'} is ${amountText(expected, fields.currency)}. An item may be missing or misread.`;
}

export interface ItemsEditor {
  element: HTMLElement;
  show(items: ReceiptItem[], fields: ReceiptFields): void;
}

interface EditorOptions {
  onChange: (items: ReceiptItem[]) => void;
  /** Finds the items of a receipt that was saved before they were read. */
  find?: (() => ReceiptItem[]) | undefined;
  /** Adds suggested names, and says why when it can't. */
  suggest: () => Promise<string>;
}

/** The items of a receipt that is being reviewed or edited. */
export function itemsEditor({ onChange, find, suggest }: EditorOptions): ItemsEditor {
  let items: ReceiptItem[] = [];
  let currency = 'USD';
  const count = h('span', { class: 'shown' });
  const note = h('p', { class: 'items-note', role: 'status' });
  const list = h('ul');
  const change = (next: ReceiptItem[]) => {
    items = next;
    onChange(next);
  };
  const nameButton = h('button', { type: 'button', class: 'outline', onclick: async () => {
    nameButton.disabled = true;
    nameButton.textContent = 'Finding names…';
    const problem = await suggest();
    nameButton.disabled = false;
    nameButton.textContent = 'Find names';
    if (!problem) return;
    note.textContent = problem;
    note.hidden = false;
  } }, 'Find names');
  const search = h('button', { type: 'button', class: 'outline', onclick: () => {
    const found = find!();
    if (found.length) change(found);
    else note.textContent = 'No items were found in the text of this receipt.';
    note.hidden = false;
  } }, 'Find items');
  const element = h('details', { class: 'card more items' },
    h('summary', { class: 'field-row' }, icon('list-bullets', 'lead'), h('span', { class: 'name' }, 'Items'), h('span', { class: 'value' }, count), icon('chevron-right', 'chevron')),
    note, list,
    h('div', { class: 'item-actions' }, nameButton, find && search, h('button', { type: 'button', class: 'outline', onclick: () => editItem(null, (item) => item && change([...items, item])) }, icon('plus'), 'Add item')));

  return {
    element,
    show(next, fields) {
      items = next;
      currency = fields.currency;
      const sum = sumItems(items);
      count.textContent = items.length ? String(items.length) + (sum === null ? '' : ` · ${amountText(sum, currency)}`) : 'None';
      count.toggleAttribute('data-empty', !items.length);
      const text = itemsProblem(items, fields);
      note.textContent = text;
      note.hidden = !text;
      list.replaceChildren(...items.map((item, i) => itemRow(item, currency, () => editItem(item, (edited) => change(edited ? items.map((other, n) => (n === i ? edited : isSame(other, item) && (!other.name || other.suggested) ? { ...other, name: edited.name, suggested: false } : other)) : items.filter((_, n) => n !== i))))));
      nameButton.hidden = !items.some((item) => !item.name && (item.minor ?? 0) >= 0);
      search.hidden = Boolean(items.length);
    },
  };
}

/** Whether the owner changed more than names, compared with what was read. */
export const isCorrected = (before: ReceiptItem[], after: ReceiptItem[]): boolean => {
  const printed = (items: ReceiptItem[]) => JSON.stringify(items.map(({ text, code, quantityMilli, unit, minor }) => [text, code, quantityMilli, unit, minor]));
  return printed(before) !== printed(after);
};

/** Why **Find names** changed nothing, or an empty text. */
export function namesProblem(found: { apply: (current: ReceiptItem[]) => ReceiptItem[]; complete: boolean } | null, items: ReceiptItem[]): string {
  if (!found) return 'Names can’t be looked up right now. Check the connection.';
  if (!found.complete) return 'Suggestions aren’t available right now. Try again later.';
  return found.apply(items).every((item, i) => item.name === items[i]!.name) ? 'No names were found for these.' : '';
}

/** Whether two lines are the same product. */
const isSame = (a: ReceiptItem, b: ReceiptItem) => a.code === b.code && (Boolean(a.code) || a.text === b.text);

const wantsName = (item: ReceiptItem) => (!item.name || item.suggested) && (item.minor ?? 0) >= 0;

/** Looks up the known names of items that have none, or only a suggested one. Null when there is nothing to ask or no connection. */
export async function findNames(merchant: string, items: ReceiptItem[], suggest = false): Promise<{ apply: (current: ReceiptItem[]) => ReceiptItem[]; complete: boolean } | null> {
  const asked = items.filter(wantsName);
  if (!asked.length || !navigator.onLine) return null;
  const answer = await api.names(merchant, asked, suggest).catch(() => null);
  if (!answer) return null;
  return {
    complete: answer.complete,
    // Matched by what is printed, because items may have been edited meanwhile.
    apply: (current) => current.map((item) => {
      const found = wantsName(item) ? answer.names[asked.findIndex((other) => other.text === item.text && other.code === item.code)] : null;
      return found ? { ...item, ...found } : item;
    }),
  };
}
