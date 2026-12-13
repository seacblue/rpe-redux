/**
 * Verifies M2-12 high-density async Worker execution, preemptive cancellation
 * and timeout, Detached Chart Plan summaries and offscreen preview rendering,
 * recipe plan retention across transient commit failures, bilingual diagnostic
 * mapping, and script run history metadata.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createRecipeHandle } from "../../../core/api/recipe.ts";
import { chartFingerprint } from "../../../core/edit/document/chartRevision.ts";
import { connectPreviewApi } from "../../../core/edit/preview/api.ts";
import { connectSelectionApi } from "../../../core/edit/selection/api.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import {
  createChart,
  createEvent,
  createLine,
  createNote,
  normalizeChartObjectIds,
} from "../../../core/global/chart/chart.ts";
import {
  DIAGNOSTIC_CODES,
  RUNTIME_LIMITS,
  classifyRuntimeError,
  executeProgramAsync,
  formatCompilerDiagnostic,
  formatRuntimeFailure,
  renderPlanPreview,
  runProgramAsync,
  summarizeRuntimePlan,
} from "../../../core/extensions/compiler/index.ts";
import { scriptRegistry } from "../../../core/extensions/scripts.ts";
import { scriptRunEntries } from "../../../core/extensions/scriptRunHistory.ts";
import { connectScriptUiHost } from "../../../core/extensions/scriptUi.ts";
import { programFromSteps } from "../../../core/extensions/stepProgram.ts";
import { createPreviewApiHost } from "../../../frontend/screens/editor/workspace/runtime/bindings/previewBindings.ts";
import { getLanguage, setLanguage } from "../../../i18n/index.ts";

const EMPTY_ENV = {
  declarations: { properties: [], methods: [] },
  parameters: new Map(),
};

/** Build a dense chart with 2,100 notes and 3,120 events for M2-12 stress testing. */
function createHighDensityChart() {
  const chart = createChart();
  chart.META.name = "M2-12 Dense Chart";
  chart.judgeLineList = [];
  for (let lineIndex = 0; lineIndex < 6; lineIndex += 1) {
    const line = createLine(`Dense-${lineIndex}`);
    line.eventLayers = [
      { moveXEvents: [], moveYEvents: [], rotateEvents: [], alphaEvents: [], speedEvents: [] },
      { moveXEvents: [], moveYEvents: [], rotateEvents: [], alphaEvents: [], speedEvents: [] },
    ];
    for (let i = 0; i < 350; i += 1) {
      line.notes.push(createNote(1, [i, 0, 1], (i % 9) * 80 - 320));
    }
    for (let e = 0; e < 260; e += 1) {
      line.eventLayers[0].moveXEvents.push(createEvent(e - 100, e, [e, 0, 1], [e + 1, 0, 1]));
      line.eventLayers[1].moveYEvents.push(createEvent(0, 50, [e, 0, 1], [e + 1, 0, 1]));
    }
    chart.judgeLineList.push(line);
  }
  normalizeChartObjectIds(chart);
  return chart;
}

test("M2-12: high-density chart (2,100 notes, 3,120+ events) executes off-thread in node-worker and chunked modes", async () => {
  const chartA = createHighDensityChart();
  const chartB = structuredClone(chartA);
  const sessionA = new EditorSession(chartA);
  const sessionB = new EditorSession(chartB);

  const program = programFromSteps([
    {
      op: "forEach",
      binding: "note",
      source: { kind: "member", receiver: { kind: "chart" }, name: "notes" },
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
            right: 12,
          },
        },
      ],
    },
    { op: "notice", message: "updated={chart.notes.count()}" },
  ]);

  let eventLoopTicks = 0;
  const tickTimer = setInterval(() => {
    eventLoopTicks += 1;
  }, 5);
  try {
    const workerResult = await runProgramAsync(sessionA, program, EMPTY_ENV, {
      executionMode: "worker",
    });
    assert.equal(workerResult.ok, true, workerResult.ok ? "" : workerResult.reason);
    assert.equal(workerResult.execution?.backend, "node-worker");
    assert.deepEqual(workerResult.plan.notices, ["updated=2100"]);
    assert.ok(eventLoopTicks > 0, "Expected main event loop to stay responsive during worker run");

    const chunkedResult = await runProgramAsync(sessionB, program, EMPTY_ENV, {
      executionMode: "chunked",
    });
    assert.equal(chunkedResult.ok, true, chunkedResult.ok ? "" : chunkedResult.reason);
    assert.equal(chunkedResult.execution?.backend, "chunked");
    assert.equal(chartFingerprint(sessionA.chart), chartFingerprint(sessionB.chart));
    assert.equal(sessionA.chart.judgeLineList[0].notes[0].positionX, -308);
  } finally {
    clearInterval(tickTimer);
  }
});

