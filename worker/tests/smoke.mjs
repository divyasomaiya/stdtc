const base = "https://dtcst-sync-staging.chhedadivya19.workers.dev";

async function check(name, path, opts = {}) {
  const res = await fetch(base + path, opts);
  const text = await res.text();
  const acao = res.headers.get("access-control-allow-origin") || "(none)";
  console.log(`${name} => HTTP ${res.status} | ACAO: ${acao} | ${text}`);
}

await check("HEALTH", "/api/health", {
  headers: { Origin: "https://dtcst.clickworthybydtc.in" },
});
await check("UNAUTH_PULL", "/api/sync/pull?since_rev=0", {
  headers: { Origin: "https://dtcst.clickworthybydtc.in" },
});
await check("UNAUTH_DRIVE_STATUS", "/api/drive/status", {
  headers: { Origin: "https://dtcst.clickworthybydtc.in" },
});
await check("CORS_ALLOW_PREFLIGHT", "/api/sync/push", {
  method: "OPTIONS",
  headers: { Origin: "https://dtcst.clickworthybydtc.in" },
});
await check("CORS_DENY_PREFLIGHT", "/api/sync/push", {
  method: "OPTIONS",
  headers: { Origin: "https://evil.example.com" },
});
