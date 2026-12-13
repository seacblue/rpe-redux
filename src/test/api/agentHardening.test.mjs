/**
 * Hardening regression tests for PR #467 security, collaboration, undo, policy,
 * and resource-budget guarantees:
 * - `workspaceShaders` capability, owner isolation, atomic preflight, Undo/Redo,
 *   collaboration rejection, and document-switch cleanup
 * - unique per-transaction collaboration ids for serial multi-tx Code Cells
 * - `adapter.ts` default `"read"` profile fallback in read-only mode
 * - `undoSelf` remote-entry skipping, `selectiveUndo` collaboration lock checks,
 *   and `history.ts` remote-AI `preserveRedo` / `rebaseRedoStack` byte accounting
 * - `applyBlockAreas` negative-range update rejection
 * - `sandboxBridge.ts` binary chunk charge-before-allocate order
 * - `previewId` session/owner isolation and `library.current.id` proxy alignment
 * - `aiEditingPolicy` gates for `notes.move` and `events.move`
 * - `restrictedHandles` proxy for `recipe.previewFrame` and `frameForChart` exclusion
 */
import assert from "node:assert/strict";
import test from "node:test";
import { redux } from "../../core/api/index.ts";
import { CollaborationRooms } from "../../core/collaboration/room.ts";
import { CODE_CELL_HISTORY_ORIGIN } from "../../core/codecell/contract.ts";
import { CODE_CELL_ACCESS_MODE_KEY, CODE_EXECUTION_KEY } from "../../core/codecell/enabled.ts";
import { releaseCodeCellApi, restrictCodeCellApi } from "../../core/codecell/restrictedApi.ts";
import { CodeCellRuntime } from "../../core/codecell/runtime.ts";
import { CELL_WORKER_SOURCE } from "../../core/codecell/workerSource.ts";
import { aiTransactionIssues } from "../../core/edit/aiEditingPolicy.ts";
import { createCodeCellAdapter } from "../../core/edit/codecell/adapter.ts";
import { chartFingerprint } from "../../core/edit/document/chartRevision.ts";
import { evaluatePreviewFrameData } from "../../core/edit/preview/frameData.ts";
import { connectPreviewApi, withPreviewRequestOwner } from "../../core/edit/preview/api.ts";
import { connectSelectionApi } from "../../core/edit/selection/api.ts";
import { registerSessionLockChecker } from "../../core/edit/session/collaborationLockSeam.ts";
import { History } from "../../core/edit/session/history.ts";
import { selectiveUndo } from "../../core/edit/session/selectiveUndo.ts";
import { EditorSession } from "../../core/edit/session/session.ts";
import { getPreviewTransactionChart } from "../../core/edit/transaction/preview.ts";
import { connectTransactionApi } from "../../core/edit/transaction/service.ts";
import { ExtensionCapabilityError } from "../../core/extensions/capabilities.ts";
import { gateExtensionApi } from "../../core/extensions/capabilityGate.ts";
import { createChart } from "../../core/global/chart/chart.ts";
import { createChartObjectId } from "../../core/global/chart/identity.ts";
import { workspaceShaderPasses } from "../../core/global/chart/shader/workspacePasses.ts";
import { EDITING_FEATURE_AI_KEYS } from "../../core/settings/editingFeatureKeys.ts";
import {
  PREFERENCE_SECTIONS,
  readPreference,
  writePreference,
} from "../../core/state/preferences.ts";
import {
  BridgeBudgetError,
  createBridgeBudget,
  decodeBridgeArgs,
} from "../../frontend/platform/sandboxBridge.ts";

const SETTINGS_SECTION = PREFERENCE_SECTIONS.settings;

async function withSettingsAsync(patch, run) {
  const previous = readPreference(SETTINGS_SECTION, {});
  writePreference(SETTINGS_SECTION, patch);
  try {
    return await run();
  } finally {
    writePreference(SETTINGS_SECTION, previous);
  }
}

function samplePass(id, label = "Sample Pass") {
  return {
    id,
    label,
    source: "void mainImage(out vec4 c, in vec2 uv) { c = vec4(1.0); }",
    position: { kind: "after-layer", layer: "notes" },
  };
}

