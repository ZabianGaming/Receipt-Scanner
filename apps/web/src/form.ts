import type { Category, MerchantSummary, ReceiptFields } from '@receipts/api/types';
import { compactMerchantText, SEED_MERCHANTS } from '@receipts/merchant-profiles';
import { categorySelect, GAS, usualCategory } from './categories.ts';
import { h } from './dom.ts';
import { amountInput, amountText, milliText, readAmount, readMilli } from './format.ts';
import type { Draft } from './store.ts';

const CURRENCIES = ['USD', 'CAD', 'EUR', 'GBP', 'MXN', 'JPY', 'AUD', 'CHF'];
const AMOUNTS = ['totalMinor', 'subtotalMinor', 'taxMinor'] as const;
const FUEL = ['fuelMinor', 'gallonsMilli', 'gallonPriceMilli'] as const;
type NumberField = (typeof AMOUNTS)[number] | (typeof FUEL)[number];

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
  merchants: MerchantSummary[];
  categories: Category[];
  /** The merchant line as printed, offered as another name for the merchant. */
  printed: () => { text: string; recognized: string };
  onInput?: (names: (keyof ReceiptFields)[], fields: ReceiptFields) => void;
}

export function receiptForm({ merchants, categories, printed, onInput }: FormOptions): ReceiptForm {
  const names = new Map([...SEED_MERCHANTS.map((m) => m.canonicalName), ...merchants.map((m) => m.name)].map((name) => [compactMerchantText(name) || name, name]));
  const options = h('datalist', { id: 'merchant-names' }, ...[...names.values()].sort((a, b) => a.localeCompare(b)).map((name) => h('option', { value: name })));
  const amount = (placeholder = '0.00') => h('input', { inputmode: 'decimal', autocomplete: 'off', placeholder });
  const inputs = {
    merchant: h('input', { list: 'merchant-names', maxlength: '120', autocomplete: 'off', autocapitalize: 'words' }),
    categoryId: categorySelect(categories, null, 'Choose a category'),
    purchaseDate: h('input', { type: 'date' }),
    purchaseTime: h('input', { type: 'time' }),
    currency: h('select', {}, ...CURRENCIES.map((code) => h('option', { value: code }, code))),
    totalMinor: amount(),
    subtotalMinor: amount(),
    taxMinor: amount(),
    storeNumber: h('input', { maxlength: '40', autocomplete: 'off' }),
    address: h('input', { maxlength: '200', autocomplete: 'off', autocapitalize: 'words' }),
    gallonsMilli: amount('0.000'),
    gallonPriceMilli: amount('0.000'),
    fuelMinor: amount(),
    notes: h('textarea', { maxlength: '10000' }),
  };
  const refund = h('input', { type: 'checkbox' });
  const remember = h('input', { type: 'checkbox' });
  const rememberText = h('span');
  const rememberRow = h('label', { class: 'check', hidden: true }, remember, rememberText);
  const categoryNote = h('p', { class: 'usage', role: 'status' });
  const doubtTexts = {} as Record<keyof ReceiptFields, HTMLElement>;

  const field = (name: keyof ReceiptFields, label: string): HTMLLabelElement => {
    doubtTexts[name] = h('span', { class: 'doubt', id: `${name}-doubt` });
    inputs[name].setAttribute('aria-describedby', `${name}-doubt`);
    return h('label', { 'data-field': name }, label, inputs[name], doubtTexts[name]);
  };
  const fuelFields = h('div', { class: 'fuel' },
    h('div', { class: 'pair' }, field('gallonsMilli', 'Gallons'), field('gallonPriceMilli', 'Price per gallon')),
    field('fuelMinor', 'Fuel amount'));
  const more = h('details', {}, h('summary', {}, 'More details'),
    h('div', {},
      fuelFields,
      h('div', { class: 'pair' }, field('subtotalMinor', 'Subtotal'), field('taxMinor', 'Tax')),
      h('div', { class: 'pair' }, field('purchaseTime', 'Time'), field('currency', 'Currency')),
      field('storeNumber', 'Store number'), field('address', 'Address')));
  const element = h('form', { class: 'form', novalidate: true, onsubmit: (event: Event) => event.preventDefault() },
    options, field('merchant', 'Merchant'), rememberRow,
    h('div', { class: 'pair' }, field('purchaseDate', 'Date'), field('totalMinor', 'Total')),
    h('label', { class: 'check' }, refund, 'This is a refund'),
    field('categoryId', 'Category'), categoryNote,
    more, field('notes', 'Notes'));

  const setDoubt = (name: keyof ReceiptFields, text = '') => {
    doubtTexts[name].textContent = text;
    doubtTexts[name].parentElement!.toggleAttribute('data-doubt', Boolean(text));
  };

  function values(): { fields: ReceiptFields; invalid: NumberField | undefined } {
    let invalid: NumberField | undefined;
    const number = (name: NumberField, read: (text: string) => number | null | undefined) => {
      const value = read(inputs[name].value);
      if (value === undefined) invalid ??= name;
      return value ?? null;
    };
    const minor = (name: (typeof AMOUNTS)[number]) => {
      const value = number(name, readAmount);
      return value && refund.checked ? -value : value;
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
      address: inputs.address.value.trim(),
      categoryId: inputs.categoryId.value || null,
      fuelMinor: number('fuelMinor', readAmount) || null,
      gallonsMilli: number('gallonsMilli', readMilli) || null,
      gallonPriceMilli: number('gallonPriceMilli', readMilli) || null,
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

  /** Says which category applies when none is chosen, and what a choice will do. */
  function describeCategory(): void {
    const { merchant, categoryId, fuelMinor, totalMinor, currency } = values().fields;
    const nameOf = (id: string) => categories.find((c) => c.id === id)?.name;
    const usual = usualCategory(merchant, merchants);
    const usualName = usual && nameOf(usual);
    const automatic = fuelMinor ? `${nameOf(GAS)} (fuel)` : usualName && `${usualName} (usual)`;
    inputs.categoryId.options[0]!.textContent = automatic || 'Choose a category';
    fuelFields.hidden = !fuelMinor && categoryId !== GAS && !inputs.gallonsMilli.value && !inputs.gallonPriceMilli.value;
    const rest = fuelMinor && totalMinor && (!categoryId || categoryId === GAS) ? totalMinor - fuelMinor : 0;
    const chosen = categoryId && nameOf(categoryId);
    let note = '';
    if (rest > 0) note = `${amountText(rest, currency)} of this isn't fuel. It counts as ${usualName || 'no category'}.`;
    else if (chosen && merchant && !usual && !fuelMinor && categoryId !== GAS) note = `${chosen} will be the usual category for ${merchant}.`;
    categoryNote.textContent = note;
    categoryNote.hidden = !note;
  }

  function changed(...changedNames: (keyof ReceiptFields)[]): void {
    for (const name of changedNames) {
      setDoubt(name);
      inputs[name].removeAttribute('aria-invalid');
    }
    offerAlias();
    describeCategory();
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
      const { categoryId } = fields;
      if (!CURRENCIES.includes(fields.currency)) inputs.currency.append(h('option', { value: fields.currency }, fields.currency));
      if (categoryId && ![...inputs.categoryId.options].some((o) => o.value === categoryId)) inputs.categoryId.append(h('option', { value: categoryId }, 'Unknown category'));
      set('merchant', fields.merchant);
      set('purchaseDate', fields.purchaseDate ?? '');
      set('purchaseTime', fields.purchaseTime ?? '');
      set('currency', fields.currency);
      for (const name of AMOUNTS) set(name, amountInput(fields[name]));
      set('storeNumber', fields.storeNumber);
      set('address', fields.address);
      set('categoryId', categoryId ?? '');
      set('fuelMinor', amountInput(fields.fuelMinor));
      set('gallonsMilli', fields.gallonsMilli === null ? '' : milliText(fields.gallonsMilli));
      set('gallonPriceMilli', fields.gallonPriceMilli === null ? '' : milliText(fields.gallonPriceMilli));
      set('notes', fields.notes);
      // Ticking the box before typing an amount has to last.
      if (AMOUNTS.some((name) => fields[name])) refund.checked = AMOUNTS.some((name) => (fields[name] ?? 0) < 0);
      offerAlias();
      describeCategory();
    },
    read() {
      const { fields, invalid } = values();
      if (!invalid) return fields;
      setDoubt(invalid, invalid === 'gallonsMilli' || invalid === 'gallonPriceMilli' ? 'Enter a number such as 2.699.' : 'Enter an amount such as 12.34.');
      inputs[invalid].setAttribute('aria-invalid', 'true');
      if (invalid !== 'totalMinor') more.open = true;
      inputs[invalid].focus();
      return null;
    },
    alias: () => (remember.checked && !rememberRow.hidden ? printed().text.slice(0, 120) : undefined),
  };
}
