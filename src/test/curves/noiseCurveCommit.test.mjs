/**
 * Verifies native noise-area curve generation: exact BigInt rational cuts,
 * boundary-trimming overlap splices, single & 31-area atomic undo/redo,
 * unique event ids, copy-on-write preservation, 16,000 event cap, negative beat
 * and lock rejection, visibility diagnostics, and target resolution.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createChart, createEvent } from "../../core/global/chart/chart.ts";
import { createDefaultBlockArea } from "../../core/global/chart/noise/blockAreaFactory.ts";
import { beatValue } from "../../core/global/chart/timing/beat.ts";
import {
  buildCurveEventPieces,
  rationalBeatAtStep,
  spliceTrackEvents,
} from "../../core/global/chart/trajectory/curvePathPieces.ts";
import { TempoMap } from "../../core/global/chart/timing/tempo.ts";
import { commitJudgeLineCurveEvents } from "../../core/edit/events/curveEventCommit.ts";
import { resolveCurveTarget } from "../../core/edit/events/curveTarget.ts";
import {
  commitNoiseCurveEvents,
  MAX_NOISE_CURVE_BATCH_EVENTS,
  planNoiseCurveWrite,
  SOFT_WARN_NOISE_CURVE_BATCH_EVENTS,
} from "../../core/edit/noise/noiseCurveCommit.ts";
import { registerSessionLockChecker } from "../../core/edit/session/collaborationLockSeam.ts";
import {
  EditorSession,
  noiseActiveIntervalKey,
  noiseTrackEventKey,
} from "../../core/edit/session/session.ts";

/** Build a chart populated with `count` native noise areas carrying distinct names and extras. */
function chartWithNoiseAreas(count, configure) {
  const chart = createChart();
  chart.blockAreaList = Array.from({ length: count }, (unused, index) => {
    const area = createDefaultBlockArea({
      name: `Area ${index}`,
      appearTime: [0, 0, 1],
      disappearTime: [64, 0, 1],
      activeIntervals: [{ startTime: [0, 0, 1], endTime: [32, 0, 1], readyFlash: 0.5 }],
    });
    area.customTag = `tag-${index}`;
    if (configure) {
      configure(area, index);
    }
    return area;
  });
  return chart;
}

/** Build `count + 1` linear samples along a diagonal path. */
function diagonalSamples(count, xStart = -300, xEnd = 300, yStart = -150, yEnd = 150) {
  return Array.from({ length: count + 1 }, (unused, index) => {
    const t = index / count;
    return {
      x: xStart + (xEnd - xStart) * t,
      y: yStart + (yEnd - yStart) * t,
    };
  });
}

test("buildCurveEventPieces produces exact BigInt rational beats and standard RPE defaults", () => {
  const events = buildCurveEventPieces([0, 100, 200, 300], [0, 0, 1], [1, 0, 1], {
    fit: false,
    tolerance: 1,
  });

  assert.equal(events.length, 3);
  assert.deepEqual(events[0].startTime, [0, 0, 1]);
  assert.deepEqual(events[0].endTime, [0, 1, 3]);
  assert.deepEqual(events[1].startTime, [0, 1, 3]);
  assert.deepEqual(events[1].endTime, [0, 2, 3]);
  assert.deepEqual(events[2].startTime, [0, 2, 3]);
  assert.deepEqual(events[2].endTime, [1, 0, 1]);

  for (const event of events) {
    assert.equal(event.easingType, 1);
    assert.equal(event.easingLeft, 0);
    assert.equal(event.easingRight, 1);
    assert.equal(event.bezier, 0);
    assert.deepEqual(event.bezierPoints, [0, 0, 1, 1]);
    assert.equal(event.linkgroup, 0);
    assert.equal("anchor" in event, false);
    assert.equal(typeof event.id, "string");
  }
});

