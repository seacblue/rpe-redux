/** Focused contracts for the per-frame performance fast paths. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  createChart,
  createEvent,
  createLine,
  createNote,
  normalizeChartObjectIds,
} from "../../../core/global/chart/chart.ts";
import { createChartObjectId, isChartObjectId } from "../../../core/global/chart/identity.ts";
import { History, retainedChangeBytes } from "../../../core/edit/session/history.ts";
import {
  measureElementRect,
  invalidateElementMeasurements,
} from "../../../frontend/screens/editor/canvas/canvas2d.ts";
import {
  sameOverviewFrame,
  sameOverviewStripKey,
} from "../../../frontend/screens/editor/workspace/timeline/overview/overviewFrameKey.ts";
import {
  CompletionTimesCache,
  completionTimesForEntries,
  mergeCompletionTimes,
} from "../../../frontend/screens/editor/workspace/preview/scene/completionTimes.ts";
import { NOISE_LINE_FIELD } from "../../../core/global/chart/noise/noiseLineSettings.ts";
import { LineRuntime, SceneRuntime } from "../../../core/global/chart/runtime/scene.ts";
import { scoreAt } from "../../../core/global/chart/runtime/gameScoring.ts";
import { ChartDocument } from "../../../core/global/chart/streaming/chartDocument.ts";
import { fromNumber } from "../../../core/global/chart/timing/beat.ts";
import { TempoMap } from "../../../core/global/chart/timing/tempo.ts";

test("overview frames are reused only while every painted input matches", () => {
  const key = {
    chart: {},
    line: 0,
    layer: 0,
    extended: false,
    duration: 120,
    width: 800,
    historyWidth: 800,
    height: 180,
    historyRevision: 7,
    palette: {},
    markerY: 42,
  };
  assert.equal(sameOverviewFrame(key, { ...key }), true);
  assert.equal(sameOverviewFrame(key, { ...key, markerY: 43 }), false);
  assert.equal(sameOverviewFrame(key, { ...key, historyRevision: 8 }), false);
  assert.equal(sameOverviewFrame(key, { ...key, width: 801 }), false);
  assert.equal(sameOverviewStripKey(key, { ...key, historyRevision: 8 }), false);
  assert.equal(sameOverviewFrame(null, key), false);
});

test("element rectangles are cached until layout or size changes", () => {
  const element = {
    clientWidth: 100,
    clientHeight: 50,
    rectangleReads: 0,
    getBoundingClientRect() {
      this.rectangleReads += 1;
      return {
        left: 10,
        top: 20,
        right: 110,
        bottom: 70,
        width: 100,
        height: 50,
      };
    },
  };
  const first = measureElementRect(element);
  assert.equal(first.left, 10);
  assert.equal(first.top, 20);
  assert.equal(first.right, 110);
  assert.equal(first.bottom, 70);
  assert.equal(first.width, 100);
  assert.equal(first.height, 50);
  measureElementRect(element);
  assert.equal(element.rectangleReads, 1);
  element.clientWidth = 200;
  element.clientHeight = 100;
  measureElementRect(element);
  assert.equal(element.rectangleReads, 2);
  invalidateElementMeasurements();
  measureElementRect(element);
  assert.equal(element.rectangleReads, 3);
});

test("completion times are per-line sorted and merged without re-reading unchanged lines", () => {
  const entry = (start, end, type = 1, isFake = 0) => ({
    note: { type, isFake },
    start,
    end,
  });
  assert.deepEqual(
    completionTimesForEntries([entry(2, 2), entry(1, 3, 2), entry(9, 9, 1, 1)]),
    [2, 3],
  );
  assert.deepEqual(mergeCompletionTimes([[1, 4], [2, 3], [5]]), [1, 2, 3, 4, 5]);
  assert.deepEqual(mergeCompletionTimes([]), []);

  const cache = new CompletionTimesCache();
  const tempo = {};
  const sourceOne = [{}];
  const sourceTwo = [{}];
  const entriesOne = [entry(1, 1), entry(2, 3, 2)];
  const entriesTwo = [entry(4, 4)];
  assert.deepEqual(
    cache.update([{ notes: entriesOne }, { notes: entriesTwo }], [sourceOne, sourceTwo], tempo),
    [1, 3, 4],
  );

  const poisoned = new Proxy([entry(4, 4)], {
    get(target, property, receiver) {
      if (property === Symbol.iterator) {
        throw new Error("unchanged line was re-read");
      }
      return Reflect.get(target, property, receiver);
    },
  });
  const nextSourceOne = [{}];
  assert.deepEqual(
    cache.update(
      [{ notes: [entry(0, 0), entry(2, 3, 2)] }, { notes: poisoned }],
      [nextSourceOne, sourceTwo],
      tempo,
    ),
    [0, 3, 4],
  );
});

test("completion times catch up when a paged line runtime appears", () => {
  const cache = new CompletionTimesCache();
  const tempo = {};
  const note = {};
  const source = [note];
  const runtime = { notes: [{ note: { type: 1, isFake: 0 }, start: 2, end: 2 }] };

  assert.deepEqual(cache.update([undefined], [source], tempo), []);
  assert.deepEqual(
    cache.update([runtime], [source], tempo),
    [2],
    "the same note array gains a runtime after a partial page compile",
  );
});

test("Combo scores the merged completion times from every judge line", () => {
  assert.deepEqual(
    scoreAt(
      mergeCompletionTimes([
        [0.5, 1.5],
        [1, 2],
      ]),
      2,
    ),
    {
      combo: 3,
      score: 750000,
    },
  );
});

test("history revision changes only when the read model changes", () => {
  const history = new History(createChart());
  const initial = history.revision;
  assert.equal(history.record("same", history.document), false);
  assert.equal(history.revision, initial);
  assert.equal(
    history.record(
      "rename",
      { ...history.document, META: { ...history.document.META, name: "renamed" } },
      {},
      {},
      { normalized: true, estimatedBytes: 1 },
    ),
    true,
  );
  assert.equal(history.revision, initial + 1);
  assert.equal(history.undo(), true);
  assert.equal(history.revision, initial + 2);
});

test("incremental id normalization only generates ids for changed objects", () => {
  const base = createChart();
  base.judgeLineList = [createLine("A"), createLine("B")];
  base.judgeLineList[0].notes = [createNote(1, 0, 0), createNote(2, 4, 0)];
  normalizeChartObjectIds(base);

  const line = base.judgeLineList[0];
  const replaced = { ...line.notes[0], positionX: 50 };
  const inserted = { ...createNote(1, 8, 0) };
  delete inserted.id;
  const derived = {
    ...base,
    judgeLineList: [{ ...line, notes: [replaced, line.notes[1], inserted] }, base.judgeLineList[1]],
  };
  let generated = 0;
  const factory = {
    next() {
      generated += 1;
      return createChartObjectId();
    },
  };
  normalizeChartObjectIds(derived, factory, base);
  assert.equal(generated, 1);
  assert.equal(replaced.id, line.notes[0].id);
  assert.ok(isChartObjectId(inserted.id));
  assert.equal(derived.judgeLineList[1], base.judgeLineList[1]);
});

test("incremental normalization still repairs a duplicated id in one line", () => {
  const base = createChart();
  base.judgeLineList = [createLine("A")];
  base.judgeLineList[0].notes = [createNote(1, 0, 0)];
  normalizeChartObjectIds(base);

  const line = base.judgeLineList[0];
  const duplicate = { ...line.notes[0] };
  const derived = {
    ...base,
    judgeLineList: [{ ...line, notes: [line.notes[0], duplicate] }],
  };
  let generated = 0;
  normalizeChartObjectIds(
    derived,
    {
      next() {
        generated += 1;
        return createChartObjectId();
      },
    },
    base,
  );
  assert.equal(generated, 1);
  assert.notEqual(duplicate.id, line.notes[0].id);
});

test("retained-byte estimation skips unchanged subtrees", () => {
  const shared = new Proxy(
    { id: "shared" },
    {
      get() {
        throw new Error("unchanged subtree was traversed");
      },
      ownKeys() {
        throw new Error("unchanged subtree was enumerated");
      },
    },
  );
  const before = { list: [shared], meta: { name: "before" } };
  const after = { list: [shared], meta: { name: "after" } };
  const bytes = retainedChangeBytes(before, after);
  assert.ok(bytes > 0);
  assert.equal(retainedChangeBytes(before, before), 0);
});

const eq = assert.deepEqual;
/** Build a valid version-2 `_reduxNoiseLine` payload matching `noiseLineSettings.ts`. */
const validNoiseSettings = () => {
  const [a, b, pt] = [[0, 0, 1], [16, 0, 1], (v) => ({ x: v, y: v })];
  const area = { bottomLeft: pt(-0.5), topRight: pt(0.5), appearTime: a, disappearTime: b };
  return {
    version: 2,
    invert: false,
    area: { ...area, activeIntervals: [{ startTime: a, endTime: b }] },
  };
};

