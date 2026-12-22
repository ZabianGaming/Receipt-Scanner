# M0 — Foundation & OCR Feasibility Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the pure TypeScript core (domain types, OCR contract, generic parser, merchant matching), a Tesseract.js adapter, and a browser OCR lab that measures merchant/date/total accuracy and timing on desktop and iPhone, ending in an evidence-based feasibility report.

**Architecture:** pnpm monorepo. Pure packages (`domain`, `ocr-core`, `receipt-parser`, `merchant-profiles`, `ocr-eval`, `fixtures`) have no DOM, React, Cloudflare or OCR-engine imports and are unit-tested in Node. Platform code sits at the edges: `ocr-tesseract` (engine adapter), `image-processing` (pure pixel ops + one browser decode module), and `apps/ocr-lab` (a plain Vite + TS page, no framework, served over HTTPS on the LAN so an iPhone can run it).

**Tech Stack:** Node 22, pnpm 10, TypeScript (strict), Vitest, Vite, Playwright (Chromium + WebKit), Tesseract.js (latest stable major, pinned exactly; verify in Task 1), `@tesseract.js-data/eng`, `@vitejs/plugin-basic-ssl`.

**Spec:** `docs/handoff.md` · Roadmap: `docs/superpowers/plans/2026-12-21-roadmap.md`

## Global Constraints

- Dev environment is Windows 11. All scripts are Node `.mjs` or pnpm scripts, never bash-only.
- Pure packages must not import `react`, DOM globals (`document`, `window`, `HTMLCanvasElement`, `createImageBitmap`), `@cloudflare/*`, or `tesseract.js`. Only web-standard globals available in Node 22, browsers and Workers (`crypto.subtle`, `TextEncoder`) are allowed. Enforced by Task 1's boundary test.
- Money is always `{ minor: integer, currency: ISO-4217 }`. No floats in stored or compared amounts.
- A purchase date is date-only `{year, month, day}` plus an optional local `{hour, minute}`, never a JS `Date` and never converted through UTC.
- Never invent data. A field with no acceptable candidate is `null` with a warning. It is never filled from scan date or a default.
- No runtime request to any third-party origin. Tesseract.js defaults to the jsDelivr CDN for its worker, core and language data, so `workerPath`, `corePath` and `langPath` must always point to the app's own origin.
- Receipt images and OCR text never go to analytics or logs. The lab's console logging prints stage and timing only.
- Real receipts are never committed. `fixtures/private/` is gitignored and checked by Task 1's test.
- Merchant profiles are declarative data. No regex strings and no executable code are accepted from profile JSON.
- Original file bytes are never modified. The lab hashes the `File` bytes exactly as received.
- Exact dependency versions are pinned (no `^`). Record chosen versions in `docs/adr/0001-tooling.md`.

## Review Focus

1. **Oversized or unusual iPhone images** (48 MP photos, HEIC picked from Files, PNG screenshots). Expect a clear `decode`-stage error, or a downscale within limits. Never a crashed tab. Pinned in Task 8.
2. **Ambiguous and 2-digit-year dates** (`03/04/26`, `12/12/26`). Expect MDY by default with an explicit `dateOrder` option, `26` read as `2026`, and a warning (not a silent pick) when the date is more than 1 day after the scan date. Pinned in Task 4.
3. **OCR-mangled amounts** (`8O.52`, `87,52`, `$ 87.52`, `1,234.56`, `24.97-`). Expect correct minor units where the reading is unambiguous, otherwise `null`. Pinned in Task 2 and Task 5.
4. **Short or similar merchant names** (`BP` inside other words, `HOME GOODS` vs `HOME DEPOT`). Short aliases are exact whole-word only, and fuzzy matches below threshold don't match. Pinned in Task 6.
5. **Empty or junk OCR output** (blank photo, only symbols, NBSP/em-dash characters). The parser returns all-null fields with a warning and never throws. Pinned in Task 5.

---

## File Structure

```text
package.json, pnpm-workspace.yaml, tsconfig.base.json, vitest.workspace.ts, .gitignore, .nvmrc, CHANGELOG.md, README.md
tools/boundaries.test.ts            # import-boundary + gitignore guard
packages/domain/src/{money,dates,ocr,hash,index}.ts
packages/ocr-core/src/{engine,registry,validate,text-doc,index}.ts
packages/receipt-parser/src/{lines,dates,money-fields,rules,parse,index}.ts
packages/merchant-profiles/src/{normalize,schema,match,recognize,index}.ts
packages/fixtures/src/{spec,render-text,render-html,catalog,index}.ts
packages/fixtures/synthetic/*.json  packages/fixtures/scripts/render-images.mjs
packages/ocr-eval/src/{labels,score,index}.ts
packages/image-processing/src/{raster,ops,limits,decode-browser,index}.ts
packages/ocr-tesseract/src/{map,engine,index}.ts  packages/ocr-tesseract/scripts/copy-assets.mjs
apps/ocr-lab/{index.html,vite.config.ts}  apps/ocr-lab/src/{main,pipeline,catalog,ui}.ts  apps/ocr-lab/e2e/lab.spec.ts
docs/adr/0001-tooling.md 0002-ocr-engine-and-assets.md 0003-platform-verification.md
docs/feasibility/phase0-report.md  docs/testing/device-checklist.md
fixtures/private/                   # gitignored: real images + labels.json
```