test("spliceTrackEvents trims crossing events with exact rational cuts and preserves touching bounds", () => {
  const touchingLeft = createEvent(-50, -50, [0, 0, 1], [2, 0, 1]);
  const crossing = createEvent(0, 100, [1, 0, 1], [5, 0, 1]);
  const touchingRight = createEvent(200, 200, [4, 0, 1], [6, 0, 1]);
  const incoming = buildCurveEventPieces([10, 20], [2, 0, 1], [4, 0, 1], {
    fit: false,
    tolerance: 1,
  });

  const spliced = spliceTrackEvents(
    [touchingLeft, crossing, touchingRight],
    incoming,
    [2, 0, 1],
    [4, 0, 1],
    { mode: "trim" },
  );

  assert.equal(spliced.clippedEvents, 2);
  assert.ok(spliced.events.includes(touchingLeft));
  assert.ok(spliced.events.includes(touchingRight));

  const leftResidual = spliced.events.find(
    (entry) => beatValue(entry.startTime) === 1 && beatValue(entry.endTime) === 2,
  );
  const rightResidual = spliced.events.find(
    (entry) => beatValue(entry.startTime) === 4 && beatValue(entry.endTime) === 5,
  );
  assert.ok(leftResidual, "left surviving segment is preserved");
  assert.ok(rightResidual, "right surviving segment is preserved");
  assert.equal(leftResidual.start, 0);
  assert.equal(leftResidual.end, 25);
  assert.equal(rightResidual.start, 75);
  assert.equal(rightResidual.end, 100);
  assert.notEqual(leftResidual.id, rightResidual.id, "split halves receive distinct ids");
});

test("trim rejects crossing events that cannot be split instead of deleting out-of-range motion", () => {
  const tempo = new TempoMap([{ bpm: 120, startTime: [0, 0, 1] }]);
  const bezier = {
    ...createEvent(0, 100, [0, 0, 1], [8, 0, 1]),
    bezier: 1,
    bezierPoints: [0, 0, 1, 1],
  };
  const anchored = { ...createEvent(0, 100, [0, 0, 1], [8, 0, 1]), anchor: 1 };
  for (const event of [bezier, anchored]) {
    assert.throws(
      () => spliceTrackEvents([event], [], [2, 0, 1], [4, 0, 1], { mode: "trim", tempo }),
      /curve\.range\.unsplittable/,
    );
  }

  const chart = chartWithNoiseAreas(1, (area) => {
    area.moveXEvents = [bezier];
  });
  const plan = planNoiseCurveWrite(chart, {
    targets: [0],
    samples: diagonalSamples(4),
    startBeat: [2, 0, 1],
    endBeat: [4, 0, 1],
    fit: false,
    fitTolerance: 1,
  });
  assert.equal(plan.ok, false);
  assert.equal(plan.error, "curve.range.unsplittable");
  assert.equal(chart.blockAreaList[0].moveXEvents[0], bezier);
});

test("trim evaluates boundary values with a line's bpmfactor through a BPM change", () => {
  const tempo = new TempoMap([
    { bpm: 120, startTime: [0, 0, 1] },
    { bpm: 60, startTime: [4, 0, 1] },
  ]);
  const original = createEvent(0, 100, [0, 0, 1], [8, 0, 1]);
  const clipped = (bpmFactor) =>
    spliceTrackEvents([original], [], [2, 0, 1], [4, 0, 1], {
      mode: "trim",
      tempo,
      bpmFactor,
    }).events.find((event) => beatValue(event.endTime) === 2);

  const factorOne = clipped(1);
  const factorTwo = clipped(2);
  assert.ok(factorOne);
  assert.ok(factorTwo);
  assert.notEqual(factorOne.end, factorTwo.end);
  assert.ok(Math.abs(factorOne.end - 100 / 6) < 1e-6);
  assert.ok(Math.abs(factorTwo.end - 100 / 7) < 1e-6);
});

test("rational cut points reject unsafe exact precision instead of emitting zero-length events", () => {
  assert.throws(
    () => rationalBeatAtStep([0, 0, 1], [0, 1000000000001, 10000000000000], 1, 8192),
    /curve\.range\.tooPrecise/,
  );
  assert.throws(
    () =>
      buildCurveEventPieces(
        Array.from({ length: 8193 }, (unused, index) => index),
        [0, 0, 1],
        [0, 1000000000001, 10000000000000],
        { fit: false, tolerance: 1 },
      ),
    /curve\.range\.tooPrecise/,
  );
});

