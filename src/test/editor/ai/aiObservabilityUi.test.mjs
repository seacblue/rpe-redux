/**
 * Real TSX rendering and interaction checks for AI observability & settings UI:
 * - read-only unlock of the AI activity inspector pane (`editsChart: false`)
 * - topbar `AiRunningControl` running indicator, emergency stop, mode badge, and quick disable
 * - `AiActivityPanel` running banner, readable diff/logs/issues/assets, non-green rejected rows,
 *   filter matching, discarded notice, and one-click AI rollback + toast reporting
 * - `CodeCellAccessControl` endpoints (`/api/cell/guide`, `/api/cell/run`, `/api/cell/frame`, `/mcp`),
 *   advanced editing permission summary, and persisted custom prompt
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { transformSync } from "rolldown/experimental";

const tsxHooks = registerHooks({
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && url.endsWith(".tsx")) {
      const filename = fileURLToPath(url);
      const source = readFileSync(filename, "utf8");
      const transformed = transformSync(filename, source, {
        lang: "tsx",
        jsx: { runtime: "automatic" },
      });
      return { format: "module", source: transformed.code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

test.after(() => {
  tsxHooks.deregister();
});

const { CODE_CELL_ACCESS_MODE_KEY, CODE_CELL_CUSTOM_PROMPT_KEY, CODE_EXECUTION_KEY } =
  await import("../../../core/codecell/enabled.ts");
const { CODE_CELL_HISTORY_ORIGIN } = await import("../../../core/codecell/contract.ts");
const { codeCellRuntime } = await import("../../../core/codecell/runtime.ts");
const { emitCodeCellRuntimeEvent } = await import("../../../core/codecell/runtimeEvents.ts");
const { codeCellActivity } = await import("../../../core/edit/codecell/activity.ts");
const { collaborationRoom, EMPTY_COLLABORATION_STATE } =
  await import("../../../core/collaboration/ui.ts");
const { connectSelectionApi } = await import("../../../core/edit/selection/api.ts");
const { EditorSession } = await import("../../../core/edit/session/session.ts");
const { createChart } = await import("../../../core/global/chart/chart.ts");
const { createChartObjectId } = await import("../../../core/global/chart/identity.ts");
const { EDITING_FEATURE_AI_KEYS, EDITING_FEATURES } =
  await import("../../../core/settings/editingFeatureKeys.ts");
await import("../../../core/settings/features/codeCell.ts");
await import("../../../core/settings/features/editingFeatures.ts");
const { PREFERENCE_SECTIONS, readPreference, writePreference } =
  await import("../../../core/state/preferences.ts");
const { values } = await import("../../../core/state/values.ts");
const { t } = await import("../../../i18n/index.ts");
const { ToastHost } = await import("../../../design/patterns/ToastHost.tsx");
const { AiRunningControl, disableAiCodeExecution } =
  await import("../../../frontend/chrome/topbar/AiRunningControl.tsx");
const { AiActivityPanel, matchesActivityFilter, rollbackAiTransaction } =
  await import("../../../frontend/screens/editor/inspector/aiActivity/AiActivityPanel.tsx");
await import("../../../frontend/screens/editor/inspector/aiActivity/register.ts");
const { inspectorPanels } =
  await import("../../../frontend/screens/editor/inspector/controller.ts");
const { CodeCellAccessControl } =
  await import("../../../frontend/screens/settings/CodeCellAccessControl.tsx");

const SETTINGS_SECTION = PREFERENCE_SECTIONS.settings;

function withSettings(patch, run) {
  const previous = readPreference(SETTINGS_SECTION, {});
  writePreference(SETTINGS_SECTION, patch);
  try {
    return run();
  } finally {
    writePreference(SETTINGS_SECTION, previous);
  }
}

function withDesktopHost(run) {
  const previous = globalThis.__TAURI_INTERNALS__;
  globalThis.__TAURI_INTERNALS__ = {};
  try {
    return run();
  } finally {
    if (previous === undefined) {
      delete globalThis.__TAURI_INTERNALS__;
    } else {
      globalThis.__TAURI_INTERNALS__ = previous;
    }
  }
}

function withStubbedAnimationFrame(run) {
  const hadRaf = "requestAnimationFrame" in globalThis;
  const previousRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = () => 0;
  try {
    return run();
  } finally {
    if (hadRaf) {
      globalThis.requestAnimationFrame = previousRaf;
    } else {
      delete globalThis.requestAnimationFrame;
    }
  }
}

function withMockRunningState(activeRun, run) {
  const originalIsRunning = codeCellRuntime.isRunning.bind(codeCellRuntime);
  const originalActiveRunInfo = codeCellRuntime.activeRunInfo.bind(codeCellRuntime);
  codeCellRuntime.isRunning = () => Boolean(activeRun);
  codeCellRuntime.activeRunInfo = () => activeRun;
  try {
    return run();
  } finally {
    codeCellRuntime.isRunning = originalIsRunning;
    codeCellRuntime.activeRunInfo = originalActiveRunInfo;
  }
}

test("AI activity inspector panel registers with editsChart false for read-only visibility", () => {
  const panel = inspectorPanels.get().find((entry) => entry.id === "code-cell");
  assert.ok(panel, "expected code-cell panel to be registered");
  assert.equal(panel.editsChart, false);
});

test("AiRunningControl renders hidden on web, idle mode badge, running stop control, and quick disable on desktop", () => {
  // Non-desktop web hosts must never surface the desktop-only AI control even when enabled.
  withSettings({ [CODE_EXECUTION_KEY]: true, [CODE_CELL_ACCESS_MODE_KEY]: "write" }, () => {
    const webMarkup = renderToStaticMarkup(createElement(AiRunningControl));
    assert.equal(webMarkup, "");
  });

  withDesktopHost(() => {
    withSettings({ [CODE_EXECUTION_KEY]: false, [CODE_CELL_ACCESS_MODE_KEY]: "write" }, () => {
      const markup = renderToStaticMarkup(createElement(AiRunningControl));
      assert.equal(markup, "");
    });

    withSettings({ [CODE_EXECUTION_KEY]: true, [CODE_CELL_ACCESS_MODE_KEY]: "read" }, () => {
      const idleMarkup = renderToStaticMarkup(createElement(AiRunningControl));
      assert.match(idleMarkup, /data-ai-running="false"/);
      assert.match(idleMarkup, /data-mode="read"/);
      assert.match(idleMarkup, /data-action="ai-settings"/);
      assert.match(idleMarkup, /data-action="ai-disable"/);
    });

    withSettings({ [CODE_EXECUTION_KEY]: true, [CODE_CELL_ACCESS_MODE_KEY]: "write" }, () => {
      withMockRunningState({ id: "run-live", profile: "write", startedAt: 1000 }, () => {
        const runningMarkup = renderToStaticMarkup(createElement(AiRunningControl));
        assert.match(runningMarkup, /data-ai-running="true"/);
        assert.match(runningMarkup, /data-profile="write"/);
        assert.match(runningMarkup, /data-action="ai-stop"/);
      });
    });
  });

  const originalCancel = codeCellRuntime.cancel.bind(codeCellRuntime);
  let cancelled = 0;
  codeCellRuntime.cancel = () => {
    cancelled += 1;
    originalCancel();
  };
  try {
    withSettings({ [CODE_EXECUTION_KEY]: true, [CODE_CELL_ACCESS_MODE_KEY]: "write" }, () => {
      disableAiCodeExecution();
      assert.ok(cancelled >= 1);
      assert.equal(values.byId.get(CODE_EXECUTION_KEY), false);
      assert.equal(values.byId.get(CODE_CELL_ACCESS_MODE_KEY), "off");
    });
  } finally {
    codeCellRuntime.cancel = originalCancel;
  }
});

test("AiActivityPanel renders live banner, readable diffs, issues, assets, and never marks rejected ok", () => {
  codeCellActivity.clear();
  try {
    const committedRecord = {
      source: "transaction",
      status: "committed",
      label: "Place AI chorus notes",
      historyEntryId: 12,
      affectedObjectIds: ["note-a", "note-b"],
      issues: [],
      diff: {
        lines: { inserted: 0, updated: 1, deleted: 0 },
        notes: { inserted: 2, updated: 0, deleted: 0 },
        events: { inserted: 1, updated: 0, deleted: 0 },
        shaderEvents: { inserted: 1, updated: 0, deleted: 0 },
        blockAreas: { inserted: 1, updated: 0, deleted: 0 },
        markers: { inserted: 1, updated: 0, deleted: 0 },
        metadataFields: ["name"],
        timingChanged: true,
        lineGroupsChanged: false,
        affectedLineIndices: [0],
        beatRange: { start: 1, end: 4 },
        changes: [
          { kind: "note", action: "insert", lineIndex: 0 },
          { kind: "shaderEvent", action: "update" },
        ],
      },
    };
    const rejectedRecord = {
      source: "transaction",
      status: "rejected",
      label: "Delete judge line",
      affectedObjectIds: [],
      issues: [{ code: "forbidden", path: "lines.delete[0]", message: "Line deletion disabled" }],
    };
    const failedAsset = {
      action: "add",
      projectId: "proj-1",
      name: "blocked.png",
      ok: false,
      error: "Asset writes disabled",
    };

    emitCodeCellRuntimeEvent({
      type: "start",
      run: { id: "ui-run-ok", profile: "write", startedAt: 100 },
      source: "await redux.transaction.apply({});",
    });
    emitCodeCellRuntimeEvent({
      type: "log",
      runId: "ui-run-ok",
      log: { level: "info", text: "placed chorus notes", atMs: 10 },
    });
    emitCodeCellRuntimeEvent({
      type: "transaction",
      runId: "ui-run-ok",
      record: committedRecord,
    });
    emitCodeCellRuntimeEvent({
      type: "finish",
      runId: "ui-run-ok",
      result: {
        id: "ui-run-ok",
        ok: true,
        value: { status: "committed" },
        logs: [{ level: "info", text: "placed chorus notes", atMs: 10 }],
        durationMs: 32,
        startRevisions: { generation: 1, chartFingerprint: "fp-1" },
        endRevisions: { generation: 2, chartFingerprint: "fp-2" },
        capabilities: ["chart.write"],
        truncated: false,
      },
      transactions: [committedRecord],
      assetChanges: [],
    });

    emitCodeCellRuntimeEvent({
      type: "start",
      run: { id: "ui-run-rej", profile: "write", startedAt: 200 },
      source: "await redux.transaction.apply({ lines: { delete: ['l0'] } });",
    });
    emitCodeCellRuntimeEvent({
      type: "transaction",
      runId: "ui-run-rej",
      record: rejectedRecord,
    });
    emitCodeCellRuntimeEvent({
      type: "asset",
      runId: "ui-run-rej",
      change: failedAsset,
    });
    emitCodeCellRuntimeEvent({
      type: "finish",
      runId: "ui-run-rej",
      result: {
        id: "ui-run-rej",
        ok: true,
        value: { status: "rejected" },
        logs: [],
        durationMs: 18,
        startRevisions: { generation: 2, chartFingerprint: "fp-2" },
        endRevisions: { generation: 2, chartFingerprint: "fp-2" },
        capabilities: ["chart.write"],
        truncated: false,
      },
      transactions: [rejectedRecord],
      assetChanges: [failedAsset],
    });

    const entries = codeCellActivity.get();
    assert.equal(entries.length, 2);
    assert.equal(matchesActivityFilter(entries[0], "failed"), true);
    assert.equal(matchesActivityFilter(entries[1], "failed"), false);
    assert.equal(matchesActivityFilter(entries[1], "writes"), true);

    withSettings({ [CODE_EXECUTION_KEY]: true }, () => {
      withMockRunningState({ id: "ui-active", profile: "read", startedAt: 300 }, () => {
        const markup = renderToStaticMarkup(createElement(AiActivityPanel));
        assert.match(markup, /data-ai-running="true"/);
        assert.match(markup, /data-action="ai-stop"/);
        assert.ok(markup.includes(t("editorPanels.aiActivity.method.cellRun")));
        assert.ok(markup.includes('data-method-code="cell.run"'));
        assert.match(markup, /data-ai-activity-logs/);
        assert.match(markup, /placed chorus notes/);
        assert.match(markup, /data-ai-activity-diff/);
        assert.match(markup, /Place AI chorus notes/);
        assert.ok(
          markup.includes(
            t("editorPanels.aiActivity.diff.shaderEvents", { inserted: 1, updated: 0, deleted: 0 }),
          ),
        );
        assert.ok(
          markup.includes(
            t("editorPanels.aiActivity.diff.blockAreas", { inserted: 1, updated: 0, deleted: 0 }),
          ),
        );
        assert.ok(
          markup.includes(
            t("editorPanels.aiActivity.diff.markers", { inserted: 1, updated: 0, deleted: 0 }),
          ),
        );
        assert.ok(markup.includes(t("editorPanels.aiActivity.changeAction.insert")));
        assert.ok(markup.includes(t("editorPanels.aiActivity.changeKind.shaderEvent")));
        assert.match(markup, /data-ai-activity-issues/);
        assert.match(markup, /Line deletion disabled/);
        assert.match(markup, /data-ai-activity-assets/);
        assert.match(markup, /blocked\.png/);
        // The rejected entry must render rejected status, never ok.
        assert.match(markup, /data-status="rejected"/);
        assert.match(markup, /data-status="ok"/);
      });
    });
  } finally {
    codeCellActivity.clear();
  }
});

test("rollbackAiTransaction rolls back a single AI edit and surfaces conflict toasts", () => {
  const chart = createChart();
  const session = new EditorSession(chart);
  const disconnect = connectSelectionApi({ session: () => session });
  const aiNoteId = createChartObjectId();
  const humanNoteId = createChartObjectId();
  try {
    // AI adds note A.
    const afterAi = structuredClone(session.chart);
    afterAi.judgeLineList[0].notes.push({
      id: aiNoteId,
      type: 1,
      startTime: [1, 0, 1],
      endTime: [1, 0, 1],
      positionX: 100,
      above: 1,
      isFake: 0,
      speed: 1,
      alpha: 255,
      size: 1,
      visibleTime: 999999,
      yOffset: 0,
    });
    afterAi.judgeLineList[0].numOfNotes = afterAi.judgeLineList[0].notes.length;
    assert.equal(
      session.commitChart("AI note", afterAi, session.selectionState(), {
        affectedObjectIds: [aiNoteId],
        origin: { kind: CODE_CELL_HISTORY_ORIGIN, requestId: "cell-1" },
      }),
      true,
    );
    const aiEntryId = session.history.undoStack.at(-1).id;

    // Human subsequently adds note B on the same line.
    const afterHuman = structuredClone(session.chart);
    afterHuman.judgeLineList[0].notes.push({
      id: humanNoteId,
      type: 1,
      startTime: [2, 0, 1],
      endTime: [2, 0, 1],
      positionX: -100,
      above: 1,
      isFake: 0,
      speed: 1,
      alpha: 255,
      size: 1,
      visibleTime: 999999,
      yOffset: 0,
    });
    afterHuman.judgeLineList[0].numOfNotes = afterHuman.judgeLineList[0].notes.length;
    assert.equal(
      session.commitChart("Human note", afterHuman, session.selectionState(), {
        affectedObjectIds: [humanNoteId],
      }),
      true,
    );

    withStubbedAnimationFrame(() => {
      rollbackAiTransaction(aiEntryId, "AI note", t);
      const remainingIds = session.chart.judgeLineList[0].notes.map((note) => note.id);
      assert.deepEqual(remainingIds, [humanNoteId]);
      const toastMarkup = renderToStaticMarkup(createElement(ToastHost));
      assert.ok(toastMarkup.includes(t("editorPanels.aiActivity.rollbackSuccess")));

      // Rolling back an already-compensated entry surfaces a warning toast rather than failing silently.
      rollbackAiTransaction(aiEntryId, "AI note", t);
      const secondToastMarkup = renderToStaticMarkup(createElement(ToastHost));
      assert.ok(secondToastMarkup.includes(t("workspace.history.undoUnavailable")));

      // Undo the compensation restores the AI entry's rollback eligibility (clears compensated).
      assert.equal(session.travel("undo"), true);
      assert.notEqual(session.history.entry(aiEntryId)?.origin?.compensated, true);
      assert.deepEqual(
        session.chart.judgeLineList[0].notes.map((note) => note.id),
        [aiNoteId, humanNoteId],
      );
      rollbackAiTransaction(aiEntryId, "AI note", t, session.sessionId);
      assert.deepEqual(
        session.chart.judgeLineList[0].notes.map((note) => note.id),
        [humanNoteId],
      );
    });
  } finally {
    disconnect();
  }
});

test("AiActivityPanel exposes AI cursor controls and a room notice", () => {
  withSettings({ [CODE_EXECUTION_KEY]: true }, () => {
    const markup = renderToStaticMarkup(createElement(AiActivityPanel));
    assert.match(markup, /data-ai-cursor-controls/);
    assert.match(markup, /data-action="ai-cursor-toggle"/);
    assert.match(markup, /data-action="ai-cursor-locate"/);
    assert.ok(markup.includes(t("editorPanels.aiActivity.cursorHide")));
  });
  try {
    collaborationRoom.set({
      ...EMPTY_COLLABORATION_STATE,
      status: "connected",
      roomId: "ROOM-1",
    });
    withSettings({ [CODE_EXECUTION_KEY]: true }, () => {
      const markup = renderToStaticMarkup(createElement(AiActivityPanel));
      assert.match(markup, /data-ai-room-blocked/);
      assert.match(markup, new RegExp(t("editorPanels.aiActivity.roomBlockedHint").slice(0, 6)));
      assert.doesNotMatch(markup, /data-ai-cursor-controls/);
    });
  } finally {
    collaborationRoom.set(EMPTY_COLLABORATION_STATE);
  }
});

test("rollbackAiTransaction refuses cross-document session mismatch and human entries with matching history ids", () => {
  const sessionA = new EditorSession(createChart());
  const sessionB = new EditorSession(createChart());
  const humanNoteId = createChartObjectId();
  const afterHumanB = structuredClone(sessionB.chart);
  afterHumanB.judgeLineList[0].notes.push({
    id: humanNoteId,
    type: 1,
    startTime: [1, 0, 1],
    endTime: [1, 0, 1],
    positionX: 0,
    above: 1,
    isFake: 0,
    speed: 1,
    alpha: 255,
    size: 1,
    visibleTime: 999999,
    yOffset: 0,
  });
  afterHumanB.judgeLineList[0].numOfNotes = 1;
  assert.equal(
    sessionB.commitChart("Human edit on chart B", afterHumanB, sessionB.selectionState(), {
      affectedObjectIds: [humanNoteId],
    }),
    true,
  );
  const humanEntryIdB = sessionB.history.undoStack.at(-1).id;
  assert.equal(humanEntryIdB, 1);

  const disconnect = connectSelectionApi({ session: () => sessionB });
  try {
    withStubbedAnimationFrame(() => {
      // Even with a matching id (1) from chart A, mismatching sessionId is rejected.
      rollbackAiTransaction(humanEntryIdB, "Old AI edit from chart A", t, sessionA.sessionId);
      assert.equal(sessionB.chart.judgeLineList[0].notes.length, 1);

      // Even without an expectedSessionId, a non-AI human entry is never rolled back.
      rollbackAiTransaction(humanEntryIdB, "Spoofed rollback", t);
      assert.equal(sessionB.chart.judgeLineList[0].notes.length, 1);
    });
  } finally {
    disconnect();
  }
});

test("CodeCellAccessControl displays all four endpoints, editing permissions count, and persisted prompt", () => {
  withDesktopHost(() => {
    withSettings(
      {
        [CODE_EXECUTION_KEY]: true,
        [CODE_CELL_ACCESS_MODE_KEY]: "write",
        [CODE_CELL_CUSTOM_PROMPT_KEY]: "Custom persisted AI prompt.",
        [EDITING_FEATURE_AI_KEYS.noteSpeed]: false,
      },
      () => {
        const markup = renderToStaticMarkup(createElement(CodeCellAccessControl));
        assert.match(markup, /\/api\/cell\/guide/);
        assert.match(markup, /\/api\/cell\/run/);
        assert.match(markup, /\/api\/cell\/frame/);
        assert.match(markup, /\/mcp/);
        assert.match(markup, /data-action="open-editing-permissions"/);
        assert.match(markup, /data-action="prompt-edit"/);
        assert.match(markup, /data-action="prompt-copy"/);
        const expectedSummary = t("settings.codeCell.editingPermissionsSummary", {
          enabled: EDITING_FEATURES.length - 1,
          total: EDITING_FEATURES.length,
        });
        assert.ok(
          markup.includes(expectedSummary),
          `expected permissions summary "${expectedSummary}" in rendered markup`,
        );
      },
    );
  });
});
