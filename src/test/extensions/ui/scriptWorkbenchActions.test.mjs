/** Checks workbench actions, formula drafts, and canvas viewport geometry against real behavior. */
import assert from "node:assert/strict";
import test from "node:test";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { createChart } from "../../../core/global/chart/chart.ts";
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
  clampCanvasPan,
  clampEditorViewportPosition,
  connectorObstacleCount,
  deduplicateStepBindings,
  fitFlowContentToViewport,
  insertStepAtTarget,
  interpolateCanvasTransform,
  normalizeCanvasWheelDelta,
  positionEditorInViewport,
  positionEditorOnCanvas,
  SCRIPT_FLOW_SCALE_MIN,
  zoomCanvasTransformAtPoint,
} from "../../../frontend/screens/editor/inspector/scripts/scriptEditorModel.ts";

test("flow viewport supports overview zoom down to 0.35 and clamps runaway panning", () => {
  assert.equal(SCRIPT_FLOW_SCALE_MIN, 0.35);
  const clamped = clampCanvasPan(
    { x: -10_000, y: 10_000, scale: 1 },
    { width: 800, height: 500 },
    { left: 0, top: 0, width: 320, height: 420 },
  );
  assert.ok(clamped.x > -10_000 && clamped.x < 800);
  assert.ok(clamped.y < 10_000 && clamped.y > -500);
});

test("the object palette exposes CRUD actions plus define, for-loop, and standalone assign", () => {
  const definitions = new Map(SCRIPT_NODE_REGISTRY.map((entry) => [entry.id, entry]));
  for (const id of [
    "create-note",
    "create-event",
    "create-line",
    "update-note",
    "update-event",
    "update-line",
    "delete-notes",
    "delete-events",
    "delete-lines",
    "edit-metadata",
    "define-variable",
    "set-variable",
    "assign-field",
    "for-loop",
    "forEach",
    "while-loop",
  ]) {
    assert.ok(definitions.has(id), `missing script action: ${id}`);
  }
  for (const [id, object] of [
    ["update-note", "notes"],
    ["update-event", "events"],
    ["update-line", "lines"],
  ]) {
    const step = definitions.get(id)?.create();
    assert.equal(step?.op, "forEach");
    assert.equal(step?.steps[0]?.op, "assign");
    assert.equal(
      step?.steps[0]?.target?.receiver?.name,
      object === "notes" ? "note" : object === "events" ? "event" : "line",
    );
  }
  for (const [id, expectedBinding] of [
    ["create-note", "newNote"],
    ["create-event", "newEvent"],
    ["create-line", "newLine"],
  ]) {
    const step = definitions.get(id)?.create();
    const create = step?.op === "forEach" ? step.steps[0] : step;
    assert.equal(create?.op, "create");
    assert.equal(create?.binding, expectedBinding);
  }
  // Inserting multiple create actions deduplicates bindings cleanly without random suffixes.
  const idMap = new WeakMap();
  let nextId = 0;
  const idForStep = (step) => {
    let existing = idMap.get(step);
    if (!existing) {
      existing = `step-${nextId++}`;
      idMap.set(step, existing);
    }
    return existing;
  };
  let programSteps = [];
  const firstLine = definitions.get("create-line").create();
  const secondLine = definitions.get("create-line").create();
  const thirdLine = definitions.get("create-line").create();
  programSteps = insertStepAtTarget(
    programSteps,
    { listOwner: null, branch: "root", index: 0 },
    firstLine,
    idForStep,
  );
  programSteps = insertStepAtTarget(
    programSteps,
    { listOwner: null, branch: "root", index: 1 },
    secondLine,
    idForStep,
  );
  programSteps = insertStepAtTarget(
    programSteps,
    { listOwner: null, branch: "root", index: 2 },
    thirdLine,
    idForStep,
  );
  assert.deepEqual(
    programSteps.map((step) => step.binding),
    ["newLine", "newLine_2", "newLine_3"],
  );
  const compiledLines = compileEditorSteps(programSteps);
  assert.equal(compiledLines.diagnostics.length, 0);
  const dedupedNote = deduplicateStepBindings(
    [definitions.get("create-note").create()],
    definitions.get("create-note").create(),
  );
  assert.equal(dedupedNote.steps[0].binding, "newNote_2");
  const forLoop = definitions.get("for-loop")?.create();
  assert.equal(forLoop?.op, "for");
  const defineStep = definitions.get("define-variable")?.create();
  assert.equal(defineStep?.op, "define");
  const assignStep = definitions.get("assign-field")?.create();
  assert.equal(assignStep?.op, "assign");
});

