# Real-device checklist

Record the device, iOS version, date and result for each run. Don't mark an item as passing without running it on a real device.

## M0 — OCR lab

| # | Check | Expected | iPhone / iOS | Result |
|---|---|---|---|---|
| 1 | Open `https://<pc-ip>:5173` in Safari | Page loads after accepting the dev certificate | | |
| 2 | Pick several photos from Photos | All selected; run starts | | |
| 3 | First run | Progress shows; engine downloads once (about 8 MB) | | |
| 4 | Second load in Airplane Mode (after a first run) | OCR still works from cache (lab has no service worker yet; note the result) | | |
| 5 | 48 MP photo (ProRAW off, max resolution) | Downscaled, no tab crash; or a clear decode error | | |
| 6 | HEIC from Files | Decodes, or shows "Unsupported or unreadable image (image/heic)" | | |
| 7 | Rotated/EXIF photo taken in landscape | Decoded upright | | |
| 8 | Cancel during a run | Stops within a few seconds; next run works | | |
| 9 | Export results JSON | File saves to Files | | |
| 10 | Home Screen shortcut launch | Lab works the same | | |
| 11 | Archive copy comparison on (default) | Summary shows a `· archive copy` row and a size line; no archive errors | | |
| 12 | "View copy" on faded and long receipts | Every printed line readable; nothing cut off at the edges | | |
| 13 | Archive accuracy vs original | Archive copy all-three count ≥ original's (ADR 0004 gate) | | |
| 14 | One long receipt (50 cm+) in a single photo | "Characters … px" shown under the file name; compare the band with how readable "View copy" is | | |

## M2 — upload formats and multi-receipt scans (planned)

Fill in the device column with the computer/browser for desktop rows.

| # | Check | Expected | Device / browser | Result |
|---|---|---|---|---|
| 1 | Upload an iPhone HEIC photo in Chrome on Windows | Converted in the browser and processed; original HEIC preserved | | |
| 2 | Upload an iPhone HEIC photo in Edge on Windows | Same as above | | |
| 3 | Upload a multi-page scanner PDF | Each page rendered locally; choose one receipt per page or one multi-page receipt | | |
| 4 | Upload a digital e-receipt PDF with real text | Text used without OCR; fields filled | | |
| 5 | Flatbed scan of 3 receipts, lid open or dark backing | Three crop boxes proposed; three receipts saved, each linked to the one source scan | | |
| 6 | Flatbed scan with the white lid closed | Detection may miss receipts; boxes can be added/adjusted by hand | | |
| 7 | Same multi-receipt scan on iPhone Safari | Same as rows 5–6 | | |

## Receipts in Atlas

Open Atlas from its home-screen icon for every check.

| # | Check | Expected | iPhone / iOS | Result |
|---|---|---|---|---|
| 1 | Open the Receipts tab, then every other tab | No Safari page opens, no second sign-in | | |
| 2 | Sign in again after the session expired | Returns to Receipts | | |
| 3 | Take a photo of a receipt | Upright, cropped to the receipt; store, date and total filled in | | |
| 4 | Save it and open it | Every printed line readable | | |
| 5 | Take a long receipt in two or three pictures | One receipt with all pictures in order | | |
| 6 | Airplane mode: open Receipts, add and save a receipt | It waits under "Not saved yet" and uploads after reconnecting | | |
| 7 | Close Atlas while a receipt is being read, then reopen it | Reading continues | | |
| 8 | Export everything, then Save the file | The share sheet offers Save to Files | | |
| 9 | Drag the crop corners, and turn the picture | Follows the finger; the page doesn't scroll | | |
