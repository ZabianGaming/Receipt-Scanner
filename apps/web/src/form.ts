import type { Category, MerchantSummary, ReceiptFields, ReceiptKind } from '@receipts/api/types';
import { compactMerchantText, SEED_MERCHANTS } from '@receipts/merchant-profiles';
import { appliedCategory, categoryIcon, categorySelect, GAS, usualCategory } from './categories.ts';
import { h, icon } from './dom.ts';
import { amountInput, amountText, clock, currencySign, fullDate, KIND_NAMES, milliText, plural, readAmount, readMilli } from './format.ts';
import type { Draft } from './store.ts';

const CURRENCIES = ['USD', 'CAD', 'EUR', 'GBP', 'MXN', 'JPY', 'AUD', 'CHF'];
const AMOUNTS = ['totalMinor', 'subtotalMinor', 'taxMinor'] as const;
const FUEL = ['fuelMinor', 'gallonsMilli', 'gallonPriceMilli'] as const;
/** Everything but the tags has its own control. */
type Named = Exclude<keyof ReceiptFields, 'kind'>;
type NumberField = (typeof AMOUNTS)[number] | (typeof FUEL)[number];

export interface ReceiptForm {
  element: HTMLElement;
  /** The total, shown beside the pictures. */
  total: HTMLElement;
  /** Says how many values to check. Hidden when there are none. */
  banner: HTMLElement;
  /** Shows new values, except in the field being typed in. */
  show(fields: ReceiptFields, doubts?: Draft['doubts']): void;
  /** The values as they are, with nothing for those that can't be read. */
  current(): ReceiptFields;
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
  /** The total as it was read, if it was. */
  readTotal: () => number | null;
  onInput?: (names: (keyof ReceiptFields)[], fields: ReceiptFields) => void;
}