test("M2-12: AbortSignal cancellation and wall-clock timeout preempt heavy scripts with zero partial mutation", async () => {
  const chart = createHighDensityChart();
  const session = new EditorSession(chart);
  const before = chartFingerprint(session.chart);

  // Heavy nested loop that runs well past a short abort/timeout window.
  const heavyProgram = programFromSteps([
    { op: "define", name: "acc", value: 0 },
    {
      op: "forEach",
      binding: "note",
      source: { kind: "member", receiver: { kind: "chart" }, name: "notes" },
      steps: [
        {
          op: "for",
          variable: "k",
          from: 0,
          to: 80,
          step: 1,
          steps: [
            {
              op: "set",
              name: "acc",
              value: {
                kind: "binary",
                operator: "add",
                left: { kind: "identifier", name: "acc" },
                right: {
                  kind: "method",
                  receiver: { kind: "identifier", name: "k" },
                  method: "sin",
                  args: [],
                },
              },
            },
          ],
        },
        {
          op: "assign",
          target: {
            kind: "member",
            receiver: { kind: "identifier", name: "note" },
            name: "positionX",
          },
          value: { kind: "identifier", name: "acc" },
        },
      ],
    },
  ]);

  // 1) In-flight AbortSignal preemption.
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 15);
  const cancelled = await runProgramAsync(session, heavyProgram, EMPTY_ENV, {
    executionMode: "worker",
    signal: controller.signal,
    timeoutMs: 10_000,
  });
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.code, "cancelled");
  assert.equal(chartFingerprint(session.chart), before);

  // 2) Short wall-clock timeout preemption.
  const timedOut = await runProgramAsync(session, heavyProgram, EMPTY_ENV, {
    executionMode: "worker",
    timeoutMs: 10,
  });
  assert.equal(timedOut.ok, false);
  assert.equal(timedOut.code, "timeout");
  assert.equal(chartFingerprint(session.chart), before);

  // 3) Safety budget overflow emits `loopLimit` clearly.
  const overBudgetProgram = programFromSteps([
    { op: "define", name: "n", value: 0 },
    {
      op: "while",
      condition: {
        kind: "binary",
        operator: "less",
        left: { kind: "identifier", name: "n" },
        right: RUNTIME_LIMITS.loopIterations + 50,
      },
      steps: [
        {
          op: "set",
          name: "n",
          value: {
            kind: "binary",
            operator: "add",
            left: { kind: "identifier", name: "n" },
            right: 1,
          },
        },
      ],
    },
  ]);
  const budgetResult = await runProgramAsync(session, overBudgetProgram, EMPTY_ENV, {
    executionMode: "chunked",
  });
  assert.equal(budgetResult.ok, false);
  assert.equal(budgetResult.code, "loopLimit");
  assert.equal(chartFingerprint(session.chart), before);
});