test("completionTimesForEntries uses canonical noteIsFake and Hold type coercion", () => {
  const rows = [
    [1, 5, 1, 0],
    [2, 6, 1, "0"],
    [3, 7, 1, "false"],
    [4, 8, 1, false],
    [5, 9, 1, 2],
    [6, 10, 1, undefined],
    [7, 11, 1, null],
    [8, 12, "2", 0],
    [20, 20, 1, 1],
    [21, 21, 1, "1"],
    [22, 22, 1, true],
  ];
  const entries = rows.map(([start, end, type, isFake]) => ({
    note: { type, isFake },
    start,
    end,
  }));
  eq(completionTimesForEntries(entries), [1, 2, 3, 4, 5, 6, 7, 12]);
});

test("CompletionTimesCache detects in-place mutations on shared arrays and LineRuntime updates", () => {
  const cache = new CompletionTimesCache();
  const tempo = new TempoMap([{ bpm: 60, startTime: [0, 0, 1] }]);

  // Shared mutable `lines` array: in-place undefined -> runtime -> undefined.
  const sharedLines = [undefined];
  const noteSource = [createNote(1, 2, 0)];
  const sharedSources = [noteSource];
  assert.deepEqual(cache.update(sharedLines, sharedSources, tempo), []);

  const lineA = createLine("A");
  lineA.notes = noteSource;
  const runtimeA = new LineRuntime(lineA, tempo);
  sharedLines[0] = runtimeA;
  assert.deepEqual(cache.update(sharedLines, sharedSources, tempo), [2]);

  // In-place `extendNotes` keeps runtime identity while bumping `notesRevision`.
  runtimeA.extendNotes({ ...lineA, notes: [...lineA.notes, createNote(1, 5, 0)] });
  assert.deepEqual(cache.update(sharedLines, sharedSources, tempo), [2, 5]);

  // In-place replacement with a new `LineRuntime` even while `sources[0]` is unchanged.
  const lineAReplaced = { ...lineA, notes: [createNote(2, 1, 0, 4)] };
  sharedLines[0] = new LineRuntime(lineAReplaced, tempo);
  assert.deepEqual(cache.update(sharedLines, sharedSources, tempo), [4]);

  // `withEventLine` preserves `notesRevision` so unchanged notes are not walked again.
  const eventLine = {
    ...lineAReplaced,
    eventLayers: [{ ...lineAReplaced.eventLayers[0], moveXEvents: [createEvent(50, 50, 0, 10)] }],
  };
  const eventRuntime = sharedLines[0].withEventLine(eventLine);
  assert.ok(eventRuntime);
  assert.equal(eventRuntime.notesRevision, sharedLines[0].notesRevision);
  const poisonedNotes = new Proxy(eventRuntime.notes, {
    get(target, property, receiver) {
      if (property === Symbol.iterator) {
        throw new Error("unchanged event-edited line was re-read");
      }
      return Reflect.get(target, property, receiver);
    },
  });
  const rev = eventRuntime.notesRevision;
  sharedLines[0] = { notes: poisonedNotes, notesRevision: rev, line: eventRuntime.line };
  eq(cache.update(sharedLines, sharedSources, tempo), [4]);

  // In-place runtime -> undefined clears the slot.
  sharedLines[0] = undefined;
  eq(cache.update(sharedLines, sharedSources, tempo), []);

  // Shared mutable `sources` array without `notesRevision` still detects edits.
  const fallbackLines = [{ notes: [{ note: { type: 1, isFake: 0 }, start: 1, end: 1 }] }];
  const fallbackSources = [[{}]];
  eq(cache.update(fallbackLines, fallbackSources, tempo), [1]);
  fallbackLines[0] = { notes: [{ note: { type: 1, isFake: 0 }, start: 3, end: 3 }] };
  fallbackSources[0] = [{}];
  eq(cache.update(fallbackLines, fallbackSources, tempo), [3]);
});

