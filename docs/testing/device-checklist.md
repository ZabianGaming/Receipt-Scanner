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