test("modify actions use the same field-assignment node as the existing write blocks", () => {
  const definitions = new Map(SCRIPT_NODE_REGISTRY.map((entry) => [entry.id, entry]));
  for (const [id, object, field, value] of [
    ["update-note", "notes", "positionX", 0],
    ["update-event", "events", "startTime", [0, 0, 1]],
    ["update-line", "lines", "Name", ""],
  ]) {
    const step = definitions.get(id)?.create();
    const assignment = step?.steps?.[0];
    assert.equal(assignment?.op, "assign");
    assert.equal(
      assignment?.target?.receiver?.name,
      object === "notes" ? "note" : object === "events" ? "event" : "line",
    );
    assert.equal(assignment?.target?.name, field);
    assert.deepEqual(assignment?.value, value);
  }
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

test("judge-line CRUD uses the transaction line surface and supports create/update/delete", () => {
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

test("screen-space editor placement clamps cards inside narrow and high-DPI viewports", () => {
  const viewport = { left: 0, top: 0, width: 400, height: 350 };
  const node = { left: 260, top: 280, width: 120, height: 36 };
  const placed = positionEditorInViewport(node, viewport, 360, 260);
  assert.ok(placed.x >= 8);
  assert.ok(placed.x + 360 <= viewport.width - 8 || placed.x === 8);
  assert.ok(placed.y >= 8);
  assert.ok(placed.y + 260 <= viewport.height - 8);

  const clamped = clampEditorViewportPosition(
    { x: 900, y: 900, detached: true },
    viewport,
    300,
    200,
    12,
  );
  assert.ok(clamped.x <= viewport.width - 300 - 12);
  assert.ok(clamped.y <= viewport.height - 200 - 12);
});

test("initial flow framing centers the script and scales wide scripts to fit", () => {
  assert.deepEqual(
    fitFlowContentToViewport(
      { left: 0, top: 0, width: 800, height: 500 },
      { left: 0, top: 0, width: 800, height: 500 },
      { left: 0, top: 0, width: 240, height: 320 },
      { x: 0, y: 0, scale: 1 },
    ),
    { x: 280, y: 32, scale: 1 },
  );
  const wide = fitFlowContentToViewport(
    { left: 0, top: 0, width: 800, height: 500 },
    { left: 0, top: 0, width: 800, height: 500 },
    { left: 0, top: 0, width: 1_200, height: 240 },
    { x: 0, y: 0, scale: 1 },
  );
  assert.ok(wide.scale >= SCRIPT_FLOW_SCALE_MIN && wide.scale < 0.65);
  assert.equal(wide.x, 32);
  assert.equal(wide.y, 32);
});

test("canvas wheel deltas and pointer-anchored zoom behave consistently", () => {
  assert.equal(normalizeCanvasWheelDelta(12, 0, 800), 12);
  assert.equal(normalizeCanvasWheelDelta(2, 1, 800), 32);
  assert.equal(normalizeCanvasWheelDelta(1, 2, 800), 800);
  assert.equal(normalizeCanvasWheelDelta(Number.NaN, 0, 800), 0);

  const current = { x: 120, y: -40, scale: 1 };
  const pointer = { x: 480, y: 260 };
  const next = zoomCanvasTransformAtPoint(current, pointer, -120);
  assert.ok(next.scale > current.scale);
  assert.equal((pointer.x - next.x) / next.scale, (pointer.x - current.x) / current.scale);
  assert.equal((pointer.y - next.y) / next.scale, (pointer.y - current.y) / current.scale);

  const clamped = zoomCanvasTransformAtPoint(
    { x: 40, y: 20, scale: 1.7 },
    { x: 300, y: 180 },
    -10_000,
    0.55,
    1.8,
  );
  assert.equal(clamped.scale, 1.8);

  assert.deepEqual(
    interpolateCanvasTransform({ x: 0, y: 10, scale: 1 }, { x: 100, y: -30, scale: 1.5 }, 0.5),
    { x: 50, y: -10, scale: 1.25 },
  );
});

test("canvas editor placement avoids covering the source step and scores crossing lanes", () => {
  const surface = { left: 0, top: 0, width: 700, height: 400 };
  const node = { left: 100, top: 180, width: 120, height: 40 };
  const card = { left: 244, top: 180, width: 180, height: 100 };
  const crossingStep = { left: 226, top: 188, width: 12, height: 24 };

  assert.equal(connectorObstacleCount(node, card, [crossingStep]), 1);
  // When the card is directly above the node, the nearest-edge connector exits the top edge
  // instead of doubling back through the crossing step on the right.
  assert.equal(
    connectorObstacleCount(node, { left: 100, top: 56, width: 180, height: 100 }, [crossingStep]),
    0,
  );

  const positioned = positionEditorOnCanvas(
    { x: 244, y: 180, detached: false },
    node,
    surface,
    180,
    1,
    100,
    [crossingStep],
  );
  assert.ok(positioned.x !== 244 || positioned.y !== 180);
});
