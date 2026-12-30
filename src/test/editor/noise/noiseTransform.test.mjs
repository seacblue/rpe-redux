/**
 * Focused tests for native noise-area selection, stage transform math,
 * zero-allocation transient drag sessions, and single-undo atomic commits.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  blockAreaSelectionKey,
  clearBlockAreaSelection,
  getSelectedBlockArea,
  resolveBlockAreaIndex,
  selectBlockArea,
  selectedBlockAreaId,
} from "../../../core/edit/noise/blockAreaSelection.ts";
import {
  commitActiveNoiseTransformDrag,
  commitNoiseTransform,
} from "../../../core/edit/noise/noiseTransformCommit.ts";
import {
  applyNoiseTransformDrag,
  computeNoiseTransformCornersInto,
  computeNoiseTransformHandlePoints,
  noiseTransformPoseDisplaySize,
  sampleBlockAreaPose,
} from "../../../core/edit/noise/noiseTransformMath.ts";
import {
  beginNoiseTransformDrag,
  cancelNoiseTransformDrag,
  closeNoiseTransform,
  endNoiseTransformDrag,
  getActiveNoiseTransformDraft,
  matchesNoiseTransformDraft,
  noiseTransformSession,
  openNoiseTransform,
  setNoiseTransformCommitMode,
  setNoiseTransformTarget,
  updateNoiseTransformDrag,
} from "../../../core/edit/noise/noiseTransformSession.ts";
import { sameNoiseTransformFrame } from "../../../core/edit/noise/noiseTransformFrame.ts";
import { EditorSession, noiseTrackEventKey } from "../../../core/edit/session/session.ts";
import { createChart } from "../../../core/global/chart/chart.ts";
import { createDefaultBlockArea } from "../../../core/global/chart/noise/blockAreaFactory.ts";
import { NoiseAreaRuntime } from "../../../core/global/chart/noise/noiseRuntime.ts";
import { TempoMap } from "../../../core/global/chart/timing/tempo.ts";

const EPSILON = 1e-6;
const defaultTempo = new TempoMap([{ bpm: 120, startTime: [0, 0, 1] }]);

function makeFrame(overrides = {}) {
  return {
    chart: {},
    contentRevision: 1,
    playing: false,
    draftVersion: 0,
    seconds: 1,
    stageWidth: 100,
    stageHeight: 80,
    originX: 50,
    originY: 40,
    scaleX: 1,
    scaleY: 1,
    ...overrides,
  };
}

function assertNear(actual, expected, tolerance = EPSILON, message) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${message ? `${message}: ` : ""}expected ${expected}, got ${actual} (diff ${Math.abs(actual - expected)})`,
  );
}

function assertPointsNear(actual, expected, tolerance = EPSILON, label = "corners") {
  assert.equal(actual.length, 4, `${label} must contain 4 points`);
  assert.equal(expected.length, 4, `${label} expected must contain 4 points`);
  for (let i = 0; i < 4; i += 1) {
    assertNear(actual[i].x, expected[i].x, tolerance, `${label}[${i}].x`);
    assertNear(actual[i].y, expected[i].y, tolerance, `${label}[${i}].y`);
  }
}

function makeEvent(startBeat, endBeat, start, end, extra = {}) {
  return {
    startTime: startBeat,
    endTime: endBeat,
    start,
    end,
    easingType: 1,
    easingLeft: 0,
    easingRight: 1,
    bezier: 0,
    bezierPoints: [0, 0, 1, 1],
    linkgroup: 0,
    ...extra,
  };
}

function makeBasePose(overrides = {}) {
  return {
    x: 0,
    y: 0,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    baseWidth: 300,
    baseHeight: 200,
    anchorOffsetX: 0,
    anchorOffsetY: 0,
    ...overrides,
  };
}

test("blockAreaSelection resolves id, index:<n>, and numeric indices", () => {
  clearBlockAreaSelection();
  const a0 = createDefaultBlockArea({ name: "First" });
  const a1 = createDefaultBlockArea({ name: "Second" });
  delete a1.id;
  const chart = { ...createChart(), blockAreaList: [a0, a1] };

  assert.equal(blockAreaSelectionKey(a0, 0), a0.id);
  assert.equal(blockAreaSelectionKey(a1, 1), "index:1");
  assert.equal(resolveBlockAreaIndex(chart, 0), 0);
  assert.equal(resolveBlockAreaIndex(chart, 1), 1);
  assert.equal(resolveBlockAreaIndex(chart, a0.id), 0);
  assert.equal(resolveBlockAreaIndex(chart, "index:1"), 1);
  assert.equal(resolveBlockAreaIndex(chart, "index:0"), 0);
  assert.equal(resolveBlockAreaIndex(chart, -1), -1);
  assert.equal(resolveBlockAreaIndex(chart, 2), -1);
  assert.equal(resolveBlockAreaIndex(chart, "missing"), -1);
  assert.equal(resolveBlockAreaIndex(null, 0), -1);

  selectBlockArea(a0.id);
  assert.equal(selectedBlockAreaId.get(), a0.id);
  assert.deepEqual(getSelectedBlockArea(chart)?.index, 0);

  selectBlockArea("index:1");
  assert.equal(getSelectedBlockArea(chart)?.key, "index:1");
  assert.equal(getSelectedBlockArea(chart)?.area, a1);

  clearBlockAreaSelection();
  assert.equal(getSelectedBlockArea(chart), null);
});

test("stage frame identity changes when a paged chart revision changes in place", () => {
  const chart = {};
  const before = makeFrame({ chart, contentRevision: 1 });
  const after = makeFrame({ chart, contentRevision: 2 });
  assert.equal(sameNoiseTransformFrame(before, after), false);
  assert.equal(sameNoiseTransformFrame(before, makeFrame({ chart, contentRevision: 1 })), true);
});

test("computeNoiseTransformCornersInto matches NoiseAreaRuntime across aspects, angles, and anchors", () => {
  const aspects = [1, 16 / 9, 0.75];
  const angles = [0, 37, -90, 180];
  const out = [];

  for (const aspect of aspects) {
    for (const angle of angles) {
      const area = createDefaultBlockArea({
        width: 300,
        height: 300,
        centerX: 40,
        centerY: -25,
        appearTime: [0, 0, 1],
        disappearTime: [16, 0, 1],
      });
      area.moveXEvents = [makeEvent([0, 0, 1], [8, 0, 1], 40, 40)];
      area.moveYEvents = [makeEvent([0, 0, 1], [8, 0, 1], -25, -25)];
      area.scaleXEvents = [
        makeEvent([0, 0, 1], [8, 0, 1], 1.4, 1.4, { anchor: { x: -120, y: 60 } }),
      ];
      area.scaleYEvents = [
        makeEvent([0, 0, 1], [8, 0, 1], 0.8, 0.8, { anchor: { x: 80, y: -40 } }),
      ];
      area.rotateEvents = [
        makeEvent([0, 0, 1], [4, 0, 1], 0, angle, { anchor: { x: 110, y: 90 } }),
        makeEvent([4, 0, 1], [8, 0, 1], angle, angle, { anchor: { x: 110, y: 90 } }),
      ];

      const seconds = defaultTempo.seconds([2, 0, 1]);
      const runtime = new NoiseAreaRuntime(area, defaultTempo, aspect);
      const expected = runtime.sample(seconds);
      const pose = sampleBlockAreaPose(area, defaultTempo, seconds, aspect);

      const firstPoints = out.length === 4 ? [...out] : null;
      const result = computeNoiseTransformCornersInto(pose, aspect, out);
      assert.equal(result, out);
      if (firstPoints) {
        for (let i = 0; i < 4; i += 1) {
          assert.equal(result[i], firstPoints[i], "must reuse corner point objects");
        }
      }
      assertPointsNear(result, expected.points, EPSILON, `aspect=${aspect}, angle=${angle}`);
      assertPointsNear(
        pose.corners,
        expected.points,
        EPSILON,
        `sampled aspect=${aspect}, angle=${angle}`,
      );
      assert.equal(pose.state, expected.state);
      assert.equal(pose.invert, expected.invert);
    }
  }
});

test("computeNoiseTransformCornersInto also matches chained anchored transform events", () => {
  const aspect = 16 / 9;
  const area = createDefaultBlockArea({
    width: 300,
    height: 300,
    appearTime: [0, 0, 1],
    disappearTime: [16, 0, 1],
  });
  area.rotateEvents = [
    makeEvent([0, 0, 1], [2, 0, 1], 0, 35, { anchor: { x: 120, y: -80 } }),
    makeEvent([2, 0, 1], [6, 0, 1], 35, -45, { anchor: { x: -90, y: 140 } }),
  ];
  area.scaleXEvents = [
    makeEvent([0, 0, 1], [3, 0, 1], 1, 1.8, { anchor: { x: -150, y: 0 } }),
    makeEvent([3, 0, 1], [6, 0, 1], 1.8, 0.7, { anchor: { x: 100, y: 0 } }),
  ];

  const seconds = defaultTempo.seconds([4, 0, 1]);
  const expected = new NoiseAreaRuntime(area, defaultTempo, aspect).sample(seconds);
  const pose = sampleBlockAreaPose(area, defaultTempo, seconds, aspect);
  const out = [];
  computeNoiseTransformCornersInto(pose, aspect, out);
  assertPointsNear(out, expected.points, EPSILON, "chained anchor");
});

test("applyNoiseTransformDrag anchors opposite edge/corner across all 8 resize handles", () => {
  const aspect = 16 / 9;
  const origin = makeBasePose({
    x: 50,
    y: -30,
    scaleX: 1,
    scaleY: 1,
    rotation: 32,
    baseWidth: 240,
    baseHeight: 160,
    anchorOffsetX: 12,
    anchorOffsetY: -8,
  });
  const oppositeMap = {
    n: "s",
    ne: "sw",
    e: "w",
    se: "nw",
    s: "n",
    sw: "ne",
    w: "e",
    nw: "se",
  };
  const handlesBefore = computeNoiseTransformHandlePoints(origin, aspect);

  for (const [handle, opposite] of Object.entries(oppositeMap)) {
    const startPoint = handlesBefore[handle];
    const currentPoint = { x: startPoint.x + 48, y: startPoint.y - 31 };
    const next = applyNoiseTransformDrag(origin, {
      handle,
      startPoint,
      currentPoint,
      rotationAspect: aspect,
    });
    const handlesAfter = computeNoiseTransformHandlePoints(next, aspect);
    assertNear(
      handlesAfter[opposite].x,
      handlesBefore[opposite].x,
      EPSILON,
      `${handle} keeps ${opposite}.x`,
    );
    assertNear(
      handlesAfter[opposite].y,
      handlesBefore[opposite].y,
      EPSILON,
      `${handle} keeps ${opposite}.y`,
    );
  }
});

test("applyNoiseTransformDrag handles Alt symmetry, Shift ratio, snap, minSize, move, and rotate", () => {
  const aspect = 16 / 9;
  const origin = makeBasePose({ x: 13, y: 17, baseWidth: 200, baseHeight: 100 });

  // Alt symmetric resize keeps center fixed.
  const handles = computeNoiseTransformHandlePoints(origin, aspect);
  const altNext = applyNoiseTransformDrag(origin, {
    handle: "e",
    startPoint: handles.e,
    currentPoint: { x: handles.e.x + 30, y: handles.e.y },
    rotationAspect: aspect,
    alt: true,
  });
  assertNear(altNext.x, origin.x);
  assertNear(altNext.y, origin.y);
  assertNear(noiseTransformPoseDisplaySize(altNext).width, 260);
  assertNear(noiseTransformPoseDisplaySize(altNext).height, 100);

  // Shift on corner keeps aspect ratio 2:1.
  const ratioNext = applyNoiseTransformDrag(origin, {
    handle: "ne",
    startPoint: handles.ne,
    currentPoint: { x: handles.ne.x + 100, y: handles.ne.y + 10 },
    rotationAspect: aspect,
    shift: true,
  });
  const ratioSize = noiseTransformPoseDisplaySize(ratioNext);
  assertNear(ratioSize.width / ratioSize.height, 2);

  // Min size floor prevents collapsing to zero or flipping.
  const minNext = applyNoiseTransformDrag(origin, {
    handle: "e",
    startPoint: handles.e,
    currentPoint: { x: handles.e.x - 500, y: handles.e.y },
    rotationAspect: aspect,
    minSize: 16,
  });
  assertNear(noiseTransformPoseDisplaySize(minNext).width, 16);
  assert.ok(minNext.scaleX > 0);

  // Move snaps center to grid unless Shift is held.
  const movedSnapped = applyNoiseTransformDrag(origin, {
    handle: "move",
    startPoint: { x: 0, y: 0 },
    currentPoint: { x: 14, y: 21 },
    rotationAspect: aspect,
    snap: true,
    snapGrid: 10,
  });
  assertNear(movedSnapped.x, 30);
  assertNear(movedSnapped.y, 40);

  const movedUnsnapped = applyNoiseTransformDrag(origin, {
    handle: "move",
    startPoint: { x: 0, y: 0 },
    currentPoint: { x: 14, y: 21 },
    rotationAspect: aspect,
    snap: true,
    snapGrid: 10,
    shift: true,
  });
  assertNear(movedUnsnapped.x, 27);
  assertNear(movedUnsnapped.y, 38);

  // Rotate clockwise from top handle to right (90 deg) without a modifier.
  const rotOrigin = makeBasePose({ x: 0, y: 0, baseWidth: 200, baseHeight: 100, rotation: 0 });
  const rotStart = computeNoiseTransformHandlePoints(rotOrigin, aspect).rotate;
  const dist = Math.abs(rotStart.y);
  const rotated90 = applyNoiseTransformDrag(rotOrigin, {
    handle: "rotate",
    startPoint: rotStart,
    currentPoint: { x: dist * aspect, y: 0 },
    rotationAspect: aspect,
  });
  assertNear(rotated90.rotation, 90);

  const rotatedUnsnapped = applyNoiseTransformDrag(rotOrigin, {
    handle: "rotate",
    startPoint: rotStart,
    currentPoint: {
      x: dist * aspect * Math.sin((38 * Math.PI) / 180),
      y: dist * Math.cos((38 * Math.PI) / 180),
    },
    rotationAspect: aspect,
    snap: false,
    rotationSnapDegrees: 15,
  });
  assertNear(rotatedUnsnapped.rotation, 38);

  const rotatedSnapped = applyNoiseTransformDrag(rotOrigin, {
    handle: "rotate",
    startPoint: rotStart,
    currentPoint: {
      x: dist * aspect * Math.sin((38 * Math.PI) / 180),
      y: dist * Math.cos((38 * Math.PI) / 180),
    },
    rotationAspect: aspect,
    snap: true,
    rotationSnapDegrees: 15,
  });
  assertNear(rotatedSnapped.rotation, 45);

  const rotatedShiftBypass = applyNoiseTransformDrag(rotOrigin, {
    handle: "rotate",
    startPoint: rotStart,
    currentPoint: {
      x: dist * aspect * Math.sin((38 * Math.PI) / 180),
      y: dist * Math.cos((38 * Math.PI) / 180),
    },
    rotationAspect: aspect,
    shift: true,
    snap: true,
    rotationSnapDegrees: 15,
  });
  assertNear(rotatedShiftBypass.rotation, 38);
});

test("noise transform session tracks its target and drag lifecycle", () => {
  closeNoiseTransform();
  clearBlockAreaSelection();

  const area = createDefaultBlockArea({ name: "Target" });
  openNoiseTransform(area.id, { commitMode: "keyframe" });
  assert.equal(noiseTransformSession.get().active, true);
  assert.equal(noiseTransformSession.get().areaKey, area.id);
  assert.equal(noiseTransformSession.get().commitMode, "keyframe");
  assert.equal(selectedBlockAreaId.get(), area.id);

  setNoiseTransformCommitMode("current");
  setNoiseTransformTarget("index:0");
  assert.equal(selectedBlockAreaId.get(), "index:0");
  assert.equal(noiseTransformSession.get().commitMode, "current");

  const initialPose = makeBasePose();
  beginNoiseTransformDrag({
    areaKey: area.id,
    areaIndex: 0,
    beat: [2, 0, 1],
    pose: initialPose,
    handle: "move",
    rotationAspect: 16 / 9,
  });
  assert.ok(getActiveNoiseTransformDraft());
  assert.equal(matchesNoiseTransformDraft(getActiveNoiseTransformDraft(), area, 0), true);

  const updated = updateNoiseTransformDrag(makeBasePose({ x: 100, y: -50, rotation: 30 }), 16 / 9);
  assert.ok(updated);
  assert.equal(getActiveNoiseTransformDraft()?.x, 100);
  assert.equal(getActiveNoiseTransformDraft()?.y, -50);
  assert.equal(getActiveNoiseTransformDraft()?.rotation, 30);

  assert.equal(cancelNoiseTransformDrag(), true);
  assert.equal(getActiveNoiseTransformDraft(), null);
  assert.equal(endNoiseTransformDrag(), null);
  assert.equal(noiseTransformSession.get().dragging, false);

  closeNoiseTransform();
});

test("commitNoiseTransform current mode writes single undo entry and preserves untouched tracks", () => {
  const area = createDefaultBlockArea({
    name: "MoveOnly",
    appearTime: [0, 0, 1],
    disappearTime: [16, 0, 1],
  });
  area.moveXEvents = [makeEvent([0, 0, 1], [8, 0, 1], 0, 200, { easingType: 4 })];
  area.rotateEvents = [makeEvent([0, 0, 1], [8, 0, 1], 0, 90, { easingType: 6 })];
  const originalRotateRef = area.rotateEvents;

  const chart = { ...createChart(), blockAreaList: [area] };
  const session = new EditorSession(chart);
  const originalArea = session.chart.blockAreaList[0];
  const beat = [2, 0, 1];
  const seconds = defaultTempo.seconds(beat);
  const originPose = sampleBlockAreaPose(originalArea, defaultTempo, seconds, 16 / 9);
  const targetPose = {
    ...originPose,
    x: originPose.x + 75,
    y: originPose.y - 40,
  };

  const result = commitNoiseTransform(session, {
    areaTarget: originalArea.id,
    beat,
    pose: targetPose,
    originPose,
    mode: "current",
  });
  assert.deepEqual(result, { ok: true, changed: true, index: 0 });
  assert.equal(session.history.undoStack.length, 1);

  const edited = session.chart.blockAreaList[0];
  assert.equal(edited.rotateEvents.length, originalRotateRef.length);
  assert.equal(edited.rotateEvents[0].easingType, 6);
  const resampled = sampleBlockAreaPose(edited, defaultTempo, seconds, 16 / 9);
  assertNear(resampled.x, targetPose.x);
  assertNear(resampled.y, targetPose.y);
  assertNear(resampled.rotation, originPose.rotation);
  assert.equal(edited.moveXEvents[0].easingType, 4);

  // No-op commit emits no extra undo entry.
  const noop = commitNoiseTransform(session, {
    areaTarget: edited.id,
    beat,
    pose: resampled,
    originPose: resampled,
    mode: "current",
  });
  assert.deepEqual(noop, { ok: true, changed: false, index: 0 });
  assert.equal(session.history.undoStack.length, 1);

  assert.equal(session.travel("undo"), true);
  const undone = sampleBlockAreaPose(session.chart.blockAreaList[0], defaultTempo, seconds, 16 / 9);
  assertNear(undone.x, originPose.x);
  assertNear(undone.y, originPose.y);
});

test("commitActiveNoiseTransformDrag keyframe mode splits event with unique id in one undo step", () => {
  const area = createDefaultBlockArea({
    name: "Split",
    appearTime: [0, 0, 1],
    disappearTime: [16, 0, 1],
  });
  area.moveXEvents = [makeEvent([0, 0, 1], [8, 0, 1], 0, 200)];
  area.scaleXEvents = [makeEvent([0, 0, 1], [8, 0, 1], 1, 1)];
  const chart = { ...createChart(), blockAreaList: [area] };
  const session = new EditorSession(chart);
  const stored = session.chart.blockAreaList[0];
  const originalMoveId = stored.moveXEvents[0].id;
  const beat = [3, 0, 1];
  const seconds = defaultTempo.seconds(beat);
  const originPose = sampleBlockAreaPose(stored, defaultTempo, seconds, 1);
  const targetPose = { ...originPose, x: 140, scaleX: 1.5 };

  openNoiseTransform(stored.id, { commitMode: "keyframe" });
  beginNoiseTransformDrag({
    areaKey: stored.id,
    areaIndex: 0,
    beat,
    pose: originPose,
    handle: "ne",
    rotationAspect: 1,
  });
  updateNoiseTransformDrag(targetPose, 1);
  const result = commitActiveNoiseTransformDrag(session);
  assert.deepEqual(result, { ok: true, changed: true, index: 0 });
  assert.equal(session.history.undoStack.length, 1);

  const edited = session.chart.blockAreaList[0];
  assert.equal(edited.moveXEvents.length, 2);
  assert.equal(edited.moveXEvents[0].id, originalMoveId);
  assert.notEqual(edited.moveXEvents[1].id, originalMoveId);
  assert.equal(edited.moveXEvents[0].end, 140);
  assert.equal(edited.moveXEvents[1].start, 140);
  assert.equal(edited.moveXEvents[1].end, 200);
  assert.equal(edited.scaleXEvents.length, 2);
  assert.notEqual(edited.scaleXEvents[0].id, edited.scaleXEvents[1].id);

  const resampled = sampleBlockAreaPose(edited, defaultTempo, seconds, 1);
  assertNear(resampled.x, 140);
  assertNear(resampled.scaleX, 1.5);

  assert.equal(session.travel("undo"), true);
  assert.equal(session.chart.blockAreaList[0].moveXEvents.length, 1);
  assert.equal(session.chart.blockAreaList[0].scaleXEvents.length, 1);
  closeNoiseTransform();
});

test("editing an existing keyframe keeps the preceding segment endpoint continuous", () => {
  const area = createDefaultBlockArea({
    appearTime: [0, 0, 1],
    disappearTime: [16, 0, 1],
  });
  area.moveXEvents = [
    makeEvent([0, 0, 1], [4, 0, 1], 0, 100),
    makeEvent([4, 0, 1], [8, 0, 1], 100, 200),
  ];
  const session = new EditorSession({ ...createChart(), blockAreaList: [area] });
  const beat = [4, 0, 1];
  const seconds = defaultTempo.seconds(beat);
  const stored = session.chart.blockAreaList[0];
  const origin = sampleBlockAreaPose(stored, defaultTempo, seconds, 1);
  assert.equal(
    commitNoiseTransform(session, {
      areaTarget: stored.id,
      beat,
      pose: { ...origin, x: 150 },
      originPose: origin,
      mode: "keyframe",
    }).changed,
    true,
  );
  const edited = session.chart.blockAreaList[0];
  assert.equal(edited.moveXEvents[0].end, 150);
  assert.equal(edited.moveXEvents[1].start, 150);
  assertNear(sampleBlockAreaPose(edited, defaultTempo, seconds, 1).x, 150);
  assertNear(sampleBlockAreaPose(edited, defaultTempo, seconds - 0.005, 1).x, 149.625);
});

test("anchored scale drag preview matches the committed runtime pose", () => {
  const area = createDefaultBlockArea({
    appearTime: [0, 0, 1],
    disappearTime: [16, 0, 1],
  });
  area.scaleXEvents = [makeEvent([0, 0, 1], [8, 0, 1], 1, 2, { anchor: { x: -150, y: 0 } })];
  const session = new EditorSession({ ...createChart(), blockAreaList: [area] });
  const beat = [4, 0, 1];
  const seconds = defaultTempo.seconds(beat);
  const stored = session.chart.blockAreaList[0];
  const origin = sampleBlockAreaPose(stored, defaultTempo, seconds, 1);
  const handles = computeNoiseTransformHandlePoints(origin, 1);
  const target = applyNoiseTransformDrag(origin, {
    handle: "e",
    startPoint: handles.e,
    currentPoint: { x: handles.e.x + 30, y: handles.e.y },
    rotationAspect: 1,
  });
  const preview = computeNoiseTransformCornersInto(target, 1, []);
  assert.equal(
    commitNoiseTransform(session, {
      areaTarget: stored.id,
      beat,
      pose: target,
      originPose: origin,
      mode: "current",
    }).changed,
    true,
  );
  const runtime = new NoiseAreaRuntime(session.chart.blockAreaList[0], defaultTempo, 1).sample(
    seconds,
  );
  assertPointsNear(preview, runtime.points, EPSILON, "anchored scale commit");
});

test("chained anchored transforms keep the drag preview aligned at the active aspect", () => {
  const aspect = 16 / 9;
  const area = createDefaultBlockArea({
    appearTime: [0, 0, 1],
    disappearTime: [16, 0, 1],
  });
  area.rotateEvents = [
    makeEvent([0, 0, 1], [2, 0, 1], 0, 35, { anchor: { x: 120, y: -80 } }),
    makeEvent([2, 0, 1], [6, 0, 1], 35, -45, { anchor: { x: -90, y: 140 } }),
  ];
  area.scaleXEvents = [
    makeEvent([0, 0, 1], [3, 0, 1], 1, 1.8, { anchor: { x: -150, y: 0 } }),
    makeEvent([3, 0, 1], [6, 0, 1], 1.8, 0.7, { anchor: { x: 100, y: 0 } }),
  ];
  const session = new EditorSession({ ...createChart(), blockAreaList: [area] });
  const beat = [4, 0, 1];
  const seconds = defaultTempo.seconds(beat);
  const stored = session.chart.blockAreaList[0];
  const origin = sampleBlockAreaPose(stored, defaultTempo, seconds, aspect);
  const handles = computeNoiseTransformHandlePoints(origin, aspect);
  const target = applyNoiseTransformDrag(origin, {
    handle: "rotate",
    startPoint: handles.rotate,
    currentPoint: { x: handles.rotate.x + 40, y: handles.rotate.y - 20 },
    rotationAspect: aspect,
  });
  const preview = computeNoiseTransformCornersInto(target, aspect, []);
  assert.equal(
    commitNoiseTransform(session, {
      areaTarget: stored.id,
      beat,
      pose: target,
      originPose: origin,
      mode: "current",
      rotationAspect: aspect,
    }).changed,
    true,
  );
  const runtime = new NoiseAreaRuntime(session.chart.blockAreaList[0], defaultTempo, aspect).sample(
    seconds,
  );
  assertPointsNear(preview, runtime.points, EPSILON, "chained anchored commit");
});

test("stage transform commits remap an index-based selection after track sorting", () => {
  const early = makeEvent([1, 0, 1], [2, 0, 1], 0, 0);
  const area = createDefaultBlockArea({
    appearTime: [0, 0, 1],
    disappearTime: [16, 0, 1],
  });
  area.moveXEvents = [makeEvent([4, 0, 1], [8, 0, 1], 0, 0), early];
  const session = new EditorSession({ ...createChart(), blockAreaList: [area] });
  session.noiseSelection = new Set([noiseTrackEventKey(0, "moveXEvents", 1)]);
  const beat = [2, 0, 1];
  const seconds = defaultTempo.seconds(beat);
  const stored = session.chart.blockAreaList[0];
  const origin = sampleBlockAreaPose(stored, defaultTempo, seconds, 1);
  assert.equal(
    commitNoiseTransform(session, {
      areaTarget: stored.id,
      beat,
      pose: { ...origin, x: 50 },
      originPose: origin,
      mode: "keyframe",
    }).changed,
    true,
  );
  const edited = session.chart.blockAreaList[0];
  assert.deepEqual([...session.noiseSelection], [noiseTrackEventKey(0, "moveXEvents", 0)]);
  assert.equal(edited.moveXEvents[0].id, early.id);
});
