# Changelog

Changes for DTC-SilverTouch are documented here.

## [1.2.0-staging] — Remote Session Recovery Checkpoint (2026-12-24)

- Implemented Google Sign-In and session management endpoints in `worker/src/index.js` (`GET /api/auth/config`, `GET /api/auth/session`, `POST /api/auth/google`, `POST /api/auth/logout`).
- Configured same-origin static assets hosting in `worker/wrangler.jsonc` (`assets.directory = "./public"`, `binding = "ASSETS"`) and `sync:assets` script in `worker/package.json`.
- Updated `sync-client.js` to send `credentials: "include"` on `flush()`/`pull()` and retain pending queue items on HTTP `401`.
- Updated `index.html` to auto-select `window.location.origin` as `apiBaseUrl` on `*.workers.dev`.
- Added `worker/tests/auth-sync-lifecycle.mjs` (8/8 PASS covering auth, hardened cookies, static asset fallback, and full sync lifecycle create→pull→edit→delete tombstone).
- Verified live staging Worker already returns `Access-Control-Allow-Credentials: true` on allowed origins (smoke 5/5 PASS).
- Updated `CURRENT_STATUS.md` with Notion handover snippet and `SESSION_SECRET` verification caveat.

## [1.2.0-staging] — Planning & Phase 1 Documentation (2026-12-23)

- Created `v1.2-staging` branch from `main` (`ba4955b`).
- Completed read-only audit of repository, IndexedDB schema, backup format, Notion workspace, and Cloudflare account status.
- Merged Mandatory Project Continuity Rules into `AGENTS.md` without removing existing instructions.
- Added `CURRENT_STATUS.md`, `FEATURE_SPEC.md`, `CLOUD_SETUP.md`, `SYNC_ARCHITECTURE.md`, and `BACKUP_MIGRATION.md`.
- Updated `README.md`, `SECURITY.md`, and `docs/TESTING.md` with V1.2 planning details.
- **No production code or cloud resources have been modified or provisioned.**

## [1.1.0] — November 2026

Updated the existing V1.0 single-file application while keeping the same local database and V1.0-compatible JSON backup format.

### Added
- Responsive mobile-height forms with an accessible scrollable content area and visible Save / Cancel actions.
- A choice between compact A4 portrait and detailed A4 landscape print layouts.
- Optional `categoryDetail` input when the expense category is **Other**.
- More explicit browser-storage status messaging and backup validation checks.

### Improved
- Modal background-scroll handling, touch targets, and narrow-screen layout.
- Error handling for IndexedDB persistence before confirming successful saves.
- JSON backup validation and a preview before replacing local data.
- CSV export support for the optional category detail.

### Compatibility
- Continued use of `DTC_SilverTouch_DB`, object store `app_data`, and key `MAIN_STATE`.
- Support for V1.0 JSON backups with `backupFormatVersion: 1`.
- Existing expense/receipt IDs, allocations, advance purposes and screenshot references are preserved on compatible restore.

## [1.0.0] — November 2026

### Initial release
- Personal and company-advance expense recording.
- Received money, reimbursement allocations and advance buckets by company/purpose.
- Dashboard with expenses, received amounts, outstanding reimbursement and available advance.
- Date-filtered accountant reports, CSV download, print/save-as-PDF and WhatsApp summary.
- Browser IndexedDB saving and manual JSON backup/restore including proof screenshots.

> The descriptions above reflect features present in the source. A release note is not a substitute for testing the app with a safely backed-up sample database.