export function receiptForm({ merchants, categories, printed, readTotal, onInput }: FormOptions): ReceiptForm {
  const names = new Map([...SEED_MERCHANTS.map((m) => m.canonicalName), ...merchants.map((m) => m.name)].map((name) => [compactMerchantText(name) || name, name]));
  const options = h('datalist', { id: 'merchant-names' }, ...[...names.values()].sort((a, b) => a.localeCompare(b)).map((name) => h('option', { value: name })));
  const amount = (placeholder = 'Not set') => h('input', { inputmode: 'decimal', autocomplete: 'off', placeholder });
  const inputs = {
    merchant: h('input', { list: 'merchant-names', maxlength: '120', autocomplete: 'off', autocapitalize: 'words', placeholder: 'Not set' }),
    categoryId: categorySelect(categories, null, 'Choose a category'),
    purchaseDate: h('input', { type: 'date' }),
    purchaseTime: h('input', { type: 'time' }),
    currency: h('select', {}, ...CURRENCIES.map((code) => h('option', { value: code }, code))),
    totalMinor: amount('0.00'),
    subtotalMinor: amount(),
    taxMinor: amount(),
    storeNumber: h('input', { maxlength: '40', autocomplete: 'off', placeholder: 'Not set' }),
    address: h('input', { maxlength: '200', autocomplete: 'off', autocapitalize: 'words', placeholder: 'Not set' }),
    gallonsMilli: amount(),
    gallonPriceMilli: amount(),
    fuelMinor: amount(),
    notes: h('textarea', { maxlength: '10000', rows: '2', placeholder: 'Tap to add notes…' }),
  };
  const tag = (label: string, symbol: SVGSVGElement, checked: boolean) => {
    const input = h('input', { type: 'checkbox', checked });
    return { input, element: h('label', {}, input, symbol, label, icon('check', 'chosen')) };
  };
  const { input: purchase, element: purchaseTag } = tag('Purchase', icon('wallet'), true);
  const { input: returned, element: returnTag } = tag('Return', icon('r-undo'), false);
  const kindNow = (): ReceiptKind => (!returned.checked ? 'purchase' : purchase.checked ? 'both' : 'return');
  /** An exchange can end either way. */
  const moneyBack = h('input', { type: 'checkbox' });
  const moneyBackRow = h('label', { class: 'check', hidden: true }, moneyBack, h('span', {}, 'I got money back overall'));
  /** Amounts are typed without a minus sign, which phone keyboards don't have. */
  const signNow = () => (kindNow() === 'return' || (kindNow() === 'both' && moneyBack.checked) ? -1 : 1);
  const remember = h('input', { type: 'checkbox' });
  const rememberText = h('span');
  const rememberRow = h('label', { class: 'check', hidden: true }, remember, rememberText);
  const categoryNote = h('p', { class: 'usage', role: 'status' });
  const doubtTexts = {} as Record<Named, HTMLElement>;

  /** Values with a picker are shown as text, with the control itself invisible over the whole row. */
  const shownValues: Partial<Record<Named, HTMLElement>> = {};
  const row = (symbol: SVGSVGElement, name: Named, label: string): HTMLLabelElement => {
    const input = inputs[name];
    const covered = ['purchaseDate', 'purchaseTime', 'currency', 'categoryId'].includes(name);
    doubtTexts[name] = h('span', { class: 'doubt', id: `${name}-doubt` });
    input.setAttribute('aria-describedby', `${name}-doubt`);
    input.setAttribute('aria-label', label);
    symbol.classList.add('lead');
    if (covered) {
      shownValues[name] = h('span', { class: 'shown', 'aria-hidden': 'true' });
      input.classList.add('cover');
      // With a mouse, a date is only opened by the small button inside it, which can't be seen here.
      if (input instanceof HTMLInputElement && matchMedia('(pointer: fine)').matches) input.addEventListener('click', () => input.showPicker());
    }
    return h('label', { class: `field-row${name === 'notes' ? ' tall' : ''}`, 'data-field': name },
      symbol, h('span', { class: 'name' }, label),
      h('span', { class: 'value' }, covered ? shownValues[name] : input, icon('triangle-alert', 'warn')),
      name !== 'notes' && icon('chevron-right', 'chevron'), doubtTexts[name], covered && input);
  };

  const kindText = h('span', { class: 'shown' });
  const kinds = h('div', { hidden: true }, h('div', { class: 'kinds', role: 'group', 'aria-label': 'Transaction' }, purchaseTag, returnTag), moneyBackRow);
  const kindRow = h('button', { type: 'button', class: 'field-row', 'aria-expanded': 'false', onclick: () => {
    kinds.hidden = !kinds.hidden;
    kindRow.setAttribute('aria-expanded', String(!kinds.hidden));
  } }, icon('r-swap', 'lead'), h('span', { class: 'name' }, 'Transaction'), h('span', { class: 'value' }, kindText), icon('chevron-right', 'chevron'));
  const fuelFields = h('div', {},
    row(icon('r-fuel'), 'gallonsMilli', 'Gallons'), row(icon('r-dollar'), 'gallonPriceMilli', 'Price per gallon'), row(icon('r-dollar'), 'fuelMinor', 'Fuel amount'));
  const more = h('details', { class: 'card more' },
    h('summary', { class: 'field-row' }, icon('list-bullets', 'lead'), h('span', { class: 'name' }, 'Additional details'), icon('chevron-right', 'chevron')),
    fuelFields,
    row(icon('r-dollar'), 'subtotalMinor', 'Subtotal'), row(icon('r-dollar'), 'taxMinor', 'Tax'),
    row(icon('clock'), 'purchaseTime', 'Time'), row(icon('landmark'), 'currency', 'Currency'),
    row(icon('r-pin'), 'address', 'Store location'), row(icon('r-store'), 'storeNumber', 'Store number'), row(icon('file-text'), 'notes', 'Notes'));
  const element = h('form', { class: 'details', novalidate: true, onsubmit: (event: Event) => event.preventDefault() },
    options, h('h2', { class: 'group-title' }, 'Receipt details'),
    h('div', { class: 'card' },
      row(icon('r-store'), 'merchant', 'Merchant'), rememberRow, row(icon('calendar-days'), 'purchaseDate', 'Date'),
      row(icon('r-tag'), 'categoryId', 'Category'), categoryNote, kindRow, kinds),
    more);

  const sign = h('span', { 'aria-hidden': 'true' });
  const totalNote = h('span', { class: 'pill', 'data-tone': 'green' }, icon('check'), 'Read from receipt');
  doubtTexts.totalMinor = h('span', { class: 'doubt', id: 'totalMinor-doubt' });
  inputs.totalMinor.setAttribute('aria-describedby', 'totalMinor-doubt');
  inputs.totalMinor.setAttribute('aria-label', 'Receipt total');
  const clear = h('button', { type: 'button', class: 'plain icon-button', 'aria-label': 'Clear the total', onclick: () => {
    inputs.totalMinor.value = '';
    inputs.totalMinor.focus();
    changed('totalMinor');
  } }, icon('x'));
  // Keeps the keyboard open.
  clear.addEventListener('pointerdown', (event) => event.preventDefault());
  const total = h('div', { class: 'hero-total' }, h('span', { class: 'name' }, 'Receipt total'),
    h('label', { class: 'total-box' }, sign, inputs.totalMinor, icon('pencil'), clear), totalNote, doubtTexts.totalMinor);

  const bannerTitle = h('strong');
  const banner = h('div', { class: 'banner', role: 'status', hidden: true }, icon('triangle-alert'),
    h('div', {}, bannerTitle, h('span', {}, 'The highlighted details may not be right.')));
  function showBanner(): void {
    const count = Object.values(doubtTexts).filter((text) => text.textContent).length;
    banner.hidden = !count;
    if (count) bannerTitle.textContent = `Check ${plural(count, 'field')}`;
  }

  const setDoubt = (name: Named, text = '') => {
    doubtTexts[name].textContent = text;
    doubtTexts[name].parentElement!.toggleAttribute('data-doubt', Boolean(text));
  };

  /** Shows the values that are not visible in their own control. */
  function showValues(): void {
    const { fields } = values();
    const category = appliedCategory(fields, merchants, categories);
    const set = (name: Named, text: string, symbol?: SVGSVGElement) => {
      shownValues[name]!.replaceChildren(...(symbol && text ? [symbol] : []), text || 'Not set');
      shownValues[name]!.toggleAttribute('data-empty', !text);
    };
    set('purchaseDate', fields.purchaseDate ? fullDate(fields.purchaseDate) : '');
    set('purchaseTime', fields.purchaseTime ? clock(fields.purchaseTime) : '');
    set('currency', fields.currency);
    set('categoryId', category.label, icon(categoryIcon(category.id)));
    shownValues.categoryId!.classList.toggle('chip-value', Boolean(category.label));
    kindText.textContent = KIND_NAMES[kindNow()];
    moneyBackRow.hidden = kindNow() !== 'both';
    sign.textContent = (signNow() < 0 ? '-' : '') + currencySign(fields.currency);
    const read = readTotal();
    totalNote.hidden = read === null || fields.totalMinor !== read || Boolean(doubtTexts.totalMinor.textContent);
    showBanner();
  }

  function values(): { fields: ReceiptFields; invalid: NumberField | undefined } {
    let invalid: NumberField | undefined;
    const number = (name: NumberField, read: (text: string) => number | null | undefined) => {
      const value = read(inputs[name].value);
      if (value === undefined) invalid ??= name;
      return value ?? null;
    };
    const minor = (name: (typeof AMOUNTS)[number]) => {
      const value = number(name, (text) => readAmount(text.replace(/^\s*-/, '')));
      return value ? value * signNow() * (kindNow() === 'both' && inputs[name].value.trim().startsWith('-') ? -1 : 1) : value;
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
      kind: kindNow(),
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
    const { fields } = values();
    const { merchant, categoryId, fuelMinor, totalMinor, currency } = fields;
    const nameOf = (id: string) => categories.find((c) => c.id === id)?.name;
    const usual = usualCategory(merchant, merchants);
    const usualName = usual && nameOf(usual);
    inputs.categoryId.options[0]!.textContent = appliedCategory({ ...fields, categoryId: null }, merchants, categories).label || 'Choose a category';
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
      if (name === 'kind') continue;
      setDoubt(name);
      inputs[name].removeAttribute('aria-invalid');
    }
    offerAlias();
    describeCategory();
    showValues();
    onInput?.(changedNames, values().fields);
  }
  for (const name of Object.keys(inputs) as Named[]) inputs[name].addEventListener('input', () => changed(name));
  for (const [input, other] of [[purchase, returned], [returned, purchase]] as const) {
    input.addEventListener('change', () => {
      // A receipt is always at least one of the two.
      if (!purchase.checked && !returned.checked) other.checked = true;
      changed('kind', ...AMOUNTS);
    });
  }
  moneyBack.addEventListener('change', () => changed(...AMOUNTS));

  return {
    element,
    total,
    banner,
    show(fields, doubts = {}) {
      const typing = document.activeElement;
      const set = (name: Named, value: string) => {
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
      purchase.checked = fields.kind !== 'return';
      returned.checked = fields.kind !== 'purchase';
      // Choosing it before typing an amount has to last.
      if (fields.totalMinor) moneyBack.checked = fields.totalMinor < 0;
      // The tax of an exchange can go the other way than its total, when only the returned part was taxed.
      for (const name of AMOUNTS) set(name, kindNow() === 'both' && (fields[name] ?? 0) * signNow() < 0 ? `-${amountInput(fields[name])}` : amountInput(fields[name]));
      set('storeNumber', fields.storeNumber);
      set('address', fields.address);
      set('categoryId', categoryId ?? '');
      set('fuelMinor', amountInput(fields.fuelMinor));
      set('gallonsMilli', fields.gallonsMilli === null ? '' : milliText(fields.gallonsMilli));
      set('gallonPriceMilli', fields.gallonPriceMilli === null ? '' : milliText(fields.gallonPriceMilli));
      set('notes', fields.notes);
      offerAlias();
      describeCategory();
      showValues();
    },
    current: () => values().fields,
    read() {
      const { fields, invalid } = values();
      if (!invalid) return fields;
      setDoubt(invalid, invalid === 'gallonsMilli' || invalid === 'gallonPriceMilli' ? 'Enter a number such as 2.699.' : 'Enter an amount such as 12.34.');
      inputs[invalid].setAttribute('aria-invalid', 'true');
      showValues();
      if (invalid !== 'totalMinor') more.open = true;
      inputs[invalid].focus();
      return null;
    },
    alias: () => (remember.checked && !rememberRow.hidden ? printed().text.slice(0, 120) : undefined),
  };
}
