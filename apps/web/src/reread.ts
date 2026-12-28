import type { OcrLine, OcrPage } from '@receipts/domain';

/** Reads the part of the page between two heights, from 0 to 1, on its own. Each attempt looks at it in another size. */
export type ReadPart = (top: number, bottom: number, attempt: number) => Promise<OcrLine[]>;

export type Placed = OcrLine & { bbox: NonNullable<OcrLine['bbox']> };
export const isPlaced = (line: OcrLine): line is Placed => Boolean(line.bbox);
export const sure = (line: OcrLine): number => line.confidence ?? 0;

/** Extra room above and below a line, as part of its height. */
const ROOM = 0.4;

/** Reads one line again without the rest of the page. The lines above and below may be in the picture too, but are left out. */
export async function readAgain({ bbox: { y0, y1 } }: Placed, read: ReadPart, attempt: number): Promise<OcrLine[]> {
  const room = ROOM * (y1 - y0);
  return (await read(Math.max(0, y0 - room), Math.min(1, y1 + room), attempt))
    .filter(({ bbox }) => bbox && Math.min(bbox.y1, y1) - Math.max(bbox.y0, y0) > 0.5 * Math.min(bbox.y1 - bbox.y0, y1 - y0));
}

export const withLines = (page: OcrPage, lines: OcrLine[]): OcrPage => ({ ...page, lines });
