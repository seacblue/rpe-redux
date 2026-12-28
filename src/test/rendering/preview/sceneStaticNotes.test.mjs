/**
 * Verifies zero-speed scene sampling: visible-time ordering, Hold cap hiding,
 * and the line-motion trail that keeps zero-length Hold bodies continuous.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  createChart,
  createEvent,
  createLine,
  createNote,
} from "../../../core/global/chart/chart.ts";
import { NOISE_LINE_FIELD } from "../../../core/global/chart/noise/noiseLineSettings.ts";
import { LineRuntime, SceneRuntime } from "../../../core/global/chart/runtime/scene.ts";
import { NoteVisibilityDirectory } from "../../../core/global/chart/runtime/noteVisibility.ts";
import { fromNumber } from "../../../core/global/chart/timing/beat.ts";
import { TempoMap } from "../../../core/global/chart/timing/tempo.ts";

test("static notes are queried by visible time and keep author order", () => {
  const chart = createChart();
  const line = chart.judgeLineList[0];
  const future = createNote(1, 20, 0);
  const active = createNote(2, 9, 0, 11);
  const expired = createNote(2, 0, 0, 1);
  const nearFuture = createNote(1, 12, 0);
  future.speed = 0;
  future.visibleTime = 1;
  active.speed = 0;
  nearFuture.speed = 0;
  nearFuture.visibleTime = 2;
  expired.speed = 0;
  line.notes = [future, active, expired, nearFuture];

  const tempo = new TempoMap(chart.BPMList);
  const scene = new SceneRuntime();
  scene.compile(chart, tempo);
  const seconds = tempo.seconds(10) + 0.1;
  const state = scene.sample(seconds)[0];
  const visible = scene.lines[0].visibleNotes(seconds, state, 1000);

  assert.deepEqual(
    visible.map((entry) => entry.noteIndex),
    [1, 3],
    "only the visible static notes are returned, in their authored order",
  );
});

test("a line without motion or speed events exposes the static-state fast path", () => {
  const chart = createChart();
  chart.judgeLineList[0].eventLayers = [{}];
  const tempo = new TempoMap(chart.BPMList);
  const scene = new SceneRuntime();
  scene.compile(chart, tempo);

  assert.equal(scene.lines[0].staticState, true);
  assert.equal(scene.allStatesStatic, true);
  assert.deepEqual(scene.sample(0)[0], scene.sample(10)[0]);
});

test("note-only controls keep the line state static during playback", () => {
  const chart = createChart();
  chart.judgeLineList[0].eventLayers = [{}];
  chart.judgeLineList[0].posControl = [
    { x: 0, y: 1 },
    { x: 100, y: 0.5 },
  ];
  const tempo = new TempoMap(chart.BPMList);
  const scene = new SceneRuntime();
  scene.compile(chart, tempo);

  assert.equal(scene.lines[0].staticState, true);
  const first = scene.sampleInto(0, []);
  const second = scene.sampleInto(10, []);
  assert.strictEqual(second[0], first[0]);
});

test("flat endpoint events fold into the static line path", () => {
  const chart = createChart();
  // Every channel is a flat constant, and the geometric ones are deliberately away
  // from their neutral value so the folded offsets have to survive the static path.
  chart.judgeLineList[0].eventLayers[0] = {
    moveXEvents: [createEvent(40, 40, 0, 100000)],
    moveYEvents: [createEvent(-30, -30, 0, 100000)],
    rotateEvents: [createEvent(15, 15, 0, 100000)],
    alphaEvents: [createEvent(200, 200, 0, 100000)],
    scaleXEvents: [createEvent(1, 1, 0, 100000)],
    scaleYEvents: [createEvent(1.2, 1.2, 0, 100000)],
  };
  const tempo = new TempoMap(chart.BPMList);
  const scene = new SceneRuntime();
  scene.compile(chart, tempo);

  assert.equal(scene.lines[0].staticState, true);
  assert.equal(scene.allStatesStatic, true);
  assert.deepEqual(scene.sample(0)[0], scene.sample(120)[0]);
  const state = scene.sampleInto(0, [])[0];
  assert.equal(state.x, 40);
  assert.equal(state.y, -30);
  assert.equal(state.rotation, 15);
  assert.equal(state.alpha, 200);
  assert.equal(state.scaleX, 1);
  assert.equal(state.scaleY, 1.2);
});

test("mixed step and continuous channels preserve both contributions", () => {
  const chart = createChart();
  chart.judgeLineList[0].eventLayers = [
    { moveXEvents: [createEvent(5, 5, 0, 10)] },
    { moveXEvents: [createEvent(0, 10, 10, 20)] },
  ];
  const tempo = new TempoMap(chart.BPMList);
  const scene = new SceneRuntime();
  scene.compile(chart, tempo);

  const sampleAtBeat = (beat) => scene.sampleInto(tempo.seconds(beat), [])[0].x;
  // The flat layer folds into an offset of 5; the ramping layer owns the prefix
  // before its start, so half a span to the left of beat 10 reads -5.
  assert.equal(sampleAtBeat(5), 0);
  assert.equal(sampleAtBeat(15), 10);
  assert.equal(sampleAtBeat(25), 15);
  assert.equal(sampleAtBeat(5), 0, "backward seeks reset the step contribution exactly");
});

test("equal endpoint events use the normal event cursor path", () => {
  const chart = createChart();
  chart.judgeLineList[0].eventLayers = [
    {
      moveYEvents: [createEvent(3, 3, 0, 4), createEvent(7, 7, 4, 8)],
    },
  ];
  const tempo = new TempoMap(chart.BPMList);
  const scene = new SceneRuntime();
  scene.compile(chart, tempo);
  const sampleAtBeat = (beat) => scene.sampleInto(tempo.seconds(beat), [])[0].y;
  assert.equal(sampleAtBeat(1), 3);
  assert.equal(sampleAtBeat(4), 7);
  assert.equal(sampleAtBeat(7), 7);
});

test("static-floor visibility reuses the spatial candidate query", () => {
  const chart = createChart();
  chart.judgeLineList[0].eventLayers[0].speedEvents = [];
  chart.judgeLineList[0].notes = [createNote(1, 0, 0), createNote(1, 2, 0)];
  const tempo = new TempoMap(chart.BPMList);
  const scene = new SceneRuntime();
  scene.compile(chart, tempo);
  const line = scene.lines[0];
  const state = scene.sample(0)[0];
  const originalQuery = line.visibility.query.bind(line.visibility);
  let queryCalls = 0;
  line.visibility.query = (...args) => {
    queryCalls += 1;
    return originalQuery(...args);
  };

  line.visibleNotes(0, state, 1000, []);
  line.visibleNotes(0.1, state, 1000, []);
  assert.equal(queryCalls, 1);
});

test("visual-only note edits reuse the compiled visibility directory", () => {
  const chart = createChart();
  const note = createNote(1, 0, 4);
  chart.judgeLineList[0].notes = [note];
  const tempo = new TempoMap(chart.BPMList);
  const scene = new SceneRuntime();
  scene.compile(chart, tempo);
  const before = scene.lines[0];
  const beforeVisibility = before.visibility;

  const changedNote = { ...note, positionX: 123 };
  const next = {
    ...chart,
    judgeLineList: [{ ...chart.judgeLineList[0], notes: [changedNote] }],
  };
  scene.compile(
    next,
    tempo,
    undefined,
    [0],
    [
      {
        lineIndex: 0,
        noteIndexes: [0],
        kind: "visual",
        overlapChanged: true,
      },
    ],
  );
  const after = scene.lines[0];
  const state = scene.sample(0)[0];

  assert.strictEqual(after.visibility, beforeVisibility);
  assert.strictEqual(after.notes[0].note, changedNote);
  assert.equal(after.noteState(after.notes[0], state, 0).x, 123);
});

test("retained sample storage skips static line evaluation on later frames", () => {
  const chart = createChart();
  chart.judgeLineList[0].eventLayers = [{}];
  const tempo = new TempoMap(chart.BPMList);
  const scene = new SceneRuntime();
  scene.compile(chart, tempo);
  const line = scene.lines[0];
  const originalState = line.state.bind(line);
  let stateCalls = 0;
  line.state = (...args) => {
    stateCalls += 1;
    return originalState(...args);
  };

  const first = scene.sampleInto(0, []);
  scene.sampleInto(1, first);

  assert.equal(stateCalls, 1);
});

test("repeated samplers do not reapply a parent transform", () => {
  const chart = createChart();
  const parent = chart.judgeLineList[0];
  parent.eventLayers[0].moveXEvents = [createEvent(100, 0, 0, 10)];
  const child = createLine("Child");
  child.father = 0;
  chart.judgeLineList.push(child);

  const tempo = new TempoMap(chart.BPMList);
  const scene = new SceneRuntime();
  scene.compile(chart, tempo);
  const seconds = tempo.seconds(5);
  const first = scene.sampler(seconds)(1);
  const repeated = scene.sampler(seconds)(1);

  assert.deepEqual(repeated, first);
});

test("parent sampling reuses static local state across playback times", () => {
  const chart = createChart();
  chart.judgeLineList[0].eventLayers = [{}];
  const child = createLine("Child");
  child.father = 0;
  child.eventLayers = [{}];
  chart.judgeLineList.push(child);
  const tempo = new TempoMap(chart.BPMList);
  const scene = new SceneRuntime();
  scene.compile(chart, tempo);
  const parent = scene.lines[0];
  const originalState = parent.state.bind(parent);
  let stateCalls = 0;
  parent.state = (...args) => {
    stateCalls += 1;
    return originalState(...args);
  };

  const first = scene.sampleInto(0, []);
  const second = scene.sampleInto(1, first);
  const expected = scene.sampler(1)(1);
  assert.equal(stateCalls, 1);
  assert.equal(scene.allStatesStatic, true);
  assert.deepEqual(second[1], expected);
});

test("incremental scene recompiles retain untouched dynamic local states", () => {
  const chart = createChart();
  const changed = chart.judgeLineList[0];
  const retained = createLine("Retained");
  retained.father = 0;
  retained.eventLayers[0].moveXEvents = [createEvent(100, 0, 0, 8)];
  chart.judgeLineList.push(retained);
  const tempo = new TempoMap(chart.BPMList);
  const scene = new SceneRuntime();
  scene.compile(chart, tempo);
  const before = scene.sampleInto(1, []);

  const nextChanged = { ...changed, name: "Changed" };
  const next = { ...chart, judgeLineList: [nextChanged, retained] };
  scene.compile(next, tempo, undefined, [0]);
  const after = scene.sampleInto(2, []);

  assert.strictEqual(
    after[1],
    before[1],
    "an untouched dynamic line keeps its reusable state object after a patched compile",
  );
});

test("topological parent sampling matches the defensive sampler", () => {
  const chart = createChart();
  chart.judgeLineList = Array.from({ length: 32 }, (_, index) => {
    const line = createLine(`Parent-${index}`);
    line.eventLayers[0] = {};
    if (index > 0) {
      line.father = Math.floor(index / 2);
    }
    if (index % 5 === 0) {
      line.eventLayers[0].moveXEvents = [createEvent(index + 1, 0, 0, 8)];
      line.eventLayers[0].rotateEvents = [createEvent(index * 2, 0, 0, 8)];
    }
    return line;
  });
  const tempo = new TempoMap(chart.BPMList);
  const scene = new SceneRuntime();
  scene.compile(chart, tempo);

  for (const seconds of [0, 0.25, 1, 2.5, 5]) {
    const actual = scene.sampleInto(seconds, []);
    const sample = scene.sampler(seconds);
    const expected = actual.map((_, index) => sample(index));
    assert.deepEqual(actual, expected, `parent state mismatch at ${seconds}s`);
  }
});

test("visible-note queries can split Holds without a second scan", () => {
  const chart = createChart();
  const line = chart.judgeLineList[0];
  line.notes = [createNote(1, 0, 0), createNote(2, 0, 0, 1)];

  const tempo = new TempoMap(chart.BPMList);
  const scene = new SceneRuntime();
  scene.compile(chart, tempo);
  const notes = [];
  const holds = [];
  const state = scene.sample(0)[0];
  scene.lines[0].visibleNotes(0, state, 1000, notes, holds);

  assert.deepEqual(
    notes.map((entry) => entry.noteIndex),
    [0],
  );
  assert.deepEqual(
    holds.map((entry) => entry.noteIndex),
    [1],
  );
});

test("ordinary notes keep their base state on the simple note fast path", () => {
  const chart = createChart();
  const note = createNote(1, 0, 120);
  note.speed = 0.75;
  note.size = 0.8;
  note.alpha = 128;
  chart.judgeLineList[0].notes = [note];

  const tempo = new TempoMap(chart.BPMList);
  const scene = new SceneRuntime();
  scene.compile(chart, tempo);
  const entry = scene.lines[0].notes[0];
  const sampled = scene.lines[0].noteState(entry, scene.sample(0)[0], 0);

  assert.deepEqual(sampled, {
    x: 120,
    y: 0,
    tail: 0,
    size: 0.8,
    alpha: 128 / 255,
    skew: 0,
    showHead: true,
  });
});

test("yControl lines use the time index instead of scanning every note", () => {
  const chart = createChart();
  const line = chart.judgeLineList[0];
  line.yControl = [
    { x: 0, y: 1 },
    { x: 1, y: 0.5 },
  ];
  const future = createNote(1, 20, 0);
  const active = createNote(2, 9, 0, 11);
  const expired = createNote(2, 0, 0, 1);
  const nearFuture = createNote(1, 12, 0);
  future.visibleTime = 1;
  nearFuture.visibleTime = 2;
  line.notes = [future, active, expired, nearFuture];

  const tempo = new TempoMap(chart.BPMList);
  const scene = new SceneRuntime();
  scene.compile(chart, tempo);
  const seconds = tempo.seconds(10) + 0.1;
  const state = scene.sample(seconds)[0];
  const visible = scene.lines[0].visibleNotes(seconds, state, 1000);

  assert.deepEqual(
    visible.map((entry) => entry.noteIndex),
    [1, 3],
    "yControl does not turn the time broad phase back into a full scan",
  );
});

test("a zero-length Hold hides its head cap while active", () => {
  const chart = createChart();
  const line = chart.judgeLineList[0];
  const hold = createNote(2, 5, 0, 5);
  hold.speed = 0;
  line.notes = [hold];

  const tempo = new TempoMap(chart.BPMList);
  const scene = new SceneRuntime();
  scene.compile(chart, tempo);
  const start = tempo.seconds(5);
  const state = scene.sample(start + 0.01)[0];
  const entry = { note: hold, noteIndex: 0, start, end: start, floor: 0, tail: 0 };
  const sampled = scene.lines[0].noteState(entry, state, start + 0.01);

  assert.ok(Math.abs(sampled.tail - sampled.y) < 1e-9);
  assert.equal(sampled.showHead, false, "only the tail cap is painted");
});

test("an active zero-length Hold keeps its speed-zero body length", () => {
  const chart = createChart();
  const line = chart.judgeLineList[0];
  line.eventLayers[0].moveYEvents = [createEvent(100, 0, 0, 10)];
  line.eventLayers[0].speedEvents = [createEvent(0)];
  const hold = createNote(2, 3, 0, 3);
  hold.speed = 0;
  line.notes = [hold];

  const tempo = new TempoMap(chart.BPMList);
  const scene = new SceneRuntime();
  scene.compile(chart, tempo);
  const seconds = tempo.seconds(4);
  const state = scene.sample(seconds)[0];
  const entry = scene.lines[0].notes[0];
  const sampled = scene.lines[0].noteState(entry, state, seconds);

  assert.ok(
    Math.abs(sampled.tail - sampled.y) < 1e-6,
    "a speed-zero Hold does not trail the line's motion",
  );
  assert.equal(sampled.showHead, false, "only the tail cap is painted");
});

test("a timed speed-zero Hold does not trail the line's motion", () => {
  const chart = createChart();
  const line = chart.judgeLineList[0];
  line.eventLayers[0].moveYEvents = [createEvent(100, 0, 0, 10)];
  line.eventLayers[0].speedEvents = [createEvent(0)];
  const hold = createNote(2, 2, 0, 4);
  hold.speed = 0;
  line.notes = [hold];

  const tempo = new TempoMap(chart.BPMList);
  const scene = new SceneRuntime();
  scene.compile(chart, tempo);
  const seconds = tempo.seconds(3);
  const state = scene.sample(seconds)[0];
  const entry = scene.lines[0].notes[0];
  const sampled = scene.lines[0].noteState(entry, state, seconds);

  assert.ok(
    Math.abs(sampled.tail - sampled.y) < 1e-6,
    "a Hold with a real time span keeps its speed-zero body length",
  );
});

test("a future zero-length Hold keeps its head cap", () => {
  const chart = createChart();
  const line = chart.judgeLineList[0];
  const hold = createNote(2, 5, 0, 5);
  hold.speed = 0;
  line.notes = [hold];

  const tempo = new TempoMap(chart.BPMList);
  const scene = new SceneRuntime();
  scene.compile(chart, tempo);
  const start = tempo.seconds(5);
  const state = scene.sample(start - 0.01)[0];
  const entry = { note: hold, noteIndex: 0, start, end: start, floor: 0, tail: 0 };
  const sampled = scene.lines[0].noteState(entry, state, start - 0.01);

  assert.ok(Math.abs(sampled.tail - sampled.y) < 1e-9);
  assert.equal(sampled.showHead, true, "the head is painted before the Hold arrives");
});

test("an active Hold with a body still hides its head cap", () => {
  const chart = createChart();
  const line = chart.judgeLineList[0];
  const hold = createNote(2, 5, 0, 6);
  line.notes = [hold];

  const tempo = new TempoMap(chart.BPMList);
  const scene = new SceneRuntime();
  scene.compile(chart, tempo);
  const start = tempo.seconds(5);
  const state = scene.sample(start + 0.01)[0];
  const entry = { note: hold, noteIndex: 0, start, end: tempo.seconds(6), floor: 0, tail: 120 };
  const sampled = scene.lines[0].noteState(entry, state, start + 0.01);

  assert.notEqual(sampled.tail, sampled.y);
  assert.equal(sampled.showHead, false);
});

test("a negative-speed Hold keeps its head before the tail in time but paints backwards", () => {
  const chart = createChart();
  const line = chart.judgeLineList[0];
  const hold = createNote(2, 5, 0, 6);
  hold.speed = -1;
  line.notes = [hold];

  const tempo = new TempoMap(chart.BPMList);
  const scene = new SceneRuntime();
  scene.compile(chart, tempo);
  const start = tempo.seconds(5);
  const end = tempo.seconds(6);
  const state = scene.sample(start - 0.01)[0];
  const runtime = scene.lines[0];
  const entry = runtime.notes[0];

  assert.equal(entry.start, start, "the head stays earlier than the tail");
  assert.equal(entry.end, end);
  assert.ok(
    (entry.tail - entry.floor) * Number(hold.speed) < 0,
    "the painted span runs backwards, so no body is drawn",
  );
  const sampled = runtime.noteState(entry, state, start - 0.01);
  assert.ok(sampled.tail < sampled.y, "a negative speed flips the tail above the head");
});

test("a reversed hold is omitted from the scene runtime", () => {
  const chart = createChart();
  const line = chart.judgeLineList[0];
  const reversed = createNote(2, 8, 0, 4);
  reversed.endTime = fromNumber(4);
  line.notes = [reversed, createNote(2, 2, 0, 3)];

  const tempo = new TempoMap(chart.BPMList);
  const scene = new SceneRuntime();
  scene.compile(chart, tempo);
  const seconds = tempo.seconds(1);
  const state = scene.sample(seconds)[0];
  const visible = scene.lines[0].visibleNotes(seconds, state, 1000);

  assert.deepEqual(
    visible.map((entry) => entry.noteIndex),
    [1],
    "reversed notes do not enter the scene's visible-note indexes",
  );
});

test("visibility expands each finite-speed note independently", () => {
  const note = createNote(1, 1, 0);
  note.speed = 0.01;
  const farFastNote = createNote(1, 1, 0);
  farFastNote.speed = 1;
  const entries = [
    { note, noteIndex: 0, start: 0, end: 1, floor: 100, tail: 100 },
    { note: farFastNote, noteIndex: 1, start: 0, end: 1, floor: 100, tail: 100 },
  ];
  const directory = new NoteVisibilityDirectory(entries, {
    floorExpansionFactor: (entry) => 1 / Math.abs(entry.note.speed ?? 1),
  });
  const result = [];

  directory.query(0.5, 0, 2, result);

  assert.deepEqual(
    result.map((entry) => entry.noteIndex),
    [0],
    "a tiny speed expands only its own spatial interval",
  );
});

test("unbounded distance models fall back to time instead of guessing", () => {
  const note = createNote(1, 1, 0);
  const entries = [{ note, noteIndex: 0, start: 10, end: 11, floor: 1e9, tail: 1e9 }];
  const directory = new NoteVisibilityDirectory(entries, {
    floorExpansionFactor: () => Infinity,
  });
  const result = [];

  directory.query(10.5, 0, 2, result);

  assert.deepEqual(
    result.map((entry) => entry.noteIndex),
    [0],
  );
});

test("negative and zero note speeds keep their safe branches", () => {
  const negative = createNote(1, 1, 0);
  negative.speed = -2;
  const zero = createNote(1, 1, 0);
  zero.speed = 0;
  const entries = [
    { note: negative, noteIndex: 0, start: 0, end: 1, floor: 1, tail: 1 },
    { note: zero, noteIndex: 1, start: 10, end: 11, floor: 1e9, tail: 1e9 },
  ];
  const directory = new NoteVisibilityDirectory(entries, {
    floorExpansionFactor: (entry) => {
      const speed = entry.note.speed ?? 1;
      return speed === 0 ? Infinity : 1 / Math.abs(speed);
    },
  });
  const result = [];

  directory.query(10.5, 0, 2, result);

  assert.deepEqual(
    result.map((entry) => entry.noteIndex),
    [1],
    "negative speed uses its magnitude and expired spatial candidates are removed by time",
  );
});

const [eq, is] = [assert.deepEqual, assert.equal];
const tempoAt = (bpm = 60) => new TempoMap([{ bpm, startTime: [0, 0, 1] }]);
const noteIdx = (rt) => rt.notes.map((e) => e.noteIndex);
const patchX = (l, x) => ({
  ...l,
  eventLayers: [{ ...l.eventLayers[0], moveXEvents: [createEvent(x, x, 0, 5)] }],
});
const chartOf = (judgeLineList) => ({ ...createChart(), judgeLineList });
const compileNew = (ls, t, s = new SceneRuntime()) => (s.compile(chartOf(ls), t), s);
const mkHint = (lineIndex, noteIndexes, kind = "visual", overlapChanged = false) => ({
  lineIndex,
  noteIndexes,
  kind,
  overlapChanged,
});
const vHint = mkHint(0, [0]);
const atB = (n, s, e = s, x) => ({ ...n, startTime: fromNumber(s), endTime: fromNumber(e), ...x });
const wN = (l, notes) => ({ ...l, notes });
const v2Noise = () => {
  const [s, e, pt] = [fromNumber(0), fromNumber(16), (v) => ({ x: v, y: v })];
  const area = { bottomLeft: pt(-0.5), topRight: pt(0.5), appearTime: s, disappearTime: e };
  return {
    version: 2,
    invert: false,
    area: { ...area, activeIntervals: [{ startTime: s, endTime: e }] },
  };
};

test("non-Hold inverted and stale endTime compile as point notes without mutating raw JSON", () => {
  const tempo = tempoAt();
  const mk = (type, s, e) => ({ ...createNote(type, s, 0), endTime: fromNumber(e) });
  const [tap, flick, drag] = [mk(1, 4, 2), mk(3, 5, 9), mk(4, 6, 1)];
  const line = wN(createLine("PointNotes"), [tap, flick]);
  const rt = new LineRuntime(line, tempo);
  const pt = (e) => eq([e.end, e.endFloor, e.tail], [e.start, e.startFloor, e.floor]);
  is(rt.notes.length, 2);
  rt.notes.forEach(pt);
  eq([tap.endTime[0], flick.endTime[0], rt.visibleNotes(5.5, rt.state(5.5), 1000)], [2, 9, []]);
  rt.extendNotes(wN(line, [tap, flick, drag]));
  eq([rt.notes.length, drag.endTime], [3, [1, 0, 1]]);
  pt(rt.notes[2]);
  const rebuilt = rt.withLine(wN(line, [drag]));
  is(rebuilt.notes.length, 1);
  pt(rebuilt.notes[0]);
});

test("reversed Holds are omitted while zero-length Holds stay compiled across all paths", () => {
  const tempo = tempoAt();
  const rev = (s, e) => ({ ...createNote(2, s, 0, s), endTime: fromNumber(e) });
  const [r1, z1, r2, z2] = [rev(6, 3), createNote(2, 4, 0, 4), rev(9, 7), createNote(2, 8, 0, 8)];
  const line = wN(createLine("Holds"), [r1, z1]);
  const rt = new LineRuntime(line, tempo);
  eq(noteIdx(rt), [1]);
  rt.extendNotes(wN(line, [r1, z1, r2, z2]));
  eq([noteIdx(rt), noteIdx(rt.withLine(wN(line, [r2, z2])))], [[1, 3], [1]]);
});

test("valid v2 noise lines suppress notes across LineRuntime and SceneRuntime while v1 keeps them", () => {
  const tempo = tempoAt();
  const [tap, hold] = [createNote(1, 2, 0), createNote(2, 3, 0, 5)];
  const plain = wN(createLine("Plain"), [tap, hold]);
  const noise = { ...plain, [NOISE_LINE_FIELD]: v2Noise() };
  const noiseRt = new LineRuntime(noise, tempo);
  const bad = (cfg) => new LineRuntime({ ...plain, [NOISE_LINE_FIELD]: cfg }, tempo).notes.length;
  eq([noiseRt.notes.length, noiseRt.hitTimes.length, noiseRt.noteEntriesByIndex.length], [0, 0, 0]);
  eq([bad({ version: 2, invert: "bad" }), bad({ version: 1 })], [2, 2]);
  const mutRt = new LineRuntime(plain, tempo);
  const [rev0, ext] = [mutRt.notesRevision, [tap, hold, createNote(1, 6, 0)]];
  mutRt.extendNotes(wN(noise, ext));
  eq([mutRt.notes.length, mutRt.notesRevision > rev0], [0, true]);
  const rev1 = mutRt.notesRevision;
  mutRt.extendNotes(wN(plain, ext));
  eq([mutRt.notes.length, mutRt.notesRevision > rev1], [3, true]);
  eq([mutRt.withLine(noise, vHint).notes.length, mutRt.withEventLine(wN(noise, ext))], [0, null]);
  const noiseEv = noiseRt.withEventLine(patchX(noise, 10));
  assert.ok(noiseEv && noiseEv.notesRevision === noiseRt.notesRevision);
  const scene = compileNew([plain], tempo);
  const prevOrder = scene.order;
  eq(scene.noteOrder, [0]);
  scene.compile(chartOf([noise]), tempo, undefined, [0]);
  eq([scene.lines[0].notes.length, scene.noteOrder, scene.order !== prevOrder], [0, [], true]);
});

test("stringified Hold type '2' matches numeric Hold visibility, bucketing, and noteState", () => {
  const t = tempoAt(120);
  const yC = [0, 1000].map((x) => ({ x, y: 0.5 }));
  const spd = [{ speedEvents: [createEvent(10, 10, 0, 100)] }];
  const mk = (isCover, type, useY) => ({
    ...createLine(`H-${isCover}-${String(type)}`),
    isCover,
    eventLayers: spd,
    ...(useY && { yControl: yC }),
    notes: [{ ...createNote(2, 1, 0, 3), type, speed: 1, yOffset: 0 }],
  });
  const check = (isCover, sec, useY) => {
    const strRt = new LineRuntime(mk(isCover, "2", useY), t);
    const numRt = new LineRuntime(mk(isCover, 2, useY), t);
    const [normal, holds, st] = [[], [], strRt.state(sec)];
    strRt.visibleNotes(sec, st, 1600, normal, holds);
    const sampled = strRt.noteState(strRt.notes[0], st, sec);
    eq([normal.length, holds.map((e) => e.noteIndex)], [0, [0]]);
    eq(sampled, numRt.noteState(numRt.notes[0], numRt.state(sec), sec));
    return sampled;
  };
  const mid = check(1, 1.0, false);
  eq([mid.showHead, mid.y, mid.tail > 0], [false, 0, true]);
  check(0, 0.25, true);
});

test("noteOnly transitions between 0 and >0 compiled notes invalidate cached paused floor across topologies", () => {
  const tempo = tempoAt();
  const spd = [{ speedEvents: [createEvent(10, 10, 0, 16)] }];
  const wS = (n, f = -1, ns = []) => ({ ...createLine(n), father: f, eventLayers: spd, notes: ns });
  const empty = wS("Empty");
  const withTap = wN(empty, [createNote(1, 5, 0)]);
  const sA = compileNew([empty], tempo);
  const stA = sA.sampleInto(2, [], false);
  is(stA[0].floor, 0);
  sA.compile(chartOf([withTap]), tempo, undefined, [0]);
  const coldA = compileNew([withTap], tempo).sampleInto(2, [], false)[0].floor;
  eq([sA.sampleInto(2, stA, false)[0].floor, stA[0].floor], [2400, coldA]);
  sA.compile(chartOf([empty]), tempo, undefined, [0]);
  is(sA.sampleInto(2, stA, false)[0].floor, 0);
  const parent = patchX(createLine("P"), 50);
  const childBad = wS("Child", 0, [{ ...createNote(2, 5, 0, 5), endTime: fromNumber(2) }]);
  const sB = compileNew([parent, childBad], tempo);
  const stB = sB.sampleInto(2, [], false);
  eq([stB[1].x, stB[1].floor], [50, 0]);
  sB.compile(chartOf([parent, wN(childBad, [createNote(2, 5, 0, 6)])]), tempo, undefined, [1]);
  sB.sampleInto(2, stB, false);
  eq([stB[1].x, stB[1].floor], [50, 2400]);
  const [cyc0, cyc1] = [wS("C0", 1), wS("C1", 0)];
  const sC = compileNew([cyc0, cyc1], tempo);
  const stC = sC.sampleInto(2, [], false);
  const samp = () => sC.sampler(2, [], new Uint8Array(2), false)(0).floor;
  eq([stC[0].floor, samp()], [0, 0]);
  sC.compile(chartOf([wN(cyc0, [createNote(1, 5, 0)]), cyc1]), tempo, undefined, [0]);
  eq([sC.sampleInto(2, stC, false)[0].floor, samp()], [2400, 2400]);
});

test("SceneRuntime and LineRuntime validate visual hints across deferred compiles, sparse beats, and type changes", () => {
  const tempo = tempoAt();
  const mk15 = (fn) => Array.from({ length: 15 }, (_, i) => wN(createLine(`L${i}`), fn(i)));
  const h14 = [mkHint(14, [0])];
  const c12 = (s, ls, i, h) => s.compile(chartOf(ls), tempo, undefined, i, h, { maxLines: 12 });
  const x14 = (ls, x) =>
    ls.map((l, i) =>
      i === 14 ? wN(l, [{ ...l.notes[0], positionX: x }, ...l.notes.slice(1)]) : l,
    );
  const base = mk15(() => [createNote(1, 1, 0), createNote(1, 2, 0)]);
  const s1 = compileNew(base, tempo);
  const shift = base.map((l) => wN(l, [atB(l.notes[0], 5), atB(l.notes[1], 6, 6, { isFake: 1 })]));
  c12(s1, shift);
  c12(s1, x14(shift, 99), [14], h14);
  const n14 = s1.lines[14].notes;
  eq([s1.hasDeferredCompile, n14[0].start, n14[1].start, n14[1].note.isFake], [false, 5, 6, 1]);
  const holds = mk15(() => [createNote(2, 2, 0, 4)]);
  const s2 = compileNew(holds, tempo);
  const revH = holds.map((l, i) => wN(l, [atB(l.notes[0], i === 14 ? 6 : 5, i === 14 ? 2 : 7)]));
  c12(s2, revH);
  c12(s2, x14(revH, 50), [14], h14);
  eq([s2.hasDeferredCompile, s2.lines[14].notes.length], [false, 0]);
  const line = wN(createLine("DupHints"), [createNote(1, 1, 0), createNote(1, 2, 0)]);
  const s3 = compileNew([line], tempo);
  const mv = wN(line, [atB(line.notes[0], 4), { ...line.notes[1], positionX: 12 }]);
  const dupH = [undefined, mkHint(0, [0], "timing", true), mkHint(0, [1])];
  s3.compile(chartOf([mv]), tempo, undefined, [0.5], dupH);
  is(s3.lines[0].notes[0].start, 4);
  const v0 = { ...mv.notes[0], isFake: 1 };
  const v1 = { ...mv.notes[1], positionX: 77 };
  const vis = wN(mv, [v0, v1]);
  s3.compile(chartOf([vis]), tempo, undefined, [0], [vHint, mkHint(0, [1])]);
  eq([s3.lines[0].notes[0].note.isFake, s3.lines[0].notes[1].note.positionX], [1, 77]);
  is(s3.lines[0].withLine(wN(vis, [atB(v0, 9), v1]), vHint).notes[0].start, 9);
  // Sparse beat tuples with visual hints fall back safely without throwing (`dense <-> sparse`).
  const sparseBeat = Object.assign(new Array(3), { 0: 1, 2: 1 });
  const denseL = wN(createLine("Sp"), [createNote(1, 1, 0)]);
  const sparseL = wN(denseL, [{ ...denseL.notes[0], startTime: sparseBeat }]);
  const rtSp = new LineRuntime(denseL, tempo).withLine(sparseL, vHint);
  eq([rtSp.notes.length, rtSp.withLine(denseL, vHint).notes.length], [0, 1]);
  // Non-monotone speed line `"2" -> 2` Hold with visual hint rebuilds visibility so Hold stays visible.
  const nonMono = {
    ...createLine("NonMono"),
    isCover: 0,
    eventLayers: [{ speedEvents: [createEvent(100, 100, 0, 2), createEvent(-100, -100, 2, 4)] }],
    notes: [{ ...createNote(2, 0, 0, 4), type: "2", speed: 1, yOffset: 0 }],
  };
  const rtStr = new LineRuntime(nonMono, tempoAt(120));
  const nextNM = wN(nonMono, [{ ...nonMono.notes[0], type: 2, positionX: 50 }]);
  const rtNum = rtStr.withLine(nextNM, vHint);
  eq(
    [rtNum.visibility !== rtStr.visibility, rtNum.visibleNotes(1, rtNum.state(1), 1600).length],
    [true, 1],
  );
});
