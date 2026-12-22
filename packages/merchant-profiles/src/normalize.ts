/**
 * Canonical comparison form of a merchant string: uppercase NFKC, "THE " prefix,
 * web hosts (HOMEDEPOT.COM → HOMEDEPOT), store-number suffixes and punctuation
 * (except &) removed. The raw detected string is always kept separately.
 */
export function normalizeMerchantText(raw: string): string {
  return raw
    .normalize('NFKC')
    .toUpperCase()
    .replace(/\b(?:WWW\.)?([A-Z0-9-]+)\.(?:COM|NET|ORG|CA|US)\b/g, (_, host: string) => host.replace(/-/g, ''))
    .replace(/['’`]/g, '')
    .replace(/(?:#\s*\d+|\b(?:STORE|STR|ST|NO|NUMBER)\.?\s*#?\s*\d+)/g, ' ')
    .replace(/[^A-Z0-9& ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^THE /, '');
}

/** Space-free form, so "HOME DEPOT" and "HOMEDEPOT" compare equal. */
export function compactMerchantText(raw: string): string {
  return normalizeMerchantText(raw).replace(/ /g, '');
}