Each package: `package.json` (`"name": "@receipts/<dir>"`, `"type": "module"`, `"exports": {".": "./src/index.ts"}`, scripts `test`, `typecheck`), `tsconfig.json` extending base, tests beside sources as `*.test.ts`. Internal packages are consumed as source and are not built.

---

### Task 1: Repository scaffold and guards

**Files:**
- Create: root files listed above, `tools/boundaries.test.ts`, `docs/adr/0001-tooling.md`

**Interfaces:**
- Produces: root scripts `pnpm test` (Vitest workspace), `pnpm typecheck` (`pnpm -r typecheck`), `pnpm test:e2e` (Playwright, added in Task 9); `PURE_PACKAGES` list in `tools/boundaries.test.ts` = `domain, ocr-core, receipt-parser, merchant-profiles, ocr-eval, fixtures`.

- [ ] **Step 1:** `git init -b main`. Commit `docs/` as the initial commit, then `git switch -c feat/m0-foundation`.
- [ ] **Step 2:** Check current stable versions (`npm view <pkg> version`) of typescript, vitest, vite, @playwright/test, tesseract.js, @tesseract.js-data/eng, @vitejs/plugin-basic-ssl. Record them and the reason for each in `docs/adr/0001-tooling.md`.
- [ ] **Step 3:** Create the workspace files. `tsconfig.base.json`: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `module: "ESNext"`, `moduleResolution: "Bundler"`, `lib: ["ES2023"]` (no DOM lib, so pure packages fail to typecheck if they touch DOM). `image-processing`, `ocr-tesseract` and `ocr-lab` add `"DOM"`. `.gitignore`: `node_modules/`, `dist/`, `fixtures/private/`, `apps/ocr-lab/public/ocr/`, `test-results/`, `playwright-report/`, `.env*`, `.dev.vars`.
- [ ] **Step 4: Write `tools/boundaries.test.ts`:**
  - `test('pure packages import no platform modules')`: for every `.ts` under each pure package's `src/`, assert no import specifier matches `/^(react|react-dom|tesseract\.js|@cloudflare\/|@receipts\/(ocr-tesseract|image-processing))/`.
  - `test('private fixtures are gitignored')`: `git check-ignore fixtures/private/x.jpg` exits 0.
- [ ] **Step 5:** Create an empty `packages/domain` with a placeholder `index.ts`. Run `pnpm install && pnpm test && pnpm typecheck`. Expected: both pass.
- [ ] **Step 6:** Commit `chore: scaffold monorepo with boundary guards`.

### Task 2: Domain — money, dates, hashing, OCR document types

**Files:**
- Create: `packages/domain/src/{money,dates,ocr,hash,index}.ts` + `money.test.ts`, `dates.test.ts`, `hash.test.ts`

**Interfaces:**
- Produces:
  - `type CurrencyCode = string` (3 uppercase letters); `interface Money { readonly minor: number; readonly currency: CurrencyCode }`
  - `money(minor: number, currency: CurrencyCode): Money`. Throws `RangeError` on a non-safe-integer or a bad code.
  - `parseMoneyToMinor(text: string, currency?: CurrencyCode /* 'USD' */): Money | null`
  - `formatMoney(m: Money, locale?: string /* 'en-US' */): string` (uses `Intl.NumberFormat`, minor digits from `Intl` for the currency)
  - `interface PurchaseDate { year: number; month: number; day: number }`, `interface LocalTime { hour: number; minute: number }`
  - `makePurchaseDate(year, month, day): PurchaseDate | null`, `purchaseDateToIso(d): string`, `parseIsoPurchaseDate(s: string): PurchaseDate | null`, `comparePurchaseDates(a, b): -1 | 0 | 1`, `daysBetween(a, b): number`
  - `sha256Hex(bytes: ArrayBuffer | Uint8Array): Promise<string>` (via `crypto.subtle`)
  - OCR types in `ocr.ts`: `BBox { x0; y0; x1; y1 }`, normalized 0..1 and relative to the prepared page image, origin top-left. `OcrWord { text; bbox?; confidence? }`, `OcrLine { text; words: OcrWord[]; bbox?; confidence? }`, `OcrPage { index; width; height; lines: OcrLine[] }` (width/height in px of the prepared image). `NormalizedOcrDocument { schemaVersion: 1; engine: { id; version; model?: string }; language: string; pages: OcrPage[]; text: string; durationMs: number; warnings: string[] }`. `confidence` is 0..1 in the engine's own scale and not comparable across engines.

- [ ] **Step 1: Write failing tests.** In `money.test.ts`, `parseMoneyToMinor(input)?.minor` must equal:

  | input | expected |
  |---|---|
  | `"87.52"` | `8752` |
  | `"$87.52"` / `"$ 87.52"` | `8752` |
  | `"1,234.56"` | `123456` |
  | `"-24.97"` / `"24.97-"` / `"(24.97)"` | `-2497` |
  | `"0.00"` | `0` |
  | `"87,52"` (lone comma + 2 digits = decimal) | `8752` |
  | `"8O.52"`, `"8o.52"` (letter O→0 inside a numeric token) | `8052` |
  | `"S7.52"` (S→5 only when every other char is numeric) | `5752` |
  | `"87.5"`, `"abc"`, `""`, `"1.2.3"` | `null` |

  `money(1.5,'USD')` throws. `formatMoney(money(8752,'USD'))` is `"$87.52"`. In `dates.test.ts`: `makePurchaseDate(2026,2,30)` is `null`, `makePurchaseDate(2028,2,29)` is not null, `purchaseDateToIso({2026,1,5})` is `"2026-01-05"`, `daysBetween(2026-12-12, 2026-12-21)` is `9`. In `hash.test.ts`: `sha256Hex(new TextEncoder().encode('abc'))` equals `"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"`.
