/**
 * DTC-SilverTouch V1.2 Staging Sync Worker (dtcst-sync-staging)
 *
 * Security & Integrity Guarantees:
 * - Application auth is strictly separate from Google Drive OAuth.
 * - Unauthorized requests are rejected with HTTP 401.
 * - All monetary amounts remain integer paise.
 * - Idempotent writes via unique opId recorded in sync_ops.
 * - Server-side optimistic concurrency via baseRevision (HTTP 409 Conflict on mismatch).
 * - Never performs silent last-write-wins on conflicting financial transactions.
 * - Soft-delete tombstones via deleted_at so offline devices sync deletions safely.
 * - Atomic multi-record writes via D1 db.batch().
 */

const ENTITY_TABLES = {
  company: "companies",
  expense: "expenses",
  receipt: "receipts",
  transfer: "transfers",
  attachment: "attachments_meta",
};

function getCorsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const allowOrigin = allowed.includes(origin) ? origin : "";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function jsonResponse(body, status, corsHeaders) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...corsHeaders,
    },
  });
}

function isAuthorized(request, env) {
  // Production/staging frontend MUST use session-based auth (Google Sign-In verified server-side
  // with an AUTHORIZED_EMAILS allowlist) — never embed a shared Bearer token in GitHub Pages.
  // APP_AUTH_TOKEN is strictly for isolated backend testing when ALLOW_TEST_BEARER === "true".
  const auth = request.headers.get("Authorization") || "";
  if (env.ALLOW_TEST_BEARER === "true" && env.APP_AUTH_TOKEN && env.APP_AUTH_TOKEN.length >= 16) {
    if (auth.startsWith("Bearer ")) {
      const token = auth.slice(7).trim();
      const expected = env.APP_AUTH_TOKEN;
      if (token.length === expected.length) {
        let diff = 0;
        for (let i = 0; i < token.length; i++) {
          diff |= token.charCodeAt(i) ^ expected.charCodeAt(i);
        }
        if (diff === 0) return true;
      }
    }
  }
  return false;
}

async function getGlobalRev(db) {
  const row = await db
    .prepare("SELECT value FROM sync_meta WHERE key = 'global_rev'")
    .first();
  return row ? parseInt(row.value, 10) || 0 : 0;
}

async function handlePull(url, env, corsHeaders) {
  const sinceRev = Math.max(0, parseInt(url.searchParams.get("since_rev") || "0", 10) || 0);
  const limit = Math.min(200, Math.max(1, parseInt(url.searchParams.get("limit") || "100", 10) || 100));
  const db = env.DB;

  const [globalRev, companies, expenses, receipts, transfers, attachments] =
    await Promise.all([
      getGlobalRev(db),
      db.prepare("SELECT * FROM companies WHERE global_rev > ? ORDER BY global_rev ASC LIMIT ?").bind(sinceRev, limit).all(),
      db.prepare("SELECT * FROM expenses WHERE global_rev > ? ORDER BY global_rev ASC LIMIT ?").bind(sinceRev, limit).all(),
      db.prepare("SELECT * FROM receipts WHERE global_rev > ? ORDER BY global_rev ASC LIMIT ?").bind(sinceRev, limit).all(),
      db.prepare("SELECT * FROM transfers WHERE global_rev > ? ORDER BY global_rev ASC LIMIT ?").bind(sinceRev, limit).all(),
      db.prepare("SELECT * FROM attachments_meta WHERE global_rev > ? ORDER BY global_rev ASC LIMIT ?").bind(sinceRev, limit).all(),
    ]);

  const changes = {
    companies: companies.results || [],
    expenses: expenses.results || [],
    receipts: receipts.results || [],
    transfers: transfers.results || [],
    attachments: attachments.results || [],
  };

  let maxSeen = sinceRev;
  for (const list of Object.values(changes)) {
    for (const row of list) {
      if (row.global_rev > maxSeen) maxSeen = row.global_rev;
    }
  }

  return jsonResponse(
    {
      ok: true,
      environment: env.ENVIRONMENT || "staging",
      sinceRev,
      limit,
      nextSinceRev: maxSeen,
      hasMore: maxSeen < globalRev,
      globalRev,
      changes,
    },
    200,
    corsHeaders
  );
}

