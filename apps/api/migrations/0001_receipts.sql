CREATE TABLE merchants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  key TEXT NOT NULL UNIQUE
);

CREATE TABLE merchant_aliases (
  key TEXT PRIMARY KEY,
  alias TEXT NOT NULL,
  merchant_id TEXT NOT NULL REFERENCES merchants(id)
);
CREATE INDEX merchant_aliases_merchant ON merchant_aliases(merchant_id);

-- The file a receipt was cut from. Only its details are kept, never its bytes (ADR 0004).
CREATE TABLE sources (
  id TEXT PRIMARY KEY,
  sha256 TEXT NOT NULL,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL
);
CREATE INDEX sources_sha256 ON sources(sha256);

-- `n` keeps the search index's row numbers stable.
CREATE TABLE receipts (
  n INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'saved')),
  revision INTEGER NOT NULL DEFAULT 1,
  merchant_id TEXT REFERENCES merchants(id),
  merchant_text TEXT NOT NULL DEFAULT '',
  purchase_date TEXT,
  purchase_time TEXT,
  currency TEXT NOT NULL DEFAULT 'USD',
  total_minor INTEGER,
  subtotal_minor INTEGER,
  tax_minor INTEGER,
  store_number TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  ocr_text TEXT NOT NULL DEFAULT '',
  recognition TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX receipts_date ON receipts(purchase_date, id);
CREATE INDEX receipts_merchant ON receipts(merchant_id, purchase_date);
CREATE INDEX receipts_total ON receipts(total_minor);
CREATE INDEX receipts_created ON receipts(created_at);

CREATE TABLE receipt_files (
  id TEXT PRIMARY KEY,
  receipt_id TEXT NOT NULL REFERENCES receipts(id),
  kind TEXT NOT NULL CHECK (kind IN ('archive', 'thumbnail', 'ocr')),
  page INTEGER NOT NULL,
  part INTEGER NOT NULL DEFAULT 0,
  object_key TEXT NOT NULL UNIQUE,
  sha256 TEXT NOT NULL,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  source_id TEXT REFERENCES sources(id),
  source_page INTEGER NOT NULL DEFAULT 0,
  crop TEXT,
  uploaded INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX receipt_files_receipt ON receipt_files(receipt_id, kind, page, part);

CREATE TABLE receipt_history (
  id INTEGER PRIMARY KEY,
  receipt_id TEXT NOT NULL,
  action TEXT NOT NULL,
  changes TEXT NOT NULL DEFAULT '{}',
  at TEXT NOT NULL
);
CREATE INDEX receipt_history_receipt ON receipt_history(receipt_id, id);

CREATE VIRTUAL TABLE receipt_search USING fts5(merchant_text, notes, ocr_text, content='receipts', content_rowid='n', tokenize='unicode61 remove_diacritics 2');

CREATE TRIGGER receipt_search_insert AFTER INSERT ON receipts BEGIN
  INSERT INTO receipt_search(rowid, merchant_text, notes, ocr_text) VALUES (new.n, new.merchant_text, new.notes, new.ocr_text);
END;

CREATE TRIGGER receipt_search_delete AFTER DELETE ON receipts BEGIN
  INSERT INTO receipt_search(receipt_search, rowid, merchant_text, notes, ocr_text) VALUES ('delete', old.n, old.merchant_text, old.notes, old.ocr_text);
END;

CREATE TRIGGER receipt_search_update AFTER UPDATE OF merchant_text, notes, ocr_text ON receipts BEGIN
  INSERT INTO receipt_search(receipt_search, rowid, merchant_text, notes, ocr_text) VALUES ('delete', old.n, old.merchant_text, old.notes, old.ocr_text);
  INSERT INTO receipt_search(rowid, merchant_text, notes, ocr_text) VALUES (new.n, new.merchant_text, new.notes, new.ocr_text);
END;
