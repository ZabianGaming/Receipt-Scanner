# Atlas handoff: add the Receipts tab

For the agent or developer working in the Atlas repo. Written 2026-12-27 against Atlas `c7735dc`.
Everything needed is in this file. The Receipts app is built separately, in
https://github.com/ZabianGaming/Receipt-Scanner. Its full design is
`docs/superpowers/specs/2026-12-27-receipts-in-atlas-design.md` there.

## What we're building

The owner wants the receipt archive to feel like part of Atlas: one iPhone icon, one sign-in and no
noticeable delay when switching. The two codebases stay separate, so a receipt release can't break
notes. This is a personal tool with **one user, the owner**.

```text
iPhone / PC browser
  │  one address, one Access sign-in
  ▼
atlas Worker ── /, /notes, /api/* ──► atlas-notes (D1), atlas-note-photos (R2)
  │
  └─ /receipts/* ── service binding ──► receipts Worker (no public address)
                                          ├─ its own page files
                                          ├─ receipts (D1)
                                          └─ receipt-images (R2)
```

**Decided by the owner**
- Receipts is a tab in Atlas, with its own Worker, database and photo bucket behind Atlas's address.
- Only the owner's email may sign in. There is no sharing, no roles and no invitations.

**Not part of this work:** changes to how notes, calendar or lists are stored or synced, receipt
spending in Finance, return deadlines in Calendar, and anything inside `/receipts/`.

## Rules for this work

- Follow Atlas's `AGENTS.md`. Work on a branch from an up-to-date `main`.
- **Treat a merge to `main` as a production release.** `docs/PHONE-NOTES.md` describes the `atlas`
  Worker as Git-connected. Get the owner's explicit approval for each merge.
- `atlas.toml` has the owner's uncommitted local settings. Leave it alone and never commit it.
- Both repos are public. Never commit the owner's email, tokens or credentials.
- Keep the Worker address, `ATLAS_ACCESS_*` variables and IndexedDB data unchanged, so the installed
  phone app keeps its notes.

## Order of work

| Step | Who | What | Can start |
|---|---|---|---|
| 0 | Owner | Set `OWNER_EMAIL`, check the Access policy | Now |
| 1 | Atlas | Owner-only check and the missing-page fix | Now. **Release only after step 0** |
| 2 | Owner | Add the Receipts paths to Access | Now. Required before step 3 is released |
| 3 | Atlas | Forward `/receipts/*` | Code now. **Release only after the `receipts` Worker exists** |
| 4 | Atlas | Tab, desktop link and docs | Code now. Release when the Receipts tab is usable (Receipts milestone M2) |

Use a separate branch and release for each of steps 1, 3 and 4, because they go live at different times.

## Step 0 — Owner: prepare sign-in

- [ ] In Cloudflare, open **Zero Trust → Access controls → Applications** and edit the Atlas
      application. Labels may differ slightly.
- [ ] Check that the **Allow** policy lists only your email.
- [ ] Leave the **Service Auth** policy in place. Desktop Atlas uses it to sync.
- [ ] Leave **Cookie settings → Cookie Path Attribute** off. When on, it forces a separate sign-in per path.
- [ ] From the Atlas folder, run the command below and enter the email you sign in to Atlas with when
      prompted. Current Atlas ignores this setting, so it's safe to add early.

      npx wrangler secret put OWNER_EMAIL --name atlas

- [ ] Confirm that `OWNER_EMAIL` appears in `npx wrangler secret list --name atlas`.

## Step 1 — Owner-only check and missing pages

**Why:** the Worker checks the Access token's signature, issuer and audience, but not whose it is.
Anyone the Access policy admits can read every note. A second check in the Worker means a policy
mistake alone can't expose them.

**Behavior**
- The `email` claim must match `OWNER_EMAIL`, ignoring case. Any other person gets 403, including at `/sign-in`.
- The desktop service token keeps working. It has no email and is recognized as it is today.
- If `OWNER_EMAIL` is missing, private routes return 503. They never fall back to open.
- **Releasing this before step 0 stops phone and desktop sync** until the secret is set.

**Missing pages:** unknown addresses currently return a server error (Cloudflare 1101). `phone/worker.mjs`
calls `env.ASSETS.fetch`, but `wrangler.jsonc` defines no such binding. Add `"binding": "ASSETS"` to
`assets` (shown in step 3). They should then return 404.

