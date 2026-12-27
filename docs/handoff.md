# Local-OCR Receipt Manager — Development Handoff

## 1. Project overview

Build a personal, cloud-hosted receipt archive that provides the convenience of a modern receipt-scanning application without surrendering ownership of the receipt images or receipt database.

> **Amendment (2026-12-22, owner decision, ADR 0004):** the archive stores a cropped, resized grayscale JPEG of each receipt (about 1100 px across the receipt, roughly 300 DPI) instead of the uploaded original. The original is used on the device for OCR and then discarded. "Original" requirements below are amended in place to refer to this **archive copy**, which is stored and exported byte-for-byte and verified by SHA-256.

The primary client will be a mobile-first web application installed on an iPhone home screen as a Progressive Web App (PWA). It must also work well in a desktop browser. The application should be usable by a household, including multiple authorized family members sharing a receipt library.

The application is an archive first, not a rewards platform, budgeting app, or accounting system. Its primary purpose is to make it fast to capture a receipt and easy to retrieve it months or years later, whether the user remembers the purchase date, merchant, purchased item, or approximate amount.

Use Fetch's receipt organization and ease of browsing as functional inspiration, not as a visual design to reproduce. Create an original interface.

> **Amendment (2026-12-27, owner decision):** this is a single-owner tool that appears as a tab in the owner's Atlas app. Household, membership, role and invitation requirements below no longer apply; only the owner's email may sign in. See `superpowers/specs/2026-12-27-receipts-in-atlas-design.md`.

### Core goals

- Scan approximately 1–2 receipts per day using an iPhone camera.
- Recognize receipt text locally on the device using open-source OCR, with no paid recognition API, token consumption, cloud AI dependency, or home computer.
- Automatically identify the merchant, purchase date, and total whenever possible.
- Learn and improve recognition of repeat merchants using configurable merchant-specific profiles.
- Provide fast chronological browsing, merchant filtering, search, and sorting.
- Store a readable archive copy of each receipt (cropped, resized, grayscale JPEG; ADR 0004) instead of the uploaded original, and never overwrite or recompress the stored copy.
- Keep the complete receipt archive and its metadata portable, independently backed up, and restorable.
- Prefer inexpensive managed cloud services without a dedicated server or always-on PC.
- Design the technology stack around replaceable components, avoiding coupling to a particular OCR engine, database, storage service, or frontend framework wherever practical.

### Non-goals for the initial release

- Rewards, points, cashback, advertising, or partnerships with retailers.
- Bank connections, comprehensive bookkeeping, tax preparation, or budgeting.
- Mandatory generative AI or external OCR services.
- Perfect parsing of every retailer's line items.
- A native iOS application as a prerequisite.
- Building a general-purpose document management system.

## 2. Recommended initial technology stack

These are initial implementation choices, not permanent dependencies. Validate current platform compatibility and service limits before committing to a dependency or hosting configuration.

| Layer | Initial choice | Rationale |
|---|---|---|
| Web UI | React, TypeScript, Vite | Lightweight mobile-first static PWA |
| Hosting | Cloudflare Pages or Workers static assets | Managed HTTPS frontend; no home server |
| API | Cloudflare Workers, TypeScript | Small authenticated API and orchestration |
| OCR | **Tesseract.js** | Established browser-based OCR using WebAssembly |
| Future OCR | PaddleOCR-compatible browser SDK / ONNX Runtime Web | Candidate alternative after benchmarking on iOS |
| Image preparation | Browser Canvas; optionally OpenCV.js | Crop, straighten, and enhance receipt images locally |
| Parser | Custom pure TypeScript modules | No AI API; testable, re-runnable merchant logic |
| Database | Cloudflare D1 (SQLite-compatible) | Initial default for metadata and search |
| Object storage | Private Cloudflare R2 bucket | Archive copies (ADR 0004), thumbnails |
| Authentication | Managed authentication (evaluate Cloudflare Access or Supabase Auth) | Avoid building insecure password handling |
| Device persistence | IndexedDB | Local capture drafts and offline upload queue |
| Testing | Vitest, Playwright, real iPhone testing | Unit, integration, browser and device validation |

