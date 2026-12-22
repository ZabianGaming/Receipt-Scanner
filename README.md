# Receipt Archive

Personal, household-shared receipt archive: an iPhone-first PWA with on-device OCR, Cloudflare-hosted storage and full data export. See `docs/handoff.md` for the specification and `docs/superpowers/plans/` for the roadmap.

## Development (Windows 11, macOS or Linux)

Requires Node 22 and pnpm 10.

```sh
pnpm install
pnpm test        # unit tests
pnpm typecheck
```

Real receipt images belong only in `fixtures/private/` (gitignored). This repository is public.
