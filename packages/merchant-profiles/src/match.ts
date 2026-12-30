import { containsPhrase, placeKeys, type ReceiptLine } from '@receipts/receipt-parser';
import { compactMerchantText, normalizeMerchantText } from './normalize.ts';
import type { RecognitionProfile } from './schema.ts';

export interface MerchantRecord {
  key: string;
  canonicalName: string;
  aliases: string[];
  domains: string[];
  /** Names of its own survey websites. Unlike other web addresses, these are never on another store's receipt. */
  surveys?: string[];
  /** Pieces of its logo and lines of its layout, in capitals. Any two of them give it away, for a logo that is only read in part. */
  marks?: RegExp[];
  /** ID of its usual category. */
  category?: string;
  /** Phone numbers and addresses of its known locations, see `placeKeys`. */
  places?: string[];
}

export interface MerchantMatch {
  status: 'matched' | 'ambiguous' | 'unknown';
  merchantKey: string | null;
  score: number;
  /** What gave it away. An address or web address is worth a second look. */
  by: 'name' | 'phone' | 'address' | 'survey' | 'marks' | 'web' | null;
  /** The printed name, if that was it. */
  rawText: string | null;
  alternatives: { merchantKey: string; score: number }[];
  evidence: string[];
}

const DEFAULT_HEADER_WEIGHT = 3;
const MATCH_THRESHOLD = 3;
const LEAD_RATIO = 1.5;
const FUZZY_MIN_LENGTH = 6;
const SHORT_ALIAS = 4;
const FUZZY_SIMILARITY = 0.85;
/** "Thank you for shopping …" or "your local … store" is enough by itself, for receipts whose logo can't be read. */
const THANKED = 4;
/** A location that was seen on an earlier receipt. A clearly printed name still wins. */
const KNOWN_PLACE = 4;
const SURVEY = 4;
const MARKS = 4;
const WEB_ADDRESS = 3;
const NOISE_CONTEXTS = ['COUPON', 'ACCEPTED', 'GIFT CARD', 'PAID WITH', 'VISIT', 'SURVEY'];

/** Optimal-string-alignment Damerau-Levenshtein distance. */
export function editDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v;
    }
  }
  return d[a.length]![b.length]!;
}

/** Whether two texts are alike enough. Most pairs differ too much in length, which is quick to see. */
const isAlike = (a: string, b: string) => Math.min(a.length, b.length) >= FUZZY_SIMILARITY * Math.max(a.length, b.length) && similarity(a, b) >= FUZZY_SIMILARITY;

export function similarity(a: string, b: string): number {
  const max = Math.max(a.length, b.length);
  return max === 0 ? 1 : 1 - editDistance(a, b) / max;
}

interface Term {
  spaced: string;
  compact: string;
}

function termsFor(m: MerchantRecord, profiles: RecognitionProfile[]): Term[] {
  const raw = [m.canonicalName, ...m.aliases, ...m.domains, ...profiles.flatMap((p) => p.identity.aliases)];
  const seen = new Map<string, Term>();
  for (const r of raw) {
    const spaced = normalizeMerchantText(r);
    if (spaced) seen.set(spaced, { spaced, compact: spaced.replace(/ /g, '') });
  }
  return [...seen.values()];
}

/** Reads "WWW.INGLES-MARKETS.COM" as "INGLESMARKETS". Email addresses don't count: they may belong to a parent company. */
const HOST = /(?<![A-Z0-9@=-])([A-Z0-9]+(?:[=-][A-Z0-9]+)*) ?[.,] ?(?:COM|NET|ORG|US|CA)\b/g;
const AN_OFFER = ['COUPON', 'GIFT CARD', 'ACCEPTED', 'PAID WITH'];

const hostOf = (domain: string) => domain.toUpperCase().replace(/\.[A-Z]+$/, '').replace(/[^A-Z0-9]/g, '');

