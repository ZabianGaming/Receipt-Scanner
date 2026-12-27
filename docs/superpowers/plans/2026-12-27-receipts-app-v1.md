# Receipts App v1 Plan (M1 + M2, with retrieval and export)

**Goal:** Scan, review, save, find and export receipts in Atlas's Receipts tab.

**Spec:** `docs/superpowers/specs/2026-12-27-receipts-in-atlas-design.md` (approved by the owner 2026-12-27), extending `docs/handoff.md`.

**Architecture:** `apps/api` is one Worker that serves the page files and the private API under `/receipts/`. `apps/web` is the app. Everything it does without a connection goes through IndexedDB first.

## Global constraints

- Every `/receipts/api/*` route verifies the Access token and the owner itself. No token 401, other person or service token 403, missing setting 503.
- Receipt images and text go only to our own Worker. No third-party requests.
- At most 10 ms CPU per request: the Worker never hashes, resizes, zips or parses files.
- The archive copy is stored and exported byte for byte, checked by SHA-256 (ADR 0004).
- OCR never invents values, and never replaces something the owner typed.
- Browser storage names start with `receipts-`. Never clear storage that belongs to Atlas.
- Public repo: no email, tokens, account settings or real receipts.

## Decisions

| Topic | Decision |
|---|---|
| UI | TypeScript and plain DOM, like Atlas's phone app. Small and quick to open (ADR 0005) |
| Look | Atlas's live `/notes.css` and `/icons.svg`, plus a small own stylesheet. Copies in `apps/web/atlas/` are only for local use |
| Files | One table for archive parts, thumbnail and OCR layout. All in R2 under `receipts/{receiptId}/` |
| Saving | Create the record as pending, upload each file, then complete. Every step can be repeated safely |
| Edits | Need the revision they started from. A mismatch returns 409 with the current record |
| Search | Every word must match the text, notes, merchant name or alias, or the amount. FTS5 for text |
| Merchants | Built-in list plus the owner's. A new alias is saved only when the owner ticks it |
| Cloud environments | Production only. `wrangler dev` and the test server cover development with synthetic receipts |

## Tasks

1. **API** (`apps/api`): access, schema, receipts, files, search, merchants, trash, export pages. Tests cover every private route for each kind of refusal.
2. **Images** (`packages/image-processing`, `ocr-core`): separate receipt regions, width-bounded strips, overlapping parts, character size.
3. **App shell** (`apps/web`): pages, storage, sign-in, service worker, list.
4. **Scan:** photo, image, PDF and HEIC input; crop, rotate, several photos per receipt, several receipts per scan; OCR; review; upload queue.
5. **Find and manage:** search, filters, merchants, detail, edit, trash.
6. **Export:** one ZIP with images, CSV and JSON, plus a manifest with hashes (`packages/archive-format`).
7. **Browser tests** in Chromium and WebKit through the real Worker code, then deploy and connect to Atlas.

**Later:** import/restore of an export, profile editor, re-parsing saved receipts, line items, tags.
