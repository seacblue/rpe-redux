/**
 * Integration tests for workbench script persistence, lossless legacy
 * `localStorage` migration, IndexedDB/memory fallback observability, local
 * script registration in `scriptRegistry`, draft `programOverride` execution,
 * and workbench <-> Agent/MCP interop.
 */
import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { redux } from "../../../core/api/index.ts";
import { setScriptsApiStorage, WorkbenchScriptAccessError } from "../../../core/api/scripts.ts";
import { createCodeCellAdapter } from "../../../core/edit/codecell/adapter.ts";
import {
  authorizeWorkbenchScriptSave,
  compileWorkbenchScript,
  previewWorkbenchScript,
  setWorkbenchScriptWritePolicyHook,
  subscribeWorkbenchScriptsChanged,
} from "../../../core/edit/codecell/workbenchScriptInterop.ts";
import { PREFERENCE_SECTIONS, preferences } from "../../../core/state/preferences.ts";
import { scriptSelectionKey } from "../../../core/extensions/scriptProjection.ts";
import { scriptTriggerRegistry } from "../../../core/extensions/scriptTriggers.ts";
import { scriptRegistry } from "../../../core/extensions/scripts.ts";
import { shortcutRegistry } from "../../../core/shortcuts/registry.ts";
import { setLibraryWriteCredentialProvider } from "../../../core/global/library/http.ts";
import {
  createIndexedDbWorkbenchScriptStorage,
  createMemoryWorkbenchScriptStorage,
  createWorkbenchScriptStorage,
  LEGACY_WORKBENCH_BACKUP_KEY,
  LEGACY_WORKBENCH_MIGRATED_KEY,
  LEGACY_WORKBENCH_STORAGE_KEY,
  migrateLegacyLocalStorageScripts,
} from "../../../core/global/library/workbenchScripts.ts";
import { createCodeCellBridge } from "../../../frontend/platform/codeCellBridge.ts";
import {
  bindMacroRecorderSession,
  clearMacroRecording,
  getMacroRecorderSnapshot,
  macroStepsToDeclarativeScript,
  startMacroRecording,
  stopMacroRecording,
} from "../../../core/edit/session/macroRecorder.ts";
import { exportMacroToWorkbenchScript } from "../../../core/edit/session/macroWorkbenchBridge.ts";
import { nudgeSelection } from "../../../core/edit/selection/edits.ts";
import {
  flushWorkbenchScriptWritesForTests,
  getScriptLibraryStorageStatus,
  hydrateWorkbenchScriptLibrary,
  installMacroWorkbenchBridge,
  readScriptLibrary,
  resetScriptLibraryForTests,
  WORKBENCH_LOCAL_OWNER,
  workbenchLocalSelectionKey,
  writeScriptLibrary,
} from "../../../frontend/screens/editor/inspector/scripts/scriptLibrary.ts";
import { subscribeScriptWorkbenchNavigation } from "../../../frontend/screens/editor/inspector/scripts/scriptWorkbenchNavigation.ts";
import { installTsxLoader } from "../ui/tsxDomTestHarness.mjs";
import {
  createEditableSession,
  createFakeIndexedDb,
  memoryKeyValueStorage,
  setSelectedNotesXSteps,
  shiftSelectedNotesSteps,
} from "./workbenchTestHelpers.mjs";

installTsxLoader();
const { runDeclarativeStepsScript, runRegisteredScript } =
  await import("../../../frontend/screens/editor/inspector/scripts/scriptWorkbenchRunner.ts");
const { syncWorkbenchLocalBindings, workbenchLocalShortcutId } =
  await import("../../../frontend/screens/editor/inspector/scripts/workbenchLocalBindings.ts");

