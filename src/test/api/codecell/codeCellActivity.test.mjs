/**
 * Code Cell activity log retention, O(1) incremental byte budget, runtime event
 * streaming, bridge correlation, and rejection/error status classification.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { emitCodeCellRuntimeEvent } from "../../../core/codecell/runtimeEvents.ts";
import { CodeCellActivityLog } from "../../../core/edit/codecell/activity.ts";

const SAMPLE_REVISIONS = Object.freeze({
  generation: 1,
  chartFingerprint: "fp-1",
});

function sampleDiff() {
  return {
    lines: { inserted: 0, updated: 1, deleted: 0 },
    notes: { inserted: 2, updated: 0, deleted: 0 },
    events: { inserted: 0, updated: 0, deleted: 0 },
    metadataFields: [],
    timingChanged: false,
    lineGroupsChanged: false,
    affectedLineIndices: [0],
    beatRange: { start: 0, end: 2 },
    changes: [{ kind: "note", action: "insert", lineIndex: 0 }],
  };
}

test("activity entries settle with a duration and status", () => {
  let now = 100;
  const log = new CodeCellActivityLog({ now: () => now });
  const handle = log.begin({ method: "cell.run", params: { source: "return 1;" } });
  now = 145;
  handle.finish({ ok: true, value: { ok: true } });
  assert.equal(log.get().length, 1);
  assert.equal(log.get()[0].method, "cell.run");
  assert.equal(log.get()[0].status, "ok");
  assert.equal(log.get()[0].outcome, "ok");
  assert.equal(log.get()[0].durationMs, 45);
});

test("activity entries are bounded by count and track discardedCount", () => {
  const log = new CodeCellActivityLog({ now: () => 1, limit: 2 });
  for (let index = 0; index < 4; index += 1) {
    const handle = log.begin({ method: "cell.run", index });
    handle.finish({ ok: true, value: { ok: true } });
  }
  assert.equal(log.get().length, 2);
  assert.equal(log.get()[0].request.index, 3);
  assert.equal(log.discardedCount, 2);
  log.clear();
  assert.equal(log.get().length, 0);
  assert.equal(log.discardedCount, 0);
});

test("byte budget evicts oldest entries in O(1) incremental JSON sizing", () => {
  const log = new CodeCellActivityLog({ now: () => 1, limit: 100, budget: 800 });
  const originalStringify = JSON.stringify;
  let stringifyCalls = 0;
  JSON.stringify = function (...args) {
    stringifyCalls += 1;
    return originalStringify.apply(this, args);
  };
  try {
    for (let index = 0; index < 40; index += 1) {
      const handle = log.begin({
        method: "cell.run",
        params: { source: `const pad = "${"x".repeat(120)}"; return ${index};` },
      });
      handle.finish({ ok: true, value: { ok: true, value: index } });
    }
  } finally {
    JSON.stringify = originalStringify;
  }
  assert.ok(log.get().length >= 1 && log.get().length < 40);
  assert.ok(log.discardedCount > 0);
  // Each begin + finish sizes only the new request/response rather than
  // re-stringifying all previously retained entries (which would be ~1600+ calls).
  assert.ok(
    stringifyCalls <= 120,
    `expected O(N) incremental sizing, saw ${stringifyCalls} JSON.stringify calls`,
  );
});

test("runtime event subscription captures direct cell runs, streaming logs, diffs, and assets", () => {
  let now = 500;
  const log = new CodeCellActivityLog({ now: () => now });
  const detach = log.attachRuntimeEvents();
  try {
    emitCodeCellRuntimeEvent({
      type: "start",
      run: { id: "direct-run-1", profile: "write", startedAt: now },
      source: "await redux.transaction.apply({ ... });",
    });
    assert.equal(log.get().length, 1);
    assert.equal(log.get()[0].status, "pending");
    assert.equal(log.get()[0].runId, "direct-run-1");
    assert.equal(log.get()[0].profile, "write");

    emitCodeCellRuntimeEvent({
      type: "log",
      runId: "direct-run-1",
      log: { level: "info", text: "building stream", atMs: 12 },
    });
    const txRecord = {
      source: "transaction",
      status: "committed",
      label: "Insert AI stream",
      historyEntryId: 7,
      affectedObjectIds: ["note-1", "note-2"],
      issues: [],
      diff: sampleDiff(),
    };
    const assetChange = { action: "add", projectId: "proj-1", name: "fx.png", ok: true };
    emitCodeCellRuntimeEvent({
      type: "transaction",
      runId: "direct-run-1",
      record: txRecord,
    });
    emitCodeCellRuntimeEvent({
      type: "asset",
      runId: "direct-run-1",
      change: assetChange,
    });
    assert.equal(log.get()[0].logs?.length, 1);
    assert.equal(log.get()[0].transactions?.length, 1);
    assert.equal(log.get()[0].transactions?.[0].historyEntryId, 7);
    assert.equal(log.get()[0].assetChanges?.length, 1);

    now = 540;
    emitCodeCellRuntimeEvent({
      type: "finish",
      runId: "direct-run-1",
      result: {
        id: "direct-run-1",
        ok: true,
        value: { committed: true },
        logs: [{ level: "info", text: "building stream", atMs: 12 }],
        durationMs: 40,
        startRevisions: SAMPLE_REVISIONS,
        endRevisions: SAMPLE_REVISIONS,
        capabilities: ["chart.read", "chart.write"],
        truncated: false,
      },
      transactions: [txRecord],
      assetChanges: [assetChange],
    });
    const settled = log.get()[0];
    assert.equal(settled.status, "ok");
    assert.equal(settled.outcome, "ok");
    assert.equal(settled.durationMs, 40);
    assert.equal(settled.transactions?.length, 1);
    assert.equal(settled.assetChanges?.length, 1);
  } finally {
    detach();
  }
});

test("bridge pending entry correlates with runtime events without duplicating rows", () => {
  let now = 1000;
  const log = new CodeCellActivityLog({ now: () => now });
  const detach = log.attachRuntimeEvents();
  try {
    const source = "console.log('hi'); return { ok: true };";
    const handle = log.begin({
      method: "cell.run",
      params: { profile: "write", source },
    });
    emitCodeCellRuntimeEvent({
      type: "start",
      run: { id: "bridge-run-1", profile: "write", startedAt: now },
      source,
    });
    emitCodeCellRuntimeEvent({
      type: "log",
      runId: "bridge-run-1",
      log: { level: "log", text: "hi", atMs: 5 },
    });
    now = 1025;
    emitCodeCellRuntimeEvent({
      type: "finish",
      runId: "bridge-run-1",
      result: {
        id: "bridge-run-1",
        ok: true,
        value: { ok: true },
        logs: [{ level: "log", text: "hi", atMs: 5 }],
        durationMs: 25,
        startRevisions: SAMPLE_REVISIONS,
        endRevisions: SAMPLE_REVISIONS,
        capabilities: ["chart.read"],
        truncated: false,
      },
      transactions: [],
      assetChanges: [],
    });
    handle.finish({ ok: true, value: { ok: true, value: { ok: true } } });

    assert.equal(log.get().length, 1);
    assert.equal(log.get()[0].runId, "bridge-run-1");
    assert.equal(log.get()[0].logs?.[0].text, "hi");
    assert.equal(log.get()[0].status, "ok");
    assert.equal(log.get()[0].outcome, "ok");
  } finally {
    detach();
  }
});

test("rejected transactions, failed asset mutations, and rejected return payloads never mark ok", () => {
  const log = new CodeCellActivityLog({ now: () => 2000 });
  const detach = log.attachRuntimeEvents();
  try {
    // 1. Runtime transaction rejected while script itself returned ok: true.
    const rejectedTx = {
      source: "transaction",
      status: "rejected",
      label: "Delete line",
      affectedObjectIds: [],
      issues: [{ code: "forbidden", message: "Line deletion is disabled for AI." }],
    };
    emitCodeCellRuntimeEvent({
      type: "start",
      run: { id: "rej-tx", profile: "write", startedAt: 2000 },
      source: "return await redux.transaction.apply({});",
    });
    emitCodeCellRuntimeEvent({
      type: "transaction",
      runId: "rej-tx",
      record: rejectedTx,
    });
    emitCodeCellRuntimeEvent({
      type: "finish",
      runId: "rej-tx",
      result: {
        id: "rej-tx",
        ok: true,
        value: { status: "rejected" },
        logs: [],
        durationMs: 10,
        startRevisions: SAMPLE_REVISIONS,
        endRevisions: SAMPLE_REVISIONS,
        capabilities: ["chart.write"],
        truncated: false,
      },
      transactions: [rejectedTx],
      assetChanges: [],
    });
    assert.equal(log.get()[0].status, "error");
    assert.equal(log.get()[0].outcome, "rejected");

    // 2. Runtime asset mutation denied while script returned ok: true.
    const rejectedAsset = {
      action: "add",
      projectId: "proj-1",
      name: "blocked.png",
      ok: false,
      error: "Asset mutation is disabled.",
    };
    emitCodeCellRuntimeEvent({
      type: "start",
      run: { id: "rej-asset", profile: "write", startedAt: 2010 },
      source: "await redux.library.addAsset(...);",
    });
    emitCodeCellRuntimeEvent({
      type: "asset",
      runId: "rej-asset",
      change: rejectedAsset,
    });
    emitCodeCellRuntimeEvent({
      type: "finish",
      runId: "rej-asset",
      result: {
        id: "rej-asset",
        ok: true,
        value: null,
        logs: [],
        durationMs: 8,
        startRevisions: SAMPLE_REVISIONS,
        endRevisions: SAMPLE_REVISIONS,
        capabilities: ["library.write"],
        truncated: false,
      },
      transactions: [],
      assetChanges: [rejectedAsset],
    });
    assert.equal(log.get()[0].status, "error");
    assert.equal(log.get()[0].outcome, "rejected");

    // 3. Bridge response whose cell return payload reports conflict/rejected without runtime events.
    const handle = log.begin({ method: "cell.run", params: { source: "return tx;" } });
    handle.finish({
      ok: true,
      value: {
        ok: true,
        value: { status: "conflict", issues: [{ code: "locked" }] },
      },
    });
    assert.equal(log.get()[0].status, "error");
    assert.equal(log.get()[0].outcome, "rejected");

    // 4. Runtime failure / cancellation marks error outcome.
    emitCodeCellRuntimeEvent({
      type: "start",
      run: { id: "cancelled-run", profile: "write", startedAt: 2020 },
      source: "while (true) {}",
    });
    emitCodeCellRuntimeEvent({
      type: "finish",
      runId: "cancelled-run",
      result: {
        id: "cancelled-run",
        ok: false,
        logs: [],
        error: { code: "cancelled", message: "Cancelled by user" },
        durationMs: 15,
        startRevisions: SAMPLE_REVISIONS,
        endRevisions: SAMPLE_REVISIONS,
        capabilities: [],
        truncated: false,
      },
      transactions: [],
      assetChanges: [],
    });
    assert.equal(log.get()[0].status, "error");
    assert.equal(log.get()[0].outcome, "error");
  } finally {
    detach();
  }
});
