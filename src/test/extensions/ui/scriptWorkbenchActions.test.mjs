/** Checks workbench actions and formula drafts against the real script execution path. */
import assert from "node:assert/strict";
import test from "node:test";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { createChart, createLine } from "../../../core/global/chart/chart.ts";
import { TempoMap } from "../../../core/global/chart/timing/tempo.ts";
import {
  chartActionDraft,
  chartActionStep,
} from "../../../frontend/screens/editor/inspector/scripts/scriptChartActions.ts";
import { parseScriptFormula } from "../../../frontend/screens/editor/inspector/scripts/scriptFormula.ts";
import { planSteps } from "./scriptRun.mjs";
import { compileEditorSteps } from "../../../core/extensions/editorProgram.ts";
import { requiredProgramCapabilities } from "../../../core/extensions/compiler/capabilities.ts";
import { SCRIPT_NODE_REGISTRY } from "../../../core/extensions/scriptNodeRegistry.ts";
import {
  connectorObstacleCount,
  fitFlowContentToViewport,
  positionEditorInViewport,
  viewportShrank,
} from "../../../frontend/screens/editor/inspector/scripts/scriptEditorModel.ts";

test("the object palette exposes single-value edits and CRUD actions without query or numeric for loops", () => {
  const definitions = new Map(SCRIPT_NODE_REGISTRY.map((entry) => [entry.id, entry]));
  for (const id of [
    "create-note",
    "create-event",
    "create-line",
    "update-object",
    "delete-notes",
    "delete-events",
    "delete-lines",
    "edit-metadata",
  ]) {
    assert.ok(definitions.has(id), `missing object action: ${id}`);
  }
  assert.equal(definitions.has("assign-note"), false);
  assert.equal(definitions.has("assign-line"), false);
  assert.equal(definitions.has("assign-event"), false);
  assert.equal(definitions.has("for-loop"), false);
  assert.equal(definitions.has("forEach"), true);
  assert.equal(definitions.has("query-lines"), false);
  assert.equal(definitions.has("query-notes"), false);
  assert.equal(definitions.has("query-events"), false);
});

test("scoped formula drives numeric movement across a tempo change without committing", () => {
  const chart = createChart();
  chart.BPMList.push({ startTime: [2, 0, 1], bpm: 60 });
  const session = new EditorSession(chart);
  const tempo = new TempoMap(session.chart.BPMList);
  const lineId = session.chart.judgeLineList[0].id;
  const input = {
    kind: "move",
    relative: true,
    lineId,
    x: 0,
    y: parseScriptFormula("values[1] * 2 - 5"),
    start: 0.9,
    duration: 0.4,
    easing: 3,
    end: 0,
  };
  const step = chartActionStep(input, tempo);
  assert.equal(chartActionDraft(step, tempo).duration, 0.4);
  assert.deepEqual(chartActionDraft(step, tempo).y, input.y);
  const result = planSteps(session, [
    chartActionStep({ ...input, relative: false, y: 100, start: 0, duration: 0.4 }, tempo),
    { op: "define", name: "values", value: parseScriptFormula("[0, 25, 40]") },
    {
      op: "if",
      condition: { source: "chart", kind: "notes", test: "hasAny" },
      when: parseScriptFormula("values.count() > 2"),
      then: [step],
      else: [],
    },
  ]);
  assert.equal(result.ok, true, result.reason);
  const original = session.chart.judgeLineList[0].eventLayers[0]?.moveYEvents ?? [];
  const events = result.plan.chart.judgeLineList[0].eventLayers[0].moveYEvents;
  const y = events.at(-1);
  assert.deepEqual([y.start, y.end, y.easingType], [100, 145, 3]);
  assert.ok(Math.abs(tempo.seconds(y.endTime) - 1.3) < 1e-6);
  assert.equal(events.length, original.length + 2);
});

test("sampling an event's starting value requires chart read as well as write", () => {
  const session = new EditorSession(createChart());
  const tempo = new TempoMap(session.chart.BPMList);
  const step = chartActionStep(
    {
      kind: "move",
      relative: true,
      lineId: session.chart.judgeLineList[0].id,
      start: 0,
      duration: 0.4,
      x: 0,
      y: 100,
      end: 0,
      easing: 1,
    },
    tempo,
  );
  const compiled = compileEditorSteps([step]);
  assert.ok(compiled.typedProgram);
  assert.deepEqual(
    new Set(requiredProgramCapabilities(compiled.typedProgram).map((entry) => entry.capability)),
    new Set(["chart.read", "chart.write"]),
  );
});