test("CompletionTimesCache handles resize, revision transitions, noise lines, and empty charts", () => {
  const cache = new CompletionTimesCache();
  const [tempo1, tempo2] = [sceneTempo(60), sceneTempo(120)];
  const rt = (s, extra) => ({
    notes: [{ note: { type: 1, isFake: 0 }, start: s, end: s }],
    ...extra,
  });
  const upd = (lines, srcs, t = tempo1) => cache.update(lines, srcs, t);

  // 0-note chart caches `hasMerged` and reuses the merged array on unchanged calls.
  const emptyFirst = upd([], []);
  eq(emptyFirst, []);
  assert.strictEqual(upd([], []), emptyFirst);

  // Shrink 3 -> 1 -> 3 without leaking stale slot metadata.
  const [s0, s1, s2] = [[{}], [{}], [{}]];
  eq(upd([rt(1), rt(2), rt(3)], [s0, s1, s2]), [1, 2, 3]);
  eq(upd([rt(1)], [s0]), [1]);
  eq(upd([rt(1), rt(9), rt(10)], [s0, s1, s2]), [1, 9, 10]);

  // `notesRevision` transitions (`undefined <-> number`) trigger recomputation.
  eq([upd([rt(4, { notesRevision: 1 })], [s0]), upd([rt(7)], [s0])], [[4], [7]]);

  // Valid v2 noise line is excluded even if entries exist; toggling off restores; v1 stays included.
  const noiseLine = { ...createLine("Noise"), [NOISE_LINE_FIELD]: validNoiseSettings() };
  const plainLine = createLine("Plain");
  const legacyV1Line = { ...createLine("Legacy"), [NOISE_LINE_FIELD]: { version: 1 } };
  const legRt = rt(2, { notesRevision: 11, line: legacyV1Line });
  eq(upd([rt(1, { notesRevision: 10, line: noiseLine }), legRt], [s0, s1]), [2]);
  eq(upd([rt(1, { notesRevision: 10, line: plainLine }), legRt], [s0, s1]), [1, 2]);

  // Tempo change and `clear()` drop cached slot state.
  eq(upd([rt(5)], [s0], tempo2), [5]);
  cache.clear();
  eq(upd([rt(6)], [s0], tempo2), [6]);
});

