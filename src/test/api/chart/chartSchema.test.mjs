/** The chart schema is usable without an open document. */
import assert from "node:assert/strict";
import test from "node:test";
import { chartSchema } from "../../../core/api/chartSchema.ts";
import { createCodeCellAdapter } from "../../../core/edit/codecell/adapter.ts";

test("the chart schema names required fields and keeps extension fields open", () => {
  const document = chartSchema();
  assert.equal(document.id, "chart");
  assert.equal(document.version, "rpe@1");
  assert.deepEqual(document.jsonSchema.required, ["META", "BPMList"]);
  assert.equal(document.jsonSchema.additionalProperties, true);
  assert.equal(document.jsonSchema.$defs.Beat.maxItems, 3);
  assert.equal(document.jsonSchema.$defs.JudgeLine.additionalProperties, true);
  assert.match(document.notes.join(" "), /additionalProperties/u);
});

test("unknown schema kinds are rejected", () => {
  assert.throws(() => chartSchema("bogus"), /Unknown chart schema kind/u);
});

test("transaction and script schemas expose their top-level contracts", () => {
  const transaction = chartSchema("transaction");
  assert.equal(transaction.id, "transaction");
  assert.ok(transaction.jsonSchema.properties.notes);
  const script = chartSchema("script");
  assert.equal(script.id, "script");
  assert.deepEqual(script.jsonSchema.$defs.Step.required, ["op"]);
});

test("the editor bridge exposes the chart schema without a document", async () => {
  const adapter = createCodeCellAdapter({
    state: () => ({
      revisions: { chartFingerprint: null, diskSnapshot: null, generation: 0 },
    }),
  });
  const response = await adapter.handle({ method: "chart.schema" });
  assert.equal(response.ok, true);
  assert.equal(response.value.version, "rpe@1");
  assert.deepEqual(response.value.jsonSchema.required, ["META", "BPMList"]);
});