async function handlePush(request, env, corsHeaders) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
  }

  const ops = Array.isArray(body?.operations) ? body.operations : [];
  if (ops.length === 0) {
    return jsonResponse({ ok: true, applied: [], conflicts: [], skipped: [] }, 200, corsHeaders);
  }
  if (ops.length > 100) {
    return jsonResponse({ ok: false, error: "Batch exceeds 100 operations limit" }, 400, corsHeaders);
  }

  const db = env.DB;
  const now = new Date().toISOString();
  let nextGlobalRev = await getGlobalRev(db);

  const applied = [];
  const conflicts = [];
  const skipped = [];
  const statements = [];

  for (const op of ops) {
    const { opId, entityType, entityId, action, baseRevision, payload } = op || {};
    const table = ENTITY_TABLES[entityType];

    if (!opId || !table || !entityId || (action !== "upsert" && action !== "delete")) {
      return jsonResponse(
        { ok: false, error: `Invalid operation payload for opId=${opId || "unknown"}` },
        400,
        corsHeaders
      );
    }

    // 1. Idempotency check
    const existingOp = await db
      .prepare("SELECT op_id, result_revision, result_global_rev FROM sync_ops WHERE op_id = ?")
      .bind(opId)
      .first();

    if (existingOp) {
      skipped.push({
        opId,
        reason: "already_applied",
        revision: existingOp.result_revision,
        globalRev: existingOp.result_global_rev,
      });
      continue;
    }

    // 2. Server-side revision check (optimistic concurrency)
    const current = await db
      .prepare(`SELECT * FROM ${table} WHERE id = ?`)
      .bind(entityId)
      .first();

    const currentRev = current ? current.revision : 0;
    const expectedRev = typeof baseRevision === "number" ? baseRevision : 0;

    if (currentRev !== expectedRev) {
      conflicts.push({
        opId,
        entityType,
        entityId,
        expectedRevision: expectedRev,
        serverRevision: currentRev,
        serverRecord: current || null,
      });
      continue;
    }

    // 3. Prepare atomic statement
    nextGlobalRev += 1;
    const newRev = currentRev + 1;

    if (action === "delete") {
      if (current) {
        statements.push(
          db
            .prepare(
              `UPDATE ${table} SET revision = ?, global_rev = ?, updated_at = ?, deleted_at = ?, last_op_id = ? WHERE id = ?`
            )
            .bind(newRev, nextGlobalRev, now, now, opId, entityId)
        );
      } else {
        statements.push(
          db
            .prepare(
              `INSERT INTO ${table} (id, data_json, revision, global_rev, updated_at, deleted_at, last_op_id) VALUES (?, '{}', ?, ?, ?, ?, ?)`
            )
            .bind(entityId, newRev, nextGlobalRev, now, now, opId)
        );
      }
    } else {
      const dataJson = JSON.stringify(payload || {});
      if (entityType === "expense" || entityType === "receipt") {
        const amountPaise = Number.isInteger(payload?.amountPaise) ? payload.amountPaise : 0;
        const companyId = payload?.companyId || null;
        statements.push(
          db
            .prepare(
              `INSERT INTO ${table} (id, company_id, amount_paise, data_json, revision, global_rev, updated_at, deleted_at, last_op_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)
               ON CONFLICT(id) DO UPDATE SET
                 company_id = excluded.company_id,
                 amount_paise = excluded.amount_paise,
                 data_json = excluded.data_json,
                 revision = excluded.revision,
                 global_rev = excluded.global_rev,
                 updated_at = excluded.updated_at,
                 deleted_at = NULL,
                 last_op_id = excluded.last_op_id`
            )
            .bind(entityId, companyId, amountPaise, dataJson, newRev, nextGlobalRev, now, opId)
        );
      } else if (entityType === "transfer") {
        const amountPaise = Number.isInteger(payload?.amountPaise) ? payload.amountPaise : 0;
        statements.push(
          db
            .prepare(
              `INSERT INTO transfers (id, amount_paise, data_json, revision, global_rev, updated_at, deleted_at, last_op_id)
               VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
               ON CONFLICT(id) DO UPDATE SET
                 amount_paise = excluded.amount_paise,
                 data_json = excluded.data_json,
                 revision = excluded.revision,
                 global_rev = excluded.global_rev,
                 updated_at = excluded.updated_at,
                 deleted_at = NULL,
                 last_op_id = excluded.last_op_id`
            )
            .bind(entityId, amountPaise, dataJson, newRev, nextGlobalRev, now, opId)
        );
      } else if (entityType === "company") {
        const name = typeof payload?.name === "string" ? payload.name : "";
        statements.push(
          db
            .prepare(
              `INSERT INTO companies (id, name, data_json, revision, global_rev, updated_at, deleted_at, last_op_id)
               VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
               ON CONFLICT(id) DO UPDATE SET
                 name = excluded.name,
                 data_json = excluded.data_json,
                 revision = excluded.revision,
                 global_rev = excluded.global_rev,
                 updated_at = excluded.updated_at,
                 deleted_at = NULL,
                 last_op_id = excluded.last_op_id`
            )
            .bind(entityId, name, dataJson, newRev, nextGlobalRev, now, opId)
        );
      } else if (entityType === "attachment") {
        statements.push(
          db
            .prepare(
              `INSERT INTO attachments_meta (id, owner_type, owner_id, file_name, mime_type, size_bytes, sha256, drive_file_id, revision, global_rev, updated_at, deleted_at, last_op_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
               ON CONFLICT(id) DO UPDATE SET
                 owner_type = excluded.owner_type,
                 owner_id = excluded.owner_id,
                 file_name = excluded.file_name,
                 mime_type = excluded.mime_type,
                 size_bytes = excluded.size_bytes,
                 sha256 = excluded.sha256,
                 drive_file_id = excluded.drive_file_id,
                 revision = excluded.revision,
                 global_rev = excluded.global_rev,
                 updated_at = excluded.updated_at,
                 deleted_at = NULL,
                 last_op_id = excluded.last_op_id`
            )
            .bind(
              entityId,
              payload?.ownerType || null,
              payload?.ownerId || null,
              payload?.fileName || null,
              payload?.mimeType || null,
              Number.isInteger(payload?.sizeBytes) ? payload.sizeBytes : null,
              payload?.sha256 || null,
              payload?.driveFileId || null,
              newRev,
              nextGlobalRev,
              now,
              opId
            )
        );
      }
    }

    statements.push(
      db
        .prepare(
          `INSERT INTO sync_ops (op_id, entity_type, entity_id, action, result_revision, result_global_rev, status, applied_at)
           VALUES (?, ?, ?, ?, ?, ?, 'applied', ?)`
        )
        .bind(opId, entityType, entityId, action, newRev, nextGlobalRev, now)
    );

    applied.push({ opId, entityType, entityId, revision: newRev, globalRev: nextGlobalRev });
  }

  if (statements.length > 0) {
    statements.push(
      db
        .prepare("UPDATE sync_meta SET value = ?, updated_at = ? WHERE key = 'global_rev'")
        .bind(String(nextGlobalRev), now)
    );
    await db.batch(statements);
  }

  const status = conflicts.length > 0 && applied.length === 0 ? 409 : 200;
  return jsonResponse(
    {
      ok: conflicts.length === 0,
      globalRev: nextGlobalRev,
      applied,
      conflicts,
      skipped,
    },
    status,
    corsHeaders
  );
}