test("workspaceShaders enforces workspace.shader capability, owner isolation, atomic preflight, Undo/Redo, and cleanup", () => {
  const session = new EditorSession(createChart());
  const disconnect = connectTransactionApi({ session: () => session });
  const passA = "hardening.ext.a.pass";
  const passShared = "hardening.shared.pass";
  try {
    workspaceShaderPasses.unregister(passA);
    workspaceShaderPasses.unregister(passShared);

    // 1. Extension with only chart.write cannot touch workspaceShaders.
    const writeOnlyExt = gateExtensionApi(
      redux,
      new Set(["chart.read", "chart.write"]),
      "ext.no-shader",
    );
    assert.throws(
      () =>
        writeOnlyExt.transaction.preview({
          label: "Unauthorized shader",
          workspaceShaders: { register: [samplePass(passA)] },
        }),
      (error) =>
        error instanceof ExtensionCapabilityError && error.capability === "workspace.shader",
    );
    assert.throws(
      () =>
        writeOnlyExt.transaction.apply({
          label: "Unauthorized shader apply",
          workspaceShaders: { enable: [passA] },
        }),
      (error) =>
        error instanceof ExtensionCapabilityError && error.capability === "workspace.shader",
    );

    // 2. Owner A registers passA with workspace.shader grant; pure workspaceShaders tx enters history & supports undo/redo.
    const extA = gateExtensionApi(
      redux,
      new Set(["chart.read", "chart.write", "workspace.shader"]),
      "ext.alpha",
    );
    const extB = gateExtensionApi(
      redux,
      new Set(["chart.read", "chart.write", "workspace.shader"]),
      "ext.beta",
    );

    const appliedA = extA.transaction.apply({
      label: "Register alpha shader",
      workspaceShaders: { register: [samplePass(passA)], enable: [passA] },
    });
    assert.equal(appliedA.ok, true);
    assert.equal(appliedA.value.status, "committed");
    assert.ok(appliedA.value.history?.entryId, "pure workspaceShaders commit must record history");
    assert.equal(workspaceShaderPasses.ownerOf(passA), "ext.alpha");
    assert.equal(
      workspaceShaderPasses.list().some((entry) => entry.id === passA && entry.enabled),
      true,
    );

    // 3. Owner B cannot register, disable, or unregister Owner A's pass; rejected at preview/apply without partial chart commit.
    const chartNameBefore = session.chart.META.name;
    const undoDepthBefore = session.history.undoStack.length;
    const conflictPreview = extB.transaction.preview({
      label: "Steal alpha shader",
      metadata: { name: "should-not-commit" },
      workspaceShaders: { register: [samplePass(passA, "Hijacked")] },
    });
    assert.equal(conflictPreview.ok, true);
    assert.equal(conflictPreview.value.status, "rejected");
    assert.ok(
      conflictPreview.value.issues.some((entry) => entry.code === "workspaceShader.owner.conflict"),
    );

    const conflictDisable = extB.transaction.apply({
      label: "Disable alpha shader",
      metadata: { name: "should-not-commit" },
      workspaceShaders: { disable: [passA] },
    });
    assert.equal(conflictDisable.ok, true);
    assert.equal(conflictDisable.value.status, "rejected");
    assert.equal(session.chart.META.name, chartNameBefore);
    assert.equal(session.history.undoStack.length, undoDepthBefore);

    // 4. TOCTOU preflight: B previews an unclaimed id, A claims it via shader registry before B applies;
    // B fails atomically before session.commitChart so neither chart nor history mutates.
    const previewB = extB.transaction.preview({
      label: "Claim shared pass",
      metadata: { name: "beta-chart-change" },
      workspaceShaders: { register: [samplePass(passShared, "Beta")] },
    });
    assert.equal(previewB.ok, true);
    assert.equal(previewB.value.status, "previewed");

    workspaceShaderPasses.register(samplePass(passShared, "Alpha"), "ext.alpha");
    const undoBeforeBetaApply = session.history.undoStack.length;

    const raceApplyB = extB.transaction.apply(previewB.value.previewId);
    assert.equal(raceApplyB.ok, true);
    assert.equal(raceApplyB.value.status, "rejected");
    assert.ok(
      raceApplyB.value.issues.some((entry) => entry.code === "workspaceShader.owner.conflict"),
    );
    assert.equal(session.chart.META.name, chartNameBefore);
    assert.equal(session.history.undoStack.length, undoBeforeBetaApply);
    assert.equal(workspaceShaderPasses.ownerOf(passShared), "ext.alpha");

    // 5. Undo & Redo accurately roll back and re-apply workspace shader registry snapshots.
    assert.equal(session.travel("undo"), true);
    assert.equal(workspaceShaderPasses.has(passA), false);
    assert.equal(session.travel("redo"), true);
    assert.equal(workspaceShaderPasses.has(passA), true);
    assert.equal(workspaceShaderPasses.ownerOf(passA), "ext.alpha");

    // 6. Document switch cleanup (`revertSideEffects`) clears workspace shader side effects so they do not leak across charts.
    session.revertSideEffects();
    assert.equal(workspaceShaderPasses.has(passA), false);

    // 7. Collaboration sessions reject workspaceShaders.
    session.setCollaborationAccess(true, false);
    session.setCollaborationActor("member-1");
    const collabRejected = extA.transaction.apply({
      label: "Collab shader",
      workspaceShaders: { register: [samplePass(passA)] },
    });
    assert.equal(collabRejected.ok, true);
    assert.equal(collabRejected.value.status, "rejected");
    assert.ok(
      collabRejected.value.issues.some(
        (entry) => entry.code === "workspaceShaders.collaboration.unsupported",
      ),
    );
  } finally {
    workspaceShaderPasses.unregister(passA);
    workspaceShaderPasses.unregister(passShared);
    disconnect();
  }
});

