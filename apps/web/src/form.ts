import type { ReceiptFields } from '@receipts/api/types';
import { compactMerchantText, SEED_MERCHANTS } from '@receipts/merchant-profiles';
import { h } from './dom.ts';
import { amountInput, readAmount } from './format.ts';
import type { Draft } from './store.ts';

const CURRENCIES = ['USD', 'CAD', 'EUR', 'GBP', 'MXN', 'JPY', 'AUD', 'CHF'];
const AMOUNTS = ['totalMinor', 'subtotalMinor', 'taxMinor'] as const;

export interface ReceiptForm {
  element: HTMLElement;
  /** Shows new values, except in the field being typed in. */
  show(fields: ReceiptFields, doubts?: Draft['doubts']): void;
  /** The values as typed, or null after pointing out one that can't be saved. */
  read(): ReceiptFields | null;
  /** The printed name to remember, when the owner asked for that. */
  alias(): string | undefined;
}

interface FormOptions {
  merchants: string[];
  /** The merchant line as printed, offered as another name for the merchant. */
  printed: () => { text: string; recognized: string };
  onInput?: (names: (keyof ReceiptFields)[], fields: ReceiptFields) => void;
}

export function receiptForm({ merchants, printed, onInput }: FormOptions): ReceiptForm {
  const names = new Map([...SEED_MERCHANTS.map((m) => m.canonicalName), ...merchants].map((name) => [compactMerchantText(name) || name, name]));
  const options = h('datalist', { id: 'merchant-names' }, ...[...names.values()].sort((a, b) => a.localeCompare(b)).map((name) => h('option', { value: name })));
  const amount = () => h('input', { inputmode: 'decimal', autocomplete: 'off', placeholder: '0.00' });
  const inputs = {
    merchant: h('input', { list: 'merchant-names', maxlength: '120', autocomplete: 'off', autocapitalize: 'words' }),
    purchaseDate: h('input', { type: 'date' }),
    purchaseTime: h('input', { type: 'time' }),
    currency: h('select', {}, ...CURRENCIES.map((code) => h('option', { value: code }, code))),
    totalMinor: amount(),
    subtotalMinor: amount(),
    taxMinor: amount(),
    storeNumber: h('input', { maxlength: '40', autocomplete: 'off' }),
    notes: h('textarea', { maxlength: '10000' }),
  };
  const refund = h('input', { type: 'checkbox' });
  const remember = h('input', { type: 'checkbox' });
  const rememberText = h('span');
  const rememberRow = h('label', { class: 'check', hidden: true }, remember, rememberText);
  const doubtTexts = {} as Record<keyof ReceiptFields, HTMLElement>;

  const field = (name: keyof ReceiptFields, label: string): HTMLLabelElement => {
    doubtTexts[name] = h('span', { class: 'doubt', id: `${name}-doubt` });
    inputs[name].setAttribute('aria-describedby', `${name}-doubt`);
    return h('label', { 'data-field': name }, label, inputs[name], doubtTexts[name]);
  };
  const more = h('details', {}, h('summary', {}, 'More details'),
    h('div', {},
      h('div', { class: 'pair' }, field('subtotalMinor', 'Subtotal'), field('taxMinor', 'Tax')),
      h('div', { class: 'pair' }, field('purchaseTime', 'Time'), field('currency', 'Currency')),
      field('storeNumber', 'Store number')));
  const element = h('form', { class: 'form', novalidate: true, onsubmit: (event: Event) => event.preventDefault() },
    options, field('merchant', 'Merchant'), rememberRow,
    h('div', { class: 'pair' }, field('purchaseDate', 'Date'), field('totalMinor', 'Total')),
    h('label', { class: 'check' }, refund, 'This is a refund'),
    more, field('notes', 'Notes'));

  const setDoubt = (name: keyof ReceiptFields, text = '') => {
    doubtTexts[name].textContent = text;
    doubtTexts[name].parentElement!.toggleAttribute('data-doubt', Boolean(text));
  };

  function values(): { fields: ReceiptFields; invalid: (typeof AMOUNTS)[number] | undefined } {
    let invalid: (typeof AMOUNTS)[number] | undefined;
    const minor = (name: (typeof AMOUNTS)[number]) => {
      const value = readAmount(inputs[name].value);
      if (value === undefined) invalid ??= name;
      return value ? (refund.checked ? -value : value) : (value ?? null);
    };
    const fields: ReceiptFields = {
      merchant: inputs.merchant.value.trim(),
      purchaseDate: inputs.purchaseDate.value || null,
      purchaseTime: inputs.purchaseTime.value.slice(0, 5) || null,
      currency: inputs.currency.value,
      totalMinor: minor('totalMinor'),
      subtotalMinor: minor('subtotalMinor'),
      taxMinor: minor('taxMinor'),
      storeNumber: inputs.storeNumber.value.trim(),
      notes: inputs.notes.value,
    };
    return { fields, invalid };
  }

  function offerAlias(): void {
    const { text, recognized } = printed();
    const merchant = inputs.merchant.value.trim();
    // Not needed when the printed name already led to this merchant, or is the same name.
    const useful = Boolean(merchant && text && merchant !== recognized && compactMerchantText(text) && compactMerchantText(text) !== compactMerchantText(merchant));
    rememberRow.hidden = !useful;
    rememberText.textContent = `Next time, read “${text}” as ${merchant}`;
    if (!useful) remember.checked = false;
  }

  function changed(...changedNames: (keyof ReceiptFields)[]): void {
    for (const name of changedNames) {
      setDoubt(name);
      inputs[name].removeAttribute('aria-invalid');
    }
    offerAlias();
    onInput?.(changedNames, values().fields);
  }
  for (const name of Object.keys(inputs) as (keyof ReceiptFields)[]) inputs[name].addEventListener('input', () => changed(name));
  refund.addEventListener('change', () => changed(...AMOUNTS));

  return {
    element,
    show(fields, doubts = {}) {
      const typing = document.activeElement;
      const set = (name: keyof ReceiptFields, value: string) => {
        if (inputs[name] !== typing && inputs[name].value !== value) inputs[name].value = value;
        setDoubt(name, doubts[name]);
      };
      if (!CURRENCIES.includes(fields.currency)) inputs.currency.append(h('option', { value: fields.currency }, fields.currency));
      set('merchant', fields.merchant);
      set('purchaseDate', fields.purchaseDate ?? '');
      set('purchaseTime', fields.purchaseTime ?? '');
      set('currency', fields.currency);
      for (const name of AMOUNTS) set(name, amountInput(fields[name]));
      set('storeNumber', fields.storeNumber);
      set('notes', fields.notes);
      // Ticking the box before typing an amount has to last.
      if (AMOUNTS.some((name) => fields[name])) refund.checked = AMOUNTS.some((name) => (fields[name] ?? 0) < 0);
      offerAlias();
    },
    read() {
      const { fields, invalid } = values();
      if (!invalid) return fields;
      setDoubt(invalid, 'Enter an amount such as 12.34.');
      inputs[invalid].setAttribute('aria-invalid', 'true');
      if (invalid !== 'totalMinor') more.open = true;
      inputs[invalid].focus();
      return null;
    },
    alias: () => (remember.checked && !rememberRow.hidden ? printed().text.slice(0, 120) : undefined),
  };
}
