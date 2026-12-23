/** If and Else are one paired block; Else only exists once enabled. */
import assert from "node:assert/strict";
import test from "node:test";
import { SCRIPT_NODE_REGISTRY } from "../../../core/scripts/scriptNodeRegistry.ts";
import { childListsOf } from "../../../frontend/screens/editor/inspector/scripts/scriptChildLists.ts";

test("an If starts without Else and exposes it as a normal paired child list when enabled", () => {
  const definition = SCRIPT_NODE_REGISTRY.find((item) => item.id === "if");
  assert.ok(definition, "If is a registered script block");
  const step = definition.create();
  assert.equal(step.op, "if");
  if (step.op !== "if") {
    return;
  }
  assert.equal("else" in step, false);
  assert.deepEqual(
    childListsOf(step).map((list) => list.id),
    ["then"],
  );

  const enabled = { ...step, else: [] };
  assert.deepEqual(
    childListsOf(enabled).map((list) => list.id),
    ["then", "else"],
  );
});
