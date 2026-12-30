/**
 * MCP script bridge coverage: declarative temporary registration, AST/run
 * rejection, read-mode run gating, and cleanup.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createMcpAdapter } from "../../../core/edit/mcp/adapter.ts";
import { connectChartApi } from "../../../core/edit/chart/api.ts";
import { connectSelectionApi } from "../../../core/edit/selection/api.ts";
import { connectTransactionApi } from "../../../core/edit/transaction/service.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { createChart, createLine, createNote } from "../../../core/global/chart/chart.ts";
import { clearTemporaryScripts, scriptRegistry } from "../../../core/scripts/scriptRegistry.ts";
import { collaborationRoom, EMPTY_COLLABORATION_STATE } from "../../../core/collaboration/ui.ts";
import { MCP_ALLOW_CHART_DELETION_KEY } from "../../../core/mcp/enabled.ts";
import { EDITING_FEATURE_AI_KEYS } from "../../../core/settings/editingFeatureKeys.ts";
import {
  PREFERENCE_SECTIONS,
  readPreference,
  writePreference,
} from "../../../core/state/preferences.ts";

const documentState = () => ({
  lifecycle: "open",
  operation: "idle",
  source: "unknown",
  dirty: false,
  name: "fixture.json",
  title: "Fixture",
  path: null,
  format: "memory",
  revisions: { chartFingerprint: "fp-1", diskSnapshot: null, generation: 1 },
});

function makeAdapter(accessMode = "read", overrides = {}) {
  return createMcpAdapter({
    state: documentState,
    hasDocument: () => true,
    validate: () => ({ status: "previewed", affectedObjectIds: [], issues: [] }),
    transaction: {},
    aiPolicy: () => [],
    writeAllowed: () => true,
    accessMode: () => accessMode,
    ...overrides,
  });
}

test.afterEach(() => {
  collaborationRoom.set(EMPTY_COLLABORATION_STATE);
  clearTemporaryScripts();
});

test("MCP registers declarative temporary scripts and rejects program or run", async () => {
  const adapter = makeAdapter("read");
  const invalidProgram = await adapter.handle({
    method: "scripts.registerTemporary",
    params: {
      definition: { id: "ast", label: "AST", steps: [], program: { statements: [] } },
    },
  });
  assert.equal(invalidProgram.ok, false);
  assert.match(invalidProgram.error.message, /program and run are not accepted/);

  const invalidRun = await adapter.handle({
    method: "scripts.registerTemporary",
    params: { definition: { id: "code", label: "Code", steps: [], run: "() => {}" } },
  });
  assert.equal(invalidRun.ok, false);

  const registered = await adapter.handle({
    method: "scripts.registerTemporary",
    params: {
      definition: {
        id: "temp-notice",
        label: "Temporary notice",
        steps: [{ op: "notice", message: "hello" }],
      },
    },
  });
  assert.equal(registered.ok, true, JSON.stringify(registered));
  const key = registered.value.script.key;
  const listed = await adapter.handle({ method: "scripts.list" });
  const entry = listed.value.scripts.find((script) => script.key === key);
  assert.equal(entry.id, "mcp.temporary.temp-notice");
  assert.equal("program" in entry, false);

  const run = await adapter.handle({
    method: "scripts.run",
    params: { key, values: {} },
  });
  assert.equal(run.ok, false);
  assert.match(run.error.message, /read-only/);

  const cleared = await adapter.handle({ method: "scripts.clearTemporary", params: { key } });
  assert.equal(cleared.value.cleared, 1);
});

test("MCP previews and runs a registered temporary script with write access", async () => {
  const session = new EditorSession(createChart());
  const disconnects = [
    connectChartApi({ chart: () => session.chart }),
    connectSelectionApi({ session: () => session }),
    connectTransactionApi({ session: () => session }),
  ];
  try {
    const adapter = makeAdapter("write");
    const registered = await adapter.handle({
      method: "scripts.registerTemporary",
      params: {
        definition: {
          id: "temp-run",
          label: "Temporary run",
          steps: [{ op: "notice", message: "hello once" }],
        },
      },
    });
    assert.equal(registered.ok, true, JSON.stringify(registered));
    const key = registered.value.script.key;

    const preview = await adapter.handle({ method: "scripts.preview", params: { key } });
    assert.equal(preview.ok, true, JSON.stringify(preview));
    assert.equal(preview.value.ok, true);
    assert.equal(preview.value.status, "unchanged");

    const run = await adapter.handle({ method: "scripts.run", params: { key } });
    assert.equal(run.ok, true, JSON.stringify(run));
    assert.equal(run.value.executed, true);
    assert.equal(run.value.affectedCount, 0);

    const cleared = await adapter.handle({ method: "scripts.clearTemporary", params: { key } });
    assert.equal(cleared.ok, true);
    assert.equal(cleared.value.cleared, 1);
  } finally {
    clearTemporaryScripts();
    for (const disconnect of disconnects.reverse()) {
      disconnect();
    }
  }
});

test("MCP scripts.run enforces AI deletion and feature policies and tags MCP history origin", async () => {
  const previousSettings = readPreference(PREFERENCE_SECTIONS.settings, {});
  const chart = createChart();
  chart.BPMList = [
    { bpm: 120, startTime: [0, 0, 1] },
    { bpm: 150, startTime: [4, 0, 1] },
  ];
  const secondLine = createLine("Line 1");
  secondLine.notes = [createNote(1, 2, 0)];
  chart.judgeLineList.push(secondLine);
  const session = new EditorSession(chart);
  const disconnects = [
    connectChartApi({ chart: () => session.chart }),
    connectSelectionApi({ session: () => session }),
    connectTransactionApi({ session: () => session }),
  ];
  try {
    writePreference(PREFERENCE_SECTIONS.settings, {
      ...previousSettings,
      [MCP_ALLOW_CHART_DELETION_KEY]: false,
      [EDITING_FEATURE_AI_KEYS.noteSpeed]: false,
    });
    const adapter = makeAdapter("write", { session: () => session });

    const lineIdExpr = {
      kind: "member",
      receiver: { kind: "identifier", name: "line" },
      name: "id",
    };
    const forEachSelectedLine = (steps) => [
      {
        op: "forEach",
        source: { kind: "member", receiver: { kind: "selection" }, name: "lines" },
        binding: "line",
        steps,
      },
    ];

    // 1. Line deletion is blocked through MCP scripts.run when deletion opt-in is off.
    const deleteLineReg = await adapter.handle({
      method: "scripts.registerTemporary",
      params: {
        definition: {
          id: "delete-line",
          label: "Delete line",
          parameters: {
            parameters: {
              targetLine: { kind: "judgeLine", label: "Target line", count: 1 },
            },
          },
          steps: [{ op: "delete", object: "lines", id: { parameter: "targetLine" } }],
        },
      },
    });
    assert.equal(deleteLineReg.ok, true, JSON.stringify(deleteLineReg));
    const deleteLineKey = deleteLineReg.value.script.key;
    const blockedLineDelete = await adapter.handle({
      method: "scripts.run",
      params: { key: deleteLineKey, values: { targetLine: 1 } },
    });
    assert.equal(blockedLineDelete.ok, false);
    assert.match(blockedLineDelete.error.message, /Deleting existing chart content/u);
    assert.equal(session.chart.judgeLineList.length, 2);

    // 2. BPM point removal via setBpm is blocked by the timing deletion policy.
    const removeBpmReg = await adapter.handle({
      method: "scripts.registerTemporary",
      params: {
        definition: {
          id: "remove-bpm",
          label: "Remove BPM",
          steps: [{ op: "setBpm", action: "remove", startTime: [4, 0, 1] }],
        },
      },
    });
    assert.equal(removeBpmReg.ok, true, JSON.stringify(removeBpmReg));
    const blockedBpmRemove = await adapter.handle({
      method: "scripts.run",
      params: { key: removeBpmReg.value.script.key },
    });
    assert.equal(blockedBpmRemove.ok, false);
    assert.match(blockedBpmRemove.error.message, /Deleting existing chart content/u);
    assert.equal(session.chart.BPMList.length, 2);

    // 3. Restricted note feature (`speed`) is blocked through MCP scripts.run.
    session.selectLine(0);
    const restrictedSpeedReg = await adapter.handle({
      method: "scripts.registerTemporary",
      params: {
        definition: {
          id: "note-speed",
          label: "Set note speed",
          steps: forEachSelectedLine([
            {
              op: "create",
              object: "notes",
              binding: "fastNote",
              fields: [
                { field: "lineId", value: lineIdExpr },
                { field: "type", value: 1 },
                { field: "startTime", value: [1, 0, 1] },
                { field: "endTime", value: [1, 0, 1] },
                { field: "positionX", value: 0 },
                { field: "speed", value: 2 },
              ],
            },
          ]),
        },
      },
    });
    assert.equal(restrictedSpeedReg.ok, true, JSON.stringify(restrictedSpeedReg));
    const blockedSpeed = await adapter.handle({
      method: "scripts.run",
      params: { key: restrictedSpeedReg.value.script.key },
    });
    assert.equal(blockedSpeed.ok, false);
    assert.match(blockedSpeed.error.message, /restricted by the user's AI access settings/u);
    assert.equal(session.chart.judgeLineList[0].notes.length, 0);

    // 4. Direct human scriptRegistry.run without aiPolicy stays unrestricted.
    const humanSpeedRun = await scriptRegistry.run(
      restrictedSpeedReg.value.script.key,
      {},
      {
        interactive: false,
        notifyOnError: false,
      },
    );
    assert.equal(humanSpeedRun.ok, true, JSON.stringify(humanSpeedRun));
    assert.equal(session.chart.judgeLineList[0].notes.length, 1);
    assert.equal(session.history.entries().undo.at(-1)?.origin, undefined);

    // 5. Allowed MCP script run commits with MCP origin and is reversible via history.undoSelf.
    const allowedReg = await adapter.handle({
      method: "scripts.registerTemporary",
      params: {
        definition: {
          id: "add-note",
          label: "Add note",
          steps: forEachSelectedLine([
            {
              op: "create",
              object: "notes",
              binding: "plainNote",
              fields: [
                { field: "lineId", value: lineIdExpr },
                { field: "type", value: 1 },
                { field: "startTime", value: [2, 0, 1] },
                { field: "endTime", value: [2, 0, 1] },
                { field: "positionX", value: 50 },
              ],
            },
          ]),
        },
      },
    });
    assert.equal(allowedReg.ok, true, JSON.stringify(allowedReg));
    const mcpRun = await adapter.handle({
      method: "scripts.run",
      params: {
        key: allowedReg.value.script.key,
        origin: { clientId: "agent-1", requestId: "req-42" },
      },
    });
    assert.equal(mcpRun.ok, true, JSON.stringify(mcpRun));
    assert.equal(session.chart.judgeLineList[0].notes.length, 2);
    const lastEntry = session.history.entries().undo.at(-1);
    assert.deepEqual(lastEntry?.origin, {
      kind: "mcp",
      clientId: "agent-1",
      requestId: "req-42",
    });

    const undone = await adapter.handle({
      method: "history.undoSelf",
      params: { clientId: "agent-1", requestId: "req-42" },
    });
    assert.equal(undone.ok, true, JSON.stringify(undone));
    assert.equal(session.chart.judgeLineList[0].notes.length, 1);

    // 6. Enabling deletion opt-in allows line and BPM deletion through MCP scripts.run.
    writePreference(PREFERENCE_SECTIONS.settings, {
      ...previousSettings,
      [MCP_ALLOW_CHART_DELETION_KEY]: true,
    });
    const allowedLineDelete = await adapter.handle({
      method: "scripts.run",
      params: { key: deleteLineKey, values: { targetLine: 1 } },
    });
    assert.equal(allowedLineDelete.ok, true, JSON.stringify(allowedLineDelete));
    assert.equal(session.chart.judgeLineList.length, 1);
    assert.deepEqual(session.history.entries().undo.at(-1)?.origin, { kind: "mcp" });

    // Malformed origin is rejected before running the script.
    const badOrigin = await adapter.handle({
      method: "scripts.run",
      params: { key: removeBpmReg.value.script.key, origin: { clientId: 123 } },
    });
    assert.equal(badOrigin.ok, false);
    assert.equal(badOrigin.error.code, "invalid_request");

    // Room read-only role blocks scripts.run even in write access mode.
    const roleBlockedRun = await makeAdapter("write", { writeAllowed: () => false }).handle({
      method: "scripts.run",
      params: { key: removeBpmReg.value.script.key },
    });
    assert.equal(roleBlockedRun.ok, false);
    assert.equal(roleBlockedRun.error.code, "rejected");

    const allowedBpmRemove = await adapter.handle({
      method: "scripts.run",
      params: { key: removeBpmReg.value.script.key },
    });
    assert.equal(allowedBpmRemove.ok, true, JSON.stringify(allowedBpmRemove));
    assert.equal(session.chart.BPMList.length, 1);
  } finally {
    writePreference(PREFERENCE_SECTIONS.settings, previousSettings);
    clearTemporaryScripts();
    for (const disconnect of disconnects.reverse()) {
      disconnect();
    }
  }
});

test("MCP temporary script registration and cleanup enforce room role gate and strict schema", async () => {
  const readOnlyRole = makeAdapter("write", { writeAllowed: () => false });
  const roleDenied = await readOnlyRole.handle({
    method: "scripts.registerTemporary",
    params: {
      definition: {
        id: "role-blocked",
        label: "Role blocked",
        steps: [{ op: "notice", message: "blocked" }],
      },
    },
  });
  assert.equal(roleDenied.ok, false);
  assert.equal(roleDenied.error.code, "rejected");

  const adapter = makeAdapter("read");
  const unknownDefinitionField = await adapter.handle({
    method: "scripts.registerTemporary",
    params: {
      definition: {
        id: "extra-field",
        label: "Extra field",
        steps: [{ op: "notice", message: "hi" }],
        builtin: true,
      },
    },
  });
  assert.equal(unknownDefinitionField.ok, false);
  assert.equal(unknownDefinitionField.error.code, "invalid_request");

  const unknownParamField = await adapter.handle({
    method: "scripts.registerTemporary",
    params: {
      definition: {
        id: "ok-def",
        label: "Ok def",
        steps: [{ op: "notice", message: "hi" }],
      },
      extra: 1,
    },
  });
  assert.equal(unknownParamField.ok, false);
  assert.equal(unknownParamField.error.code, "invalid_request");

  const registered = await adapter.handle({
    method: "scripts.registerTemporary",
    params: {
      definition: {
        id: "keep-me",
        label: "Keep me",
        steps: [{ op: "notice", message: "hi" }],
      },
    },
  });
  assert.equal(registered.ok, true);

  // Non-string or blank keys must fail instead of clearing all temporary scripts.
  const badClearType = await adapter.handle({
    method: "scripts.clearTemporary",
    params: { key: 123 },
  });
  assert.equal(badClearType.ok, false);
  assert.equal(badClearType.error.code, "invalid_request");

  const blankClearKey = await adapter.handle({
    method: "scripts.clearTemporary",
    params: { key: "   " },
  });
  assert.equal(blankClearKey.ok, false);
  assert.equal(blankClearKey.error.code, "invalid_request");

  const unknownClearParam = await adapter.handle({
    method: "scripts.clearTemporary",
    params: { unexpected: true },
  });
  assert.equal(unknownClearParam.ok, false);
  assert.equal(unknownClearParam.error.code, "invalid_request");

  const listed = await adapter.handle({ method: "scripts.list" });
  assert.ok(
    listed.value.scripts.some((script) => script.key === registered.value.script.key),
    "temporary script must remain registered after rejected clearTemporary calls",
  );
});