- [ ] **Step 2:** Run `pnpm --filter @receipts/domain test`. Expected: FAIL (modules missing).
- [ ] **Step 3:** Implement the functions with the signatures above. `daysBetween` uses day counts from a proleptic-Gregorian formula, not `Date`, to avoid timezone drift.
- [ ] **Step 4:** Run the tests. Expected: PASS. Run `pnpm typecheck`.
- [ ] **Step 5:** Commit `feat(domain): money, purchase dates, sha256, OCR document types`.

### Task 3: OCR engine contract and registry

**Files:**
- Create: `packages/ocr-core/src/{engine,registry,validate,index}.ts`, `registry.test.ts`, `validate.test.ts`

**Interfaces:**
- Consumes: `NormalizedOcrDocument` (Task 2).
- Produces:
  - `interface PreparedReceiptImage { pageIndex: number; width: number; height: number; data: Blob }` (an encoded PNG derivative; the original is never passed to OCR)
  - `interface OcrOptions { languages: string[]; assetBaseUrl: string }`, `interface OcrProgress { stage: 'loading' | 'initializing' | 'recognizing'; progress: number /*0..1*/ }`
  - `interface OcrEngine`, exactly as in spec §3 (`id`, `version`, `capabilities`, `initialize`, `recognize(input, {signal?, onProgress?})`, `dispose`)
  - `type OcrEngineFactory = { id: string; label: string; create(): OcrEngine }`
  - `class OcrEngineRegistry { register(f: OcrEngineFactory): void; list(): {id; label}[]; create(id: string): OcrEngine }`
  - `validateOcrDocument(doc: unknown): string[]` (an empty array means valid)
  - `class OcrCancelledError extends Error`, `class OcrInitError extends Error`

- [ ] **Step 1: Write failing tests.** Registering the same id twice throws `/already registered/`. `create('missing')` throws `/unknown OCR engine/`. `list()` preserves registration order. `validateOcrDocument` returns `[]` for a minimal valid doc, and returns a message mentioning `bbox` for `x1 > 1` and one mentioning `schemaVersion` for `schemaVersion: 2`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement the code with the interfaces above. `validateOcrDocument` hand-checks the structure (no schema library) and requires `0 ≤ x0 ≤ x1 ≤ 1` (same for y) and confidence in `[0,1]` when present.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat(ocr-core): engine contract, registry, document validation`.

### Task 4: Parser — line assembly, regions, date candidates

**Files:**
- Create: `packages/receipt-parser/src/{lines,dates,rules,index}.ts`, `lines.test.ts`, `dates.test.ts`
- Create: `packages/ocr-core/src/text-doc.ts` (`textToOcrDocument`; pure helper, exported from `@receipts/ocr-core`, used as a dev dependency by parser tests)

**Interfaces:**
- Consumes: Task 2 types.
- Produces:
  - `textToOcrDocument(text: string, opts?: { engineId?: string }): NormalizedOcrDocument`. Splits on newlines, one page, no bboxes, `durationMs: 0`.
  - `type Region = 'header' | 'body' | 'summary' | 'footer'`
  - `interface ReceiptLine { index: number; pageIndex: number; text: string; normalized: string; region: Region; confidence?: number }`
  - `assembleLines(doc: NormalizedOcrDocument): ReceiptLine[]`. `normalized` = NFKC, uppercase, NBSP/em-dash → space/hyphen, whitespace collapsed, trimmed. Empty lines are dropped. Region algorithm: **header** = lines before the first line containing a money token, capped at the first 8 lines. **summary** = from the first line whose normalized text contains a whole-word `SUBTOTAL|SUB TOTAL|TOTAL|TAX|BALANCE` to the last line containing a money token. **footer** = after summary. **body** = the rest.
  - `interface Candidate<T> { value: T; lineIndex: number; score: number; reasons: string[] }`
  - `type DateOrder = 'MDY' | 'DMY' | 'YMD'`
  - `interface DateRules { order: DateOrder; preferRegions: Region[]; penaltyKeywords: string[] }`, with `DEFAULT_DATE_RULES = { order: 'MDY', preferRegions: ['header','summary','footer'], penaltyKeywords: ['RETURN','RETURNS','EXPIRES','EXP','VALID','THRU','THROUGH','BY','MEMBER SINCE','REPRINT','PROMO','OFFER','ENDS'] }`
  - `findDateCandidates(lines: ReceiptLine[], rules: DateRules, scanDate?: PurchaseDate): Candidate<{ date: PurchaseDate; time: LocalTime | null }>[]` sorted by score descending. Recognized forms: `M/D/YYYY`, `M/D/YY`, `M-D-YY(YY)`, `YYYY-MM-DD`, `MON D, YYYY`, `D MON YYYY` (English month abbreviations); a `HH:MM( AM|PM)?` on the same line becomes `time`. Two-digit years map to `2000+yy`. Scoring: base 1. +1 if the region is in `preferRegions`. +0.5 if a time is on the line. −2 if a penalty keyword is on the line. −3 if more than 1 day after `scanDate` (reason `"after scan date"`).

- [ ] **Step 1: Write failing tests.**
  - `assembleLines`: for a fixture text with 3 header lines, items, `SUBTOTAL`, `TAX`, `TOTAL`, `THANK YOU`, the regions are `header×3, body…, summary×3, footer×1`. `"Home Depot"` normalizes to `"HOME DEPOT"`. Blank lines are dropped.
  - Dates: `"12/12/2026 14:05"` gives date `2026-12-12` and time `14:05`. `"12/12/26"` gives `2026-12-12`. Given lines `"12/12/2026"` (header) and `"RETURN BY 03/12/2027"` (footer), the top candidate is `2026-12-12`. Given a `MEMBER SINCE 01/01/2019` line, it is not the top candidate. `"03/04/26"` with order `MDY` is March 4 and with `DMY` is April 3. `"13/25/2026"` with MDY gives no candidate. `"Dec 12, 2026"` parses. Given a candidate 10 days after `scanDate`, its reasons include `"after scan date"`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement `assembleLines` and `findDateCandidates` per the rules above.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat(parser): line regions and date candidates`.

