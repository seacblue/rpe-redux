/** Recording folds later edits of freshly created notes/events into the create step. */
import assert from "node:assert/strict";
import test from "node:test";
import { mergeCreatedObjectEdits } from "../../../core/edit/session/macroCreateMerge.ts";
import {
  inferMacroPayloadFromChartDiff,
  isMacroActionPayload,
} from "../../../core/edit/session/macroPayload.ts";

const note = {
  type: 1,
  startTime: [2, 0, 1],
  endTime: [2, 0, 1],
  positionX: 60,
};
const noteMatcher = {
  index: 4,
  type: 1,
  startTime: [2, 0, 1],
  endTime: [2, 0, 1],
  positionX: 60,
};

function step(historyId, payload, affectedCount = 1) {
  return {
    historyId,
    label: `Step ${historyId}`,
    affectedCount,
    at: historyId,
    replayable: true,
    payload,
  };
}

test("creating a note then moving and updating it stays one create step with final fields", () => {
  const merged = mergeCreatedObjectEdits([
    step(1, { kind: "notes.create", lineIndex: 0, notes: [note] }),
    step(2, {
      kind: "notes.move",
      lineIndex: 0,
      deltaBeat: [1, 0, 1],
      deltaX: 24,
      targets: [noteMatcher],
      scope: "selection",
    }),
    step(3, {
      kind: "notes.update",
      lineIndex: 0,
      patch: { speed: 2, type: 3 },
      targets: [{ ...noteMatcher, startTime: [3, 0, 1], endTime: [3, 0, 1], positionX: 84 }],
      scope: "explicit",
    }),
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].historyId, 1);
  assert.equal(merged[0].payload.kind, "notes.create");
  assert.deepEqual(merged[0].payload.notes[0], {
    ...note,
    startTime: [3, 0, 1],
    endTime: [3, 0, 1],
    positionX: 84,
    type: 3,
    speed: 2,
  });
});

test("a note created then deleted cancels out before conversion", () => {
  const merged = mergeCreatedObjectEdits([
    step(1, { kind: "notes.create", lineIndex: 0, notes: [note] }),
    step(2, {
      kind: "notes.delete",
      lineIndex: 0,
      targets: [noteMatcher],
      scope: "selection",
    }),
  ]);
  assert.deepEqual(merged, []);
});

test("events created then patched merge on the same track", () => {
  const merged = mergeCreatedObjectEdits([
    step(1, {
      kind: "events.create",
      lineIndex: 0,
      layerIndex: 0,
      eventType: "moveX",
      events: [{ startTime: [0, 0, 1], endTime: [1, 0, 1], start: 0, end: 10 }],
    }),
    step(2, {
      kind: "events.update",
      lineIndex: 0,
      layerIndex: 0,
      eventType: "moveX",
      patch: { end: 25 },
      targets: [{ index: 3, startTime: [0, 0, 1], endTime: [1, 0, 1] }],
      scope: "selection",
    }),
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].payload.kind, "events.create");
  assert.deepEqual(merged[0].payload.events[0], {
    startTime: [0, 0, 1],
    endTime: [1, 0, 1],
    start: 0,
    end: 25,
  });
});

test("partial cross-line movement keeps both original steps instead of dropping a note", () => {
  const second = { ...note, positionX: 120 };
  const merged = mergeCreatedObjectEdits([
    step(1, { kind: "notes.create", lineIndex: 0, notes: [note, second] }, 2),
    step(2, {
      kind: "notes.move",
      lineIndex: 0,
      deltaBeat: [0, 0, 1],
      deltaX: 8,
      targetLineDelta: 1,
      targets: [noteMatcher],
    }),
  ]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].payload.kind, "notes.create");
  assert.equal(merged[0].payload.notes.length, 2);
  assert.equal(merged[1].payload.kind, "notes.move");
});

test("BPM-list replacement is not a macro action or inferred payload anymore", () => {
  assert.equal(isMacroActionPayload({ kind: "bpm.replace", bpmList: [] }), false);
  const before = {
    META: {},
    judgeLineList: [],
    BPMList: [{ bpm: 120, startTime: [0, 0, 1] }],
  };
  const after = {
    ...before,
    BPMList: [{ bpm: 150, startTime: [0, 0, 1] }],
  };
  assert.equal(inferMacroPayloadFromChartDiff(before, after), undefined);
});
