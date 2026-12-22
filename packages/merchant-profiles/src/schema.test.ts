import { describe, expect, test } from 'vitest';
import example from '../examples/home-depot-default.json' with { type: 'json' };
import { validateProfile } from './schema.ts';

const clone = () => structuredClone(example) as Record<string, any>;

describe('validateProfile', () => {
  test('accepts the documented example', () => {
    const r = validateProfile(example);
    expect(r.ok).toBe(true);
  });
  test('rejects regex keys', () => {
    const p = clone();
    p.fields.total.regex = 'TOTAL.*';
    const r = validateProfile(p);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join('\n')).toMatch(/regex/);
  });
  test('rejects regex metacharacters in labels, naming the path', () => {
    const p = clone();
    p.fields.total.positiveLabels = ['TOTAL.*'];
    const r = validateProfile(p);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join('\n')).toMatch(/fields\.total\.positiveLabels\[0\]/);
  });
  test('rejects out-of-range header weight', () => {
    const p = clone();
    p.identity.headerWeight = 99;
    expect(validateProfile(p).ok).toBe(false);
  });
  test('rejects unknown top-level keys', () => {
    expect(validateProfile({ ...clone(), script: 'alert(1)' }).ok).toBe(false);
    expect(validateProfile({ ...clone(), extra: 1 }).ok).toBe(false);
  });
  test('rejects oversized strings and arrays', () => {
    const p = clone();
    p.identity.aliases = Array.from({ length: 51 }, (_, i) => `A${i}`);
    expect(validateProfile(p).ok).toBe(false);
    const q = clone();
    q.identity.aliases = ['X'.repeat(65)];
    expect(validateProfile(q).ok).toBe(false);
  });
  test('rejects unknown regions', () => {
    const p = clone();
    p.fields.total.preferRegions = ['middle'];
    expect(validateProfile(p).ok).toBe(false);
  });
  test('rejects non-objects', () => {
    expect(validateProfile(null).ok).toBe(false);
    expect(validateProfile('x').ok).toBe(false);
  });
});
