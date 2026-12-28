-- Phone number and address of the location, as a JSON list, so its next receipt is recognized without a readable name.
-- Null until they are looked up in ocr_text.
ALTER TABLE receipts ADD COLUMN places TEXT;