### Task 5: Parser — totals, reconciliation, `parseReceipt`

**Files:**
- Create: `packages/receipt-parser/src/{money-fields,parse}.ts`, `money-fields.test.ts`, `parse.test.ts`
- Modify: `rules.ts`, `index.ts`

**Interfaces:**
- Consumes: Task 2 money, Task 4 lines/dates.
- Produces:
  - `interface TotalRules { positiveLabels: string[]; excludeLabels: string[]; preferRegions: Region[]; allowNegative: boolean }`, with `DEFAULT_TOTAL_RULES = { positiveLabels: ['TOTAL','GRAND TOTAL','TOTAL SALE','AMOUNT DUE','TOTAL DUE','BALANCE DUE'], excludeLabels: ['SUBTOTAL','SUB TOTAL','TOTAL SAVINGS','YOU SAVED','SAVINGS','TAX','TOTAL TAX','CHANGE','CHANGE DUE','CASH','TENDERED','TOTAL ITEMS','ITEMS'], preferRegions: ['summary'], allowNegative: true }`
  - `interface FieldRules { date: DateRules; total: TotalRules; subtotalLabels: string[]; taxLabels: string[]; storeNumberLabels: string[] }`, plus `DEFAULT_FIELD_RULES`
  - `findTotalCandidates(lines, rules: TotalRules, currency: CurrencyCode): Candidate<Money>[]`. Labels match as whole words on `normalized`, longest label first. A line matching any exclude label is skipped even if it also matches a positive label. The amount is the last money token on the line, or on the next line if the label line has none. Score: +2 positive label, +1 preferred region, +0.5 for the last such line in the summary.
  - `type FieldConfidence = 'high' | 'medium' | 'low' | 'none'`
  - `interface ParsedField<T> { value: T | null; confidence: FieldConfidence; candidates: Candidate<T>[]; warnings: string[] }`
  - `interface ParseResult { parserVersion: string; merchantText: ParsedField<string>; date: ParsedField<{ date: PurchaseDate; time: LocalTime | null }>; total: ParsedField<Money>; subtotal: ParsedField<Money>; tax: ParsedField<Money>; storeNumber: ParsedField<string>; isRefund: boolean; warnings: string[] }`
  - `PARSER_VERSION = '0.1.0'`
  - `parseReceipt(doc: NormalizedOcrDocument, opts?: { rules?: FieldRules; currency?: CurrencyCode; scanDate?: PurchaseDate }): ParseResult`. `merchantText` is the first header line with ≥3 letters that isn't a date, phone, address-number-only or URL line. Confidence: `high` if the top score ≥ 3 and leads the runner-up by ≥ 1, `medium` if the top score ≥ 2, `low` if ≥ 1 candidate exists, otherwise `none`. A field with confidence `none` has value `null`. Reconciliation: when subtotal, tax and total are all present and `subtotal + tax ≠ total` (±1 minor unit), add the warning `"total does not equal subtotal + tax"` and leave the values unchanged. A negative total sets `isRefund`. Currency symbols other than `$` (`€`, `£`, `CAD`, `C$`) on the total line add the warning `"currency differs from default"` and are never converted.

