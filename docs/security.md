# Security notes

- **Who gets in:** Cloudflare Access protects `/receipts/api/*` and `/receipts/sign-in` on Atlas's address. The Worker checks every private request again: token signature, issuer, audience, expiry, and that the email is `OWNER_EMAIL`. Service tokens are refused. A missing setting closes the API with 503.
- **No public address:** `workers_dev` and `preview_urls` are off. Atlas's service binding is the only way in, but the Worker never relies on that.
- **Changes** need the page's own origin, no cross-site marker and an `X-Receipts` header.
- **Uploads** must match the size and SHA-256 registered before them, and are at most 10 MB each.
- **Pages** allow only same-origin scripts, plus WebAssembly. Nothing is loaded from another site.
- **On the device:** new receipts stay in IndexedDB until the server has confirmed every file. The list, merchants and the last 30 opened receipts (details, not pictures) are kept for offline use. Signing out removes those copies. Pictures may stay in the browser's private cache for up to a day. The service worker never stores receipt data.
- **Item names:** when **Find names** is tapped, the store's name and the words of unnamed items are sent to Cloudflare Workers AI, which doesn't keep them. Pictures, prices, codes and long numbers are not (ADR 0006). Remove the `ai` binding to turn this off.
- **Cleanup:** `pnpm cleanup` runs on the owner's computer, only when asked, with Wrangler's sign-in. It reads receipts and pictures, and changes only items, names and products, or a detail the owner agreed to. The assistant that runs it sees the full pictures, so they reach its provider (ADR 0007). Copies on the computer are in the temporary folder until `pnpm cleanup done`.
- **Logs** contain error messages only, never receipt contents.
- **Settings** (`ACCESS_ISSUER`, `ACCESS_AUD`, `OWNER_EMAIL`) are Worker secrets. This repository is public, so they must not be written here.
- **Shared address:** Atlas and Receipts share one web address, so a script flaw in one could reach the other's data. Neither loads third-party scripts.