const sceneTempo = (bpm = 60) => new TempoMap([{ bpm, startTime: [0, 0, 1] }]);
const chartOf = (judgeLineList) => ({ ...createChart(), judgeLineList });
const addNote = (l, beat) => ({ ...l, notes: [...l.notes, createNote(1, beat, 0)] });
const patchX = (l, x0, x1 = x0, end = 5) => ({
  ...l,
  eventLayers: [{ ...l.eventLayers[0], moveXEvents: [createEvent(x0, x1, 0, end)] }],
});
const lineX = (name, x0, x1 = x0, end = 100, father = -1) => ({
  ...createLine(name),
  father,
  eventLayers: [{ moveXEvents: [createEvent(x0, x1, 0, end)] }],
});
const compileNew = (lines, tempo) => {
  const s = new SceneRuntime();
  s.compile(chartOf(lines), tempo);
  return s;
};
const compileBudget = (scene, lines, tempo, budget = { maxLines: 12 }) =>
  scene.compile(chartOf(lines), tempo, undefined, undefined, undefined, budget);
const visualHint = { lineIndex: 0, noteIndexes: [0], kind: "visual", overlapChanged: false };

test("LineRuntime notesRevision and SceneRuntime cache invalidation hold across undo and shared note storage", () => {
  const tempo = sceneTempo();
  const rt = new LineRuntime({ ...createLine("Rev"), notes: [createNote(1, 2, 0)] }, tempo);
  const r0 = rt.notesRevision;
  const edit = (p, patch, hint) =>
    p.withLine({ ...p.line, notes: [{ ...p.line.notes[0], ...patch }] }, hint);
  const a = edit(rt, { positionX: 80 });
  const b = edit(a, { endTime: fromNumber(10) });
  const c = edit(b, { isFake: 2 });
  const ev = c.withEventLine(patchX(c.line, 20));
  assert.ok(ev);
  assert.deepEqual(
    [a, b, c, ev].map((r) => r.notesRevision),
    [r0, r0, r0, r0],
  );
  const fake = edit(ev, { isFake: 1 }, visualHint);
  assert.ok(fake.notesRevision > r0);
  assert.ok(edit(fake, { isFake: 0 }).notesRevision > fake.notesRevision);

  // Line addition with a visual hint edit followed by undo restores original note state.
  const l0 = { ...createLine("A"), notes: [{ ...createNote(1, 2, 0), positionX: 0, isFake: 0 }] };
  const l0Vis = { ...l0, notes: [{ ...l0.notes[0], positionX: 123, isFake: 1 }] };
  const sA = compileNew([l0], tempo);
  sA.compile(chartOf([l0Vis, createLine("B")]), tempo, undefined, [0], [visualHint]);
  sA.compile(chartOf([l0]), tempo);
  const undoA = sA.lines[0].notes[0].note;
  assert.deepEqual([undoA.isFake, undoA.positionX], [0, 0]);

  // Budgeted line swap with a visual edit and immediate undo keeps deferred slot intact.
  const lines15 = Array.from({ length: 15 }, (_, i) => ({
    ...createLine(`L${i}`),
    notes: [{ ...createNote(1, i + 1, 0), positionX: i * 10 }],
  }));
  const sB = compileNew(lines15, tempo);
  const swapped = [...lines15];
  swapped[0] = { ...lines15[14], notes: [{ ...lines15[14].notes[0], positionX: 999 }] };
  swapped[14] = lines15[0];
  compileBudget(sB, swapped, tempo, { maxLines: 1 });
  assert.deepEqual([sB.hasDeferredCompile, sB.lines[14].notes[0].note.positionX], [true, 140]);
  sB.compile(chartOf(lines15), tempo);
  assert.equal(sB.lines[14].notes[0].note.positionX, 140);

  // Event-line reuse across line-count change followed by extendNotes and undo restores count.
  const sB1 = compileNew([l0], tempo);
  const l1 = patchX(l0, 50);
  sB1.compile(chartOf([l1, createLine("Extra")]), tempo);
  const l2 = { ...l1, notes: [...l1.notes, createNote(1, 4, 0)] };
  sB1.compile(chartOf([l2, createLine("Extra")]), tempo, undefined, [0]);
  sB1.compile(chartOf([l0]), tempo);
  assert.equal(sB1.lines[0].notes.length, 1);

  // Event-line reuse across line-count change followed by visual edit and undo restores note.
  const sB2 = compileNew([l0], tempo);
  sB2.compile(chartOf([l1, createLine("Extra")]), tempo);
  const l2Vis = { ...l1, notes: [{ ...l1.notes[0], positionX: 123, isFake: 1 }] };
  sB2.compile(chartOf([l2Vis, createLine("Extra")]), tempo, undefined, [0], [visualHint]);
  sB2.compile(chartOf([l0]), tempo);
  const undoB2 = sB2.lines[0].notes[0].note;
  assert.deepEqual([undoB2.isFake, undoB2.positionX], [0, 0]);
});

