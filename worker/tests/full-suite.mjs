import assert from "node:assert/strict";
import {
  DRIVE_SCOPE,
  buildGoogleAuthUrl,
  decryptRefreshToken,
  encryptRefreshToken,
  refreshAccessToken,
  selectFilesToPrune,
  uploadJsonBackupToDrive,
} from "../src/drive.js";
import { createSyncClient, normalizeLegacyBackup } from "../../sync-client.js";

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`PASS: ${name}`);
}

await test("AES-GCM encrypt/decrypt round-trip and tamper rejection", async () => {
  const secret = "test-32-byte-encryption-key-material-0001";
  const enc = await encryptRefreshToken("mock-refresh-token-xyz", secret);
  assert.ok(enc.encrypted_refresh_token);
  assert.ok(enc.iv_b64);
  assert.notEqual(enc.encrypted_refresh_token, "mock-refresh-token-xyz");

  const dec = await decryptRefreshToken(enc.encrypted_refresh_token, enc.iv_b64, secret);
  assert.equal(dec, "mock-refresh-token-xyz");

  await assert.rejects(() =>
    decryptRefreshToken(enc.encrypted_refresh_token, enc.iv_b64, "wrong-key")
  );
});

await test("Google OAuth URL uses least-privilege drive.file scope", async () => {
  const url = buildGoogleAuthUrl({
    clientId: "mock-client-id",
    redirectUri: "https://dtcst-sync-staging.chhedadivya19.workers.dev/api/drive/callback",
    state: "csrf-123",
  });
  assert.ok(url.includes(encodeURIComponent(DRIVE_SCOPE)));
  assert.ok(url.includes("access_type=offline"));
});

await test("Mocked Google token refresh & Drive backup upload", async () => {
  const mockFetch = async (url) => {
    if (String(url).includes("oauth2.googleapis.com/token")) {
      return new Response(JSON.stringify({ access_token: "mock-access-123", expires_in: 3600 }), { status: 200 });
    }
    return new Response(JSON.stringify({ id: "drive-file-99", name: "latest-backup.json" }), { status: 200 });
  };
  const tok = await refreshAccessToken(
    { clientId: "c", clientSecret: "s", refreshToken: "r" },
    mockFetch
  );
  assert.equal(tok.access_token, "mock-access-123");

  const up = await uploadJsonBackupToDrive(
    { accessToken: tok.access_token, fileName: "latest-backup.json", jsonContent: "{}" },
    mockFetch
  );
  assert.equal(up.id, "drive-file-99");
});

await test("Bounded historical backup retention pruning keeps latest 30", async () => {
  const files = Array.from({ length: 35 }, (_, i) => ({
    id: `f-${i}`,
    modifiedTime: `2026-12-${String((i % 28) + 1).padStart(2, "0")}T00:00:00Z`,
  }));
  const prune = selectFilesToPrune(files, 30);
  assert.equal(prune.length, 5);
});

await test("Frontend sync client handles offline queue, retry, and conflict detection", async () => {
  const map = new Map();
  const storage = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, String(v)),
  };
  const statuses = [];
  const conflicts = [];
  let online = false;

  const client = createSyncClient({
    apiBaseUrl: "https://dtcst-sync-staging.chhedadivya19.workers.dev",
    storage,
    debounceMs: 0,
    onStatus: (s) => statuses.push(s),
    onConflict: (c) => conflicts.push(...c),
    fetchImpl: async () => {
      if (!online) throw new Error("network down");
      return new Response(
        JSON.stringify({
          ok: false,
          applied: [],
          skipped: [],
          conflicts: [{ opId: "op-1", entityId: "exp-1", serverRevision: 2 }],
        }),
        { status: 409 }
      );
    },
  });

  client.enqueue({ opId: "op-1", entityType: "expense", entityId: "exp-1", baseRevision: 1, payload: { amountPaise: 50000 } });
  const off = await client.flush();
  assert.equal(off.code, "OFFLINE");
  assert.equal(client.getPendingCount(), 1);

  online = true;
  const conf = await client.flush();
  assert.equal(conf.ok, false);
  assert.equal(conflicts.length, 1);
  assert.ok(statuses.includes("conflict"));
});

await test("Legacy V1.0 backup normalizes cleanly with default categoryDetail", async () => {
  const out = normalizeLegacyBackup({
    backupFormatVersion: 1,
    data: { expenses: [{ id: "e1", amountPaise: 20000 }] },
  });
  assert.equal(out.data.expenses[0].categoryDetail, "");
  assert.equal(out.data.expenses[0].amountPaise, 20000);
});

console.log(`\nALL ${passed} FULL-SUITE TESTS PASSED.`);
