/** Unit tests for atomic `chart.blockAreaList` editing helpers. */
import assert from "node:assert/strict";
import test from "node:test";
import { EditorSession } from "../../../core/edit/session/session.ts";
import {
  selectBlockArea,
  selectedBlockAreaId,
} from "../../../core/edit/noise/blockAreaSelection.ts";
import {
  addActiveInterval,
  createBlockArea,
  deleteBlockArea,
  duplicateActiveInterval,
  duplicateBlockArea,
  removeActiveInterval,
  repeatActiveInterval,
  translateBlockArea,
  updateActiveInterval,
  updateBlockAreaProps,
} from "../../../core/edit/noise/blockAreaEdits.ts";
import { createChart } from "../../../core/global/chart/chart.ts";
import {
  BLOCK_AREA_EVENT_TRACKS,
  isBlockAreaInverted,
} from "../../../core/global/chart/noise/blockArea.ts";
import {
  DEFAULT_NOISE_READY_FLASH,
  createDefaultBlockArea,
} from "../../../core/global/chart/noise/blockAreaFactory.ts";
import { isChartObjectId } from "../../../core/global/chart/identity.ts";

function makeSession(overrides = {}) {
  const chart = { ...createChart(), ...overrides };
  return new EditorSession(chart);
}

test("createBlockArea appends a default area, selects it, and undoes in one step", () => {
  selectBlockArea(null);
  const session = makeSession();
  const beforeChart = session.chart;

  const created = createBlockArea(session, {
    name: "Intro",
    color: "#33AAFF",
    isInvert: true,
    appearTime: [2, 0, 1],
    disappearTime: [12, 0, 1],
    bottomLeft: { x: -100, y: -60 },
    topRight: { x: 100, y: 60 },
    activeIntervals: [{ startTime: [2, 0, 1], endTime: [4, 0, 1], readyFlash: 0.25, noteTag: "a" }],
  });

  assert.equal(created.ok, true);
  assert.equal(created.index, 0);
  assert.ok(isChartObjectId(created.id));
  assert.equal(beforeChart.blockAreaList, undefined);
  assert.equal(session.chart.blockAreaList?.length, 1);
  assert.equal(selectedBlockAreaId.get(), created.id);
  assert.equal(created.area?.Name, "Intro");
  assert.equal(created.area?.color, "#33AAFF");
  assert.equal(created.area?.isInvert, true);
  assert.deepEqual(created.area?.bottomLeft, { x: -100, y: -60 });
  assert.deepEqual(created.area?.topRight, { x: 100, y: 60 });
  assert.equal(created.area?.activeIntervals[0]?.noteTag, "a");

  const invalidColor = createBlockArea(session, { color: "not-a-color" });
  assert.equal(invalidColor.ok, false);
  assert.equal(invalidColor.error, "invalid_color");

  const invalidRange = createBlockArea(session, {
    appearTime: [8, 0, 1],
    disappearTime: [4, 0, 1],
  });
  assert.equal(invalidRange.ok, false);
  assert.equal(invalidRange.error, "invalid_time_range");

  assert.equal(session.travel("undo"), true);
  assert.equal(session.chart.blockAreaList, undefined);
});

test("noise areas reject notes on both create and update paths", () => {
  const session = makeSession();
  const created = createBlockArea(session, { notes: [] });
  assert.equal(created.ok, false);
  assert.equal(created.error, "notes_forbidden");
  const valid = createBlockArea(session);
  assert.equal(valid.ok, true);
  const updated = updateBlockAreaProps(session, valid.id, { notes: [] });
  assert.equal(updated.ok, false);
  assert.equal(updated.error, "notes_forbidden");
});

