/**
 * High-level AI chart transforms produce valid transaction requests.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { buildChartTransformRequest } from "../../../core/edit/mcp/chartTransform.ts";
import { createChartApi } from "../../../core/edit/chart/api.ts";
import { createChart, createNote } from "../../../core/global/chart/chart.ts";
import { beatValue } from "../../../core/global/chart/timing/beat.ts";

function fixture() {
  const chart = createChart();
  const line = chart.judgeLineList[0];
  line.notes = [createNote(1, 1, 120), createNote(2, 1.5, -60, 2.2), createNote(1, 1.2, 0)];
  return createChartApi({ chart: () => chart });
}

test("mirror reflects non-centered notes in the beat range", () => {
  const result = buildChartTransformRequest(fixture(), {
    action: "mirror",
    fromBeat: 0,
    toBeat: 3,
  });
  assert.equal(result.ok, true);
  assert.equal(result.changedCount, 2);
  const updates = result.request.notes.update;
  assert.deepEqual(
    updates.map((item) => item.patch.positionX).sort((a, b) => a - b),
    [-120, 60],
  );
});

test("quantize snaps hold ends and notes to the grid", () => {
  const result = buildChartTransformRequest(fixture(), {
    action: "quantize",
    fromBeat: 0,
    toBeat: 3,
    grid: 0.5,
  });
  assert.equal(result.ok, true);
  const noteUpdates = result.request.notes.update;
  assert.ok(noteUpdates.length >= 2);
  const hold = noteUpdates.find((item) => item.patch.endTime !== undefined);
  assert.ok(hold);
  assert.equal(beatValue(hold.patch.endTime), 2);
  const snap = noteUpdates.find((item) => item.patch.startTime !== undefined);
  assert.ok(snap);
  assert.equal(beatValue(snap.patch.startTime), 1);
});

test("shift moves notes by deltaBeat and repeat duplicates them", () => {
  const shifted = buildChartTransformRequest(fixture(), {
    action: "shift",
    fromBeat: 0,
    toBeat: 3,
    deltaBeat: 1,
  });
  assert.equal(shifted.ok, true);
  assert.equal(shifted.request.notes.update.length, 3);
  assert.equal(beatValue(shifted.request.notes.update[0].patch.startTime), 2);

  const repeated = buildChartTransformRequest(fixture(), {
    action: "repeat",
    fromBeat: 0,
    toBeat: 3,
    deltaBeat: 4,
    count: 2,
  });
  assert.equal(repeated.ok, true);
  const inserts = repeated.request.notes.insert;
  assert.equal(inserts.length, 6);
  assert.equal(beatValue(inserts[0].note.startTime), 5);
  assert.equal(
    inserts.every((item) => item.note.id === undefined),
    true,
  );
});
