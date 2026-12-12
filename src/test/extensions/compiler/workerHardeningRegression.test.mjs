/**
 * Regression suite for loop statement-budget hardening, receiver-aware worker
 * routing, preview cancellation/preemption, node-worker postMessage cleanup,
 * and compiler diagnostic parameter preservation.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { connectSelectionApi } from "../../../core/edit/selection/api.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import {
  createChart,
  createNote,
  normalizeChartObjectIds,
} from "../../../core/global/chart/chart.ts";
import {
  compileProgram,
  createExecutionSnapshot,
  declarationsFromExpressionRegistry,
  executeProgram,
  executeProgramAsync,
  renderPlanPreview,
  requiresHostExpressionRegistry,
  runTypedProgramSnapshotAsync,
} from "../../../core/extensions/compiler/index.ts";
import { expressionRegistry } from "../../../core/extensions/expressionRegistry.ts";
import { scriptRegistry } from "../../../core/extensions/scripts.ts";
import { connectScriptUiHost } from "../../../core/extensions/scriptUi.ts";
import { programFromSteps } from "../../../core/extensions/stepProgram.ts";
import { getLanguage, setLanguage } from "../../../i18n/index.ts";

const EMPTY_ENV = {
  declarations: { properties: [], methods: [] },
  parameters: new Map(),
};

test("empty-body nested loops count every iteration against statementLimit and yield in chunked mode", async () => {
  const chart = createChart();
  normalizeChartObjectIds(chart);
  const session = new EditorSession(chart);

  // 1) 2-level nested empty `for` loop (500 * 500 = 250,000 > 200,000 statements).
  const nestedFor = {
    name: "empty-nested-for",
    source: "",
    statements: [
      {
        op: "for",
        binding: "i",
        from: { kind: "literal", literalKind: "number", value: 0, range: { start: 0, end: 0 } },
        to: { kind: "literal", literalKind: "number", value: 500, range: { start: 0, end: 0 } },
        body: [
          {
            op: "for",
            binding: "j",
            from: { kind: "literal", literalKind: "number", value: 0, range: { start: 0, end: 0 } },
            to: { kind: "literal", literalKind: "number", value: 500, range: { start: 0, end: 0 } },
            body: [],
            range: { start: 0, end: 0 },
          },
        ],
        range: { start: 0, end: 0 },
      },
    ],
  };
  const syncFor = executeProgram(session, nestedFor, EMPTY_ENV);
  assert.equal(syncFor.ok, false);
  assert.equal(syncFor.code, "statementLimit");

  // 2) 3-level nested empty `repeat` loop (70^3 = 343,000 > 200,000 statements).
  const nestedRepeat = {
    name: "empty-nested-repeat",
    source: "",
    statements: [
      {
        op: "repeat",
        count: { kind: "literal", literalKind: "number", value: 70, range: { start: 0, end: 0 } },
        body: [
          {
            op: "repeat",
            count: {
              kind: "literal",
              literalKind: "number",
              value: 70,
              range: { start: 0, end: 0 },
            },
            body: [
              {
                op: "repeat",
                count: {
                  kind: "literal",
                  literalKind: "number",
                  value: 70,
                  range: { start: 0, end: 0 },
                },
                body: [],
                range: { start: 0, end: 0 },
              },
            ],
            range: { start: 0, end: 0 },
          },
        ],
        range: { start: 0, end: 0 },
      },
    ],
  };
  const syncRepeat = executeProgram(session, nestedRepeat, EMPTY_ENV);
  assert.equal(syncRepeat.ok, false);
  assert.equal(syncRepeat.code, "statementLimit");

  // 3) `forEach` enforces `loopIterations` even with an empty loop body.
  const manyNotesChart = createChart();
  for (let i = 0; i < 12; i += 1) {
    manyNotesChart.judgeLineList[0].notes.push(createNote(1, [i, 0, 1], 0));
  }
  normalizeChartObjectIds(manyNotesChart);
  const manySession = new EditorSession(manyNotesChart);
  const emptyForEach = {
    name: "empty-foreach",
    source: "",
    statements: [
      {
        op: "forEach",
        binding: "n",
        source: {
          kind: "member",
          receiver: { kind: "identifier", name: "chart", range: { start: 0, end: 0 } },
          name: "notes",
          range: { start: 0, end: 0 },
        },
        body: [],
        range: { start: 0, end: 0 },
      },
    ],
  };
  const boundedForEach = executeProgram(manySession, emptyForEach, EMPTY_ENV, {
    limits: { loopIterations: 5 },
  });
  assert.equal(boundedForEach.ok, false);
  assert.equal(boundedForEach.code, "loopLimit");

  // 4) Chunked async mode preempts empty-body loops on AbortSignal and timeoutMs.
  const controller = new AbortController();
  const chunkedPromise = executeProgramAsync(session, nestedFor, EMPTY_ENV, {
    executionMode: "chunked",
    signal: controller.signal,
    limits: { statements: 5_000_000, chunkStatements: 500 },
  });
  setTimeout(() => controller.abort(), 5);
  const aborted = await chunkedPromise;
  assert.equal(aborted.ok, false);
  assert.equal(aborted.code, "cancelled");
});

test("requiresHostExpressionRegistry is receiver-aware and avoids false positives on builtin methods", () => {
  const builtinCountProgram = {
    name: "builtin-count",
    source: "",
    statements: [
      {
        op: "define",
        name: "total",
        value: {
          kind: "method",
          receiver: {
            kind: "member",
            receiver: { kind: "identifier", name: "selection", range: { start: 0, end: 0 } },
            name: "notes",
            range: { start: 0, end: 0 },
          },
          method: "count",
          args: [],
          range: { start: 0, end: 0 },
        },
        range: { start: 0, end: 0 },
      },
    ],
  };
  const compiledBuiltin = compileProgram(builtinCountProgram, EMPTY_ENV);
  assert.equal(compiledBuiltin.canExecute, true);
  assert.equal(requiresHostExpressionRegistry(compiledBuiltin.typedProgram), false);

  const owner = `test.receiver.aware.${Date.now()}`;
  const disposeOtherReceiver = expressionRegistry.register(owner, {
    methods: [
      {
        id: "count-on-events",
        receiver: "events",
        name: "count",
        valueType: "number",
        evaluate: () => 42,
      },
    ],
  });
  try {
    // Registered on `events`, NOT `notes`: `selection.notes.count()` must still run off-thread.
    assert.equal(requiresHostExpressionRegistry(compiledBuiltin.typedProgram), false);
  } finally {
    disposeOtherReceiver();
  }

  const disposeMatchingReceiver = expressionRegistry.register(owner, {
    methods: [
      {
        id: "custom-on-notes",
        receiver: "notes",
        name: "customMetric",
        valueType: "number",
        evaluate: () => 99,
      },
    ],
  });
  try {
    const customEnv = {
      declarations: declarationsFromExpressionRegistry(),
      parameters: new Map(),
    };
    const customProgram = {
      name: "custom-method",
      source: "",
      statements: [
        {
          op: "forEach",
          binding: "n",
          source: {
            kind: "member",
            receiver: { kind: "identifier", name: "selection", range: { start: 0, end: 0 } },
            name: "notes",
            range: { start: 0, end: 0 },
          },
          body: [
            {
              op: "define",
              name: "metric",
              value: {
                kind: "method",
                receiver: { kind: "identifier", name: "n", range: { start: 0, end: 0 } },
                method: "customMetric",
                args: [],
                range: { start: 0, end: 0 },
              },
              range: { start: 0, end: 0 },
            },
          ],
          range: { start: 0, end: 0 },
        },
      ],
    };
    const compiledCustom = compileProgram(customProgram, customEnv);
    assert.equal(compiledCustom.canExecute, true);
    assert.equal(requiresHostExpressionRegistry(compiledCustom.typedProgram), true);
  } finally {
    disposeMatchingReceiver();
  }
});

test("renderPlanPreview supports AbortSignal cancellation and concurrencyKey preemption", async () => {
  const chart = createChart();
  chart.judgeLineList[0].notes.push(createNote(1, [1, 0, 1], 0), createNote(1, [4, 0, 1], 50));
  normalizeChartObjectIds(chart);
  const session = new EditorSession(chart);
  const planned = executeProgram(
    session,
    programFromSteps([
      {
        op: "update",
        object: "notes",
        id: { kind: "entityId", entity: "notes", value: chart.judgeLineList[0].notes[0].id },
        fields: [{ field: "positionX", value: 120 }],
      },
    ]),
    EMPTY_ENV,
  );
  assert.equal(planned.ok, true);

  const preAborted = new AbortController();
  preAborted.abort();
  const immediateCancel = await renderPlanPreview(session.chart, planned.plan, {
    signal: preAborted.signal,
    beats: [
      [1, 0, 1],
      [4, 0, 1],
    ],
    renderFrame: async () => {
      throw new Error("should not render after abort");
    },
  });
  assert.equal(immediateCancel.cancelled, true);
  assert.equal(immediateCancel.frames.length, 0);

  let releaseFirst;
  const firstRenderStarted = new Promise((resolve) => {
    releaseFirst = resolve;
  });
  const firstPromise = renderPlanPreview(session.chart, planned.plan, {
    concurrencyKey: "preview-slot-1",
    beats: [
      [1, 0, 1],
      [4, 0, 1],
    ],
    renderFrame: async (_chart, _req, signal) => {
      releaseFirst();
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 250);
        signal?.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
      });
      return {
        ok: true,
        value: {
          seconds: 0.5,
          beat: [1, 0, 1],
          beatValue: 1,
          width: 320,
          height: 180,
          format: "png",
          mimeType: "image/png",
          quality: 0.92,
          dataUrl: "data:image/png;base64,AAAA",
          byteLength: 3,
          chartFingerprint: "fp",
        },
      };
    },
  });
  await firstRenderStarted;

  const secondPromise = renderPlanPreview(session.chart, planned.plan, {
    concurrencyKey: "preview-slot-1",
    beats: [[4, 0, 1]],
    renderFrame: async () => ({
      ok: true,
      value: {
        seconds: 2,
        beat: [4, 0, 1],
        beatValue: 4,
        width: 320,
        height: 180,
        format: "png",
        mimeType: "image/png",
        quality: 0.92,
        dataUrl: "data:image/png;base64,BBBB",
        byteLength: 3,
        chartFingerprint: "fp2",
      },
    }),
  });

  const [firstResult, secondResult] = await Promise.all([firstPromise, secondPromise]);
  assert.equal(firstResult.cancelled, true);
  assert.equal(secondResult.cancelled, undefined);
  assert.equal(secondResult.frames.length, 1);
  assert.equal(secondResult.frames[0].dataUrl, "data:image/png;base64,BBBB");
});

test("node-worker cleans up on postMessage failure and honors immediate AbortSignal", async () => {
  const chart = createChart();
  normalizeChartObjectIds(chart);
  const session = new EditorSession(chart);
  const compiled = compileProgram({ name: "noop", source: "", statements: [] }, EMPTY_ENV);
  assert.equal(compiled.canExecute, true);
  const snapshot = createExecutionSnapshot(session, compiled.typedProgram);

  const preAborted = new AbortController();
  preAborted.abort();
  const cancelled = await runTypedProgramSnapshotAsync(snapshot, {
    executionMode: "worker",
    signal: preAborted.signal,
  });
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.code, "cancelled");

  // Uncloneable function parameter triggers DataCloneError in worker.postMessage; worker must clean up and fall back to chunked cleanly.
  const badSnapshot = createExecutionSnapshot(session, compiled.typedProgram, {
    params: { uncloneable: () => {} },
  });
  const cloneFallback = await runTypedProgramSnapshotAsync(badSnapshot, {
    executionMode: "worker",
    timeoutMs: 2000,
  });
  assert.equal(cloneFallback.ok, true);
  assert.equal(cloneFallback.execution.backend, "chunked");
});

test("scriptRegistry preserves compiler diagnostic params so error notices interpolate names", async () => {
  const previousLanguage = getLanguage();
  setLanguage("en");
  const chart = createChart();
  normalizeChartObjectIds(chart);
  const session = new EditorSession(chart);

  // 1) executeProgramAsync retains the full Diagnostic (with params) on compile failure.
  const directFail = await executeProgramAsync(
    session,
    {
      name: "broken",
      source: "",
      statements: [
        {
          op: "define",
          name: "x",
          value: { kind: "identifier", name: "missingMysteryVar", range: { start: 0, end: 1 } },
          range: { start: 0, end: 1 },
        },
      ],
    },
    EMPTY_ENV,
  );
  assert.equal(directFail.ok, false);
  assert.equal(directFail.diagnostic?.code, "name.unknown");
  assert.equal(directFail.diagnostic?.params.name, "missingMysteryVar");

  // 2) scriptRegistry.run preserves diagnostic.params when a previously registered method disappears.
  const notices = [];
  const disconnectUi = connectScriptUiHost({
    capabilities: ["notice"],
    notice: (_request, message) => {
      notices.push(message);
    },
  });
  const disconnectSelection = connectSelectionApi({ session: () => session });
  const owner = `test.diag.params.${Date.now()}`;
  const disposeMethod = expressionRegistry.register(owner, {
    methods: [
      {
        id: "temp-vanishing-method",
        receiver: "collection",
        name: "vanishingMetric",
        valueType: "number",
        evaluate: () => 1,
      },
    ],
  });
  const controller = new AbortController();
  const disposeScript = scriptRegistry.register(
    owner,
    {
      id: owner,
      name: "Diagnostic Params Test",
      version: "1.0.0",
      minHostVersion: "1.0.0",
      capabilities: ["chart.read", "selection.read", "ui.notice"],
    },
    {
      id: "vanishing-method-script",
      label: "Vanishing Method Script",
      program: {
        name: "vanishing",
        source: "",
        statements: [
          {
            op: "define",
            name: "m",
            value: {
              kind: "method",
              receiver: {
                kind: "member",
                receiver: { kind: "identifier", name: "selection", range: { start: 0, end: 1 } },
                name: "notes",
                range: { start: 0, end: 1 },
              },
              method: "vanishingMetric",
              args: [],
              range: { start: 0, end: 1 },
            },
            range: { start: 0, end: 1 },
          },
        ],
      },
    },
    controller.signal,
    undefined,
    () => ({}),
  );
  // Remove the Extension method before execution so runtime compilation emits `method.unknown` with params.
  disposeMethod();
  try {
    const outcome = await scriptRegistry.run(`${owner}:vanishing-method-script`, undefined, {
      interactive: false,
    });
    assert.equal(outcome.ok, false);
    assert.ok(notices.length >= 1, "expected formatted error notice");
    assert.ok(
      notices[0].includes("vanishingMetric"),
      `expected interpolated method name, got: ${notices[0]}`,
    );
    assert.equal(notices[0].includes("{method}"), false, `raw placeholder leaked: ${notices[0]}`);
  } finally {
    disposeScript();
    disconnectSelection();
    disconnectUi();
    setLanguage(previousLanguage);
  }
});
