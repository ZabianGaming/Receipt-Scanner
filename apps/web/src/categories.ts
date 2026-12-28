import type { Category, MerchantSummary, ReceiptFields } from '@receipts/api/types';
import { CATEGORY, compactMerchantText, DEFAULT_CATEGORIES, SEED_MERCHANTS } from '@receipts/merchant-profiles';
import { api } from './api.ts';
import { choose, h, iconButton, message, openSheet } from './dom.ts';
import { loadMerchants, render, type View } from './router.ts';
import { readCache, writeCache } from './store.ts';

export const GAS = CATEGORY.gas;

export async function loadCategories(): Promise<Category[]> {
  const categories = await api.categories();
  await writeCache('categories', categories);
  return categories;
}
/** The categories from the last visit, so they can be chosen offline. */
export const savedCategories = async (): Promise<Category[]> => (await readCache<Category[]>('categories')) ?? DEFAULT_CATEGORIES;

/** ID of the category that this store's receipts usually have. */
export function usualCategory(name: string, merchants: MerchantSummary[]): string | null {
  const key = compactMerchantText(name);
  if (!key) return null;
  const same = (known: string) => compactMerchantText(known) === key;
  const own = merchants.find((m) => [m.name, ...m.aliases].some(same));
  return own ? own.categoryId : (SEED_MERCHANTS.find((m) => [m.canonicalName, ...m.aliases].some(same))?.category ?? null);
}

const ICONS: Record<string, string> = {
  [CATEGORY.gas]: 'r-fuel', [CATEGORY.groceries]: 'shopping-cart', [CATEGORY.dining]: 'r-utensils', [CATEGORY.home]: 'house',
  [CATEGORY.auto]: 'car', [CATEGORY.health]: 'heart', [CATEGORY.shopping]: 'r-bag',
};
export const categoryIcon = (id: string | null): string => ICONS[id ?? ''] ?? 'r-tag';

/** The category that these values lead to. Its label says why when it wasn't chosen. */
export function appliedCategory({ categoryId, fuelMinor, merchant }: Pick<ReceiptFields, 'categoryId' | 'fuelMinor' | 'merchant'>, merchants: MerchantSummary[], categories: Category[]): { id: string | null; label: string } {
  const nameOf = (id: string) => categories.find((c) => c.id === id)?.name;
  if (categoryId) return { id: categoryId, label: nameOf(categoryId) ?? 'Unknown category' };
  if (fuelMinor) return { id: GAS, label: `${nameOf(GAS) ?? 'Gas'} (fuel)` };
  const usual = usualCategory(merchant, merchants);
  const name = usual && nameOf(usual);
  return name ? { id: usual, label: `${name} (usual)` } : { id: null, label: '' };
}

export function categorySelect(categories: Category[], value: string | null, none: string): HTMLSelectElement {
  const select = h('select', {}, h('option', { value: '' }, none), ...categories.map((c) => h('option', { value: c.id }, c.name)));
  select.value = value ?? '';
  return select;
}

export async function categoriesView(): Promise<View> {
  const categories = await loadCategories();
  return {
    title: 'Categories',
    actions: [iconButton('plus', 'Add category', () => editCategory({ id: crypto.randomUUID(), name: '' }, categories))],
    nodes: [h('div', { class: 'body' }, h('h1', {}, 'Categories'),
      h('p', { class: 'usage' }, 'A receipt gets the usual category of its store. Fuel is always counted as Gas. You can choose another one on any receipt.'),
      h('ul', { class: 'card rows' }, ...categories.map((category) => h('li', { class: 'alias' },
        h('span', { class: 'row' }, category.name), iconButton('pencil', `Edit ${category.name}`, () => editCategory(category, categories))))))],
  };
}

function editCategory(category: Category, categories: Category[]): void {
  const isNew = !category.name;
  const name = h('input', { value: category.name, maxlength: '120', autocomplete: 'off', autocapitalize: 'words' });
  const into = categorySelect(categories.filter((c) => c.id !== category.id), null, 'No category');
  const problem = h('p', { class: 'problem', role: 'alert' });
  openSheet(isNew ? 'Add category' : category.name, (close) => {
    const attempt = async (action: () => Promise<unknown>) => {
      problem.textContent = '';
      try {
        await action();
        // Stores may have a different usual category now.
        await loadMerchants();
        // The page behind is brought up to date first, so nothing old can be tapped.
        await render();
        close();
      } catch (error) {
        problem.textContent = message(error);
      }
    };
    const submit = (action: () => Promise<unknown>) => (event: Event) => { event.preventDefault(); void attempt(action); };
    const remove = async () => {
      const answer = await choose(`Remove ${category.name}?`, 'No receipts are deleted.', [{ label: 'Remove category', icon: 'trash-2', danger: true }]);
      if (answer === 0) await api.removeCategory(category.id, into.value);
    };
    return [
      problem,
      h('form', { class: 'form', onsubmit: submit(() => api.saveCategory(category.id, name.value)) },
        h('label', {}, 'Name', name), h('button', { type: 'submit', class: 'primary' }, 'Save')),
      !isNew && category.id !== GAS && h('form', { class: 'form remove', onsubmit: submit(remove) },
        h('label', {}, 'When removed, move its receipts and stores to', into), h('button', { type: 'submit', class: 'outline calendar-danger' }, 'Remove category')),
    ];
  });
}
