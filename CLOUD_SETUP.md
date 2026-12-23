# Cloud Setup — DTC-SilverTouch V1.2

## 1. Cloudflare Account Policy
- **Target Account Email:** `chhedadivya19@gmail.com`
- **Target Account ID:** `28748f971cad5e6d18e79dc53a2298e9`
- **Forbidden Account for SilverTouch:** Do **not** provision resources on `yapxyz19@gmail.com`.
- **Protected Existing Resources (DO NOT MODIFY/DELETE/REUSE):**
  - Worker: `t-traxx-delhivery-mcp`
  - D1: `t-traxx-oauth-state`
  - KV: `t-traxx-oauth-v12`

## 2. Quota & Limit Notes (Verify Before Provisioning)
Always distinguish between:
- **D1 Account-Wide Storage Allowance:** Total free storage across all D1 databases on the account (verify current plan & usage before provisioning).
- **D1 Individual Database Size Limit:** Maximum size per single database.
- **Worker Daily Request & Cron Quotas:** Free-tier limits shared across the account.

Target recurring cost: **₹0**. Do **not** activate paid plans or enable R2 billing without explicit owner approval.

## 3. Environment Isolation
| Resource | Staging | Production |
| --- | --- | --- |
| Git Branch | `v1.2-staging` | `main` |
| Cloudflare Worker | `dtcst-sync-staging` *(proposed)* | `dtcst-sync-prod` *(future, after approval)* |
| Cloudflare D1 | `dtcst-staging-db` *(proposed)* | `dtcst-prod-db` *(future, after approval)* |
| Google Drive Root | `DTC-SilverTouch-Staging/` | `DTC-SilverTouch/` |
| Data | Synthetic test data only | Real data (only after owner sign-off) |

## 4. Reconnecting / Adding Secondary Cloudflare Account
If the MCP client is authenticated to `yapxyz19@gmail.com` instead of `chhedadivya19@gmail.com`:
1. In your Antigravity / MCP plugin manager, **keep** the primary account if needed for other projects — or add/reconnect a Cloudflare auth profile signed in as `chhedadivya19@gmail.com`.
2. Alternatively, from the terminal using the official CLI (`cf` or `wrangler` when configured), authenticate a separate profile for `chhedadivya19@gmail.com` and verify `account_id = 28748f971cad5e6d18e79dc53a2298e9` before running any read/write commands.
3. Verify account identity, current plan, billing status, and existing resources before presenting the provisioning plan.

## 5. Google OAuth 2.0 Setup Requirements
1. Create a Google Cloud project dedicated to DTC-SilverTouch (free tier, no billing required for Drive API).
2. Enable **Google Drive API**.
3. Configure OAuth Consent Screen with least-privilege scope:
   - `https://www.googleapis.com/auth/drive.file`
4. Create an **OAuth 2.0 Client ID** (Web application) with authorized redirect URI pointing to the dedicated staging Worker callback URL.
5. **Publishing Status & Refresh Tokens:**
   - *Testing* mode refresh tokens expire after **7 days** (unsuitable for unattended scheduled backups).
   - *In Production* publishing is required for long-lived refresh tokens (only requesting `drive.file` keeps verification requirements minimal for personal use).
6. Store all secrets exclusively as **Cloudflare Worker Secrets** (never in GitHub, Notion, frontend code, or logs):
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_CLIENT_SECRET`
   - `TOKEN_ENCRYPTION_KEY` (32-byte key for AES-GCM encryption of refresh tokens at rest)
   - App authentication signing secret / session key