/** The web addresses on the receipt, except in offers, without their dots and dashes. */
const hostsOn = (lines: ReceiptLine[]) => lines
  .filter((line) => !AN_OFFER.some((phrase) => containsPhrase(line.normalized, phrase)))
  .flatMap((line) => [...line.normalized.matchAll(HOST)].map((m) => m[1]!.replace(/[=-]/g, '')));

const SHORTEST_HOST = 5;

/**
 * The name of a store that isn't known yet, when the top of the receipt and its web address spell it
 * the same way. Specks that were read as letters beside the logo are left out.
 */
export function nameLikeWebsite(lines: ReceiptLine[]): string | null {
  const hosts = hostsOn(lines).filter((host) => host.length >= SHORTEST_HOST);
  if (!hosts.length) return null;
  for (const line of lines) {
    if (line.region !== 'header' || line.normalized.search(HOST) >= 0) continue;
    const words = line.text.normalize('NFKC').trim().split(/\s+/);
    for (let from = 0; from < words.length; from++) {
      for (let to = words.length; to > from; to--) {
        const name = words.slice(from, to).join(' ').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}!]+$/gu, '');
        const letters = name.toUpperCase();
        if (hosts.some((host) => host === letters.replace(/[^A-Z0-9]/g, '') || host === letters.replace(/&/g, 'AND').replace(/[^A-Z0-9]/g, ''))) return name;
      }
    }
  }
  return null;
}

/** The only merchant whose web address is on the receipt. With several of them, one may be an advertisement. */
function webMerchant(lines: ReceiptLine[], merchants: MerchantRecord[]): string | null {
  const hosts = hostsOn(lines);
  const isSame = (host: string, own: string) => host === own || (own.length >= FUZZY_MIN_LENGTH + 2 && similarity(host, own) >= FUZZY_SIMILARITY);
  const found = merchants.filter((m) => m.domains.some((domain) => hosts.some((host) => isSame(host, hostOf(domain)))));
  return found.length === 1 ? found[0]!.key : null;
}

/** The merchant whose survey website is on the receipt, with or without its ".com". */
function surveyMerchant(lines: ReceiptLine[], merchants: MerchantRecord[]): string | null {
  const words = lines.flatMap((line) => line.normalized.split(/[^A-Z0-9]+/));
  const found = merchants.filter((m) => m.surveys?.some((site) => words.some((word) => similarity(word, site.toUpperCase()) >= FUZZY_SIMILARITY)));
  return found.length === 1 ? found[0]!.key : null;
}

const hasMarks = (lines: ReceiptLine[], { marks = [] }: MerchantRecord) => marks.filter((mark) => lines.some((line) => mark.test(line.normalized))).length >= 2;

/** The merchant with a location at this phone number or address. */
function placeMerchant(lines: ReceiptLine[], merchants: MerchantRecord[]): { key: string; by: 'phone' | 'address' } | null {
  const keys = placeKeys(lines);
  for (const [prefix, by] of [['tel:', 'phone'], ['at:', 'address']] as const) {
    const found = merchants.filter((m) => m.places?.some((place) => place.startsWith(prefix) && keys.includes(place)));
    if (found.length === 1) return { key: found[0]!.key, by };
  }
  return null;
}

type LineHit = { kind: 'exact' | 'fuzzy'; term: Term };

function hitOnLine(lineNorm: string, terms: Term[]): LineHit | null {
  const words = lineNorm.split(' ');
  for (const term of terms) {
    if (containsPhrase(lineNorm, term.spaced) || words.includes(term.compact)) return { kind: 'exact', term };
  }
  for (const term of terms) {
    if (term.compact.length < FUZZY_MIN_LENGTH) continue;
    const n = term.spaced.split(' ').length;
    for (let size = Math.max(1, n - 1); size <= n + 1; size++) {
      for (let i = 0; i + size <= words.length; i++) {
        const span = words.slice(i, i + size).join('');
        if (isAlike(span, term.compact)) return { kind: 'fuzzy', term };
      }
    }
  }
  return null;
}

