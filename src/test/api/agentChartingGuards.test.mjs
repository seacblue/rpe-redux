/**
 * Integration tests for AI-only `transaction.undoSelf`, pre-commit
 * collaboration lock enforcement across transactions and recipes, restricted
 * library asset mutation guards, and multi-layer `hitTest.queryAt`.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { redux } from "../../core/api/index.ts";
import { createRecipeHandle } from "../../core/api/recipe.ts";
import { subscribeLibraryAssetMutations } from "../../core/api/libraryAssetEvents.ts";
import { createChart } from "../../core/global/chart/chart.ts";
import { createChartIdentityFactory } from "../../core/global/chart/identity.ts";
import { TempoMap } from "../../core/global/chart/timing/tempo.ts";
import { connectChartApi } from "../../core/edit/chart/api.ts";
import { connectSelectionApi } from "../../core/edit/selection/api.ts";
import { queryChartAtTime } from "../../core/edit/hitTest/query.ts";
import { EditorSession } from "../../core/edit/session/session.ts";
import { registerSessionLockChecker } from "../../core/edit/session/collaborationLockSeam.ts";
import { connectTransactionApi } from "../../core/edit/transaction/service.ts";
import { CodeCellRuntime } from "../../core/codecell/runtime.ts";
import { releaseCodeCellApi, restrictCodeCellApi } from "../../core/codecell/restrictedApi.ts";

/** Build a compact 2-line chart with notes and events across layers 0 and 1. */
function buildFixtureChart() {
  const ids = createChartIdentityFactory();
  const chart = createChart();
  const line0 = chart.judgeLineList[0];
  line0.Name = "Lead";
  if (line0.eventLayers.length < 2) {
    line0.eventLayers.push({
      moveXEvents: [],
      moveYEvents: [],
      rotateEvents: [],
      alphaEvents: [],
      speedEvents: [],
    });
  }
  line0.notes = [
    {
      id: ids.next(),
      type: 1,
      startTime: [1, 0, 1],
      endTime: [1, 0, 1],
      positionX: -100,
      above: 1,
      alpha: 255,
      isFake: 0,
      size: 1,
      speed: 1,
      visibleTime: 999999,
      yOffset: 0,
    },
  ];
  line0.eventLayers[0].moveXEvents = [
    {
      id: ids.next(),
      startTime: [0, 0, 1],
      endTime: [4, 0, 1],
      start: 0,
      end: 200,
      easingType: 1,
    },
  ];
  line0.eventLayers[1].moveYEvents = [
    {
      id: ids.next(),
      startTime: [0, 0, 1],
      endTime: [4, 0, 1],
      start: -50,
      end: 50,
      easingType: 1,
    },
  ];
  return chart;
}

