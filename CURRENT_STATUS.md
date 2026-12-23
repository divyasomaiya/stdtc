# Current Status — DTC-SilverTouch

**Last Updated:** 2026-12-23 IST  
**Active Branch:** `v1.2-staging`  
**Production Branch:** `main` (`https://dtcst.clickworthybydtc.in/`, V1.1.0 — **unchanged**)  
**Target Version:** `1.2.0` (Hybrid Local + Cloud AutoSave & Backup)  
**Target Recurring Cost:** ₹0 (Free Tiers Only)

## Deployed Staging Resources (Cross-Account Architecture Preserved)
- **Production DNS / Domain:** `dtcst.clickworthybydtc.in` (managed under Cloudflare account `yapxyz19@gmail.com` — **untouched**)
- **Staging Backend Account:** `chhedadivya19@gmail.com` (`28748f971cad5e6d18e79dc53a2298e9`)
- **D1 Database:** `dtcst-staging-db` (`9546912b-bef3-4ca7-a5fa-92be882fbe90`, APAC, 0.10 MB, 8 tables verified)
- **Worker:** `dtcst-sync-staging`
- **Worker URL:** `https://dtcst-sync-staging.chhedadivya19.workers.dev`
- **Version ID:** `925b1092-1559-42b8-82f3-c991e74fe813`
- **Cron Trigger:** `0 21 * * *`
- **Proposed Google OAuth Callback:** `https://dtcst-sync-staging.chhedadivya19.workers.dev/api/drive/callback`
- **Protected Existing Resources:** `t-traxx-delhivery-mcp`, `t-traxx-oauth-state`, `t-traxx-oauth-v12` (**untouched**)

## Verified Tests
### Local Integration Suite (`worker/tests/integration.mjs`) — 10/10 PASS
- Real `node:sqlite` executing `worker/schema.sql` and `worker/src/index.js`.
- Verified health, CORS, `401` auth rejection, strict `ALLOW_TEST_BEARER` guard, `400` input validation, integer-paise expense push, idempotency, `409` stale revision conflict, attachment metadata + soft-delete tombstone, and `429 QUOTA_EXCEEDED`.

### Live Staging Smoke Tests (`worker/tests/smoke.mjs`) — 5/5 PASS
- `GET /api/health` => HTTP `200`, `ACAO: https://dtcst.clickworthybydtc.in`, `driveConfigured: false`
- `GET /api/sync/pull?since_rev=0` (no auth) => HTTP `401`
- `GET /api/drive/status` (no auth) => HTTP `401`
- `OPTIONS /api/sync/push` (allowed origin) => HTTP `204`, `ACAO: https://dtcst.clickworthybydtc.in`
- `OPTIONS /api/sync/push` (disallowed origin) => HTTP `204`, `ACAO: (none)`

## Consolidated Manual Checklist (When You Return)
1. **Google Cloud Console OAuth 2.0 Setup:**
   - Create/select a dedicated free-tier Google Cloud project and enable **Google Drive API**.
   - Configure OAuth Consent Screen with least-privilege scope: `https://www.googleapis.com/auth/drive.file`.
   - Set Authorized Redirect URI to:
     `https://dtcst-sync-staging.chhedadivya19.workers.dev/api/drive/callback`
   - Decide Consent Screen publishing status (*Testing* = 7-day refresh token expiry vs. *In Production* for unattended Cron backups).
2. **Set Worker Secrets (in authenticated CMD window — never commit to GitHub/Notion):**
   - `npx wrangler secret put GOOGLE_CLIENT_ID`
   - `npx wrangler secret put GOOGLE_CLIENT_SECRET`
   - `npx wrangler secret put TOKEN_ENCRYPTION_KEY` (random 32-byte key for AES-GCM refresh-token encryption)
   - `npx wrangler secret put AUTHORIZED_EMAILS` (allowlist for app session auth)
   - `npx wrangler secret put SESSION_SECRET` (random signing secret for session cookies/JWTs)
3. **Optional Isolated Backend Test Secret (staging only):**
   - Only if running authenticated remote smoke tests before Google Sign-In is wired, temporarily set `APP_AUTH_TOKEN` and `ALLOW_TEST_BEARER=true` (remove/disable afterward).
4. **Do NOT:**
   - Connect production `dtcst.clickworthybydtc.in` to `dtcst-staging-db`.
   - Enable R2, KV, or paid subscriptions without explicit approval.
   - Touch `yapxyz19@gmail.com` DNS or existing Delhivery MCP resources.
