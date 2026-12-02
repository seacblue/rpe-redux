/** The script editor inserts nodes into the selected AST list, not only its root. */
import assert from "node:assert/strict";
import test from "node:test";
import { placeExpressionPopup } from "../../../frontend/screens/editor/inspector/scripts/expressionPopupPlacement.ts";
import {
  clientRectToCanvasPoint,
  chooseDropSlotGeometry,
  editorConnectorPath,
  insertStepAtTarget,
  isStepSurfacePointerTarget,
  insertionTargetAfter,
  insertionTargetsForStep,
  positionEditorBesideNode,
  positionEditorInViewport,
} from "../../../frontend/screens/editor/inspector/scripts/scriptEditorModel.ts";

const notice = (message) => ({ op: "notice", message });

test("the expression popup uses a clear stacked lane when the available side overlaps steps", () => {
  const card = { x: 320, y: 30, width: 440, height: 240 };
  const viewport = { x: 0, y: 0, width: 800, height: 750 };
  const steps = [{ x: 30, y: 150, width: 290, height: 200 }];

  const popup = placeExpressionPopup(card, viewport, 16, steps);

  assert.ok(popup.y >= card.y + card.height);
  assert.ok(popup.x >= 0 && popup.x + popup.width <= viewport.width);
  assert.ok(popup.y + popup.maxHeight <= viewport.height);
});

function closestTarget(surfaceOwner) {
  return {
    closest(selector) {
      if (selector === ".redux-script-step-surface") {
        return surfaceOwner;
      }
      return null;
    },
  };
}

function surfaceTarget(stepRoot) {
  return {
    closest(selector) {
      return selector === "[data-script-step-id]" ? stepRoot : null;
    },
  };
}

function ids() {
  const names = new WeakMap();
  let next = 0;
  return (step) => {
    const existing = names.get(step);
    if (existing) {
      return existing;
    }
    const id = `node-${next++}-${step.op}`;
    names.set(step, id);
    return id;
  };
}

test("the plus target inserts after the selected root node", () => {
  const first = notice("first");
  const steps = [first, notice("last")];
  const idForStep = ids();
  const target = insertionTargetAfter(steps, [{ branch: "root", index: 0 }], idForStep);
  const next = insertStepAtTarget(steps, target, notice("inserted"), idForStep);

  assert.deepEqual(
    next.map((step) => step.message),
    ["first", "inserted", "last"],
  );
});

test("step dragging starts only from the current step surface", () => {
  const stepRoot = {};
  const childRoot = {};
  const stepSurface = surfaceTarget(stepRoot);
  const childSurface = surfaceTarget(childRoot);

  assert.equal(isStepSurfacePointerTarget(closestTarget(stepSurface), stepRoot), true);
  assert.equal(isStepSurfacePointerTarget(closestTarget(childSurface), stepRoot), false);
  assert.equal(isStepSurfacePointerTarget({ closest: () => null }, stepRoot), false);
});

test("a control node exposes its branch insertion targets", () => {
  const control = {
    op: "if",
    condition: { source: "selection", kind: "notes", test: "hasAny" },
    then: [notice("then")],
    else: [notice("else")],
  };
  const steps = [control];
  const idForStep = ids();
  const targets = insertionTargetsForStep(steps, [{ branch: "root", index: 0 }], idForStep);

  assert.deepEqual(
    targets.map((target) => target.branch),
    ["root", "then", "else"],
  );
  assert.equal(targets[1].listOwner, idForStep(control));
});

test("the plus target inserts into a loop body without changing siblings", () => {
  const loop = { op: "repeat", count: 2, steps: [notice("body")] };
  const sibling = notice("sibling");
  const steps = [loop, sibling];
  const idForStep = ids();
  const targets = insertionTargetsForStep(steps, [{ branch: "root", index: 0 }], idForStep);
  const bodyTarget = targets.find((target) => target.branch === "steps");
  const next = insertStepAtTarget(steps, bodyTarget, notice("added"), idForStep);

  assert.deepEqual(
    next[0].steps.map((step) => step.message),
    ["body", "added"],
  );
  assert.equal(next[1], sibling);
});

test("embedded editor placement uses canvas coordinates and stays session-only", () => {
  const point = clientRectToCanvasPoint(
    { left: 220, top: 140, width: 120, height: 40 },
    { left: 100, top: 80, width: 900, height: 600 },
    2,
  );
  assert.deepEqual(point, { x: 60, y: 30 });

  const position = positionEditorBesideNode(
    { left: 220, top: 140, width: 120, height: 40 },
    { left: 100, top: 80, width: 900, height: 600 },
    2,
  );
  assert.deepEqual(position, { x: 152, y: 30, detached: false });

  const clearLanePosition = positionEditorBesideNode(
    { left: 220, top: 140, width: 120, height: 40 },
    { left: 100, top: 80, width: 900, height: 600 },
    2,
    32,
    [{ left: 420, top: 240, width: 80, height: 40 }],
  );
  assert.deepEqual(clearLanePosition, { x: 232, y: 30, detached: false });
});

test("embedded editor placement keeps the card inside the viewport safety inset", () => {
  const viewport = { left: 100, top: 80, width: 500, height: 360 };
  const surface = viewport;
  const position = positionEditorInViewport(
    { x: 420, y: 300, detached: false },
    { left: 420, top: 300, width: 80, height: 40 },
    surface,
    viewport,
    240,
    1,
    180,
  );
  assert.ok(position.x >= 16);
  assert.ok(position.y >= 16);
  assert.ok(position.x + 240 <= viewport.width - 16);
  assert.ok(position.y + 180 <= viewport.height - 16);
});