- [ ] **Step 1: Write failing tests** (text built inline with `textToOcrDocument`):
  - `SUBTOTAL 80.00 / TAX 7.52 / TOTAL 87.52 / CASH 100.00 / CHANGE 12.48` gives total `8752`, subtotal `8000`, tax `752`, no warnings.
  - `TOTAL SAVINGS 5.00` before `TOTAL 87.52` gives total `8752`.
  - `TOTAL` on one line and `87.52` on the next gives `8752`.
  - `REFUND TOTAL -24.97` gives `-2497` with `isRefund` true.
  - `TOTAL 0.00` gives `0` (not null).
  - No total line gives total `null`, confidence `none`, and a warning naming `total`.
  - `SUBTOTAL 80.00 / TAX 7.52 / TOTAL 90.00` gives total `9000` plus the reconciliation warning.
  - `T0TAL 8O.52` gives `8052` (OCR substitutions apply to labels via a `0→O` normalization in label matching only).
  - Review Focus 5: `parseReceipt(textToOcrDocument(''))` and `parseReceipt(textToOcrDocument('§§§ ——'))` don't throw, every field is `null`, and `warnings.length > 0`.
  - `merchantText.value` is `"THE HOME DEPOT"` for a header of `THE HOME DEPOT / 2455 PACES FERRY RD / (770) 555-0100`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement the code per the interfaces.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat(parser): totals, reconciliation and parseReceipt`.

### Task 6: Merchant normalization, profile schema, matching, recognition

**Files:**
- Create: `packages/merchant-profiles/src/{normalize,schema,match,recognize,index}.ts` + tests for each
- Create: `packages/merchant-profiles/examples/home-depot-default.json` (the spec §5 example; illustrative, not a seed profile)

**Interfaces:**
- Consumes: Task 4/5 `ReceiptLine`, `assembleLines`, `parseReceipt`, `FieldRules`, `DEFAULT_FIELD_RULES`.
- Produces:
  - `normalizeMerchantText(raw: string): string`: uppercase NFKC, strip a leading `THE `, remove punctuation except `&`, collapse whitespace, strip store-number suffixes (`#\d+`, `STORE \d+`), and map `.COM`/`.NET` hosts to their bare name (`HOMEDEPOT.COM` → `HOMEDEPOT`). Also produce a space-free form for comparison.
  - `interface MerchantRecord { key: string; canonicalName: string; aliases: string[]; domains: string[] }`
  - `interface RecognitionProfile { id; merchantKey; version: number; identity: { aliases: string[]; headerWeight: number; excludeContexts: string[] }; fields: { date?: { preferRegions?: Region[]; formats?: ('MM/DD/YYYY'|'MM/DD/YY'|'YYYY-MM-DD'|'DD/MM/YYYY'|'MON D, YYYY')[] }; total?: Partial<TotalRules>; storeNumber?: { labels: string[] } } }`
  - `validateProfile(input: unknown): { ok: true; profile: RecognitionProfile } | { ok: false; errors: string[] }`. Rejects unknown keys at every level, strings > 64 chars, arrays > 50 entries, `headerWeight` outside 0..10, any string containing regex metacharacters `[ ] ( ) { } * + ? | ^ $ \`, and any key named `regex`, `pattern`, `script` or `fn`.
  - `profileToFieldRules(p: RecognitionProfile): FieldRules` (profile values override the defaults field by field)
  - `interface MerchantMatch { status: 'matched' | 'ambiguous' | 'unknown'; merchantKey: string | null; score: number; rawText: string | null; alternatives: { merchantKey: string; score: number }[]; evidence: string[] }`
  - `matchMerchant(lines: ReceiptLine[], merchants: MerchantRecord[], profiles: RecognitionProfile[]): MerchantMatch`. For each merchant, compare its normalized aliases, canonical name and domains with each line's normalized text. Exact whole-word match: score 2 × (header ? `headerWeight` ?? 3 : 1). Fuzzy (normalized Damerau-Levenshtein similarity ≥ 0.85) is allowed only for aliases of ≥ 6 non-space chars and scores half the exact score. Aliases < 4 chars are exact whole-word only. Lines whose normalized text contains an `excludeContexts` word or one of `COUPON|ACCEPTED|GIFT CARD|PAID WITH|VISIT|SURVEY` contribute 0. The result is `matched` if the top score ≥ 3 and top ≥ 1.5 × runner-up; `ambiguous` if the top score ≥ 3 otherwise; `unknown` if the top score < 3.
  - `interface RecognitionResult { merchant: MerchantMatch; profileId: string | null; profileVersion: number | null; parse: ParseResult }`
  - `recognizeReceipt(doc: NormalizedOcrDocument, catalog: { merchants: MerchantRecord[]; profiles: RecognitionProfile[] }, opts?: { currency?: CurrencyCode; scanDate?: PurchaseDate }): RecognitionResult`. Runs `matchMerchant`. When matched, uses the merchant's enabled profile (highest version) through `profileToFieldRules`; otherwise uses the defaults.

- [ ] **Step 1: Write failing tests.**
  - Normalize: `"THE HOME DEPOT"`, `"HOME DEPOT #0117"` and `"HOMEDEPOT.COM"` all compare equal (space-free form) to `"HOME DEPOT"`.
  - Match against a catalog of Home Depot, Publix, Walmart, BP and Lowe's: each of those three headers matches `home-depot`. `"HOME GOODS"` header gives `unknown`. A Publix receipt whose footer reads `HOME DEPOT GIFT CARD ACCEPTED` matches `publix`. `"BPA FREE BOTTLE"` in the body does not match `bp`. `"BP"` alone as a header line matches `bp`. A header containing both `WALMART` and `PUBLIX` gives `ambiguous`.
  - Schema: the example JSON validates. Adding `"regex": "TOTAL.*"` fails. `"positiveLabels": ["TOTAL.*"]` fails with an error naming the path. `headerWeight: 99` fails. An unknown top-level key fails.
  - Recognize: a profile that adds `"SALE TOTAL"` to `positiveLabels` makes a Home Depot receipt with `SALE TOTAL 42.10` parse to `4210`, while the same text under an unknown merchant (default rules) still yields the generic result. `profileId` and `profileVersion` are populated only when matched.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement the code per the interfaces.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat(merchant-profiles): normalization, safe profile schema, matching, recognition`.

### Task 7: Synthetic fixtures, label schema, scoring

