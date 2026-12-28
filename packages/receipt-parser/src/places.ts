import { findAddress } from './address.ts';
import { hasMoneyToken, type ReceiptLine } from './lines.ts';

const PHONE = /(?<![\d-])(?:\+?1[-. ]?)?\(?([2-9]\d{2})\)?[-. ]{0,2}([2-9]\d{2})[-. ](\d{4})(?![\d-])/g;
/** Shared by every location, and sometimes by unrelated stores with the same card processor. */
const TOLL_FREE = /^8(?:00|33|44|55|66|77|88)/;
const NOT_THE_STORE = /\b(?:MEMBER|CUSTOMER|CUST|GUEST|LOYALTY|REWARDS?|DELIVER|SHIP|BILL)\b/;
const TOP_LINES = 14;

/**
 * What identifies the location a receipt is from: its phone number ("tel:") and its street
 * address ("at:"). Only the part above the first amount is used, because the owner's own number
 * may be printed further down.
 */
export function placeKeys(lines: ReceiptLine[]): string[] {
  const firstAmount = lines.findIndex((line) => hasMoneyToken(line.normalized));
  const top = lines.slice(0, Math.min(firstAmount < 0 ? lines.length : firstAmount, TOP_LINES)).filter((line) => !NOT_THE_STORE.test(line.normalized));
  const keys = top.flatMap((line) => [...line.normalized.matchAll(PHONE)].map((m) => m.slice(1).join(''))).filter((digits) => !TOLL_FREE.test(digits)).map((digits) => `tel:${digits}`);
  const address = findAddress(top);
  if (address?.street) {
    const street = address.street.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
    // A street name alone exists in many towns.
    if (address.zip) keys.push(`at:${street.split(' ').slice(0, 2).join(' ')} ${address.zip}`);
    else if (street.split(' ').length > 3) keys.push(`at:${street}`);
  }
  return [...new Set(keys)];
}