test("embedded editor connector uses a smooth cubic curve", () => {
  assert.equal(
    editorConnectorPath({ x: 10, y: 20 }, { x: 210, y: 80 }),
    "M 10 20 C 82 20, 138 80, 210 80",
  );
});

test("embedded editor connector routes around another step with cubic segments", () => {
  const path = editorConnectorPath({ x: 10, y: 20 }, { x: 210, y: 80 }, 72, [
    { x: 70, y: 0, width: 80, height: 60 },
  ]);
  assert.match(path, /^M 10 20 C /);
  assert.match(path, /210 80$/);
});

test("routed editor connectors keep a continuous tangent at every join", () => {
  const random = (seed) => {
    let value = seed >>> 0;
    return () => {
      value = (value * 1664525 + 1013904223) >>> 0;
      return value / 0x100000000;
    };
  };
  for (let seed = 1; seed <= 64; seed += 1) {
    const next = random(seed);
    const start = { x: 20 + next() * 80, y: 20 + next() * 80 };
    const end = { x: 260 + next() * 80, y: 160 + next() * 80 };
    const obstacle = { x: 110, y: 80, width: 120, height: 90 };
    const path = editorConnectorPath(start, end, 72, [obstacle]);
    const curves = [...path.matchAll(/C ([^,]+) ([^,]+), ([^,]+) ([^,]+), ([^,]+) ([^,]+)/g)];
    if (curves.length > 1) {
      const first = curves[0].map(Number);
      const second = curves[1].map(Number);
      assert.deepEqual([first[4], first[5]], [second[0], second[1]]);
      const incoming = [first[4] - first[2], first[5] - first[3]];
      const outgoing = [second[2] - second[0], second[3] - second[1]];
      assert.ok(Math.abs(incoming[0] * outgoing[1] - incoming[1] * outgoing[0]) < 0.001);
    }
  }
});

test("embedded editor connector keeps cubic topology while dragging", () => {
  const obstacle = { x: 220, y: 40, width: 80, height: 80 };
  const before = editorConnectorPath(
    { x: 100, y: 100 },
    { x: 210, y: 100 },
    72,
    [obstacle],
    "direct",
  );
  const during = editorConnectorPath(
    { x: 100, y: 100 },
    { x: 230, y: 100 },
    72,
    [obstacle],
    "direct",
  );
  assert.equal((before.match(/ C /g) ?? []).length, 1);
  assert.equal((during.match(/ C /g) ?? []).length, 1);
});

test("drop-slot selection prefers the deepest empty nested body", () => {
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
  assert.equal(selected?.empty, true);
});

test("drop-slot selection rejects a node's own child list", () => {
  const child = {
    listKey: "root:0|steps",
    pathPrefix: [{ branch: "root", index: 0 }],
    branch: "steps",
    index: 0,
    rect: { left: 0, top: 0, width: 300, height: 28 },
    depth: 1,
    empty: true,
  };
  assert.equal(chooseDropSlotGeometry([child], 20, 10, [{ branch: "root", index: 0 }]), null);
});

test("zero-height insertion slots still provide a stable drag target", () => {
  const slot = {
    listKey: "root|root",
    pathPrefix: [],
    branch: "root",
    index: 1,
    rect: { left: 0, top: 100, width: 400, height: 0 },
    depth: 0,
    empty: false,
  };

  assert.equal(chooseDropSlotGeometry([slot], 80, 106, [{ branch: "root", index: 0 }])?.index, 1);
});

test("a traversal end marker defines the boundary before the following sibling", () => {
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
    rect: { left: 0, top: 130, width: 400, height: 2 },
    depth: 0,
    empty: false,
  };

  assert.equal(
    chooseDropSlotGeometry([traversalEnd, afterTraversal], 80, 112, [{ branch: "root", index: 3 }])
      ?.listKey,
    traversalEnd.listKey,
  );
  assert.equal(
    chooseDropSlotGeometry([traversalEnd, afterTraversal], 80, 136, [{ branch: "root", index: 3 }])
      ?.listKey,
    afterTraversal.listKey,
  );
});

test("the indentation column disambiguates a nested end from the parent start", () => {
  const nestedEnd = {
    listKey: "root:0|steps",
    pathPrefix: [{ branch: "root", index: 0 }],
    branch: "steps",
    index: 2,
    rect: { left: 40, top: 140, width: 300, height: 0 },
    depth: 1,
    empty: false,
    end: true,
  };
  const parentStart = {
    listKey: "root|root",
    pathPrefix: [],
    branch: "root",
    index: 1,
    rect: { left: 0, top: 140, width: 400, height: 0 },
    depth: 0,
    empty: false,
  };

  assert.equal(
    chooseDropSlotGeometry([nestedEnd, parentStart], 12, 140, [{ branch: "root", index: 3 }])
      ?.listKey,
    parentStart.listKey,
  );
  assert.equal(
    chooseDropSlotGeometry([nestedEnd, parentStart], 64, 140, [{ branch: "root", index: 3 }])
      ?.listKey,
    nestedEnd.listKey,
  );
  assert.equal(
    chooseDropSlotGeometry([nestedEnd, parentStart], 80, 140, [{ branch: "root", index: 3 }])
      ?.listKey,
    parentStart.listKey,
  );
  assert.equal(
    chooseDropSlotGeometry([nestedEnd, parentStart], 80, 140, [
      { branch: "root", index: 0 },
      { branch: "steps", index: 0 },
    ])?.listKey,
    nestedEnd.listKey,
  );
});
