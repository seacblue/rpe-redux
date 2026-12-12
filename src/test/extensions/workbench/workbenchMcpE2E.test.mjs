/**
 * Full-stack integration test against a freshly built Go `redux-service` binary:
 * - Lossless localStorage -> real Go SQLite `/api/workbench-scripts` migration with token auth
 * - Offline SQLite reads via MCP (`workbench_scripts_list`, `workbench_script_get`)
 * - Real frontend declarative compiler & Detached Plan preview over WS bridge
 *   (`workbench_script_compile`, `workbench_script_preview`)
 * - User-gated `allowScriptWrite` enforcement (`capabilityDenied` blocks SQLite write)
 * - Authorized `workbench_script_save` persisting to SQLite, broadcasting
 *   `workbench_scripts.changed`, and refreshing the frontend workbench library live
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { connectChartApi } from "../../../core/edit/chart/api.ts";
import { createCodeCellAdapter } from "../../../core/edit/codecell/adapter.ts";
import { connectCodeCellApi } from "../../../core/edit/codecell/api.ts";
import { setWorkbenchScriptWritePolicyHook } from "../../../core/edit/codecell/workbenchScriptInterop.ts";
import { connectSelectionApi } from "../../../core/edit/selection/api.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { connectTransactionApi } from "../../../core/edit/transaction/service.ts";
import { createChart, createLine } from "../../../core/global/chart/chart.ts";
import { setLibraryWriteCredentialProvider } from "../../../core/global/library/http.ts";
import {
  createWorkbenchScriptStorage,
  LEGACY_WORKBENCH_BACKUP_KEY,
  LEGACY_WORKBENCH_MIGRATED_KEY,
  LEGACY_WORKBENCH_STORAGE_KEY,
} from "../../../core/global/library/workbenchScripts.ts";
import { createCodeCellBridge } from "../../../frontend/platform/codeCellBridge.ts";
import {
  hydrateWorkbenchScriptLibrary,
  readScriptLibrary,
  resetScriptLibraryForTests,
  subscribeScriptLibrary,
} from "../../../frontend/screens/editor/inspector/scripts/scriptLibrary.ts";
import { startServer } from "../../api/codecell/codeCellTestServer.mjs";

const ROOT = fileURLToPath(new URL("../../../..", import.meta.url));
let builtTempDir = null;
let serverBinary = null;

/** Build the current workspace Go sidecar into an isolated temp directory. */
function buildFreshServerBinary() {
  if (serverBinary && existsSync(serverBinary)) {
    return serverBinary;
  }
  const temp = mkdtempSync(join(tmpdir(), "redux-pr5-e2e-bin-"));
  const output = join(temp, process.platform === "win32" ? "redux-service.exe" : "redux-service");
  const build = spawnSync(
    "go",
    ["-C", join(ROOT, "src", "backend"), "build", "-o", output, "./cmd/redux-service"],
    { encoding: "utf8", windowsHide: true },
  );
  if (build.status !== 0 || !existsSync(output)) {
    rmSync(temp, { recursive: true, force: true });
    throw new Error(`failed to build redux-service: ${build.stderr || build.stdout}`);
  }
  builtTempDir = temp;
  serverBinary = output;
  return output;
}

test.after(() => {
  resetScriptLibraryForTests();
  if (builtTempDir) {
    rmSync(builtTempDir, { recursive: true, force: true });
    builtTempDir = null;
  }
});

/** Build a real session with one line and two selected notes. */
function createTestSession() {
  const chart = createChart();
  const line = createLine();
  line.notes = [
    {
      type: 1,
      startTime: [1, 0, 1],
      endTime: [1, 0, 1],
      positionX: -100,
      above: 1,
      isFake: 0,
      speed: 1,
      size: 1,
      yOffset: 0,
      visibleTime: 999999,
      alpha: 255,
    },
    {
      type: 1,
      startTime: [2, 0, 1],
      endTime: [2, 0, 1],
      positionX: 100,
      above: 1,
      isFake: 0,
      speed: 1,
      size: 1,
      yOffset: 0,
      visibleTime: 999999,
      alpha: 255,
    },
  ];
  chart.judgeLineList = [line];
  const session = new EditorSession(chart);
  session.lineIndex = 0;
  session.selection = new Set([0, 1]);
  const disposers = [
    connectChartApi({ session: () => session }),
    connectSelectionApi({ session: () => session }),
    connectTransactionApi({ session: () => session }),
  ];
  return {
    session,
    dispose() {
      for (const dispose of disposers) {
        dispose();
      }
    },
  };
}

