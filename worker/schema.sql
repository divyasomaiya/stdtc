-- DTC-SilverTouch V1.2 Staging D1 Schema (dtcst-staging-db)
-- Integer paise ONLY for all monetary columns.
-- Soft-delete tombstones via deleted_at; revision increments on every accepted write.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS sync_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO sync_meta (key, value, updated_at)
VALUES ('global_rev', '0', '2026-12-23T00:00:00.000Z');

CREATE TABLE IF NOT EXISTS companies (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  data_json TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  global_rev INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  last_op_id TEXT
);

CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  company_id TEXT,
  amount_paise INTEGER NOT NULL,
  data_json TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  global_rev INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  last_op_id TEXT
);

CREATE TABLE IF NOT EXISTS receipts (
  id TEXT PRIMARY KEY,
  company_id TEXT,
  amount_paise INTEGER NOT NULL,
  data_json TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  global_rev INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  last_op_id TEXT
);

CREATE TABLE IF NOT EXISTS transfers (
  id TEXT PRIMARY KEY,
  amount_paise INTEGER NOT NULL,
  data_json TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  global_rev INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  last_op_id TEXT
);

CREATE TABLE IF NOT EXISTS attachments_meta (
  id TEXT PRIMARY KEY,
  owner_type TEXT,
  owner_id TEXT,
  file_name TEXT,
  mime_type TEXT,
  size_bytes INTEGER,
  sha256 TEXT,
  drive_file_id TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  global_rev INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  last_op_id TEXT
);

-- Idempotency log: prevents duplicate expenses/receipts on retried requests.
CREATE TABLE IF NOT EXISTS sync_ops (
  op_id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  result_revision INTEGER,
  result_global_rev INTEGER,
  status TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

-- Encrypted Google OAuth refresh tokens (AES-GCM using Worker secret TOKEN_ENCRYPTION_KEY).
-- Never store plaintext tokens in D1.
CREATE TABLE IF NOT EXISTS oauth_tokens (
  provider TEXT PRIMARY KEY,
  encrypted_refresh_token TEXT NOT NULL,
  iv_b64 TEXT NOT NULL,
  scope TEXT NOT NULL,
  expires_note TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_companies_global_rev ON companies(global_rev);
CREATE INDEX IF NOT EXISTS idx_expenses_global_rev ON expenses(global_rev);
CREATE INDEX IF NOT EXISTS idx_receipts_global_rev ON receipts(global_rev);
CREATE INDEX IF NOT EXISTS idx_transfers_global_rev ON transfers(global_rev);
CREATE INDEX IF NOT EXISTS idx_attachments_global_rev ON attachments_meta(global_rev);
