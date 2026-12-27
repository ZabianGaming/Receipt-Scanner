import type { Spending } from '@receipts/api/types';
import { api, Offline, SignInRequired } from './api.ts';
import { GAS, loadCategories, savedCategories } from './categories.ts';
import { h, icon } from './dom.ts';
import { amountText, fullDate, milliText, monthName, plural } from './format.ts';
import { receiptRow } from './list.ts';
import { currentMonth, isPeriod, periodDays, periodPicker, type Period } from './period.ts';
import { go, type View } from './router.ts';
import { readCache, writeCache } from './store.ts';
import { averagePrice, byCurrency, byStore } from './summary.ts';

const NONE = 'none';

async function load(period: Period): Promise<{ spending: Spending; saved: boolean }> {
  const { from, to } = periodDays(period);
  const key = `spending ${period}`;
  try {
    const spending = await api.spending(from, to);
    await writeCache(key, spending);
    return { spending, saved: false };
  } catch (error) {
    const spending = error instanceof Offline || error instanceof SignInRequired ? await readCache<Spending>(key) : undefined;
    if (!spending) throw error;
    return { spending, saved: true };
  }
}

const address = (period: Period, category?: string) => `page=spending&period=${period}${category ? `&category=${category}` : ''}`;

/** A row with a bar that shows its share. Refunds that outweigh purchases have none. */
function amountRow(name: string, note: string, minor: number, currency: string, largest: number, target: string): HTMLLIElement {
  const bar = h('span');
  bar.style.width = `${largest > 0 ? Math.max(0, Math.round((minor / largest) * 100)) : 0}%`;
  return h('li', {}, h('button', { type: 'button', class: 'row', onclick: () => go(target) },
    h('span', { class: 'row-copy spread' }, h('span', { class: 'row-title' }, name), h('span', { class: 'progress', 'aria-hidden': 'true' }, bar), note && h('span', { class: 'row-meta' }, note)),
    h('span', { class: `receipt-amount${minor < 0 ? ' refund' : ''}` }, amountText(minor, currency)), icon('chevron-right', 'chevron')));
}

const heading = (text: string) => h('h2', {}, text);
const fuelText = (fuel: { gallonsMilli: number; fuelMinor: number }) => `${milliText(fuel.gallonsMilli)} gal, average $${milliText(averagePrice(fuel)!)} per gallon`;

export async function spendingView(query: URLSearchParams): Promise<View> {
  const wanted = query.get('period');
  const period = isPeriod(wanted) ? wanted : currentMonth();
  const category = query.get('category');
  const [{ spending, saved }, categories] = await Promise.all([load(period), loadCategories().catch(savedCategories)]);
  const nameOf = (id: string | null) => (id ? (categories.find((c) => c.id === id)?.name ?? 'Unknown category') : 'No category');
  const title = category ? nameOf(category === NONE ? null : category) : 'Spending';
  const picker = periodPicker(period, (next) => next && go(address(next, category ?? undefined), { replace: true }));

  const left = [
    spending.noTotal && `${plural(spending.noTotal, 'receipt')} without a total`,
    spending.noDate && `${plural(spending.noDate, 'receipt')} without a date`,
  ].filter(Boolean).join(' and ');
  const notes = [saved && 'Showing the amounts saved on this device.', left && `Not counted: ${left}.`].filter((note) => note !== false && note !== '');
  const nodes = [h('h1', {}, title), picker, ...notes.map((note) => h('p', { class: 'usage' }, note))];
  const view = (...more: Node[]): View => ({ title, nodes: [h('div', { class: 'body' }, ...nodes, ...more)] });

  if (!category) {
    if (!spending.rows.length) return view(h('p', { class: 'card empty-card' }, 'No receipts to add up here.'));
    return view(...byCurrency(spending.rows).flatMap(({ currency, minor, categories: amounts, months }) => {
      const largestMonth = Math.max(...months.map((m) => m.minor));
      return [
        h('p', { class: 'total' }, amountText(minor, currency)),
        h('ul', { class: 'card rows' }, ...amounts.map((a) => amountRow(nameOf(a.id), plural(a.count, 'receipt'), a.minor, currency, amounts[0]!.minor, address(period, a.id ?? NONE)))),
        ...(period.length === 4 && months.length ? [heading('By month'), h('ul', { class: 'card rows' }, ...months.map((m) => amountRow(monthName(`${m.month}-01`), '', m.minor, currency, largestMonth, address(m.month))))] : []),
      ];
    }));
  }

  const rows = spending.rows.filter((r) => (r.categoryId ?? NONE) === category);
  if (!rows.length) return view(h('p', { class: 'card empty-card' }, `Nothing in ${title} here.`));
  const sections = byCurrency(rows).flatMap(({ currency, minor }): HTMLElement[] => {
    const own = rows.filter((r) => r.currency === currency);
    const stores = byStore(own);
    const fuel = { gallonsMilli: own.reduce((sum, r) => sum + r.gallonsMilli, 0), fuelMinor: own.reduce((sum, r) => sum + r.fuelMinor, 0) };
    const stations = stores.filter((s) => s.gallonsMilli).sort((a, b) => averagePrice(a)! - averagePrice(b)!);
    const cheapest = stations.length > 1 && stations[0];
    const place = (s: { name: string; storeNumber: string }) => (s.name || 'Unknown merchant') + (s.storeNumber ? ` #${s.storeNumber.replace(/^#/, '')}` : '');
    const parts: (HTMLElement | false)[] = [
      h('p', { class: 'total' }, amountText(minor, currency)),
      category === GAS && fuel.gallonsMilli > 0 && h('dl', { class: 'card facts' },
        h('dt', {}, 'Gallons'), h('dd', {}, milliText(fuel.gallonsMilli)),
        h('dt', {}, 'Average price'), h('dd', {}, `$${milliText(averagePrice(fuel)!)}`),
        ...(cheapest ? [h('dt', {}, 'Cheapest'), h('dd', {}, `${place(cheapest)}, $${milliText(averagePrice(cheapest)!)}`)] : [])),
      heading(category === GAS ? 'Stations' : 'Stores'),
      h('ul', { class: 'card rows' }, ...stores.map((s) => h('li', { class: 'row' },
        h('span', { class: 'row-copy' }, h('span', { class: 'row-title' }, place(s)), s.address && h('span', { class: 'row-meta' }, s.address),
          h('span', { class: 'row-meta' }, plural(s.count, 'receipt') + (s.gallonsMilli ? ` · ${fuelText(s)}` : ''))),
        h('span', { class: `receipt-amount${s.minor < 0 ? ' refund' : ''}` }, amountText(s.minor, currency))))),
    ];
    return parts.filter((node) => node !== false);
  });
  const { from, to } = periodDays(period);
  const search = new URLSearchParams({ category, from, to });
  const receipts = await api.list(search).catch(() => null);
  if (receipts) {
    sections.push(heading('Receipts'), h('ul', { class: 'card rows' }, ...receipts.receipts.map((receipt) => receiptRow(receipt, fullDate))));
    if (receipts.next) sections.push(h('button', { type: 'button', class: 'outline', onclick: () => go(search.toString()) }, `Show all ${receipts.count}`));
  }
  return view(...sections);
}
