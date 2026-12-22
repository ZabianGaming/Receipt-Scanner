# ADR 0003 — Platform verification for a Cloudflare free-plan deployment

Status: accepted for planning M1 (checked 2026-12-21). Re-check limits before the first production deploy.

The owner's goal is to run on the **Cloudflare free plan**. These facts come from the official docs on the date above. Anything still unconfirmed is marked **verify in M1**.

## Facts

| Service | Free-plan limit that matters | Source |
|---|---|---|
| Workers | **10 ms CPU per HTTP request** (I/O wait doesn't count); 128 MB memory per isolate; 100k requests/day; 50 subrequests/request; 3 MB compressed Worker bundle; 100 MB request body (account-plan dependent) | [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) |
| Workers | Buffering whole bodies (`request.arrayBuffer()`) is discouraged; stream large payloads | [Workers best practices](https://developers.cloudflare.com/workers/best-practices/workers-best-practices/) |
| D1 | 500 MB per database, 5 GB per account, 10 databases; **FTS5 supported**; D1 export now includes FTS5 tables (`dump_options.compatibility: sqlite3_cli_only`) | [D1 limits](https://developers.cloudflare.com/d1/platform/limits/), [SQL statements](https://developers.cloudflare.com/d1/sql-api/sql-statements/), [changelog 2026-11-12](https://developers.cloudflare.com/changelog/post/2026-11-12-d1-export-virtual-tables/) |
| R2 | 10 GB-month Standard storage, 1M Class A (writes), 10M Class B (reads) per month free; no egress fees; deletes free | [R2 pricing](https://developers.cloudflare.com/r2/pricing/) |
| Access (Zero Trust) | Free plan up to 50 users. A Worker can read identity via `ctx.access.getIdentity()` or verify `Cf-Access-Jwt-Assertion` against `<team>.cloudflareaccess.com/cdn-cgi/access/certs` (issuer + AUD) | [Zero Trust plans](https://www.cloudflare.com/plans/sase-zero-trust.md), [Validate JWTs](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/), [Access for Workers](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) |
| iOS storage | Home Screen web apps share the site's quota. `navigator.storage.persist()` is granted heuristically (more likely for Home Screen apps) and exempts the origin from eviction. Quota errors throw `QuotaExceededError` | [WebKit storage policy](https://webkit.org/?p=14403), [MDN quotas](https://developer.mozilla.org/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria) |

## Consequences for the design

1. **No CPU-heavy work in Workers.** At 10 ms per request, the Worker must not hash, resize, zip or parse large files.
   - **Uploads:** the client computes the SHA-256 of the file it uploads, the archive copy (ADR 0004). The Worker issues a short-lived, scoped presigned R2 `PUT` that carries the SHA-256 checksum, so R2 rejects mismatched bytes. The Worker then confirms object size and metadata with a `HEAD` before committing. **Verify in M1:** R2 presigned PUT with `x-amz-checksum-sha256`, and the CPU cost of a `HEAD` + D1 write.
   - **Thumbnails/previews** are generated on the client and uploaded as separate derivatives.
   - **Export** is assembled on the client. The Worker serves a paginated manifest/JSONL from D1 and streams (or presigns) each archive image. The browser writes the archive with the File System Access API on desktop, or with a streamed zip. Streaming pass-through uses little CPU. **Verify in M1:** JSONL page size that stays under 10 ms.
2. **D1 has room for decades.** Per receipt: about 5 KB of metadata plus about 3–10 KB of OCR text, which is roughly 10 MB a year at 730 receipts. Full layout/debug JSON (50–100 KB) goes to private R2, not D1. Search uses an **FTS5** table over merchant names/aliases, raw OCR text, notes and items.
3. **R2 free storage lasts about 5 years with originals; decades with archive copies.** Originals at 2 MB × 730 receipts ≈ 1.46 GB/year, plus previews at about 0.3 MB each (≈ 0.2 GB/year), so ≈ 1.7 GB/year against 10 GB free. ADR 0004 replaces originals and previews with one archive copy (≈ 0.3–0.7 MB) plus a small thumbnail, about 0.1–0.5 GB/year. Operations (about 3 Class A per receipt) are negligible.
4. **Authentication: Cloudflare Access, with an iOS standalone spike first.** Access is free for up to 50 users, needs no password code, and the Worker can verify identity server-side. **Risk:** community reports describe Access login redirects and session cookies misbehaving in iOS Home Screen (standalone) web apps. M1 starts with a spike on the owner's iPhone. If it fails, the fallback is to protect only `/api/*` with Access, sign in once in standalone mode via a same-origin `/login` page, and use long session durations. If that also fails, re-open the auth decision (Supabase Auth or similar) before building further.
5. **Offline drafts.** Call `navigator.storage.persist()` after install and show its result in Settings. Treat `QuotaExceededError` as a visible error. Never treat an unsynced draft as backed up.

## Cost checklist (free plan)

- [ ] Workers requests < 100k/day (expected: < 1k/day)
- [ ] No request exceeds 10 ms CPU (add a CPU-time check to M1 load tests)
- [ ] D1 database < 500 MB (dashboard shows usage; add a Settings diagnostic)
- [ ] R2 storage < 10 GB-month (about 5 years at current volume); alert at 8 GB
- [ ] R2 Class A < 1M/month, Class B < 10M/month
- [ ] Access seats ≤ 50
- [ ] Separate dev and prod D1 databases + R2 buckets (counts toward the 10-database limit)
- [ ] Re-check every row of this ADR against live docs before the first prod deploy