Supabase Postgres and/or Storage are acceptable alternatives if their benefits justify the additional service. Do not require both Cloudflare D1 and Supabase for the initial version. Prefer D1 + R2 unless a concrete authentication, database, or operational limitation warrants a different choice.

### Hard architectural constraints

- OCR is performed on the client device, not in a Cloudflare Worker.
- No paid or external AI provider is needed for the normal workflow; no remote receipt recognition fallback by default.
- Cloudflare hosts and synchronizes the archive, but does not have to perform heavy image recognition.
- Receipt images and OCR text must never be sent to third-party analytics, model APIs, or telemetry.
- The PWA must support the latest relevant iOS Safari / home-screen web app behavior and common desktop browsers.
- Retain each archive copy byte-for-byte once created. The uploaded original is not kept (ADR 0004); the user keeps the full photo or scan in their own Photos library or scan folder if they want it.

## 3. System design and modularity

```mermaid
flowchart TD
  A[Mobile or desktop PWA] --> B[Capture and local draft]
  B --> C[Image preprocessing]
  C --> D[OCR engine interface]
  D --> E[Tesseract.js adapter]
  D -. future .-> F[Alternative local OCR adapter]
  E --> G[Normalized OCR document]
  F --> G
  G --> H[Generic parser and merchant profiles]
  H --> I[Validate and review]
  I --> J[Offline sync queue]
  J --> K[Authenticated Worker API]
  K --> L[Receipt repository interface]
  K --> M[Object storage interface]
  L --> N[D1]
  M --> O[Private R2]
```

### Suggested source layout

```text
apps/
  web/                     # PWA, UI, camera, review, search
  api/                     # Worker API and authentication
packages/
  domain/                  # Portable types, validation, invariants
  ocr-core/                # OCR engine contract and registry
  ocr-tesseract/           # Initial engine adapter
  image-processing/        # Browser preprocessing abstractions
  receipt-parser/          # Generic text/layout parsing
  merchant-profiles/       # Rules, identification, aliases
  persistence/             # Repository/storage interfaces
  persistence-d1/          # D1 implementation
  storage-r2/              # R2 implementation
  archive-format/          # Export/import format and validation
  fixtures/                # Synthetic or consented redacted receipt samples
```

Keep platform-specific APIs at the edges. Shared types, parsing and profile rules should not import React, browser DOM APIs, Cloudflare bindings, or an OCR engine implementation. API routes should call domain services rather than directly querying storage throughout the codebase.

Use a small, documented set of interfaces for service boundaries; do not introduce excessive abstraction or make every UI component replaceable.

### OCR engine management

Provide a registry of available OCR adapters with a common interface. Example contract (illustrative, not necessarily final):

```ts
interface OcrEngine {
  readonly id: string;
  readonly version: string;
  readonly capabilities: Readonly<{
    languages: string[];
    layout: boolean;
    wordConfidence: boolean;
  }>;
  initialize(options: OcrOptions): Promise<void>;
  recognize(
    input: PreparedReceiptImage,
    options: { signal?: AbortSignal; onProgress?: (p: OcrProgress) => void }
  ): Promise<NormalizedOcrDocument>;
  dispose(): Promise<void>;
}
```

The normalized OCR result should contain plain text, lines and words with optional bounding boxes and confidence values, image dimensions, page order, engine/model version, language, duration, and warnings. Define a consistent coordinate system and allow absent confidence/layout fields. Raw confidence from different engines is not directly comparable.

- Ship Tesseract.js as the only required adapter in v1.
- Initialize lazily, keep OCR off the main UI thread, load only needed languages, and reuse a worker for sequential scans.
- Pin and serve compatible worker, WASM, and language resources from the app's own origin where practical; cache versioned resources for offline scanning after initial setup.
- Allow selection of installed engines in Settings, display available languages/status, and support a controlled reprocessing operation.
- Keep a future PaddleOCR adapter independent of Tesseract and the parser. It must run locally and be validated on actual target devices before inclusion.
- Handle cancellation, initialization errors, memory pressure, worker termination, and incompatible devices. Disposing or switching engines must never delete draft images or stored receipts.
- If OCR fails, allow the user to enter receipt information manually and still save the archive copy.

