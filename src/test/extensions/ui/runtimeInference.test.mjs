/** Verifies the editor projection exposes the compiler's single type source. */
import assert from "node:assert/strict";
import test from "node:test";
import { compileEditorSteps } from "../../../core/extensions/editorProgram.ts";

test("statement projection keeps the compiler's slot type", () => {
  const steps = [
    {
      op: "forEach",
      source: { kind: "member", receiver: { kind: "chart" }, name: "notes" },
      binding: "note",
      steps: [
        {
          op: "assign",
          target: {
            kind: "member",
            receiver: { kind: "identifier", name: "note" },
            name: "positionX",
          },
          value: 1,
        },
      ],
    },
  ];
  const result = compileEditorSteps(steps);
  const record = result.statements.get(steps[0].steps[0]);
  assert.ok(record);
  assert.equal(record.types.get("value")?.kind, "primitive");
  assert.equal(record.types.get("value")?.name, "number");
});
