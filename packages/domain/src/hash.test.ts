import { expect, test } from 'vitest';
import { sha256Hex } from './hash.ts';

test('sha256Hex matches the FIPS 180-2 "abc" vector', async () => {
  expect(await sha256Hex(new TextEncoder().encode('abc'))).toBe(
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
});

test('sha256Hex accepts an ArrayBuffer', async () => {
  const buf = new TextEncoder().encode('abc').slice().buffer as ArrayBuffer;
  expect(await sha256Hex(buf)).toMatch(/^ba7816bf/);
});
