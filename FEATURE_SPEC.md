# Feature Specification — DTC-SilverTouch V1.2

**Version:** 1.2.0 (Planning / Staging)  
**Scope:** Hybrid Local + Cloud AutoSave, Multi-Device Sync, Payment Proof Sync & Google Drive Backups  
**Base Application:** Preserve all V1.1.0 accounting, UI/UX, reporting, and backup features.

## 1. Core Requirements
1. **Automatic Local Saving:** Immediate IndexedDB persistence (`DTC_SilverTouch_DB` v1) remains primary and independent of cloud availability.
2. **Automatic Cloud Synchronization:** Debounced sync to a dedicated Cloudflare Worker + D1 database after local edits.
3. **Offline Working & Persistent Queue:** Local mutations and their pending sync operations are persisted atomically wherever possible; retries run automatically when connectivity returns.
4. **Multi-Device Retrieval:** Signed-in devices fetch the canonical cloud state and safely reconcile against local pending operations.
5. **Authentication & Authorization:** Dedicated application auth and server-side authorization, kept strictly separate from Google Drive OAuth authorization.
6. **Sync Integrity:**
   - Unique operation IDs and idempotent server writes.
   - Server-side revision checks (`expected_revision`).
   - Atomic handling of related accounting records (e.g., receipt + allocations).
   - Conflict detection — never silent last-write-wins for conflicting financial records.
   - Safe deletion tombstones (`deleted_at`, `revision`).
   - Duplicate prevention for expenses and receipts.
   - Safe initial migration from existing local V1.0/V1.1 data.
7. **Payment Proof Screenshots:** Cross-device recoverability evaluated via Google Drive attachment storage using stable attachment IDs, SHA-256 integrity checks, authenticated retrieval, local caching, and offline upload queues. Do **not** enable Cloudflare R2 without explicit owner approval.
8. **Google Drive Backup & Recovery:**
   - Least-privilege `drive.file` scope.
   - Separate staging and production folder trees (`DTC-SilverTouch-Staging/` vs. `DTC-SilverTouch/`).
   - Manual **Save to Google Drive** and **Restore from Google Drive** (with preview & pre-restore backup).
   - Scheduled unattended backups via Cloudflare Cron Triggers (after OAuth refresh-token lifecycle verification).
   - Bounded historical backup retention.
9. **Sync Status Indicators:** Clear states: `Local only`, `Saved locally · Sync pending`, `Syncing…`, `Cloud synced`, `Offline`, `Quota / Error`, `Conflict needs review`.
10. **Backward Compatibility:** Preserve `backupFormatVersion: 1` (V1.0 & V1.1 imports), integer-paise accounting, `DTC-ST-₹-DD-MM-YY-HH-MM-SS.json` filename convention, CSV export, WhatsApp summary, and browser print reports.

## 2. Out of Scope / Guardrails
- No UI redesign.
- No modification of existing Delhivery MCP Cloudflare resources.
- No paid subscriptions, R2 activation, or production deployment without explicit owner approval.
