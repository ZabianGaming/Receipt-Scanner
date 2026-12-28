import type { OcrLine, OcrPage } from '@receipts/domain';
import { textToOcrDocument } from '@receipts/ocr-core';
import { assembleLines, expectedSum, findItems, normalizeLineText, parseReceipt, sumItems } from '@receipts/receipt-parser';
import { isPlaced, readAgain, withLines, type Placed, type ReadPart } from './reread.ts';

const MOST = 30;

const itemOn = (text: string) => findItems(assembleLines(textToOcrDocument(text)))[0];

interface Doubtful {
  line: Placed;
  minor: number | null;
  /** The same line as read on its own. */
  again: OcrLine;
  againMinor: number;
  /** It wasn't an item before. */
  isNew: boolean;
}

/**
 * Reads the lines with items again, each on its own, when a price is missing or the prices don't add up.
 * A price that was already readable is only replaced when that makes the sum right.
 */
export async function checkItems(page: OcrPage, read: ReadPart): Promise<OcrPage> {
  const parsed = parseReceipt({ ...textToOcrDocument(''), pages: [page] });
  const { items } = parsed;
  const expected = expectedSum({ subtotal: parsed.subtotal.value?.minor ?? null, total: parsed.total.value?.minor ?? null, tax: parsed.tax.value?.minor ?? null });
  const sum = sumItems(items);
  if (!items.length || sum === expected || (sum !== null && expected === null)) return page;

  // The parser leaves out empty lines when it numbers them.
  const numbered = page.lines.filter((line) => normalizeLineText(line.text));
  const doubtful: Doubtful[] = [];
  const priced = items.filter((item) => expected !== null || item.minor === null)
    // An item over several lines gets its price from more than one of them.
    .flatMap(({ minor, lineIndexes }) => (lineIndexes.length === 1 ? [{ index: lineIndexes[0]!, minor, isNew: false }] : []));
  // A line among them may be an item whose price wasn't recognized at all.
  const taken = new Set(items.flatMap((item) => item.lineIndexes));
  const end = parsed.subtotal.candidates[0]?.lineIndex ?? parsed.total.candidates[0]?.lineIndex ?? 0;
  const between = expected === null ? [] : numbered.flatMap((_, index) => (index >= Math.min(...taken) - 2 && index < end && !taken.has(index) ? [{ index, minor: 0, isNew: true }] : []));
  for (const { index, minor, isNew } of [...priced, ...between].slice(0, MOST)) {
    const line = numbered[index];
    if (!line || !isPlaced(line)) continue;
    for (const again of await readAgain(line, read, 0)) {
      const againMinor = itemOn(again.text)?.minor ?? null;
      if (againMinor !== null && againMinor !== minor) doubtful.push({ line, minor, again, againMinor, isNew });
    }
  }
  const missing = doubtful.filter((d) => d.minor === null);
  const others = doubtful.filter((d) => d.minor !== null);
  const isRight = (used: Doubtful[]) => {
    if (expected === null || items.filter((item) => item.minor === null).length > missing.length) return false;
    return items.reduce((total, item) => total + (item.minor ?? 0), 0) + used.reduce((total, d) => total + d.againMinor - (d.minor ?? 0), 0) === expected;
  };
  const added = others.filter((d) => d.isNew);
  const choices = [missing, [...missing, ...added], [...missing, ...others], ...others.map((d) => [...missing, d])];
  const used = choices.find(isRight) ?? missing;
  return used.length ? withLines(page, page.lines.map((line) => used.find((d) => d.line === line)?.again ?? line)) : page;
}