test("duplicateBlockArea deep-clones unknown fields, advanced event fields, and assigns fresh IDs", () => {
  selectBlockArea(null);
  const session = makeSession();
  const created = createBlockArea(session, { name: "Source" });
  assert.equal(created.ok, true);

  const source = structuredClone(session.chart.blockAreaList[0]);
  source.customMeta = { layer: "fx" };
  source.moveXEvents[0].anchor = { x: 12, y: -8 };
  source.moveXEvents[0].transformStart = 0.2;
  source.moveXEvents[0].transformEnd = 0.8;
  source.moveXEvents[0].transformStep = true;
  session.commitChart("seed metadata", { ...session.chart, blockAreaList: [source] });
  const originalIds = new Set([
    source.id,
    ...BLOCK_AREA_EVENT_TRACKS.flatMap((track) => source[track].map((event) => event.id)),
  ]);

  const duplicated = duplicateBlockArea(session, source.id);
  assert.equal(duplicated.ok, true);
  assert.equal(duplicated.index, 1);
  assert.notEqual(duplicated.id, source.id);
  assert.equal(selectedBlockAreaId.get(), duplicated.id);
  assert.deepEqual(duplicated.area?.customMeta, { layer: "fx" });
  assert.deepEqual(duplicated.area?.moveXEvents[0]?.anchor, { x: 12, y: -8 });
  assert.equal(duplicated.area?.moveXEvents[0]?.transformStart, 0.2);
  assert.equal(duplicated.area?.moveXEvents[0]?.transformEnd, 0.8);
  assert.equal(duplicated.area?.moveXEvents[0]?.transformStep, true);
  assert.notEqual(duplicated.area?.customMeta, source.customMeta);

  for (const track of BLOCK_AREA_EVENT_TRACKS) {
    const event = duplicated.area[track][0];
    assert.ok(isChartObjectId(event.id));
    assert.equal(originalIds.has(event.id), false);
  }

  assert.equal(session.travel("undo"), true);
  assert.equal(session.chart.blockAreaList?.length, 1);
});

test("deleteBlockArea updates selection to neighbour or clears when empty", () => {
  selectBlockArea(null);
  const session = makeSession();
  const first = createBlockArea(session, { name: "A" });
  const second = createBlockArea(session, { name: "B" });
  const third = createBlockArea(session, { name: "C" });
  assert.equal(selectedBlockAreaId.get(), third.id);

  assert.equal(deleteBlockArea(session, third.id), true);
  assert.equal(session.chart.blockAreaList?.length, 2);
  assert.equal(selectedBlockAreaId.get(), second.id);

  assert.equal(deleteBlockArea(session, first.id), true);
  assert.equal(session.chart.blockAreaList?.length, 1);
  assert.equal(selectedBlockAreaId.get(), second.id);

  assert.equal(deleteBlockArea(session, second.id), true);
  assert.equal(session.chart.blockAreaList?.length, 0);
  assert.equal(selectedBlockAreaId.get(), null);

  assert.equal(deleteBlockArea(session, "missing"), false);
  assert.equal(session.travel("undo"), true);
  assert.equal(session.chart.blockAreaList?.length, 1);
});

