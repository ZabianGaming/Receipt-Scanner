-- The IDs match packages/merchant-profiles/src/categories.ts. Names can be changed by the owner, IDs can't.
CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  key TEXT NOT NULL UNIQUE,
  position INTEGER NOT NULL
);
INSERT INTO categories (id, name, key, position) VALUES
  ('00000000-0000-4000-8000-000000000001', 'Gas', 'GAS', 1),
  ('00000000-0000-4000-8000-000000000002', 'Groceries', 'GROCERIES', 2),
  ('00000000-0000-4000-8000-000000000003', 'Food & Dining', 'FOOD & DINING', 3),
  ('00000000-0000-4000-8000-000000000004', 'Home', 'HOME', 4),
  ('00000000-0000-4000-8000-000000000005', 'Auto', 'AUTO', 5),
  ('00000000-0000-4000-8000-000000000006', 'Health', 'HEALTH', 6),
  ('00000000-0000-4000-8000-000000000007', 'Shopping', 'SHOPPING', 7),
  ('00000000-0000-4000-8000-000000000008', 'Other', 'OTHER', 99);

-- The usual category of a store.
ALTER TABLE merchants ADD COLUMN category_id TEXT REFERENCES categories(id);
-- Set only when a receipt differs from what its fuel or store implies.
ALTER TABLE receipts ADD COLUMN category_id TEXT REFERENCES categories(id);
ALTER TABLE receipts ADD COLUMN address TEXT NOT NULL DEFAULT '';
ALTER TABLE receipts ADD COLUMN fuel_minor INTEGER;
-- Thousandths of a gallon, and thousandths of a dollar per gallon.
ALTER TABLE receipts ADD COLUMN gallons_milli INTEGER;
ALTER TABLE receipts ADD COLUMN gallon_price_milli INTEGER;

-- What each receipt adds to each category. Fuel counts as Gas, and anything bought with it as the store's usual category.
CREATE VIEW receipt_amounts AS
  SELECT r.n AS n,
    CASE WHEN r.category_id IS NOT NULL THEN r.category_id
      WHEN r.fuel_minor IS NOT NULL THEN '00000000-0000-4000-8000-000000000001'
      ELSE m.category_id END AS category_id,
    CASE WHEN r.total_minor > r.fuel_minor AND COALESCE(r.category_id, '00000000-0000-4000-8000-000000000001') = '00000000-0000-4000-8000-000000000001'
      THEN r.fuel_minor ELSE r.total_minor END AS minor,
    r.fuel_minor IS NOT NULL AND r.total_minor > 0 AND COALESCE(r.category_id, '00000000-0000-4000-8000-000000000001') = '00000000-0000-4000-8000-000000000001' AS fuel
  FROM receipts r LEFT JOIN merchants m ON m.id = r.merchant_id
  UNION ALL
  SELECT r.n, m.category_id, r.total_minor - r.fuel_minor, 0
  FROM receipts r LEFT JOIN merchants m ON m.id = r.merchant_id
  WHERE r.total_minor > r.fuel_minor AND COALESCE(r.category_id, '00000000-0000-4000-8000-000000000001') = '00000000-0000-4000-8000-000000000001';
