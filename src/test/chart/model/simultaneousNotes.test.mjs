/**
 * Incremental simultaneous-note detection: appends reuse cached note times,
 * while replacements and removals still match the whole-chart rule.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createChart, createLine, createNote } from "../../../core/global/chart/chart.ts";
import {
  simultaneousNotes,
  SimultaneousNotesCache,
} from "../../../core/global/chart/line/simultaneousNotes.ts";
import { TempoMap } from "../../../core/global/chart/timing/tempo.ts";

test("an appended note joins its time group without recomputing the line", () => {
  const chart = createChart();
  chart.judgeLineList = [];
  const first = createLine("First");
  first.notes = [createNote(1, 0, 0)];
  const second = createLine("Second");
  second.notes = [createNote(1, 2, 0)];
  chart.judgeLineList.push(first, second);
  const tempo = new TempoMap(chart.BPMList);
  const cache = new SimultaneousNotesCache();

  assert.equal(cache.update(chart, tempo).size, 0);

  const appended = createNote(1, 0, 1);
  const nextNotes = [...first.notes, appended];
  chart.judgeLineList[0] = { ...first, notes: nextNotes };
  const simultaneous = cache.update(chart, tempo);

  assert.deepEqual(new Set(simultaneous), new Set([first.notes[0], appended]));
  assert.deepEqual(new Set(simultaneous), simultaneousNotes(chart, tempo));
});

test("replacing and removing notes keep the incremental cache exact", () => {
  const chart = createChart();
  chart.judgeLineList = [];
  const first = createLine("First");
  first.notes = [createNote(1, 1, 0), createNote(1, 2, 0)];
  const second = createLine("Second");
  second.notes = [createNote(1, 1, 0), createNote(1, 3, 0)];
  chart.judgeLineList.push(first, second);
  const tempo = new TempoMap(chart.BPMList);
  const cache = new SimultaneousNotesCache();
  assert.deepEqual(new Set(cache.update(chart, tempo)), simultaneousNotes(chart, tempo));

  const replacement = createNote(1, 3, 1);
  chart.judgeLineList[0] = {
    ...first,
    notes: [first.notes[0], replacement],
  };
  assert.deepEqual(new Set(cache.update(chart, tempo)), simultaneousNotes(chart, tempo));

  chart.judgeLineList[1] = { ...chart.judgeLineList[1], notes: [] };
  assert.deepEqual(new Set(cache.update(chart, tempo)), simultaneousNotes(chart, tempo));
});

/** Valid version-2 `_reduxNoiseLine` payload matching `noiseLineSettings`. */
function validNoisePayload() {
  return {
    version: 2,
    invert: false,
    area: {
      bottomLeft: { x: -0.5, y: -0.5 },
      topRight: { x: 0.5, y: 0.5 },
      appearTime: [0, 0, 1],
      disappearTime: [8, 0, 1],
      activeIntervals: [{ startTime: [0, 0, 1], endTime: [8, 0, 1] }],
    },
  };
}

test("reversed Holds are excluded while non-Holds, zero-length Holds, and fake notes stay eligible", () => {
  const chart = createChart();
  chart.BPMList = [{ bpm: 120, startTime: [0, 0, 1] }];
  const line = createLine("Main");

  const loneTap = createNote(1, 2, 0);
  const reversedHold = { ...createNote(2, 2, 100), endTime: [1, 0, 1] };
  const reversedStringHold = { ...createNote(2, 2, 200), type: "2", endTime: [1, 0, 1] };

  const zeroTap = createNote(1, 4, 0);
  const zeroHold = { ...createNote(2, 4, 100), endTime: [4, 0, 1] };

  const invertedTap = { ...createNote(1, 6, 0), endTime: [1, 0, 1] };
  const staleDrag = { ...createNote(4, 6, 100), endTime: [20, 0, 1] };
  const missingEndFlick = { ...createNote(3, 6, 200), endTime: undefined };

  const strHoldTap = createNote(1, 8, 0);
  const validStrHold = { ...createNote(2, 8, 100), type: "2", endTime: [10, 0, 1] };

  const realTap = createNote(1, 10, 0);
  const fakeOne = { ...createNote(1, 10, 100), isFake: 1 };
  const fakeStr = { ...createNote(1, 10, 200), isFake: "1" };
  const fakeBool = { ...createNote(1, 10, 300), isFake: true };

  line.notes = [
    loneTap,
    reversedHold,
    reversedStringHold,
    zeroTap,
    zeroHold,
    invertedTap,
    staleDrag,
    missingEndFlick,
    strHoldTap,
    validStrHold,
    realTap,
    fakeOne,
    fakeStr,
    fakeBool,
  ];
  chart.judgeLineList = [line];

  const tempo = new TempoMap(chart.BPMList);
  const expected = new Set([
    zeroTap,
    zeroHold,
    invertedTap,
    staleDrag,
    missingEndFlick,
    strHoldTap,
    validStrHold,
    realTap,
    fakeOne,
    fakeStr,
    fakeBool,
  ]);

  assert.deepEqual(simultaneousNotes(chart, tempo), expected);
  assert.deepEqual(new Set(new SimultaneousNotesCache().update(chart, tempo)), expected);
  assert.deepEqual(reversedHold.endTime, [1, 0, 1]);
  assert.deepEqual(invertedTap.endTime, [1, 0, 1]);
  assert.deepEqual(staleDrag.endTime, [20, 0, 1]);
  assert.equal(missingEndFlick.endTime, undefined);
});

