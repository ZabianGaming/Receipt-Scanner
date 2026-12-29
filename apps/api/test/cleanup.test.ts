import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, test } from 'vitest';
import { applyFindings, correctReceipt, listWork, undoLast } from '../cleanup/cleanup.ts';
import { listPurchases, nameItems } from '../src/items.ts';
import { completeReceipt, getReceipt, startReceipt, updateReceipt } from '../src/receipts.ts';
import type { NewReceipt, ReceiptFields, ReceiptItem } from '../src/types.ts';
import { fakeEnv } from './fakes.ts';

let env: ReturnType<typeof fakeEnv>;
let clock = 0;
const now = () => new Date(Date.UTC(2026, 11, 28) + (clock += 1000)).toISOString();
beforeEach(() => void (env = fakeEnv()));

const FIELDS: ReceiptFields = {
  merchant: 'Costco', purchaseDate: '2026-12-24', purchaseTime: null, currency: 'USD', totalMinor: 1000, subtotalMinor: 1000, taxMinor: null, storeNumber: '', address: '',
  categoryId: null, fuelMinor: null, gallonsMilli: null, gallonPriceMilli: null, notes: '', kind: 'purchase',
};
const item = (text: string, more: Partial<ReceiptItem> = {}): ReceiptItem => ({ text, code: '', name: '', suggested: false, quantityMilli: 1000, unit: '', minor: 1000, ...more });
const TISSUE = { name: 'Soft Bath Tissue', brand: 'Softly', size: '30 rolls', type: 'Paper goods', source: 'https://example.com/tissue' };

async function save(items: ReceiptItem[], more: Partial<NewReceipt> = {}) {
  const id = randomUUID();
  await startReceipt(env, id, { ...FIELDS, items, merchantText: '', ocrText: 'PRINTED', recognition: {}, sources: [], files: [], ...more }, now());
  await completeReceipt(env.DB, id, now());
  return (await getReceipt(env.DB, id))!;
}
const read = async (id: string) => (await getReceipt(env.DB, id))!;
const names = async (id: string) => (await read(id)).items.map((i) => i.name);
const edit = async (id: string, items: ReceiptItem[], fields: Partial<ReceiptFields> = {}) => updateReceipt(env.DB, id, (await read(id)).revision, { ...FIELDS, ...fields }, items, undefined, now());
const apply = (findings: unknown, check = false) => applyFindings(env.DB, findings, now(), check);
const tables = () => ['products', 'item_names', 'receipt_items', 'cleanups'].map((name) => env.DB.sqlite.prepare(`SELECT * FROM ${name}`).all());

