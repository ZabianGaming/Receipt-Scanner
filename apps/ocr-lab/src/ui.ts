import { formatMoney } from '@receipts/domain';
import type { AccuracyReport, FixtureLabel } from '@receipts/ocr-eval';
import { readability, type ArchiveSummary, type LabRunRecord, type ResolutionSummary } from './report.ts';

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

const kb = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`);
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
const px = (v: number | null | undefined) => (typeof v === 'number' ? `${Math.round(v)} px` : 'unknown');

/** Character width as captured and in the archive copy, with a readability band. */
function charSizeNote(r: LabRunRecord): HTMLElement | null {
  if (!r.charPx) return null;
  const band = readability(r.charPx.capture);
  const archive = r.archive ? `, copy ${px(r.archive.charPx)}` : '';
  return el(
    'div',
    { class: `small ${band === 'too small' ? 'bad' : 'muted'}` },
    `Characters ${px(r.charPx.capture)}${archive} (${band})`,
  );
}

function archiveCell(r: LabRunRecord, archiveUrl: string | undefined): HTMLElement {
  const a = r.archive;
  if (!a) return el('td', { class: 'muted small' }, '—');
  if (a.error) return el('td', { class: 'small bad' }, `Error in ${a.error.stage}`);
  const same = a.merchantKey === r.merchantKey && a.date === r.date && a.totalMinor === r.totalMinor;
  return el(
    'td',
    { class: 'small', 'data-testid': 'archive-cell' },
    `${kb(a.bytes)} of ${kb(r.bytes)}`,
    el('div', { class: same ? 'ok' : 'bad' }, same ? 'Same fields' : 'Fields differ'),
    el('div', { class: 'muted' }, `${a.width}×${a.height}${a.cropped ? ', cropped' : ''}${a.capped ? ', scaled to fit' : ''}`),
    archiveUrl ? el('a', { href: archiveUrl, target: '_blank', rel: 'noopener' }, 'View copy') : null,
  );
}

export function resultRow(
  r: LabRunRecord,
  label: FixtureLabel | undefined,
  archiveUrl?: string,
): HTMLTableRowElement & { detailRow: HTMLTableRowElement } {
  const currency = r.recognition?.parse.total.value?.currency ?? label?.currency ?? 'USD';
  const check = (a: unknown, b: unknown) => (label ? a === b : null);
  const row = el(
    'tr',
    { 'data-testid': 'result-row', ...(r.error ? { 'data-error-stage': r.error.stage } : {}) },
    el('td', {}, r.file, el('div', { class: 'muted small' }, r.variant), charSizeNote(r)),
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
    archiveCell(r, archiveUrl),
  );
  const details = el(
    'details',
    {},
    el('summary', {}, r.error ? `Error in ${r.error.stage}: ${r.error.message}` : 'Raw OCR text'),
    el('pre', {}, r.ocrText || '(none)'),
    r.recognition?.parse.warnings.length ? el('p', { class: 'muted small' }, `Parser warnings: ${r.recognition.parse.warnings.join('; ')}`) : null,
    r.archive
      ? el(
          'details',
          {},
          el('summary', {}, r.archive.error ? `Archive copy error: ${r.archive.error.message}` : 'Archive copy OCR text'),
          el('pre', {}, r.archive.ocrText || '(none)'),
        )
      : null,
  );
  const detailRow = el('tr', { class: 'detail' }, el('td', { colspan: '8' }, details));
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

/** One line comparing the archive copies with the originals. */
export function archiveSummaryLine(s: ArchiveSummary): HTMLElement | null {
  if (s.n === 0) return null;
  const agreement = s.medianTextAgreement === null ? '' : `; median OCR text agreement ${Math.round(s.medianTextAgreement * 100)}%`;
  return el(
    'p',
    { class: 'small' },
    `Archive copy: ${s.n} receipts, ${kb(s.originalBytes)} → ${kb(s.archiveBytes)} (${Math.round(s.ratio * 100)}% of original size); ` +
      `${s.cropped} cropped, ${s.capped} scaled to fit; same merchant, date and total as the original: ${s.sameFields}/${s.n}` +
      `${s.errors ? `; ${s.errors} errors` : ''}${agreement}.`,
  );
}

/** One line on character size: how many receipts were captured with enough detail. */
export function resolutionSummaryLine(s: ResolutionSummary): HTMLElement | null {
  if (s.n === 0) return null;
  const part = (label: string, b: ResolutionSummary['capture']) =>
    `${label} median ${px(b.median)}: ${b.ok} ok, ${b.marginal} marginal, ${b['too small']} too small`;
  const archive = s.archive.median === null ? '' : `; ${part('archive copy', s.archive)}`;
  return el('p', { class: 'small' }, `Character size (${s.n} receipts): ${part('as captured', s.capture)}${archive}.`);
}
