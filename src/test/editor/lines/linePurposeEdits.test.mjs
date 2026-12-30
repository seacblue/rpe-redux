/** Folder purpose edits: conflicts, skips, and immutability of the input chart. */
import assert from "node:assert/strict";
import test from "node:test";
import { applyLinePurpose } from "../../../core/global/chart/line/linePurposeEdits.ts";

/** A minimal chart with one declared folder. */
function chartWith(lines) {
  return {
    META: { name: "Purpose fixture" },
    BPMList: [{ bpm: 120, startTime: [0, 0, 1] }],
    judgeLineGroup: ["Default"],
    judgeLineList: lines,
  };
}

/** A standard line with a default texture and an empty event layer. */
function line(overrides = {}) {
  return { Name: "Line", Texture: "line.png", notes: [], eventLayers: [{}], ...overrides };
}

/** One tap note at beat 0. */
function note() {
  return { startTime: [0, 0, 1], endTime: [1, 0, 1], start: 0, end: 0, type: 1 };
}

/** One transform event at beat 0. */
function event() {
  return { startTime: [0, 0, 1], endTime: [1, 0, 1], start: 0, end: 0 };
}

test("standard clears custom texture and UI binding without touching notes", () => {
  const chart = chartWith([
    line({
      Texture: "cover.png",
      attachUI: "score",
      notes: [note()],
    }),
  ]);
  const before = structuredClone(chart);
  const result = applyLinePurpose(chart, [0], "standard");
  const next = result.chart.judgeLineList[0];
  assert.deepEqual(result.changed, [0]);
  assert.equal(next.Texture, "line.png");
  assert.equal(next.attachUI, undefined);
  assert.equal(next.notes.length, 1);
  assert.deepEqual(result.conflicts, {
    lines: 1,
    notes: 0,
    alphaEvents: 0,
    speedEvents: 0,
    textures: 1,
    uiBindings: 1,
  });
  assert.notEqual(result.chart, chart);
  assert.deepEqual(chart, before);
});

test("legacy noise purposes are rejected without creating a marker", () => {
  const chart = chartWith([line()]);
  const before = structuredClone(chart);
  assert.throws(() => applyLinePurpose(chart, [0], "noise"), /Only the standard line purpose/);
  assert.throws(() => applyLinePurpose(chart, [0], "inverted"), /Only the standard line purpose/);
  assert.deepEqual(chart, before);
});

test("text lines are skipped and reported", () => {
  const chart = chartWith([
    line({ extended: { textEvents: [event()] } }),
    line({ Texture: "cover.png" }),
  ]);
  const result = applyLinePurpose(chart, [0, 1], "standard");
  assert.deepEqual(result.changed, [1]);
  assert.deepEqual(result.skipped, [{ index: 0, reason: "text" }]);
  assert.equal(result.chart.judgeLineList[0], chart.judgeLineList[0]);
  assert.equal(result.conflicts.textures, 1);
});

test("out-of-range, duplicate, and non-integer indices are ignored", () => {
  const chart = chartWith([line({ Texture: "cover.png" })]);
  const result = applyLinePurpose(chart, [-1, 0, 0, 1, 1.5], "standard");
  assert.deepEqual(result.changed, [0]);
  assert.equal(result.conflicts.lines, 1);
  assert.equal(result.conflicts.textures, 1);
  const empty = applyLinePurpose(chart, [-1, 4, 0.5], "standard");
  assert.deepEqual(empty.changed, []);
  assert.equal(empty.chart, chart);
});

test("the pure edit never mutates its input chart", () => {
  const chart = chartWith([
    line({ notes: [note()], Texture: "cover.png" }),
    line({ extended: { textEvents: [event()] } }),
  ]);
  const before = structuredClone(chart);
  applyLinePurpose(chart, [0, 1], "standard");
  assert.deepEqual(chart, before);
});