test("serial multi-transaction Code Cell emits unique collaboration transaction ids without transaction_reused", () => {
  const session = new EditorSession(createChart());
  const disconnectTx = connectTransactionApi({ session: () => session });
  const disconnectSel = connectSelectionApi({ session: () => session });
  try {
    const gated = gateExtensionApi(redux, new Set(["chart.read", "chart.write"]));
    const restricted = restrictCodeCellApi(gated, {
      requestId: "cell-serial-1",
      capabilities: ["chart.read", "chart.write"],
      baseRevisions: { generation: 1, chartFingerprint: chartFingerprint(session.chart) },
      currentRevisions: () => ({
        generation: 1,
        chartFingerprint: chartFingerprint(session.chart),
      }),
      enabled: () => true,
      allowLineDeletion: () => false,
      allowAssetMutation: () => false,
    });
    const first = restricted.transaction.apply({ label: "Step 1", metadata: { name: "Step 1" } });
    const second = restricted.transaction.apply({ label: "Step 2", metadata: { name: "Step 2" } });
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    assert.equal(first.value.status, "committed");
    assert.equal(second.value.status, "committed");

    const id1 = first.value.history.origin.requestId;
    const id2 = second.value.history.origin.requestId;
    assert.equal(id1, "cell-serial-1#1");
    assert.equal(id2, "cell-serial-1#2");
    assert.equal(first.value.history.origin.cellId, "cell-serial-1");
    assert.equal(second.value.history.origin.cellId, "cell-serial-1");

    // Both derived transactionIds are accepted by CollaborationRooms without transaction_reused.
    const rooms = new CollaborationRooms();
    const roomChart = createChart();
    const initialName = roomChart.META.name;
    const created = rooms.create({ name: "Host", color: "#fff" }, roomChart, "fp-0");
    assert.equal(created.ok, true);
    const actorId = created.value.member.id;
    const c1 = rooms.commit(
      actorId,
      id1,
      "Step 1",
      [{ op: "set", path: "/META/name", before: initialName, after: "Step 1" }],
      undefined,
      [],
      undefined,
      CODE_CELL_HISTORY_ORIGIN,
    );
    const c2 = rooms.commit(
      actorId,
      id2,
      "Step 2",
      [{ op: "set", path: "/META/name", before: "Step 1", after: "Step 2" }],
      undefined,
      [],
      undefined,
      CODE_CELL_HISTORY_ORIGIN,
    );
    assert.equal(c1.ok, true);
    assert.equal(c2.ok, true);
    assert.equal(c1.value.originKind, CODE_CELL_HISTORY_ORIGIN);
    assert.equal(c2.value.originKind, CODE_CELL_HISTORY_ORIGIN);

    // `undoSelf({ requestId: cellId })` still matches the cell by its `cellId`.
    const undone = redux.transaction.undoSelf({ requestId: "cell-serial-1" });
    assert.equal(undone.ok, true);
    assert.equal(undone.value.status, "committed");
    assert.equal(session.chart.META.name, "Step 1");
  } finally {
    disconnectSel();
    disconnectTx();
  }
});