**Files:**
- Create: `packages/fixtures/src/{spec,render-text,render-html,index}.ts`, `packages/fixtures/synthetic/*.json` (≥ 14 specs), `packages/fixtures/scripts/render-images.mjs`, `packages/fixtures/synthetic/images/*.png` + `labels.json` (generated and committed; each image ≤ 300 KB)
- Create: `packages/ocr-eval/src/{labels,score,index}.ts`, `score.test.ts`, `packages/fixtures/src/corpus.test.ts`

**Interfaces:**
- Consumes: `textToOcrDocument` (Task 4), `recognizeReceipt`, `normalizeMerchantText`, `MerchantRecord` (Task 6).
- Dependency direction (no cycles): `fixtures → ocr-eval → merchant-profiles → receipt-parser → ocr-core → domain`.
- Produces:
  - `interface ReceiptSpec { id; headerLines: string[]; items: { name: string; amount: string }[]; summaryLines: string[]; footerLines: string[]; expected: FixtureLabel; style?: { width: 'narrow' | 'wide'; faded?: boolean; rotateDeg?: number } }`
  - `renderReceiptText(spec): string`, `renderReceiptHtml(spec): string` (monospace thermal-style; `faded` lowers contrast, `rotateDeg` applies a CSS rotation)
  - `interface FixtureLabel { file: string; merchantKey: string | null; date: string | null /* ISO */; totalMinor: number | null; currency: string; tags: string[] }`, plus `parseLabels(json: unknown): FixtureLabel[]` (throws with the entry index on invalid input)
  - `type Stage = 'decode' | 'preprocess' | 'ocr' | 'parser' | 'profile'`
  - `interface RunOutcome { file: string; merchantKey: string | null; date: string | null; totalMinor: number | null; ocrText: string; error?: { stage: Stage; message: string }; timings: Record<string, number> }`
  - `interface AccuracyReport { n: number; merchant: Rate; date: Rate; total: Rate; allThree: Rate; failuresByStage: Record<Stage, number>; timings: Record<string, { p50: number; p90: number; max: number }>; byTag: Record<string, { n: number; allThree: Rate }> }` with `Rate = { correct: number; total: number; rate: number }`
  - `scoreRuns(labels: FixtureLabel[], runs: RunOutcome[], merchants: MerchantRecord[]): AccuracyReport`. Attribution for each wrong field: `error.stage` if present. Otherwise for a wrong total: `ocr` if the expected amount's digits (e.g. `87.52`) don't appear in `ocrText`, else `parser`. For a wrong merchant: `profile` if any alias of the expected merchant appears in normalized `ocrText`, else `ocr`. A label with a `null` expected value counts as correct only when the run is also `null`.

- [ ] **Step 1: Write synthetic specs** covering: Home Depot ×3 header variants; Publix with a Home Depot gift-card footer; Walmart with `RETURN BY`; Costco with `MEMBER SINCE`; Target with `TOTAL SAVINGS` before `TOTAL`; a gas station paid cash with `CHANGE`; a refund with a negative total; a missing total; a zero total; a CAD receipt; a 60-item long grocery receipt; Lowe's; and one with OCR-hostile `faded: true, rotateDeg: 4`. The merchant names are real but the layouts are invented. Note this in `packages/fixtures/README.md`.
- [ ] **Step 2: Write failing tests.**
  - `corpus.test.ts`: for every spec, `recognizeReceipt(textToOcrDocument(renderReceiptText(spec)), catalog)` gives exactly `spec.expected` for merchant, date and total. On clean text the parser must be 100% correct. `catalog` lives in `packages/fixtures/src/catalog.ts` (MerchantRecords for the merchants above).
  - `score.test.ts`: 3 labels and 3 runs (one fully correct, one with a wrong total whose digits are absent from `ocrText`, one with `error.stage: 'decode'`) give `total.correct === 1`, `failuresByStage.ocr === 1`, `failuresByStage.decode === 1`, `allThree.rate ≈ 1/3`. Timing p50/p90 use nearest-rank. `parseLabels([{file: 1}])` throws `/index 0/`.
- [ ] **Step 3:** Run the tests. Expected: FAIL.
- [ ] **Step 4:** Implement the code. Fix parser rules (Tasks 4–6) only when a corpus case exposes a real bug, and add a focused unit test in the owning package for each fix.
- [ ] **Step 5:** Implement `render-images.mjs`, which uses Playwright Chromium to screenshot each `renderReceiptHtml` at device scale 2 into `synthetic/images/<id>.png` and writes `labels.json`. Run `pnpm --filter @receipts/fixtures render-images`. Expected: 14+ PNGs and `labels.json` that passes `parseLabels`.
- [ ] **Step 6:** Run all tests. Expected: PASS. Commit `feat(fixtures,eval): synthetic corpus, labels and scoring`.

### Task 8: Image preprocessing

**Files:**
- Create: `packages/image-processing/src/{raster,ops,limits,decode-browser,index}.ts`, `ops.test.ts`, `limits.test.ts`