export default {
  async fetch(request, env) {
    const corsHeaders = getCorsHeaders(request, env);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (path === "/api/health" && request.method === "GET") {
        return jsonResponse(
          {
            ok: true,
            service: "dtcst-sync-staging",
            environment: env.ENVIRONMENT || "staging",
            driveConfigured: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
          },
          200,
          corsHeaders
        );
      }

      // All non-health endpoints require valid application auth.
      if (!isAuthorized(request, env)) {
        return jsonResponse({ ok: false, error: "Unauthorized" }, 401, corsHeaders);
      }

      if (path === "/api/sync/pull" && request.method === "GET") {
        return await handlePull(url, env, corsHeaders);
      }

      if (path === "/api/sync/push" && request.method === "POST") {
        return await handlePush(request, env, corsHeaders);
      }

      if (path === "/api/drive/status" && request.method === "GET") {
        const configured = Boolean(
          env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.TOKEN_ENCRYPTION_KEY
        );
        const tokenRow = await env.DB.prepare(
          "SELECT scope, updated_at FROM oauth_tokens WHERE provider = 'google_drive'"
        ).first();
        return jsonResponse(
          {
            ok: true,
            oauthConfigured: configured,
            connected: Boolean(tokenRow),
            scope: tokenRow?.scope || null,
            folderRoot: env.DRIVE_ROOT_FOLDER || "DTC-SilverTouch-Staging",
            updatedAt: tokenRow?.updated_at || null,
          },
          200,
          corsHeaders
        );
      }

      return jsonResponse({ ok: false, error: "Not found" }, 404, corsHeaders);
    } catch (err) {
      const msg = err?.message || "Internal error";
      const isQuota = /quota|limit|exceeded/i.test(msg);
      return jsonResponse(
        {
          ok: false,
          error: isQuota ? "Cloud storage quota or rate limit reached" : "Server error",
          code: isQuota ? "QUOTA_EXCEEDED" : "INTERNAL_ERROR",
        },
        isQuota ? 429 : 500,
        corsHeaders
      );
    }
  },

  async scheduled(_event, env) {
    // Scheduled Google Drive backup trigger (active once OAuth secrets & refresh token exist).
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.TOKEN_ENCRYPTION_KEY) {
      return;
    }
    // Implementation will run after Google OAuth credentials are configured and verified.
  },
};