## 4. Capture and processing workflow

Design for a one-handed, low-friction workflow:

1. Open the PWA and tap **Scan**.
2. Photograph a receipt using a browser camera/file input (use a rear-camera hint where supported), or choose an image from Photos/Files.
3. Save the received original to a local draft before processing. Show a preview.
4. Offer automatic crop where reliable (a padded rectangle; never warp the content); allow manual crop/rotation adjustment. Run OCR on the full-resolution original, then create the archive copy from it (ADR 0004).
5. Optionally improve contrast, grayscale, sharpen, and reduce noise. Avoid destructive changes or aggressive scaling that erases small characters.
6. Run Tesseract locally; show stage-specific progress and a cancel option. Use bounded image dimensions and tiling/overlap for very long receipts if needed, with deduplication at page/tile boundaries.
7. Identify the merchant, apply the relevant merchant recognition profile, and parse transaction metadata.
8. Present a compact review screen with editable fields (merchant, date, total; additional fields expandable). Highlight uncertain or inconsistent values with clear reasons.
9. Tap **Save receipt**. If connected, upload the archive copy and metadata; otherwise retain a pending draft in IndexedDB and sync when possible.
10. Return to the receipt archive with the newly saved record visible. Show an explicit status for pending sync, synced, and failed uploads.

Support multiple photos belonging to the same receipt, ordered as pages, without treating each photo as a separate purchase. Include controls to retake/delete a draft page and add another page. Single-image scanning is the first implementation milestone; multi-page capture is important for long receipts.

Accept JPEG and PNG initially, and investigate WebP, HEIC/HEIF and PDF support. Feature-detect decoding, report unsupported formats clearly, and keep the received file in the local draft until the archive copy is saved. PDF import may require a local PDF rendering adapter and is a follow-on feature. Desktop file upload receives the same processing workflow.

Do not depend on iOS background synchronization or background execution. Retry queued uploads when the app becomes active, comes online, or the user requests it. Local storage can be evicted by the OS; communicate that an unsynced draft is not a durable cloud backup.

## 5. Merchant recognition profiles (core feature)

This is a primary differentiator. Generic OCR reads characters, but knowing receipt conventions for a recurring vendor helps identify and interpret the correct information.

### Merchant identity and normalization

Maintain canonical merchant records rather than storing an unrelated merchant string on every receipt.

Example: "THE HOME DEPOT", "HOME DEPOT #0117", and "HOMEDEPOT.COM" should normally match **Home Depot**, while the store number/address/channel remain separate properties. The raw detected string must remain available.

Support:

- Canonical name, aliases, optional user-supplied logo/icon, and merchant category.
- Normalized comparisons: case, punctuation, whitespace, common OCR character substitutions where appropriate.
- Weighted signals such as receipt header, known domain, store ID pattern, distinctive phrases and address patterns.
- Exact and fuzzy alias matching with conservative thresholds and ambiguity handling.
- Exclusion patterns so a merchant mentioned in a coupon, payment processor or footer is not incorrectly treated as the merchant.
- A generic unknown-merchant parser when no profile is a strong match.
- Manual merchant selection, creating a merchant, and safely merging duplicates.
- Search by canonical name and aliases, so the display name remains consistent even if a receipt's header differs.

### Profile design

A recognition profile is a versioned set of declarative rules linked to a canonical merchant; it may support layout/receipt variants (in-store, online, return, different regions).

Illustrative JSON (not a verified retailer receipt template):