**Interfaces:**
- Consumes: `PreparedReceiptImage` (Task 3).
- Produces:
  - `interface RasterImage { width: number; height: number; data: Uint8ClampedArray /* RGBA */ }`
  - `toGrayscale(img): RasterImage` (Rec. 601 luma written to RGB, alpha 255)
  - `stretchContrast(img, opts?: { lowPct?: number /* 1 */; highPct?: number /* 99 */ }): RasterImage`
  - `binarizeOtsu(img): RasterImage`
  - `type PreprocessVariant = 'none' | 'gray' | 'gray-contrast' | 'otsu'`, `applyVariant(img, v): RasterImage`
  - `IMAGE_LIMITS = { maxLongSide: 4096, maxPixels: 16_000_000, maxBytes: 25 * 1024 * 1024 }`. These are starting bounds; the feasibility report confirms or revises them.
  - `computeTargetSize(w: number, h: number, limits = IMAGE_LIMITS): { width: number; height: number; scale: number }`. Never upscales; keeps aspect ratio; satisfies both the long-side and pixel limits.
  - `class DecodeError extends Error { stage: 'decode' }`
  - Browser-only `decode-browser.ts`: `decodeToRaster(file: Blob): Promise<RasterImage>` uses `createImageBitmap(file, { imageOrientation: 'from-image' })`. It checks `file.size > maxBytes`, then decodes at `computeTargetSize` using `resizeWidth/resizeHeight` (no full-resolution canvas), and throws `DecodeError` for undecodable types with the message `Unsupported or unreadable image (<mime>)`. `encodePng(img: RasterImage): Promise<Blob>`. `prepareForOcr(file: Blob, variant: PreprocessVariant, pageIndex = 0): Promise<PreparedReceiptImage>`.

- [ ] **Step 1: Write failing tests** on small synthetic rasters. A 2×1 image `[red, white]` becomes gray luma `[76, 255]`. `stretchContrast` maps a raster with values 100..150 to 0..255 at its extremes. `binarizeOtsu` on a bimodal 40/200 raster outputs only 0/255 with a threshold between them. `computeTargetSize(8064, 6048)` (48 MP) gives `width ≤ 4096`, `width*height ≤ 16e6`, aspect within 0.5%. `computeTargetSize(1000, 3000)` gives scale `1`. `computeTargetSize(1200, 14000)` (long receipt) gives long side 4096. Its narrow width is noted as a tiling candidate in the report, not solved here.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement the pure ops and limits, then `decode-browser.ts`. The browser module is exercised by Task 10's e2e.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat(image-processing): preprocessing variants and size limits`.

### Task 9: Tesseract.js adapter with self-hosted assets

**Files:**
- Create: `packages/ocr-tesseract/src/{map,engine,index}.ts`, `map.test.ts`, `engine.test.ts`, `engine.integration.test.ts`, `scripts/copy-assets.mjs`, `test/raw-home-depot.json` (recorded output)
- Create: `docs/adr/0002-ocr-engine-and-assets.md`

**Interfaces:**
- Consumes: `OcrEngine`, `OcrEngineFactory`, `PreparedReceiptImage`, `OcrCancelledError`, `OcrInitError` (Task 3). Document types (Task 2).
- Produces:
  - `TESSERACT_ENGINE_ID = 'tesseract'`
  - `mapTesseractPage(raw: TesseractPageLike, pageIndex: number, dims: { width: number; height: number }): OcrPage`. Walks blocks → paragraphs → lines → words. Divides bboxes by dims (clamped to [0,1]) and confidence by 100. `TesseractPageLike` is a local structural type covering only the fields used, so tests don't need the library.
  - `createTesseractEngine(deps?: { createWorker?: CreateWorkerFn; now?: () => number }): OcrEngine`. `initialize({languages, assetBaseUrl})` creates one worker with `workerPath = ${assetBaseUrl}/worker.min.js`, `corePath = ${assetBaseUrl}/core`, `langPath = ${assetBaseUrl}/lang` and `gzip: true`. Failures are wrapped in `OcrInitError`. `recognize` requests block output (v6+ needs `{ blocks: true }` in the output options; confirm against the pinned version) and reuses the worker. An aborted `signal` terminates the worker, rejects with `OcrCancelledError` and marks the engine uninitialized (the next `recognize` re-initializes). It reports `onProgress` from the worker logger. `dispose()` terminates and is idempotent.
  - `tesseractFactory: OcrEngineFactory`
  - `copy-assets.mjs <destDir>` copies the worker, every core variant (`tesseract-core*.wasm.js`, `*.wasm`) and `eng.traineddata.gz` from `@tesseract.js-data/eng` into `<destDir>/<tesseractVersion>/{worker.min.js,core/,lang/}` and prints the version path.

- [ ] **Step 1: Write failing unit tests.**
  - `map.test.ts`: on `test/raw-home-depot.json`, there is one page, the line count equals the raw line count, the first line's text is `"THE HOME DEPOT"`, every bbox is within [0,1], and confidence 93 becomes 0.93.
  - `engine.test.ts` (fake `createWorker`): `recognize` before `initialize` throws `/not initialized/`. Two sequential `recognize` calls create exactly one worker. Aborting mid-recognize rejects `OcrCancelledError` and calls `terminate`, and the next `recognize` creates a new worker. A rejected `createWorker` gives `OcrInitError`. `initialize` passes paths beginning with `assetBaseUrl` and no `http` path outside it.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement `map.ts` and `engine.ts`.
- [ ] **Step 4: Integration test** (`pnpm --filter @receipts/ocr-tesseract test:integration`, runs in Node using local assets from `copy-assets.mjs` into a temp dir): recognizing `fixtures/synthetic/images/home-depot-basic.png` produces a document that passes `validateOcrDocument`, whose `text` contains `HOME DEPOT` and `87.52`. Save the raw result as `test/raw-home-depot.json` (replacing any hand-written stub) and re-run the unit tests.
- [ ] **Step 5:** Write ADR 0002 covering: why Tesseract first, the pinned versions, the self-hosted asset layout, the language-data source and license, the cache strategy (versioned path, so cache-forever is safe), and the core variant selection by SIMD support.
- [ ] **Step 6:** Run all tests. Expected: PASS. Commit `feat(ocr-tesseract): adapter with self-hosted assets`.

