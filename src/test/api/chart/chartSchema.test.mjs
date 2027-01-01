/** The chart schema is usable without an open document. */
import assert from "node:assert/strict";
import test from "node:test";
import { chartSchema } from "../../../core/api/chartSchema.ts";
import { createMcpAdapter } from "../../../core/edit/mcp/adapter.ts";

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

test("transaction schema exposes its top-level contract", () => {
  const transaction = chartSchema("transaction");
  assert.equal(transaction.id, "transaction");
  assert.ok(transaction.jsonSchema.properties.notes);
  assert.equal(chartSchema("script").id, "script");
});

test("transaction schema guides event and note inserts without source context", () => {
  const transaction = chartSchema("transaction");
  const schema = transaction.jsonSchema;
  const eventInsert = schema.$defs.EventInsert;
  const noteInsert = schema.$defs.NoteInsert;
  assert.deepEqual(schema.properties.events.properties.insert.items, {
    $ref: "#/$defs/EventInsert",
  });
  assert.equal(eventInsert.properties.eventType.enum.includes("rotateEvents"), true);
  assert.equal(eventInsert.properties.eventType.enum.includes("scaleXEvents"), true);
  assert.match(eventInsert.properties.layer.description, /extended/iu);
  assert.equal(eventInsert.properties.event.required.includes("startTime"), true);
  const easing = eventInsert.properties.event.properties.easingType;
  assert.equal(easing.enum.length, 29);
  assert.equal(easing.enum[0], 1);
  assert.equal(easing.enum[28], 29);
  assert.match(easing.description, /Cubic Out/iu);
  assert.match(easing.description, /Elastic InOut/iu);
  assert.match(easing.description, /Out.+start fast and settle/iu);
  assert.deepEqual(noteInsert.properties.note.properties.type.enum, [1, 2, 3, 4]);
  assert.match(transaction.notes.join(" "), /extended/iu);
  assert.match(transaction.notes.join(" "), /scaleXEvents/iu);
  const example = transaction.examples[0];
  assert.ok(example.events?.insert?.length > 0, "event example must contain an insert entry");
  assert.equal(example.events.insert[0].eventType, "rotateEvents");
  assert.ok(transaction.examples[1].events.insert[0].layer === "extended");
});

test("chart schema documents every easing preset on Event and in its notes", () => {
  const document = chartSchema();
  const easing = document.jsonSchema.$defs.Event.properties.easingType;
  assert.equal(easing.type, "integer");
  assert.equal(easing.enum.length, 29);
  assert.match(easing.description, /2 Sine Out/iu);
  assert.match(easing.description, /26 Bounce Out/iu);
  assert.match(easing.description, /outside the range render as Linear/iu);
  assert.match(document.notes.join(" "), /29 Elastic InOut/iu);
});

test("chart and transaction schemas document native blockAreas contracts", () => {
  const chartDoc = chartSchema("chart");
  assert.deepEqual(chartDoc.jsonSchema.properties.blockAreaList.items, {
    $ref: "#/$defs/BlockArea",
  });
  assert.ok(chartDoc.jsonSchema.$defs.BlockAreaPoint);
  assert.ok(chartDoc.jsonSchema.$defs.BlockAreaInterval);
  assert.ok(chartDoc.jsonSchema.$defs.BlockAreaEvent);
  assert.ok(chartDoc.jsonSchema.$defs.BlockArea);
  const chartNotes = chartDoc.notes.join(" ");
  assert.match(chartNotes, /scaleXEvents\/scaleYEvents/u);
  assert.match(chartNotes, /isInvert/u);
  assert.match(chartNotes, /isSubtract/u);
  assert.match(chartNotes, /readyFlash/u);
  assert.match(chartNotes, /1000000,0,1/u);

  const txDoc = chartSchema("transaction");
  assert.ok(txDoc.jsonSchema.properties.blockAreas.properties.insert);
  assert.ok(txDoc.jsonSchema.properties.blockAreas.properties.update);
  assert.ok(txDoc.jsonSchema.properties.blockAreas.properties.delete);
  const txNotes = txDoc.notes.join(" ");
  assert.match(txNotes, /scaleXEvents\/scaleYEvents/u);
  assert.match(txNotes, /isInvert/u);
  assert.match(txNotes, /readyFlash/u);
  assert.match(txNotes, /1000000,0,1/u);
});

test("chart and transaction schemas document media-element ownership", () => {
  const chart = chartSchema("chart").jsonSchema;
  assert.deepEqual(chart.properties.mediaElementList.items, { $ref: "#/$defs/MediaElement" });
  assert.ok(chart.$defs.MediaElement);
  assert.equal(chart.$defs.MediaElement.properties.Texture.type, "string");
  assert.equal(chart.$defs.MediaElement.properties.attachUI.type, "string");
  assert.equal(chart.$defs.MediaElement.properties.appear, undefined);
  assert.equal(chart.$defs.MediaElement.properties.disappear, undefined);
  assert.equal(chart.$defs.MediaElement.properties.lifetime, undefined);

  const transaction = chartSchema("transaction").jsonSchema;
  assert.ok(transaction.properties.mediaElements.properties.insert);
  assert.ok(transaction.properties.mediaElements.properties.update);
  assert.ok(transaction.properties.mediaElements.properties.delete);
  assert.ok(transaction.$defs.MediaElementPatch);
});

test("the editor bridge exposes the chart schema without a document", async () => {
  const adapter = createMcpAdapter({
    state: () => ({
      revisions: { chartFingerprint: null, diskSnapshot: null, generation: 0 },
    }),
  });
  const response = await adapter.handle({ method: "schema.get" });
  assert.equal(response.ok, true);
  assert.equal(response.value.version, "rpe@1");
  assert.deepEqual(response.value.jsonSchema.required, ["META", "BPMList"]);

  const alias = await adapter.handle({ method: "chart.schema", params: { kind: "transaction" } });
  assert.equal(alias.ok, true);
  assert.equal(alias.value.id, "transaction");
});
