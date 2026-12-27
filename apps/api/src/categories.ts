import { CATEGORY } from '@receipts/merchant-profiles';
import type { Category, Database, ReceiptFields } from './types.ts';

export const GAS = CATEGORY.gas;
const NEW_POSITION = 50;
const keyOf = (name: string) => name.normalize('NFKC').toUpperCase().replace(/\s+/g, ' ');

export async function listCategories(db: Database): Promise<Category[]> {
  return (await db.prepare('SELECT id, name FROM categories ORDER BY position, name COLLATE NOCASE, id').all<Category>()).results;
}

/** Adds or renames a category. */
export async function saveCategory(db: Database, id: string, name: string): Promise<'done' | 'taken'> {
  const owner = await db.prepare('SELECT id FROM categories WHERE key = ?').bind(keyOf(name)).first<{ id: string }>();
  if (owner && owner.id !== id) return 'taken';
  await db
    .prepare('INSERT INTO categories (id, name, key, position) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, key = excluded.key')
    .bind(id, name, keyOf(name), NEW_POSITION)
    .run();
  return 'done';
}

const exists = async (db: Database, id: string) => (await db.prepare('SELECT 1 FROM categories WHERE id = ?').bind(id).first()) !== null;

/** Removes a category. Its stores and receipts move to `into`, or have none. */
export async function removeCategory(db: Database, id: string, into: string | null, now: string): Promise<boolean> {
  if (!(await exists(db, id)) || into === id || (into && !(await exists(db, into)))) return false;
  await db.batch([
    db.prepare('UPDATE merchants SET category_id = ? WHERE category_id = ?').bind(into, id),
    db.prepare('UPDATE receipts SET category_id = ?, revision = revision + 1, updated_at = ? WHERE category_id = ?').bind(into, now, id),
    db.prepare('DELETE FROM categories WHERE id = ?').bind(id),
  ]);
  return true;
}

export async function setUsualCategory(db: Database, merchantId: string, categoryId: string | null): Promise<void> {
  await db.prepare('UPDATE merchants SET category_id = (SELECT id FROM categories WHERE id = ?) WHERE id = ?').bind(categoryId, merchantId).run();
}

/**
 * The category to store with a receipt: only one that differs from what its fuel or store implies.
 * The first choice for a store without a usual category becomes its usual one.
 */
export async function settleCategory(db: Database, merchantId: string | null, { categoryId, fuelMinor }: ReceiptFields): Promise<string | null> {
  // It may have been removed on another device while this receipt waited to upload.
  if (!categoryId || !(await exists(db, categoryId))) return null;
  if (fuelMinor !== null) return categoryId === GAS ? null : categoryId;
  if (!merchantId) return categoryId;
  // Gas is chosen for a purchase, not for a store, because stations sell other things too.
  if (categoryId !== GAS) await db.prepare('UPDATE merchants SET category_id = ? WHERE id = ? AND category_id IS NULL').bind(categoryId, merchantId).run();
  const usual = await db.prepare('SELECT category_id AS id FROM merchants WHERE id = ?').bind(merchantId).first<{ id: string | null }>();
  return usual?.id === categoryId ? null : categoryId;
}
