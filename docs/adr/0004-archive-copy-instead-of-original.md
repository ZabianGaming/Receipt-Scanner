# ADR 0004 — Store a cropped, compressed archive copy instead of the original

Status: accepted (owner, 2026-12-22). Settings are provisional until the iPhone Phase 0 run.

## Context

The spec required keeping every uploaded original byte for byte. At about 2 MB per photo and 730 receipts a year, originals alone fill the free 10 GB of R2 in about 5 years (ADR 0003). The owner does not need camera-original quality: the archive must keep every printed line readable, not reproduce the photo.

## Decision

1. **OCR runs on the full-resolution original on the device.** Then the device makes an **archive copy**, and only the archive copy is uploaded and stored. The original is discarded once the copy is saved. The user keeps the full photo or scan in their own Photos library or scan folder if they want it.
2. **Archive copy settings** (`ARCHIVE_SETTINGS` in `packages/image-processing/src/archive.ts`):
   - **Crop:** a straight rectangle around every sizeable region of paper brighter than the background, padded by 4% of its size on each side. The content is never warped. When paper and background can't be told apart (for example a white receipt on a white scanner lid), or the paper already fills 90% of the frame, the whole frame is kept. M2 adds manual crop adjustment on the review screen.
   - **Size:** the short side (the receipt's printed width) is scaled to **1100 px**. That is about 350 DPI across an 80 mm roll, or about 24 px per character on a 42-column receipt. The length follows the width, so long receipts keep the same detail. Images are never upscaled: upscaling adds file size, not detail. From M2, a copy taller than one canvas is stored as several overlapping parts (see Long receipts) instead of being scaled down.
   - **Format:** **grayscale JPEG, quality 0.85.**
3. **Integrity:** the archive copy is the stored file. Its SHA-256 is verified on upload (ADR 0003) and on export/import round trips. The SHA-256 of the received source file is also kept, for duplicate detection.
4. **Storage estimate:** about 0.3–0.7 MB per receipt instead of about 2 MB. That's roughly 0.1–0.5 GB a year, so the free 10 GB lasts decades rather than about 5 years.

## Evidence so far (desktop, synthetic corpus)

The OCR lab's "Also test the archive copy" option makes the copy, reads it again with the same OCR and parser, and compares the result with the original read.

| Archive format (16 synthetic receipts, gray-contrast) | Merchant, date and total all right |
|---|---|
| PNG originals (reference) | 16/16 |
| Color JPEG, quality 0.85 | 12/16 |
| **Grayscale JPEG, quality 0.85** | **15/16** (Chromium and WebKit) |
| Grayscale JPEG, quality 0.9 | 14/16 |

- **Grayscale wins.** Color JPEG artifacts around small digits caused misreads such as `07:55` → `0:55`. The same images as grayscale JPEG read correctly and were smaller.
- **The remaining miss is a margin case.** It's the Costco `**** TOTAL` line, which the original read also garbled (`**kx TOTAL`). The synthetic text measures about 16 px per character, below the ~24 px archive target. At that size single reads flip on small encoding changes, which is why quality 0.9 did no better.
- **Sizes here mean nothing.** The synthetic originals are small, clean PNGs, so the archive copies came out *larger* (about 112%). Real camera photos are 2–4 MB of noisy JPEG/HEIC, and the iPhone run measures the real ratio.

## Gate (iPhone Phase 0 run)

Keep these settings if, on the owner's 30–50 real receipts:

1. The archive copy gets merchant, date and total right on **at least as many receipts as the original**. The `long` and `faded` tags are reviewed separately.
2. The owner can read **every printed line** in a sample of copies ("View copy" in the lab), including faded and long receipts.

Otherwise raise `targetWidth` (for example to 1400) and/or `jpegQuality`, and re-run the comparison.

## Consequences

- The spec (`docs/handoff.md`) is amended: "original" preservation becomes archive-copy preservation, the `receipt_files` kinds become archive/thumbnail, and export holds `images/`.
- Re-running OCR later with a better engine uses the archive copy, not the original. At about 300+ DPI that is the usual document-OCR resolution.
- Colored marks on receipts (stamps, highlighter) are stored as gray.
- **Long receipts (planned for M2; owner, 2026-12-22).**
  - *Today:* the archive is made from the same bounded decode as OCR (4096 px long side), so a 1200×14000 photo is only 351 px wide before archiving.
  - *Width-bounded strip decode:* bound the width, not the long side, and decode tall images in horizontal strips, so no canvas ever holds the full receipt.
  - *Archive parts:* a copy taller than one canvas is stored as page-sized parts with a small overlap (for example 1100×~3,800 px each) and viewed as one scrolling receipt.
  - *Capture limit:* software can't add detail the camera didn't capture. A 1 m receipt in one 12 MP photo has only about 320 px across it, about 8 px per character. The lab measures the character size of every receipt ("Character size" in the summary): `too small` below 10 px, `marginal` 10–16 px, `ok` 16 px or more. These bands are provisional until the iPhone run.
  - *Too-small warning:* when a capture is `too small`, the review screen tells the user to take the receipt in sections instead of saving an unreadable copy.
  - *Section capture:* 2–4 overlapping photos, or a folded receipt scanned on a flatbed in parts, saved as pages of one receipt. Moved from M6 to M2.
- The local draft keeps the received file until the archive copy is uploaded and verified, so a failed upload loses nothing.
