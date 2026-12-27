export const ARCHIVE_FORMAT = 'receipts-export';
export const ARCHIVE_VERSION = 1;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Amounts as plain numbers, e.g. -1234 → "-12.34". */
export function plainAmount(minor: number | null): string {
  if (minor === null) return '';
  const digits = String(Math.abs(minor)).padStart(3, '0');
  return `${minor < 0 ? '-' : ''}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

/** A name that works on Windows, macOS and iOS. */
export function safeName(text: string, max = 60): string {
  const name = text
    .normalize('NFC')
    .replace(/[\p{Cc}<>:"/\\|?*]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return [...name].slice(0, max).join('').replace(/[. ]+$/, '');
}

export interface NamedReceipt {
  id: string;
  merchant: string;
  purchaseDate: string | null;
  currency: string;
  totalMinor: number | null;
}

/** e.g. `images/2026/12 - December/2026-12-12 - Home Depot - USD 87.52 - 1a2b3c4d - p01.jpg` */
export function imagePath(receipt: NamedReceipt, picture: number): string {
  const date = receipt.purchaseDate;
  const folder = date ? `${date.slice(0, 4)}/${date.slice(5, 7)} - ${MONTHS[Number(date.slice(5, 7)) - 1]}` : 'unknown-date';
  const total = receipt.totalMinor === null ? 'no total' : `${receipt.currency} ${plainAmount(receipt.totalMinor)}`;
  const page = `p${String(picture).padStart(2, '0')}`;
  return `images/${folder}/${[date ?? 'unknown date', safeName(receipt.merchant) || 'Unknown merchant', total, receipt.id.slice(0, 8), page].join(' - ')}.jpg`;
}

/** CSV that spreadsheets open as text and numbers, never as formulas. */
export function toCsv(header: string[], rows: (string | number | null)[][]): string {
  const cell = (value: string | number | null) => {
    if (value === null) return '';
    let text = String(value);
    if (typeof value === 'string' && /^[=+@\t]|^-(?![\d.]+$)/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  // The leading mark tells Excel that the file is UTF-8.
  return '﻿' + [header, ...rows].map((row) => row.map(cell).join(',') + '\r\n').join('');
}
