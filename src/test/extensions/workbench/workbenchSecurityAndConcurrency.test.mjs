/**
 * Regression tests for workbench script IndexedDB conflict propagation,
 * non-durable migration safety, serialized concurrent write queuing,
 * cross-window refresh isolation, detached frame preview, parameter errors,
 * id-less diffing, and AI-origin transaction policy enforcement.
 */
import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { redux } from "../../../core/api/index.ts";
import { setScriptsApiStorage, WorkbenchScriptAccessError } from "../../../core/api/scripts.ts";
import {
  CODE_CELL_ACCESS_MODE_KEY,
  CODE_CELL_ALLOW_SCRIPT_WRITE_KEY,
  CODE_EXECUTION_KEY,
} from "../../../core/codecell/enabled.ts";
import {
  authorizeWorkbenchScriptSave,
  notifyWorkbenchScriptsChanged,
  previewWorkbenchScript,
} from "../../../core/edit/codecell/workbenchScriptInterop.ts";
import { LocalLibraryError } from "../../../core/global/library/http.ts";
import {
  createIndexedDbWorkbenchScriptStorage,
  createMemoryWorkbenchScriptStorage,
  LEGACY_WORKBENCH_BACKUP_KEY,
  LEGACY_WORKBENCH_MIGRATED_KEY,
  LEGACY_WORKBENCH_STORAGE_KEY,
  migrateLegacyLocalStorageScripts,
} from "../../../core/global/library/workbenchScripts.ts";
import { PREFERENCE_SECTIONS, preferences } from "../../../core/state/preferences.ts";
import { registerDeferredCatalogs } from "../../../i18n/deferred.ts";
import { setLanguage } from "../../../i18n/index.ts";
import {
  flushWorkbenchScriptWritesForTests,
  hydrateWorkbenchScriptLibrary,
  readScriptLibrary,
  resetScriptLibraryForTests,
  setActiveWorkbenchProjectId,
  WORKBENCH_LOCAL_OWNER,
  writeScriptLibrary,
} from "../../../frontend/screens/editor/inspector/scripts/scriptLibrary.ts";
import { createInteractiveDom, installTsxLoader } from "../ui/tsxDomTestHarness.mjs";
import {
  createEditableSession,
  createFakeIndexedDb,
  memoryKeyValueStorage,
  setSelectedNotesXSteps,
  shiftSelectedNotesSteps,
} from "./workbenchTestHelpers.mjs";

installTsxLoader();
registerDeferredCatalogs();
const { setEditorVisibility } = await import("../../../core/edit/state/visibility.ts");
const { EditorRuntimeProvider } =
  await import("../../../frontend/screens/editor/workspace/runtime/composition/EditorRuntime.tsx");
const { ScriptStudioPanel } =
  await import("../../../frontend/screens/editor/inspector/scripts/ScriptsPanel.tsx");
const { runDeclarativeStepsScript } =
  await import("../../../frontend/screens/editor/inspector/scripts/scriptWorkbenchRunner.ts");
const { closeWorkspaceMode, registerWorkspaceMode } =
  await import("../../../frontend/screens/editor/workspace/container/workspaceModes.ts");

test.afterEach(() => {
  resetScriptLibraryForTests();
});

test("IndexedDB 409 version_conflict propagates without degrading to memory or losing scripts", async () => {
  const sharedBacking = new Map();
  const idbStore = createIndexedDbWorkbenchScriptStorage(createFakeIndexedDb(sharedBacking));

  const first = await idbStore.save({
    id: "idb-conflict-1",
    name: "Initial",
    steps: shiftSelectedNotesSteps(10),
  });
  assert.equal(first.script.version, 1);

  // Stale expectedVersion must throw 409 version_conflict and keep durable IndexedDB mode.
  await assert.rejects(
    () =>
      idbStore.save({
        id: "idb-conflict-1",
        name: "Stale Overwrite",
        steps: shiftSelectedNotesSteps(20),
        expectedVersion: 99,
      }),
    (error) =>
      error instanceof LocalLibraryError &&
      error.status === 409 &&
      error.code === "version_conflict",
  );
  assert.equal(idbStore.status().mode, "indexeddb");
  assert.equal(idbStore.status().durable, true);
  assert.equal((await idbStore.get("idb-conflict-1"))?.name, "Initial");

  // expectedVersion > 0 on a missing/deleted script must also reject with 409 instead of resurrecting.
  await assert.rejects(
    () =>
      idbStore.save({
        id: "idb-deleted",
        name: "Ghost",
        steps: [],
        expectedVersion: 2,
      }),
    (error) =>
      error instanceof LocalLibraryError &&
      error.status === 409 &&
      error.code === "version_conflict",
  );
  assert.equal(idbStore.status().mode, "indexeddb");
  assert.equal(await idbStore.get("idb-deleted"), null);
});

