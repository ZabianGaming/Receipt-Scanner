# Changelog

## Unreleased

### Fixed

- Several tax lines are added up when they lead to the total, and the tax of a return is read when its decimal point looks like a colon.
- A quantity column in front of the items is no longer part of their names, and a barcode printed below an item is kept as its number. Any tax letter that a receipt explains is left out of the item's name.
- Letters and marks beside the paper are left out of the store's address.
- A long receipt that lies at a slant or curls is straightened along its print before it is read, and the background beside it is left out. Prices used to end up on the line above or below, so that the tax could be taken for the total.
- **Done** no longer leaves a scanned receipt behind when another upload ends at that moment.
- A total that is far below the prices on the receipt is marked to check.
- Ingles is recognized by its slogan when its logo can't be read. Its tax letter B is no longer mistaken for a digit, which hid items, and a quantity above an item isn't given to the heading before it.
- A clearly read date is no longer marked to check only because of where the receipt prints it or because the time is on another line. That time is read too, and so are more ways of writing dates, such as "12-NOV-26" and "Nov 12,2026".
- The name of a new store is accepted without a check when its web address on the receipt spells it the same way. Specks beside the logo are left out of it.
- Sherwin-Williams and about 75 other chains are recognized from the first receipt.
- Costco is recognized when only part of its logo can be read.
- A misread digit in the total is corrected when the card charge is printed twice, also when a pen line hides the subtotal's label.
- A total in a black box is read when the marker line drawn at the exit runs into the box.
- A faded "TOTAL" label is recognized. A total that can't be read is worked out from the subtotal and tax, and marked to check when that amount isn't printed anywhere else.
- A misread date from years ago gives way to another date on the receipt, or is marked to check.
- Bright patches of a carpet beside the paper are no longer read as text or taken for a second receipt. Waiting receipts that seemed to be several are cropped and read again.
- A large logo is no longer lost when the address touches it.
- Returns add up when a minus sign wasn't read. A coupon that a price already includes isn't subtracted twice, and a tax line that only gives a state and percentage is recognized.
- A greeting, an address, a receipt number or illegible text is no longer suggested as the store's name. Addresses with the state written out are read.
- An unreadable price per gallon is worked out from the gallons and total, if it ends in nine tenths of a cent.
- Target's tax letters are left out of its items, and "Pump No. 09" isn't an item.
- Totals and dates printed in white on a black box, as on Costco receipts, are read.
- Dates are read a second time on their own, at another size. Large print below small print, such as the last line of a Costco receipt, used to be garbled, and a 7 could be read as a 1. When no date is found, unclear lines are tried this way too.
- Slanted logos, such as Costco's, are found more reliably.
- When a total can't be read, a card charge that equals subtotal plus tax is used without a warning. A date printed twice but read differently is marked to check.
- A receipt on a speckled or colored surface that is as bright as the paper is found by its lack of color. Only the paper is read, turned upright, so the background is no longer read as text.
- Drafts that were read by an earlier version are read again from their pictures, not only from the text found back then.
- Reading no longer fails with "Importing a module script failed" when the app was updated while it was open. Drafts that failed are read again by themselves.
- A time printed on its own line below the date is read.
- A store name in a large logo is read separately. It can also come from the "Thank you for shopping" line.
- Totals printed as "BALANCE" are recognized. When no total can be read, the card charge is suggested, marked to check. A street without state and ZIP is kept.
- Ingles and eleven other grocery stores are recognized from the first receipt.
- **Take photo** and **Choose files** did nothing on the iPhone. Adding now uses a native file control.
- Tapping a new receipt's picture opens it at once. It used to wait for the full photo and flash white.

### Added

- **Several receipts at once:** choosing several photos makes one receipt of each. They are read in the background and listed under **Review receipts**, each marked **Scanned** or **Needs Review** with what to check. **Done** saves the scanned ones and returns to the list. The others stay under **Not saved yet**. Tapping a receipt opens it, and **Save and next** goes on to the next one that needs review. More photos of one long receipt are added with **Add photo** while reviewing it.
- **Purchase and Return tags:** a receipt can have both, such as an exchange, which counts as what was paid or refunded overall. Its returned and bought items are both listed. Receipts can be filtered by either, and `receipts.csv` has a **Type** column.
- A store can be recognized by its survey website, such as Target's, or by "your local … store". Cumberland Farms and thirteen other gas stations are recognized from the first receipt.
- **Items:** what was bought is read from the receipt, with codes, quantities, weights and discounts, and compared with the subtotal. Prices that are missing or don't add up are read again. Items can be added, corrected and removed, also on saved receipts.
- **Full item names:** a name you give an item is used for that store's shorthand from then on. **Find names** asks a free Cloudflare language model to suggest the others. Only the store and the words of the items are sent.
- **Cleanup on request:** an assistant on the owner's computer compares receipts with their pictures, corrects items and looks products up (`docs/cleanup.md`). It builds a list of products and of what each store's shorthand means, which names the items of new receipts at once. It never replaces the owner's names, and each cleanup can be undone.
- Tap an item on a saved receipt to see when it was bought before and for how much. Search finds full names. The export has `items.csv` and `products.json`.
- Colored pen marks across a receipt no longer hide the print below them.
- **Known locations:** the phone number and address on a saved receipt are remembered with its store, so the next receipt from there is recognized even when the name can't be read. A corrected, merged or deleted receipt is taken into account at once.
- A store can be recognized by its web address on the receipt. The name is then marked to check.
- **Categories:** each store has a usual one, and any receipt can differ. The first choice for a new store is remembered. Add, rename and remove them under **⋯ → Categories**.
- **Fuel:** gallons and price per gallon are read, and trusted only when they multiply to an amount on the receipt. Fuel counts as Gas, and anything else on the receipt as the store's usual category.
- **Spending:** totals by category for a month or year. A category shows its stores and receipts. Gas shows gallons, the average price and the cheapest station.
- **Month and year:** the list can be limited to a month or year, with its total. It can also be filtered by category.
- The store's address is read and saved.
- The export has categories, fuel and addresses.

