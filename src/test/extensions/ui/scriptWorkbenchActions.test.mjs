/** Checks workbench actions and formula drafts against the real script execution path. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
  connectorObstacleCount,
  fitFlowContentToViewport,
  interpolateCanvasTransform,
  normalizeCanvasWheelDelta,
  positionEditorOnCanvas,
  SCRIPT_FLOW_SCALE_MIN,
  zoomCanvasTransformAtPoint,
} from "../../../frontend/screens/editor/inspector/scripts/scriptEditorModel.ts";
const blockEditorSource = readFileSync(
  new URL(
    "../../../frontend/screens/editor/inspector/scripts/ScriptBlockEditor.tsx",
    import.meta.url,
  ),
  "utf8",
).replace(/\r\n/gu, "\n");

test("flow cards keep a readable minimum scale and reveal disclosure without changing row width", () => {
  assert.equal(SCRIPT_FLOW_SCALE_MIN, 0.65);
  const flowStyles = readFileSync(
    new URL("../../../frontend/screens/editor/inspector/scripts/scriptsFlow.less", import.meta.url),
    "utf8",
  );
  assert.match(
    flowStyles,
    /\.redux-script-scope-disclosure\s*\{[\s\S]*?position:\s*absolute;[\s\S]*?inset-inline-start:\s*calc\(var\(--control-height-compact\) \* -1\);/u,
  );
  assert.match(
    flowStyles,
    /\.redux-script-scope-header-row:hover > \.redux-script-scope-disclosure,[\s\S]*?opacity:\s*1;/u,
  );
  assert.match(
    flowStyles,
    /\.redux-script-scope-header-row::before\s*\{[\s\S]*?inset-inline-start:\s*calc\(var\(--control-height-compact\) \* -1\);[\s\S]*?pointer-events:\s*auto;/u,
  );
  assert.match(
    flowStyles,
    /\.redux-script-scope-disclosure:hover:not\(:disabled\),[\s\S]*?background:\s*var\(--design-fill-hover\);[\s\S]*?border-radius:\s*var\(--radius-control\);/u,
  );
  assert.match(flowStyles, /\.redux-script-collapsible-body\s*\{[\s\S]*?overflow:\s*visible;/u);
  assert.match(
    flowStyles,
    /\.redux-script-collapsible-body\.is-collapsed\s*\{[\s\S]*?overflow:\s*hidden;/u,
  );
});

test("connected editor paths use one direct connector without per-frame obstacle routing", () => {
  assert.match(
    blockEditorSource,
    /editorConnectorPath\(start, end, EMBEDDED_EDITOR_CONNECTOR_BEND\)/u,
  );
  assert.doesNotMatch(blockEditorSource, /connectorObstaclesRef/u);
});

test("dragging a step closes its editor through an exit animation without immediate unmount", () => {
  const editorSource = readFileSync(
    new URL(
      "../../../frontend/screens/editor/inspector/scripts/scriptNodeEditors.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  const styles = readFileSync(
    new URL(
      "../../../frontend/screens/editor/inspector/scripts/scriptsEditor.less",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(
    blockEditorSource,
    /setEditorClosing\(true\);[\s\S]*?setActiveExpressionEditor\(null\);/u,
  );
  assert.doesNotMatch(blockEditorSource, /setDropTarget\(null\);\s*setCurrentStepEditor\(null\);/u);
  assert.match(editorSource, /isClosing\s*=\s*false/u);
  assert.match(editorSource, /event\.animationName === "redux-script-floating-window-exit"/u);
  assert.match(styles, /\.redux-script-editor-card\.is-closing\s*\{[\s\S]*?pointer-events: none;/u);
  assert.match(
    styles,
    /@keyframes redux-script-floating-window-exit[\s\S]*?transform: scale\(0\.96\);/u,
  );
});

test("native drag ghosts use the canvas origin and inherit the canvas scale", () => {
  const flowStyles = readFileSync(
    new URL("../../../frontend/screens/editor/inspector/scripts/scriptsFlow.less", import.meta.url),
    "utf8",
  );
  assert.match(
    flowStyles,
    /\.redux-script-drag-overlay\s*\{[\s\S]*?inset-block-start:\s*0;[\s\S]*?inset-inline-start:\s*0;/u,
  );
  assert.match(
    blockEditorSource,
    /setDragGhostPosition\(\{[\s\S]*?event\.clientX - surfaceRect\.left[\s\S]*?event\.clientY - surfaceRect\.top/u,
  );
  assert.match(
    blockEditorSource,
    /surface\?\.querySelector<HTMLElement>\("\[data-script-drag-ghost\]"\)/u,
  );
});

test("floating connectors resync after primary and secondary enter animations", () => {
  const expressionSource = readFileSync(
    new URL(
      "../../../frontend/screens/editor/inspector/scripts/ExpressionEditor.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(
    blockEditorSource,
    /card\.addEventListener\("animationend",\s*refreshAfterAnimation\)/u,
  );
  assert.match(blockEditorSource, /event\.animationName !== "redux-script-floating-window-enter"/u);
  assert.match(
    expressionSource,
    /popup\?\.addEventListener\("animationend",\s*refreshAfterAnimation\)/u,
  );
  assert.match(expressionSource, /event\.animationName !== "redux-script-floating-window-enter"/u);
});

test("script detail actions use the outer list as their scroll container", () => {
  const layoutStyles = readFileSync(
    new URL(
      "../../../frontend/screens/editor/inspector/scripts/scriptsLayout.less",
      import.meta.url,
    ),
    "utf8",
  );
  const libraryStyles = readFileSync(
    new URL(
      "../../../frontend/screens/editor/inspector/scripts/scriptsLibrary.less",
      import.meta.url,
    ),
    "utf8",
  );
  const panelSource = readFileSync(
    new URL("../../../frontend/screens/editor/inspector/scripts/ScriptsPanel.tsx", import.meta.url),
    "utf8",
  );
  assert.match(panelSource, /redux-script-workbench-list redux-script-workbench-detail-list/u);
  assert.match(
    layoutStyles,
    /\.redux-script-workbench-detail-list\s*\{[\s\S]*?overflow:\s*hidden;/u,
  );
  assert.match(
    libraryStyles,
    /\.redux-script-workbench-detail-list \.redux-script-action-host\s*\{[\s\S]*?overflow-x:\s*hidden;[\s\S]*?overflow-y:\s*auto;/u,
  );
  assert.match(
    layoutStyles,
    /\.redux-script-workbench-detail-list \.redux-script-library-detail-heading\s*\{[\s\S]*?position:\s*static;[\s\S]*?flex:\s*none;/u,
  );
});

test("secondary expression popup keeps wheel events inside its scroll container", () => {
  const popupSource = readFileSync(
    new URL(
      "../../../frontend/screens/editor/inspector/scripts/ScriptEquationEditorModal.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  const expressionSource = readFileSync(
    new URL(
      "../../../frontend/screens/editor/inspector/scripts/ExpressionEditor.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  const editorStyles = readFileSync(
    new URL(
      "../../../frontend/screens/editor/inspector/scripts/scriptsEditor.less",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(popupSource, /onWheel=\{\(event\) => event\.stopPropagation\(\)\}/u);
  assert.match(
    popupSource,
    /redux-script-editor-card-content[\s\S]*?onWheel=\{\(event\) => event\.stopPropagation\(\)\}/u,
  );
  assert.match(popupSource, /popup\.addEventListener\("wheel", onWheel, \{ passive: false \}\)/u);
  assert.match(popupSource, /scroller\.scrollTop \+= event\.deltaY \* unit/u);
  assert.match(expressionSource, /fxDragFrameRef/u);
  assert.match(expressionSource, /window\.requestAnimationFrame\(flushFxDrag\)/u);
  assert.match(expressionSource, /fxWindowRef\.current\.style\.left = `\$\{next\.left\}px`/u);
  assert.match(expressionSource, /fxConnectorPathRef\.current\.setAttribute\("d", nextPath\)/u);
  assert.match(expressionSource, /height: placement\.maxHeight/u);
  assert.match(
    editorStyles,
    /\.reduxScriptExpressionFxWindow\s*\{[\s\S]*?display: flex;[\s\S]*?flex-direction: column;/u,
  );
  assert.match(
    editorStyles,
    /\.reduxScriptExpressionFxBody > \.redux-script-editor-card-content\s*\{[\s\S]*?max-height: 100%;[\s\S]*?overflow-y: auto;/u,
  );
});

test("canvas gestures paint the surface without committing React state every frame", () => {
  const zoomFrame = blockEditorSource.match(
    /const\s+runCanvasZoomFrame\s*=\s*\(timestamp:\s*number\)\s*=>\s*\{[\s\S]*?\n\s*\};/u,
  )?.[0];
  assert.ok(zoomFrame, "the canvas zoom frame must remain an explicit loop");
  assert.match(zoomFrame, /paintCanvasTransform\(flowSurfaceRef\.current, committedTransform\)/u);
  assert.match(zoomFrame, /if \(settled\) \{[\s\S]*?setCanvasTransform\(committedTransform\)/u);
  assert.doesNotMatch(zoomFrame, /setCanvasTransform\(committedTransform\);\s*if \(!settled\)/u);
  assert.match(
    blockEditorSource,
    /canvasZoomTargetRef\.current = nextTransform;\s*paintCanvasTransform\(flowSurfaceRef\.current, nextTransform\)/u,
  );
  assert.match(
    blockEditorSource,
    /editorConnectorPath\(start, end, EMBEDDED_EDITOR_CONNECTOR_BEND\)/u,
  );
  assert.match(blockEditorSource, /let lastGeometryKey: string \| null = null/u);
  const editorStyles = readFileSync(
    new URL(
      "../../../frontend/screens/editor/inspector/scripts/scriptsEditor.less",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(
    editorStyles,
    /\.reduxScriptExpressionFxButton[\s\S]*?display: inline-flex;[\s\S]*?border-radius: var\(--radius-control\);/u,
  );
  assert.match(
    editorStyles,
    /\.reduxScriptExpressionFxButton[\s\S]*?width: var\(--control-height-compact\);[\s\S]*?height: var\(--control-height-compact\);[\s\S]*?min-width: var\(--control-height-compact\);[\s\S]*?padding: 0;[\s\S]*?border: 0;[\s\S]*?background: transparent;/u,
  );
});

test("the object palette exposes single-value edits and CRUD actions without query or numeric for loops", () => {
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
  ]) {
    assert.ok(definitions.has(id), `missing object action: ${id}`);
  }
  assert.equal(definitions.has("update-object"), false);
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
  for (const [id, prefix] of [
    ["create-note", "newNote"],
    ["create-event", "newEvent"],
    ["create-line", "newLine"],
  ]) {
    const step = definitions.get(id)?.create();
    const create = step?.op === "forEach" ? step.steps[0] : step;
    assert.equal(create?.op, "create");
    assert.match(create?.binding ?? "", new RegExp(`^${prefix}[a-z0-9]{5,6}$`, "u"));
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

test("create object bindings are editable in the primary editor and create wrappers render as create nodes", () => {
  const objectEditorSource = readFileSync(
    new URL(
      "../../../frontend/screens/editor/inspector/scripts/scriptObjectOperationEditor.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  const flowBlocksSource = readFileSync(
    new URL(
      "../../../frontend/screens/editor/inspector/scripts/scriptFlowBlocks.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(objectEditorSource, /value=\{step\.binding\}/u);
  assert.match(objectEditorSource, /onChange=\{\(event\) => onChange\(\{ \.\.\.step, binding:/u);
  assert.match(
    flowBlocksSource,
    /step\.op === "forEach" && step\.steps\.length === 1 && step\.steps\[0\]\?\.op === "create"/u,
  );
  assert.match(flowBlocksSource, /<Button[\s\S]*?stepSummary\(createStep/u);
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

test("the connected card keeps its canvas position without viewport clamping", () => {
  const surface = { left: 800, top: 300, width: 700, height: 350 };
  const node = { left: 820, top: 320, width: 180, height: 40 };
  const preferred = { x: 232, y: 20, detached: false };
  assert.deepEqual(positionEditorOnCanvas(preferred, node, surface, 300, 1, 120), preferred);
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
    { x: 10, y: 32, scale: 0.65 },
  );
});

test("canvas wheel deltas normalize pixel, line, and page input", () => {
  assert.equal(normalizeCanvasWheelDelta(12, 0, 800), 12);
  assert.equal(normalizeCanvasWheelDelta(2, 1, 800), 32);
  assert.equal(normalizeCanvasWheelDelta(1, 2, 800), 800);
  assert.equal(normalizeCanvasWheelDelta(Number.NaN, 0, 800), 0);
});

test("canvas zoom keeps the same world point under the mouse", () => {
  const current = { x: 120, y: -40, scale: 1 };
  const pointer = { x: 480, y: 260 };
  const next = zoomCanvasTransformAtPoint(current, pointer, -120);
  const currentWorld = {
    x: (pointer.x - current.x) / current.scale,
    y: (pointer.y - current.y) / current.scale,
  };
  const nextWorld = {
    x: (pointer.x - next.x) / next.scale,
    y: (pointer.y - next.y) / next.scale,
  };

  assert.ok(next.scale > current.scale);
  assert.equal(nextWorld.x, currentWorld.x);
  assert.equal(nextWorld.y, currentWorld.y);
});

test("canvas zoom clamps scale while preserving the mouse anchor", () => {
  const pointer = { x: 300, y: 180 };
  const next = zoomCanvasTransformAtPoint(
    { x: 40, y: 20, scale: 1.7 },
    pointer,
    -10_000,
    0.55,
    1.8,
  );

  assert.equal(next.scale, 1.8);
  assert.equal((pointer.x - next.x) / next.scale, (pointer.x - 40) / 1.7);
  assert.equal((pointer.y - next.y) / next.scale, (pointer.y - 20) / 1.7);
});

test("canvas zoom interpolation moves toward the target without jumping", () => {
  const current = { x: 0, y: 10, scale: 1 };
  const target = { x: 100, y: -30, scale: 1.5 };

  assert.deepEqual(interpolateCanvasTransform(current, target, 0), current);
  assert.deepEqual(interpolateCanvasTransform(current, target, 1), target);
  assert.deepEqual(interpolateCanvasTransform(current, target, 0.5), {
    x: 50,
    y: -10,
    scale: 1.25,
  });
});

test("the measured editor card chooses a clear lane around visible steps", () => {
  const surface = { left: 0, top: 0, width: 700, height: 400 };
  const node = { left: 100, top: 180, width: 180, height: 40 };
  const positioned = positionEditorOnCanvas(
    { x: 304, y: 180, detached: false },
    node,
    surface,
    300,
    1,
    120,
    [node, { left: 100, top: 240, width: 220, height: 40 }],
  );
  assert.deepEqual(positioned, { x: 344, y: 240, detached: false });
});

test("editor placement never covers the source Step when another clear lane exists", () => {
  const viewport = { left: 0, top: 0, width: 374, height: 438 };
  const node = { left: 2.56, top: 122.32, width: 160, height: 26 };
  const nearbySteps = [
    { left: 2.99, top: 328.54, width: 152.53, height: 25 },
    { left: -10.49, top: 346.01, width: 177.81, height: 25 },
    { left: -45.79, top: 312.13, width: 162.52, height: 25 },
    { left: -5.2, top: 299.99, width: 191.85, height: 25 },
    { left: -23.93, top: 397.53, width: 193.04, height: 25 },
    { left: -14.75, top: 322.97, width: 176.57, height: 25 },
    { left: -25.84, top: 178.45, width: 153.53, height: 25 },
    { left: -15.55, top: 184.77, width: 185.36, height: 25 },
  ];
  const positioned = positionEditorOnCanvas(
    { x: node.left + node.width + 24, y: node.top, detached: false },
    node,
    viewport,
    351,
    0.72,
    218,
    nearbySteps,
  );
  const card = {
    left: positioned.x * 0.72,
    top: positioned.y * 0.72,
    width: 351 * 0.72,
    height: 218 * 0.72,
  };
  const overlapsSource =
    card.left < node.left + node.width &&
    card.left + card.width > node.left &&
    card.top < node.top + node.height &&
    card.top + card.height > node.top;
  assert.equal(overlapsSource, false);
});

test("editor placement treats a connector crossing as a blocked lane", () => {
  const node = { left: 100, top: 180, width: 120, height: 40 };
  const card = { left: 244, top: 180, width: 180, height: 100 };
  const crossingStep = { left: 226, top: 188, width: 12, height: 24 };

  assert.equal(connectorObstacleCount(node, card, [crossingStep]), 1);
  assert.equal(
    connectorObstacleCount(node, { left: 100, top: 56, width: 180, height: 100 }, [crossingStep]),
    1,
  );
  assert.deepEqual(
    positionEditorOnCanvas(
      { x: 244, y: 180, detached: false },
      node,
      { left: 0, top: 0, width: 700, height: 400 },
      180,
      1,
      100,
      [crossingStep],
    ),
    { x: 262, y: 188, detached: false },
  );
});

test("editor connector keeps the minimum clearance from nearby steps", () => {
  const node = { left: 100, top: 180, width: 120, height: 40 };
  const card = { left: 244, top: 180, width: 180, height: 100 };
  const nearStep = { left: 226, top: 188, width: 12, height: 24 };

  assert.equal(connectorObstacleCount(node, card, [nearStep]), 1);
});

test("editor placement keeps a visual gap from adjacent steps", () => {
  const node = { left: 100, top: 180, width: 120, height: 40 };
  const adjacent = { left: 304, top: 180, width: 180, height: 100 };
  const positioned = positionEditorOnCanvas(
    { x: 244, y: 180, detached: false },
    node,
    { left: 0, top: 0, width: 700, height: 400 },
    180,
    1,
    100,
    [adjacent],
  );
  const card = { left: positioned.x, top: positioned.y, width: 180, height: 100 };
  const horizontalGap = Math.max(
    adjacent.left - (card.left + card.width),
    card.left - (adjacent.left + adjacent.width),
  );
  const verticalGap = Math.max(
    adjacent.top - (card.top + card.height),
    card.top - (adjacent.top + adjacent.height),
  );
  assert.ok(horizontalGap >= 24 || verticalGap >= 24);
});

test("embedded editor placement returns surface coordinates at the active canvas scale", () => {
  const surface = { left: 100, top: 200, width: 1400, height: 800 };
  const node = { left: 340, top: 260, width: 160, height: 40 };
  const preferred = { x: 224, y: 30, detached: false };
  const positioned = positionEditorOnCanvas(preferred, node, surface, 240, 2, 120, [node]);

  assert.deepEqual(positioned, preferred);
});

test("canvas editor placement may extend past the viewport edge", () => {
  const surface = { left: 0, top: 0, width: 1400, height: 800 };
  const node = { left: 700, top: 100, width: 100, height: 40 };
  const preferred = { x: 824, y: 100, detached: false };
  const positioned = positionEditorOnCanvas(preferred, node, surface, 240, 1, 120, []);

  assert.deepEqual(positioned, preferred);
});