```json
{
  "id": "home-depot-default",
  "merchantKey": "home-depot",
  "version": 1,
  "identity": {
    "aliases": ["HOME DEPOT", "THE HOME DEPOT", "HOMEDEPOT.COM"],
    "headerWeight": 3,
    "excludeContexts": ["coupon", "advertisement"]
  },
  "fields": {
    "date": { "preferRegions": ["header", "transaction"], "formats": ["MM/DD/YYYY", "MM/DD/YY"] },
    "total": {
      "positiveLabels": ["TOTAL", "TOTAL SALE", "GRAND TOTAL"],
      "excludeLabels": ["SUBTOTAL", "TOTAL SAVINGS", "CHANGE"],
      "preferRegions": ["summary"],
      "allowNegative": true
    },
    "storeNumber": { "labels": ["STORE", "STORE #"] }
  }
}
```

Provide initial profiles for common merchants relevant to the household, such as Home Depot, Walmart, Costco, Publix, Target, Lowe's, Amazon and grocery/gas stations. Profile rules should be based on real, permissioned samples rather than assumed formats. Do not hard-code one layout per company.

Profiles can define field label aliases, positional constraints (top/bottom of receipt, neighbor lines), date formats, store/transaction identifiers, money formats, line-item regions, discount/refund handling, and validation rules. Keep the schema bounded and validate imported rules; avoid arbitrary executable JavaScript or unsafe regex execution.

### Learning from corrections

Initially implement deterministic, user-confirmed learning rather than machine learning.

- When the user corrects an unknown merchant, optionally propose adding the exact detected header as an alias to the selected merchant.
- When a receipt field is corrected, retain the reason, old/new value and the related OCR candidate in processing history. Only promote a suggested rule or alias after user approval.
- In Settings > Merchant Profiles, allow users to view, add, disable, edit, export and import rules and aliases.
- Seed profiles and household-specific overrides must be separate, so app upgrades don't overwrite custom rules.
- Avoid learning from one ambiguous occurrence; broad patterns must not silently become global rules.
- Re-run a saved OCR result against newer parser/profile versions without re-running OCR. Present a diff and require approval before changing confirmed fields.
- A correction must not retroactively alter other receipts without explicit reprocessing/confirmation.
- Keep rule version, match score, and provenance for each recognition attempt.

### Generic receipt parser and confidence

Separate OCR from interpretation. The parser should first assemble structured lines and generate candidates for merchant, date, money fields, and optional line items; then apply profile-specific priorities and validate.

- Prefer the transaction date over printed return deadlines, promotions, membership expiration and print/reprint dates.
- Distinguish transaction date from upload/scan date. Store purchase date as a date-only value plus optional local time rather than shifting it through UTC.
- Match whole-word total labels and avoid confusing tax, subtotal, savings, cash tendered, balance, or change with the total.
- Distinguish refunds/returns and negative totals from purchases. Preserve currency; do not silently combine currencies.
- Use integer minor currency units (e.g., cents for USD) to avoid floating-point rounding errors.
- Reconcile subtotal, discounts, tax, tips, other fees and total when available; show warnings, not automatic rejection, when a receipt doesn't follow the expected equation.
- Record per-field evidence, candidates, and confidence based on OCR quality, matching rules, plausibility and ambiguity.
- Leave uncertain fields unknown or show suggested values. Never invent data. User-confirmed metadata supersedes parser guesses.
- Treat line-item parsing and related categorization as best-effort. Preserve full raw text for search even if item parsing is imperfect.

## 6. Interface and receipt retrieval

### Main archive

The default landing screen should be a receipt timeline:

- Group by purchase year/month (optionally day within month); newest first by default.
- Each row shows merchant icon/initial, canonical merchant name, purchase date, amount, and optional thumbnail.
- Provide quick year/month navigation, date-range filters, and visible receipt counts.
- Distinguish unknown purchase dates in an explicit group; do not masquerade the scan date as purchase date.
- Preserve list scroll position and active filters when returning from receipt detail.
- Use paginated/virtualized lists and lazy thumbnails. Do not download every archive image when browsing.

### Merchant browsing

