-- What the shorthand of different stores refers to. Filled by the cleanup (ADR 0007). `key` is the name in lower case.
CREATE TABLE products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  key TEXT NOT NULL UNIQUE,
  brand TEXT NOT NULL DEFAULT '',
  size TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT '',
  -- Where it was looked up.
  source TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

ALTER TABLE item_names ADD COLUMN product_id TEXT REFERENCES products(id);
-- Set when the cleanup gave the name. A name with neither this nor `suggested` came from the owner.
ALTER TABLE item_names ADD COLUMN researched INTEGER NOT NULL DEFAULT 0;
CREATE INDEX item_names_product ON item_names(product_id);

-- When the items were last compared with the picture.
ALTER TABLE receipts ADD COLUMN items_checked_at TEXT;

-- What each cleanup changed, as JSON, so that it can be undone.
CREATE TABLE cleanups (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  changes TEXT NOT NULL,
  undone_at TEXT
);
