/**
 * Real-chart execution regressions for `builtin.official` declarative scripts
 * (`mirror-mid`, `mirror-y`, `to-hold`, `to-tap`, `to-flick`, `to-drag`).
 *
 * Compiles and executes the shipped `manifest.json` step definitions against
 * real `EditorSession` charts to verify SE-BI-02 and SE-BI-03 semantics.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { EditorSession } from "../../../core/edit/session/session.ts";
import {
  createChart,
  createEvent,
  createLine,
  createNote,
  normalizeChartObjectIds,
} from "../../../core/global/chart/chart.ts";
import { programFromSteps } from "../../../core/extensions/stepProgram.ts";
import { compileProgram, runProgram } from "../../../core/extensions/compiler/index.ts";

const BUILTIN_ROOT = new URL("../../../assets/extensions/builtin.official/", import.meta.url);
const BUILTIN_MANIFEST = JSON.parse(
  fs.readFileSync(new URL("manifest.json", BUILTIN_ROOT), "utf8"),
);

const EMPTY_ENV = {
  declarations: { properties: [], methods: [] },
  parameters: new Map(),
};

/** Find one official built-in script entry by id. */
function officialScript(id) {
  const entry = BUILTIN_MANIFEST.scripts.find((script) => script.id === id);
  assert.ok(entry, `Missing official script: ${id}`);
  return entry;
}

/** Compile and run one official built-in step list against `session`. */
function runOfficialSteps(session, steps) {
  const program = programFromSteps(steps);
  const compiled = compileProgram(program, EMPTY_ENV);
  assert.equal(
    compiled.canExecute,
    true,
    `Expected clean compile, got diagnostics: ${JSON.stringify(compiled.diagnostics)}`,
  );
  const result = runProgram(session, program, EMPTY_ENV, { params: {} });
  assert.equal(
    result.ok,
    true,
    `Expected clean run, got failure: ${result.ok ? "" : result.reason}`,
  );
  return result;
}

/** Create an empty standard event layer with all five tracks initialized. */
function emptyEventLayer() {
  return {
    moveXEvents: [],
    moveYEvents: [],
    rotateEvents: [],
    alphaEvents: [],
    speedEvents: [],
  };
}

test("SE-BI-02: official builtin `mirror-mid` snapshots min/max before mutating notes (no midpoint collapse)", () => {
  const chart = createChart();
  chart.judgeLineList[0].notes.push(
    createNote(1, [1, 0, 1], -200),
    createNote(1, [2, 0, 1], 0),
    createNote(1, [3, 0, 1], 100),
  );
  normalizeChartObjectIds(chart);
  const session = new EditorSession(chart);
  session.selection = new Set([0, 1, 2]);

  runOfficialSteps(session, officialScript("mirror-mid").steps);

  assert.deepEqual(
    session.chart.judgeLineList[0].notes.map((note) => note.positionX),
    [100, -100, -200],
  );
});

test("SE-BI-02: official builtin `mirror-y` flips notes and Layer 0..3 moveXEvents only, sparing Y/alpha/speed/color/text events", () => {
  const chart = createChart();
  const mainLine = chart.judgeLineList[0];
  mainLine.eventLayers = [
    emptyEventLayer(),
    emptyEventLayer(),
    emptyEventLayer(),
    emptyEventLayer(),
  ];
  mainLine.eventLayers[0].moveXEvents = [createEvent(-120, 120, [0, 0, 1], [2, 0, 1])];
  mainLine.eventLayers[0].moveYEvents = [createEvent(-240, -240, [0, 0, 1], [2, 0, 1])];
  mainLine.eventLayers[0].alphaEvents = [createEvent(255, 255, [0, 0, 1], [2, 0, 1])];
  mainLine.eventLayers[0].speedEvents = [createEvent(10, 10, [0, 0, 1], [4, 0, 1])];
  mainLine.eventLayers[1].moveXEvents = [createEvent(40, -40, [1, 0, 1], [3, 0, 1])];
  mainLine.eventLayers[2].moveXEvents = [createEvent(-80, 80, [2, 0, 1], [4, 0, 1])];
  mainLine.eventLayers[3].moveXEvents = [createEvent(25, -25, [3, 0, 1], [5, 0, 1])];
  mainLine.eventLayers[3].moveYEvents = [createEvent(90, 180, [3, 0, 1], [5, 0, 1])];
  mainLine.extended = {
    colorEvents: [createEvent([255, 128, 64], [64, 128, 255], [0, 0, 1], [4, 0, 1])],
    textEvents: [createEvent("INTRO", "DROP", [0, 0, 1], [2, 0, 1])],
  };
  mainLine.notes.push(createNote(1, [1, 0, 1], 135));
  normalizeChartObjectIds(chart);

  const session = new EditorSession(chart);
  session.eventLayer = 0;
  session.selection = new Set([0]);
  session.eventSelection = new Set([
    "moveXEvents:0",
    "moveYEvents:0",
    "alphaEvents:0",
    "speedEvents:0",
    "colorEvents:0",
    "textEvents:0",
  ]);
  runOfficialSteps(session, officialScript("mirror-y").steps);

  session.selection = new Set();
  for (const layerIndex of [1, 2, 3]) {
    session.eventLayer = layerIndex;
    session.eventSelection = new Set(
      layerIndex === 3 ? ["moveXEvents:0", "moveYEvents:0"] : ["moveXEvents:0"],
    );
    runOfficialSteps(session, officialScript("mirror-y").steps);
  }

  const line = session.chart.judgeLineList[0];
  assert.equal(line.notes[0].positionX, -135);
  assert.equal(line.eventLayers[0].moveXEvents[0].start, 120);
  assert.equal(line.eventLayers[0].moveXEvents[0].end, -120);
  assert.equal(line.eventLayers[1].moveXEvents[0].start, -40);
  assert.equal(line.eventLayers[1].moveXEvents[0].end, 40);
  assert.equal(line.eventLayers[2].moveXEvents[0].start, 80);
  assert.equal(line.eventLayers[2].moveXEvents[0].end, -80);
  assert.equal(line.eventLayers[3].moveXEvents[0].start, -25);
  assert.equal(line.eventLayers[3].moveXEvents[0].end, 25);

  // Non-X events stay 100% intact.
  assert.equal(line.eventLayers[0].moveYEvents[0].start, -240);
  assert.equal(line.eventLayers[0].alphaEvents[0].start, 255);
  assert.equal(line.eventLayers[0].speedEvents[0].start, 10);
  assert.equal(line.eventLayers[3].moveYEvents[0].start, 90);
  assert.deepEqual(line.extended.colorEvents[0].start, [255, 128, 64]);
  assert.equal(line.extended.textEvents[0].start, "INTRO");
});

