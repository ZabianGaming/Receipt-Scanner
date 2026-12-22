import { parseIsoPurchaseDate } from '@receipts/domain';

/** Ground truth for one receipt image. */
export interface FixtureLabel {
  file: string;
  merchantKey: string | null;
  /** ISO YYYY-MM-DD purchase date, or null when the receipt has none. */
  date: string | null;
  totalMinor: number | null;
  currency: string;
  tags: string[];
}

function labelError(i: number, why: string): Error {
  return new Error(`invalid label at index ${i}: ${why}`);
}

/** Validates labels.json content. Throws naming the first bad entry. */
export function parseLabels(json: unknown): FixtureLabel[] {
  if (!Array.isArray(json)) throw new Error('labels must be an array');
  return json.map((raw: unknown, i): FixtureLabel => {
    if (typeof raw !== 'object' || raw === null) throw labelError(i, 'not an object');
    const l = raw as Record<string, unknown>;
    if (typeof l.file !== 'string' || l.file === '') throw labelError(i, 'file must be a non-empty string');
    if (l.merchantKey !== null && typeof l.merchantKey !== 'string') throw labelError(i, 'merchantKey must be string or null');
    if (l.date !== null && (typeof l.date !== 'string' || !parseIsoPurchaseDate(l.date))) {
      throw labelError(i, 'date must be YYYY-MM-DD or null');
    }
    if (l.totalMinor !== null && !Number.isSafeInteger(l.totalMinor)) throw labelError(i, 'totalMinor must be an integer or null');
    if (typeof l.currency !== 'string' || !/^[A-Z]{3}$/.test(l.currency)) throw labelError(i, 'currency must be an ISO code');
    const tags = l.tags ?? [];
    if (!Array.isArray(tags) || !tags.every((t) => typeof t === 'string')) throw labelError(i, 'tags must be strings');
    return {
      file: l.file,
      merchantKey: l.merchantKey as string | null,
      date: l.date as string | null,
      totalMinor: l.totalMinor as number | null,
      currency: l.currency,
      tags: tags as string[],
    };
  });
}