describe('cleanup', () => {
  test('corrects a receipt, names its items, and is done with it', async () => {
    const saved = await save([item('BATH T1SS', { code: '512', minor: 700 }), item('COUPON', { minor: -100 })]);
    const { receipts: [work], left } = await listWork(env.DB);
    expect(left).toBe(0);
    expect(work).toMatchObject({ id: saved.id, merchant: 'Costco', unchecked: true, correctedByOwner: false, itemsSum: 600, expectedSum: 1000, printedText: 'PRINTED', items: [{ nameFrom: '', product: null }, {}] });
    const findings = {
      receipts: [{ id: saved.id, revision: 1, items: [{ text: 'BATH TISS', code: '512', minor: 1100 }, { text: 'COUPON', minor: -100 }] }],
      names: [{ merchantId: saved.merchantId, code: '512', text: 'BATH TISS', product: TISSUE }],
    };
    const before = tables();
    expect((await apply(findings, true)).lines).toContain('New product: Soft Bath Tissue');
    expect(tables()).toEqual(before);
    expect((await apply(findings)).warnings).toEqual([]);
    const cleaned = await read(saved.id);
    expect(cleaned.items).toEqual([item('BATH TISS', { code: '512', name: 'Soft Bath Tissue', minor: 1100 }), item('COUPON', { minor: -100 })]);
    expect(cleaned.revision).toBe(2);
    expect((await listWork(env.DB)).receipts).toEqual([]);
    expect((await listWork(env.DB, { all: true })).receipts[0]!.items[0]).toMatchObject({ nameFrom: 'research', product: 'Soft Bath Tissue' });
    expect((await listWork(env.DB)).products).toMatchObject([{ ...TISSUE, printed: [{ merchant: 'Costco', item: '#512' }, { merchant: 'Costco', item: 'BATHTISS' }] }]);
  });

  test('every other receipt gets the name too, and new ones without asking', async () => {
    const old = await save([item('BATH TISS')]);
    const { merchantId } = await save([item('BATH TISS')]);
    await apply({ names: [{ merchantId, text: 'BATH TISS', product: TISSUE }] });
    expect(await names(old.id)).toEqual(['Soft Bath Tissue']);
    expect(await names((await save([item('BATH TISS')])).id)).toEqual(['Soft Bath Tissue']);
    expect((await nameItems(env, 'Costco', [item('bath tiss')], false, now())).names).toEqual([{ name: 'Soft Bath Tissue', suggested: false }]);
    // Saving a filled-in name again doesn't turn it into the owner's.
    await edit(old.id, (await read(old.id)).items, { notes: 'x' });
    expect(env.DB.sqlite.prepare('SELECT researched FROM item_names').all()).toEqual([{ researched: 1 }]);
    // Renaming the product renames all of them.
    const { products: [product] } = await listWork(env.DB);
    await apply({ names: [{ merchantId, text: 'BATH TISS', product: { id: product!.id, name: 'Bath Tissue' } }] });
    expect(await names(old.id)).toEqual(['Bath Tissue']);
    expect((await listWork(env.DB)).products[0]).toMatchObject({ name: 'Bath Tissue', brand: 'Softly' });
  });

  test("the owner's names and corrections win", async () => {
    const saved = await save([item('BATH TISS', { name: 'TP' }), item('ZX')]);
    const { merchantId } = saved;
    await apply({ names: [{ merchantId, text: 'BATH TISS', product: TISSUE }, { merchantId, text: 'ZX', product: { name: 'Wrong Guess' } }] });
    expect(await names(saved.id)).toEqual(['TP', 'Wrong Guess']);
    // A correction replaces what was researched, for good.
    await edit(saved.id, [item('BATH TISS', { name: 'TP' }), item('ZX', { name: 'Zucchini' })]);
    expect((await listWork(env.DB, { all: true })).receipts[0]!.items).toMatchObject([{ nameFrom: 'owner', product: 'Soft Bath Tissue' }, { nameFrom: 'owner', product: null }]);
    await apply({ names: [{ merchantId, text: 'ZX', product: { name: 'Wrong Guess' } }] });
    expect(await names(saved.id)).toEqual(['TP', 'Zucchini']);

    const fixed = await save([item('SODA')], { recognition: { itemsCorrected: true } });
    const change = { id: fixed.id, revision: 1, items: [{ text: 'SODA', minor: 5 }] };
    await expect(apply({ receipts: [change] })).rejects.toThrow('The owner corrected');
    await expect(edit(saved.id, [item('BATH TISS', { name: 'TP', minor: 1 }), item('ZX', { name: 'Zucchini' })])).resolves.toBeTruthy();
    expect((await listWork(env.DB, { all: true })).receipts.map((receipt) => receipt.correctedByOwner)).toEqual([true, true]);
    expect((await apply({ receipts: [{ ...change, ownerAgreed: true }] })).warnings).toEqual(['Costco 2026-12-24: the items add up to 0.05, but 10.00 is expected.']);
    expect((await read(fixed.id)).items[0]!.minor).toBe(5);
  });

  test('a product is one thing in every store', async () => {
    const a = await save([item('BATH TISS')]);
    const b = await save([item('TP 30CT')], { merchant: 'Aldi' });
    await apply({ names: [{ merchantId: a.merchantId, text: 'BATH TISS', product: TISSUE }, { merchantId: b.merchantId, text: 'TP 30CT', product: { name: 'soft bath tissue' } }] });
    expect((await listWork(env.DB)).products).toHaveLength(1);
    expect(new Set((await listPurchases(env.DB, a.id, 0)).map((purchase) => purchase.merchant))).toEqual(new Set(['Costco', 'Aldi']));
  });

  test('shorthand can be kept, and different codes with the same shorthand stay apart', async () => {
    const saved = await save([item('EGGS', { code: '1' }), item('EGGS', { code: '2' }), item('MISC')]);
    const { merchantId } = saved;
    await apply({
      receipts: [{ id: saved.id, revision: 1 }],
      names: [{ merchantId, code: '1', text: 'EGGS', product: { name: 'Brown Eggs' } }, { merchantId, code: '2', text: 'EGGS', product: { name: 'White Eggs' } }, { merchantId, text: 'MISC', product: null }],
    });
    expect(await names(saved.id)).toEqual(['Brown Eggs', 'White Eggs', 'MISC']);
    expect((await listWork(env.DB)).receipts).toEqual([]);
    // Corrected later, the shorthand follows the code that it belongs to.
    await apply({ names: [{ merchantId, code: '1', text: 'EGGS', product: { name: 'Quail Eggs' } }] });
    expect((await nameItems(env, 'Costco', [item('EGGS')], false, now())).names[0]!.name).toBe('Quail Eggs');
  });

  test('undo restores everything, step by step, except what was changed since', async () => {
    const saved = await save([item('BATH T1SS', { name: 'Guess', suggested: true })]);
    const other = await save([item('SODA')]);
    const { merchantId } = saved;
    const [products, rules, items] = tables();
    await apply({ receipts: [{ id: saved.id, revision: 1, items: [{ text: 'BATH TISS', minor: 1000 }] }], names: [{ merchantId, text: 'BATH TISS', product: TISSUE }, { merchantId, text: 'SODA', product: { name: 'Soda' } }] });
    const first = tables().slice(0, 3);
    await apply({ names: [{ merchantId, text: 'BATH TISS', product: { name: 'Something Else' } }] });
    expect(await names(saved.id)).toEqual(['Something Else']);
    expect((await undoLast(env.DB, now())).warnings).toEqual([]);
    expect(tables().slice(0, 3)).toEqual(first);
    expect((await undoLast(env.DB, now())).warnings).toEqual([]);
    expect(tables().slice(0, 3)).toEqual([products, rules, items]);
    expect((await listWork(env.DB)).receipts.every((receipt) => receipt.unchecked)).toBe(true);
    expect((await undoLast(env.DB, now())).lines).toEqual(['There is nothing to undo.']);

    await apply({ names: [{ merchantId, text: 'SODA', product: { name: 'Soda' } }] });
    await edit(other.id, [item('SODA', { name: 'Cola' })]);
    expect((await undoLast(env.DB, now())).warnings).toEqual(['2 of its changes were changed again since, so they were left as they are.']);
    expect(await names(other.id)).toEqual(['Cola']);
  });

  test('nothing is saved when something is wrong', async () => {
    const saved = await save([item('SODA')]);
    const { id, merchantId } = saved;
    const before = tables();
    const good = { merchantId, text: 'SODA', product: { name: 'Soda' } };
    for (const [findings, problem] of [
      [{ receipts: [{ id, revision: 7 }], names: [good] }, 'was changed after'], [{ receipts: [{ id: randomUUID(), revision: 1 }] }, "doesn't exist"],
      [{ receipts: [{ id, revision: 1 }, { id, revision: 1 }] }, 'twice'], [{ receipts: [{ id, revision: 1, items: [{ text: 'SODA' }] }] }, 'needs a price'],
      [{ names: [good, { merchantId, text: 'A' }] }, 'needs a product'], [{ names: [{ ...good, merchantId: randomUUID() }] }, 'unknown store'],
      [{ names: [{ merchantId, text: 'A', product: { id: randomUUID(), name: 'B' } }] }, 'unknown product'], [{ item: [] }, 'Unknown part'],
    ] as const) await expect(apply(findings), problem).rejects.toThrow(problem);
    // Changed between reading and saving.
    const batch = env.DB.batch.bind(env.DB);
    env.DB.batch = async (statements) => {
      env.DB.sqlite.exec('UPDATE receipts SET revision = 9');
      return batch(statements);
    };
    await expect(apply({ names: [good] })).rejects.toThrow('malformed JSON');
    expect(tables()).toEqual(before);
  });

  test('a store, date or total is corrected only after asking, and can be undone', async () => {
    const { id } = await save([item('SODA')]);
    const correction = { id, revision: 1, fields: { purchaseDate: '2026-12-21', merchant: 'Aldi' } };
    await expect(correctReceipt(env.DB, correction, now())).rejects.toThrow('Ask the owner');
    expect((await correctReceipt(env.DB, { ...correction, ownerAgreed: true }, now())).lines).toEqual(['merchant: Costco → Aldi', 'purchaseDate: 2026-12-24 → 2026-12-21']);
    expect(await read(id)).toMatchObject({ merchant: 'Aldi', purchaseDate: '2026-12-21', items: [item('SODA')] });
    await undoLast(env.DB, now());
    expect(await read(id)).toMatchObject({ merchant: 'Costco', purchaseDate: '2026-12-24' });
  });

  test('waiting receipts come before ones with items that stay unknown', async () => {
    const first = await save([item('A')]);
    await apply({ receipts: [{ id: first.id, revision: 1 }] });
    const second = await save([item('B')]);
    const { receipts, left } = await listWork(env.DB, { limit: 1 });
    expect([receipts.map((receipt) => receipt.id), left]).toEqual([[second.id], 1]);
  });
});
