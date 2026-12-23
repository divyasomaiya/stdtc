/**
 * DTC-SilverTouch V1.2 — Local-First Cloud Sync Client (zero dependencies)
 * Keeps IndexedDB as the primary source of truth.
 * Never silently discards unsynced edits or uses last-write-wins on conflicts.
 */

export function createSyncClient({
  apiBaseUrl,
  getAuthHeaders = () => ({}),
  storage,
  fetchImpl = (...args) => fetch(...args),
  onStatus = () => {},
  onConflict = () => {},
  debounceMs = 2000,
}) {
  const QUEUE_KEY = "dtcst_sync_queue_v12";
  const REV_KEY = "dtcst_sync_since_rev_v12";

  let timer = null;
  let syncing = false;

  function loadQueue() {
    try {
      const raw = storage.getItem(QUEUE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  function saveQueue(queue) {
    storage.setItem(QUEUE_KEY, JSON.stringify(queue));
  }

  function getSinceRev() {
    const raw = storage.getItem(REV_KEY);
    return raw ? Math.max(0, parseInt(raw, 10) || 0) : 0;
  }

  function setSinceRev(rev) {
    storage.setItem(REV_KEY, String(rev));
  }

  function enqueue(op) {
    const queue = loadQueue();
    const record = {
      opId: op.opId || `op_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
      entityType: op.entityType,
      entityId: op.entityId,
      action: op.action || "upsert",
      baseRevision: typeof op.baseRevision === "number" ? op.baseRevision : 0,
      payload: op.payload || null,
      createdAt: new Date().toISOString(),
      retryCount: 0,
    };
    queue.push(record);
    saveQueue(queue);
    onStatus("pending", { pendingCount: queue.length });

    if (debounceMs > 0) {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        flush().catch(() => {});
      }, debounceMs);
    }
    return record;
  }

  async function flush() {
    if (syncing) return { ok: true, skipped: true };
    const queue = loadQueue();
    if (queue.length === 0) {
      onStatus("local_only", { pendingCount: 0 });
      return { ok: true, applied: [], conflicts: [], skipped: [] };
    }

    syncing = true;
    onStatus("syncing", { pendingCount: queue.length });

    try {
      const batch = queue.slice(0, 100);
      const res = await fetchImpl(`${apiBaseUrl}/api/sync/push`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...getAuthHeaders(),
        },
        body: JSON.stringify({ operations: batch }),
      });

      if (res.status === 401) {
        onStatus("pending", { pendingCount: queue.length, code: "UNAUTHORIZED" });
        return { ok: false, code: "UNAUTHORIZED" };
      }

      if (res.status === 429) {
        onStatus("error", { code: "QUOTA_EXCEEDED", pendingCount: queue.length });
        return { ok: false, code: "QUOTA_EXCEEDED" };
      }

      const data = await res.json();
      const doneIds = new Set([
        ...(data.applied || []).map((a) => a.opId),
        ...(data.skipped || []).map((s) => s.opId),
      ]);
      const conflictList = data.conflicts || [];
      const conflictIds = new Set(conflictList.map((c) => c.opId));

      const remaining = queue.filter((op) => !doneIds.has(op.opId) && !conflictIds.has(op.opId));
      saveQueue(remaining);

      if (conflictList.length > 0) {
        onConflict(conflictList);
        onStatus("conflict", { pendingCount: remaining.length, conflicts: conflictList.length });
      } else if (remaining.length > 0) {
        onStatus("pending", { pendingCount: remaining.length });
      } else {
        onStatus("synced", { pendingCount: 0 });
      }

      return { ok: conflictList.length === 0, ...data };
    } catch {
      onStatus("offline", { pendingCount: queue.length });
      return { ok: false, code: "OFFLINE" };
    } finally {
      syncing = false;
    }
  }

  async function pull(limit = 100) {
    const sinceRev = getSinceRev();
    const res = await fetchImpl(`${apiBaseUrl}/api/sync/pull?since_rev=${sinceRev}&limit=${limit}`, {
      method: "GET",
      credentials: "include",
      headers: { ...getAuthHeaders() },
    });
    if (!res.ok) {
      throw new Error(`Pull failed (${res.status})`);
    }
    const data = await res.json();
    if (typeof data.nextSinceRev === "number") {
      setSinceRev(data.nextSinceRev);
    }
    return data;
  }

  return {
    enqueue,
    flush,
    pull,
    getPendingCount: () => loadQueue().length,
    getSinceRev,
  };
}

export function normalizeLegacyBackup(payload) {
  if (!payload || typeof payload !== "object") {
    throw new Error("Invalid backup file");
  }
  if (payload.backupFormatVersion !== undefined && payload.backupFormatVersion !== 1) {
    throw new Error(`Unsupported backupFormatVersion: ${payload.backupFormatVersion}`);
  }
  const d = payload.data || {};
  return {
    appName: payload.appName || "DTC-SilverTouch",
    backupFormatVersion: 1,
    appVersion: payload.appVersion || "1.0.0",
    exportedAt: payload.exportedAt || new Date().toISOString(),
    data: {
      companies: Array.isArray(d.companies) ? d.companies : [],
      expenses: (Array.isArray(d.expenses) ? d.expenses : []).map((e) => ({
        categoryDetail: "",
        ...e,
      })),
      receipts: Array.isArray(d.receipts) ? d.receipts : [],
      transfers: Array.isArray(d.transfers) ? d.transfers : [],
      attachments: d.attachments && typeof d.attachments === "object" ? d.attachments : {},
    },
  };
}