Provide a dedicated **Merchants** screen showing recognized vendors, receipt counts and optional last purchase date. Selecting Home Depot, for example, opens every Home Depot receipt across all dates and locations unless a date filter is active.

Merchant filtering must combine with date ranges, amount ranges, search, tags, and sort order. Provide editable merchant records and merges without losing associated receipts.

### Search and sorting

Make search accessible from the main archive, with a simple search bar and filter sheet.

- Search canonical merchant names and aliases.
- Search raw OCR text, recognized item names, product/SKU codes, tags, and notes.
- Use structured filters for merchant, specific day/month/year, arbitrary purchase-date range, amount range, document type, upload date, and review status.
- Support newest/oldest purchase date, newest/oldest scan date, amount high-to-low/low-to-high, merchant A–Z/Z–A.
- Apply filters together with stable sorting, deterministic tie-breaking (receipt ID), and pagination.
- Keep filters visible as chips and allow one-tap clearing.
- Clearly label date filters, missing amounts/dates, and empty results.
- Highlight matching text where feasible and allow tapping a receipt to inspect its archive copy.

### Receipt detail

- Display merchant, purchase date, total, receipt type, optional store address/number, taxes, payment method (non-sensitive summary), tags and notes.
- Show receipt images with zoom/pan, page navigation and an option to download the archive copy.
- Toggle the archive copy vs an enhanced (contrast) view.
- Provide edit, reprocess, archive/delete, and restore actions. Confirm destructive actions.
- Show parsed line items when available and expandable raw OCR text.
- Avoid unnecessarily exposing payment identifiers. Never collect full card numbers as structured fields.

### Settings

OCR engine/language, profile manager, household members, sync status, export/import, backup/restore guidance, appearance and theme. Initial navigation can be Receipts / Merchants / Scan / Settings. Use an original, clean, accessible UI with large touch targets, safe-area padding, clear error messages, light/dark support, and minimal steps.

## 7. Data model

Use stable UUIDs, UTC timestamps for system events, explicit nullable fields for unknown values, versioned migrations and household-scoped indexes. Suggested logical entities:

| Entity | Essential data |
|---|---|
| households | id, name, timestamps |
| users / memberships | external auth subject, household ID, role |
| merchants | household ID, canonical name, normalized key, optional logo, category |
| merchant_aliases | merchant ID, raw and normalized alias, provenance, status |
| merchant_profiles | merchant ID, profile key, version, validated rules JSON, enabled status |
| receipts | household ID, merchant ID nullable, raw merchant text, purchase date/time, currency, subtotal/tax/discount/tip/total, receipt type, store ID/address, transaction ID, notes, review/sync status, created/updated timestamps, submitted-by user, revision |
| receipt_files | receipt ID, page index, kind (archive/thumbnail), object key, SHA-256, MIME type, byte count, width/height, crop box, source file SHA-256, original filename |
| ocr_runs | receipt/page IDs, engine ID/version, model/language, normalized output, duration, status, created timestamp |
| parse_runs | receipt ID, OCR run IDs, parser/profile versions, candidates/confidence/evidence, status |
| receipt_items | receipt ID, row order, item description, OCR raw text, quantity, unit price, line amount, currency optional |
| tags / receipt_tags | household ID, label, many-to-many receipt mapping |
| receipt_history | receipt ID, actor, operation, previous/new values, timestamp |

Keep raw OCR output in D1 if reasonably sized; large layout/debug artifacts may be stored privately in R2 and referenced by key. Searchable plain text must remain indexed/retrievable. Determine an appropriate search strategy for the chosen DB (for D1, verify FTS5 and migration compatibility; otherwise use indexed normalized fields and a bounded text-search implementation). Avoid downloading the entire library for client-side filtering.

Create composite indexes for household + purchase date, household + merchant + purchase date, household + updated/scan date, household + total, and file hashes. Ensure receipt queries are tenant-scoped on the server, not merely filtered by the client.

## 8. Cloud API, upload, sync and storage

Design versioned endpoints or equivalent typed RPC for:

