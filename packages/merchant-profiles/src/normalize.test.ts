import { describe, expect, test } from 'vitest';
import { compactMerchantText, normalizeMerchantText } from './normalize.ts';

describe('merchant normalization', () => {
  test.each(['THE HOME DEPOT', 'HOME DEPOT #0117', 'HOMEDEPOT.COM', 'Home Depot Store 117', 'home-depot'])(
    '%s compacts to the same key as "Home Depot"',
    (raw) => {
      expect(compactMerchantText(raw)).toBe(compactMerchantText('Home Depot'));
    },
  );
  test('keeps ampersands and drops apostrophes', () => {
    expect(normalizeMerchantText("Lowe's")).toBe('LOWES');
    expect(normalizeMerchantText('A & P')).toBe('A & P');
  });
  test('does not merge different merchants', () => {
    expect(compactMerchantText('HOME GOODS')).not.toBe(compactMerchantText('HOME DEPOT'));
  });
});