test("judge-line CRUD uses the transaction line surface and keeps updates single-field", () => {
  const session = new EditorSession(createChart());
  const originalLineName = session.chart.judgeLineList[0].Name;
  const created = planSteps(session, [
    {
      op: "create",
      object: "lines",
      binding: "createdLine",
      fields: [{ field: "Name", value: "Added line" }],
    },
  ]);
  assert.equal(created.ok, true, created.reason);
  assert.equal(created.plan.chart.judgeLineList?.at(-1)?.Name, "Added line");

  const updatedAndDeleted = planSteps(session, [
    {
      op: "create",
      object: "lines",
      binding: "createdLine",
      fields: [{ field: "Name", value: "Temporary line" }],
    },
    {
      op: "update",
      object: "lines",
      id: { kind: "identifier", name: "createdLine" },
      fields: [{ field: "Name", value: "Renamed line" }],
    },
    { op: "delete", object: "lines", id: { kind: "identifier", name: "createdLine" } },
  ]);
  assert.equal(updatedAndDeleted.ok, true, updatedAndDeleted.reason);
  assert.equal(updatedAndDeleted.plan.chart.judgeLineList?.length, 1);
  assert.equal(updatedAndDeleted.plan.chart.judgeLineList?.[0]?.Name, originalLineName);
});

test("color and opacity action drafts preserve the event value representation", () => {
  const session = new EditorSession(createChart());
  const tempo = new TempoMap(session.chart.BPMList);
  const base = {
    relative: false,
    lineId: session.chart.judgeLineList[0].id,
    x: 0,
    y: 0,
    start: 0,
    duration: 0.3,
    easing: 1,
  };
  const color = chartActionStep({ ...base, kind: "color", end: "#ff1200" }, tempo);
  const fade = chartActionStep({ ...base, kind: "fade", end: 0 }, tempo);
  const result = planSteps(session, [color, fade]);
  assert.equal(result.ok, true, result.reason);
  const line = result.plan.chart.judgeLineList[0];
  assert.deepEqual(line.extended.colorEvents[0].end, [255, 18, 0]);
  assert.equal(line.eventLayers[0].alphaEvents[0].end, 0);
});

test("number lists participate in loops and reject invalid indexing", () => {
  const session = new EditorSession(createChart());
  const result = planSteps(session, [
    { op: "define", name: "values", value: parseScriptFormula("[1, 2, 3]") },
    {
      op: "forEach",
      binding: "item",
      source: parseScriptFormula("values"),
      steps: [
        {
          op: "if",
          condition: { source: "chart", kind: "notes", test: "hasAny" },
          when: parseScriptFormula("item >= 2"),
          then: [{ op: "notice", message: "item" }],
        },
      ],
    },
  ]);
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual(result.plan.notices, ["item", "item"]);
  const invalid = planSteps(session, [
    { op: "define", name: "value", value: parseScriptFormula("[1][2]") },
  ]);
  assert.equal(invalid.ok, false);
  assert.equal(parseScriptFormula("values[1] *"), null);
});

test("formula functions use the same numeric results in typed programs and the workbench", () => {
  const session = new EditorSession(createChart());
  const draft = parseScriptFormula("clamp(lerp(min(90, 100), max(140, 150), 0.5), 0, 100)");
  assert.ok(draft);
  const planned = planSteps(session, [
    { op: "define", name: "amount", value: draft },
    {
      op: "if",
      condition: { source: "chart", kind: "notes", test: "isEmpty" },
      when: parseScriptFormula("amount === 100 && [5, 8, 13].max() === 13"),
      then: [{ op: "notice", message: "computed" }],
    },
  ]);
  assert.equal(planned.ok, true, planned.reason);
  assert.deepEqual(planned.plan.notices, ["computed"]);
});