test("commitNoiseCurveEvents atomically updates 31 areas with unique ids, CoW, and single-step undo", () => {
  const chart = chartWithNoiseAreas(33);
  const untouched0 = chart.blockAreaList[31];
  const untouched1 = chart.blockAreaList[32];
  const untouchedIntervals = chart.blockAreaList[0].activeIntervals;
  const untouchedRotate = chart.blockAreaList[0].rotateEvents;
  const untouchedScaleX = chart.blockAreaList[0].scaleXEvents;
  const session = new EditorSession(chart);
  session.noiseSelection = new Set([
    noiseTrackEventKey(0, "moveXEvents", 0),
    noiseTrackEventKey(0, "scaleXEvents", 0),
    noiseActiveIntervalKey(0, 0),
    noiseTrackEventKey(31, "moveXEvents", 0),
  ]);

  const targets = Array.from({ length: 31 }, (unused, index) => index);
  const samples = Array.from({ length: 9 }, (unused, index) => {
    const t = index / 8;
    return {
      x: Math.cos(t * Math.PI) * 200,
      y: Math.sin(t * Math.PI) * 120,
    };
  });

  const result = commitNoiseCurveEvents(session, {
    targets,
    samples,
    startBeat: [4, 0, 1],
    endBeat: [12, 0, 1],
    fit: true,
    fitTolerance: 1,
    label: "Batch 31 areas",
  });

  assert.equal(result.areaCount, 31);
  assert.ok(result.count > 0);
  assert.equal(session.history.undoStack.length, 1, "entire 31-area batch is one undo step");

  // Untouched areas keep exact object identity (copy-on-write).
  assert.equal(session.chart.blockAreaList[31], untouched0);
  assert.equal(session.chart.blockAreaList[32], untouched1);

  // Untouched tracks, intervals, and unknown fields stay intact.
  assert.equal(session.chart.blockAreaList[0].activeIntervals, untouchedIntervals);
  assert.equal(session.chart.blockAreaList[0].rotateEvents, untouchedRotate);
  assert.equal(session.chart.blockAreaList[0].scaleXEvents, untouchedScaleX);
  assert.equal(session.chart.blockAreaList[0].customTag, "tag-0");

  // Every generated event across all 31 areas has a unique ChartObjectId and distinct object ref.
  const seenIds = new Set();
  const seenObjects = new Set();
  for (const index of targets) {
    const area = session.chart.blockAreaList[index];
    for (const track of ["moveXEvents", "moveYEvents"]) {
      for (const event of area[track]) {
        assert.equal(typeof event.id, "string");
        assert.equal(seenIds.has(event.id), false, `duplicate event id ${event.id}`);
        assert.equal(seenObjects.has(event), false, "event object shared across areas");
        seenIds.add(event.id);
        seenObjects.add(event);
      }
    }
  }

  // History entry carries all 31 affected area ids and the exact beatRange.
  const historyEntry = session.history.undoStack.at(-1);
  assert.equal(historyEntry.affectedObjectIds.length, 31);
  assert.deepEqual(historyEntry.beatRange, { start: 4, end: 12 });

  // Stale moveX selection on targeted area #0 is cleared; untouched tracks/intervals survive.
  assert.equal(session.noiseSelection.has(noiseTrackEventKey(0, "moveXEvents", 0)), false);
  assert.equal(session.noiseSelection.has(noiseTrackEventKey(0, "scaleXEvents", 0)), true);
  assert.equal(session.noiseSelection.has(noiseActiveIntervalKey(0, 0)), true);
  assert.equal(session.noiseSelection.has(noiseTrackEventKey(31, "moveXEvents", 0)), true);

  // Single undo restores the exact pre-commit chart, and redo reapplies all 31 areas.
  assert.equal(session.travel("undo"), true);
  assert.equal(session.chart.blockAreaList[0].moveXEvents.length, 1);
  assert.equal(session.travel("redo"), true);
  assert.equal(
    session.chart.blockAreaList[30].moveXEvents.length,
    result.plan.templateX.length + 1,
  );
});

test("planNoiseCurveWrite enforces 16,000 hard event cap and reports 4,000 soft warning", () => {
  const chart = chartWithNoiseAreas(10);
  // 250 intervals -> 500 events/area -> 5,000 events across 10 areas (above 4,000 soft warning).
  const softPlan = planNoiseCurveWrite(chart, {
    targets: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    samples: diagonalSamples(250),
    startBeat: [0, 0, 1],
    endBeat: [8, 0, 1],
    fit: false,
    fitTolerance: 1,
  });
  assert.equal(softPlan.ok, true);
  assert.equal(softPlan.totalEvents, 5000);
  assert.ok(softPlan.totalEvents > SOFT_WARN_NOISE_CURVE_BATCH_EVENTS);
  assert.equal(softPlan.softEventWarning, true);

  // 801 intervals -> 1,602 events/area -> 16,020 events across 10 areas (above 16,000 hard cap).
  const hardPlan = planNoiseCurveWrite(chart, {
    targets: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    samples: diagonalSamples(801),
    startBeat: [0, 0, 1],
    endBeat: [8, 0, 1],
    fit: false,
    fitTolerance: 1,
  });
  assert.equal(hardPlan.ok, false);
  assert.equal(hardPlan.error, "curve.noise.tooManyEvents");
  assert.ok(hardPlan.totalEvents > MAX_NOISE_CURVE_BATCH_EVENTS);
});