/** Declarative step shifting every selected note right by `deltaX`. */
function shiftNotesSteps(deltaX) {
  return [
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
            name: "positionX",
          },
          value: {
            kind: "binary",
            operator: "add",
            left: {
              kind: "member",
              receiver: { kind: "identifier", name: "note" },
              name: "positionX",
            },
            right: deltaX,
          },
        },
      ],
    },
  ];
}

/** Send one MCP JSON-RPC request against `/mcp`. */
async function callMcp(aiBase, sessionId, id, method, params) {
  const res = await fetch(`${aiBase}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  return {
    status: res.status,
    sessionId: res.headers.get("mcp-session-id"),
    body: await res.json(),
  };
}

/** Parse the JSON payload from an MCP 2025-03-26 text content block and assert no structuredContent. */
function parseMcpToolJson(response) {
  assert.equal(
    response.body.result.structuredContent,
    undefined,
    "MCP 2025-03-26 responses must not emit structuredContent",
  );
  const textBlock = (response.body.result.content ?? []).find((block) => block.type === "text");
  assert.ok(textBlock?.text, "expected MCP text content block");
  return JSON.parse(textBlock.text);
}

/** Update backend durable settings preferences via authenticated PUT /api/preferences. */
async function putPreferences(apiBase, prefEndpoint, settings) {
  const response = await fetch(`${apiBase}/api/preferences`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      "X-Redux-Client": "1",
      [prefEndpoint.header || "X-Redux-Preference-Token"]: prefEndpoint.token,
    },
    body: JSON.stringify({ values: { settings } }),
  });
  assert.equal(response.status, 200);
}

/** Wait until a predicate returns true or reject on timeout. */
async function waitForCondition(predicate, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("timed out waiting for expected state");
}

test("real Go SQLite workbench storage, migration, and MCP workbench_scripts_* end-to-end", async () => {
  const binary = buildFreshServerBinary();
  const running = await startServer(binary);
  const apiBase = `http://127.0.0.1:${running.ready.port}`;
  const aiBase = `http://127.0.0.1:${running.ready.aiPort}`;

  const prefEndpoint = JSON.parse(
    readFileSync(join(running.directory, "preferences-endpoint.json"), "utf8"),
  );
  const bridgeEndpoint = JSON.parse(
    readFileSync(join(running.directory, "codecell-endpoint.json"), "utf8"),
  );

  const disposeCred = setLibraryWriteCredentialProvider(async () => ({
    header: prefEndpoint.header || "X-Redux-Preference-Token",
    token: prefEndpoint.token,
  }));

  const { session, dispose: disposeSession } = createTestSession();
  let allowScriptWrite = false;
  let accessMode = "write";
  const disposePolicy = setWorkbenchScriptWritePolicyHook(() => allowScriptWrite);

  const adapter = createCodeCellAdapter({
    state: () => ({
      revisions: { chartFingerprint: "fp-1", diskSnapshot: null, generation: 1 },
    }),
    hasDocument: () => true,
    enabled: () => accessMode !== "off",
    accessMode: () => accessMode,
    session: () => session,
    allowScriptWrite: () => allowScriptWrite,
  });
  const disconnectApi = connectCodeCellApi(adapter);
  let bridge = null;

  try {
    // 1. Verify unauthenticated PUT is blocked with 401 token_required.
    const unauthPut = await fetch(`${apiBase}/api/workbench-scripts/unauth-1`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", "X-Redux-Client": "1" },
      body: JSON.stringify({ name: "Blocked", steps: [] }),
    });
    assert.equal(unauthPut.status, 401);

    // 2. Migrate legacy localStorage scripts into real Go SQLite via frontend client.
    const kvMap = new Map();
    const kv = {
      getItem: (k) => (kvMap.has(k) ? kvMap.get(k) : null),
      setItem: (k, v) => kvMap.set(k, String(v)),
    };
    const legacy = {
      folders: [],
      scripts: [{ id: "migrated-1", name: "Legacy Shift", folder: "", steps: shiftNotesSteps(50) }],
      drafts: {},
      metadata: {},
    };
    kv.setItem(LEGACY_WORKBENCH_STORAGE_KEY, JSON.stringify(legacy));

    const storage = createWorkbenchScriptStorage({ origin: apiBase });
    const hydrated = await hydrateWorkbenchScriptLibrary({ storage, localStorage: kv });
    assert.equal(hydrated.migration.migrated, true);
    assert.equal(hydrated.migration.importedCount, 1);
    assert.ok(kv.getItem(LEGACY_WORKBENCH_BACKUP_KEY));
    assert.ok(kv.getItem(LEGACY_WORKBENCH_MIGRATED_KEY));
    assert.equal(readScriptLibrary().scripts.length, 1);

    // 3. Initialize MCP session and verify offline SQLite reads enforce code-execution-enabled.
    const init = await callMcp(aiBase, null, 1, "initialize", {
      protocolVersion: "2025-03-26",
      clientInfo: { name: "pr5-e2e", version: "1.0.0" },
      capabilities: {},
    });
    assert.equal(init.status, 200);
    const mcpSessionId = init.sessionId;
    assert.ok(mcpSessionId);

    const disabledOfflineList = await callMcp(aiBase, mcpSessionId, 20, "tools/call", {
      name: "workbench_scripts_list",
      arguments: {},
    });
    assert.equal(disabledOfflineList.body.result.isError, true);
    assert.equal(parseMcpToolJson(disabledOfflineList).error.code, "disabled");

    const disabledOfflineGet = await callMcp(aiBase, mcpSessionId, 21, "tools/call", {
      name: "workbench_script_get",
      arguments: { id: "migrated-1" },
    });
    assert.equal(disabledOfflineGet.body.result.isError, true);
    assert.equal(parseMcpToolJson(disabledOfflineGet).error.code, "disabled");

    // Enable read-only mode + allowScriptWrite=true: list/get/compile/preview work, save is DENIED.
    accessMode = "read";
    allowScriptWrite = true;
    await putPreferences(apiBase, prefEndpoint, {
      "code-execution-enabled": true,
      "code-cell-access-mode": "read",
      "code-cell-allow-script-write": true,
    });

    const listOffline = await callMcp(aiBase, mcpSessionId, 2, "tools/call", {
      name: "workbench_scripts_list",
      arguments: {},
    });
    assert.equal(listOffline.body.result.isError, undefined);
    const listData = parseMcpToolJson(listOffline);
    assert.equal(listData.scripts.length, 1);
    assert.equal(listData.scripts[0].id, "migrated-1");

    const getOffline = await callMcp(aiBase, mcpSessionId, 3, "tools/call", {
      name: "workbench_script_get",
      arguments: { id: "migrated-1" },
    });
    assert.equal(parseMcpToolJson(getOffline).script.name, "Legacy Shift");

    // 4. Connect real frontend CodeCellBridge to Go AI bridge WebSocket.
    bridge = createCodeCellBridge({
      enabled: () => true,
      origin: () => aiBase,
      instanceId: () => "e2e-win-1",
      readEndpoint: async () => ({
        token: bridgeEndpoint.token,
        bridge: bridgeEndpoint.bridge,
      }),
      windowTarget: null,
      documentTarget: null,
    });
    await waitForCondition(async () => {
      const res = await fetch(`${aiBase}/api/cell/instances`);
      const data = await res.json();
      return (data.instances ?? []).some((item) => item.instanceId === "e2e-win-1");
    });

    // 5. MCP workbench_script_compile runs real declarative compiler in read mode.
    const compiled = await callMcp(aiBase, mcpSessionId, 4, "tools/call", {
      name: "workbench_script_compile",
      arguments: { id: "migrated-1" },
    });
    assert.equal(compiled.body.result.isError, undefined);
    const compiledData = parseMcpToolJson(compiled);
    assert.equal(compiledData.canExecute, true);
    assert.ok(compiledData.capabilities.includes("chart.write"));

    // 6. MCP workbench_script_preview runs Detached Plan via worker engine in read mode without modifying session.chart.
    const beforeX = session.chart.judgeLineList[0].notes.map((n) => n.positionX);
    const preview = await callMcp(aiBase, mcpSessionId, 5, "tools/call", {
      name: "workbench_script_preview",
      arguments: { id: "migrated-1" },
    });
    assert.equal(preview.body.result.isError, undefined);
    const previewData = parseMcpToolJson(preview);
    assert.equal(previewData.status, "previewed");
    assert.equal(previewData.diff.notesModified, 2);
    assert.deepEqual(
      session.chart.judgeLineList[0].notes.map((n) => n.positionX),
      beforeX,
    );

    // 6b. Even with allowScriptWrite=true, read-only mode MUST deny workbench_script_save.
    const readModeDeniedSave = await callMcp(aiBase, mcpSessionId, 51, "tools/call", {
      name: "workbench_script_save",
      arguments: {
        id: "ai-read-blocked",
        name: "AI Read Blocked",
        steps: shiftNotesSteps(200),
      },
    });
    assert.equal(readModeDeniedSave.body.result.isError, true);
    assert.equal(parseMcpToolJson(readModeDeniedSave).error.code, "capabilityDenied");
    assert.equal(await storage.get("ai-read-blocked"), null);

    // 7. Switch to write mode with allowScriptWrite=false -> still DENIED with capabilityDenied.
    accessMode = "write";
    allowScriptWrite = false;
    await putPreferences(apiBase, prefEndpoint, {
      "code-execution-enabled": true,
      "code-cell-access-mode": "write",
      "code-cell-allow-script-write": false,
    });
    const deniedSave = await callMcp(aiBase, mcpSessionId, 6, "tools/call", {
      name: "workbench_script_save",
      arguments: {
        id: "ai-created-1",
        name: "AI Shift +200",
        steps: shiftNotesSteps(200),
      },
    });
    assert.equal(deniedSave.body.result.isError, true);
    assert.equal(parseMcpToolJson(deniedSave).error.code, "capabilityDenied");
    assert.equal(await storage.get("ai-created-1"), null);

    // 8. Enable write mode + allowScriptWrite -> compile failure is still rejected without touching SQLite,
    // while valid save succeeds with origin="ai", broadcasts refresh, and updates workbench!
    allowScriptWrite = true;
    await putPreferences(apiBase, prefEndpoint, {
      "code-execution-enabled": true,
      "code-cell-access-mode": "write",
      "code-cell-allow-script-write": true,
    });
    const brokenSave = await callMcp(aiBase, mcpSessionId, 61, "tools/call", {
      name: "workbench_script_save",
      arguments: {
        id: "ai-broken-1",
        name: "AI Broken",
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
    });
    assert.equal(brokenSave.body.result.isError, true);
    assert.equal(parseMcpToolJson(brokenSave).error.code, "compile_error");
    assert.equal(await storage.get("ai-broken-1"), null);

    let refreshedCount = 0;
    const unsubLib = subscribeScriptLibrary(() => {
      refreshedCount += 1;
    });
    const allowedSave = await callMcp(aiBase, mcpSessionId, 7, "tools/call", {
      name: "workbench_script_save",
      arguments: {
        id: "ai-created-1",
        name: "AI Shift +200",
        steps: shiftNotesSteps(200),
      },
    });
    assert.equal(allowedSave.body.result.isError, undefined);
    const allowedSaveData = parseMcpToolJson(allowedSave);
    assert.equal(allowedSaveData.created, true);
    assert.equal(allowedSaveData.script.id, "ai-created-1");
    assert.equal(allowedSaveData.script.origin, "ai");

    await waitForCondition(() =>
      readScriptLibrary().scripts.some((item) => item.id === "ai-created-1"),
    );
    assert.ok(refreshedCount > 0, "frontend workbench should auto-refresh on MCP save broadcast");
    unsubLib();
  } finally {
    bridge?.dispose();
    disconnectApi();
    disposePolicy();
    disposeSession();
    disposeCred();
    await running.cleanup();
  }
});