test("the connected card stacks in a compact inspector and stays beside its node when wide", () => {
  const surface = { left: 800, top: 300, width: 700, height: 350 };
  const node = { left: 820, top: 320, width: 180, height: 40 };
  const preferred = { x: 232, y: 20, detached: false };
  const compact = { left: 800, top: 300, width: 360, height: 270 };
  assert.deepEqual(positionEditorInViewport(preferred, node, surface, compact, 300, 1), {
    x: 20,
    y: 84,
    detached: false,
  });
  assert.equal(positionEditorInViewport(preferred, node, surface, surface, 300, 1), preferred);
});

test("initial flow framing centers the script and keeps it below the top edge", () => {
  assert.deepEqual(
    fitFlowContentToViewport(
      { left: 0, top: 0, width: 800, height: 500 },
      { left: 0, top: 0, width: 800, height: 500 },
      { left: 0, top: 0, width: 240, height: 320 },
      { x: 0, y: 0, scale: 1 },
    ),
    { x: 280, y: 32, scale: 1 },
  );
});

test("initial flow framing uses the limiting viewport dimension for scale", () => {
  assert.deepEqual(
    fitFlowContentToViewport(
      { left: 0, top: 0, width: 800, height: 500 },
      { left: 0, top: 0, width: 800, height: 500 },
      { left: 0, top: 0, width: 1_200, height: 240 },
      { x: 0, y: 0, scale: 1 },
    ),
    { x: 32, y: 32, scale: 0.6133333333333333 },
  );
});

test("the measured editor card chooses a clear lane around visible steps", () => {
  const surface = { left: 0, top: 0, width: 700, height: 400 };
  const viewport = { left: 0, top: 0, width: 700, height: 400 };
  const node = { left: 100, top: 180, width: 180, height: 40 };
  const positioned = positionEditorInViewport(
    { x: 304, y: 180, detached: false },
    node,
    surface,
    viewport,
    300,
    1,
    120,
    [node, { left: 100, top: 240, width: 220, height: 40 }],
  );
  assert.deepEqual(positioned, { x: 100, y: 36, detached: false });
});

test("editor placement treats a connector crossing as a blocked lane", () => {
  const node = { left: 100, top: 180, width: 120, height: 40 };
  const card = { left: 244, top: 180, width: 180, height: 100 };
  const crossingStep = { left: 226, top: 188, width: 12, height: 24 };

  assert.equal(connectorObstacleCount(node, card, [crossingStep]), 1);
  assert.equal(
    connectorObstacleCount(node, { left: 100, top: 56, width: 180, height: 100 }, [crossingStep]),
    0,
  );
  assert.deepEqual(
    positionEditorInViewport(
      { x: 244, y: 180, detached: false },
      node,
      { left: 0, top: 0, width: 700, height: 400 },
      { left: 0, top: 0, width: 700, height: 400 },
      180,
      1,
      100,
      [crossingStep],
    ),
    { x: 100, y: 244, detached: false },
  );
});

test("editor connector keeps the minimum clearance from nearby steps", () => {
  const node = { left: 100, top: 180, width: 120, height: 40 };
  const card = { left: 244, top: 180, width: 180, height: 100 };
  const nearStep = { left: 226, top: 188, width: 12, height: 24 };

  assert.equal(connectorObstacleCount(node, card, [nearStep]), 1);
});

test("embedded editor placement returns surface coordinates at the active canvas scale", () => {
  const surface = { left: 100, top: 200, width: 1400, height: 800 };
  const viewport = { left: 0, top: 0, width: 900, height: 600 };
  const node = { left: 340, top: 260, width: 160, height: 40 };
  const preferred = { x: 212, y: 30, detached: false };
  const positioned = positionEditorInViewport(preferred, node, surface, viewport, 240, 2, 120, [
    node,
  ]);

  assert.deepEqual(positioned, { x: 120, y: 62, detached: false });
});

test("viewport adaptation only runs while the available surface shrinks", () => {
  const wide = { left: 0, top: 0, width: 700, height: 400 };
  const compact = { left: 0, top: 0, width: 520, height: 320 };
  assert.equal(viewportShrank(null, compact), false);
  assert.equal(viewportShrank(wide, compact), true);
  assert.equal(viewportShrank(compact, wide), false);
  assert.equal(viewportShrank(wide, { ...wide, width: wide.width - 0.25 }), false);
});
