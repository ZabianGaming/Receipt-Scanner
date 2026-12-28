# Receipts project instructions

- When the owner asks to scan over, clean up or name the items of their receipts, follow `docs/cleanup.md`.
- Checks: `pnpm test`, `pnpm typecheck` and `pnpm --filter @receipts/web test:e2e`. Releases are described in `docs/deployment.md`.
- This repository is public. Keep real receipts, their details and the owner's product list out of it, also from tests and docs. Private samples belong in `fixtures/private/`, which Git ignores.