test("SE-BI-03: official builtins `to-hold` and `to-tap`/`to-flick`/`to-drag` use chart.division, clean endTime, and normalize back-side above", () => {
  const chart = createChart();
  for (let i = 1; i < 12; i += 1) {
    chart.judgeLineList.push(createLine(`Line ${i}`));
  }
  const frontTap = createNote(1, [2, 0, 1], 0);
  const backTap = createNote(1, [3, 0, 1], 100);
  backTap.above = 2;
  chart.judgeLineList[0].notes.push(frontTap, backTap);
  normalizeChartObjectIds(chart);
  const session = new EditorSession(chart);
  session.division = 4;
  session.selection = new Set([0, 1]);

  // Convert Tap -> Hold: duration must follow session.division (1/4), NOT lineCount (1/12).
  runOfficialSteps(session, officialScript("to-hold").steps);
  assert.equal(session.chart.judgeLineList[0].notes[0].type, 2);
  assert.deepEqual(session.chart.judgeLineList[0].notes[0].endTime, [2, 1, 4]);
  assert.equal(session.chart.judgeLineList[0].notes[0].above, 1);
  assert.equal(session.chart.judgeLineList[0].notes[1].type, 2);
  assert.deepEqual(session.chart.judgeLineList[0].notes[1].endTime, [3, 1, 4]);
  assert.equal(session.chart.judgeLineList[0].notes[1].above, 0);

  // Convert Hold -> Tap: resets endTime to startTime and converts Hold back-side above 0 -> 2.
  session.selection = new Set([0, 1]);
  runOfficialSteps(session, officialScript("to-tap").steps);
  assert.equal(session.chart.judgeLineList[0].notes[0].type, 1);
  assert.deepEqual(session.chart.judgeLineList[0].notes[0].endTime, [2, 0, 1]);
  assert.equal(session.chart.judgeLineList[0].notes[0].above, 1);
  assert.equal(session.chart.judgeLineList[0].notes[1].type, 1);
  assert.deepEqual(session.chart.judgeLineList[0].notes[1].endTime, [3, 0, 1]);
  assert.equal(session.chart.judgeLineList[0].notes[1].above, 2);

  // Also verify `to-flick` and `to-drag` reset endTime from a long Hold.
  session.selection = new Set([0]);
  runOfficialSteps(session, officialScript("to-hold").steps);
  session.selection = new Set([0]);
  runOfficialSteps(session, officialScript("to-flick").steps);
  assert.equal(session.chart.judgeLineList[0].notes[0].type, 3);
  assert.deepEqual(session.chart.judgeLineList[0].notes[0].endTime, [2, 0, 1]);

  session.selection = new Set([0]);
  runOfficialSteps(session, officialScript("to-hold").steps);
  session.selection = new Set([0]);
  runOfficialSteps(session, officialScript("to-drag").steps);
  assert.equal(session.chart.judgeLineList[0].notes[0].type, 4);
  assert.deepEqual(session.chart.judgeLineList[0].notes[0].endTime, [2, 0, 1]);

  // Existing Hold notes must retain their existing endTime when `to-hold` runs again.
  const holdChart = createChart();
  const existingHold = createNote(2, [2, 0, 1], 0);
  existingHold.endTime = [6, 0, 1];
  const plainTap = createNote(1, [4, 0, 1], 50);
  holdChart.judgeLineList[0].notes.push(existingHold, plainTap);
  normalizeChartObjectIds(holdChart);
  const holdSession = new EditorSession(holdChart);
  holdSession.division = 4;
  holdSession.selection = new Set([0, 1]);
  runOfficialSteps(holdSession, officialScript("to-hold").steps);
  assert.equal(holdSession.chart.judgeLineList[0].notes[0].type, 2);
  assert.deepEqual(holdSession.chart.judgeLineList[0].notes[0].endTime, [6, 0, 1]);
  assert.equal(holdSession.chart.judgeLineList[0].notes[1].type, 2);
  assert.deepEqual(holdSession.chart.judgeLineList[0].notes[1].endTime, [4, 1, 4]);
});
