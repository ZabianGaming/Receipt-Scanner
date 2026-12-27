# Receipts inside Atlas — Design

Status: **awaiting owner approval** (approach picked 2026-12-27).
Extends `docs/handoff.md`. Where the two differ, this document wins.

## Intent

The owner already runs Atlas, a notes, calendar and reminders app, as an iPhone home-screen app backed by a Cloudflare Worker. Receipts should feel like part of it: one icon, one sign-in, no noticeable delay when switching. The two codebases stay separate so a receipt release can't break notes.

**Goals**
- A Receipts tab in the Atlas phone app at `/receipts/`, matching Atlas's look.
- Only the owner can sign in, enforced by Cloudflare Access and again in each Worker.
- Separate code, database, photo bucket and releases.
- Stays within the Cloudflare free plan.

**Non-goals**
- Household sharing, invitations and roles.
- Changing how Atlas stores or syncs notes and calendar.
- Receipt spending in Atlas Finance, or return deadlines in Calendar. Possible later.

**It has failed if** a receipt problem takes down notes, receipts are readable without the owner's sign-in, or switching tabs feels like opening a different app.

## Approaches

| Approach | Trade-off |
|---|---|
| **1. Receipts tab with its own Worker behind Atlas's address (picked by the owner)** | One app to use and isolated releases. Costs one small forwarding rule in Atlas, and the tab bar is maintained in both repos. |
| 2. Merge the code into Atlas | One deployment, but it mixes a Rust and plain-JavaScript repo with a TypeScript monorepo, and ties notes to every receipt release. |
| 3. Two separate apps | Simplest, but two icons and nothing shared on screen. |

## What exists today (checked 2026-12-27)

- Atlas's Worker `atlas` serves the phone app from a `workers.dev` address. It has a D1 database `atlas-notes` and an R2 bucket `atlas-note-photos`, so R2 is already enabled.
- Cloudflare Access protects only `/api/*` and `/sign-in`. The page shell is public and contains no data.
- Atlas's Worker verifies the Access token's signature, issuer and audience, but **not the email**. Anyone the Access policy admits can read all notes.
- Atlas's page rules (CSP) allow only its own scripts, with no WebAssembly, so OCR can't run on Atlas's pages.
- Atlas pages that don't exist return a server error (1101) instead of "not found". The Worker calls `env.ASSETS`, but `wrangler.jsonc` doesn't define that binding.

## Architecture

```text
iPhone / PC browser
  │  one address, one Access sign-in
  ▼
atlas Worker ── /, /notes, /api/* ──► atlas-notes (D1), atlas-note-photos (R2)
  │
  └─ /receipts/* ── service binding ──► receipts Worker (no public address)
                                          ├─ page files
                                          ├─ receipts (D1)
                                          └─ receipt-images (R2)
```

- **Forwarding:** Atlas's Worker sends `/receipts` and `/receipts/*` through a service binding before any of its own logic. `/receipts` redirects to `/receipts/`. If the binding fails, only the Receipts tab shows an error.
- **Receipts Worker (production):** `workers_dev: false` and `preview_urls: false`, so Atlas is the only way in. It still verifies every request itself and never trusts Atlas to have done so.
- **Paths:** `/receipts/` is the page shell, `/receipts/api/*` is private data, and `/receipts/sign-in` starts sign-in and returns to the tab.

## Sign-in and security

1. **One Access application.** `/receipts/api/*` and `/receipts/sign-in` are added to the existing Atlas application. It has one session, so there is no second sign-in. Two applications on one hostname would share a cookie name and could sign each other out. The Cookie Path setting must stay off, because it forces a new sign-in per path.
2. **Owner check in both Workers.** After verifying the token, each Worker compares its `email` claim, case-insensitively, with an `OWNER_EMAIL` secret.
   - A valid token with another email gets 403.
   - A missing secret gets 503. Nothing falls back to open.
   - Atlas keeps accepting its desktop service token. Receipts refuses service tokens.
   - The email is stored only as a Cloudflare secret, because both repos are public.
3. **Writes** need a same-origin `Origin`, no cross-site `Sec-Fetch-Site`, and a custom request header.
4. **Page rules.** The Receipts Worker sets its own CSP: Atlas's policy plus `'wasm-unsafe-eval'` for scripts, and same-origin workers. All network access stays on the same origin. Atlas's policy doesn't change.
5. **Accepted trade-off.** Both apps share one web address, so a script flaw in one could reach the other's data with the owner's session. Neither loads third-party scripts.

## Data