### Changed

- **Add Receipt** is at the bottom left of the list, within reach of a thumb. The spending icon is larger.
- **Review receipt** is laid out in steps: scan, review, save. The total is beside the picture, every detail is a row that opens its own picker, and doubtful ones are highlighted and counted. Purchase or return is chosen under **Transaction**, and the rest is under **Additional details**.
- Saving a receipt returns to the list.
- Dragging the header, the tabs or the end of a page no longer pulls the whole screen along.
- The header, the tabs and the review buttons stay in place while the page scrolls or the keyboard is open.
- Cropping, removing a picture and discarding a receipt moved to **⋯**.
- Merchants moved to **⋯ → Merchants**.
- Drafts that were read by an earlier version are filled in again, except for typed values.

- **+** and **Add picture** open the phone's own menu (photo library, camera, files) directly.
- A store number after the name, such as "RaceWay 0947", goes in **Store number**, so every location of a chain is one merchant. Stray marks before the name are dropped.
- RaceWay and eight other gas station chains are recognized from the first receipt.

### Receipts app v1

- **Scan and import:** camera, photos, scans, PDFs and HEIC. Automatic crop, manual crop and rotation, several pictures per receipt, and splitting one scan into several receipts.
- **Read and check:** text is read on the device. Doubtful values say why, typed values are never overwritten, and possible duplicates are pointed out.
- **Save:** works offline. Receipts wait on the device and upload when possible, with every file checked by SHA-256.
- **Find:** month timeline, search across store, text, notes and amount, filters and sorting.
- **Manage:** edit with conflict handling, merchants with remembered names and merging, trash with restore.
- **Export:** one ZIP with all pictures, tables and complete records.
- `@receipts/api`: Worker with owner-only access, D1 schema with text search, private R2 storage.
- Docs: ADR 0005, `docs/deployment.md`, `docs/security.md`.

### Planning

- Atlas handoff (`docs/atlas-handoff.md`): ordered steps and a tested Worker patch for the Atlas repo.
- Design for Receipts as a tab in Atlas, with its own Worker, database and photo bucket; scope narrowed to a single owner (`docs/superpowers/specs/2026-12-27-receipts-in-atlas-design.md`, awaiting approval).
- Long receipts planned for M2: width-bounded strip decode, archive copies split into parts, a too-small warning and multi-photo section capture (moved from M6).
- OCR lab: measures median character size per receipt as captured and in the archive copy, with provisional readability bands.
- Archive stores a cropped, resized grayscale JPEG instead of the uploaded original (ADR 0004); spec, roadmap and ADR 0003 updated.
- `@receipts/image-processing`: receipt bounds detection, padded crop, width-based archive sizing and a browser archive-copy encoder.
- OCR lab: "Also test the archive copy" reads the copy again and reports accuracy, size and field agreement against the original; "View copy" link per result.
- Roadmap: PDF and HEIC import moved from M7 to M2; multi-receipt splitting for flatbed scans added to M2, with source files stored separately from the receipts cut from them. Device checklist gains planned M2 upload checks.

### M0 — foundation and OCR feasibility

- Monorepo scaffold (pnpm, TypeScript 7, Vitest, Playwright) with import-boundary and private-fixture guards.
- `@receipts/domain`: integer-minor-unit money, date-only purchase dates, SHA-256, normalized OCR document types.
- `@receipts/ocr-core`: OCR engine contract, registry and document validation.
- `@receipts/receipt-parser`: line regions, date/total/subtotal/tax/store-number candidates, reconciliation warnings, refunds and explicit currencies.
- `@receipts/merchant-profiles`: merchant normalization, conservative exact/fuzzy matching with exclusion contexts, safe declarative profile schema.
- `@receipts/image-processing`: grayscale, contrast stretch, Otsu, bounded decoding.
- `@receipts/ocr-tesseract`: Tesseract.js 7 adapter with self-hosted worker, WASM and model.
- `@receipts/fixtures`, `@receipts/ocr-eval`: 16 synthetic receipts, labels and accuracy scoring by stage.
- `apps/ocr-lab`: on-device OCR lab with variant comparison and JSON export; desktop baseline recorded.
- ADRs 0001–0003, Phase 0 report (desktop part), device checklist.
