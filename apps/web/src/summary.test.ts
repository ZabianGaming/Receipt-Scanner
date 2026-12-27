import type { SpendingRow } from '@receipts/api/types';
import { describe, expect, test } from 'vitest';
import { currentMonth, isPeriod, periodDays, periodOf, stepPeriod } from './period.ts';
import { averagePrice, byCurrency, byStore } from './summary.ts';

describe('periods', () => {
  test('cover whole months and years', () => {
    expect(periodDays('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(periodDays('2026-12')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(periodDays('2026')).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    for (const period of ['2028-02', '2026-01', '2026-12', '2026']) {
      const { from, to } = periodDays(period);
      expect(periodOf(from, to)).toBe(period);
    }
    expect(periodOf('2026-12-01', '2026-12-30')).toBeNull();
    expect(periodOf('2026-12-01', null)).toBeNull();
  });

  test('step across years', () => {
    expect(['2026-12', '2026-01', '2026'].map((p) => [stepPeriod(p, -1), stepPeriod(p, 1)])).toEqual([['2026-11', '2027-01'], ['2025-12', '2026-02'], ['2025', '2027']]);
    expect(currentMonth(new Date(2026, 0, 31))).toBe('2026-01');
    expect(['2026', '2026-12', '2026-13', '26', null].map(isPeriod)).toEqual([true, true, false, false, false]);
  });
});

const row = (change: Partial<SpendingRow>): SpendingRow => ({
  month: '2026-12', categoryId: 'gas', currency: 'USD', merchantId: 'raceway', merchant: 'RaceWay', storeNumber: '0947', address: '', count: 1, minor: 1000, gallonsMilli: 0, fuelMinor: 0, ...change,
});

test('spending adds up by category and month, and never across currencies', () => {
  const rows = [row({}), row({ month: '2026-11', categoryId: 'food', minor: 5000, count: 2 }), row({ minor: -200 }), row({ currency: 'CAD', minor: 700 })];
  expect(byCurrency(rows)).toEqual([
    {
      currency: 'USD', minor: 5800,
      categories: [{ id: 'food', count: 2, minor: 5000 }, { id: 'gas', count: 2, minor: 800 }],
      months: [{ month: '2026-11', minor: 5000 }, { month: '2026-12', minor: 800 }],
    },
    { currency: 'CAD', minor: 700, categories: [{ id: 'gas', count: 1, minor: 700 }], months: [{ month: '2026-12', minor: 700 }] },
  ]);
});

test('each location is listed once, with its average fuel price', () => {
  const fuel = { minor: 3902, gallonsMilli: 14459, fuelMinor: 3902 };
  const stores = byStore([row({ ...fuel, address: '1 A St' }), row({ ...fuel, month: '2026-11' }), row({ storeNumber: '1210', minor: 500 }), row({ storeNumber: '', address: '2 B St' }), row({ storeNumber: '', address: '3 C St' })]);
  expect(stores.map((s) => [s.storeNumber, s.address, s.count, s.minor])).toEqual([['0947', '1 A St', 2, 7804], ['', '2 B St', 1, 1000], ['', '3 C St', 1, 1000], ['1210', '', 1, 500]]);
  expect(averagePrice(stores[0]!)).toBe(2699);
  expect(averagePrice(stores[1]!)).toBeNull();
});
