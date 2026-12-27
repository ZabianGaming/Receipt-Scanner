import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { imagePath, plainAmount, safeName, toCsv } from './archive.ts';
import { crc32, ZipWriter } from './zip.ts';

const bytes = (text: string) => new TextEncoder().encode(text);

test('crc32 matches the published check value', () => {
  expect(crc32(bytes('123456789'))).toBe(0xcbf43926);
});

test('another program can open the ZIP and gets the same bytes', () => {
  const zip = new ZipWriter();
  const picture = Uint8Array.from({ length: 5000 }, (_, i) => (i * 7) % 256);
  const parts = [...zip.add('manifest.json', bytes('{}')), ...zip.add('images/2026/Café – 1.jpg', picture), ...zip.add('empty.txt', bytes('')), ...zip.finish()];
  const dir = mkdtempSync(join(tmpdir(), 'receipts-zip-'));
  try {
    writeFileSync(join(dir, 'a.zip'), Buffer.concat(parts));
    const script = 'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;z.extractall(sys.argv[2]);print(len(z.namelist()))';
    expect(execFileSync('python', ['-c', script, join(dir, 'a.zip'), dir]).toString().trim()).toBe('3');
    expect(Uint8Array.from(readFileSync(join(dir, 'images/2026/Café – 1.jpg')))).toEqual(picture);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('names say what is inside and are safe on every system', () => {
  const receipt = { id: '1a2b3c4d-0000-4000-8000-000000000000', merchant: 'Home Depot', purchaseDate: '2026-12-12', currency: 'USD', totalMinor: 8752 };
  expect(imagePath(receipt, 1)).toBe('images/2026/12 - December/2026-12-12 - Home Depot - USD 87.52 - 1a2b3c4d - p01.jpg');
  expect(imagePath({ ...receipt, merchant: '../..', purchaseDate: null, totalMinor: null }, 12)).toBe(
    'images/unknown-date/unknown date - Unknown merchant - no total - 1a2b3c4d - p12.jpg',
  );
  expect(safeName('A/B:C*"D"\u0000 ...')).toBe('A B C D');
});

test('amounts and text survive a spreadsheet', () => {
  expect([0, 5, -5, 1234, -100000, null].map(plainAmount)).toEqual(['0.00', '0.05', '-0.05', '12.34', '-1000.00', '']);
  expect(toCsv(['a', 'b'], [['x,"y"\nz', 1], ['=1+1', null], ['-5.00', '-note']])).toBe('﻿a,b\r\n"x,""y""\nz",1\r\n\'=1+1,\r\n-5.00,\'-note\r\n');
});
