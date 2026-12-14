/** Verifies script insertion targets, stable-ID drag moves, drop-slot hit geometry, and connectors. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  clampPopupPosition,
  expressionConnectorPath,
  placeExpressionPopup,
} from "../../../frontend/screens/editor/inspector/scripts/expressionPopupPlacement.ts";
import {
  clientRectToCanvasPoint,
  chooseDropSlotGeometry,
  connectorEndpoints,
  editorConnectorPath,
  editorConnectorPathWithRoute,
  insertStepAtTarget,
  isStepSurfacePointerTarget,
  insertionTargetAfter,
  insertionTargetsForStep,
  positionEditorBesideNode,
  positionEditorOnCanvas,
} from "../../../frontend/screens/editor/inspector/scripts/scriptEditorModel.ts";
import { installTsxLoader } from "./tsxDomTestHarness.mjs";

installTsxLoader();
const { moveStepsByIds } =
  await import("../../../frontend/screens/editor/inspector/scripts/scriptEditorOperations.tsx");

const notice = (message) => ({ op: "notice", message });

function ids() {
  const map = new WeakMap();
  let next = 0;
  return (step) => {
    const existing = map.get(step);
    if (existing) {
      return existing;
    }
    next += 1;
    const id = `step-${next}`;
    map.set(step, id);
    return id;
  };
}

function surfaceTarget(stepRoot) {
  return {
    closest(selector) {
      return selector === "[data-script-step-id]" ? stepRoot : null;
    },
  };
}

function closestTarget(surface) {
  return {
    closest(selector) {
      return selector === ".redux-script-step-surface" ? surface : null;
    },
  };
}

test("SE-UI-01: dragging top step into a later forEach by stable anchor never loses or misplaces steps", () => {
  const stepA = notice("A");
  const stepB = notice("B");
  const loop = {
    op: "forEach",
    source: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
    binding: "note",
    steps: [],
  };
  const baseSteps = [stepA, stepB, loop];
  const idForStep = ids();

  const moved = moveStepsByIds(
    baseSteps,
    new Set([idForStep(stepA)]),
    {
      listOwnerId: idForStep(loop),
      branch: "steps",
      anchorStepId: null,
      position: "end",
      fallbackIndex: 0,
    },
    idForStep,
  );

  assert.equal(moved.length, 2);
  assert.equal(moved[0], stepB);
  assert.equal(moved[1].op, "forEach");
  assert.deepEqual(moved[1].steps, [stepA]);

  // Moving a step from an `if` node's `then` branch into its own `else` branch must
  // preserve container identity across the clone triggered by stripping `then`.
  const branchNode = {
    op: "if",
    condition: { source: "chart", kind: "notes", test: "hasAny" },
    then: [stepA],
    else: [stepB],
  };
  const movedBetweenBranches = moveStepsByIds(
    [branchNode],
    new Set([idForStep(stepA)]),
    {
      listOwnerId: idForStep(branchNode),
      branch: "else",
      anchorStepId: idForStep(stepB),
      position: "before",
      fallbackIndex: 0,
    },
    idForStep,
  );
  assert.equal(movedBetweenBranches.length, 1);
  assert.deepEqual(movedBetweenBranches[0].then, []);
  assert.deepEqual(movedBetweenBranches[0].else, [stepA, stepB]);
});

test("SE-UI-09: multi-selection across different lists moves all selected steps together without dropping any", () => {
  const topA = notice("topA");
  const innerB = notice("innerB");
  const keepC = notice("keepC");
  const loop = {
    op: "repeat",
    count: 2,
    steps: [innerB, keepC],
  };
  const tail = notice("tail");
  const baseSteps = [topA, loop, tail];
  const idForStep = ids();

  const moved = moveStepsByIds(
    baseSteps,
    new Set([idForStep(topA), idForStep(innerB)]),
    {
      listOwnerId: null,
      branch: "root",
      anchorStepId: idForStep(tail),
      position: "after",
    },
    idForStep,
  );

  assert.equal(moved.length, 4);
  assert.equal(moved[0].op, "repeat");
  assert.deepEqual(moved[0].steps, [keepC]);
  assert.equal(moved[1], tail);
  assert.equal(moved[2], topA);
  assert.equal(moved[3], innerB);
});

test("SE-UI-01: dragging a container into its own descendant is rejected safely", () => {
  const child = notice("child");
  const innerLoop = { op: "repeat", count: 2, steps: [child] };
  const outerLoop = { op: "repeat", count: 3, steps: [innerLoop] };
  const idForStep = ids();

  const unchanged = moveStepsByIds(
    [outerLoop],
    new Set([idForStep(outerLoop)]),
    {
      listOwnerId: idForStep(innerLoop),
      branch: "steps",
      anchorStepId: null,
      position: "end",
    },
    idForStep,
  );
  assert.equal(unchanged, unchanged);
  assert.equal(unchanged[0], outerLoop);
});

test("insertion targets expose both then and else on if steps even before else is populated", () => {
  const control = {
    op: "if",
    condition: { source: "selection", kind: "notes", test: "hasAny" },
    then: [notice("then")],
  };
  const idForStep = ids();
  const targets = insertionTargetsForStep([control], [{ branch: "root", index: 0 }], idForStep);
  assert.deepEqual(
    targets.map((target) => target.branch),
    ["root", "then", "else"],
  );
  assert.equal(targets[1].listOwner, idForStep(control));
  assert.equal(targets[2].listOwner, idForStep(control));

  const afterTarget = insertionTargetAfter(
    [notice("first"), notice("last")],
    [{ branch: "root", index: 0 }],
    idForStep,
  );
  const inserted = insertStepAtTarget(
    [notice("first"), notice("last")],
    afterTarget,
    notice("inserted"),
    idForStep,
  );
  assert.deepEqual(
    inserted.map((step) => step.message),
    ["first", "inserted", "last"],
  );
});

test("step dragging starts only from the current step surface", () => {
  const stepRoot = {};
  const childRoot = {};
  assert.equal(isStepSurfacePointerTarget(closestTarget(surfaceTarget(stepRoot)), stepRoot), true);
  assert.equal(
    isStepSurfacePointerTarget(closestTarget(surfaceTarget(childRoot)), stepRoot),
    false,
  );
  assert.equal(isStepSurfacePointerTarget({ closest: () => null }, stepRoot), false);
});

test("SE-UI-02: empty loop bodies and trailing end markers accept drops with non-zero vertical padding", () => {
  const emptyEndSlot = {
    listKey: "root:0|steps",
    pathPrefix: [{ branch: "root", index: 0 }],
    branch: "steps",
    index: 0,
    rect: { left: 40, top: 120, width: 280, height: 0 },
    depth: 1,
    empty: true,
    end: true,
  };
  // Pointer 10px away from a 0px-high end slot must still hit (fixing the 0px dead zone).
  assert.equal(
    chooseDropSlotGeometry([emptyEndSlot], 120, 128, [{ branch: "root", index: 2 }])?.listKey,
    emptyEndSlot.listKey,
  );

  const traversalEnd = {
    listKey: "root:0|steps",
    pathPrefix: [{ branch: "root", index: 0 }],
    branch: "steps",
    index: 2,
    rect: { left: 40, top: 100, width: 300, height: 24 },
    depth: 1,
    empty: false,
    end: true,
  };
  const afterTraversal = {
    listKey: "root|root",
    pathPrefix: [],
    branch: "root",
    index: 1,
    rect: { left: 0, top: 136, width: 400, height: 2 },
    depth: 0,
    empty: false,
  };
  assert.equal(
    chooseDropSlotGeometry([traversalEnd, afterTraversal], 80, 112, [{ branch: "root", index: 3 }])
      ?.listKey,
    traversalEnd.listKey,
  );
  assert.equal(
    chooseDropSlotGeometry([traversalEnd, afterTraversal], 80, 138, [{ branch: "root", index: 3 }])
      ?.listKey,
    afterTraversal.listKey,
  );
});

test("drop-slot selection prefers deepest empty body and rejects a node's own descendants", () => {
  const root = {
    listKey: "root|root",
    pathPrefix: [],
    branch: "root",
    index: 1,
    rect: { left: 0, top: 100, width: 400, height: 2 },
    depth: 0,
    empty: false,
  };
  const nested = {
    listKey: "root:0|steps",
    pathPrefix: [{ branch: "root", index: 0 }],
    branch: "steps",
    index: 0,
    rect: { left: 40, top: 100, width: 300, height: 28 },
    depth: 1,
    empty: true,
  };
  const selected = chooseDropSlotGeometry([root, nested], 80, 112, [{ branch: "root", index: 2 }]);
  assert.equal(selected?.listKey, nested.listKey);
  assert.equal(chooseDropSlotGeometry([nested], 80, 112, [{ branch: "root", index: 0 }]), null);
});

test("SE-UI-06: embedded editor connector chooses nearest edge across all four directions", () => {
  const rightEndpoints = connectorEndpoints(
    { left: 100, top: 200, width: 120, height: 40 },
    { left: 260, top: 180, width: 280, height: 100 },
  );
  assert.equal(rightEndpoints.startSide, "right");
  assert.equal(rightEndpoints.endSide, "left");

  const leftEndpoints = connectorEndpoints(
    { left: 320, top: 200, width: 120, height: 40 },
    { left: 40, top: 180, width: 160, height: 100 },
  );
  assert.equal(leftEndpoints.startSide, "left");
  assert.equal(leftEndpoints.endSide, "right");

  const aboveEndpoints = connectorEndpoints(
    { left: 160, top: 240, width: 120, height: 40 },
    { left: 140, top: 40, width: 220, height: 100 },
  );
  assert.equal(aboveEndpoints.startSide, "top");
  assert.equal(aboveEndpoints.endSide, "bottom");

  const routed = editorConnectorPathWithRoute(
    rightEndpoints.start,
    rightEndpoints.end,
    72,
    [],
    "direct",
    rightEndpoints,
  );
  assert.match(routed.path, /^M /u);
  assert.equal(
    editorConnectorPath({ x: 10, y: 20 }, { x: 210, y: 80 }),
    "M 10 20 C 82 20, 138 80, 210 80",
  );
});

test("SE-EX-09: FX popup placement uses clamped height for above connectors and clamps dragging", () => {
  const viewport = { x: 0, y: 0, width: 900, height: 500 };
  // Wide card pinned near the bottom forces the popup above with a clamped height.
  const placement = placeExpressionPopup({ x: 180, y: 260, width: 540, height: 220 }, viewport, 16);
  assert.ok(placement.x >= 0);
  assert.ok(placement.y >= 0);
  assert.ok(placement.x + placement.width <= viewport.width);
  assert.equal(placement.side, "above");
  assert.equal(placement.to?.y, placement.maxHeight);
  const connector = expressionConnectorPath(placement, placement.x, placement.y, 16);
  assert.match(connector ?? "", /^M /u);

  const clamped = clampPopupPosition(-400, 9999, 320, 240, viewport, 12);
  assert.equal(clamped.left, 12);
  assert.equal(clamped.top, 500 - 240 - 12);
});

test("canvas coordinate helpers and beside-node placement stay deterministic", () => {
  assert.deepEqual(
    clientRectToCanvasPoint(
      { left: 220, top: 140, width: 120, height: 40 },
      { left: 100, top: 80, width: 900, height: 600 },
      2,
    ),
    { x: 60, y: 30 },
  );
  assert.deepEqual(
    positionEditorBesideNode(
      { left: 220, top: 140, width: 120, height: 40 },
      { left: 100, top: 80, width: 900, height: 600 },
      2,
    ),
    { x: 152, y: 30, detached: false },
  );
  const surface = { left: 100, top: 80, width: 500, height: 360 };
  const preferred = { x: 420, y: 300, detached: false };
  assert.deepEqual(
    positionEditorOnCanvas(
      preferred,
      { left: 420, top: 300, width: 80, height: 40 },
      surface,
      240,
      1,
      180,
    ),
    preferred,
  );
});
