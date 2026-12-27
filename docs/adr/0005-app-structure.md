# ADR 0005 — App structure and libraries

Status: accepted (2026-12-27)

## Decisions

- **Plain TypeScript and DOM instead of React.** Switching from an Atlas tab has to feel instant. The app opens with about 31 KB of compressed script, and it follows the same approach as Atlas's phone pages. The parser, matching and image code never depended on a framework.
- **One Worker for pages and API.** `run_worker_first` sends every request through it, so it can add Receipts' own page rules (Atlas's, plus WebAssembly for the text reader).
- **Uploads go through the Worker to R2 with the browser's SHA-256.** Checked in Cloudflare's local runtime: R2 refuses damaged, short and oversized files. This replaces the presigned addresses in ADR 0003.
- **Pictures are kept on the device as bytes, not file objects.** Safari can refuse to store file objects in IndexedDB, for example in private windows. They have their own store, so typing doesn't rewrite them.
- **Reading works on strips up to 1500 px wide.** Archive copies are cut into parts of at most 3800 px with 100 px of overlap, so long receipts keep their detail (ADR 0004).
- **No cloud development environment.** `pnpm --filter @receipts/web start` runs the real Worker code with temporary storage. Only production exists in Cloudflare, reached through Atlas.

## Libraries added

| Package | Version | Why | License |
|---|---|---|---|
| jose | 6.3.1 | Verifies the Access token, same as Atlas | MIT |
| pdfjs-dist | 6.5.438 | Draws PDF pages and reads their text | Apache-2.0 |
| libheif-js | 1.23.7 | Opens HEIC photos where the browser can't. Loaded as a separate file only then | LGPL-3.0 |
| wrangler | 4.173.1 | Database updates and deployment | MIT or Apache-2.0 |

All are served from Atlas's address and pinned to exact versions.