test("commitNoiseCurveEvents rejects negative beats, non-finite/extreme coordinates, and peer locks", () => {
  const chart = chartWithNoiseAreas(2);
  const session = new EditorSession(chart);

  assert.throws(
    () =>
      commitNoiseCurveEvents(session, {
        targets: [0],
        samples: diagonalSamples(4),
        startBeat: [-1, 0, 1],
        endBeat: [2, 0, 1],
        fit: false,
        fitTolerance: 1,
      }),
    /curve\.range\.negative/,
  );

  assert.throws(
    () =>
      commitNoiseCurveEvents(session, {
        targets: [0],
        samples: [
          { x: 0, y: 0 },
          { x: Number.NaN, y: 10 },
        ],
        startBeat: [0, 0, 1],
        endBeat: [2, 0, 1],
        fit: false,
        fitTolerance: 1,
      }),
    /curve\.values\.invalid/,
  );

  assert.throws(
    () =>
      commitNoiseCurveEvents(session, {
        targets: [0],
        samples: [
          { x: 0, y: 0 },
          { x: 1_000_000, y: 0 },
        ],
        startBeat: [0, 0, 1],
        endBeat: [2, 0, 1],
        fit: false,
        fitTolerance: 1,
      }),
    /curve\.values\.invalid/,
  );

  const beforeChart = session.chart;
  const disposeLock = registerSessionLockChecker(session, (before, after, ids) => [
    { id: ids[0], ownerId: "peer-1", scope: "object" },
  ]);
  try {
    assert.throws(
      () =>
        commitNoiseCurveEvents(session, {
          targets: [0],
          samples: diagonalSamples(4),
          startBeat: [0, 0, 1],
          endBeat: [4, 0, 1],
          fit: true,
          fitTolerance: 1,
        }),
      /curve\.locked/,
    );
    assert.equal(session.chart, beforeChart, "locked write leaves chart untouched");
  } finally {
    disposeLock();
  }
});

test("planNoiseCurveWrite reports lifetime and inactive visibility blind spots without mutating intervals", () => {
  const chart = chartWithNoiseAreas(2, (area, index) => {
    if (index === 0) {
      area.appearTime = [0, 0, 1];
      area.disappearTime = [8, 0, 1];
      area.activeIntervals = [{ startTime: [0, 0, 1], endTime: [4, 0, 1], readyFlash: 0.5 }];
    } else {
      area.appearTime = [0, 0, 1];
      area.disappearTime = [32, 0, 1];
      area.activeIntervals = [];
    }
  });
  const session = new EditorSession(chart);
  const plan = planNoiseCurveWrite(session.chart, {
    targets: [0, 1],
    samples: diagonalSamples(4),
    startBeat: [6, 0, 1],
    endBeat: [10, 0, 1],
    fit: false,
    fitTolerance: 1,
  });

  assert.equal(plan.ok, true);
  assert.deepEqual(plan.outsideLifetimeAreas, [0]);
  assert.deepEqual(plan.inactiveSpanAreas, [0, 1]);
  // Never auto-inserts activeIntervals.
  assert.equal(session.chart.blockAreaList[0].activeIntervals.length, 1);
  assert.equal(session.chart.blockAreaList[1].activeIntervals.length, 0);
});

