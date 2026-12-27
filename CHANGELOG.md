# Changelog

## Unreleased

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