test("SceneRuntime budgeted compile resolves re-passed hints and finalizes deferred topology", () => {
  const tempo = sceneTempo();
  const base = Array.from({ length: 15 }, (_, i) => addNote(createLine(`L${i}`), i + 1));
  const scene = compileNew(base, tempo);
  const next = base.map((l, i) => ({ ...addNote(l, i + 20), zOrder: i === 0 ? 100 : 0 }));
  const idx = next.map((_, i) => i);
  const hints = idx.map((i) => ({ ...visualHint, lineIndex: i, noteIndexes: [1], kind: "timing" }));
  scene.compile(chartOf(next), tempo, undefined, idx, hints, { maxLines: 12 });
  assert.equal(scene.hasDeferredCompile, true);
  scene.compile(chartOf(next), tempo, undefined, idx, hints, { maxLines: 12 });
  assert.equal(scene.hasDeferredCompile, false);
  assert.deepEqual([scene.order.at(-1), scene.orderValues[0], scene.noteOrder.at(-1)], [0, 100, 0]);
  assert.equal(
    scene.lines.reduce((s, r) => s + r.notes.length, 0),
    30,
  );
  const father = next.map((l, i) => (i === 1 ? { ...l, father: 0 } : addNote(l, i + 40)));
  compileBudget(scene, father, tempo);
  assert.equal(scene.hasDeferredCompile, true);
  compileBudget(
    scene,
    father.map((l, i) => (i >= 12 ? next[i] : l)),
    tempo,
  );
  assert.equal(scene.hasDeferredCompile, false);
  const fresh = new SceneRuntime();
  assert.equal(fresh.compileSlice(chartOf(base), tempo, undefined, { maxLines: 3 }).done, false);
  fresh.compile(chartOf(base), tempo);
  assert.deepEqual([fresh.hasDeferredCompile, fresh.lines.filter(Boolean).length], [false, 15]);
});

