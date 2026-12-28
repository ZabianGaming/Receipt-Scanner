import { containsPhrase, type ReceiptLine } from '@receipts/receipt-parser';
import { compactMerchantText, normalizeMerchantText } from './normalize.ts';
import type { RecognitionProfile } from './schema.ts';

export interface MerchantRecord {
  key: string;
  canonicalName: string;
  aliases: string[];
  domains: string[];
  /** ID of its usual category. */
  category?: string;
}

export interface MerchantMatch {
  status: 'matched' | 'ambiguous' | 'unknown';
  merchantKey: string | null;
  score: number;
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
/** "Thank you for shopping …" is enough by itself, for receipts whose logo can't be read. */
const THANKED = 4;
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
        if (similarity(span, term.compact) >= FUZZY_SIMILARITY) return { kind: 'fuzzy', term };
      }
    }
  }
  return null;
}

/**
 * Scores every merchant against the receipt lines. Exact whole-word alias hits score
 * 2 × headerWeight in the header and 2 elsewhere; fuzzy hits (long aliases only) score
 * half. Lines in payment/coupon/advert context are ignored.
 */
export function matchMerchant(
  lines: ReceiptLine[],
  merchants: MerchantRecord[],
  profiles: RecognitionProfile[],
): MerchantMatch {
  const scored: { merchantKey: string; score: number; rawText: string; evidence: string }[] = [];
  for (const m of merchants) {
    const own = profiles.filter((p) => p.merchantKey === m.key);
    const terms = termsFor(m, own);
    const headerWeight = own[0]?.identity.headerWeight ?? DEFAULT_HEADER_WEIGHT;
    const excludes = [...NOISE_CONTEXTS, ...own.flatMap((p) => p.identity.excludeContexts.map((e) => e.toUpperCase()))];
    let best: (typeof scored)[number] | null = null;
    for (const line of lines) {
      if (excludes.some((e) => containsPhrase(line.normalized, e))) continue;
      const hit = hitOnLine(normalizeMerchantText(line.text), terms);
      if (!hit) continue;
      if (hit.term.compact.length < SHORT_ALIAS && hit.kind !== 'exact') continue;
      const base = line.region === 'header' ? 2 * headerWeight : containsPhrase(line.normalized, 'THANK YOU FOR SHOPPING') ? THANKED : 2;
      const score = hit.kind === 'exact' ? base : base / 2;
      if (!best || score > best.score) {
        best = {
          merchantKey: m.key,
          score,
          rawText: line.text.trim(),
          evidence: `${hit.kind} "${hit.term.spaced}" on ${line.region} line ${line.index}`,
        };
      }
    }
    if (best) scored.push(best);
  }
  scored.sort((a, b) => b.score - a.score);
  const [top, runnerUp] = scored;
  const alternatives = scored.map(({ merchantKey, score }) => ({ merchantKey, score }));
  if (!top || top.score < MATCH_THRESHOLD) {
    return { status: 'unknown', merchantKey: null, score: top?.score ?? 0, rawText: null, alternatives, evidence: scored.map((s) => s.evidence) };
  }
  if (runnerUp && top.score < LEAD_RATIO * runnerUp.score) {
    return { status: 'ambiguous', merchantKey: null, score: top.score, rawText: top.rawText, alternatives, evidence: scored.map((s) => s.evidence) };
  }
  return { status: 'matched', merchantKey: top.merchantKey, score: top.score, rawText: top.rawText, alternatives, evidence: [top.evidence] };
}