- [ ] Apply the step 1 parts of the [tested patch](#tested-patch).
- [ ] Add the `ASSETS` binding.
- [ ] Add `OWNER_EMAIL` to the deployment section of `docs/PHONE-NOTES.md`.
- [ ] Run `npm test`.
- [ ] After release, check that:
  - the phone syncs notes and calendar;
  - desktop Atlas still syncs, with no new errors in `%LOCALAPPDATA%\Atlas\atlas.log`;
  - an address such as `/no-such-page` returns 404.

## Step 2 — Owner: add the Receipts paths

Use the **same** Access application. Two applications on one hostname would share a cookie name and
could sign each other out.

- [ ] Add the Atlas hostname with path `receipts/api/*`.
- [ ] Add the Atlas hostname with path `receipts/sign-in`.
- [ ] Don't protect the rest of `/receipts/`. That page shell holds no data and must open offline.
- [ ] Check: in a private browser window, `/receipts/api/test` on the Atlas address redirects to sign-in.

The Receipts project will separately ask for the same two paths on its test address.

## Step 3 — Forward `/receipts/*`

**Behavior**
- `/receipts` redirects to `/receipts/`, keeping the query string.
- `/receipts/*` goes to the `RECEIPTS` service binding unchanged: method, headers, body and Access token.
- This happens before any Atlas sign-in or database work. Receipts verifies the token and owner itself.
- If Receipts is missing or fails, only that address shows a 503 message.
- Don't read the body or add processing here. The free plan allows 10 ms of CPU per request, and both
  Workers' time is added together. A forwarded request isn't billed as a second request.

`wrangler.jsonc` after steps 1 and 3 (only the changed parts):

```jsonc
"assets": {
  "directory": "./phone/public",
  "binding": "ASSETS",
  "run_worker_first": ["/calendar", "/calendar.html", "/calendar/", "/api/*", "/sign-in", "/receipts", "/receipts/*"]
},
"services": [{ "binding": "RECEIPTS", "service": "receipts" }],
```

- [ ] Apply the step 3 parts of the patch and the config above. Never create files under
      `phone/public/receipts/`.
- [ ] Before release, confirm with the Receipts project that the `receipts` Worker is deployed.
      Expect Atlas's deployment to fail if `services` names a Worker that doesn't exist.
- [ ] Leave Atlas's `_headers` file unchanged. Receipts sends its own page rules, because its text
      reader needs WebAssembly. Atlas's stricter rules stay.
- [ ] After release, check that `/receipts/` shows the Receipts page, and that notes and calendar still sync.

## Step 4 — The tab, desktop link and docs

**Phone tab bar**
- [ ] Add this link between **Recurring** and **Notes** in both `phone/public/index.html` and
      `phone/public/notes.html`. The `receipt` icon is already in `icons.svg`.

  ```html
  <a href="/receipts/" id="receipts-link"><svg class="icon" aria-hidden="true"><use href="/icons.svg#receipt"></use></svg>Receipts</a>
  ```

- [ ] Fit six tabs at 375 px wide by adjusting `.phone-nav` in `phone/public/notes.css`. Labels must be
      readable, on one line and not cut off, with touch targets at least 44 px in both directions. If
      that isn't possible, ask the owner before dropping or grouping a tab.
- [ ] Increase the `CACHE` version in `phone/public/sw.js` (currently `atlas-phone-shell-v25`), so
      installed phones get the new bar.
- [ ] Don't add `/receipts/` to `SHELL`. Receipts has its own service worker for that path, and
      Atlas's already ignores paths that aren't in `SHELL`.

**Desktop Atlas**
- [ ] Add a **Receipts** link to `templates/partials/shell_nav.html` using the `receipt` icon, which is
      already in `assets/icons.svg`. Open it with `target="_blank" rel="noopener"`, like existing external links.
- [ ] Show it only when `[phone_sync]` is configured. The address is `phone_sync.url` without its
      trailing slash, plus `/receipts/`. The owner's configured URL does end in a slash.
- [ ] `Shell::new` in `src/server/views.rs` doesn't receive the config today, and is called from the
      calendar, checklists, dashboard, notes and recurring handlers. `ShellFragment` in `dashboard.rs`
      re-renders the menu, so the link must survive that refresh too.
- [ ] Test the link with no config, and with a URL with and without a trailing slash.

**Docs**
- [ ] Update `docs/ROADMAP.md` and `docs/PHONE-NOTES.md` (Access paths, `RECEIPTS` binding, Receipts tab).

**Checks**
- [ ] `npm test`, `cargo test`, `cargo clippy --all-targets -- -D warnings`, then `scripts\build-exe.ps1`.
- [ ] On the iPhone, from the home screen icon: switch among all six tabs, confirm the app never opens a
      separate Safari page, sign in after the session expires, and open Receipts in airplane mode.
- [ ] Confirm notes typed before the update are still there.

## What Receipts relies on from Atlas

Check with the Receipts project before changing any of these:

| Item | Use |
|---|---|
| `/notes.css`, `/icons.svg`, `/Inter-Variable.woff2` | Loaded directly, so Receipts matches Atlas's look |
| Tab bar markup, link order and `.dock` / `.phone-nav` styles | Copied into the Receipts page. A tab change must be made in both repos |
| `OWNER_EMAIL`, Access issuer and audience | Same values, set separately on each Worker |
| Address prefix `/receipts/` | Belongs entirely to Receipts |

Both apps share one web address, so they also share browser storage. Receipts names its databases and
caches with a `receipts-` prefix. Neither app may clear all storage or caches. Atlas already deletes only
`atlas-phone-shell-` caches. A script flaw in one app could reach the other's data, so neither loads
third-party scripts.

## Undoing a release

- **Steps 1 and 3:** revert the commit on `main` and let it redeploy. Leaving `OWNER_EMAIL` set is harmless.
- **Step 4:** revert, then increase the `CACHE` version again. Don't reuse an old number.
- None of these steps changes Atlas's database or stored photos.

## Still to be confirmed by the Receipts trial

- Receipts' page files load correctly through the service binding.
- Signing in from the iPhone home-screen app returns to the Receipts tab.
- Combined CPU time stays under 10 ms for sign-in checks and photo uploads.

If one fails, step 3 may change, so don't release step 4 until the Receipts project confirms all three.

## Tested patch

Tried on a copy of Atlas `c7735dc`: all 13 phone tests passed, 11 existing and 2 new. It has **not** been
deployed, and `wrangler.jsonc` changes were not part of the trial. The `wrangler.jsonc`, page and
desktop changes are described in the steps above and aren't in this patch.

- **Step 1:** all of `access.mjs`; in `worker.mjs`, the import and the `desktop` / `isOwner` lines; in the
  tests, the fixture changes and the "only the owner" test.
- **Step 3:** in `worker.mjs`, `receiptsResponse` and the two `/receipts` checks; in the tests, the
  "Receipts requests" test.

```diff
diff --git a/phone/access.mjs b/phone/access.mjs
index 78127a9..746a5fb 100644
--- a/phone/access.mjs
+++ b/phone/access.mjs
@@ -8,7 +8,18 @@ export function accessSettings(env) {
   const audience = env.ATLAS_ACCESS_AUD;
   if (typeof issuer !== 'string' || !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer)
     || typeof audience !== 'string' || !/^[a-f0-9]{64}$/.test(audience)) return null;
-  return { issuer, audience };
+  const owner = typeof env.OWNER_EMAIL === 'string' ? env.OWNER_EMAIL.trim().toLowerCase() : '';
+  if (!owner.includes('@')) return null;
+  return { issuer, audience, owner };
+}
+
+export function isDesktop(claims) {
+  return claims.sub === '' && typeof claims.common_name === 'string'
+    && /^[a-f0-9]{32}\.access$/.test(claims.common_name);
+}
+
+export function isOwner(claims, owner) {
+  return typeof claims.email === 'string' && claims.email.toLowerCase() === owner;
 }
 
 export async function accessClaims(request, { issuer, audience }) {
diff --git a/phone/worker.mjs b/phone/worker.mjs
index a8972ff..133eb21 100644
--- a/phone/worker.mjs
+++ b/phone/worker.mjs
@@ -1,4 +1,4 @@
-import { accessSettings, accessClaims } from './access.mjs';
+import { accessSettings, accessClaims, isDesktop, isOwner } from './access.mjs';
 import { photoResponse } from './photos.mjs';
 import { calendarResponse, calendarChanges } from './calendar.mjs';
 import { dashboardResponse } from './dashboard.mjs';
@@ -104,12 +104,30 @@ async function save(db, id, draft, desktop) {
   return json({ note, conflict: await saveCopy(db, id, draft, draft.base) });
 }
 
+// Receipts is a separate Worker that does its own sign-in checks. Pass the request through unchanged,
+// and keep its failures away from the rest of Atlas.
+async function receiptsResponse(request, receipts) {
+  try {
+    if (receipts) return await receipts.fetch(request);
+  } catch (error) {
+    console.error('Receipts Worker failed', error?.message);
+  }
+  return new Response('Receipts is unavailable right now. The rest of Atlas still works.', {
+    status: 503,
+    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
+  });
+}
+
 export default {
   async fetch(request, env) {
     const url = new URL(request.url);
     if (['/calendar', '/calendar.html', '/calendar/'].includes(url.pathname)) {
       return new Response(null, { status: 302, headers: { Location: '/' + url.search } });
     }
+    if (url.pathname === '/receipts') {
+      return new Response(null, { status: 302, headers: { Location: '/receipts/' + url.search } });
+    }
+    if (url.pathname.startsWith('/receipts/')) return receiptsResponse(request, env.RECEIPTS);
     const signingIn = request.method === 'GET' && url.pathname === '/sign-in';
     if (!signingIn && !url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
     const access = accessSettings(env);
@@ -118,6 +136,8 @@ export default {
     }
     const claims = await accessClaims(request, access);
     if (!claims) return json({ error: 'Sign in to sync Atlas.' }, 401);
+    const desktop = isDesktop(claims);
+    if (!desktop && !isOwner(claims, access.owner)) return json({ error: 'This account cannot use Atlas.' }, 403);
     if (signingIn) {
       const destination = url.searchParams.get('return');
       const location = ['calendar', 'lists', 'recurring'].includes(destination)
@@ -126,8 +146,6 @@ export default {
     }
     const workspace = await env.NOTES.prepare('SELECT id FROM workspace WHERE singleton = 1').first('id');
     if (!workspace) return json({ error: 'Cloud sync database is not initialized.' }, 503);
-    const desktop = claims.sub === '' && typeof claims.common_name === 'string'
-      && /^[a-f0-9]{32}\.access$/.test(claims.common_name);
     if (['/api/calendar', '/api/calendar/changes', '/api/dashboard'].includes(url.pathname)) {
       if (url.pathname === '/api/dashboard') return dashboardResponse(request, env.NOTES, workspace, json, desktop);
       if (url.pathname === '/api/calendar/changes') return calendarChanges(request, env.NOTES, workspace, json, desktop);
diff --git a/phone/worker.test.mjs b/phone/worker.test.mjs
index eb0d3f7..7d57a59 100644
--- a/phone/worker.test.mjs
+++ b/phone/worker.test.mjs
@@ -12,8 +12,8 @@ const audience = 'a'.repeat(64);
 const keyPair = await generateKeyPair('RS256', { extractable: true });
 const jwk = { ...await exportJWK(keyPair.publicKey), kid: 'test-key', alg: 'RS256' };
 
-function assertion({ aud = audience, iss = issuer, expiry = '1h', desktop = false } = {}) {
-  return new SignJWT(desktop ? { sub: '', common_name: '1'.repeat(32) + '.access' } : {})
+function assertion({ aud = audience, iss = issuer, expiry = '1h', desktop = false, email = 'Owner@Example.com' } = {}) {
+  return new SignJWT(desktop ? { sub: '', common_name: '1'.repeat(32) + '.access' } : { email })
     .setProtectedHeader({ alg: 'RS256', kid: jwk.kid })
     .setIssuer(iss)
     .setAudience(aud)
@@ -33,6 +33,7 @@ async function fixture(t) {
   const env = {
     ATLAS_ACCESS_ISSUER: issuer,
     ATLAS_ACCESS_AUD: audience,
+    OWNER_EMAIL: 'owner@example.com',
     PHOTOS: {
       head: key => photos.get(key) ?? null,
       get: key => photos.get(key) ?? null,
@@ -76,7 +77,7 @@ async function fixture(t) {
       body: photo ?? (body && JSON.stringify(body)),
     },
   ), env);
-  return { call, desktop: await assertion({ desktop: true }) };
+  return { call, env, desktop: await assertion({ desktop: true }) };
 }
 
 test('Dashboard snapshots are private and only desktop can publish them', async t => {
@@ -292,3 +293,31 @@ test('typing through repeated syncs continues from the newest saved revision', (
   created = receivedNote(created, cloud('x', 1), created);
   assert.equal(type(created, 'xy', null).revision, 1);
 });
+
+test('only the owner and the desktop token can use the private routes', async t => {
+  const { call, env, desktop } = await fixture(t);
+  const other = await assertion({ email: 'someone@example.com' });
+  const unnamed = await assertion({ email: null });
+  for (const path of ['/api/notes', '/api/calendar', '/api/dashboard', '/api/photos/' + 'a'.repeat(32), '/sign-in']) {
+    assert.equal((await call(path, { token: other })).status, 403, path);
+    assert.equal((await call(path, { token: unnamed })).status, 403, path);
+  }
+  assert.equal((await call('/api/notes')).status, 200);
+  assert.equal((await call('/api/notes', { token: desktop })).status, 200);
+  delete env.OWNER_EMAIL;
+  assert.equal((await call('/api/notes')).status, 503);
+});
+
+test('Receipts requests go to the Receipts Worker and its failures stay contained', async t => {
+  const { call, env } = await fixture(t);
+  assert.equal((await call('/receipts?q=a')).headers.get('Location'), '/receipts/?q=a');
+  assert.equal((await call('/receipts/')).status, 503);
+  const seen = [];
+  env.RECEIPTS = { fetch: async request => { seen.push(request); return new Response('receipts'); } };
+  assert.equal(await (await call('/receipts/api/list?q=a')).text(), 'receipts');
+  assert.equal(new URL(seen[0].url).pathname, '/receipts/api/list');
+  assert.ok(seen[0].headers.get('Cf-Access-Jwt-Assertion'));
+  env.RECEIPTS = { fetch: async () => { throw new Error('down'); } };
+  assert.equal((await call('/receipts/')).status, 503);
+  assert.equal((await call('/api/notes')).status, 200);
+});
```