test("codeCellAdapter lets read mode downgrade omitted profile to read instead of forcing write", async () => {
  await withSettingsAsync(
    {
      [CODE_EXECUTION_KEY]: true,
      [CODE_CELL_ACCESS_MODE_KEY]: "read",
    },
    async () => {
      const seenCapabilities = [];
      const revs = { generation: 1, chartFingerprint: "fp-read", diskSnapshot: null };
      const runtime = new CodeCellRuntime({
        api: () => redux,
        revisions: () => revs,
        reportFailure: () => {},
        sandboxFactory: (input) => {
          seenCapabilities.push(input.context.api.capabilities());
          return {
            start: async () => {},
            runCell: async () => ({
              ok: true,
              value: { readOnlyOk: true },
              logs: [],
              durationMs: 1,
              truncated: false,
            }),
            dispose: () => {},
          };
        },
      });
      const adapter = createCodeCellAdapter({
        state: () => ({ revisions: revs }),
        enabled: () => true,
        code: { run: (request) => runtime.run(request) },
      });
      const response = await adapter.handle({
        method: "cell.run",
        params: { source: "return 42;" },
      });
      assert.equal(response.ok, true);
      assert.equal(seenCapabilities.length, 1);
      assert.equal(seenCapabilities[0].includes("chart.write"), false);
      assert.equal(seenCapabilities[0].includes("chart.read"), true);
      assert.deepEqual(response.value.value, { readOnlyOk: true });
    },
  );
});

test("undoSelf skips remote AI entries, selectiveUndo checks collaboration locks, and history restricts preserveRedo + recalculates bytes", () => {
  const session = new EditorSession(createChart());
  const disconnect = connectTransactionApi({ session: () => session });
  const localNoteId = createChartObjectId();
  const remoteNoteId = createChartObjectId();
  let lockActive = false;
  const unbindLocks = registerSessionLockChecker(session, (_before, _after, affectedIds) =>
    lockActive && affectedIds.includes(localNoteId)
      ? [{ id: localNoteId, ownerId: "actor-peer", scope: "object" }]
      : [],
  );
  try {
    session.setCollaborationAccess(true, false);
    session.setCollaborationActor("actor-local");

    // Local AI commit adds localNoteId.
    const afterLocal = structuredClone(session.chart);
    afterLocal.judgeLineList[0].notes.push({
      id: localNoteId,
      type: 1,
      startTime: [1, 0, 1],
      endTime: [1, 0, 1],
      positionX: 50,
      above: 1,
      isFake: 0,
      speed: 1,
      alpha: 255,
      size: 1,
      visibleTime: 999999,
      yOffset: 0,
    });
    afterLocal.judgeLineList[0].numOfNotes = 1;
    assert.equal(
      session.commitChart("Local AI", afterLocal, session.selectionState(), {
        affectedObjectIds: [localNoteId],
        origin: {
          kind: CODE_CELL_HISTORY_ORIGIN,
          clientId: "actor-local",
          requestId: "local#1",
        },
      }),
      true,
    );
    const localEntryId = session.history.undoStack.at(-1).id;

    // Remote AI commit from a peer sits on top of the undo stack.
    const afterRemote = structuredClone(session.chart);
    afterRemote.judgeLineList[0].notes.push({
      id: remoteNoteId,
      type: 1,
      startTime: [2, 0, 1],
      endTime: [2, 0, 1],
      positionX: -50,
      above: 1,
      isFake: 0,
      speed: 1,
      alpha: 255,
      size: 1,
      visibleTime: 999999,
      yOffset: 0,
    });
    afterRemote.judgeLineList[0].numOfNotes = 2;
    assert.equal(
      session.commitChart("Remote AI", afterRemote, session.selectionState(), {
        remote: true,
        affectedObjectIds: [remoteNoteId],
        origin: {
          kind: CODE_CELL_HISTORY_ORIGIN,
          clientId: "actor-peer",
          remote: true,
          requestId: "peer#1",
        },
      }),
      true,
    );

    // While peer holds a lock on localNoteId, selectiveUndo rejects before mutating the session.
    lockActive = true;
    const lockedUndo = selectiveUndo(session, localEntryId, "Blocked rollback");
    assert.equal(lockedUndo.status, "rejected");
    assert.equal(session.chart.judgeLineList[0].notes.length, 2);

    // Once the lock is cleared, parameterless undoSelf skips the remote AI entry and rolls back our local AI edit.
    lockActive = false;
    const undone = redux.transaction.undoSelf();
    assert.equal(undone.ok, true);
    assert.equal(undone.value.status, "committed");
    assert.deepEqual(
      session.chart.judgeLineList[0].notes.map((note) => note.id),
      [remoteNoteId],
    );
  } finally {
    unbindLocks();
    disconnect();
  }

  // History.record: remote AI commits clear redo instead of rebasing it; local AI commits rebase redo and update bytes.
  const chart0 = createChart();
  const history = new History(chart0);
  const chart1 = structuredClone(chart0);
  chart1.META.name = "Human 1";
  history.record("Human 1", chart1, {}, { affectedObjectIds: [] });
  assert.ok(history.undo());
  assert.equal(history.redoStack.length, 1);

  const remoteChart = structuredClone(chart0);
  remoteChart.META.composer = "Remote AI";
  history.record(
    "Remote AI",
    remoteChart,
    {},
    {
      origin: { kind: CODE_CELL_HISTORY_ORIGIN, remote: true, requestId: "remote#1" },
    },
  );
  assert.equal(history.redoStack.length, 0, "remote AI commit must not preserve/rebase redo");

  // Local non-collaborative AI commit preserves redo and recalculates entry bytes.
  const localHistory = new History(chart0);
  const humanEdit = structuredClone(chart0);
  humanEdit.META.name = "A".repeat(400);
  localHistory.record("Big Human", humanEdit, {}, { affectedObjectIds: [] });
  assert.ok(localHistory.undo());
  const localAi = structuredClone(chart0);
  localAi.META.composer = "Local AI";
  localHistory.record(
    "Local AI",
    localAi,
    {},
    {
      origin: { kind: CODE_CELL_HISTORY_ORIGIN, requestId: "local-solo#1" },
    },
  );
  assert.equal(localHistory.redoStack.length, 1);
  assert.ok(localHistory.redoStack[0].bytes > 0);
});