test("valid v2 noise lines are excluded while v1 and malformed noise lines stay included", () => {
  const chart = createChart();
  chart.BPMList = [{ bpm: 120, startTime: [0, 0, 1] }];

  const standard = createLine("Standard");
  const partnerV2 = createNote(1, 2, 0);
  const partnerV1 = createNote(1, 4, 0);
  const partnerBadV2 = createNote(1, 6, 0);
  standard.notes = [partnerV2, partnerV1, partnerBadV2];

  const noiseV2 = createLine("Noise V2");
  noiseV2._reduxNoiseLine = validNoisePayload();
  noiseV2.notes = [createNote(1, 2, 100)];

  const legacyV1 = createLine("Legacy V1");
  legacyV1._reduxNoiseLine = { version: 1 };
  const v1Note = createNote(1, 4, 100);
  legacyV1.notes = [v1Note];

  const badV2 = createLine("Malformed V2");
  badV2._reduxNoiseLine = {
    ...validNoisePayload(),
    area: { ...validNoisePayload().area, bottomLeft: { x: -1, y: -1 } },
  };
  const badV2Note = createNote(1, 6, 100);
  badV2.notes = [badV2Note];

  chart.judgeLineList = [standard, noiseV2, legacyV1, badV2];
  const tempo = new TempoMap(chart.BPMList);
  const expected = new Set([partnerV1, v1Note, partnerBadV2, badV2Note]);

  assert.deepEqual(simultaneousNotes(chart, tempo), expected);
  assert.deepEqual(new Set(new SimultaneousNotesCache().update(chart, tempo)), expected);
});

test("SimultaneousNotesCache purges and restores highlights on noise toggles with unchanged notes ref", () => {
  const chart = createChart();
  chart.BPMList = [{ bpm: 120, startTime: [0, 0, 1] }];
  const tempo = new TempoMap(chart.BPMList);
  const cache = new SimultaneousNotesCache();

  const lineA = createLine("A");
  const noteA = createNote(1, 2, 0);
  lineA.notes = [noteA];

  const sharedNotes = [createNote(1, 2, 100)];
  const lineB = createLine("B");
  lineB.notes = sharedNotes;
  chart.judgeLineList = [lineA, lineB];

  // Cloned line object with identical `notes` array reference.
  assert.deepEqual(new Set(cache.update(chart, tempo)), new Set([noteA, sharedNotes[0]]));
  chart.judgeLineList[1] = { ...lineB, _reduxNoiseLine: validNoisePayload() };
  assert.deepEqual(new Set(cache.update(chart, tempo)), new Set());
  assert.deepEqual(simultaneousNotes(chart, tempo), new Set());

  chart.judgeLineList[1] = { ...lineB };
  assert.deepEqual(new Set(cache.update(chart, tempo)), new Set([noteA, sharedNotes[0]]));
  assert.deepEqual(simultaneousNotes(chart, tempo), new Set([noteA, sharedNotes[0]]));

  // In-place toggle on the same line object, with and without `id`.
  const idlessLine = { notes: sharedNotes };
  chart.judgeLineList = [lineA, idlessLine];
  assert.deepEqual(new Set(cache.update(chart, tempo)), new Set([noteA, sharedNotes[0]]));

  idlessLine._reduxNoiseLine = validNoisePayload();
  assert.deepEqual(new Set(cache.update(chart, tempo)), new Set());
  assert.deepEqual(simultaneousNotes(chart, tempo), new Set());

  delete idlessLine._reduxNoiseLine;
  assert.deepEqual(new Set(cache.update(chart, tempo)), new Set([noteA, sharedNotes[0]]));
  assert.deepEqual(simultaneousNotes(chart, tempo), new Set([noteA, sharedNotes[0]]));

  lineA._reduxNoiseLine = validNoisePayload();
  assert.deepEqual(new Set(cache.update(chart, tempo)), new Set());
  delete lineA._reduxNoiseLine;
  assert.deepEqual(new Set(cache.update(chart, tempo)), new Set([noteA, sharedNotes[0]]));
});