test("resolveCurveTarget supports auto-follow and explicit 0 / #0 / #1-3 / #all syntax", () => {
  const chart = chartWithNoiseAreas(4);
  chart.judgeLineList.push({ ...chart.judgeLineList[0], id: "line-2" });

  // Auto-follow judge line when not in noise timeline mode.
  assert.deepEqual(
    resolveCurveTarget({
      chart,
      expression: "",
      activeLineIndex: 1,
      noiseMode: "none",
      selectedNoiseIndex: 2,
      multiLineNoiseIndices: [],
    }),
    { kind: "line", lineIndex: 1, source: "auto", invalid: false },
  );

  // Auto-follow single selected noise area in single noise mode.
  assert.deepEqual(
    resolveCurveTarget({
      chart,
      expression: "",
      activeLineIndex: 1,
      noiseMode: "single",
      selectedNoiseIndex: 2,
      multiLineNoiseIndices: [],
    }),
    { kind: "noise", areaIndices: [2], source: "auto", invalid: false },
  );

  // Empty multi-line noise mode must not fall back to targeting every noise area.
  assert.deepEqual(
    resolveCurveTarget({
      chart,
      expression: "",
      activeLineIndex: 1,
      noiseMode: "multi",
      selectedNoiseIndex: null,
      multiLineNoiseIndices: [],
    }),
    { kind: "invalid", source: "auto", invalid: true, reason: "unselectedNoise" },
  );

  // Multi-line noise mode follows explicitly selected noise indices.
  assert.deepEqual(
    resolveCurveTarget({
      chart,
      expression: "",
      activeLineIndex: 1,
      noiseMode: "multi",
      selectedNoiseIndex: null,
      multiLineNoiseIndices: [1, 3],
    }),
    { kind: "noise", areaIndices: [1, 3], source: "auto", invalid: false },
  );

  // Explicit range #1-3.
  assert.deepEqual(
    resolveCurveTarget({
      chart,
      expression: "#1-3",
      activeLineIndex: 0,
      noiseMode: "none",
      selectedNoiseIndex: null,
      multiLineNoiseIndices: [],
    }),
    { kind: "noise", areaIndices: [1, 2, 3], source: "explicit", invalid: false },
  );

  // Reject mixed judge-line and noise selection.
  assert.deepEqual(
    resolveCurveTarget({
      chart,
      expression: "0 #1",
      activeLineIndex: 0,
      noiseMode: "none",
      selectedNoiseIndex: null,
      multiLineNoiseIndices: [],
    }),
    { kind: "invalid", source: "explicit", invalid: true, reason: "mixed" },
  );

  for (const expression of ["#9", "#1-99", "9"]) {
    assert.deepEqual(
      resolveCurveTarget({
        chart,
        expression,
        activeLineIndex: 0,
        noiseMode: "none",
        selectedNoiseIndex: null,
        multiLineNoiseIndices: [],
      }),
      { kind: "invalid", source: "explicit", invalid: true, reason: "outOfRange" },
      expression,
    );
  }
});

test("commitJudgeLineCurveEvents enforces collaboration locks", () => {
  const chart = createChart();
  const session = new EditorSession(chart);
  const lineId = chart.judgeLineList[0].id;
  const disposeLock = registerSessionLockChecker(session, (before, after, ids) =>
    ids.includes(lineId) ? [{ id: lineId, ownerId: "peer-1", scope: "object" }] : [],
  );
  try {
    assert.throws(
      () =>
        commitJudgeLineCurveEvents(session, {
          samples: diagonalSamples(4),
          startBeat: [0, 0, 1],
          endBeat: [2, 0, 1],
          layer: 0,
          fit: false,
          fitTolerance: 1,
          replace: true,
        }),
      /curve\.locked/,
    );
    assert.equal(session.chart, chart);
    assert.equal(session.history.undoStack.length, 0);
  } finally {
    disposeLock();
  }
});

test("malformed beats report curve.range.invalid instead of raw conversion errors", () => {
  const chart = createChart();
  const session = new EditorSession(chart);
  assert.throws(
    () =>
      commitJudgeLineCurveEvents(session, {
        samples: diagonalSamples(2),
        startBeat: [0, Number.NaN, 1],
        endBeat: [2, 0, 1],
        layer: 0,
        fit: false,
        fitTolerance: 1,
        replace: true,
      }),
    /curve\.range\.invalid/,
  );
  assert.throws(
    () =>
      buildCurveEventPieces([0, 1], [0, Number.NaN, 1], [2, 0, 1], {
        fit: false,
        tolerance: 1,
      }),
    /curve\.range\.invalid/,
  );
  assert.throws(
    () => spliceTrackEvents([], [], [0, Number.NaN, 1], [2, 0, 1], { mode: "reject" }),
    /curve\.range\.invalid/,
  );
});
