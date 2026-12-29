import { describe, expect, test } from 'vitest';
import { hasTwin, problemsOf } from './checks.ts';
import { EMPTY_FIELDS, type Draft, type DraftPage } from './store.ts';

const page = (sha256: string, source = 'source-' + sha256): DraftPage => ({
  id: 'page', imageId: 'image', source: { id: source, sha256, name: '', mime: 'image/jpeg', bytes: 1 }, sourcePage: 0, rotation: 0, crop: null, receipts: [], text: null, embedded: null,
});
const draft = (id: string, fields: Partial<Draft['fields']> = {}, rest: Partial<Draft> = {}): Draft => ({
  id, createdAt: id, state: 'review', version: 0, pages: [page(id)],
  fields: { ...EMPTY_FIELDS, merchant: 'Corner Deli', purchaseDate: '2026-12-01', totalMinor: 1234, ...fields },
  typed: [], items: [], doubts: {}, merchantText: '', recognition: {}, files: null, ...rest,
});
const item = (minor: number | null) => ({ text: 'BREAD', code: '', name: '', suggested: false, quantityMilli: 1000, unit: '', minor });

describe('problemsOf', () => {
  test('finds nothing in a clear receipt', () => {
    expect(problemsOf(draft('1'))).toEqual([]);
    expect(problemsOf(draft('1', {}, { items: [item(1234)] }))).toEqual([]);
    expect(problemsOf(draft('1', { kind: 'return', totalMinor: -1234 }))).toEqual([]);
  });

  test('names doubtful and missing details once', () => {
    expect(problemsOf(draft('1', { totalMinor: null }, { doubts: { totalMinor: 'No total was found.', merchant: 'New merchant.' } }))).toEqual(['Merchant', 'Total']);
    // Reading was stopped, so there are no doubts.
    expect(problemsOf(draft('1', EMPTY_FIELDS))).toEqual(['Merchant', 'Date', 'Total']);
  });

  test('includes items that do not add up, and a total that contradicts its tag', () => {
    expect(problemsOf(draft('1', {}, { items: [item(1000)] }))).toEqual(['Items']);
    expect(problemsOf(draft('1', {}, { items: [item(null)] }))).toEqual(['Items']);
    expect(problemsOf(draft('1', { kind: 'return' }))).toEqual(['Total']);
  });

  test('points out a picture of several receipts', () => {
    const box = { x: 0, y: 0, width: 1, height: 1 };
    expect(problemsOf(draft('1', {}, { pages: [{ ...page('a'), receipts: [box, box] }] }))).toEqual(['Several receipts']);
  });
});

describe('hasTwin', () => {
  const first = draft('1', {}, { pages: [page('a')] });
  test('marks only the later of two that look the same', () => {
    const second = draft('2');
    expect([first, second].map((d) => hasTwin(d, [first, second]))).toEqual([false, true]);
  });
  test('knows the same photo by its contents, but not two receipts split from it', () => {
    const other = { totalMinor: 999 };
    expect(hasTwin(draft('2', other, { pages: [page('a', 'again')] }), [first])).toBe(true);
    expect(hasTwin(draft('2', other, { pages: [page('a')] }), [first])).toBe(false);
  });
});
