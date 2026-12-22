import { textToOcrDocument } from '@receipts/ocr-core';
import { describe, expect, test } from 'vitest';
import example from '../examples/home-depot-default.json' with { type: 'json' };
import { recognizeReceipt } from './recognize.ts';
import { profileToFieldRules, validateProfile } from './schema.ts';
import { TEST_MERCHANTS } from './test-catalog.ts';

const profile = (() => {
  const r = validateProfile({
    ...example,
    fields: { ...example.fields, total: { ...example.fields.total, positiveLabels: ['SALE TOTAL'] } },
  });
  if (!r.ok) throw new Error(r.errors.join(', '));
  return r.profile;
})();

const catalog = { merchants: TEST_MERCHANTS, profiles: [profile] };

describe('recognizeReceipt', () => {
  test('applies the matched merchant profile', () => {
    const r = recognizeReceipt(textToOcrDocument('THE HOME DEPOT\nHAMMER 42.10\nSALE TOTAL 42.10'), catalog);
    expect(r.merchant.merchantKey).toBe('home-depot');
    expect(r.profileId).toBe('home-depot-default');
    expect(r.profileVersion).toBe(1);
    expect(r.parse.total.value?.minor).toBe(4210);
  });
  test('falls back to generic rules for unknown merchants', () => {
    const r = recognizeReceipt(textToOcrDocument('CORNER SHOP\nITEM 42.10\nSALE TOTAL 42.10'), catalog);
    expect(r.merchant.status).toBe('unknown');
    expect(r.profileId).toBeNull();
    expect(r.profileVersion).toBeNull();
    expect(r.parse.total.value?.minor).toBe(4210);
  });
  test('maps profile date formats to a date order', () => {
    expect(profileToFieldRules(profile).date.order).toBe('MDY');
  });
});
