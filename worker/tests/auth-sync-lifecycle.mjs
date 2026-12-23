import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import worker from "../src/index.js";

const schemaPath = path.resolve(process.cwd(), "worker/schema.sql");
const schemaSql = fs.readFileSync(schemaPath, "utf8");

function createD1Adapter(sqliteDb) {
  return {
    prepare(sql) {
      let bound = [];
      return {
        bind(...args) {
          bound = args;
          return this;
        },
        async first() {
          return sqliteDb.prepare(sql).get(...bound) || null;
        },
        async all() {
          return { results: sqliteDb.prepare(sql).all(...bound) };
        },
        async run() {
          const info = sqliteDb.prepare(sql).run(...bound);
          return { success: true, meta: { changes: info.changes } };
        },
      };
    },
    async batch(statements) {
      const out = [];
      sqliteDb.exec("BEGIN");
      try {
        for (const stmt of statements) out.push(await stmt.run());
        sqliteDb.exec("COMMIT");
        return out;
      } catch (err) {
        sqliteDb.exec("ROLLBACK");
        throw err;
      }
    },
  };
}

const sqliteDb = new DatabaseSync(":memory:");
sqliteDb.exec(schemaSql);

const env = {
  DB: createD1Adapter(sqliteDb),
  ENVIRONMENT: "staging",
  ALLOWED_ORIGINS: "https://dtcst-sync-staging.chhedadivya19.workers.dev,https://dtcst.clickworthybydtc.in",
  GOOGLE_CLIENT_ID: "test-client-id.apps.googleusercontent.com",
  AUTHORIZED_EMAILS: "owner@example.com",
  SESSION_SECRET: "unit-test-session-secret-32-bytes-minimum!",
  ASSETS: {
    async fetch(req) {
      const u = new URL(req.url);
      if (u.pathname === "/" || u.pathname === "/index.html") {
        return new Response("<!doctype html><title>DTC-ST Staging</title>", {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      }
      return new Response("Not found", { status: 404 });
    },
  },
};

// Mock Google tokeninfo endpoint cleanly for deterministic testing
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const s = String(url);
  if (s.startsWith("https://oauth2.googleapis.com/tokeninfo")) {
    const token = new URL(s).searchParams.get("id_token");
    if (token === "valid-owner-token") {
      return new Response(
        JSON.stringify({
          aud: env.GOOGLE_CLIENT_ID,
          email: "owner@example.com",
          email_verified: "true",
          name: "Test Owner",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (token === "wrong-aud-token") {
      return new Response(
        JSON.stringify({
          aud: "other-client.apps.googleusercontent.com",
          email: "owner@example.com",
          email_verified: "true",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (token === "unauthorized-email-token") {
      return new Response(
        JSON.stringify({
          aud: env.GOOGLE_CLIENT_ID,
          email: "stranger@example.com",
          email_verified: "true",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(JSON.stringify({ error: "invalid_token" }), { status: 400 });
  }
  return originalFetch(url, init);
};

async function run() {
  const base = "https://dtcst-sync-staging.chhedadivya19.workers.dev";
  const req = (path, opts = {}) =>
    worker.fetch(new Request(`${base}${path}`, opts), env);

  // 1. Static asset fallback serves staging frontend same-origin
  let res = await req("/");
  assert.equal(res.status, 200);
  assert.match(await res.text(), /DTC-ST Staging/);
  console.log("PASS: Static assets served same-origin on non-/api/ routes");

  // 2. Public auth config exposes clientId only (no secrets)
  res = await req("/api/auth/config");
  assert.equal(res.status, 200);
  const cfg = await res.json();
  assert.equal(cfg.authEnabled, true);
  assert.equal(cfg.googleClientId, env.GOOGLE_CLIENT_ID);
  assert.equal("SESSION_SECRET" in cfg, false);
  console.log("PASS: /api/auth/config exposes only non-secret config");

  // 3. Unauthenticated session check returns authenticated=false with HTTP 200
  res = await req("/api/auth/session");
  assert.equal(res.status, 200);
  assert.equal((await res.json()).authenticated, false);
  console.log("PASS: /api/auth/session returns authenticated=false when logged out");

  // 4. Reject invalid, wrong-aud, and unauthorized-email Google tokens
  res = await req("/api/auth/google", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ credential: "bad-token" }),
  });
  assert.equal(res.status, 401);

  res = await req("/api/auth/google", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ credential: "wrong-aud-token" }),
  });
  assert.equal(res.status, 403);

  res = await req("/api/auth/google", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ credential: "unauthorized-email-token" }),
  });
  assert.equal(res.status, 403);
  console.log("PASS: /api/auth/google rejects invalid, wrong-aud, and non-allowlisted tokens");

  // 5. Valid Google Sign-In issues HttpOnly; Secure; SameSite=Lax cookie
  res = await req("/api/auth/google", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ credential: "valid-owner-token" }),
  });
  assert.equal(res.status, 200);
  const setCookie = res.headers.get("Set-Cookie") || "";
  assert.match(setCookie, /dtcst_session=/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /Secure/);
  assert.match(setCookie, /SameSite=Lax/);
  const cookieHeader = setCookie.split(";")[0];
  console.log("PASS: /api/auth/google issues hardened HttpOnly session cookie");

  // 6. Session check succeeds with issued cookie
  res = await req("/api/auth/session", { headers: { Cookie: cookieHeader } });
  const sess = await res.json();
  assert.equal(sess.authenticated, true);
  assert.equal(sess.user.email, "owner@example.com");
  console.log("PASS: /api/auth/session validates issued cookie");

  // 7. Full authenticated sync lifecycle: create -> pull -> edit -> conflict -> delete -> pull
  // Create expense (₹500 = 50000 paise)
  res = await req("/api/sync/push", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookieHeader },
    body: JSON.stringify({
      operations: [
        {
          opId: "lc_op_1",
          entityType: "expense",
          entityId: "exp_lc_1",
          action: "upsert",
          baseRevision: 0,
          payload: { id: "exp_lc_1", amountPaise: 50000, title: "Delhivery Synthetic" },
        },
      ],
    }),
  });
  assert.equal(res.status, 200);
  const push1 = await res.json();
  assert.equal(push1.applied[0].revision, 1);

  // Pull from second device
  res = await req("/api/sync/pull?since_rev=0", { headers: { Cookie: cookieHeader } });
  assert.equal(res.status, 200);
  const pull1 = await res.json();
  assert.equal(pull1.changes.expenses.length, 1);
  assert.equal(pull1.changes.expenses[0].amount_paise, 50000);

  // Edit expense (₹750 = 75000 paise, baseRevision: 1 -> 2)
  res = await req("/api/sync/push", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookieHeader },
    body: JSON.stringify({
      operations: [
        {
          opId: "lc_op_2",
          entityType: "expense",
          entityId: "exp_lc_1",
          action: "upsert",
          baseRevision: 1,
          payload: { id: "exp_lc_1", amountPaise: 75000, title: "Delhivery Edited" },
        },
      ],
    }),
  });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).applied[0].revision, 2);

  // Soft-delete tombstone (baseRevision: 2 -> 3)
  res = await req("/api/sync/push", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookieHeader },
    body: JSON.stringify({
      operations: [
        {
          opId: "lc_op_3",
          entityType: "expense",
          entityId: "exp_lc_1",
          action: "delete",
          baseRevision: 2,
          payload: null,
        },
      ],
    }),
  });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).applied[0].revision, 3);

  // Pull confirms tombstone deleted_at is set
  res = await req("/api/sync/pull?since_rev=0", { headers: { Cookie: cookieHeader } });
  const pull2 = await res.json();
  assert.ok(pull2.changes.expenses[0].deleted_at, "Expected deleted_at tombstone");
  console.log("PASS: Full authenticated sync lifecycle (create -> pull -> edit -> delete tombstone)");

  // 8. Logout clears session cookie
  res = await req("/api/auth/logout", { method: "POST" });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("Set-Cookie") || "", /Max-Age=0/);
  console.log("PASS: /api/auth/logout clears session cookie");

  console.log("\nALL 8 AUTH & SYNC LIFECYCLE TESTS PASSED.");
}

run().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
