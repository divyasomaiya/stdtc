# Current Status — DTC-SilverTouch

**Last Updated:** 2026-12-24 IST (Remote Session Recovery & Checkpoint)  
**Active Branch:** `v1.2-staging`  
**Production Branch:** `main` (`https://dtcst.clickworthybydtc.in/`, V1.1.0 — **unchanged**)  
**Target Version:** `1.2.0` (Hybrid Local + Cloud AutoSave & Backup)  
**Target Recurring Cost:** ₹0 (Free Tiers Only)

## Deployed Staging Resources (Cross-Account Architecture Preserved)
- **Production DNS / Domain:** `dtcst.clickworthybydtc.in` (managed under Cloudflare account `yapxyz19@gmail.com` — **untouched**)
- **Staging Backend Account:** `chhedadivya19@gmail.com` (`28748f971cad5e6d18e79dc53a2298e9`)
- **D1 Database:** `dtcst-staging-db` (`9546912b-bef3-4ca7-a5fa-92be882fbe90`, APAC)
- **Worker:** `dtcst-sync-staging`
- **Worker URL / Future Same-Origin Staging URL:** `https://dtcst-sync-staging.chhedadivya19.workers.dev`
- **Cron Trigger:** `0 21 * * *` (daily at 2:30 AM IST)
- **Google OAuth Callback:** `https://dtcst-sync-staging.chhedadivya19.workers.dev/api/drive/callback`
- **Protected Existing Resources:** `t-traxx-delhivery-mcp`, `t-traxx-oauth-state`, `t-traxx-oauth-v12` (**untouched**)

## Completed in Remote Session (Deployment-Ready on `v1.2-staging`)
1. **Live CORS Fix Verified:** `OPTIONS /api/sync/push` from `https://dtcst.clickworthybydtc.in` returned `HTTP 204` with `access-control-allow-credentials: true`.
2. **Google Sign-In & Session Issuance Implemented** ([`worker/src/index.js`](worker/src/index.js)):
   - `GET /api/auth/config` — exposes non-secret `googleClientId`, `authEnabled`, `environment`.
   - `GET /api/auth/session` — checks current cookie/Bearer session (`200`, `authenticated: true|false`).
   - `POST /api/auth/google` — verifies Google ID token via `oauth2.googleapis.com/tokeninfo`, checks `aud`, `email_verified`, and `AUTHORIZED_EMAILS`, and issues HMAC-SHA256 `dtcst_session` cookie (`HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=604800`).
   - `POST /api/auth/logout` — clears `dtcst_session` cookie.
   - Core Cloudflare auto-save remains strictly independent of Google Drive OAuth.
3. **Same-Origin Static Assets Hosting Configured** ([`worker/wrangler.jsonc`](worker/wrangler.jsonc), `worker/public/`):
   - Configured `"assets": { "directory": "./public", "binding": "ASSETS" }`.
   - Worker delegates non-`/api/` routes to `env.ASSETS.fetch(request)`.
   - `worker/package.json` includes `sync:assets` script copying only `index.html`, `sync-client.js`, and `sw.js` into `worker/public/`.
   - `index.html` auto-switches `apiBaseUrl` to `window.location.origin` when hosted on `*.workers.dev`.
   - `sync-client.js` now passes `credentials: "include"` on `flush()` and `pull()`, and preserves pending queue items on HTTP `401`.

## Verified Tests
- **`worker/tests/integration.mjs`:** **10/10 PASS**
- **`worker/tests/full-suite.mjs`:** **6/6 PASS**
- **`worker/tests/auth-sync-lifecycle.mjs` (new):** **8/8 PASS** (static asset fallback, `/api/auth/config`, `/api/auth/session`, Google token rejection for invalid/wrong-aud/non-allowlisted emails, hardened `HttpOnly; Secure; SameSite=Lax` cookie issuance, authenticated full sync lifecycle create→pull→edit→delete tombstone, logout cookie clear).
- **`worker/tests/smoke.mjs` (live staging):** **5/5 PASS** (`driveConfigured: true`, `401` auth enforcement, credentialed CORS allow/deny).

## Remaining Blockers / Owner Actions (Next Session)
1. **Cloudflare Authentication:** `wrangler` has no token in the remote VM. From an authenticated machine (or via a newly supplied scoped API token — **do not** reuse the previously exposed token):
   - Verify secret names: `npx wrangler secret list` (check if `SESSION_SECRET` is missing).
   - If `SESSION_SECRET` is missing, generate & set it: `npx wrangler secret put SESSION_SECRET`.
   - Deploy: `cd worker && npm run sync:assets && npx wrangler deploy`.
2. **Live Authenticated E2E Test:** Open `https://dtcst-sync-staging.chhedadivya19.workers.dev` from tablet/iPhone after deploy, sign in with Google, and verify create→D1→pull→edit→delete with synthetic data.
3. **Google Drive Publishing Status:** Confirm OAuth consent publishing status in Google Cloud Console (`dtc-silvertouch`) so daily Cron backups do not hit the 7-day Testing refresh-token expiry.

## Notion Handover Snippet (Sync Later)
- **Branch:** `v1.2-staging` (production `main` untouched)
- **Live CORS:** Already returning `Access-Control-Allow-Credentials: true`
- **Secret Note:** `SESSION_SECRET` was missing in the last verified secret list; verify with `wrangler secret list` before setting (do not mark all 5 secrets verified until confirmed).
- **New Code:** Same-origin static assets (`worker/wrangler.jsonc` + `worker/public/`), `/api/auth/{config,session,google,logout}` in `worker/src/index.js`, `credentials: "include"` in `sync-client.js`, 8/8 new lifecycle tests passing.
- **Next Step:** Authenticate Wrangler to `28748f971cad5e6d18e79dc53a2298e9`, verify/set `SESSION_SECRET`, deploy `dtcst-sync-staging`.
