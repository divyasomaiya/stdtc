# Sync Architecture — DTC-SilverTouch V1.2

## 1. Local-First Principle
IndexedDB (`DTC_SilverTouch_DB` v1, store `app_data`, key `MAIN_STATE`) remains the immediate source of truth for the UI. Cloud synchronization is asynchronous and non-blocking:
- Local saves **must** complete and be verified before reporting success to the user.
- If IndexedDB throws `QuotaExceededError` or fails, preserve previously saved state, preserve unsaved form inputs, and show a clear error.
- Cloud outages or quota exhaustion **never** block local saving or discard pending changes.

## 2. Proposed Data & Sync Model
### Records
- `companies`, `expenses`, `receipts`, `transfers` — each retains its existing ID and integer-paise fields, plus optional sync metadata:
  - `revision` (integer, incremented by server on accepted write)
  - `updatedAt` (ISO timestamp)
  - `deletedAt` (ISO timestamp or `null` — safe deletion tombstone)
  - `lastOpId` (UUID of last applied operation)

### Pending Queue (Local)
- Stored alongside local state (atomically persisted in the same IndexedDB transaction whenever possible).
- Each queued operation contains:
  - `opId` (unique UUID, guarantees server-side **idempotency**)
  - `entityType` (`company` | `expense` | `receipt` | `transfer` | `attachment`)
  - `entityId`
  - `action` (`upsert` | `delete` | `batch`)
  - `baseRevision` (for optimistic concurrency / conflict detection)
  - `payload`
  - `createdAt`, `retryCount`, `lastError`

## 3. Synchronization Integrity Rules
1. **Idempotency:** Server records processed `opId`s so retried requests after network drops never create duplicate expenses or receipts.
2. **Revision Checks:** Server validates `baseRevision === currentRevision`. Mismatches return HTTP `409 Conflict` with the server record.
3. **No Silent Last-Write-Wins:** Conflicting financial mutations are surfaced in a **Conflict Review** state for explicit user resolution.
4. **Atomic Related Records:** Reimbursements and their allocations (or transfers and related buckets) are committed in a single D1 batch/transaction.
5. **Safe Deletion Tombstones:** Deleted records are soft-deleted (`deleted_at`) so offline devices receive the deletion instead of re-uploading the record.
6. **Debouncing & Retry:** Outbound sync debounces rapid edits (2–3s) and retries with exponential backoff on `online` / app focus. No aggressive background polling.
7. **Initial Migration:** First-time cloud link presents a clear preview comparing local vs. cloud counts before uploading or pulling.

## 4. Payment Screenshot Attachments (Cross-Device)
Keeping screenshots only in local IndexedDB + periodic JSON backups is insufficient for full multi-device sync. V1.2 evaluates **Google Drive attachment storage** under `DTC-SilverTouch[-Staging]/Payment Proofs/`:
- Stable `attachmentId` and SHA-256 checksum recorded in D1 metadata.
- Authenticated retrieval via the Worker (or verified Drive API proxy) so screenshots are accessible across devices.
- Local IndexedDB cache for instant offline viewing.
- Persistent offline upload queue with retry on reconnect.
- **No Cloudflare R2** unless explicitly approved by the owner.