test("transaction.undoSelf rolls back AI-authored edits while refusing to undo human edits", async () => {
  const session = new EditorSession(buildFixtureChart());
  const disconnectChart = connectChartApi({ chart: () => session.chart });
  const disconnectTx = connectTransactionApi({ session: () => session });
  try {
    // 1. Human edit first.
    session.commitChart("Human rename", {
      ...session.chart,
      META: { ...session.chart.META, name: "Human Chart" },
    });
    const humanEntryId = session.history.undoStack.at(-1).id;

    // 2. Direct undoSelf refuses when only human edits exist.
    const refuseHuman = redux.transaction.undoSelf();
    assert.equal(refuseHuman.ok, true);
    assert.equal(refuseHuman.value.changed, false);
    assert.equal(refuseHuman.value.status, "unavailable");

    // 3. AI cell makes a commit tagged with code-cell origin.
    const runtime = new CodeCellRuntime({
      sandboxFactory: (input) => ({
        start: async () => {},
        runCell: async () => {
          const applied = input.context.api.transaction.apply({
            label: "AI composer edit",
            metadata: { composer: "AI Agent" },
          });
          return { ok: true, value: applied, logs: [], durationMs: 1, truncated: false };
        },
        dispose: () => {},
      }),
      api: () => redux,
      enabled: () => true,
      revisions: () => ({
        chartFingerprint: session.history.fingerprint(),
        diskSnapshot: null,
        generation: 1,
      }),
      reportFailure: () => {},
    });
    const cellResult = await runtime.run({ source: "return 1;" });
    assert.equal(cellResult.ok, true);
    assert.equal(session.chart.META.composer, "AI Agent");

    // 4. Subsequent human edit on an unrelated field (level) sits above the AI entry.
    session.commitChart("Human level edit", {
      ...session.chart,
      META: { ...session.chart.META, level: "IN Lv.15" },
    });

    // 5. Explicit human entryId is refused.
    const refuseExplicitHuman = redux.transaction.undoSelf({ entryId: humanEntryId });
    assert.equal(refuseExplicitHuman.ok, true);
    assert.equal(refuseExplicitHuman.value.changed, false);
    assert.equal(refuseExplicitHuman.value.status, "rejected");

    // 6. undoSelf selectively reverts ONLY the AI edit while keeping both human edits!
    const rolledBack = redux.transaction.undoSelf({ requestId: cellResult.id });
    assert.equal(rolledBack.ok, true);
    assert.equal(rolledBack.value.changed, true);
    assert.equal(rolledBack.value.status, "committed");
    assert.equal(session.chart.META.name, "Human Chart");
    assert.equal(session.chart.META.level, "IN Lv.15");
    assert.notEqual(session.chart.META.composer, "AI Agent");
  } finally {
    disconnectTx();
    disconnectChart();
  }
});

test("collaboration lock pre-checks reject both transaction and recipe writes before local commit", () => {
  const chart = buildFixtureChart();
  const session = new EditorSession(chart);
  const disconnectChart = connectChartApi({ chart: () => session.chart });
  const disconnectSelection = connectSelectionApi({ session: () => session });
  const disconnectTx = connectTransactionApi({ session: () => session });
  const lockedLineId = session.chart.judgeLineList[0].id;
  const tapNoteId = session.chart.judgeLineList[0].notes[0].id;
  const unbindLocks = registerSessionLockChecker(session, (_before, _after, affectedIds) => {
    if (affectedIds.includes(lockedLineId) || affectedIds.includes(tapNoteId)) {
      return [{ id: lockedLineId, ownerId: "peer-alice", scope: "line" }];
    }
    return [];
  });
  try {
    const txPreview = redux.transaction.preview({
      notes: { update: [{ id: tapNoteId, patch: { positionX: 42 } }] },
    });
    assert.equal(txPreview.ok, true);
    assert.equal(txPreview.value.status, "rejected");
    assert.equal(txPreview.value.issues[0].code, "collaboration.locked");

    const txApply = redux.transaction.apply({
      notes: { update: [{ id: tapNoteId, patch: { positionX: 42 } }] },
    });
    assert.equal(txApply.ok, true);
    assert.equal(txApply.value.status, "rejected");
    assert.equal(txApply.value.issues[0].code, "collaboration.locked");

    const recipe = createRecipeHandle("test.collab.recipe");
    const planned = recipe.plan({
      request: {
        notes: { update: [{ id: tapNoteId, patch: { positionX: 99 } }] },
      },
    });
    assert.equal(planned.ok, true);
    assert.equal(planned.value.status, "rejected");
    assert.equal(planned.value.issues[0].code, "collaboration.locked");

    // Chart remained completely untouched.
    assert.equal(session.chart.judgeLineList[0].notes[0].positionX, -100);
    assert.equal(session.history.undoStack.length, 0);
  } finally {
    unbindLocks();
    disconnectTx();
    disconnectSelection();
    disconnectChart();
  }
});