test("applyBlockAreas rejects inverted disappearTime < appearTime on update", () => {
  const session = new EditorSession(createChart());
  const disconnect = connectTransactionApi({ session: () => session });
  try {
    const inserted = redux.transaction.apply({
      label: "Insert block area",
      blockAreas: {
        insert: [
          {
            area: {
              bottomLeft: { x: -100, y: -100 },
              topRight: { x: 100, y: 100 },
              appearTime: [2, 0, 1],
              disappearTime: [6, 0, 1],
            },
          },
        ],
      },
    });
    assert.equal(inserted.ok, true);
    assert.equal(inserted.value.status, "committed");
    const areaId = session.chart.blockAreaList[0].id;

    const badUpdate = redux.transaction.apply({
      label: "Invert block area",
      blockAreas: {
        update: [{ id: areaId, patch: { disappearTime: [1, 0, 1] } }],
      },
    });
    assert.equal(badUpdate.ok, true);
    assert.equal(badUpdate.value.status, "rejected");
    assert.ok(badUpdate.value.issues.some((entry) => entry.code === "blockArea.range.invalid"));
  } finally {
    disconnect();
  }
});

test("decodeBridgeArgs charges binary chunk length before allocating from number arrays", () => {
  let elementAccessed = false;
  const giantArray = new Proxy(new Array(1024), {
    get(target, prop, receiver) {
      if (prop === "0") {
        elementAccessed = true;
      }
      return Reflect.get(target, prop, receiver);
    },
  });
  const budget = createBridgeBudget({ bytes: 128, binaryBytes: 128 });
  assert.throws(
    () => decodeBridgeArgs({ __bytesChunks: [giantArray] }, {}, budget),
    (error) => error instanceof BridgeBudgetError && error.kind === "bytes",
  );
  assert.equal(
    elementAccessed,
    false,
    "must reject oversized array chunk before iterating elements",
  );
});

