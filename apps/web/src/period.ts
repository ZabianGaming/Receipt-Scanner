import { h, icon, iconButton, openSheet } from './dom.ts';
import { monthName, today } from './format.ts';

/** A month such as "2026-12", or a year such as "2026". */
export type Period = string;

const pad = (n: number) => String(n).padStart(2, '0');

export const isPeriod = (text: string | null): text is Period => text !== null && /^[12]\d{3}(?:-(?:0[1-9]|1[0-2]))?$/.test(text);
export const currentMonth = (now = new Date()): Period => today(now).slice(0, 7);

export function periodDays(period: Period): { from: string; to: string } {
  const [year, month] = period.split('-').map(Number) as [number, number?];
  if (!month) return { from: `${period}-01-01`, to: `${period}-12-31` };
  return { from: `${period}-01`, to: `${period}-${pad(new Date(year, month, 0).getDate())}` };
}

/** The month or year that these days cover exactly, if there is one. */
export function periodOf(from: string | null, to: string | null): Period | null {
  if (!from || !to) return null;
  return [from.slice(0, 7), from.slice(0, 4)].find((period) => {
    const days = isPeriod(period) && periodDays(period);
    return days && days.from === from && days.to === to;
  }) ?? null;
}

export function stepPeriod(period: Period, by: number): Period {
  const [year, month] = period.split('-').map(Number) as [number, number?];
  if (!month) return String(year + by);
  const months = year * 12 + month - 1 + by;
  return `${Math.floor(months / 12)}-${pad((months % 12) + 1)}`;
}

export const periodName = (period: Period): string => (period.length === 4 ? period : monthName(`${period}-01`));

const isFuture = (period: Period) => period > currentMonth().slice(0, period.length);

function choosePeriod(period: Period | null, all: boolean, pick: (period: Period | null) => void): void {
  let year = (period ?? currentMonth()).slice(0, 4);
  openSheet('Choose a month', (close) => {
    const body = h('div', { class: 'period-sheet' });
    const choose = (chosen: Period | null) => { close(); pick(chosen); };
    const button = (label: string, value: Period | null) =>
      h('button', { type: 'button', class: 'outline', 'aria-pressed': String(value === period), disabled: value !== null && isFuture(value), onclick: () => choose(value) }, label);
    const show = () => {
      const step = (by: number) => () => { year = stepPeriod(year, by); show(); };
      const next = iconButton('chevron-right', 'Next year', step(1), { disabled: isFuture(stepPeriod(year, 1)) });
      body.replaceChildren(
        h('div', { class: 'period-year' }, iconButton('chevron-left', 'Previous year', step(-1)), h('strong', { role: 'status' }, year), next),
        h('div', { class: 'months' }, ...Array.from({ length: 12 }, (_, i) => {
          const month = `${year}-${pad(i + 1)}`;
          return button(new Date(2000, i, 1).toLocaleDateString('en-US', { month: 'short' }), month);
        })),
        h('div', { class: all ? 'pair' : '' }, button(`All of ${year}`, year), all && button('All dates', null)),
      );
      for (const wide of body.querySelectorAll('.period-sheet > :last-child > button')) wide.classList.add('wide');
    };
    show();
    return [body];
  });
}

/** Buttons for the previous and next period around one that opens the choice of months and years. */
export function periodPicker(period: Period | null, pick: (period: Period | null) => void, { all = false, label = 'All dates' } = {}): HTMLElement {
  const step = (by: number, name: string, symbol: string) => {
    const target = period && stepPeriod(period, by);
    return target && iconButton(symbol, name, () => pick(target), { disabled: isFuture(target) });
  };
  const unit = period?.length === 4 ? 'year' : 'month';
  return h('div', { class: 'period' },
    step(-1, `Previous ${unit}`, 'chevron-left'),
    h('button', { type: 'button', class: 'chip', 'aria-haspopup': 'dialog', 'aria-pressed': String(Boolean(period)), onclick: () => choosePeriod(period, all, pick) },
      icon('calendar-days'), period ? periodName(period) : label),
    step(1, `Next ${unit}`, 'chevron-right'));
}