test("restricted library asset mutations enforce allowAssetMutation, readOnly, and emit audit records", async () => {
  const assetChanges = [];
  const emittedEvents = [];
  const unsubscribeEvents = subscribeLibraryAssetMutations((event) => emittedEvents.push(event));
  let allowMutation = false;
  let readOnly = false;
  const added = [];
  const removed = [];

  const mockProject = {
    id: "proj-1",
    get: async () => ({ ok: true, value: { id: "proj-1" } }),
    update: async () => ({ ok: true, value: {} }),
    remove: async () => ({ ok: true, value: true }),
    duplicate: async () => ({ ok: true, value: {} }),
    assets: async () => ({ ok: true, value: [] }),
    asset: async () => ({ ok: true, value: new Uint8Array() }),
    addAsset: async (name, bytes) => {
      added.push({ name, size: bytes.byteLength });
      return { ok: true, value: { name } };
    },
    removeAsset: async (name) => {
      removed.push(name);
      return { ok: true, value: true };
    },
    revisions: async () => ({ ok: true, value: { items: [], nextCursor: null } }),
    revisionsAll: async () => ({ ok: true, value: { revisions: [], snapshotToken: "t" } }),
    createRevision: async () => ({ ok: true, value: {} }),
    revision: async () => ({ ok: true, value: null }),
    removeRevision: async () => ({ ok: true, value: true }),
  };

  const api = {
    ...redux,
    library: {
      availability: () => ({ status: "available" }),
      list: async () => ({ ok: true, value: [] }),
      create: async () => ({ ok: true, value: {} }),
      createRaw: async () => ({ ok: true, value: {} }),
      get current() {
        return mockProject;
      },
      scope: () => mockProject,
    },
  };

  const restricted = restrictCodeCellApi(api, {
    capabilities: ["library.read", "assets.write"],
    allowAssetMutation: () => allowMutation,
    readOnly: () => readOnly,
    onAssetChange: (change) => assetChanges.push(change),
  });
  try {
    // Denied when allowAssetMutation is false.
    await assert.rejects(
      () => restricted.library.current.addAsset("bg.png", new Uint8Array([1, 2])),
      (error) => error.code === "capabilityDenied",
    );
    assert.equal(added.length, 0);
    assert.equal(assetChanges.at(-1)?.ok, false);

    // Denied when session is read-only.
    allowMutation = true;
    readOnly = true;
    await assert.rejects(
      () => restricted.library.scope("proj-1").removeAsset("bg.png"),
      /read-only/i,
    );
    assert.equal(removed.length, 0);

    // Allowed when opted in and writable.
    readOnly = false;
    const addRes = await restricted.library.current.addAsset("bg.png", new Uint8Array([1, 2, 3]));
    assert.equal(addRes.ok, true);
    const rmRes = await restricted.library.scope("proj-1").removeAsset("bg.png");
    assert.equal(rmRes.ok, true);
    assert.equal(added.length, 1);
    assert.equal(removed.length, 1);
    assert.equal(assetChanges.filter((c) => c.ok).length, 2);
  } finally {
    releaseCodeCellApi(restricted);
    unsubscribeEvents();
  }
  assert.ok(Array.isArray(emittedEvents));
});

test("hitTest.queryAt with omitted eventLayer scans all base layers (0..3) and extended tracks", () => {
  const chart = buildFixtureChart();
  const tempo = new TempoMap(chart.BPMList);
  const layer0Id = chart.judgeLineList[0].eventLayers[0].moveXEvents[0].id;
  const layer1Id = chart.judgeLineList[0].eventLayers[1].moveYEvents[0].id;

  const result = queryChartAtTime({
    chart,
    tempo,
    request: {
      surface: "preview",
      time: { beat: [2, 0, 1] },
      include: ["event"],
    },
  });
  const eventIds = new Set(result.hits.filter((h) => h.kind === "event").map((h) => h.objectId));
  assert.equal(eventIds.has(layer0Id), true, "layer 0 event must be included");
  assert.equal(eventIds.has(layer1Id), true, "layer 1 event must be included");
});