test("SceneRuntime worldStateVersions monotonicity, rotateWithFather parity, and lineSamples non-aliasing", () => {
  const t = sceneTempo(120);
  // 3-line parent chain `0 -> 1 -> 2` with an animated root moving from 20 to 0.
  const anim = [lineX("R", 20, 0, 4), lineX("M", 100, 100, 100, 0), lineX("L", 5, 5, 100, 1)];
  const s0 = compileNew(anim, t);
  const st0 = s0.sampleInto(1, []);
  assert.equal(st0[2].x, 115);
  const ed0 = [anim[0], patchX(anim[1], 200), anim[2]];
  s0.compile(chartOf(ed0), t, undefined, [1]);
  s0.sampleInto(2, st0);
  assert.deepEqual([st0[0].x, st0[1].x, st0[2].x], [0, 200, 205]);

  // 15-line purely static chain compiled across two budgeted `lineLocal` slices.
  const head = [lineX("S0", 10), lineX("S1", 100, 100, 100, 0), lineX("S2", 5, 5, 100, 1)];
  const rest = Array.from({ length: 12 }, (_, i) => ({
    ...addNote(createLine(`S${i + 3}`), i + 4),
    eventLayers: [{}],
  }));
  const sB = compileNew([...head, ...rest], t);
  const stB = sB.sampleInto(1, []);
  assert.equal(stB[2].x, 115);
  const edB = [
    patchX(head[0], 0),
    patchX(head[1], 200),
    head[2],
    ...rest.map((l, i) => addNote(l, i + 23)),
  ];
  compileBudget(sB, edB, t);
  assert.equal(sB.hasDeferredCompile, true);
  compileBudget(sB, edB, t);
  assert.equal(sB.hasDeferredCompile, false);
  sB.sampleInto(1, stB);
  assert.deepEqual([stB[0].x, stB[1].x, stB[2].x], [0, 200, 205]);

  // Local static-to-animated transition mid-chain when the root reaches the origin.
  const s1A = compileNew(anim, t);
  const st1A = s1A.sampleInto(0, []);
  const animMid = patchX(anim[1], 0, 400, 8);
  const ed1A = [anim[0], animMid, anim[2]];
  s1A.compile(chartOf(ed1A), t, undefined, [1]);
  assert.equal(s1A.sampleInto(2, st1A)[2].x, 205);
  assert.equal(s1A.sampleInto(3, st1A)[2].x, 305);
  assert.equal(st1A[2].x, compileNew(ed1A, t).sampleInto(3, [])[2].x);

  // 15-line deferred non-local Slice 1 preserves monotonic `worldStateVersions`.
  const s1B = compileNew([...anim, ...rest], t);
  const st1B = s1B.sampleInto(0, []);
  const ed1B = [
    { ...anim[0], zOrder: 5 },
    animMid,
    anim[2],
    ...rest.map((l, i) => addNote(l, i + 30)),
  ];
  compileBudget(s1B, ed1B, t);
  assert.equal(s1B.hasDeferredCompile, true);
  assert.equal(s1B.sampleInto(2, st1B)[2].x, 205);
  assert.equal(s1B.sampleInto(3, st1B)[2].x, 305);

  // 4-line `rotateWithFather: true` chain matches a cold compile at `t = 3`.
  const chain4 = [
    lineX("R", 20, 0, 4),
    { ...lineX("A", 100, 100, 100, 0), rotateWithFather: true },
    { ...lineX("B", 50, 50, 100, 1), rotateWithFather: true },
    { ...lineX("C", 10, 10, 100, 2), rotateWithFather: true },
  ];
  const s1C = compileNew(chain4, t);
  const st1C = s1C.sampleInto(0, []);
  const rotMid = {
    ...chain4[1],
    eventLayers: [
      { moveXEvents: [createEvent(0, 400, 0, 8)], rotateEvents: [createEvent(0, 90, 0, 6)] },
    ],
  };
  const ed1C = [chain4[0], rotMid, chain4[2], chain4[3]];
  s1C.compile(chartOf(ed1C), t, undefined, [1]);
  s1C.sampleInto(2, st1C);
  s1C.sampleInto(3, st1C);
  const cold1C = compileNew(ed1C, t).sampleInto(3, [])[3];
  assert.deepEqual([st1C[3].x, st1C[3].y, st1C[3].rotation], [cold1C.x, cold1C.y, cold1C.rotation]);

  // Static child under animated root going `non-origin -> origin -> origin -> non-origin`.
  const rootPulse = {
    ...createLine("Pulse"),
    eventLayers: [
      {
        moveXEvents: [createEvent(20, 0, 0, 2), createEvent(0, 0, 2, 4), createEvent(0, 40, 4, 6)],
      },
    ],
  };
  const pulseLines = [rootPulse, lineX("Mid", 100, 100, 100, 0), lineX("Leaf", 5, 5, 100, 1)];
  const sP = compileNew(pulseLines, sceneTempo(60));
  const stP = [];
  assert.equal(sP.sampleInto(0, stP)[2].x, 125);
  assert.equal(sP.sampleInto(2, stP)[2].x, 105);
  assert.equal(sP.sampleInto(3, stP)[2].x, 105);
  assert.equal(sP.lastSampleStats.parentComposeCount, 0);
  assert.equal(sP.sampleInto(6, stP)[2].x, 145);

  // Swapping lines on a reused buffer does not mutate static `lineSamples`.
  const swap0 = [lineX("L0", 10), lineX("L1", 20), lineX("L2", 100), lineX("L3", 0)];
  const sSwap = compileNew(swap0, t);
  const stSwap = sSwap.sampleInto(0, []);
  sSwap.compile(chartOf([swap0[1], { ...swap0[0], father: 2 }, swap0[2], swap0[3]]), t);
  sSwap.sampleInto(1, stSwap);
  assert.deepEqual([stSwap[0].x, stSwap[1].x], [20, 110]);
});