/**
 * Scores every merchant against the receipt lines. Exact whole-word alias hits score
 * 2 × headerWeight in the header and 2 elsewhere; fuzzy hits (long aliases only) score
 * half. Lines in payment/coupon/advert context are ignored. A known location or the store's
 * web address can also identify it.
 */
export function matchMerchant(
  lines: ReceiptLine[],
  merchants: MerchantRecord[],
  profiles: RecognitionProfile[],
): MerchantMatch {
  const scored: { merchantKey: string; score: number; by: NonNullable<MerchantMatch['by']>; rawText: string | null; evidence: string }[] = [];
  const web = webMerchant(lines, merchants);
  const survey = surveyMerchant(lines, merchants);
  const place = placeMerchant(lines, merchants);
  const texts = lines.map((line) => normalizeMerchantText(line.text));
  for (const m of merchants) {
    const own = profiles.filter((p) => p.merchantKey === m.key);
    const terms = termsFor(m, own);
    const headerWeight = own[0]?.identity.headerWeight ?? DEFAULT_HEADER_WEIGHT;
    const excludes = [...NOISE_CONTEXTS, ...own.flatMap((p) => p.identity.excludeContexts.map((e) => e.toUpperCase()))];
    let best: (typeof scored)[number] | null = null;
    for (const [i, line] of lines.entries()) {
      if (excludes.some((e) => containsPhrase(line.normalized, e))) continue;
      const hit = hitOnLine(texts[i]!, terms);
      if (!hit) continue;
      if (hit.term.compact.length < SHORT_ALIAS && hit.kind !== 'exact') continue;
      const base = line.region === 'header' ? 2 * headerWeight : ['THANK YOU FOR SHOPPING', 'YOUR LOCAL'].some((words) => containsPhrase(line.normalized, words)) ? THANKED : 2;
      const score = hit.kind === 'exact' ? base : base / 2;
      if (!best || score > best.score) {
        best = {
          merchantKey: m.key,
          score,
          by: 'name',
          rawText: line.text.trim(),
          evidence: `${hit.kind} "${hit.term.spaced}" on ${line.region} line ${line.index}`,
        };
      }
    }
    if (place?.key === m.key && (!best || best.score < KNOWN_PLACE)) best = { merchantKey: m.key, score: KNOWN_PLACE, by: place.by, rawText: null, evidence: `known ${place.by}` };
    if (survey === m.key && (!best || best.score < SURVEY)) best = { merchantKey: m.key, score: SURVEY, by: 'survey', rawText: null, evidence: 'survey website' };
    if ((!best || best.score < MARKS) && hasMarks(lines, m)) best = { merchantKey: m.key, score: MARKS, by: 'marks', rawText: null, evidence: 'parts of its logo and layout' };
    if (web === m.key && (!best || best.score < WEB_ADDRESS)) best = { merchantKey: m.key, score: WEB_ADDRESS, by: 'web', rawText: null, evidence: 'web address' };
    if (best) scored.push(best);
  }
  scored.sort((a, b) => b.score - a.score);
  const [top, runnerUp] = scored;
  const alternatives = scored.map(({ merchantKey, score }) => ({ merchantKey, score }));
  if (!top || top.score < MATCH_THRESHOLD) {
    return { status: 'unknown', merchantKey: null, by: null, score: top?.score ?? 0, rawText: null, alternatives, evidence: scored.map((s) => s.evidence) };
  }
  if (runnerUp && top.score < LEAD_RATIO * runnerUp.score) {
    return { status: 'ambiguous', merchantKey: null, by: null, score: top.score, rawText: top.rawText, alternatives, evidence: scored.map((s) => s.evidence) };
  }
  return { status: 'matched', merchantKey: top.merchantKey, by: top.by, score: top.score, rawText: top.rawText, alternatives, evidence: [top.evidence] };
}
