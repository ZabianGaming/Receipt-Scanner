# Phase 0 feasibility report — local OCR

Status: **desktop baseline complete; iPhone run pending (owner)**.

## Method

The OCR lab (`apps/ocr-lab`) runs the full pipeline in the browser: SHA-256 of the original → decode (EXIF orientation, bounded size) → preprocessing → Tesseract.js 7.0.0 (LSTM, `eng` best_int, self-hosted assets) → generic parser + merchant matching. It scores merchant, date and total against `labels.json`. With **Also test the archive copy** (on by default), it also makes the copy that would be stored (ADR 0004), reads it again and reports it as `<method> · archive copy`, with sizes and field agreement. "Compare all" runs every image with each preprocessing method.

## Desktop baseline — synthetic corpus

Dataset: 16 synthetic receipts (`packages/fixtures/synthetic`), rendered by Chromium at device scale 2. Clean thermal-style layouts plus one faded, 4°-rotated receipt; includes distractor dates, a distractor merchant, savings/change lines, a refund, a zero total, a missing total, a CAD receipt and a 60-item receipt.
Machine: Windows 11 desktop, headless Playwright 1.65.2. Raw exports: `results/desktop-chromium-synthetic.json`, `results/desktop-webkit-synthetic.json`.

| Browser | Preprocessing | Merchant | Date | Total | All three | OCR p50 / p90 ms |
|---|---|---|---|---|---|---|
| Chromium | none | 16/16 | 16/16 | 15/16 | 15/16 | 152 / 247 |
| Chromium | gray | 16/16 | 16/16 | 15/16 | 15/16 | 131 / 223 |
| Chromium | **gray-contrast** | 16/16 | 16/16 | **16/16** | **16/16** | 132 / 232 |
| Chromium | otsu | 16/16 | 16/16 | 15/16 | 15/16 | 137 / 229 |
| WebKit | none | 16/16 | 16/16 | 15/16 | 15/16 | 147 / 259 |
| WebKit | gray | 16/16 | 16/16 | 15/16 | 15/16 | 156 / 256 |
| WebKit | **gray-contrast** | 16/16 | 16/16 | **16/16** | **16/16** | 160 / 263 |
| WebKit | otsu | 16/16 | 16/16 | 15/16 | 15/16 | 151 / 250 |

Engine start (worker + WASM + model from local cache) took about 120–140 ms on desktop. Each failure was attributed to the OCR stage. The parser is 100% correct on every synthetic receipt's clean text (unit-tested in `packages/fixtures/src/corpus.test.ts`).

**Character size (desktop):** the synthetic receipts measure 15.7–16.3 px per character (median 16 px), both as captured and in the archive copy.

**Archive copy (desktop, gray-contrast):** grayscale JPEG copies got all three fields right on 15/16 receipts in both browsers, against 16/16 for the originals. Color JPEG got 12/16. Details and the iPhone gate are in ADR 0004.

**Interpretation:** synthetic images are much easier than real photos. These numbers show the pipeline works end to end with no network access. They are **not** a target. The provisional default preprocessing is **gray-contrast**, pending iPhone data.

## iPhone run — to do (owner)

1. Put 30–50 real receipt photos in `fixtures/private/` with a `labels.json` (format: `packages/ocr-eval/src/labels.ts`; tag each entry, e.g. `faded`, `angled`, `long`, `return`, `gas`, `online`). Add any merchants not in `apps/ocr-lab/src/catalog.ts` to `OWNER_MERCHANTS`.
2. On the PC: `pnpm --filter @receipts/ocr-lab dev`. It prints `https://<pc-ip>:5173`.
3. On the iPhone (same Wi-Fi), open that URL in Safari and accept the self-signed certificate warning. Run "Compare all" with the photos and `labels.json`, keeping **Also test the archive copy** on, then tap **Export results JSON**. Open **View copy** on several faded and long receipts and check every printed line is readable. Repeat once from a Home Screen shortcut.
4. Copy the exported JSON into `fixtures/private/results/` and ask the agent to finish this report.

To fill in from the iPhone exports: device/iOS version, accuracy per field and preprocessing method, accuracy by tag, failures by stage, cold-start vs warm OCR timings, behavior with 48 MP / HEIC images, memory/crash observations, the archive copy's accuracy, size ratio and readability against the ADR 0004 gate, character size per receipt (especially `long`) and the calibrated readability bands, the final default preprocessing, realistic M2 targets and a go/no-go for the M2 OCR experience.

## Known limitations going into M2

- Very long receipts are scaled to a 4096 px long side, so a 1200×14000 photo becomes 351 px wide, which may be too small to read. M2 fixes this with width-bounded strip decoding and section capture (ADR 0004, "Long receipts"). Watch the `long` tag and the **Character size** line in iPhone results: they show where a single photo stops being readable and calibrate the provisional bands (`too small` < 10 px, `marginal` 10–16 px).
- No automatic crop/deskew yet. Angled photos rely on Tesseract's own tolerance.
- Merchant matching uses only the starter catalog. Real household merchants must be added as records (profiles come in M5).