test("SE-CRT-08: Detached Plan summary, offscreen preview rendering, and recipe plan retention across rejected apply", async () => {
  const chart = createChart();
  chart.judgeLineList[0].notes.push(createNote(1, [1, 0, 1], -100), createNote(1, [4, 0, 1], 100));
  normalizeChartObjectIds(chart);
  const session = new EditorSession(chart);
  const beforeFingerprint = chartFingerprint(session.chart);

  const renderedCharts = [];
  const disconnectPreview = connectPreviewApi(
    createPreviewApiHost({
      preview: {
        getCollisionGeometry: () => null,
        observeGeometry: () => () => {},
      },
      captureFrame: async () => {
        throw new Error("live frame should not be used for detached plan preview");
      },
      captureFrameForChart: async (detachedChart, request) => {
        renderedCharts.push({
          lineCount: detachedChart.judgeLineList.length,
          noteCount: detachedChart.judgeLineList.reduce((acc, line) => acc + line.notes.length, 0),
          beat: request.beat,
        });
        return {
          seconds: 1,
          beat: request.beat ?? [0, 0, 1],
          beatValue: 1,
          width: request.width,
          height: request.height,
          format: request.format,
          mimeType: "image/png",
          quality: request.quality,
          dataUrl: "data:image/png;base64,iVBORw0KGgo=",
          byteLength: 8,
          chartFingerprint: chartFingerprint(detachedChart),
        };
      },
    }),
  );
  const disconnectSelection = connectSelectionApi({ session: () => session });

  try {
    // 1) Detached compiler plan summary + offscreen preview frames without mutating live session.
    const planProgram = programFromSteps([
      {
        op: "create",
        object: "lines",
        binding: "extraLine",
        fields: [{ field: "Name", value: "PreviewCarrier" }],
      },
      {
        op: "create",
        object: "notes",
        binding: "extraNote",
        fields: [
          { field: "lineId", value: { kind: "identifier", name: "extraLine" } },
          { field: "type", value: 1 },
          { field: "startTime", value: [8, 0, 1] },
          { field: "endTime", value: [8, 0, 1] },
          { field: "positionX", value: 240 },
        ],
      },
      {
        op: "update",
        object: "notes",
        id: { kind: "entityId", entity: "notes", value: chart.judgeLineList[0].notes[0].id },
        fields: [{ field: "positionX", value: -240 }],
      },
    ]);

    const planned = await executeProgramAsync(session, planProgram, EMPTY_ENV, {
      executionMode: "worker",
    });
    assert.equal(planned.ok, true, planned.ok ? "" : planned.reason);
    assert.equal(chartFingerprint(session.chart), beforeFingerprint);

    const summary = summarizeRuntimePlan(session.chart, planned.plan);
    assert.equal(summary.changed, true);
    assert.equal(summary.lines.added, 1);
    assert.equal(summary.notes.added, 1);
    assert.equal(summary.notes.updated, 1);
    assert.ok(summary.sampleBeats.length >= 2);

    const previewBundle = await renderPlanPreview(session.chart, planned.plan, {
      maxFrames: 2,
      width: 320,
      height: 180,
    });
    assert.equal(previewBundle.frameError, undefined);
    assert.equal(previewBundle.frames.length, 2);
    assert.equal(renderedCharts[0].lineCount, 2);
    assert.equal(renderedCharts[0].noteCount, 3);
    assert.equal(chartFingerprint(session.chart), beforeFingerprint);

    // 2) Recipe API: previewFrame works on stored planId, rejected apply retains planId, retry commits cleanly.
    const handle = createRecipeHandle("test.recipe.preview");
    const noteId = session.chart.judgeLineList[0].notes[1].id;
    const recipePlan = handle.plan({
      label: "Nudge note",
      params: { offset: 55 },
      request: {
        notes: {
          update: [{ id: noteId, patch: { positionX: 155 } }],
        },
      },
    });
    assert.equal(recipePlan.ok, true);
    assert.equal(recipePlan.value.status, "planned");
    assert.ok(recipePlan.value.planId);
    assert.equal(recipePlan.value.delta?.notes.updated, 1);
    assert.ok((recipePlan.value.sampleBeats?.length ?? 0) >= 1);

    const frameResult = await handle.previewFrame(recipePlan.value.planId, {
      beat: recipePlan.value.sampleBeats[0],
      width: 320,
      height: 180,
    });
    assert.equal(frameResult.ok, true);
    assert.equal(frameResult.value.width, 320);
    assert.equal(session.chart.judgeLineList[0].notes[1].positionX, 100);

    // Transient rejection (readOnly) MUST NOT consume/destroy planId.
    session.readOnly = true;
    const rejectedApply = handle.apply(recipePlan.value.planId);
    assert.equal(rejectedApply.ok, false);
    assert.equal(rejectedApply.error.code, "rejected");

    // Clearing readOnly allows the exact same planId to commit cleanly, then consumes it.
    session.readOnly = false;
    const committedApply = handle.apply(recipePlan.value.planId);
    assert.equal(committedApply.ok, true);
    assert.equal(committedApply.value.status, "committed");
    assert.equal(session.chart.judgeLineList[0].notes[1].positionX, 155);

    const secondApply = handle.apply(recipePlan.value.planId);
    assert.equal(secondApply.ok, false);
  } finally {
    disconnectSelection();
    disconnectPreview();
  }
});

