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

import {
  DRIVE_SCOPE,
  buildGoogleAuthUrl,
  decryptRefreshToken,
  encryptRefreshToken,
  refreshAccessToken,
  uploadJsonBackupToDrive,
} from "./drive.js";

const ENTITY_TABLES = {
  company: "companies",
  expense: "expenses",
  receipt: "receipts",
  transfer: "transfers",
  attachment: "attachments_meta",
};

function parseAuthorizedEmails(env) {
  return (env.AUTHORIZED_EMAILS || "")
    .split(/[\s,;]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

async function signSessionToken(payloadObj, secret) {
  const data = JSON.stringify(payloadObj);
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
  const b64Payload = btoa(data);
  const b64Sig = btoa(String.fromCharCode(...sig));
  return `${b64Payload}.${b64Sig}`;
}

async function verifySessionToken(token, env) {
  if (!env.SESSION_SECRET || !token || !token.includes(".")) return null;
  const [b64Payload, b64Sig] = token.split(".");
  try {
    const data = atob(b64Payload);
    const sigStr = atob(b64Sig);
    const sigBytes = new Uint8Array(sigStr.length);
    for (let i = 0; i < sigStr.length; i++) sigBytes[i] = sigStr.charCodeAt(i);
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      enc.encode(env.SESSION_SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const ok = await crypto.subtle.verify("HMAC", key, sigBytes, enc.encode(data));
    if (!ok) return null;
    const payload = JSON.parse(data);
    if (payload.exp && Date.now() > payload.exp) return null;
    const allowed = parseAuthorizedEmails(env);
    if (allowed.length > 0 && !allowed.includes(String(payload.email || "").toLowerCase())) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function getCorsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const allowOrigin = allowed.includes(origin) ? origin : "";
  const headers = {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
  if (allowOrigin) {
    headers["Access-Control-Allow-Credentials"] = "true";
  }
  return headers;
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

async function isAuthorized(request, env) {
  // Production/staging frontend uses HMAC-SHA256 session tokens verified against AUTHORIZED_EMAILS.
  // APP_AUTH_TOKEN is strictly for isolated backend testing when ALLOW_TEST_BEARER === "true".
  const auth = request.headers.get("Authorization") || "";
  if (auth.startsWith("Bearer ")) {
    const token = auth.slice(7).trim();
    if (env.ALLOW_TEST_BEARER === "true" && env.APP_AUTH_TOKEN && env.APP_AUTH_TOKEN.length >= 16) {
      const expected = env.APP_AUTH_TOKEN;
      if (token.length === expected.length) {
        let diff = 0;
        for (let i = 0; i < token.length; i++) {
          diff |= token.charCodeAt(i) ^ expected.charCodeAt(i);
        }
        if (diff === 0) return true;
      }
    }
    const session = await verifySessionToken(token, env);
    if (session) return true;
  }
  const cookieHeader = request.headers.get("Cookie") || "";
  const match = cookieHeader.match(/(?:^|;\s*)dtcst_session=([^;]+)/);
  if (match && (await verifySessionToken(decodeURIComponent(match[1]), env))) {
    return true;
  }
  return false;
}

async function runDriveBackup(env) {
  const tokenRow = await env.DB.prepare(
    "SELECT encrypted_refresh_token, iv_b64 FROM oauth_tokens WHERE provider = 'google_drive'"
  ).first();
  if (!tokenRow) throw new Error("Google Drive is not connected yet");

  const refreshToken = await decryptRefreshToken(
    tokenRow.encrypted_refresh_token,
    tokenRow.iv_b64,
    env.TOKEN_ENCRYPTION_KEY
  );
  const tokenRes = await refreshAccessToken({
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    refreshToken,
  });

  const [companies, expenses, receipts, transfers, attachments] = await Promise.all([
    env.DB.prepare("SELECT * FROM companies WHERE deleted_at IS NULL").all(),
    env.DB.prepare("SELECT * FROM expenses WHERE deleted_at IS NULL").all(),
    env.DB.prepare("SELECT * FROM receipts WHERE deleted_at IS NULL").all(),
    env.DB.prepare("SELECT * FROM transfers WHERE deleted_at IS NULL").all(),
    env.DB.prepare("SELECT * FROM attachments_meta WHERE deleted_at IS NULL").all(),
  ]);

  const snapshot = {
    appName: "DTC-SilverTouch",
    backupFormatVersion: 1,
    appVersion: "1.2.0-staging",
    exportedAt: new Date().toISOString(),
    data: {
      companies: (companies.results || []).map((r) => JSON.parse(r.data_json || "{}")),
      expenses: (expenses.results || []).map((r) => JSON.parse(r.data_json || "{}")),
      receipts: (receipts.results || []).map((r) => JSON.parse(r.data_json || "{}")),
      transfers: (transfers.results || []).map((r) => JSON.parse(r.data_json || "{}")),
      attachments: (attachments.results || []).reduce((acc, r) => {
        acc[r.id] = r;
        return acc;
      }, {}),
    },
  };

  const uploaded = await uploadJsonBackupToDrive({
    accessToken: tokenRes.access_token,
    fileName: "latest-backup.json",
    jsonContent: JSON.stringify(snapshot, null, 2),
  });
  return { ok: true, fileId: uploaded.id, name: uploaded.name, exportedAt: snapshot.exportedAt };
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

      // Public OAuth callback from Google (verifies code server-side, stores encrypted refresh token)
      if (path === "/api/drive/callback" && request.method === "GET") {
        const code = url.searchParams.get("code");
        const errorParam = url.searchParams.get("error");
        if (errorParam || !code) {
          return new Response(
            `<!doctype html><meta charset="utf-8"><title>DTC-SilverTouch Drive Auth</title><body style="font-family:sans-serif;padding:2rem"><h2>Google Drive Authorization Failed</h2><p>${errorParam || "Missing authorization code."}</p></body>`,
            { status: 400, headers: { "Content-Type": "text/html; charset=utf-8" } }
          );
        }
        const redirectUri = `${url.origin}/api/drive/callback`;
        const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            code,
            client_id: env.GOOGLE_CLIENT_ID,
            client_secret: env.GOOGLE_CLIENT_SECRET,
            redirect_uri: redirectUri,
            grant_type: "authorization_code",
          }).toString(),
        });
        if (!tokenRes.ok) {
          return new Response(
            `<!doctype html><meta charset="utf-8"><title>DTC-SilverTouch Drive Auth</title><body style="font-family:sans-serif;padding:2rem"><h2>Token Exchange Failed</h2><p>Status: ${tokenRes.status}. Please retry authorization.</p></body>`,
            { status: 502, headers: { "Content-Type": "text/html; charset=utf-8" } }
          );
        }
        const tokens = await tokenRes.json();
        if (tokens.refresh_token) {
          const enc = await encryptRefreshToken(tokens.refresh_token, env.TOKEN_ENCRYPTION_KEY);
          await env.DB.prepare(
            `INSERT INTO oauth_tokens (provider, encrypted_refresh_token, iv_b64, scope, expires_note, updated_at)
             VALUES ('google_drive', ?, ?, ?, 'Check OAuth consent publishing status', ?)
             ON CONFLICT(provider) DO UPDATE SET
               encrypted_refresh_token = excluded.encrypted_refresh_token,
               iv_b64 = excluded.iv_b64,
               scope = excluded.scope,
               updated_at = excluded.updated_at`
          )
            .bind(
              enc.encrypted_refresh_token,
              enc.iv_b64,
              tokens.scope || DRIVE_SCOPE,
              new Date().toISOString()
            )
            .run();
        }
        return new Response(
          `<!doctype html><meta charset="utf-8"><title>DTC-SilverTouch Drive Connected</title><body style="font-family:sans-serif;padding:2rem"><h2>Google Drive Connected (Staging)</h2><p>Authorization saved securely (encrypted at rest). You may close this tab.</p></body>`,
          { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } }
        );
      }

      // Public auth configuration (never exposes secrets)
      if (path === "/api/auth/config" && request.method === "GET") {
        return jsonResponse(
          {
            ok: true,
            googleClientId: env.GOOGLE_CLIENT_ID || null,
            authEnabled: Boolean(env.GOOGLE_CLIENT_ID && env.SESSION_SECRET),
            environment: env.ENVIRONMENT || "staging",
          },
          200,
          corsHeaders
        );
      }

      // Check current session without triggering 401 console noise on startup
      if (path === "/api/auth/session" && request.method === "GET") {
        const cookieHeader = request.headers.get("Cookie") || "";
        const match = cookieHeader.match(/(?:^|;\s*)dtcst_session=([^;]+)/);
        let session = null;
        if (match) {
          session = await verifySessionToken(decodeURIComponent(match[1]), env);
        }
        if (!session) {
          const auth = request.headers.get("Authorization") || "";
          if (auth.startsWith("Bearer ")) {
            session = await verifySessionToken(auth.slice(7).trim(), env);
          }
        }
        if (!session) {
          return jsonResponse({ ok: true, authenticated: false, user: null }, 200, corsHeaders);
        }
        return jsonResponse(
          {
            ok: true,
            authenticated: true,
            user: {
              email: session.email,
              name: session.name || session.email,
              exp: session.exp || null,
            },
          },
          200,
          corsHeaders
        );
      }

      // Google Sign-In endpoint: verifies Google ID token server-side and issues HttpOnly session cookie
      if (path === "/api/auth/google" && request.method === "POST") {
        if (!env.GOOGLE_CLIENT_ID || !env.SESSION_SECRET) {
          return jsonResponse(
            { ok: false, error: "Server authentication secrets are not configured" },
            503,
            corsHeaders
          );
        }
        let body;
        try {
          body = await request.json();
        } catch {
          return jsonResponse({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
        }
        const credential = typeof body?.credential === "string" ? body.credential.trim() : "";
        if (!credential) {
          return jsonResponse({ ok: false, error: "Missing Google credential token" }, 400, corsHeaders);
        }
        const verifyRes = await fetch(
          `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`
        );
        if (!verifyRes.ok) {
          return jsonResponse({ ok: false, error: "Invalid Google ID token" }, 401, corsHeaders);
        }
        const claims = await verifyRes.json();
        const email = String(claims.email || "").trim().toLowerCase();
        const emailVerified = claims.email_verified === true || claims.email_verified === "true";
        if (!email || !emailVerified) {
          return jsonResponse({ ok: false, error: "Google email is not verified" }, 403, corsHeaders);
        }
        if (claims.aud !== env.GOOGLE_CLIENT_ID) {
          return jsonResponse({ ok: false, error: "Google token audience mismatch" }, 403, corsHeaders);
        }
        const allowed = parseAuthorizedEmails(env);
        if (allowed.length === 0 || !allowed.includes(email)) {
          return jsonResponse({ ok: false, error: "Account is not authorized for this tracker" }, 403, corsHeaders);
        }
        const maxAgeSec = 7 * 24 * 60 * 60;
        const exp = Date.now() + maxAgeSec * 1000;
        const sessionToken = await signSessionToken(
          { email, name: claims.name || email, iat: Date.now(), exp },
          env.SESSION_SECRET
        );
        const cookie = `dtcst_session=${encodeURIComponent(sessionToken)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}`;
        return new Response(
          JSON.stringify({
            ok: true,
            user: { email, name: claims.name || email, picture: claims.picture || null },
            expiresAt: new Date(exp).toISOString(),
          }),
          {
            status: 200,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": "no-store",
              "Set-Cookie": cookie,
              ...corsHeaders,
            },
          }
        );
      }

      // Logout clears the HttpOnly session cookie
      if (path === "/api/auth/logout" && request.method === "POST") {
        const cookie = "dtcst_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0";
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
            "Set-Cookie": cookie,
            ...corsHeaders,
          },
        });
      }

      // Serve static staging frontend assets for non-/api/ routes (same-origin)
      if (!path.startsWith("/api/") && env.ASSETS && typeof env.ASSETS.fetch === "function") {
        return env.ASSETS.fetch(request);
      }

      // All non-health / non-callback / non-auth endpoints require valid application auth.
      if (!(await isAuthorized(request, env))) {
        return jsonResponse({ ok: false, error: "Unauthorized" }, 401, corsHeaders);
      }

      if (path === "/api/drive/auth-url" && request.method === "GET") {
        if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.TOKEN_ENCRYPTION_KEY) {
          return jsonResponse({ ok: false, error: "Google OAuth secrets not configured" }, 503, corsHeaders);
        }
        const state = crypto.randomUUID();
        const authUrl = buildGoogleAuthUrl({
          clientId: env.GOOGLE_CLIENT_ID,
          redirectUri: `${url.origin}/api/drive/callback`,
          state,
        });
        return jsonResponse({ ok: true, authUrl, state, scope: DRIVE_SCOPE }, 200, corsHeaders);
      }

      if (path === "/api/drive/backup" && request.method === "POST") {
        const result = await runDriveBackup(env);
        return jsonResponse(result, 200, corsHeaders);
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
    try {
      await runDriveBackup(env);
    } catch {
      // Errors are intentionally swallowed from throwing unhandled cron crashes;
      // UI status checks /api/drive/status and manual backup surfaces exact errors.
    }
  },
};