test("SimultaneousNotesCache incremental appendsTo filters reversed Holds and keeps raw slot offsets", () => {
  const chart = createChart();
  chart.BPMList = [{ bpm: 120, startTime: [0, 0, 1] }];
  const baseTempo = new TempoMap(chart.BPMList);
  let secondsCalls = 0;
  const tempo = {
    seconds(beat) {
      secondsCalls += 1;
      return baseTempo.seconds(beat);
    },
  };

  const line = createLine("Append");
  const tap1 = createNote(1, 2, 0);
  line.notes = [tap1];
  chart.judgeLineList = [line];

  const cache = new SimultaneousNotesCache();
  assert.deepEqual(new Set(cache.update(chart, tempo)), new Set());
  assert.equal(secondsCalls, 1);

  const reversedHold = { ...createNote(2, 2, 50), endTime: [1, 0, 1] };
  chart.judgeLineList[0] = { ...line, notes: [tap1, reversedHold] };
  assert.deepEqual(new Set(cache.update(chart, tempo)), new Set());
  assert.equal(secondsCalls, 1, "appending a reversed Hold must not re-evaluate prefix or Hold");

  const tap2 = createNote(1, 2, 100);
  chart.judgeLineList[0] = { ...line, notes: [tap1, reversedHold, tap2] };
  assert.deepEqual(new Set(cache.update(chart, tempo)), new Set([tap1, tap2]));
  assert.equal(
    secondsCalls,
    2,
    "next append must slice from raw cached.length, not entries.length",
  );

  const invertedTap = { ...createNote(1, 4, 0), endTime: [1, 0, 1] };
  const zeroHold = { ...createNote(2, 4, 100), endTime: [4, 0, 1] };
  chart.judgeLineList[0] = {
    ...line,
    notes: [tap1, reversedHold, tap2, invertedTap, zeroHold],
  };
  assert.deepEqual(
    new Set(cache.update(chart, tempo)),
    new Set([tap1, tap2, invertedTap, zeroHold]),
  );
  assert.equal(secondsCalls, 4);

  // Replacing the reversed Hold with a valid Hold triggers a full line rebuild.
  const fixedHold = { ...createNote(2, 2, 50), endTime: [3, 0, 1] };
  chart.judgeLineList[0] = {
    ...line,
    notes: [tap1, fixedHold, tap2, invertedTap, zeroHold],
  };
  const rebuilt = new Set(cache.update(chart, tempo));
  assert.deepEqual(rebuilt, simultaneousNotes(chart, baseTempo));
  assert.deepEqual(rebuilt, new Set([tap1, fixedHold, tap2, invertedTap, zeroHold]));
});

