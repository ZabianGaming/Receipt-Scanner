type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function checkBox(v: unknown, path: string, errors: string[]): void {
  if (v === undefined) return;
  if (!isObj(v) || ![v.x0, v.y0, v.x1, v.y1].every(isNum)) {
    errors.push(`${path}.bbox must have numeric x0,y0,x1,y1`);
    return;
  }
  const { x0, y0, x1, y1 } = v as { x0: number; y0: number; x1: number; y1: number };
  if (!(0 <= x0 && x0 <= x1 && x1 <= 1 && 0 <= y0 && y0 <= y1 && y1 <= 1)) {
    errors.push(`${path}.bbox must satisfy 0 <= x0 <= x1 <= 1 and 0 <= y0 <= y1 <= 1`);
  }
}

function checkConfidence(v: unknown, path: string, errors: string[]): void {
  if (v === undefined) return;
  if (!isNum(v) || v < 0 || v > 1) errors.push(`${path}.confidence must be within 0..1`);
}

/** Structural validation of a NormalizedOcrDocument. Returns [] when valid. */
export function validateOcrDocument(doc: unknown): string[] {
  const errors: string[] = [];
  if (!isObj(doc)) return ['document must be an object'];
  if (doc.schemaVersion !== 1) errors.push('schemaVersion must be 1');
  if (!isObj(doc.engine) || typeof doc.engine.id !== 'string' || typeof doc.engine.version !== 'string') {
    errors.push('engine must have string id and version');
  }
  if (typeof doc.language !== 'string') errors.push('language must be a string');
  if (typeof doc.text !== 'string') errors.push('text must be a string');
  if (!isNum(doc.durationMs) || doc.durationMs < 0) errors.push('durationMs must be a non-negative number');
  if (!Array.isArray(doc.warnings) || !doc.warnings.every((w) => typeof w === 'string')) {
    errors.push('warnings must be an array of strings');
  }
  if (!Array.isArray(doc.pages)) {
    errors.push('pages must be an array');
    return errors;
  }
  doc.pages.forEach((page: unknown, pi) => {
    const pp = `pages[${pi}]`;
    if (!isObj(page)) return void errors.push(`${pp} must be an object`);
    if (!isNum(page.width) || !isNum(page.height) || page.width <= 0 || page.height <= 0) {
      errors.push(`${pp} must have positive width and height`);
    }
    if (!Array.isArray(page.lines)) return void errors.push(`${pp}.lines must be an array`);
    page.lines.forEach((line: unknown, li) => {
      const lp = `${pp}.lines[${li}]`;
      if (!isObj(line) || typeof line.text !== 'string') return void errors.push(`${lp}.text must be a string`);
      checkBox(line.bbox, lp, errors);
      checkConfidence(line.confidence, lp, errors);
      if (!Array.isArray(line.words)) return void errors.push(`${lp}.words must be an array`);
      line.words.forEach((word: unknown, wi) => {
        const wp = `${lp}.words[${wi}]`;
        if (!isObj(word) || typeof word.text !== 'string') return void errors.push(`${wp}.text must be a string`);
        checkBox(word.bbox, wp, errors);
        checkConfidence(word.confidence, wp, errors);
      });
    });
  });
  return errors;
}