test("updateBlockAreaProps validates inputs, clears color, and keeps unknown and advanced fields", () => {
  const session = makeSession();
  const created = createBlockArea(session, {
    name: "Old",
    color: [255, 100, 50],
    appearTime: [1, 0, 1],
    disappearTime: [10, 0, 1],
  });
  const seeded = structuredClone(session.chart.blockAreaList[0]);
  seeded.extraFlag = "keep-me";
  seeded.rotateEvents[0].anchor = { x: 5, y: 6 };
  seeded.rotateEvents[0].transformStart = 0.5;
  session.commitChart("seed", { ...session.chart, blockAreaList: [seeded] });

  const badTime = updateBlockAreaProps(session, created.id, {
    appearTime: [12, 0, 1],
    disappearTime: [4, 0, 1],
  });
  assert.equal(badTime.ok, false);
  assert.equal(badTime.error, "invalid_time_range");

  const negativeTime = updateBlockAreaProps(session, created.id, {
    appearTime: [-1, 0, 1],
  });
  assert.equal(negativeTime.ok, false);
  assert.equal(negativeTime.error, "invalid_beat");

  const badColor = updateBlockAreaProps(session, created.id, { color: "rgb(1,2,3)" });
  assert.equal(badColor.ok, false);
  assert.equal(badColor.error, "invalid_color");

  const badPoint = updateBlockAreaProps(session, created.id, {
    bottomLeft: { x: Number.NaN, y: 0 },
  });
  assert.equal(badPoint.ok, false);
  assert.equal(badPoint.error, "invalid_point");

  const updated = updateBlockAreaProps(session, created.id, {
    Name: "New",
    color: null,
    isInvert: true,
    appearTime: [2, 0, 1],
    disappearTime: [20, 0, 1],
    bottomLeft: { x: -200, y: -120 },
    topRight: { x: 200, y: 120 },
  });
  assert.equal(updated.ok, true);
  assert.equal(updated.area?.Name, "New");
  assert.equal(Object.hasOwn(updated.area, "color"), false);
  assert.equal(updated.area?.isInvert, true);
  assert.deepEqual(updated.area?.appearTime, [2, 0, 1]);
  assert.deepEqual(updated.area?.disappearTime, [20, 0, 1]);
  assert.equal(updated.area?.extraFlag, "keep-me");
  assert.deepEqual(updated.area?.rotateEvents[0]?.anchor, { x: 5, y: 6 });
  assert.equal(updated.area?.rotateEvents[0]?.transformStart, 0.5);

  assert.equal(session.travel("undo"), true);
  assert.equal(session.chart.blockAreaList[0].Name, "Old");
  assert.deepEqual(session.chart.blockAreaList[0].color, [255, 100, 50]);
});

test("interval helpers add, duplicate, repeat, update, remove with undo and preserve extras", () => {
  const session = makeSession();
  const created = createBlockArea(session, {
    appearTime: [2, 0, 1],
    disappearTime: [32, 0, 1],
  });
  const id = created.id;

  const missingBase = repeatActiveInterval(session, id, { count: 2, stepBeats: 2 });
  assert.equal(missingBase.ok, false);
  assert.equal(missingBase.error, "missing_base_interval");

  // Default start uses max(appearTime, currentBeat), default end is start + 4, readyFlash is 0.5.
  const addedDefault = addActiveInterval(session, id, undefined, { currentBeat: 1 });
  assert.equal(addedDefault.ok, true);
  assert.deepEqual(addedDefault.area?.activeIntervals[0], {
    startTime: [2, 0, 1],
    endTime: [6, 0, 1],
    readyFlash: DEFAULT_NOISE_READY_FLASH,
  });

  // Explicit duplicate interval is allowed without merging and keeps extra fields.
  const addedCustom = addActiveInterval(session, id, {
    startTime: [2, 0, 1],
    endTime: [3, 0, 1],
    readyFlash: false,
    tag: "pulse",
  });
  assert.equal(addedCustom.ok, true);
  assert.equal(addedCustom.area?.activeIntervals.length, 2);
  assert.equal(addedCustom.area?.activeIntervals[1]?.tag, "pulse");

  const dup = duplicateActiveInterval(session, id, 1);
  assert.equal(dup.ok, true);
  assert.equal(dup.addedCount, 1);
  assert.deepEqual(dup.area?.activeIntervals[2], {
    startTime: [3, 0, 1],
    endTime: [4, 0, 1],
    readyFlash: false,
    tag: "pulse",
  });

  const repeated = repeatActiveInterval(session, id, {
    intervalIndex: 1,
    count: 3,
    stepBeats: [1, 1, 2],
  });
  assert.equal(repeated.ok, true);
  assert.equal(repeated.addedCount, 3);
  assert.deepEqual(
    repeated.area?.activeIntervals.slice(2, 5).map((item) => [item.startTime, item.endTime]),
    [
      [
        [3, 1, 2],
        [4, 1, 2],
      ],
      [
        [5, 0, 1],
        [6, 0, 1],
      ],
      [
        [6, 1, 2],
        [7, 1, 2],
      ],
    ],
  );
  assert.equal(repeated.area?.activeIntervals[2]?.readyFlash, false);
  assert.equal(repeated.area?.activeIntervals[2]?.tag, "pulse");

  // Single undo reverts the entire repeat batch.
  assert.equal(session.travel("undo"), true);
  assert.equal(session.chart.blockAreaList[0].activeIntervals.length, 3);

  const patched = updateActiveInterval(session, id, 1, {
    startTime: [2, 1, 2],
    endTime: [4, 0, 1],
    readyFlash: 0.2,
  });
  assert.equal(patched.ok, true);
  assert.deepEqual(patched.area?.activeIntervals[1], {
    startTime: [2, 1, 2],
    endTime: [4, 0, 1],
    readyFlash: 0.2,
    tag: "pulse",
  });

  const clearedFlash = updateActiveInterval(session, id, 1, { readyFlash: undefined });
  assert.equal(clearedFlash.ok, true);
  assert.equal(Object.hasOwn(clearedFlash.area?.activeIntervals[1], "readyFlash"), false);
  assert.equal(clearedFlash.area?.activeIntervals[1]?.tag, "pulse");

  const removed = removeActiveInterval(session, id, 1);
  assert.equal(removed.ok, true);
  assert.equal(removed.area?.activeIntervals.length, 2);

  assert.equal(session.travel("undo"), true);
  assert.equal(session.chart.blockAreaList[0].activeIntervals.length, 3);
});

