# Receipt Archive

Personal, household-shared receipt archive: an iPhone-first PWA with on-device OCR, Cloudflare-hosted storage and full data export. The specification is in `docs/handoff.md`; the roadmap and plans are in `docs/superpowers/plans/`; decisions are in `docs/adr/`.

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
| `apps/ocr-lab` | Feasibility harness |
