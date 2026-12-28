-- What was bought. `item_key` is the store's code, or else its shorthand, and says which lines are the same product.
CREATE TABLE receipt_items (
  receipt_id TEXT NOT NULL REFERENCES receipts(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  item_key TEXT NOT NULL,
  text TEXT NOT NULL,
  code TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  suggested INTEGER NOT NULL DEFAULT 0,
  quantity_milli INTEGER NOT NULL DEFAULT 1000,
  unit TEXT NOT NULL DEFAULT '',
  minor INTEGER,
  PRIMARY KEY (receipt_id, position)
) WITHOUT ROWID;
CREATE INDEX receipt_items_key ON receipt_items(item_key);

-- The full name of each store's shorthand. Suggested ones came from a language model and were not confirmed.
CREATE TABLE item_names (
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  item_key TEXT NOT NULL,
  name TEXT NOT NULL,
  suggested INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (merchant_id, item_key)
) WITHOUT ROWID;
