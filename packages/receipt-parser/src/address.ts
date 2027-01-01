import type { ReceiptLine } from './lines.ts';

/** A store's address as printed. */
export interface Address {
  street: string;
  city: string;
  /** Empty when only the street was printed, like `city` and `zip`. */
  state: string;
  zip: string;
}

const STATES = 'AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|PR';
const STATE_NAMES: Record<string, string> = {
  ALABAMA: 'AL', ALASKA: 'AK', ARIZONA: 'AZ', ARKANSAS: 'AR', CALIFORNIA: 'CA', COLORADO: 'CO', CONNECTICUT: 'CT', DELAWARE: 'DE', FLORIDA: 'FL', GEORGIA: 'GA', HAWAII: 'HI', IDAHO: 'ID',
  ILLINOIS: 'IL', INDIANA: 'IN', IOWA: 'IA', KANSAS: 'KS', KENTUCKY: 'KY', LOUISIANA: 'LA', MAINE: 'ME', MARYLAND: 'MD', MASSACHUSETTS: 'MA', MICHIGAN: 'MI', MINNESOTA: 'MN', MISSISSIPPI: 'MS',
  MISSOURI: 'MO', MONTANA: 'MT', NEBRASKA: 'NE', NEVADA: 'NV', 'NEW HAMPSHIRE': 'NH', 'NEW JERSEY': 'NJ', 'NEW MEXICO': 'NM', 'NEW YORK': 'NY', 'NORTH CAROLINA': 'NC', 'NORTH DAKOTA': 'ND',
  OHIO: 'OH', OKLAHOMA: 'OK', OREGON: 'OR', PENNSYLVANIA: 'PA', 'RHODE ISLAND': 'RI', 'SOUTH CAROLINA': 'SC', 'SOUTH DAKOTA': 'SD', TENNESSEE: 'TN', TEXAS: 'TX', UTAH: 'UT', VERMONT: 'VT',
  VIRGINIA: 'VA', WASHINGTON: 'WA', 'WEST VIRGINIA': 'WV', WISCONSIN: 'WI', WYOMING: 'WY',
};
// The first part is as short as possible, so that "West" stays with "West Virginia".
const CITY = new RegExp(`^(.*?[A-Z][A-Z.'-]*)[ ,.]+(${STATES}|${Object.keys(STATE_NAMES).join('|')})[ ,.]+(\\d{5})(?:-\\d{4})?(?!\\d)`, 'i');
const STREET = /^\d{1,6}[A-Z]?\s+(?=.*[A-Z]{2})[^$]+$/i;

const STREET_TYPE = /\b(?:ST|STREET|AVE|AVENUE|RD|ROAD|BLVD|BOULEVARD|DR|DRIVE|LN|LANE|HWY|HIGHWAY|PKWY|PARKWAY|PIKE|PLACE|PLZ|PLAZA|CIR|CT|TRL|WAY)\b/i;

/** Leaves out what was read beside the paper, such as "he Toccoa" or "| 12 Main St". Addresses start with a capital or a number. */
const tidy = (text: string): string => text.normalize('NFKC').replace(/\s+/g, ' ').replace(/^[^\p{L}\d]+/u, '').replace(/^(?:[a-z]{1,3}[^\p{L}\d]+){1,2}(?=[A-Z\d])/u, '').trim();
/** "Rd" in worn print. */
const tidyStreet = (street: string): string => street.replace(/[ ,.]+$/, '').replace(/ [pP][dD](?=$|[.,])/, ' Rd');

/** Whether a line gives the store's city or street, so it can't be its name. */
export const isAddressLine = (text: string): boolean => CITY.test(tidy(text)) || STREET.test(tidy(text));

/** The first "city, state ZIP" with the street before it. */
export function findAddress(lines: ReceiptLine[]): Address | null {
  const clean = lines.map((line) => tidy(line.text));
  for (const [i, text] of clean.entries()) {
    const match = CITY.exec(text);
    if (!match) continue;
    const [, place = '', state = '', zip = ''] = match;
    const found = { state: STATE_NAMES[state.toUpperCase()] ?? state.toUpperCase(), zip };
    // "123 Main St, Toccoa, GA 30577" on one line.
    const comma = place.lastIndexOf(',');
    if (comma > 0 && STREET.test(place.slice(0, comma))) return { ...found, street: tidyStreet(place.slice(0, comma)), city: place.slice(comma + 1).trim() };
    if (/\d/.test(place)) continue;
    const street = clean.slice(Math.max(0, i - 2), i).findLast((line) => STREET.test(line)) ?? '';
    return { ...found, street: tidyStreet(street), city: place.replace(/[ ,.]+$/, '') };
  }
  // Some stores leave out the state and ZIP. The street alone still tells locations apart.
  const street = clean.find((line, i) => lines[i]!.region === 'header' && STREET.test(line) && STREET_TYPE.test(line));
  return street ? { street: tidyStreet(street), city: '', state: '', zip: '' } : null;
}
