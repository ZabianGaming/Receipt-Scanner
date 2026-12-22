import { formatMoney } from '@receipts/domain';
import type { AccuracyReport, FixtureLabel } from '@receipts/ocr-eval';
import type { LabRunRecord } from './report.ts';

type Attrs = Record<string, string>;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: (Node | string | null)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of children) if (c !== null) node.append(c);
  return node;
}

const ms = (v: number | undefined) => (v === undefined ? '' : `${Math.round(v)}`);
const pct = (r: { rate: number; correct: number; total: number }) =>
  `${Math.round(r.rate * 100)}% (${r.correct}/${r.total})`;

function money(minor: number | null, currency = 'USD'): string {
  return minor === null ? 'unknown' : formatMoney({ minor, currency });
}

function mark(ok: boolean | null): HTMLElement {
  if (ok === null) return el('span', { class: 'muted' }, '');
  return el('span', { class: ok ? 'ok' : 'bad', 'aria-label': ok ? 'correct' : 'wrong' }, ok ? '✓' : '✗');
}

/** A result row plus its expandable detail row (append both). */
export function resultRow(
  r: LabRunRecord,
  label: FixtureLabel | undefined,
): HTMLTableRowElement & { detailRow: HTMLTableRowElement } {
  const currency = r.recognition?.parse.total.value?.currency ?? label?.currency ?? 'USD';
  const check = (a: unknown, b: unknown) => (label ? a === b : null);
  const row = el(
    'tr',
    { 'data-testid': 'result-row', ...(r.error ? { 'data-error-stage': r.error.stage } : {}) },
    el('td', {}, r.file, el('div', { class: 'muted small' }, r.variant)),
    el('td', {}, r.merchantKey ?? r.recognition?.merchant.status ?? '—', ' ', mark(check(r.merchantKey, label?.merchantKey))),
    el('td', {}, r.date ?? 'unknown', ' ', mark(check(r.date, label?.date))),
    el('td', { class: 'num' }, money(r.totalMinor, currency), ' ', mark(check(r.totalMinor, label?.totalMinor))),
    el(
      'td',
      { class: 'muted small' },
      label ? `${label.merchantKey ?? 'unknown'} · ${label.date ?? 'unknown'} · ${money(label.totalMinor, label.currency)}` : '',
    ),
    el('td', { class: 'num' }, ms(r.timings.ocrMs)),
    el('td', { class: 'num' }, ms(r.timings.totalMs)),
  );
  const details = el(
    'details',
    {},
    el('summary', {}, r.error ? `Error in ${r.error.stage}: ${r.error.message}` : 'Raw OCR text'),
    el('pre', {}, r.ocrText || '(none)'),
    r.recognition?.parse.warnings.length ? el('p', { class: 'muted small' }, `Parser warnings: ${r.recognition.parse.warnings.join('; ')}`) : null,
  );
  const detailRow = el('tr', { class: 'detail' }, el('td', { colspan: '7' }, details));
  return Object.assign(row, { detailRow });
}

export function summaryTable(reports: Partial<Record<string, AccuracyReport>>): HTMLElement {
  const entries = Object.entries(reports).filter((e): e is [string, AccuracyReport] => !!e[1]);
  if (entries.length === 0) return el('p', { class: 'muted' }, 'No results yet.');
  const head = el(
    'tr',
    {},
    ...['Variant', 'n', 'Merchant', 'Date', 'Total', 'All three', 'OCR p50 / p90 ms', 'Failures by stage'].map((h) => el('th', {}, h)),
  );
  const rows = entries.map(([variant, r]) =>
    el(
      'tr',
      {},
      el('td', {}, variant),
      el('td', {}, `n = ${r.n}`),
      el('td', {}, pct(r.merchant)),
      el('td', {}, pct(r.date)),
      el('td', {}, pct(r.total)),
      el('td', {}, pct(r.allThree)),
      el('td', {}, r.timings.ocrMs ? `${ms(r.timings.ocrMs.p50)} / ${ms(r.timings.ocrMs.p90)}` : '—'),
      el(
        'td',
        { class: 'small' },
        Object.entries(r.failuresByStage)
          .filter(([, n]) => n > 0)
          .map(([s, n]) => `${s}: ${n}`)
          .join(', ') || 'none',
      ),
    ),
  );
  return el('table', {}, el('thead', {}, head), el('tbody', {}, ...rows));
}