test("SE-CRT-08: all 25 compiler diagnostic codes and runtime error codes localize in EN/ZH and record parameterless run history", async () => {
  const previousLanguage = getLanguage();
  const sampleParams = {
    name: "alpha",
    field: "positionX",
    object: "note",
    entity: "notes",
    method: "clamp",
    expected: "array<number>",
    actual: "string",
    receiver: "note",
    operator: "add",
    left: "number",
    right: "string",
    operand: "beat",
    count: "2",
    min: "1",
    max: "3",
    reason: "invalid",
    ms: "30000",
    detail: "unknown",
  };

  try {
    for (const code of DIAGNOSTIC_CODES) {
      const diag = {
        code,
        severity: "error",
        node: [0, "then", 1, "value", "left"],
        range: { start: 0, end: 1 },
        params: sampleParams,
      };
      setLanguage("en");
      const enFormatted = formatCompilerDiagnostic(diag);
      setLanguage("zh");
      const zhFormatted = formatCompilerDiagnostic(diag);

      assert.equal(enFormatted.location.stepId, "0/then/1");
      assert.equal(enFormatted.location.expressionKey, "value/left");
      assert.ok(
        enFormatted.message.length > 0 && !enFormatted.message.startsWith("scriptDiagnostics."),
        `EN missing for ${code}`,
      );
      assert.ok(
        zhFormatted.message.length > 0 && !zhFormatted.message.startsWith("scriptDiagnostics."),
        `ZH missing for ${code}`,
      );
      assert.notEqual(
        enFormatted.message,
        zhFormatted.message,
        `Expected distinct EN/ZH message for ${code}`,
      );
    }

    const runtimeReasons = [
      ["scriptTimeout: Script did not finish within 500 ms", "timeout"],
      ["Script execution was cancelled", "cancelled"],
      ["While loop exceeds 20000 iterations", "loopLimit"],
      ["Script exceeds 200000 executed statements", "statementLimit"],
      ["Control-flow nesting exceeds 16 levels", "depthLimit"],
      ["Division by zero", "divisionByZero"],
      ["Modulo by zero", "moduloByZero"],
      ["Unknown script parameter: foo", "unknownParameter"],
      ["Unknown script variable: bar", "unknownVariable"],
      ["Value is not a chart object id", "invalidHandle"],
      ["Editor is read-only", "readOnly"],
      ["Script plan is stale", "stalePlan"],
      ["Judge line named X was not found", "targetNotFound"],
      ["Opacity event values must be numeric", "invalidEventValue"],
      ["Editor runtime is unavailable", "unavailable"],
    ];
    for (const [reason, expectedCode] of runtimeReasons) {
      assert.equal(classifyRuntimeError(reason), expectedCode);
      setLanguage("en");
      const enFailure = formatRuntimeFailure(reason);
      setLanguage("zh");
      const zhFailure = formatRuntimeFailure(reason);
      assert.ok(enFailure.length > 0 && !enFailure.startsWith("scriptDiagnostics."));
      assert.ok(zhFailure.length > 0 && !zhFailure.startsWith("scriptDiagnostics."));
      assert.notEqual(enFailure, zhFailure, `Expected EN/ZH difference for ${expectedCode}`);
    }

    // Verify parameterless script runs are recorded in scriptRunHistory with chart metadata and duration.
    const chart = createChart();
    chart.META.name = "History Chart";
    normalizeChartObjectIds(chart);
    const session = new EditorSession(chart);
    const receivedNotices = [];
    const disconnectUi = connectScriptUiHost({
      capabilities: ["notice"],
      notice: (_request, message) => {
        receivedNotices.push(message);
      },
    });
    const disconnectSelection = connectSelectionApi({ session: () => session });
    const owner = `test.history.${Date.now()}`;
    const controller = new AbortController();
    const manifest = {
      id: owner,
      name: "History Test",
      version: "1.0.0",
      minHostVersion: "1.0.0",
      capabilities: ["ui.notice"],
    };
    const disposeScript = scriptRegistry.register(
      owner,
      manifest,
      {
        id: "paramless-ping",
        label: "Paramless Ping",
        program: programFromSteps([{ op: "notice", message: "hello {metadata.name}" }]),
      },
      controller.signal,
      undefined,
      () => ({}),
    );
    try {
      const outcome = await scriptRegistry.run(`${owner}:paramless-ping`, undefined, {
        interactive: false,
      });
      assert.equal(outcome.ok, true, outcome.ok ? "" : outcome.reason);
      assert.deepEqual(receivedNotices, ["hello History Chart"]);
      const history = scriptRunEntries().filter((entry) => entry.owner === owner);
      assert.equal(history.length, 1);
      assert.equal(history[0].scriptId, "paramless-ping");
      assert.equal(history[0].chartName, "History Chart");
      assert.ok(typeof history[0].chartId === "string" && history[0].chartId.length > 0);
      assert.equal(history[0].status, "unchanged");
      assert.ok(typeof history[0].durationMs === "number");
    } finally {
      disposeScript();
      disconnectSelection();
      disconnectUi();
    }
  } finally {
    setLanguage(previousLanguage);
  }
});