### Task 10: OCR lab app, e2e, and feasibility report

**Files:**
- Create: `apps/ocr-lab/{index.html,vite.config.ts,package.json}`, `apps/ocr-lab/src/{main,pipeline,catalog,ui}.ts`, `apps/ocr-lab/e2e/lab.spec.ts`, `playwright.config.ts`
- Create: `docs/adr/0003-platform-verification.md`, `docs/feasibility/phase0-report.md`, `docs/testing/device-checklist.md`, `README.md` (setup on Windows 11, running the lab on an iPhone)
- Modify: `CHANGELOG.md`

**Interfaces:**
- Consumes: everything above. `catalog.ts` re-exports the fixtures catalog plus any owner-added `MerchantRecord`s.
- Produces:
  - `interface LabRunRecord extends RunOutcome { sha256: string; bytes: number; mime: string; decoded: { width: number; height: number }; variant: PreprocessVariant; recognition: RecognitionResult | null; ocr: NormalizedOcrDocument | null }`
  - `runPipeline(file: File, ctx: { engine: OcrEngine; variant: PreprocessVariant; catalog; scanDate: PurchaseDate; signal?: AbortSignal; onStage?: (s: Stage | 'done') => void }): Promise<LabRunRecord>`. Order: sha256 of the original bytes → `prepareForOcr` → `recognize` → `recognizeReceipt`. It records `timings.{hashMs, decodeMs, preprocessMs, ocrInitMs, ocrMs, parseMs, totalMs}` and catches each stage's error into `error.stage`, never throwing.
  - The lab UI: a file input (`multiple`, `accept="image/*"`), an optional `labels.json` input, a variant selector (all four plus "compare all"), Run/Cancel buttons, a results table (file, merchant, date, total, expected, ✓/✗, timings), a summary from `scoreRuns`, a per-run expandable raw OCR text, and "Export results JSON" (runs + report + `navigator.userAgent` + engine version + `performance.memory` when present). It runs files sequentially with one engine instance. The Vite dev server runs with `basic-ssl` and `--host` so it's reachable at `https://<pc-lan-ip>:5173`. `predev` runs `copy-assets.mjs` into `public/ocr/tesseract`.

- [ ] **Step 1: Write the failing e2e** in `lab.spec.ts` (projects: chromium, webkit). It loads the lab, uploads all synthetic PNGs plus `labels.json`, picks variant `gray-contrast` and runs them. It waits for the summary and asserts that the row count equals the image count, the summary shows `n = <count>` and that no row has `error.stage === 'decode'`. It asserts that the exported JSON downloads and parses. It records every network request and asserts that all of them are same-origin (Global Constraint: no third-party requests).
- [ ] **Step 2:** Run `pnpm test:e2e`. Expected: FAIL.
- [ ] **Step 3:** Implement `pipeline.ts`, `ui.ts` and `main.ts`. Plain DOM, CSS variables, light/dark via `prefers-color-scheme`, large touch targets.
- [ ] **Step 4:** Run `pnpm test:e2e`. Expected: PASS on both projects.
- [ ] **Step 5: Desktop baseline.** Run "compare all" on the synthetic set in Chromium and record the report JSON in `docs/feasibility/results/desktop-synthetic.json`.
- [ ] **Step 6: Platform verification (ADR 0003).** Check the current official docs and record facts with links and the date checked: Workers CPU/memory/request-body limits (free vs paid), D1 size limits and FTS5 support in migrations, R2 free-tier limits, presigned URL support, Cloudflare Access JWT verification for Workers and its behavior in an iOS standalone PWA (known cookie/redirect issues), and iOS Safari storage eviction and quota for IndexedDB. Finish with a cost checklist for 730 receipts/year at 2 MB.
- [ ] **Step 7: Owner device run (human gate).** The owner places 30–50 real receipt photos and `labels.json` in `fixtures/private/`, opens the lab on their iPhone (Safari tab and home-screen web app), runs "compare all" and exports the results to `fixtures/private/results/`. The agent fills in `phase0-report.md` from the exported JSON: device/iOS, dataset tags, accuracy per field and variant, failures by stage, timing p50/p90 (first-run init vs warm), observed memory or crash behavior, the recommended default variant, realistic targets, and a go/no-go for M2's OCR UX. Raw private results stay in the gitignored folder; the report contains aggregates only.
- [ ] **Step 8:** Write `device-checklist.md` (M0 items: lab loads over HTTPS, assets cached on second load in airplane mode, camera-roll multi-select, 48 MP image doesn't crash, cancel works). Update `CHANGELOG.md` and `README.md`. Run `pnpm test && pnpm typecheck && pnpm test:e2e`. Expected: all pass. Commit `feat(ocr-lab): feasibility harness, platform ADR and phase 0 report`. Push the branch if a remote exists.

---

## M0 exit gate

All unit, integration and e2e tests pass. ADRs 0001–0003 are written. `phase0-report.md` contains real iPhone data and gives a preprocessing default and performance targets. The owner has reviewed the report and answered the open decisions in the roadmap (auth provider, Cloudflare account). The next plan, M1, is written from these results.
