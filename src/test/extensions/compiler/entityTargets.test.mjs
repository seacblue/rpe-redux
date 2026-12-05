/** Verifies CRUD target candidates come only from compiler-inferred UUID bindings. */
import assert from "node:assert/strict";
import test from "node:test";
import { entityTargetCandidates } from "../../../core/extensions/compiler/entityTargets.ts";
import { entityId, NUMBER } from "../../../core/extensions/compiler/types.ts";

const record = {
  bindings: [
    { name: "note", type: entityId("note"), bindTo: "loop" },
    { name: "event", type: entityId("event"), bindTo: "loop" },
    { name: "count", type: NUMBER, bindTo: "variable" },
  ],
};

test("note CRUD candidates contain only visible NoteId bindings", () => {
  assert.deepEqual(
    entityTargetCandidates(record, "note").map((item) => item.name),
    ["note"],
  );
});

test("event CRUD candidates do not include note ids or plain strings", () => {
  assert.deepEqual(
    entityTargetCandidates(record, "event").map((item) => item.name),
    ["event"],
  );
});
