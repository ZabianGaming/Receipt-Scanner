/** ISO 4217 code, three uppercase letters. */
export type CurrencyCode = string;

/** An amount in integer minor units (e.g. cents). Never a float. */
export interface Money {
  readonly minor: number;
  readonly currency: CurrencyCode;
}

const CURRENCY_RE = /^[A-Z]{3}$/;

export function money(minor: number, currency: CurrencyCode): Money {
  if (!Number.isSafeInteger(minor)) throw new RangeError(`minor units must be a safe integer, got ${minor}`);
  if (!CURRENCY_RE.test(currency)) throw new RangeError(`invalid currency code: ${currency}`);
  return { minor, currency };
}

const DOT_DECIMAL = /^(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})$/;
const COMMA_DECIMAL = /^(\d+),(\d{2})$/;

/**
 * Applies OCR letter→digit substitutions (O/o→0, S/s→5) inside a token that
 * is otherwise numeric. Requires more real digits than substituted letters,
 * so words such as "SOS" are never read as numbers.
 */
function repairDigits(token: string): string | null {
  const realDigits = (token.match(/\d/g) ?? []).length;
  const letters = (token.match(/[OoSs]/g) ?? []).length;
  if (letters === 0) return token;
  if (realDigits <= letters) return null;
  if (/[^\d.,OoSs]/.test(token)) return null;
  return token.replace(/[Oo]/g, '0').replace(/[Ss]/g, '5');
}

/** Parses a receipt amount such as "$1,234.56", "24.97-" or "(24.97)". Returns null when ambiguous. */
export function parseMoneyToMinor(text: string, currency: CurrencyCode = 'USD'): Money | null {
  let s = text.trim();
  let negative = false;
  if (s.startsWith('(') && s.endsWith(')')) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  if (s.startsWith('-')) {
    negative = true;
    s = s.slice(1).trim();
  }
  if (s.startsWith('$')) s = s.slice(1).trim();
  if (s.startsWith('-')) {
    negative = true;
    s = s.slice(1).trim();
  }
  // OCR often reads "$" as "S": "S 7.52" is $7.52, but "S7.52" could be $7.52 or 57.52.
  if (/^[Ss]\s+\d/.test(s)) s = s.slice(1).trim();
  else if (/^[Ss]\d/.test(s)) return null;
  if (s.endsWith('-')) {
    negative = true;
    s = s.slice(0, -1).trim();
  }
  const repaired = repairDigits(s);
  if (repaired === null) return null;

  let whole: string;
  let frac: string;
  const dot = DOT_DECIMAL.exec(repaired);
  const comma = dot ? null : COMMA_DECIMAL.exec(repaired);
  if (dot) {
    whole = dot[1]!.replace(/,/g, '');
    frac = dot[2]!;
  } else if (comma) {
    whole = comma[1]!;
    frac = comma[2]!;
  } else {
    return null;
  }
  const minor = Number(whole) * 100 + Number(frac);
  if (!Number.isSafeInteger(minor)) return null;
  return money(negative && minor !== 0 ? -minor : minor, currency);
}

export function formatMoney(m: Money, locale = 'en-US'): string {
  const fmt = new Intl.NumberFormat(locale, { style: 'currency', currency: m.currency });
  const digits = fmt.resolvedOptions().maximumFractionDigits ?? 2;
  return fmt.format(m.minor / 10 ** digits);
}