test("migrateLegacyLocalStorageScripts withholds migrated flag on non-durable storage and backs up corrupt JSON", async () => {
  // 1. Non-durable memory storage must NOT write the permanent migrated marker.
  const validLegacy = JSON.stringify({
    folders: [],
    scripts: [{ id: "mem-mig-1", name: "Keep Marker Clear", steps: [] }],
    drafts: {},
    metadata: {},
  });
  const kvNonDurable = memoryKeyValueStorage({ [LEGACY_WORKBENCH_STORAGE_KEY]: validLegacy });
  const memStore = createMemoryWorkbenchScriptStorage("ephemeral");
  const memResult = await migrateLegacyLocalStorageScripts(memStore, {
    localStorage: kvNonDurable,
  });
  assert.equal(memResult.importedCount, 1);
  assert.equal(memResult.migrated, false);
  assert.equal(kvNonDurable.getItem(LEGACY_WORKBENCH_MIGRATED_KEY), null);
  assert.equal(kvNonDurable.getItem(LEGACY_WORKBENCH_BACKUP_KEY), validLegacy);

  // 2. Corrupt JSON must be copied into the .backup key before failing.
  const corruptRaw = "{corrupt-legacy-workbench-json";
  const kvCorrupt = memoryKeyValueStorage({ [LEGACY_WORKBENCH_STORAGE_KEY]: corruptRaw });
  const durableStore = createIndexedDbWorkbenchScriptStorage(createFakeIndexedDb());
  const corruptResult = await migrateLegacyLocalStorageScripts(durableStore, {
    localStorage: kvCorrupt,
  });
  assert.equal(corruptResult.migrated, false);
  assert.ok(corruptResult.reason);
  assert.equal(corruptResult.backupWritten, true);
  assert.equal(kvCorrupt.getItem(LEGACY_WORKBENCH_BACKUP_KEY), corruptRaw);
  assert.equal(kvCorrupt.getItem(LEGACY_WORKBENCH_MIGRATED_KEY), null);
});