test("previewId lookups isolate sessions and owners, and workerSource omits library.current.id", () => {
  const sessionA = new EditorSession(createChart());
  const sessionB = new EditorSession(createChart());
  const disconnect = connectTransactionApi({ session: () => sessionA });
  try {
    const extA = gateExtensionApi(redux, new Set(["chart.read", "chart.write"]), "ext.preview.a");
    const preview = extA.transaction.preview({
      label: "Owned preview",
      metadata: { name: "Preview Only" },
    });
    assert.equal(preview.ok, true);
    assert.equal(preview.value.status, "previewed");
    const previewId = preview.value.previewId;

    // Matching session + owner succeeds; wrong session or wrong/missing owner is rejected.
    assert.ok(getPreviewTransactionChart(previewId, { session: sessionA, owner: "ext.preview.a" }));
    assert.equal(
      getPreviewTransactionChart(previewId, { session: sessionB, owner: "ext.preview.a" }),
      null,
    );
    assert.equal(
      getPreviewTransactionChart(previewId, { session: sessionA, owner: "ext.preview.b" }),
      null,
    );
    assert.equal(getPreviewTransactionChart(previewId, { session: sessionA }), null);

    // evaluatePreviewFrameData respects owner & session scoping.
    assert.throws(
      () =>
        evaluatePreviewFrameData(
          withPreviewRequestOwner({ seconds: 0, previewId }, "ext.preview.b"),
          { chart: sessionA.chart, session: sessionA },
        ),
      RangeError,
    );
    const ownedData = evaluatePreviewFrameData(
      withPreviewRequestOwner({ seconds: 0, previewId, include: ["timing"] }, "ext.preview.a"),
      { chart: sessionA.chart, session: sessionA },
    );
    assert.equal(ownedData.frames.length, 1);
  } finally {
    disconnect();
  }

  // Worker proxy guard ensures `redux.library.current.id` returns undefined rather than a callable proxy.
  assert.match(
    CELL_WORKER_SOURCE,
    /path\[0\] === "library"\s*&&\s*path\[1\] === "current"\s*&&\s*property === "id"/,
  );
});

test("aiEditingPolicy enforces gates on notes.move and events.move without eventLayers or extendedEvents bypass", async () => {
  await withSettingsAsync(
    {
      [CODE_EXECUTION_KEY]: true,
      [EDITING_FEATURE_AI_KEYS.noteSpeed]: false,
      [EDITING_FEATURE_AI_KEYS.bezier]: false,
      [EDITING_FEATURE_AI_KEYS.eventLayers]: false,
      [EDITING_FEATURE_AI_KEYS.extendedEvents]: false,
    },
    () => {
      const chart = {
        judgeLineList: [
          {
            id: "line-0",
            eventLayers: [
              { moveXEvents: [{ id: "ev-base-0" }] },
              { moveXEvents: [{ id: "ev-layer-1" }] },
            ],
            extended: {
              colorEvents: [{ id: "ev-ext" }],
            },
          },
          { id: "line-1", eventLayers: [{}], extended: {} },
        ],
      };

      const issues = aiTransactionIssues(
        {
          notes: {
            move: [
              { id: "note-1", lineIndex: 1, patch: { speed: 2.5, positionX: 120 } },
              { id: "note-2", lineIndex: 1, patch: { positionX: -60 } },
            ],
          },
          events: {
            move: [
              // Moving a layer-0 event into restricted layer 1 with a restricted bezier patch.
              { id: "ev-base-0", lineIndex: 1, layer: 1, patch: { bezier: 1 } },
              // Moving a layer-0 event into restricted extended track.
              { id: "ev-base-0", lineIndex: 1, eventType: "colorEvents", layer: "extended" },
              // Moving an existing restricted layer-1 event out to layer 0.
              { id: "ev-layer-1", lineIndex: 1, layer: 0 },
              // Moving an existing extended event out to base layer 0.
              { id: "ev-ext", lineIndex: 1, eventType: "moveXEvents", layer: 0 },
            ],
          },
        },
        chart,
      );
      const paths = issues.map((item) => item.path);
      assert.ok(paths.includes("notes.move[0].patch.speed"));
      assert.equal(
        paths.some((path) => path?.startsWith("notes.move[1]")),
        false,
      );
      assert.ok(paths.includes("events.move[0].layer"));
      assert.ok(paths.includes("events.move[0].patch.bezier"));
      assert.ok(paths.includes("events.move[1].eventType"));
      assert.ok(paths.includes("events.move[1].layer"));
      assert.ok(paths.includes("events.move[2].id"));
      assert.ok(paths.includes("events.move[3].id"));

      // Missing chart snapshot fails closed for events.move.
      const unavailableIssues = aiTransactionIssues(
        { events: { move: [{ id: "ev-base-0", lineIndex: 1 }] } },
        undefined,
      );
      assert.deepEqual(
        unavailableIssues.map((item) => [item.code, item.path]),
        [["ai.policy.unavailable", "events.move[0].id"]],
      );
    },
  );
});

