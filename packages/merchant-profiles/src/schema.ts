import {
  DEFAULT_FIELD_RULES,
  type DateOrder,
  type FieldRules,
  type Region,
  type TotalRules,
} from '@receipts/receipt-parser';

export const DATE_FORMATS = ['MM/DD/YYYY', 'MM/DD/YY', 'YYYY-MM-DD', 'DD/MM/YYYY', 'MON D, YYYY'] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];

/** Profile regions. "transaction" is accepted as an alias of "body". */
const REGIONS = ['header', 'body', 'summary', 'footer', 'transaction'] as const;
type ProfileRegion = (typeof REGIONS)[number];

export interface RecognitionProfile {
  id: string;
  merchantKey: string;
  version: number;
  identity: { aliases: string[]; headerWeight: number; excludeContexts: string[] };
  fields: {
    date?: { preferRegions?: ProfileRegion[]; formats?: DateFormat[] };
    total?: Partial<Omit<TotalRules, 'preferRegions'>> & { preferRegions?: ProfileRegion[] };
    storeNumber?: { labels: string[] };
  };
}

export type ProfileValidation = { ok: true; profile: RecognitionProfile } | { ok: false; errors: string[] };

const MAX_STRING = 64;
const MAX_ARRAY = 50;
const REGEX_META = /[[\](){}*+?|^$\\]/;
const FORBIDDEN_KEYS = new Set(['regex', 'pattern', 'script', 'fn']);
const KEY_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

class Checker {
  errors: string[] = [];

  keys(v: Obj, path: string, allowed: string[]): void {
    for (const k of Object.keys(v)) {
      const p = path ? `${path}.${k}` : k;
      if (FORBIDDEN_KEYS.has(k)) this.errors.push(`${p}: executable or regex rules are not allowed`);
      else if (!allowed.includes(k)) this.errors.push(`${p}: unknown key`);
    }
  }

  obj(v: unknown, path: string, allowed: string[]): Obj | null {
    if (!isObj(v)) {
      this.errors.push(`${path}: must be an object`);
      return null;
    }
    this.keys(v, path, allowed);
    return v;
  }

  str(v: unknown, path: string): v is string {
    if (typeof v !== 'string' || v.length === 0) return void this.errors.push(`${path}: must be a non-empty string`), false;
    if (v.length > MAX_STRING) return void this.errors.push(`${path}: longer than ${MAX_STRING} characters`), false;
    if (REGEX_META.test(v)) return void this.errors.push(`${path}: contains regex metacharacters`), false;
    return true;
  }

  strings(v: unknown, path: string, allowedValues?: readonly string[]): void {
    if (!Array.isArray(v)) return void this.errors.push(`${path}: must be an array`);
    if (v.length > MAX_ARRAY) this.errors.push(`${path}: more than ${MAX_ARRAY} entries`);
    v.forEach((s, i) => {
      if (this.str(s, `${path}[${i}]`) && allowedValues && !allowedValues.includes(s)) {
        this.errors.push(`${path}[${i}]: must be one of ${allowedValues.join(', ')}`);
      }
    });
  }
}

/** Validates untrusted profile JSON against the bounded, declarative profile schema. */
export function validateProfile(input: unknown): ProfileValidation {
  const c = new Checker();
  const root = c.obj(input, '', ['id', 'merchantKey', 'version', 'identity', 'fields']);
  if (!root) return { ok: false, errors: c.errors };

  for (const k of ['id', 'merchantKey'] as const) {
    if (typeof root[k] !== 'string' || !KEY_RE.test(root[k] as string)) c.errors.push(`${k}: must be a lowercase slug`);
  }
  if (!Number.isInteger(root.version) || (root.version as number) < 1) c.errors.push('version: must be an integer >= 1');

  const identity = c.obj(root.identity, 'identity', ['aliases', 'headerWeight', 'excludeContexts']);
  if (identity) {
    c.strings(identity.aliases, 'identity.aliases');
    if (identity.headerWeight !== undefined) {
      const w = identity.headerWeight;
      if (typeof w !== 'number' || !(w >= 0 && w <= 10)) c.errors.push('identity.headerWeight: must be within 0..10');
    }
    if (identity.excludeContexts !== undefined) c.strings(identity.excludeContexts, 'identity.excludeContexts');
  }

  const fields = c.obj(root.fields, 'fields', ['date', 'total', 'storeNumber']);
  if (fields) {
    if (fields.date !== undefined) {
      const date = c.obj(fields.date, 'fields.date', ['preferRegions', 'formats']);
      if (date?.preferRegions !== undefined) c.strings(date.preferRegions, 'fields.date.preferRegions', REGIONS);
      if (date?.formats !== undefined) c.strings(date.formats, 'fields.date.formats', DATE_FORMATS);
    }
    if (fields.total !== undefined) {
      const total = c.obj(fields.total, 'fields.total', ['positiveLabels', 'excludeLabels', 'preferRegions', 'allowNegative']);
      if (total) {
        for (const k of ['positiveLabels', 'excludeLabels'] as const) {
          if (total[k] !== undefined) c.strings(total[k], `fields.total.${k}`);
        }
        if (total.preferRegions !== undefined) c.strings(total.preferRegions, 'fields.total.preferRegions', REGIONS);
        if (total.allowNegative !== undefined && typeof total.allowNegative !== 'boolean') {
          c.errors.push('fields.total.allowNegative: must be a boolean');
        }
      }
    }
    if (fields.storeNumber !== undefined) {
      const sn = c.obj(fields.storeNumber, 'fields.storeNumber', ['labels']);
      if (sn) c.strings(sn.labels, 'fields.storeNumber.labels');
    }
  }

  if (c.errors.length > 0) return { ok: false, errors: c.errors };
  const ident = identity as Obj;
  const profile = structuredClone(root) as unknown as RecognitionProfile;
  profile.identity = {
    aliases: ident.aliases as string[],
    headerWeight: (ident.headerWeight as number | undefined) ?? 3,
    excludeContexts: (ident.excludeContexts as string[] | undefined) ?? [],
  };
  return { ok: true, profile };
}

const toRegions = (regions: ProfileRegion[]): Region[] => [
  ...new Set(regions.map((r): Region => (r === 'transaction' ? 'body' : r))),
];

function dateOrder(formats: DateFormat[] | undefined): DateOrder {
  const first = formats?.[0];
  if (first === 'DD/MM/YYYY') return 'DMY';
  if (first === 'YYYY-MM-DD') return 'YMD';
  return 'MDY';
}

/** Profile values override the generic defaults field by field. */
export function profileToFieldRules(p: RecognitionProfile): FieldRules {
  const d = DEFAULT_FIELD_RULES;
  const t = p.fields.total;
  return {
    ...d,
    date: {
      ...d.date,
      order: dateOrder(p.fields.date?.formats),
      ...(p.fields.date?.preferRegions ? { preferRegions: toRegions(p.fields.date.preferRegions) } : {}),
    },
    total: {
      positiveLabels: t?.positiveLabels ?? d.total.positiveLabels,
      excludeLabels: t?.excludeLabels ?? d.total.excludeLabels,
      preferRegions: t?.preferRegions ? toRegions(t.preferRegions) : d.total.preferRegions,
      allowNegative: t?.allowNegative ?? d.total.allowNegative,
    },
    storeNumberLabels: p.fields.storeNumber?.labels ?? d.storeNumberLabels,
  };
}