- **No household layer.** `households`, `memberships`, `household ID` columns and roles are dropped from the first schema. Adding sharing later would need a migration.
- `receipt_history` still records what changed and when, without an actor.
- Object keys become `receipts/{receiptId}/archive/{fileId}.jpg`, with matching thumbnail keys.
- The source-file/receipt split, archive copy (ADR 0004), revision checks and duplicate detection are unchanged. Revision checks still matter because the owner uses a phone and a PC.
- Unlike notes, receipts live in the cloud, not in desktop Atlas's `data/` folder. The full export (M4) is the backup.

### Uploads (replaces presigned URLs in ADR 0003)

The browser sends the archive copy to the Receipts Worker, which streams it to R2 with the browser's SHA-256 so R2 can check the bytes. This needs no R2 access keys and no cross-origin rules. Copies are about 0.3–0.7 MB, and a long receipt is sent one part at a time. `Content-Length` is required and capped at 10 MB. The Worker then confirms the stored size and checksum before marking the file complete.

## The app

```text
┌──────────────────────────────┐
│ Receipts                  ＋ │  ＋ = scan or import
│ [Search merchant, item…    ] │
│ December 2026                │
│  Home Depot   Dec 24  $84.12 │
│  Publix       Dec 22  $41.07 │
│ November 2026                │
│  …                           │
├──────────────────────────────┤
│ Today Cal Lists Recur Receipts Notes │
└──────────────────────────────┘
```

- **Tab bar:** six tabs. Label size and spacing are adjusted so all six fit a 375 px wide iPhone with at least 44 px touch targets. If they don't fit legibly, tell the owner before dropping or grouping one.
- **Inside Receipts:** Merchants and Settings are reached from the page header, not from a second bottom bar.
- **Matching look:** the page uses Atlas's `/notes.css` and `/icons.svg`, plus a small stylesheet for receipt-only parts. Atlas already has a receipt icon. Theme follows Atlas.
- **Speed:** Receipts has its own service worker limited to `/receipts/`, which saves the page shell so it opens without the network. Atlas's service worker already ignores paths it doesn't know. The shared stylesheet and icons are shown from the saved copy and refreshed in the background.
- **OCR files** download only when the first scan starts, then stay cached.
- **Private data:** API responses and receipt images are not stored by the service worker. The receipt list keeps a small saved copy in IndexedDB so it appears immediately. Signing out clears it, after a warning if drafts are unsent.
- **Desktop Atlas:** a Receipts link that opens the online page in the browser. It appears only when phone sync is configured, using that address.

## Environments

| | Development | Production |
|---|---|---|
| Worker | `receipts-dev`, its own `workers.dev` address | `receipts`, reachable only through Atlas |
| Database / bucket | `receipts-dev` / `receipt-images-dev` | `receipts` / `receipt-images` |
| Sign-in | Same Access application, `/receipts/api/*` and `/receipts/sign-in` on the dev address | Same Access application |
| Data | Synthetic receipts only | Real receipts, only after M1's access tests pass |

Dev serves a build-time copy of Atlas's stylesheet and icons. This uses three of the account's ten free databases.

## Limits

- Free limits (100,000 requests/day, 10 ms CPU per request, 10 GB of R2) are treated as shared with Atlas and other Workers on the account.
- A forwarded request isn't billed as a second request, but the CPU time of both Workers is added together. Atlas's forwarding therefore stays a plain pass-through.

## Work order

1. **Spike on dev, then behind Atlas:** forwarding, sign-in and upload with a synthetic image. It must answer:
   - Does sign-in work from the iPhone home-screen app and return to Receipts?
   - Are page files served correctly through the service binding?
   - Does OCR start under the new page rules?
   - Does R2 reject an upload with the wrong checksum? The docs don't say what happens. If it doesn't, the Worker compares checksums and deletes the bad file.
   - Is combined CPU time under 10 ms for sign-in checks and uploads?
2. **M1:** schema, API and access tests.
3. **M2:** scan, review and save in the Receipts tab.

Atlas's changes are made on a branch in the Atlas repo: forwarding, owner check, the missing `ASSETS` binding, the sixth tab and the desktop link. Steps: `docs/atlas-handoff.md`. `OWNER_EMAIL` is set **before** Atlas's owner check is deployed, otherwise the phone would be locked out. The tab goes live only once Receipts is usable (M2).

M1 no longer waits for the iPhone receipt test, because it doesn't depend on OCR results. M2 does.

## Testing

- **Access:** no token, bad signature, wrong audience, expired token, wrong email, service token and missing secret are each refused, on every private route.
- **Atlas:** its existing tests pass. New tests cover forwarding, a failing Receipts Worker leaving notes working, and the owner check with the desktop token still accepted.
- **iPhone:** open from the home screen, switch among all six tabs, sign in after expiry, and open Receipts in airplane mode.

## Left to the builder

Table and index details, API shapes, exact tab bar sizing, and the receipt-only styles.