test("restrictCodeCellApi proxies recipe.previewFrame with plan ownership and consent guards, and hides preview.frameForChart", async () => {
  const session = new EditorSession(createChart());
  const disconnectTx = connectTransactionApi({ session: () => session });
  const disconnectSel = connectSelectionApi({ session: () => session });
  let frameForChartCalls = 0;
  const disconnectPreview = connectPreviewApi({
    snapshot: () => null,
    subscribe: () => () => {},
    frame: async () => {
      throw new Error("live frame should not be called");
    },
    frameData: async () => {
      throw new Error("frameData should not be called");
    },
    frameForChart: async (chart, spec) => {
      frameForChartCalls += 1;
      return {
        seconds: spec.seconds ?? 0,
        beat: spec.beat ?? [0, 0, 1],
        beatValue: 0,
        width: spec.width,
        height: spec.height,
        format: spec.format,
        mimeType: "image/png",
        quality: spec.quality,
        dataUrl: "data:image/png;base64,AA==",
        byteLength: 1,
        chartFingerprint: chartFingerprint(chart),
      };
    },
  });
  let enabled = true;
  const gated = gateExtensionApi(
    redux,
    new Set(["chart.read", "chart.write", "selection.read", "preview.read"]),
    "cell.preview-frame-test",
  );
  const restricted = restrictCodeCellApi(gated, {
    requestId: "cell-pf-1",
    capabilities: ["chart.read", "chart.write", "selection.read", "preview.read"],
    baseRevisions: {
      chartFingerprint: chartFingerprint(session.chart),
      diskSnapshot: null,
      generation: 1,
    },
    currentRevisions: () => ({
      chartFingerprint: chartFingerprint(session.chart),
      diskSnapshot: null,
      generation: 1,
    }),
    enabled: () => enabled,
  });
  try {
    assert.equal("frameForChart" in gated.preview, false);
    assert.equal("frameForChart" in restricted.preview, false);

    // A plan created outside this cell cannot be previewed by this cell.
    const foreignPlan = redux.recipe.plan({
      request: { label: "Foreign", metadata: { name: "Foreign Chart" } },
    });
    assert.equal(foreignPlan.ok, true);
    const foreignFrame = await restricted.recipe.previewFrame(foreignPlan.value.planId, {
      beat: 0,
    });
    assert.equal(foreignFrame.ok, false);
    assert.equal(foreignFrame.error.code, "invalid_request");
    assert.equal(frameForChartCalls, 0);
    redux.recipe.cancel(foreignPlan.value.planId);

    // Cell's own plan can be previewed without consuming it, then applied cleanly.
    const ownPlan = restricted.recipe.plan({
      request: { label: "Owned", metadata: { name: "Cell Previewed Chart" } },
    });
    assert.equal(ownPlan.ok, true);
    const ownFrame = await restricted.recipe.previewFrame(ownPlan.value.planId, { beat: 0 });
    assert.equal(ownFrame.ok, true);
    assert.equal(ownFrame.value.dataUrl, "data:image/png;base64,AA==");
    assert.equal(frameForChartCalls, 1);

    // Turning consent off blocks previewFrame immediately.
    enabled = false;
    const disabledFrame = await restricted.recipe.previewFrame(ownPlan.value.planId, { beat: 0 });
    assert.equal(disabledFrame.ok, false);
    assert.equal(disabledFrame.error.code, "rejected");
    assert.equal(frameForChartCalls, 1);

    // Re-enabling lets the retained plan commit with the cell's origin.
    enabled = true;
    const applied = restricted.recipe.apply(ownPlan.value.planId);
    assert.equal(applied.ok, true);
    assert.equal(applied.value.status, "committed");
    assert.equal(session.chart.META.name, "Cell Previewed Chart");
    assert.equal(session.history.undoStack.at(-1)?.origin?.cellId, "cell-pf-1");
  } finally {
    releaseCodeCellApi(restricted);
    disconnectPreview();
    disconnectSel();
    disconnectTx();
  }
});