test("ChartDocument placeholder materialization and eviction preserve worldStateStatic and reused buffers", async () => {
  const tempo = sceneTempo(120);
  const sumBase = Object.fromEntries(
    "byteOffset byteLength noteCount startSeconds flags group".split(" ").map((k) => [k, 0]),
  );
  const sum = (index, id, father = -1) => ({
    ...sumBase,
    index,
    id,
    eventCount: 1,
    endSeconds: 2,
    digest: "",
    father,
  });
  const docLine = (name, x0, x1 = x0, end = 100, father = -1) => ({
    ...lineX(name, x0, x1, end, father),
    id: createChartObjectId(),
    rotateWithFather: undefined,
  });
  const makeDoc = (p, c, e) => {
    const raw = [p, c, e];
    const lines = [sum(0, p.id), sum(1, c.id, 0), sum(2, e.id)];
    return new ChartDocument({
      header: {
        META: createChart().META,
        BPMList: [{ bpm: 120, startTime: [0, 0, 1] }],
        extras: {},
        lineCount: 3,
      },
      index: {
        version: 1,
        headerDigest: "",
        lines,
        assetNames: [],
        totalBytes: 0,
        canonical: false,
      },
      provider: { lineCount: 3, readLine: async (i) => JSON.stringify(raw[i]) },
      initialLines: [p],
      maxCachedLines: 2,
    });
  };

  // Animated parent with placeholder static child materialization and reverse eviction.
  const docA = makeDoc(
    docLine("Parent", 0, 200, 4),
    docLine("Child", 50, 50, 100, 0),
    docLine("Extra", 0),
  );
  const sceneA = new SceneRuntime();
  sceneA.compile(docA.chart, tempo);
  const statesA = sceneA.sampleInto(0, []);
  assert.deepEqual([sceneA.isWorldStateStatic(1), statesA[1].x], [true, 0]);
  await docA.ensureLines([1]);
  sceneA.compile(docA.chart, tempo);
  assert.equal(sceneA.isWorldStateStatic(1), false);
  assert.deepEqual(
    [0, 1, 2].map((s) => sceneA.sampleInto(s, statesA)[1].x),
    [50, 150, 250],
  );

  // Reverse eviction back to placeholder restores `worldStateStatic(1) === true` and `EMPTY_LINE_STATE`.
  await docA.ensureLine(0);
  await docA.ensureLines([2]);
  assert.equal(docA.isLoaded(1), false);
  sceneA.compile(docA.chart, tempo);
  assert.deepEqual([sceneA.isWorldStateStatic(1), sceneA.sampleInto(2, statesA)[1].x], [true, 0]);

  // Static non-origin parent with placeholder child on a reused buffer stays writable.
  const docB = makeDoc(docLine("SP", 100), docLine("SC", 50, 50, 100, 0), docLine("SE", 0));
  const sceneB = new SceneRuntime();
  sceneB.compile(docB.chart, tempo);
  const statesB = sceneB.sampleInto(0, []);
  assert.equal(statesB[1].x, 0);
  await docB.ensureLines([1]);
  sceneB.compile(docB.chart, tempo);
  assert.equal(sceneB.sampleInto(1, statesB)[1].x, 150);
});

