# Deployment

Production is the `receipts` Worker, the `receipts` D1 database and the private `receipt-images` R2 bucket. Atlas forwards `/receipts/*` to it.

## Release

```sh
pnpm test && pnpm typecheck && pnpm --filter @receipts/web test:e2e
cd apps/api
npx wrangler d1 migrations apply receipts --remote   # only when there is a new migration
pnpm run deploy
```

Apply a migration before the code that needs it. Migrations only add things, so the previous version keeps working.

## First setup

1. `npx wrangler d1 create receipts` and `npx wrangler r2 bucket create receipt-images`. Put the database ID in `apps/api/wrangler.jsonc`.
2. Apply the migrations and deploy.
3. Run `npx wrangler secret put` for each setting. Use the values Atlas uses:
   - `ACCESS_ISSUER`: the Zero Trust team address, such as `https://your-team.cloudflareaccess.com`
   - `ACCESS_AUD`: the Atlas Access application's audience tag
   - `OWNER_EMAIL`: the only email that may use Receipts
4. In Access, add `receipts/api/*` and `receipts/sign-in` to the **Atlas** application.
5. Deploy Atlas with its `RECEIPTS` service binding.

## Undo

`npx wrangler rollback --name receipts` restores the previous version. It doesn't change the database or pictures.

## Backup

**Receipts → ⋯ → Export everything** makes one ZIP with every picture as stored, `receipts.csv`, `items.csv`, `products.json`, `archive.jsonl` with complete records, `merchants.json`, `categories.json`, the reading results, and `manifest.json` with the SHA-256 of every file. Importing it again is not built yet. D1 also keeps its own restore points (`npx wrangler d1 time-travel`), but that doesn't cover pictures.
