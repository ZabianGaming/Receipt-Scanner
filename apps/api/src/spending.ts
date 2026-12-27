import type { Database, Spending, SpendingRow } from './types.ts';

/** What was spent from one day to another, by month, category and store. Refunds are negative. */
export async function readSpending(db: Database, from: string, to: string): Promise<Spending> {
  const [rows, counts] = await Promise.all([
    db
      .prepare(
        `SELECT substr(r.purchase_date, 1, 7) AS month, a.category_id AS categoryId, r.currency, r.merchant_id AS merchantId, COALESCE(m.name, '') AS merchant,
           r.store_number AS storeNumber, r.address, COUNT(DISTINCT r.n) AS count, SUM(a.minor) AS minor,
           COALESCE(SUM(CASE WHEN a.fuel THEN r.gallons_milli END), 0) AS gallonsMilli,
           COALESCE(SUM(CASE WHEN a.fuel AND r.gallons_milli IS NOT NULL THEN r.fuel_minor END), 0) AS fuelMinor
         FROM receipts r JOIN receipt_amounts a ON a.n = r.n LEFT JOIN merchants m ON m.id = r.merchant_id
         WHERE r.status = 'saved' AND r.deleted_at IS NULL AND r.purchase_date BETWEEN ? AND ? AND r.total_minor IS NOT NULL
         GROUP BY 1, 2, 3, 4, 5, 6, 7 ORDER BY 1, 5, 6, 7`,
      )
      .bind(from, to)
      .all<SpendingRow>(),
    db
      .prepare(
        `SELECT COUNT(CASE WHEN inside AND total_minor IS NOT NULL THEN 1 END) AS count,
           COUNT(CASE WHEN inside AND total_minor IS NULL THEN 1 END) AS noTotal,
           COUNT(CASE WHEN purchase_date IS NULL THEN 1 END) AS noDate
         FROM (SELECT purchase_date, total_minor, COALESCE(purchase_date BETWEEN ? AND ?, 0) AS inside FROM receipts WHERE status = 'saved' AND deleted_at IS NULL)`,
      )
      .bind(from, to)
      .first<Omit<Spending, 'rows'>>(),
  ]);
  return { rows: rows.results, ...counts! };
}