test("SimultaneousNotesCache matches stateless output on sparse arrays, duplicate ids/refs, in-place push, and non-finite tempo", () => {
  const tempo = new TempoMap([{ bpm: 120, startTime: [0, 0, 1] }]);
  const cache = new SimultaneousNotesCache();

  const noteA = createNote(1, 2, 0);
  const noteB = createNote(1, 2, 100);
  const sparseNotesA = new Array(3);
  sparseNotesA[0] = undefined;
  sparseNotesA[2] = noteA;

  const dup1 = { id: "dup", notes: sparseNotesA };
  const dup2 = { id: "dup", notes: [noteB] };
  const emptyId1 = { id: "", notes: [createNote(1, 4, 0)] };
  const emptyId2 = { id: "", notes: [createNote(1, 4, 100)] };
  const sparseLines = new Array(6);
  sparseLines[0] = null;
  sparseLines[2] = dup1;
  sparseLines[3] = dup2;
  sparseLines[4] = emptyId1;
  sparseLines[5] = emptyId2;

  const chart = { judgeLineList: sparseLines };
  assert.deepEqual(new Set(cache.update(chart, tempo)), simultaneousNotes(chart, tempo));
  assert.deepEqual(
    new Set(cache.update(chart, tempo)),
    new Set([noteA, noteB, emptyId1.notes[0], emptyId2.notes[0]]),
  );

  // Removing one duplicate-id line evicts only that occurrence.
  chart.judgeLineList = [dup1, emptyId1, emptyId2];
  assert.deepEqual(new Set(cache.update(chart, tempo)), simultaneousNotes(chart, tempo));
  assert.deepEqual(
    new Set(cache.update(chart, tempo)),
    new Set([emptyId1.notes[0], emptyId2.notes[0]]),
  );

  // Duplicate line object reference.
  const sharedNote = createNote(1, 6, 0);
  const sharedLine = { id: "shared", notes: [sharedNote] };
  const dupRefChart = { judgeLineList: [sharedLine, sharedLine] };
  assert.deepEqual(
    new Set(cache.update(dupRefChart, tempo)),
    simultaneousNotes(dupRefChart, tempo),
  );
  assert.deepEqual(new Set(cache.update(dupRefChart, tempo)), new Set([sharedNote]));

  dupRefChart.judgeLineList = [sharedLine];
  assert.deepEqual(
    new Set(cache.update(dupRefChart, tempo)),
    simultaneousNotes(dupRefChart, tempo),
  );
  assert.deepEqual(new Set(cache.update(dupRefChart, tempo)), new Set());

  // In-place array mutation (`push`) invalidates the cached length snapshot.
  const pushedNote = createNote(1, 6, 200);
  sharedLine.notes.push(pushedNote);
  assert.deepEqual(
    new Set(cache.update(dupRefChart, tempo)),
    simultaneousNotes(dupRefChart, tempo),
  );
  assert.deepEqual(new Set(cache.update(dupRefChart, tempo)), new Set([sharedNote, pushedNote]));

  // Non-finite tempo output and overflowing microsecond scales never collide in Map buckets.
  const nanTempo = { seconds: () => Number.NaN };
  assert.deepEqual(simultaneousNotes(dupRefChart, nanTempo), new Set());
  assert.deepEqual(new Set(cache.update(dupRefChart, nanTempo)), new Set());

  const overflowTempo = { seconds: () => 1e305 };
  assert.deepEqual(simultaneousNotes(dupRefChart, overflowTempo), new Set());
  assert.deepEqual(new Set(cache.update(dupRefChart, overflowTempo)), new Set());
});

test("SimultaneousNotesCache ignores Array.prototype pollution when duplicate line buckets grow", () => {
  const tempo = new TempoMap([{ bpm: 120, startTime: [0, 0, 1] }]);

  // Crash mode: duplicate line id grows bucket from length 1 to 2 while Array.prototype[1] is polluted.
  const crashCache = new SimultaneousNotesCache();
  const noteA = createNote(1, 2, 0);
  const noteB = createNote(1, 2, 100);
  const lineA = { id: "dup", notes: [noteA] };
  const lineB = { id: "dup", notes: [noteB] };
  assert.deepEqual(new Set(crashCache.update({ judgeLineList: [lineA] }, tempo)), new Set());

  Array.prototype[1] = createNote(1, 4, 0);
  try {
    const chart = { judgeLineList: [lineA, lineB] };
    assert.deepEqual(new Set(crashCache.update(chart, tempo)), simultaneousNotes(chart, tempo));
    assert.deepEqual(new Set(crashCache.update(chart, tempo)), new Set([noteA, noteB]));
  } finally {
    delete Array.prototype[1];
  }

  // Silent corruption mode: duplicate line reference grows bucket while Array.prototype[1] mimics a cached slot.
  const corruptCache = new SimultaneousNotesCache();
  const sharedNote = createNote(1, 2, 0);
  const sharedLine = { notes: [sharedNote] };
  assert.deepEqual(new Set(corruptCache.update({ judgeLineList: [sharedLine] }, tempo)), new Set());

  Array.prototype[1] = { notes: sharedLine.notes, length: sharedLine.notes.length, entries: [] };
  try {
    const chart = { judgeLineList: [sharedLine, sharedLine] };
    assert.deepEqual(new Set(corruptCache.update(chart, tempo)), simultaneousNotes(chart, tempo));
    assert.deepEqual(new Set(corruptCache.update(chart, tempo)), new Set([sharedNote]));
  } finally {
    delete Array.prototype[1];
  }
});
