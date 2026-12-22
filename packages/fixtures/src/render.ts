import type { ReceiptSpec } from './spec.ts';

const WIDTH = 32;

function itemLine(name: string, amount: string): string {
  const gap = Math.max(1, WIDTH - name.length - amount.length);
  return `${name}${' '.repeat(gap)}${amount}`;
}

function sections(spec: ReceiptSpec): string[][] {
  return [
    spec.headerLines,
    spec.items.map((i) => itemLine(i.name, i.amount)),
    spec.summaryLines,
    spec.footerLines,
  ].filter((s) => s.length > 0);
}

/** Plain-text receipt as an ideal OCR engine would read it. */
export function renderReceiptText(spec: ReceiptSpec): string {
  return sections(spec)
    .map((s) => s.join('\n'))
    .join('\n\n');
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Self-contained thermal-receipt-style HTML for screenshotting into a PNG fixture. */
export function renderReceiptHtml(spec: ReceiptSpec): string {
  const style = spec.style ?? { width: 'wide' };
  const widthPx = style.width === 'narrow' ? 300 : 380;
  const ink = style.faded ? '#8a8578' : '#1a1a1a';
  const paper = style.faded ? '#efeadf' : '#fdfdfb';
  const rotate = style.rotateDeg ?? 0;
  const body = sections(spec)
    .map((s) => `<pre>${s.map(escapeHtml).join('\n')}</pre>`)
    .join('\n<hr>\n');
  return `<!doctype html>
<html><head><meta charset="utf-8"><style>
  html, body { margin: 0; background: #d8d8d8; }
  .stage { padding: ${rotate ? 40 : 16}px; display: inline-block; }
  .receipt { width: ${widthPx}px; padding: 16px 18px; background: ${paper}; color: ${ink};
    transform: rotate(${rotate}deg); ${style.faded ? 'filter: blur(0.4px);' : ''} }
  pre { font: 14px/1.35 "Courier New", Courier, monospace; margin: 0; white-space: pre; }
  hr { border: 0; border-top: 1px dashed ${ink}; margin: 10px 0; }
</style></head><body><div class="stage"><div class="receipt">
${body}
</div></div></body></html>`;
}
