import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import worker from "../src/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const schemaSql = fs.readFileSync(path.join(__dirname, "..", "schema.sql"), "utf8");

function createD1Adapter(sqlite) {
  function wrapStatement(sql, params = []) {
    return {
      sql,
      params,
      bind(...nextParams) {
        return wrapStatement(sql, nextParams);
      },
      async first() {
        const stmt = sqlite.prepare(sql);
        const row = stmt.get(...params);
        return row === undefined ? null : row;
      },
      async all() {
        const stmt = sqlite.prepare(sql);
        const results = stmt.all(...params);
        return { results };
      },
      async run() {
        const stmt = sqlite.prepare(sql);
        return stmt.run(...params);
      },
    };
  }
  return {
    prepare(sql) {
      return wrapStatement(sql);
    },
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const out = [];
        for (const s of statements) {
          const stmt = sqlite.prepare(s.sql);
          out.push(stmt.run(...s.params));
        }
        sqlite.exec("COMMIT");
        return out;
      } catch (err) {
        sqlite.exec("ROLLBACK");
        throw err;
      }
    },
  };
}

const TEST_TOKEN = "test-isolated-bearer-token-123456";
const ALLOWED_ORIGIN = "https://dtcst.clickworthybydtc.in";
const DISALLOWED_ORIGIN = "https://evil.example.com";

function makeEnv(db, overrides = {}) {
  return {
    DB: db,
    ENVIRONMENT: "staging",
    ALLOWED_ORIGINS: `${ALLOWED_ORIGIN},http://localhost:8788`,
    DRIVE_ROOT_FOLDER: "DTC-SilverTouch-Staging",
    ALLOW_TEST_BEARER: "true",
    APP_AUTH_TOKEN: TEST_TOKEN,
    ...overrides,
  };
}

async function req(env, method, urlPath, body, headers = {}) {
  const init = {
    method,
    headers: {
      Origin: ALLOWED_ORIGIN,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  };
  const res = await worker.fetch(new Request(`https://dtcst-sync-staging.workers.dev${urlPath}`, init), env);
  const data = await res.json();
  return { status: res.status, headers: res.headers, data };
}

const authHeader = { Authorization: `Bearer ${TEST_TOKEN}` };
const sqlite = new DatabaseSync(":memory:");
sqlite.exec(schemaSql);
const db = createD1Adapter(sqlite);
const env = makeEnv(db);

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`PASS: ${name}`);
}

await test("Health endpoint works without auth and sets CORS credentials header", async () => {
  const r = await req(env, "GET", "/api/health");
  assert.equal(r.status, 200);
  assert.equal(r.data.ok, true);
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), ALLOWED_ORIGIN);
  assert.equal(r.headers.get("Access-Control-Allow-Credentials"), "true");
});

await test("CORS blocks disallowed origin", async () => {
  const r = await req(env, "GET", "/api/health", undefined, { Origin: DISALLOWED_ORIGIN });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), "");
});

await test("Unauthorized request rejected with 401", async () => {
  const r = await req(env, "GET", "/api/sync/pull?since_rev=0");
  assert.equal(r.status, 401);
  assert.equal(r.data.ok, false);
});

await test("Shared test bearer rejected when ALLOW_TEST_BEARER is not true", async () => {
  const strictEnv = makeEnv(db, { ALLOW_TEST_BEARER: "false" });
  const r = await req(strictEnv, "GET", "/api/sync/pull?since_rev=0", undefined, authHeader);
  assert.equal(r.status, 401);
});

await test("Input validation rejects invalid operation", async () => {
  const r = await req(env, "POST", "/api/sync/push", {
    operations: [{ opId: "bad-1", entityType: "unknown", entityId: "x", action: "upsert" }],
  }, authHeader);
  assert.equal(r.status, 400);
});

await test("Push expense (₹500 = 50000 paise) succeeds and increments revision", async () => {
  const r = await req(env, "POST", "/api/sync/push", {
    operations: [{
      opId: "op-exp-1",
      entityType: "expense",
      entityId: "exp-delhivery-500",
      action: "upsert",
      baseRevision: 0,
      payload: { companyId: "comp-st", amountPaise: 50000, category: "Delhivery" },
    }],
  }, authHeader);
  assert.equal(r.status, 200);
  assert.equal(r.data.applied.length, 1);
  assert.equal(r.data.applied[0].revision, 1);
});

await test("Idempotency prevents duplicate expense on retried opId", async () => {
  const r = await req(env, "POST", "/api/sync/push", {
    operations: [{
      opId: "op-exp-1",
      entityType: "expense",
      entityId: "exp-delhivery-500",
      action: "upsert",
      baseRevision: 0,
      payload: { companyId: "comp-st", amountPaise: 50000, category: "Delhivery" },
    }],
  }, authHeader);
  assert.equal(r.status, 200);
  assert.equal(r.data.applied.length, 0);
  assert.equal(r.data.skipped.length, 1);
  assert.equal(r.data.skipped[0].reason, "already_applied");
});

await test("Concurrent stale baseRevision returns 409 Conflict", async () => {
  const r = await req(env, "POST", "/api/sync/push", {
    operations: [{
      opId: "op-exp-conflict",
      entityType: "expense",
      entityId: "exp-delhivery-500",
      action: "upsert",
      baseRevision: 0,
      payload: { companyId: "comp-st", amountPaise: 99900 },
    }],
  }, authHeader);
  assert.equal(r.status, 409);
  assert.equal(r.data.conflicts.length, 1);
  assert.equal(r.data.conflicts[0].serverRevision, 1);
});

await test("Attachment metadata upsert and safe deletion tombstone", async () => {
  const att = await req(env, "POST", "/api/sync/push", {
    operations: [{
      opId: "op-att-1",
      entityType: "attachment",
      entityId: "att-proof-1",
      action: "upsert",
      baseRevision: 0,
      payload: {
        ownerType: "expense",
        ownerId: "exp-delhivery-500",
        fileName: "proof.png",
        mimeType: "image/png",
        sizeBytes: 12345,
        sha256: "abc123",
        driveFileId: "drive-mock-1",
      },
    }],
  }, authHeader);
  assert.equal(att.status, 200);

  const del = await req(env, "POST", "/api/sync/push", {
    operations: [{
      opId: "op-exp-del",
      entityType: "expense",
      entityId: "exp-delhivery-500",
      action: "delete",
      baseRevision: 1,
    }],
  }, authHeader);
  assert.equal(del.status, 200);

  const pull = await req(env, "GET", "/api/sync/pull?since_rev=0&limit=10", undefined, authHeader);
  assert.equal(pull.status, 200);
  assert.equal(pull.data.changes.expenses.length, 1);
  assert.ok(pull.data.changes.expenses[0].deleted_at);
  assert.equal(pull.data.changes.attachments.length, 1);
  assert.equal(pull.data.changes.attachments[0].drive_file_id, "drive-mock-1");
});

await test("Quota failure returns HTTP 429 QUOTA_EXCEEDED", async () => {
  const quotaEnv = makeEnv({
    prepare() {
      return {
        bind() { return this; },
        async first() { throw new Error("D1 quota exceeded for account"); },
        async all() { throw new Error("D1 quota exceeded for account"); },
      };
    },
    async batch() { throw new Error("D1 quota exceeded for account"); },
  });
  const r = await req(quotaEnv, "GET", "/api/sync/pull?since_rev=0", undefined, authHeader);
  assert.equal(r.status, 429);
  assert.equal(r.data.code, "QUOTA_EXCEEDED");
});

console.log(`\nALL ${passed} INTEGRATION TESTS PASSED.`);
