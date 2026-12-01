/** The script editor inserts nodes into the selected AST list, not only its root. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  clientRectToCanvasPoint,
  chooseDropSlotGeometry,
  editorConnectorPath,
  insertStepAtTarget,
  insertionTargetAfter,
  insertionTargetsForStep,
  positionEditorBesideNode,
} from "../../../frontend/screens/editor/inspector/scripts/scriptEditorModel.ts";

const notice = (message) => ({ op: "notice", message });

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

test("embedded editor connector is a visual cubic curve", () => {
  assert.equal(
    editorConnectorPath({ x: 10, y: 20 }, { x: 210, y: 80 }),
    "M 10 20 C 82 20, 138 80, 210 80",
  );
});

test("embedded editor connector routes around another step", () => {
  const path = editorConnectorPath({ x: 10, y: 20 }, { x: 210, y: 80 }, 72, [
    { x: 70, y: 0, width: 80, height: 60 },
  ]);
  assert.match(path, /M 10 20 C 10 -24/);
  assert.match(path, /210 80$/);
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