test("writes canonical inversion and translates move tracks plus explicit anchors atomically", () => {
  const area = createDefaultBlockArea({ name: "Legacy", width: 300, height: 300 });
  delete area.isInvert;
  area.isSubtract = true;
  area.moveXEvents = [
    {
      id: "move-x",
      startTime: [0, 0, 1],
      endTime: [4, 0, 1],
      start: 10,
      end: 30,
      easingType: 1,
    },
  ];
  area.moveYEvents = [
    {
      id: "move-y",
      startTime: [0, 0, 1],
      endTime: [4, 0, 1],
      start: -5,
      end: 15,
      easingType: 1,
    },
  ];
  area.scaleXEvents = [
    {
      id: "scale-x",
      startTime: [0, 0, 1],
      endTime: [4, 0, 1],
      start: 1,
      end: 1,
      easingType: 1,
      anchor: { x: -150, y: 0 },
    },
  ];
  area.rotateEvents = [
    {
      id: "rotate",
      startTime: [0, 0, 1],
      endTime: [4, 0, 1],
      start: 0,
      end: 0,
      easingType: 1,
      anchor: { x: 120, y: -40 },
    },
  ];
  const session = new EditorSession({ ...createChart(), blockAreaList: [area] });

  assert.equal(updateBlockAreaProps(session, area.id, { isInvert: false }).ok, true);
  let edited = session.chart.blockAreaList[0];
  assert.equal(isBlockAreaInverted(edited), false);
  assert.equal(Object.hasOwn(edited, "isSubtract"), false);

  assert.equal(translateBlockArea(session, area.id, 50, -20).ok, true);
  edited = session.chart.blockAreaList[0];
  assert.deepEqual(edited.bottomLeft, { x: -100, y: -170 });
  assert.deepEqual(edited.topRight, { x: 200, y: 130 });
  assert.deepEqual(
    edited.moveXEvents.map((event) => [event.start, event.end]),
    [[60, 80]],
  );
  assert.deepEqual(
    edited.moveYEvents.map((event) => [event.start, event.end]),
    [[-25, -5]],
  );
  assert.deepEqual(edited.scaleXEvents[0].anchor, { x: -100, y: -20 });
  assert.deepEqual(edited.rotateEvents[0].anchor, { x: 170, y: -60 });
  assert.equal(session.travel("undo"), true);
  assert.deepEqual(session.chart.blockAreaList[0].bottomLeft, { x: -150, y: -150 });
  assert.deepEqual(session.chart.blockAreaList[0].scaleXEvents[0].anchor, {
    x: -150,
    y: 0,
  });
});