test("SceneRuntime enforces exclusive live noteStorageIdentity ownership across swaps and duplicate ids", () => {
  const tempo = sceneTempo();
  const makeLines = (n) =>
    Array.from({ length: n }, (_, i) => ({
      ...createLine(`L${i}`),
      notes: [{ ...createNote(1, i + 1, 0), positionX: i * 10, isFake: 0 }],
    }));
  const timesOf = (cache, s, t = tempo) =>
    cache.update(
      s.lines,
      s.orderLines.map((l) => l.notes),
      t,
    );

  // Budgeted plain swap (`L25 -> 0`) + `extendNotes` on slot 0 + full undo preserves combo & slot 25.
  const base26 = makeLines(26);
  const [sA, cacheA] = [compileNew(base26, tempo), new CompletionTimesCache()];
  assert.equal(timesOf(cacheA, sA).length, 26);
  compileBudget(sA, [base26[25], ...base26.slice(0, 25)], tempo, { maxLines: 12 });
  compileBudget(sA, [addNote(base26[25], 40), ...base26.slice(0, 25)], tempo, { maxLines: 12 });
  assert.deepEqual([sA.lines[25].notes.length, sA.lines[25].isNoteStorageValid], [1, true]);
  sA.compile(chartOf(base26), tempo);
  assert.deepEqual(
    [sA.hasDeferredCompile, sA.lines[25].notes.length, sA.lines[25].line === base26[25]],
    [false, 1, true],
  );
  assert.equal(timesOf(cacheA, sA).length, 26);

  // Budgeted `withEventLine` swap (`patchX(L14, 50) -> 0`) + `extendNotes` & visual edit leaves slot 14 intact.
  const base15 = makeLines(15);
  const evSwap = [patchX(base15[14], 50), ...base15.slice(1, 14), base15[0]];
  for (const edit of [
    (l) => addNote(l, 40),
    (l) => ({ ...l, notes: [{ ...l.notes[0], positionX: 999, isFake: 1 }] }),
  ]) {
    const sB = compileNew(base15, tempo);
    compileBudget(sB, evSwap, tempo, { maxLines: 1 });
    sB.compile(
      chartOf([edit(evSwap[0]), ...evSwap.slice(1)]),
      tempo,
      undefined,
      [0],
      [visualHint],
      { maxLines: 1 },
    );
    const n14 = sB.lines[14].notes[0].note;
    assert.deepEqual(
      [sB.lines[14].isNoteStorageValid, sB.lines[14].notes.length, n14.positionX, n14.isFake],
      [true, 1, 140, 0],
    );
  }

  // Duplicate line IDs with zero budget keep slot 0 valid across `extendNotes` and full rebuilds.
  const dup0 = {
    ...createLine("Dup"),
    id: "DUP",
    notes: [{ ...createNote(1, 2, 0), positionX: 10, isFake: 0 }],
  };
  const dupEv = patchX(dup0, 50);
  const sDup1 = compileNew([dup0], tempo);
  sDup1.compile(chartOf([dup0, dupEv]), tempo);
  sDup1.compile(chartOf([dup0, addNote(dupEv, 6)]), tempo, undefined, [1]);
  assert.deepEqual(
    [sDup1.hasDeferredCompile, sDup1.lines[0].isNoteStorageValid, sDup1.lines[0].notes.length],
    [false, true, 1],
  );
  const sDup2 = compileNew([dup0], tempo);
  const dupVis = { ...dup0, notes: [{ ...dup0.notes[0], positionX: 999, isFake: 1 }] };
  sDup2.compile(chartOf([dupEv, dupVis]), tempo, undefined, [1], [{ ...visualHint, lineIndex: 1 }]);
  const n0 = sDup2.lines[0].notes[0].note;
  assert.deepEqual(
    [sDup2.hasDeferredCompile, sDup2.lines[0].isNoteStorageValid, n0.positionX, n0.isFake],
    [false, true, 10, 0],
  );

  // Duplicate `line.id` + visual hint preserves note ownership across `!canPatch` and `canPatch` moves.
  const t120 = sceneTempo(120);
  const sharedBase = { ...createLine("DupSlot"), id: "DUP_SLOT" };
  const nAt = (b, positionX, isFake = 0) => ({ ...createNote(1, b, 0), positionX, isFake });
  const lA = { ...sharedBase, notes: [nAt(1, 10, 0), nAt(2, 20, 0)] };
  const lB = { ...sharedBase, notes: [nAt(1, 10, 0), nAt(10, 999, 1)] };
  const lAVis = { ...lA, notes: [{ ...lA.notes[0], positionX: 77 }, lA.notes[1]] };
  const lNew = { ...createLine("New"), notes: [nAt(6, 0, 0)] };
  for (const [nextLines, chg, slot, expectedTimes] of [
    [[lAVis], [0], 0, [0.5, 1]],
    [[lAVis, lB, createLine("Extra")], [0], 0, [0.5, 0.5, 1]],
    [[lNew, lAVis], [0, 1], 1, [0.5, 1, 3]],
  ]) {
    const [sDup, cacheDup] = [compileNew([lA, lB], t120), new CompletionTimesCache()];
    eq(timesOf(cacheDup, sDup, t120), [0.5, 0.5, 1]);
    sDup.compile(chartOf(nextLines), t120, undefined, chg, [{ ...visualHint, lineIndex: slot }]);
    const e1 = sDup.lines[slot].notes[1];
    eq([e1.start, e1.note.isFake, e1.note.positionX], [1, 0, 20]);
    eq(timesOf(cacheDup, sDup, t120), expectedTimes);
  }
  const lAEd = { ...lA, notes: [{ ...lA.notes[0], positionX: 11 }, lA.notes[1]] };
  const lBVis = { ...lB, notes: [{ ...lB.notes[0], positionX: 88 }, lB.notes[1]] };
  const [sSwapDup, cacheSwap] = [compileNew([lA, lB], t120), new CompletionTimesCache()];
  eq(timesOf(cacheSwap, sSwapDup, t120), [0.5, 0.5, 1]);
  sSwapDup.compile(chartOf([lAEd, lB]), t120, undefined, [0], [visualHint]);
  sSwapDup.compile(chartOf([lBVis, lAEd]), t120, undefined, [0, 1], [visualHint]);
  const eSwap = sSwapDup.lines[0].notes[1];
  eq([eSwap.start, eSwap.note.isFake, eSwap.note.positionX], [5, 1, 999]);
  eq(timesOf(cacheSwap, sSwapDup, t120), [0.5, 0.5, 1]);
});
