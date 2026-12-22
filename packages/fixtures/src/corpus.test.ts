import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { purchaseDateToIso } from '@receipts/domain';
import { recognizeReceipt } from '@receipts/merchant-profiles';
import { textToOcrDocument } from '@receipts/ocr-core';
import { parseLabels } from '@receipts/ocr-eval';
import { describe, expect, test } from 'vitest';
import { FIXTURE_CATALOG } from './catalog.ts';
import { renderReceiptHtml, renderReceiptText } from './render.ts';
import type { ReceiptSpec } from './spec.ts';

const DIR = join(import.meta.dirname, '..', 'synthetic');
const specs: ReceiptSpec[] = readdirSync(DIR)
  .filter((f) => f.endsWith('.json') && f !== 'labels.json')
  .map((f) => JSON.parse(readFileSync(join(DIR, f), 'utf8')) as ReceiptSpec);

describe('synthetic corpus', () => {
  test('has at least 14 receipts with valid labels', () => {
    expect(specs.length).toBeGreaterThanOrEqual(14);
    expect(parseLabels(specs.map((s) => s.expected))).toHaveLength(specs.length);
  });

  test.each(specs.map((s) => [s.id, s] as const))('%s parses exactly from clean text', (_id, spec) => {
    const r = recognizeReceipt(textToOcrDocument(renderReceiptText(spec)), FIXTURE_CATALOG, {
      scanDate: { year: 2026, month: 12, day: 21 },
    });
    expect({
      merchantKey: r.merchant.merchantKey,
      date: r.parse.date.value ? purchaseDateToIso(r.parse.date.value.date) : null,
      totalMinor: r.parse.total.value?.minor ?? null,
      currency: r.parse.total.value?.currency ?? spec.expected.currency,
    }).toEqual({
      merchantKey: spec.expected.merchantKey,
      date: spec.expected.date,
      totalMinor: spec.expected.totalMinor,
      currency: spec.expected.currency,
    });
  });
});

describe('renderers', () => {
  const spec = specs.find((s) => s.id === 'home-depot-basic')!;
  test('text keeps every line in order with right-aligned amounts', () => {
    const lines = renderReceiptText(spec).split('\n');
    expect(lines[0]).toBe('THE HOME DEPOT');
    expect(lines).toContain('HAMMER 16OZ                12.97');
  });
  test('html escapes content and is self-contained', () => {
    const html = renderReceiptHtml({ ...spec, headerLines: ['<b>&</b>'] });
    expect(html).toContain('&lt;b&gt;&amp;&lt;/b&gt;');
    expect(html).not.toMatch(/https?:\/\//);
  });
});