- Authentication/session identity and household membership.
- Paginated receipt list/search, receipt detail and CRUD.
- Initiate/complete receipt uploads with idempotency keys.
- Authorized archive-copy/thumbnail retrieval.
- Merchants, aliases, profiles, merges and tags.
- Reprocessing metadata and review changes.
- Archive export/import and restore validation.

Use private object storage; never expose unrestricted public receipt URLs. Workers may proxy small uploads or issue short-lived scoped upload/download URLs with server-side checks. Verify object size, type, hash and ownership before committing metadata. Bound upload size and process one page or bounded chunk at a time. Do not embed secrets in the PWA.

Suggested object keys: `households/{householdId}/receipts/{receiptId}/archive/{fileId}.jpg` and corresponding preview/thumbnail paths. Storage keys are stable identities independent of merchant/date edits; friendly names and year/month paths are generated on export.

Handle partial uploads explicitly: create a pending record, upload/verifiably complete files, then finalize. Object storage and DB operations are not one atomic transaction; implement idempotent retries, reconciliation, and cleanup of abandoned uploads after a safe grace period. Preserve valid files during failures. Each draft has a client-generated UUID reused during retries.

Use the SHA-256 of the received source file (computed on the device before it is discarded) to flag exact duplicates within a household; optionally add a perceptual hash and merchant/date/amount similarity to warn about repeated photographs. Similarity is advisory, not automatic deletion. Support re-upload and legitimate repeated purchases.

For shared use, avoid silent last-write-wins overwrites: use a revision/optimistic concurrency check and a conflict review when another device has modified a receipt. Maintain local retry status; distinguish local capture, archive copy uploaded, committed metadata, and complete sync.

## 9. Data ownership and export (non-negotiable)

A usable archive must survive the application's discontinuation and be able to migrate to another host.

- Preserve each archive copy as immutable bytes; generate thumbnails separately.
- Export a single receipt or a filtered selection as archive image files.
- Export the entire household library with all archive images, receipt metadata, raw OCR text, line items, merchant aliases/profiles, tags, notes, and processing versions.
- Provide readable CSV files for standard receipt and item tables plus versioned JSON/JSONL as the canonical portable archive. Offer a database-native SQL dump as an administrative operation if supported, but never require one to restore.
- Include manifest with format version, export timestamp, receipt/file IDs, relative paths, hashes, MIME types and record counts.
- Document import format. Restore must validate hashes/references, offer dry-run summary, handle conflicts and duplicates, and never overwrite existing confirmed data without permission.
- For large archives use streamed or segmented downloads, with resumable exports and no attempt to hold the whole dataset in iPhone memory. Verify that export implementation fits Workers resource limits.
- Support easy download to local storage or another backup provider such as pCloud, without making any provider mandatory. Backups must include database plus archive images, not merely screenshots or CSV.

Example exported structure:

```text
receipts-export/
  manifest.json
  receipts.csv
  items.csv
  archive.jsonl
  merchants.json
  profiles.json
  ocr/
    receipt-id.json
  images/
    2026/
      12 - December/
        2026-12-12 - Home Depot - USD 87.52 - short-id - p01.jpg
    unknown-date/
  previews/                  # Optional derived files
```

Use sanitized filenames and stable IDs to avoid collisions. Even if merchant or date metadata changes, the manifest must map the exact archive files to their records.

Document data deletion, retention and recovery behavior. Favor a recoverable trash/soft-delete period before permanent deletion of archive copies and thumbnails; clearly distinguish soft delete from permanent removal and from backups already exported.

## 10. Security, privacy and PWA behavior