test("scriptLibrary serializes concurrent writes with expectedVersion, diffs scope/parameters, and isolates cross-window refresh", async () => {
  const rows = new Map();
  const seenSaves = [];
  let releaseFirstSave = null;
  let firstSaveBlocked = false;

  const customStorage = {
    status: () => ({ mode: "backend", durable: true }),
    async list(filter) {
      const all = [...rows.values()];
      if (filter?.scope === "global") {
        return all.filter((item) => item.scope === "global");
      }
      if (filter?.projectId) {
        return all.filter((item) => item.scope === "global" || item.projectId === filter.projectId);
      }
      return all;
    },
    async get(id) {
      return rows.get(id) ?? null;
    },
    async save(input) {
      seenSaves.push({
        id: input.id,
        name: input.name,
        scope: input.scope,
        projectId: input.projectId,
        expectedVersion: input.expectedVersion,
        parameters: input.parameters,
      });
      if (!firstSaveBlocked && input.name === "Draft v1") {
        firstSaveBlocked = true;
        await new Promise((resolve) => {
          releaseFirstSave = resolve;
        });
      }
      const existing = rows.get(input.id);
      const now = new Date().toISOString();
      const saved = {
        id: input.id,
        name: input.name,
        description: input.description ?? "",
        scope: input.scope ?? "global",
        projectId: input.scope === "project" ? (input.projectId ?? "") : "",
        folder: input.folder ?? "",
        program: input.program ?? { steps: input.steps ?? [] },
        parameters: input.parameters ?? [],
        triggers: input.triggers ?? [],
        origin: input.origin ?? "user",
        version: existing ? existing.version + 1 : 1,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      rows.set(saved.id, saved);
      return { script: saved, created: !existing };
    },
    async delete(id) {
      return rows.delete(id);
    },
    async importMany() {
      return { imported: [], skipped: [], total: 0 };
    },
  };

  const kv = memoryKeyValueStorage();
  await hydrateWorkbenchScriptLibrary({
    storage: customStorage,
    localStorage: kv,
    projectId: "proj-A",
  });
  setActiveWorkbenchProjectId("proj-A");

  // Rapid back-to-back writes on the same script: serialized queue + optimistic expectedVersion.
  writeScriptLibrary({
    folders: [],
    scripts: [
      {
        id: "concurrent-1",
        name: "Draft v1",
        folder: "",
        scope: "global",
        steps: shiftSelectedNotesSteps(10),
      },
    ],
    drafts: { "ext:demo": setSelectedNotesXSteps(99) },
    metadata: {},
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  writeScriptLibrary({
    folders: [],
    scripts: [
      {
        id: "concurrent-1",
        name: "Draft v2",
        folder: "",
        scope: "project",
        projectId: "proj-A",
        parameters: [{ name: "amp", label: "Amp", kind: "number", default: 1 }],
        steps: shiftSelectedNotesSteps(10),
      },
    ],
    drafts: { "ext:demo": setSelectedNotesXSteps(99) },
    metadata: {},
  });

  // Unrelated project change event while Draft v1 is still in flight must be ignored
  // and must NOT wipe local drafts or pending edits.
  rows.set("other-proj-script", {
    id: "other-proj-script",
    name: "Other Project",
    description: "",
    scope: "project",
    projectId: "proj-B",
    folder: "",
    program: { steps: [] },
    parameters: [],
    triggers: [],
    origin: "user",
    version: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  notifyWorkbenchScriptsChanged({
    action: "saved",
    id: "other-proj-script",
    script: { id: "other-proj-script", scope: "project", projectId: "proj-B" },
  });
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(
    readScriptLibrary().scripts.some((s) => s.id === "other-proj-script"),
    false,
  );
  assert.ok(readScriptLibrary().drafts["ext:demo"]);

  releaseFirstSave?.();
  await flushWorkbenchScriptWritesForTests();

  assert.equal(seenSaves.length, 2);
  assert.equal(seenSaves[0].expectedVersion, undefined);
  assert.equal(seenSaves[1].expectedVersion, 1);
  assert.equal(seenSaves[1].scope, "project");
  assert.equal(seenSaves[1].projectId, "proj-A");
  assert.equal(readScriptLibrary().scripts.find((s) => s.id === "concurrent-1")?.name, "Draft v2");
  assert.equal(readScriptLibrary().scripts.find((s) => s.id === "concurrent-1")?.version, 2);

  // Scope/parameters-only change triggers another persisted save with expectedVersion=2.
  writeScriptLibrary({
    folders: [],
    scripts: [
      {
        id: "concurrent-1",
        name: "Draft v2",
        folder: "",
        scope: "global",
        parameters: [{ name: "amp", label: "Amp", kind: "number", default: 2 }],
        steps: shiftSelectedNotesSteps(10),
      },
    ],
    drafts: { "ext:demo": setSelectedNotesXSteps(99) },
    metadata: {},
  });
  await flushWorkbenchScriptWritesForTests();
  assert.equal(seenSaves.length, 3);
  assert.equal(seenSaves[2].expectedVersion, 2);
  assert.equal(seenSaves[2].scope, "global");
});

test("previewWorkbenchScript captures detached plan chart, surfaces invalid parameters, avoids id-less no-op diff, and AI scripts enforce policy", async () => {
  const { session, dispose } = createEditableSession();
  const previousSettings = preferences.read(PREFERENCE_SECTIONS.settings, {});
  const storage = createMemoryWorkbenchScriptStorage("test");
  const kv = memoryKeyValueStorage();

  try {
    // 1. Preview frame capture receives the detached plan chart (with shifted X), not unmodified session.chart.
    let capturedChart = null;
    const framePreview = await previewWorkbenchScript(
      {
        name: "Shift Frame",
        steps: shiftSelectedNotesSteps(100),
        includeFrame: true,
        seconds: 1,
        width: 320,
        height: 180,
        format: "png",
      },
      {
        session,
        captureFrameForChart: async (chart) => {
          capturedChart = chart;
          return {
            seconds: 1,
            width: 320,
            height: 180,
            format: "png",
            mimeType: "image/png",
            dataUrl: "data:image/png;base64,AA==",
          };
        },
      },
    );
    assert.equal(framePreview.ok, true);
    assert.ok(capturedChart, "captureFrameForChart must be invoked with detached plan chart");
    assert.deepEqual(
      capturedChart.judgeLineList[0].notes.map((n) => n.positionX),
      [150, 70],
    );
    assert.deepEqual(
      session.chart.judgeLineList[0].notes.map((n) => n.positionX),
      [50, -30],
    );

    // 2. Invalid parameter values return status="invalid_parameters" instead of silently falling back to {}.
    const badParamPreview = await previewWorkbenchScript(
      {
        name: "Typed Params",
        steps: shiftSelectedNotesSteps(10),
        parameters: [{ name: "amount", label: "Amount", kind: "number", required: true }],
        values: { amount: "not-a-number" },
      },
      { session },
    );
    assert.equal(badParamPreview.ok, false);
    assert.equal(badParamPreview.status, "invalid_parameters");
    assert.ok(badParamPreview.reason);

    // 3. No-op script on id-less notes reports changed=false with 0 added and 0 removed.
    const savedIds = session.chart.judgeLineList[0].notes.map((note) => note.id);
    for (const note of session.chart.judgeLineList[0].notes) {
      delete note.id;
    }
    const noopPreview = await previewWorkbenchScript(
      { name: "Noop", steps: [{ op: "notice", message: "noop" }] },
      { session },
    );
    assert.equal(noopPreview.ok, true);
    assert.equal(noopPreview.diff?.changed, false);
    assert.equal(noopPreview.diff?.notesAdded, 0);
    assert.equal(noopPreview.diff?.notesRemoved, 0);
    session.chart.judgeLineList[0].notes.forEach((note, index) => {
      note.id = savedIds[index];
    });

    // 4. AI-origin workbench script enforces aiEditingPolicy and records AI origin in history.
    const speedSteps = [
      {
        op: "forEach",
        source: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
        binding: "note",
        steps: [
          {
            op: "assign",
            target: {
              kind: "member",
              receiver: { kind: "identifier", name: "note" },
              name: "speed",
            },
            value: 2.5,
          },
        ],
      },
    ];
    await storage.save({
      id: "ai-speed-script",
      name: "AI Speed",
      steps: speedSteps,
      origin: "ai",
    });
    await hydrateWorkbenchScriptLibrary({ storage, localStorage: kv });
    const aiLocal = readScriptLibrary().scripts.find((item) => item.id === "ai-speed-script");
    assert.ok(aiLocal);

    preferences.write(PREFERENCE_SECTIONS.settings, {
      ...previousSettings,
      "editing-note-speed-ai-enabled": false,
    });
    const blocked = await runDeclarativeStepsScript({
      owner: WORKBENCH_LOCAL_OWNER,
      scriptId: aiLocal.id,
      label: aiLocal.name,
      steps: aiLocal.steps,
      parameters: aiLocal.parameters,
      origin: aiLocal.origin,
      interactive: false,
      notifyOnError: false,
    });
    assert.equal(blocked.ok, false);
    assert.equal(session.chart.judgeLineList[0].notes[0].speed, 1);

    preferences.write(PREFERENCE_SECTIONS.settings, {
      ...previousSettings,
      "editing-note-speed-ai-enabled": true,
    });
    const allowed = await runDeclarativeStepsScript({
      owner: WORKBENCH_LOCAL_OWNER,
      scriptId: aiLocal.id,
      label: aiLocal.name,
      steps: aiLocal.steps,
      parameters: aiLocal.parameters,
      origin: aiLocal.origin,
      interactive: false,
      notifyOnError: false,
    });
    assert.equal(allowed.ok, true);
    assert.equal(session.chart.judgeLineList[0].notes[0].speed, 2.5);
    const latestEntry = session.history.entries().undo.at(-1);
    assert.equal(latestEntry?.origin?.kind, "ai-workbench-script");
  } finally {
    preferences.write(PREFERENCE_SECTIONS.settings, previousSettings);
    dispose();
  }
});

test("read-only AI access mode blocks workbench script writes across authorizeSave and redux.scripts while preview honors AbortSignal and History freezes macro across rebaseRedoStack", async () => {
  const { session, dispose } = createEditableSession();
  const storage = createMemoryWorkbenchScriptStorage("test");
  const disposeStorage = setScriptsApiStorage(storage);
  const previousSettings = preferences.read(PREFERENCE_SECTIONS.settings, {});

  try {
    // 1. Read-only mode denies save even when allowScriptWrite is true.
    preferences.write(PREFERENCE_SECTIONS.settings, {
      ...previousSettings,
      [CODE_EXECUTION_KEY]: true,
      [CODE_CELL_ACCESS_MODE_KEY]: "read",
      [CODE_CELL_ALLOW_SCRIPT_WRITE_KEY]: true,
    });
    assert.equal(redux.scripts.allowWrite(), false);
    const readAuth = authorizeWorkbenchScriptSave({
      name: "Blocked In Read Mode",
      steps: shiftSelectedNotesSteps(10),
    });
    assert.equal(readAuth.ok, false);
    assert.equal(readAuth.authorized, false);
    if (!readAuth.ok) {
      assert.equal(readAuth.error.code, "capabilityDenied");
    }
    await assert.rejects(
      () =>
        redux.scripts.save({ name: "Blocked In Read Mode", steps: shiftSelectedNotesSteps(10) }),
      (error) => error instanceof WorkbenchScriptAccessError && error.code === "capabilityDenied",
    );

    // 2. Write mode + allowScriptWrite allows save and marks allowWrite() true.
    preferences.write(PREFERENCE_SECTIONS.settings, {
      ...previousSettings,
      [CODE_EXECUTION_KEY]: true,
      [CODE_CELL_ACCESS_MODE_KEY]: "write",
      [CODE_CELL_ALLOW_SCRIPT_WRITE_KEY]: true,
    });
    assert.equal(redux.scripts.allowWrite(), true);
    const saved = await redux.scripts.save({
      id: "allowed-write-1",
      name: "Allowed Write",
      steps: shiftSelectedNotesSteps(10),
    });
    assert.equal(saved.created, true);
    assert.equal(saved.script.origin, "ai");

    // 3. previewWorkbenchScript returns planSummary and honors AbortSignal cancellation.
    const okPreview = await previewWorkbenchScript(
      { name: "Summary Check", steps: shiftSelectedNotesSteps(25) },
      { session },
    );
    assert.equal(okPreview.ok, true);
    assert.equal(okPreview.planSummary?.changed, true);
    assert.equal(okPreview.planSummary?.notes.updated, 2);

    const abortedController = new AbortController();
    abortedController.abort();
    const cancelledPreview = await previewWorkbenchScript(
      { name: "Cancelled Check", steps: shiftSelectedNotesSteps(25) },
      { session, signal: abortedController.signal },
    );
    assert.equal(cancelledPreview.ok, false);
    assert.equal(cancelledPreview.status, "runtime_error");

    // 4. History deeply freezes command.macro and preserves it across preserveRedo rebase.
    const nextChart1 = structuredClone(session.chart);
    nextChart1.judgeLineList[0].notes[0].positionX = 123;
    const macroPayload = { version: 2, kind: "note.update", targets: [{ index: 0 }] };
    assert.equal(
      session.history.record("Macro edit", nextChart1, {}, { macro: macroPayload }),
      true,
    );
    const recordedMacro = session.history.entries().undo.at(-1)?.macro;
    assert.ok(recordedMacro);
    assert.equal(Object.isFrozen(recordedMacro), true);
    assert.equal(Object.isFrozen(recordedMacro.targets), true);

    assert.equal(session.history.undo(), true);
    const nextChart2 = structuredClone(session.chart);
    nextChart2.judgeLineList[0].notes[1].positionX = 456;
    assert.equal(
      session.history.record("AI parallel edit", nextChart2, {}, {}, { preserveRedo: true }),
      true,
    );
    const rebasedRedo = session.history.entries().redo.at(-1);
    assert.ok(rebasedRedo?.macro);
    assert.equal(Object.isFrozen(rebasedRedo.macro), true);
    assert.equal(rebasedRedo.macro.kind, "note.update");
  } finally {
    preferences.write(PREFERENCE_SECTIONS.settings, previousSettings);
    disposeStorage();
    dispose();
  }
});

test("ScriptStudioPanel hydrates durable storage and surfaces WorkbenchStorageAlerts on non-durable fallback", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom();
  const disposeMode = registerWorkspaceMode({
    id: "script-workbench",
    order: 70,
    label: "workspace.scripts.studio.title",
    icon: "layout",
  });
  const runtime = {
    ui: {
      activeInspector: {
        get: () => "",
        set: () => {},
        subscribe: () => () => {},
      },
    },
    providers: { session: null },
  };
  try {
    setEditorVisibility({ atHome: false, hasDocument: true, dirty: false, readOnly: false });
    const memoryStorage = createMemoryWorkbenchScriptStorage("indexeddb_unavailable");
    await memoryStorage.save({
      id: "hydrated-1",
      name: "Hydrated From Storage",
      steps: [],
    });
    await hydrateWorkbenchScriptLibrary({ storage: memoryStorage, localStorage: null });

    await dom.render(
      React.createElement(
        EditorRuntimeProvider,
        { runtime },
        React.createElement(ScriptStudioPanel),
      ),
    );
    const statusNotice = dom.container.querySelector(".redux-script-library-alert[role='status']");
    assert.ok(
      statusNotice,
      "non-durable memory fallback must render WorkbenchStorageAlerts status",
    );
    assert.ok(
      (dom.container.textContent ?? "").includes("Hydrated From Storage"),
      "hydrated script from storage must appear in the secondary-page list",
    );
  } finally {
    resetScriptLibraryForTests();
    closeWorkspaceMode();
    setEditorVisibility({ atHome: true, hasDocument: false, dirty: false, readOnly: false });
    await dom.cleanup();
    disposeMode();
  }
});