/** Spin up an authenticated loopback HTTP server matching the `/api/workbench-scripts` contract. */
async function startMockWorkbenchServer(validToken) {
  const rows = new Map();
  let importCalls = 0;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const bodyText = Buffer.concat(chunks).toString("utf8");
      const json = (status, payload) => {
        res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(payload));
      };
      const requireToken = () => {
        if (req.headers["x-redux-preference-token"] !== validToken) {
          json(401, { error: { code: "token_required", message: "token required" } });
          return false;
        }
        return true;
      };

      if (req.method === "GET" && url.pathname === "/api/workbench-scripts") {
        json(200, { scripts: [...rows.values()] });
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/workbench-scripts/import") {
        if (!requireToken()) {
          return;
        }
        importCalls += 1;
        const parsed = JSON.parse(bodyText || "{}");
        const imported = [];
        const skipped = [];
        const now = new Date().toISOString();
        for (const item of parsed.scripts ?? []) {
          if (rows.has(item.id)) {
            skipped.push(item.id);
            continue;
          }
          const saved = {
            id: item.id,
            name: item.name,
            description: item.description ?? "",
            scope: item.scope ?? "global",
            projectId: item.projectId ?? "",
            folder: item.folder ?? "",
            program: item.program ?? { steps: [] },
            parameters: item.parameters ?? [],
            version: item.version ?? 1,
            createdAt: now,
            updatedAt: now,
          };
          rows.set(saved.id, saved);
          imported.push(saved);
        }
        json(200, { imported, skipped, total: (parsed.scripts ?? []).length });
        return;
      }
      if (url.pathname.startsWith("/api/workbench-scripts/")) {
        const id = decodeURIComponent(url.pathname.slice("/api/workbench-scripts/".length));
        if (req.method === "GET") {
          const found = rows.get(id);
          if (!found) {
            json(404, { error: { code: "not_found", message: "missing" } });
            return;
          }
          json(200, { script: found });
          return;
        }
        if (req.method === "PUT") {
          if (!requireToken()) {
            return;
          }
          const parsed = JSON.parse(bodyText || "{}");
          const existing = rows.get(id);
          const now = new Date().toISOString();
          const saved = {
            id,
            name: parsed.name,
            description: parsed.description ?? "",
            scope: parsed.scope ?? "global",
            projectId: parsed.projectId ?? "",
            folder: parsed.folder ?? "",
            program: parsed.program ?? { steps: [] },
            parameters: parsed.parameters ?? [],
            version: existing ? existing.version + 1 : 1,
            createdAt: existing ? existing.createdAt : now,
            updatedAt: now,
          };
          rows.set(id, saved);
          json(existing ? 200 : 201, { script: saved, created: !existing });
          return;
        }
        if (req.method === "DELETE") {
          if (!requireToken()) {
            return;
          }
          if (!rows.delete(id)) {
            json(404, { error: { code: "not_found", message: "missing" } });
            return;
          }
          json(200, { deleted: true, id });
          return;
        }
      }
      json(404, { error: { code: "not_found", message: "unknown route" } });
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const origin = `http://127.0.0.1:${address.port}`;
  return {
    origin,
    rows,
    getImportCalls: () => importCalls,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test.afterEach(() => {
  resetScriptLibraryForTests();
});

test("lossless localStorage -> HTTP backend migration with 401 token refresh and idempotency", async () => {
  const validToken = "fresh-secret-token";
  const server = await startMockWorkbenchServer(validToken);
  let attempts = 0;
  const disposeCred = setLibraryWriteCredentialProvider(async (_origin, opts) => {
    attempts += 1;
    // First attempt supplies a stale token to verify automatic 401 refresh retry.
    if (!opts?.forceRefresh && attempts === 1) {
      return { header: "X-Redux-Preference-Token", token: "stale-token" };
    }
    return { header: "X-Redux-Preference-Token", token: validToken };
  });

  try {
    const legacyState = {
      folders: [{ id: "f1", name: "Patterns" }],
      scripts: [
        {
          id: "legacy-shift",
          name: "Shift +120",
          folder: "f1",
          steps: shiftSelectedNotesSteps(120),
        },
      ],
      drafts: {},
      metadata: {},
    };
    const kv = memoryKeyValueStorage({
      [LEGACY_WORKBENCH_STORAGE_KEY]: JSON.stringify(legacyState),
    });

    const storage = createWorkbenchScriptStorage({ origin: server.origin });
    assert.equal(storage.status().mode, "backend");
    assert.equal(storage.status().durable, true);

    const hydrated = await hydrateWorkbenchScriptLibrary({ storage, localStorage: kv });
    assert.equal(hydrated.migration.migrated, true);
    assert.equal(hydrated.migration.importedCount, 1);
    assert.equal(hydrated.migration.backupWritten, true);
    assert.equal(kv.getItem(LEGACY_WORKBENCH_BACKUP_KEY), JSON.stringify(legacyState));
    assert.ok(kv.getItem(LEGACY_WORKBENCH_MIGRATED_KEY));
    assert.equal(server.rows.size, 1);
    assert.equal(server.rows.get("legacy-shift")?.name, "Shift +120");
    assert.equal(hydrated.state.scripts.length, 1);

    // Second hydration must be idempotent and never re-post legacy data.
    const second = await migrateLegacyLocalStorageScripts(storage, { localStorage: kv });
    assert.equal(second.migrated, false);
    assert.equal(second.reason, "already_migrated");
    assert.equal(server.getImportCalls(), 1);
  } finally {
    disposeCred();
    await server.close();
  }
});

test("IndexedDB fallback persists in web mode and degrades explicitly to memory when unavailable", async () => {
  const sharedBacking = new Map();
  const fakeIdb = createFakeIndexedDb(sharedBacking);
  const idbStore = createIndexedDbWorkbenchScriptStorage(fakeIdb);

  assert.equal(idbStore.status().mode, "indexeddb");
  assert.equal(idbStore.status().durable, true);

  const saved = await idbStore.save({
    id: "web-script-1",
    name: "Web Shift",
    scope: "global",
    steps: shiftSelectedNotesSteps(40),
  });
  assert.equal(saved.created, true);
  assert.equal(saved.script.version, 1);

  // Reopen a fresh store against the same backing DB to verify persistence.
  const reopened = createIndexedDbWorkbenchScriptStorage(createFakeIndexedDb(sharedBacking));
  const fetched = await reopened.get("web-script-1");
  assert.equal(fetched?.name, "Web Shift");

  // When IndexedDB is missing, status explicitly reports non-durable memory mode.
  const degraded = createIndexedDbWorkbenchScriptStorage(undefined);
  assert.equal(degraded.status().mode, "memory");
  assert.equal(degraded.status().durable, false);
  assert.equal(degraded.status().degradedReason, "indexeddb_unavailable");
  await degraded.save({ id: "mem-1", name: "Temp", steps: [] });
  assert.equal((await degraded.list()).length, 1);
});

test("workbench local scripts bind once through workbenchLocalBindings (no scriptRegistry mirror) and execute via scriptWorkbenchRunner", async () => {
  const { session, dispose } = createEditableSession();
  const storage = createMemoryWorkbenchScriptStorage("test");
  const kv = memoryKeyValueStorage();
  try {
    const paramSchema = {
      parameters: {
        offset: { kind: "number", label: "Offset", default: 120 },
      },
    };
    const triggers = [
      {
        kind: "key",
        key: "K",
        modifiers: ["ALT"],
        phase: "down",
      },
    ];
    await storage.save({
      id: "local-shift",
      name: "Move Right 120",
      steps: shiftSelectedNotesSteps(120),
      parameters: paramSchema,
      triggers,
    });
    await hydrateWorkbenchScriptLibrary({ storage, localStorage: kv });
    syncWorkbenchLocalBindings();

    // No duplicate registration in scriptRegistry; single shortcut + trigger under workbench-local.
    assert.equal(
      scriptRegistry.list().some((item) => item.owner === WORKBENCH_LOCAL_OWNER),
      false,
      "workbench local scripts must not be mirrored into scriptRegistry",
    );
    const shortcutId = workbenchLocalShortcutId("local-shift");
    const matchingShortcuts = shortcutRegistry
      .shortcuts()
      .filter((definition) => definition.id === shortcutId);
    assert.equal(matchingShortcuts.length, 1);
    const selectionKey = workbenchLocalSelectionKey("local-shift");
    assert.equal(
      scriptTriggerRegistry.listByScript(selectionKey).length,
      1,
      "persisted trigger must hydrate and bind through workbenchLocalBindings",
    );

    const local = readScriptLibrary().scripts.find((item) => item.id === "local-shift");
    assert.ok(local);
    assert.deepEqual(local.parameters, paramSchema);
    assert.equal(readScriptLibrary().triggers?.[selectionKey]?.length, 1);

    const result = await runDeclarativeStepsScript({
      owner: WORKBENCH_LOCAL_OWNER,
      scriptId: local.id,
      label: local.name,
      steps: local.steps,
      parameters: local.parameters,
      origin: local.origin,
      interactive: false,
    });
    assert.equal(result.ok, true);
    assert.deepEqual(
      session.chart.judgeLineList[0].notes.map((note) => note.positionX),
      [170, 90],
    );
    assert.equal(getScriptLibraryStorageStatus().mode, "memory");

    // Verify parameters object and trigger changes round-trip back through writeScriptLibrary -> storage.
    writeScriptLibrary({
      ...readScriptLibrary(),
      triggers: {
        ...readScriptLibrary().triggers,
        [selectionKey]: [{ kind: "key", key: "M", modifiers: ["ALT"], phase: "up" }],
      },
    });
    await flushWorkbenchScriptWritesForTests();
    const persisted = await storage.get("local-shift");
    assert.deepEqual(persisted?.parameters, paramSchema);
    assert.deepEqual(persisted?.triggers, [
      { kind: "key", key: "M", modifiers: ["ALT"], phase: "up", enabled: true },
    ]);
  } finally {
    resetScriptLibraryForTests();
    syncWorkbenchLocalBindings();
    dispose();
  }
});

test("running a registered script with a workbench draft executes the draft via programOverride", async () => {
  const { session, dispose } = createEditableSession();
  const controller = new AbortController();
  const unregister = scriptRegistry.register(
    "test.ext",
    {
      id: "test.ext",
      name: "Test Ext",
      version: "1.0.0",
      kind: "data-only",
      engines: { "rpe-redux": 1 },
      capabilities: ["chart.read", "chart.write", "selection.read"],
    },
    {
      id: "set-x",
      label: "Set X",
      steps: setSelectedNotesXSteps(10),
    },
    controller.signal,
    undefined,
    () => redux,
  );

  try {
    const registered = scriptRegistry.list().find((item) => item.id === "test.ext:set-x");
    assert.ok(registered);

    const draftKey = scriptSelectionKey({ owner: "test.ext", scriptId: "set-x" });
    writeScriptLibrary({
      folders: [],
      scripts: [],
      drafts: { [draftKey]: setSelectedNotesXSteps(250) },
      metadata: {},
    });

    const outcome = await runRegisteredScript({
      script: registered,
      title: "Set X",
      programOverrideSteps: readScriptLibrary().drafts[draftKey],
      interactive: false,
    });
    assert.equal(outcome.ok, true);
    // Must apply the edited draft (250), NOT the originally registered script (10).
    assert.deepEqual(
      session.chart.judgeLineList[0].notes.map((note) => note.positionX),
      [250, 250],
    );
  } finally {
    controller.abort();
    unregister();
    dispose();
  }
});

test("workbench <-> Agent/MCP interop enforces compile, detached preview, allowScriptWrite gate, and live refresh", async () => {
  const { session, dispose } = createEditableSession();
  const storage = createMemoryWorkbenchScriptStorage("test");
  const disposeApiStore = setScriptsApiStorage(storage);
  let allowWrite = false;
  const disposePolicy = setWorkbenchScriptWritePolicyHook(() => allowWrite);
  const previousSettings = preferences.read(PREFERENCE_SECTIONS.settings, {});

  try {
    // 0. Public programmatic escalation (redux.scripts.setAllowWrite) must NOT exist,
    // and redux.scripts.save must enforce code-execution-enabled by default.
    assert.equal("setAllowWrite" in redux.scripts, false);
    preferences.write(PREFERENCE_SECTIONS.settings, {
      ...previousSettings,
      "code-execution-enabled": false,
    });
    allowWrite = true;
    await assert.rejects(
      () => redux.scripts.save({ name: "Disabled Master", steps: shiftSelectedNotesSteps(10) }),
      (error) => error instanceof WorkbenchScriptAccessError && error.code === "disabled",
    );
    allowWrite = false;
    preferences.write(PREFERENCE_SECTIONS.settings, {
      ...previousSettings,
      "code-execution-enabled": true,
    });

    // 1. Compile valid vs invalid declarative scripts.
    const validCompile = compileWorkbenchScript({
      name: "Shift",
      steps: shiftSelectedNotesSteps(60),
    });
    assert.equal(validCompile.ok, true);
    assert.equal(validCompile.canExecute, true);
    assert.ok(validCompile.capabilities.includes("chart.write"));

    const invalidCompile = compileWorkbenchScript({
      name: "Broken",
      steps: [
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
                name: "nonExistentProperty",
              },
              value: 1,
            },
          ],
        },
      ],
    });
    assert.equal(invalidCompile.ok, false);
    assert.equal(invalidCompile.canExecute, false);
    assert.ok(invalidCompile.diagnostics.length > 0);

    // 2. Detached preview reports structural diff without mutating session.chart.
    const beforePositions = session.chart.judgeLineList[0].notes.map((note) => note.positionX);
    const preview = await previewWorkbenchScript(
      { name: "Shift Preview", steps: shiftSelectedNotesSteps(80) },
      { session },
    );
    assert.equal(preview.ok, true);
    assert.equal(preview.status, "previewed");
    assert.equal(preview.diff?.notesModified, 2);
    assert.ok(preview.affectedCount >= 2);
    assert.deepEqual(
      session.chart.judgeLineList[0].notes.map((note) => note.positionX),
      beforePositions,
      "detached preview must never mutate the live chart",
    );

    // 3. allowScriptWrite=false blocks authorizeWorkbenchScriptSave & redux.scripts.save with capabilityDenied.
    const deniedAuth = authorizeWorkbenchScriptSave(
      { name: "Agent Script", steps: shiftSelectedNotesSteps(25) },
      { codeEnabled: () => true },
    );
    assert.equal(deniedAuth.ok, false);
    if (!deniedAuth.ok) {
      assert.equal(deniedAuth.error.code, "capabilityDenied");
    }
    await assert.rejects(
      () => redux.scripts.save({ name: "Agent Script", steps: shiftSelectedNotesSteps(25) }),
      (error) => error instanceof WorkbenchScriptAccessError && error.code === "capabilityDenied",
    );
    assert.equal((await storage.list()).length, 0);

    // 4. Adapter & unmounted bridge enforce enabled() on workbench.compile as well as authorizeSave.
    const disabledAdapter = createCodeCellAdapter({
      state: () => ({
        revisions: { chartFingerprint: "fp", diskSnapshot: null, generation: 1 },
      }),
      hasDocument: () => true,
      enabled: () => false,
      session: () => session,
      allowScriptWrite: () => true,
    });
    const disabledCompile = await disabledAdapter.handle({
      method: "workbench.compile",
      params: { name: "Blocked", steps: shiftSelectedNotesSteps(10) },
    });
    assert.equal(disabledCompile.ok, false);
    assert.equal(disabledCompile.error?.code, "disabled");

    const adapter = createCodeCellAdapter({
      state: () => ({
        revisions: { chartFingerprint: "fp", diskSnapshot: null, generation: 1 },
      }),
      hasDocument: () => true,
      enabled: () => true,
      session: () => session,
      allowScriptWrite: () => allowWrite,
    });
    const deniedBridge = await adapter.handle({
      method: "workbench.authorizeSave",
      params: { name: "Agent Script", steps: shiftSelectedNotesSteps(25) },
    });
    assert.equal(deniedBridge.ok, false);
    assert.equal(deniedBridge.error?.code, "capabilityDenied");

    // 5. Enabling allowScriptWrite still blocks compile failures from saving.
    allowWrite = true;
    const failedAuth = authorizeWorkbenchScriptSave(
      {
        name: "Broken Agent Script",
        steps: [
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
                  name: "nonExistentProperty",
                },
                value: 1,
              },
            ],
          },
        ],
      },
      { codeEnabled: () => true },
    );
    assert.equal(failedAuth.ok, false);
    assert.equal(failedAuth.authorized, false);
    assert.equal(failedAuth.canExecute, false);
    if (!failedAuth.ok) {
      assert.equal(failedAuth.error.code, "compile_error");
    }
    await assert.rejects(
      () =>
        redux.scripts.save({
          id: "broken-agent",
          name: "Broken Agent Script",
          steps: [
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
                    name: "nonExistentProperty",
                  },
                  value: 1,
                },
              ],
            },
          ],
        }),
      (error) => error instanceof WorkbenchScriptAccessError && error.code === "compile_error",
    );
    assert.equal(await storage.get("broken-agent"), null);

    // 5b. Valid authorized save persists with origin="ai" and broadcasts refresh event.
    const events = [];
    const unsub = subscribeWorkbenchScriptsChanged((event) => events.push(event));
    const saved = await redux.scripts.save({
      id: "agent-created",
      name: "Agent Script",
      steps: shiftSelectedNotesSteps(25),
    });
    assert.equal(saved.created, true);
    assert.equal(saved.canExecute, true);
    assert.equal(saved.script.origin, "ai");
    assert.equal(events.length, 1);
    assert.equal(events[0].action, "saved");
    assert.equal(events[0].id, "agent-created");

    // 6. CodeCell WebSocket bridge enforces codeEnabled on unmounted workbench.compile
    // and relays workbench_scripts.changed events.
    let messageHandler = null;
    const sentFrames = [];
    const fakeSocket = {
      readyState: 1,
      send(frame) {
        sentFrames.push(JSON.parse(frame));
      },
      close() {},
      addEventListener(type, listener) {
        if (type === "message") {
          messageHandler = listener;
        }
      },
    };
    const bridge = createCodeCellBridge({
      enabled: () => true,
      codeEnabled: () => false,
      origin: () => "http://127.0.0.1:47822",
      instanceId: () => "win-test",
      readEndpoint: async () => ({ token: "tok", bridge: "/api/cell/bridge" }),
      createWebSocket: () => fakeSocket,
      windowTarget: null,
      documentTarget: null,
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.ok(messageHandler, "bridge must attach message listener");
    messageHandler({
      data: JSON.stringify({
        type: "request",
        id: "req-compile-disabled",
        request: {
          method: "workbench.compile",
          params: { name: "Unmounted Compile", steps: shiftSelectedNotesSteps(10) },
        },
      }),
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    const compileResp = sentFrames.find(
      (frame) => frame.type === "response" && frame.id === "req-compile-disabled",
    );
    assert.equal(compileResp?.response?.ok, false);
    assert.equal(compileResp?.response?.error?.code, "disabled");

    messageHandler({
      data: JSON.stringify({
        type: "event",
        event: "workbench_scripts.changed",
        payload: { action: "saved", id: "mcp-script-1" },
      }),
    });
    assert.equal(events.length, 2);
    assert.equal(events[1].id, "mcp-script-1");
    bridge.dispose();
    unsub();
  } finally {
    preferences.write(PREFERENCE_SECTIONS.settings, previousSettings);
    disposePolicy();
    disposeApiStore();
    dispose();
  }
});

test("recorded macro converts to declarative steps, exports into workbench library, navigates via scriptWorkbenchNavigation, and runs via scriptWorkbenchRunner", async () => {
  const { session, dispose } = createEditableSession();
  const storage = createMemoryWorkbenchScriptStorage("test");
  const kv = memoryKeyValueStorage();
  const openedIds = [];
  const navigatedKeys = [];
  const disposeMacroBridge = installMacroWorkbenchBridge((id) => openedIds.push(id));
  const disposeNav = subscribeScriptWorkbenchNavigation((key) => navigatedKeys.push(key));

  try {
    await hydrateWorkbenchScriptLibrary({ storage, localStorage: kv });
    bindMacroRecorderSession(session, "doc-macro-workbench");
    startMacroRecording(1000);

    // Real chart edit: nudge selected notes right by half an X grid step.
    const initialX = session.chart.judgeLineList[0].notes.map((n) => n.positionX);
    assert.equal(nudgeSelection(session, "ArrowRight", 4, 9), true);
    stopMacroRecording();

    const afterEditX = session.chart.judgeLineList[0].notes.map((n) => n.positionX);
    const deltaX = afterEditX[0] - initialX[0];
    assert.ok(deltaX > 0, "nudgeSelection ArrowRight should move notes right");

    const recorded = getMacroRecorderSnapshot().steps;
    assert.equal(recorded.length, 1);
    assert.equal(recorded[0].replayable, true);

    const converted = macroStepsToDeclarativeScript(recorded);
    assert.ok(converted.steps.length > 0);
    assert.equal(converted.convertedCount, 1);

    const exported = await exportMacroToWorkbenchScript({
      name: "Macro Nudge Right",
      steps: converted.steps,
      openWorkbench: true,
    });
    assert.equal(exported.ok, true);
    assert.ok(exported.scriptId);
    assert.deepEqual(openedIds, [exported.scriptId]);
    assert.deepEqual(navigatedKeys, [workbenchLocalSelectionKey(exported.scriptId)]);

    // Persisted script lives in storage without mirroring into scriptRegistry and executes via scriptWorkbenchRunner.
    const saved = await storage.get(exported.scriptId);
    assert.equal(saved?.name, "Macro Nudge Right");
    assert.equal(
      scriptRegistry.list().some((entry) => entry.owner === WORKBENCH_LOCAL_OWNER),
      false,
    );
    const localScript = readScriptLibrary().scripts.find((item) => item.id === exported.scriptId);
    assert.ok(localScript);

    const beforeRunX = session.chart.judgeLineList[0].notes.map((n) => n.positionX);
    const runResult = await runDeclarativeStepsScript({
      owner: WORKBENCH_LOCAL_OWNER,
      scriptId: localScript.id,
      label: localScript.name,
      steps: localScript.steps,
      origin: localScript.origin,
      interactive: false,
    });
    assert.equal(runResult.ok, true);
    assert.deepEqual(
      session.chart.judgeLineList[0].notes.map((n) => n.positionX),
      beforeRunX.map((x) => x + deltaX),
    );
  } finally {
    clearMacroRecording();
    disposeNav();
    disposeMacroBridge();
    dispose();
  }
});