- Require authentication for every private API route and object access. Disable public sign-up by default; invite only authorized household members.
- Verify authentication assertions server-side, enforce household membership and roles, and test cross-household isolation.
- Use HTTPS, secure session handling, appropriate CSRF protection when using cookies, strict CORS, sensible CSP, input validation, rate limits and upload size limits.
- Keep credentials and service tokens in managed secrets, not Git, frontend bundles or logs.
- Do not log full receipt contents, raw images, or payment data. Avoid third-party trackers and external logo requests that reveal purchase activity.
- Cache static assets and pinned OCR models deliberately; do not indiscriminately cache authenticated API responses or receipt images in a service worker.
- Provide a documented sign-out/device cleanup policy for synced cached data and unsynced drafts (warn before discarding pending captures).
- Installability: HTTPS manifest, standalone display, correctly sized app icons, iOS-compatible home-screen behavior, safe areas and service-worker update handling.
- Explain initial internet requirements and offline readiness; local models may need to download on first use. Test reconnect/restart behavior instead of assuming browser background APIs are reliable.
- Perform real-device validation: iPhone camera permissions, orientation/EXIF, large images, long receipts, memory, offline use, home-screen launch, and uploads after network interruption.

## 11. Hosting and sustainability

At 1–2 receipts per day, annual volume is roughly 365–730. At a planning assumption of 2 MB per original image and one image per receipt, original storage would grow by 0.73–1.46 GB/year. With archive copies instead of originals (ADR 0004, about 0.3–0.7 MB each), storage grows by roughly 0.1–0.5 GB/year, excluding multiple pages and backups.

- Design to fit modest managed-service quotas; do not promise perpetual free hosting.
- OCR has no per-scan API charge since computation happens on the user's device.
- Confirm current hosting free tiers, request/storage limits, billing requirements and costs during implementation. Provide a cost checklist before deployment.
- Store model assets statically and cache them efficiently. Avoid unnecessary API polling, image downloads, or server-side processing.
- Include storage usage and pending sync diagnostics in Settings.
- Use migrations, environment validation, local development instructions (including Windows 11), test fixtures, and reproducible deployments. Provide separate development and production environments so test changes cannot touch family receipts.
- Document what must be backed up, how to recover databases and objects, and how to switch providers.

## 12. Implementation phases

### Phase 0 — feasibility prototype

Build a minimal local browser OCR test harness. Run Tesseract.js against 30–50 varied, consented/redacted or synthetic receipts, including faded thermal paper, angled shots, long grocery receipts and returns. Measure exact merchant/date/total accuracy, OCR duration, memory behavior and first-run startup on an actual iPhone.

Record failures by stage (capture, preprocessing, OCR, parser, profile). Evaluate preprocessing strategies before changing the OCR engine. Store no real receipt fixtures in public repositories. Deliver an evidence-based recommendation and realistic performance targets; do not block all development on achieving perfect OCR.

### Phase 1 — end-to-end MVP

- PWA shell, authentication and private household library.
- Camera/file import, archive copy (ADR 0004), Tesseract adapter, basic preprocessing.
- Generic merchant/date/total parsing and editable review.
- D1 repository, R2 storage and reliable upload/finalization.
- Chronological archive, date/month picker, merchant search/filter and sort options.
- Receipt detail and archive-copy download; basic merchant alias management.
- Full machine-readable export of metadata with archive images and documented import validation.

### Phase 2 — merchant intelligence and reliability

- Versioned recognition profiles and supplied profiles tested against real formats.
- Correction-driven alias suggestions, merchant merges and reproducible reprocessing.
- Multi-photo receipts, robust offline queue, conflict handling and retry/recovery tests.
- Raw OCR text and optional line-item search, extended filters and batch operations.
- Complete restoration workflow with round-trip tests.

### Phase 3 — refinements

- Alternative local PaddleOCR-compatible adapter and benchmark harness; retain Tesseract as a selectable engine.
- Automatic cropping improvements, long-receipt stitching, PDF import and advanced receipt type detection.
- Optional household spending summaries and stronger line-item parsing if useful, without compromising the archive-first design.
- Optional automation for independent backups; preserve manual complete export regardless.

## 13. Acceptance criteria and testing

The development agent should demonstrate the following with repeatable tests and a real-device checklist:

| Use case | Required result |
|---|---|
| Scan with Tesseract | Local OCR works with no third-party recognition service or API key. |
| Offline capture | After assets are cached, capture/review works offline and draft survives reload under normal storage conditions. Unsynced status remains visible. |
| Archive copy preservation | SHA-256 of the stored archive copy matches the downloaded/exported copy byte-for-byte; every printed line of the receipt is readable in the copy. |
| Receipt review | User can change merchant, date, and total; confirmed edits persist. |
| Merchant grouping | Variants of a Home Depot header match one canonical merchant; unrelated merchant names do not. |
| Merchant search | Searching Home Depot returns its receipts across all months, including past aliases. |
| Date navigation | User can locate a specific year/month/day using purchase date, not scan date. |
| Combined filtering | Merchant + date range + amount range + sorting produce stable, correctly scoped results. |
| Unknown data | Unrecognized date or total remains unknown and can be manually filled. |
| Profiles | A user-approved alias improves recognition on later scans; invalid profiles are rejected; edits retain history. |
| Reprocessing | Switching an OCR adapter or parser version doesn't discard archive copies, history, or confirmed values. |
| Retry | Interrupted upload resumes/retries without duplicate committed receipts or invisible file loss. |
| Household sharing | Authorized users see their shared archive; other households and unauthenticated requests cannot access it. |
| Portability | Export then import into a fresh instance restores receipts, merchants, profiles and byte-identical archive files. |
| Device usability | Safari and installed iOS PWA can capture, review, save and open images without unusable layout or unhandled errors. |

Test date ambiguities, duplicate photos, legitimate repeated purchases, missing totals, subtotal/savings/change labels, negative refunds, multiple dates, OCR digit confusion, profile ambiguity, long receipts, multiple currencies, zero totals, network dropouts, session expiration, access-control bypass attempts, and large export jobs. Benchmark performance separately from accuracy and report the device and test dataset used.

## 14. Development agent instructions / deliverables

1. Review the brief and identify any platform-specific constraints before writing the full application. Confirm the chosen Tesseract.js version and browser assets, Cloudflare runtime limits, authentication and D1/R2 functionality against current documentation.
2. Start with the feasibility prototype and reusable domain contracts; avoid building an elaborate frontend while recognition accuracy is unknown.
3. Produce an architecture decision log explaining trade-offs, especially authentication, DB selection, file preservation, search, local storage and offline lifecycle.
4. Implement iteratively, with a working vertical slice from capture to retrieval early. Use mock/synthetic data until production storage and access control are validated.
5. Supply the source code, README, setup instructions, Cloudflare deployment/config examples, database migrations, environment variable template, test suite, merchant rule documentation, security notes, export format spec and restore procedure.
6. Include a simple method to add another OCR adapter and, later, alternate database/storage implementations without changing the application domain model.
7. Do not claim functionality has been tested on iOS or an actual production deployment unless it has. Identify remaining blockers and decisions explicitly.

### Suggested upstream projects and references

- [Tesseract.js](https://github.com/naptha/tesseract.js)
- [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) — evaluate local browser-compatible options when adding a second engine.
- [ONNX Runtime Web](https://onnxruntime.ai/docs/tutorials/web/)
- [OpenCV.js](https://docs.opencv.org/4.x/d5/d10/tutorial_js_root.html)
- [Cloudflare Workers](https://developers.cloudflare.com/workers/)
- [Cloudflare D1](https://developers.cloudflare.com/d1/)
- [Cloudflare R2](https://developers.cloudflare.com/r2/)
- [Supabase](https://supabase.com/docs)
- [MDN Progressive Web Apps](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps)

Use upstream projects as dependencies or implementation references only after checking current licensing, compatibility and maintenance. Do not depend on Receipt Scanner's paid AI pipeline or any unavailable repository. This specification describes the proposed design, rather than an already validated implementation.

**Definition of success:** A receipt scanned today on an iPhone can be retrieved years later by merchant (including all Home Depot receipts), date or searchable contents, with a readable archive copy and complete database export independently available, with no mandatory OCR API fees or dependence on an always-on household computer.
