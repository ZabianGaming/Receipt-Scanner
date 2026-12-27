# Receipt Archive

A personal receipt archive, used as the Receipts tab in [Atlas](https://github.com/ZabianGaming/Atlas): scan or import a receipt, check what was read on your own device, and find it again years later. Pictures and records live in private Cloudflare storage and can be exported at any time. The specification is in `docs/handoff.md`; the roadmap and plans are in `docs/superpowers/plans/`; decisions are in `docs/adr/`.

**This repository is public.** Real receipt images and labels belong only in `fixtures/private/`, which is gitignored and checked by a test.

## Development (Windows 11, macOS or Linux)

Requires Node 22 and pnpm 10.

```sh
pnpm install
npx playwright install chromium webkit   # once, for e2e and fixture rendering
pnpm test                                # unit tests
pnpm typecheck
pnpm test:e2e                            # OCR lab in Chromium + WebKit
pnpm --filter @receipts/ocr-tesseract test:integration   # real Tesseract OCR in Node
```

## Run the app

```sh
pnpm --filter @receipts/web start      # http://localhost:5180/receipts/ with temporary storage
pnpm --filter @receipts/web test:e2e   # the whole app in WebKit and Chromium
```

Releases and settings are in `docs/deployment.md`, and `docs/security.md` covers access and privacy.

## OCR lab

```sh
pnpm --filter @receipts/ocr-lab dev        # https://localhost:5173 and https://<lan-ip>:5173
pnpm --filter @receipts/ocr-lab baseline   # desktop "compare all" on the synthetic set
```

To test on an iPhone, connect it to the same Wi-Fi as the PC, open the LAN URL in Safari and accept the development certificate. See `docs/feasibility/phase0-report.md` for the full Phase 0 procedure.

## Layout

| Path | Purpose |
|---|---|
| `packages/domain` | Money, dates, hashing, OCR document types (pure) |
| `packages/ocr-core` | OCR engine contract and registry (pure) |
| `packages/receipt-parser` | Generic receipt parsing (pure) |
| `packages/merchant-profiles` | Merchant matching and profile schema (pure) |
| `packages/ocr-eval`, `packages/fixtures` | Labels, scoring, synthetic corpus (pure) |
| `packages/image-processing` | Preprocessing and browser decoding |
| `packages/ocr-tesseract` | Tesseract.js adapter and asset copier |
| `packages/archive-format` | Export file names, CSV and ZIP (pure) |
| `apps/api` | The Worker: sign-in check, private API, page files |
| `apps/web` | The app |
| `apps/ocr-lab` | Feasibility harness |
