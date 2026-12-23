# Backup & Migration — DTC-SilverTouch V1.2

## 1. Backward Compatibility
- Maintain full compatibility with **V1.0 and V1.1** JSON backups (`backupFormatVersion: 1`).
- Keep the existing backup envelope:
  - `appName: "DTC-SilverTouch"`
  - `backupFormatVersion: 1`
  - `appVersion`
  - `exportedAt` (ISO timestamp)
  - `data: { companies, expenses, receipts, transfers, attachments }`
- New optional sync fields (`revision`, `deletedAt`, `categoryDetail`) default cleanly when missing in older backups.
- Keep the timestamped filename convention: `DTC-ST-₹-DD-MM-YY-HH-MM-SS.json`.

## 2. Google Drive Backup Structure
Environment-isolated folders created under the `drive.file` scope:
```text
DTC-SilverTouch-Staging/        # Staging only (synthetic data)
├── latest-backup.json
├── Historical Backups/         # Bounded retention (e.g., latest 30 snapshots)
└── Payment Proofs/             # Evaluated attachment storage

DTC-SilverTouch/                # Production only (after owner approval)
├── latest-backup.json
├── Historical Backups/
└── Payment Proofs/
```

## 3. Manual & Scheduled Backups
- **Manual Save to Google Drive:** Uploads a validated JSON backup snapshot and verifies upload success before updating the UI timestamp.
- **Manual Restore from Google Drive:** Downloads, parses, validates, displays a full preview (counts & totals), offers a local pre-restore backup, and requires explicit confirmation before replacing state.
- **Scheduled Unattended Backups (Cron Triggers):** Runs on a conservative schedule (e.g., daily) using encrypted refresh tokens stored in Worker Secrets/D1. If authorization expires or is revoked, log the error clearly and notify in the UI sync status — never claim backups succeeded if unverified.
- **Bounded Retention:** Prune oldest files inside `Historical Backups/` beyond the configured cap to keep Drive usage minimal.

## 4. Safe Restore & Disaster Recovery
1. Parse and validate `backupFormatVersion === 1` and all attachment references.
2. Display record counts and financial totals preview.
3. Warn that restore replaces the current dataset (never silently merges).
4. Offer download of current local state as a pre-restore backup.
5. Require explicit user confirmation.
6. Persist atomically to IndexedDB before reporting success.
7. Queue a controlled cloud reconciliation/upload only after local restore succeeds.
