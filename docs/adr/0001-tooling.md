# ADR 0001 — Monorepo tooling and pinned versions

Status: accepted (2026-12-21)

## Decision

- **pnpm 10 workspaces** (`packages/*`, `apps/*`) on **Node 22**. Internal packages are consumed as TypeScript source (`"exports": "./src/index.ts"`); nothing is pre-built.
- **TypeScript 7 (native compiler)**, strict, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`. Pure packages compile against `lib: ES2023` with no DOM lib, so DOM use fails typecheck.
- **Vitest** with root `test.projects` (the old `vitest.workspace` file is deprecated).
- **Playwright** (Chromium + WebKit) for browser e2e; WebKit approximates iOS Safari but never replaces real-iPhone testing.
- **Exact pins** (`save-exact=true`). Version policy: newest release published at least two weeks before adoption.

| Package | Version | Why |
|---|---|---|
| typescript | 7.0.2 | Native compiler, fast typecheck on Windows |
| vitest | 5.1.2 | Unit/integration tests |
| vite | 8.4.1 | OCR lab / PWA dev server and build |
| @playwright/test | 1.65.2 | Chromium + WebKit e2e, synthetic image rendering |
| tesseract.js | 7.0.0 | v1 OCR engine (see ADR 0002) |
| tesseract.js-core | 7.0.0 | WASM core matching tesseract.js 7 |
| @tesseract.js-data/eng | 1.0.0 | English traineddata served from our own origin |
| @vitejs/plugin-basic-ssl | 2.3.0 | HTTPS dev server so an iPhone on the LAN gets a secure context |
| @types/node | 22.20.7 | Matches Node 22 runtime |

## Guards

`tools/boundaries.test.ts` fails if a pure package (`domain`, `ocr-core`, `receipt-parser`, `merchant-profiles`, `ocr-eval`, `fixtures`) imports React, Tesseract, Cloudflare or browser-edge packages, references DOM globals, or if `fixtures/private/` stops being gitignored. The GitHub repository is public, so real receipts must never be committed.

## Consequences

Windows 11 is the primary dev OS: scripts are Node `.mjs`, never bash-only. `.gitattributes` normalizes text to LF.
