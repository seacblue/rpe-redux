/**
 * Code-cell consent, revision, preview cleanup, and AI policy state machine.
 *
 * These cases exercise the runtime and restricted facade directly so a failed
 * revision read, revoked consent, or failed policy snapshot cannot quietly fall
 * through to a session write.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { redux } from "../../../core/api/index.ts";
import { adjustCodeCellError, CodeCellRuntime } from "../../../core/codecell/runtime.ts";
import { subscribeCodeCellRuntimeEvents } from "../../../core/codecell/runtimeEvents.ts";
import { releaseCodeCellApi, restrictCodeCellApi } from "../../../core/codecell/restrictedApi.ts";
import { createChart } from "../../../core/global/chart/chart.ts";
import { createRecipeHandle } from "../../../core/api/recipe.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { connectChartApi } from "../../../core/edit/chart/api.ts";
import { connectSelectionApi } from "../../../core/edit/selection/api.ts";
import { connectTransactionApi } from "../../../core/edit/transaction/service.ts";
import {
  PREFERENCE_SECTIONS,
  readPreference,
  writePreference,
} from "../../../core/state/preferences.ts";

const revisions = Object.freeze({
  chartFingerprint: "fp",
  diskSnapshot: null,
  generation: 1,
});

function factoryFor(outcome, capture) {
  return (input) => {
    capture.input = input;
    return {
      start: async () => {},
      runCell: async () => outcome,
      dispose: () => {
        capture.disposed = true;
      },
    };
  };
}

function runtimeFor(factory, overrides = {}) {
  return new CodeCellRuntime({
    sandboxFactory: factory,
    api: () => redux,
    enabled: () => true,
    revisions: () => revisions,
    reportFailure: () => {},
    ...overrides,
  });
}

test("a timed-out cell cancels its open preview and keeps captured logs", async () => {
  const cancelled = [];
  const transaction = {
    availability: () => ({ status: "available" }),
    preview: () => ({
      ok: true,
      value: {
        status: "previewed",
        affectedObjectIds: [],
        issues: [],
        previewId: "preview-timeout",
      },
    }),
    apply: () => {
      throw new Error("apply must not run");
    },
    cancel: (previewId) => {
      cancelled.push(previewId);
      return { ok: true, value: true };
    },
    history: () => ({ ok: true, value: { canUndo: false, canRedo: false } }),
    undo: () => ({}),
    redo: () => ({}),
  };
  const api = { ...redux, transaction };
  const runtime = runtimeFor(
    (input) => ({
      start: async () => {},
      runCell: async () => {
        input.context.api.transaction.preview({ metadata: { name: "pending" } });
        return {
          ok: false,
          logs: [{ level: "log", text: "before the loop", atMs: 4 }],
          error: { name: "TimeoutError", message: "Code cell timed out" },
          durationMs: 1_000,
          truncated: true,
        };
      },
      dispose: () => {},
    }),
    { api: () => api },
  );
  const result = await runtime.run({ source: "while (true) {}" });

  assert.equal(result.error.code, "timeout");
  assert.deepEqual(cancelled, ["preview-timeout"]);
  assert.equal(result.logs[0].text, "before the loop");
});

test("cancelling a running cell retires the preview it left open", async () => {
  const session = new EditorSession(createChart());
  const disconnect = connectTransactionApi({ session: () => session });
  try {
    let previewId = null;
    let markStarted;
    const started = new Promise((resolve) => {
      markStarted = resolve;
    });
    let finish;
    const runtime = runtimeFor((input) => ({
      start: async () => {},
      runCell: () => {
        const preview = input.context.api.transaction.preview({
          label: "pending",
          metadata: { name: "pending" },
        });
        previewId = preview.value.previewId;
        markStarted();
        return new Promise((resolve) => {
          finish = resolve;
        });
      },
      dispose: () => {
        finish?.({
          ok: false,
          logs: [],
          error: { name: "AbortError", message: "Code cell was disposed" },
          durationMs: 1,
          truncated: false,
        });
      },
    }));
    const pending = runtime.run({ source: "return 1;" });
    await started;
    runtime.cancel();
    const result = await pending;

    assert.equal(result.error.code, "cancelled");
    assert.ok(previewId);
    const replay = redux.transaction.apply(previewId);
    assert.equal(replay.value.status, "rejected");
    assert.equal(replay.value.issues[0].code, "preview.notFound");
    assert.equal(session.history.undoStack.length, 0);
  } finally {
    disconnect();
  }
});

test("an unreadable start revision fails the cell before the sandbox starts", async () => {
  const capture = {};
  const runtime = runtimeFor(factoryFor(null, capture), {
    revisions: () => {
      throw new Error("disk offline");
    },
  });
  const result = await runtime.run({ source: "return 1;" });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, "runtime");
  assert.match(result.error.message, /disk offline/);
  assert.equal(capture.input, undefined);
  assert.equal(runtime.isRunning(), false);
});

test("an unreadable end revision fails closed but keeps the captured logs", async () => {
  let reads = 0;
  const runtime = runtimeFor(
    factoryFor(
      {
        ok: true,
        value: { answer: 42 },
        logs: [{ level: "log", text: "before end read", atMs: 2 }],
        durationMs: 3,
        truncated: false,
      },
      {},
    ),
    {
      revisions: () => {
        reads += 1;
        if (reads === 1) {
          return revisions;
        }
        throw new Error("disk offline");
      },
    },
  );
  const result = await runtime.run({ source: "return 42;" });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, "runtime");
  assert.match(result.error.message, /disk offline/);
  assert.deepEqual(result.startRevisions, revisions);
  assert.equal(result.logs[0].text, "before end read");
});

test("revoking execution consent during a run cancels the active cell", async () => {
  let enabled = true;
  let notify = () => {};
  let markStarted;
  const started = new Promise((resolve) => {
    markStarted = resolve;
  });
  let resolveRun;
  const runtime = runtimeFor(
    () => ({
      start: async () => {},
      runCell: () => {
        markStarted();
        return new Promise((resolve) => {
          resolveRun = resolve;
        });
      },
      dispose: () => {
        resolveRun?.({
          ok: false,
          logs: [{ level: "log", text: "before revoke", atMs: 2 }],
          error: { name: "AbortError", message: "Code cell was disposed" },
          durationMs: 3,
          truncated: false,
        });
      },
    }),
    {
      enabled: () => enabled,
      watchEnabled: (listener) => {
        notify = listener;
        return () => {};
      },
    },
  );
  const pending = runtime.run({ source: "return 1;" });
  await started;
  enabled = false;
  notify();
  const result = await pending;

  assert.equal(result.error.code, "cancelled");
  assert.equal(result.logs[0].text, "before revoke");
  assert.equal(runtime.isRunning(), false);
});

test("a write is rejected when consent is revoked before it reaches the session", async () => {
  const session = new EditorSession(createChart());
  const disconnect = connectTransactionApi({ session: () => session });
  try {
    let enabled = true;
    let applied;
    const runtime = runtimeFor(
      (input) => ({
        start: async () => {},
        runCell: async () => {
          enabled = false;
          applied = input.context.api.transaction.apply({
            label: "cell edit",
            metadata: { name: "cell edit" },
          });
          return { ok: true, value: applied, logs: [], durationMs: 1, truncated: false };
        },
        dispose: () => {},
      }),
      {
        enabled: () => enabled,
        watchEnabled: () => () => {},
      },
    );
    const result = await runtime.run({ source: "return 1;" });

    assert.equal(result.ok, true);
    assert.equal(result.value.value.status, "rejected");
    assert.equal(result.value.value.issues[0].code, "code.execution.disabled");
    assert.equal(session.history.undoStack.length, 0);
  } finally {
    disconnect();
  }
});

test("a failed policy snapshot rejects event writes instead of treating them as untargeted", () => {
  let applyCalls = 0;
  const api = {
    ...redux,
    chart: {
      ...redux.chart,
      snapshot: () => ({
        ok: false,
        error: { code: "runtime", message: "snapshot failed" },
      }),
    },
    transaction: {
      ...redux.transaction,
      apply: () => {
        applyCalls += 1;
        throw new Error("apply must not run without a policy chart");
      },
    },
  };
  const restricted = restrictCodeCellApi(api, {
    capabilities: ["chart.write"],
    baseRevisions: revisions,
    currentRevisions: () => revisions,
  });
  try {
    const result = restricted.transaction.apply({
      events: { update: [{ id: "event-1", patch: { start: 1 } }] },
    });

    assert.equal(result.ok, true);
    assert.equal(result.value.status, "rejected");
    assert.equal(result.value.issues[0].code, "ai.policy.unavailable");
    assert.equal(applyCalls, 0);
  } finally {
    releaseCodeCellApi(restricted);
  }
});

test("the policy snapshot is reused until the chart revision changes", () => {
  let snapshotCalls = 0;
  let applyCalls = 0;
  let current = { ...revisions };
  const committed = {
    ok: true,
    value: {
      status: "committed",
      beforeFingerprint: "fp",
      afterFingerprint: "fp",
      affectedObjectIds: [],
      issues: [],
      history: null,
      conflict: null,
    },
  };
  const api = {
    ...redux,
    chart: {
      ...redux.chart,
      state: () => ({
        ok: true,
        value: {
          chartFingerprint: current.chartFingerprint,
          generation: current.generation,
        },
      }),
      snapshot: () => {
        snapshotCalls += 1;
        return { ok: true, value: { judgeLineList: [] } };
      },
    },
    transaction: {
      ...redux.transaction,
      apply: () => {
        applyCalls += 1;
        return committed;
      },
    },
  };
  const restricted = restrictCodeCellApi(api, {
    capabilities: ["chart.write"],
    currentRevisions: () => current,
  });
  try {
    restricted.transaction.apply({ label: "one", metadata: { name: "one" } });
    restricted.transaction.apply({ label: "two", metadata: { name: "two" } });
    assert.equal(applyCalls, 2);
    assert.equal(snapshotCalls, 1);

    current = { ...current, chartFingerprint: "fp-2", generation: 2 };
    restricted.transaction.apply({ label: "three", metadata: { name: "three" } });
    assert.equal(applyCalls, 3);
    assert.equal(snapshotCalls, 2);
  } finally {
    releaseCodeCellApi(restricted);
  }
});

test("recipe.plan enforces AI editing policy after resolving params and blocks allowLineDeletion bypass", async () => {
  const section = PREFERENCE_SECTIONS.settings;
  const previous = readPreference(section, {});
  const chart = createChart();
  const session = new EditorSession(chart);
  const disconnectChart = connectChartApi({ chart: () => session.chart });
  const disconnectSelection = connectSelectionApi({ session: () => session });
  const disconnectTx = connectTransactionApi({ session: () => session });
  writePreference(section, {
    "code-execution-enabled": true,
    "editing-note-speed-ai-enabled": false,
  });
  try {
    const lineId = session.chart.judgeLineList[0].id;
    const api = {
      ...redux,
      recipe: createRecipeHandle("cell.recipe.policy"),
    };
    const runtime = runtimeFor(
      (input) => ({
        start: async () => {},
        runCell: async () => {
          const indirectNoteSpeed = input.context.api.recipe.plan({
            params: { speedVal: 2.5 },
            request: {
              label: "param-speed",
              notes: {
                insert: [
                  {
                    lineIndex: 0,
                    note: {
                      type: 1,
                      startTime: [0, 0, 1],
                      endTime: [0, 0, 1],
                      positionX: 0,
                      speed: { param: "speedVal" },
                    },
                  },
                ],
              },
            },
          });
          const blockedLineDelete = input.context.api.recipe.plan({
            request: {
              label: "delete-line",
              lines: { delete: [lineId] },
            },
          });
          const leakedPlan = input.context.api.recipe.plan({
            request: {
              label: "leftover-rename",
              metadata: { name: "Should Be Cleaned" },
            },
          });
          return {
            ok: true,
            value: {
              indirectNoteSpeed,
              blockedLineDelete,
              leakedPlanId: leakedPlan.ok ? leakedPlan.value.planId : null,
            },
            logs: [],
            durationMs: 1,
            truncated: false,
          };
        },
        dispose: () => {},
      }),
      {
        api: () => api,
        allowLineDeletion: () => false,
        revisions: () => ({
          chartFingerprint: session.history.fingerprint(),
          diskSnapshot: null,
          generation: 1,
        }),
      },
    );

    const result = await runtime.run({ source: "return 1;" });
    assert.equal(result.ok, true);
    assert.equal(result.value.indirectNoteSpeed.ok, true);
    assert.equal(result.value.indirectNoteSpeed.value.status, "rejected");
    assert.equal(result.value.indirectNoteSpeed.value.issues[0].code, "ai.feature.restricted");
    assert.equal(result.value.indirectNoteSpeed.value.issues[0].path, "notes.insert[0].note.speed");
    assert.equal(result.value.blockedLineDelete.ok, true);
    assert.equal(result.value.blockedLineDelete.value.status, "rejected");
    assert.equal(result.value.blockedLineDelete.value.issues[0].code, "ai.feature.restricted");
    assert.equal(result.value.blockedLineDelete.value.issues[0].path, "lines.delete");
    assert.ok(result.value.leakedPlanId);

    // Unapplied recipe plans are purged when the cell finishes.
    const replay = api.recipe.apply(result.value.leakedPlanId);
    assert.equal(replay.ok, false);
    assert.equal(session.chart.META.name, chart.META.name);
  } finally {
    writePreference(section, previous);
    disconnectTx();
    disconnectSelection();
    disconnectChart();
  }
});

test("serial multi-transactions in one cell advance expectedRevisions while external edits still trigger stale_read", async () => {
  const session = new EditorSession(createChart());
  const disconnectChart = connectChartApi({ chart: () => session.chart });
  const disconnectTx = connectTransactionApi({ session: () => session });
  try {
    const runtime = runtimeFor(
      (input) => ({
        start: async () => {},
        runCell: async () => {
          const first = input.context.api.transaction.apply({
            label: "step 1",
            metadata: { name: "Step 1" },
          });
          const second = input.context.api.transaction.apply({
            label: "step 2",
            metadata: { name: "Step 2" },
          });
          // Simulate an external user edit mutating the session outside the cell.
          session.commitChart("human edit", {
            ...session.chart,
            META: { ...session.chart.META, composer: "Human" },
          });
          const thirdAfterExternal = input.context.api.transaction.apply({
            label: "step 3",
            metadata: { name: "Step 3" },
          });
          return {
            ok: true,
            value: { first, second, thirdAfterExternal },
            logs: [],
            durationMs: 1,
            truncated: false,
          };
        },
        dispose: () => {},
      }),
      {
        revisions: () => ({
          chartFingerprint: session.history.fingerprint(),
          diskSnapshot: null,
          generation: 1,
        }),
      },
    );

    const result = await runtime.run({ source: "return 1;" });
    assert.equal(result.ok, true);
    assert.equal(result.value.first.value.status, "committed");
    assert.equal(result.value.second.value.status, "committed");
    assert.equal(result.value.thirdAfterExternal.value.status, "rejected");
    assert.equal(result.value.thirdAfterExternal.value.issues[0].code, "stale_read");
    assert.equal(session.chart.META.name, "Step 2");
    assert.equal(session.chart.META.composer, "Human");
  } finally {
    disconnectTx();
    disconnectChart();
  }
});

test("accessMode ceiling blocks write requests in read mode and allows assets.write only when opted in", async () => {
  const capture = {};
  const readOnlyRuntime = runtimeFor(
    factoryFor({ ok: true, value: "ok", logs: [], durationMs: 1, truncated: false }, capture),
    { accessMode: () => "read" },
  );
  const deniedWrite = await readOnlyRuntime.run({ source: "return 1;", profile: "write" });
  assert.equal(deniedWrite.ok, false);
  assert.equal(deniedWrite.error.code, "capabilityDenied");
  assert.equal(capture.input, undefined);

  const allowedRead = await readOnlyRuntime.run({ source: "return 1;", profile: "read" });
  assert.equal(allowedRead.ok, true);
  assert.equal(allowedRead.capabilities.includes("playback.read"), true);
  assert.equal(allowedRead.capabilities.includes("chart.write"), false);

  const offRuntime = runtimeFor(
    factoryFor({ ok: true, value: "ok", logs: [], durationMs: 1, truncated: false }, {}),
    { accessMode: () => "off" },
  );
  const deniedOff = await offRuntime.run({ source: "return 1;", profile: "read" });
  assert.equal(deniedOff.ok, false);
  assert.equal(deniedOff.error.code, "disabled");

  const assetCapture = {};
  const assetRuntime = runtimeFor(
    factoryFor({ ok: true, value: "ok", logs: [], durationMs: 1, truncated: false }, assetCapture),
    { allowAssetMutation: () => true },
  );
  const withAssets = await assetRuntime.run({ source: "return 1;", profile: "write" });
  assert.equal(withAssets.ok, true);
  assert.equal(withAssets.capabilities.includes("assets.write"), true);
  assert.equal(assetCapture.input.manifest.capabilities.includes("assets.write"), true);
});

test("runtime emits start, log, transaction, asset, and finish events and preserves logs on throw", async () => {
  const events = [];
  const unsubscribe = subscribeCodeCellRuntimeEvents((event) => events.push(event));
  const session = new EditorSession(createChart());
  const disconnect = connectTransactionApi({ session: () => session });
  try {
    const runtime = runtimeFor(
      (input) => ({
        start: async () => {},
        runCell: async () => {
          input.onCellLog?.({ level: "info", text: "streamed log", atMs: 2 });
          input.context.api.transaction.apply({
            label: "Rename via cell",
            metadata: { name: "Renamed" },
          });
          return {
            ok: true,
            value: { renamed: true },
            logs: [{ level: "info", text: "streamed log", atMs: 2 }],
            durationMs: 4,
            truncated: false,
          };
        },
        dispose: () => {},
      }),
      {
        revisions: () => ({
          chartFingerprint: session.history.fingerprint(),
          diskSnapshot: null,
          generation: 1,
        }),
      },
    );

    const result = await runtime.run({ source: "return true;" });
    assert.equal(result.ok, true);
    assert.equal(result.transactions?.length, 1);
    assert.equal(result.transactions[0].source, "transaction");
    assert.equal(result.transactions[0].status, "committed");
    assert.equal(result.transactions[0].diff?.metadataFields.includes("name"), true);
    assert.deepEqual(
      events.map((event) => event.type),
      ["start", "log", "transaction", "finish"],
    );
    assert.equal(events[0].run.id, result.id);
    assert.equal(events[3].runId, result.id);

    events.length = 0;
    const crashingRuntime = runtimeFor((input) => ({
      start: async () => {},
      runCell: async () => {
        input.onCellLog?.({ level: "warn", text: "before crash", atMs: 3 });
        throw new Error("sandbox crashed mid-run");
      },
      dispose: () => {},
    }));
    const crashed = await crashingRuntime.run({ source: "return 0;" });
    assert.equal(crashed.ok, false);
    assert.match(crashed.id, /^[a-f0-9]+$/);
    assert.equal(crashed.logs.length, 1);
    assert.equal(crashed.logs[0].text, "before crash");
    assert.equal(events[0].type, "start");
    assert.equal(events.at(-1)?.type, "finish");
    assert.equal(events[0].run.id, crashed.id);
    assert.equal(events.at(-1)?.runId, crashed.id);
  } finally {
    disconnect();
    unsubscribe();
  }
});

test("adjustCodeCellError preserves structured worker and bridge error codes", () => {
  const tooLarge = adjustCodeCellError({
    code: "result_too_large",
    name: "RangeError",
    message: "Code cell result exceeds 1000000 bytes",
  });
  assert.equal(tooLarge.code, "too_large");
  assert.equal(tooLarge.name, "RangeError");

  const unserializable = adjustCodeCellError({
    code: "unserializable_result",
    name: "TypeError",
    message: "Converting circular structure to JSON",
  });
  assert.equal(unserializable.code, "runtime");
  assert.equal(unserializable.name, "TypeError");

  assert.equal(
    adjustCodeCellError({
      code: "capabilityDenied",
      name: "Error",
      message: "Denied without keyword",
    }).code,
    "capabilityDenied",
  );
  assert.equal(
    adjustCodeCellError({
      code: "stale_read",
      name: "Error",
      message: "Revision mismatch",
    }).code,
    "stale_read",
  );
});
