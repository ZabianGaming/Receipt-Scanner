-- What a receipt records: a purchase, a return, or an exchange, which is both. Until now, only a negative total told.
ALTER TABLE receipts ADD COLUMN kind TEXT NOT NULL DEFAULT 'purchase' CHECK (kind IN ('purchase', 'return', 'both'));
UPDATE receipts SET kind = 'return' WHERE total_minor < 0;
