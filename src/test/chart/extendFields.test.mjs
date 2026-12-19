import assert from "node:assert/strict";
import test from "node:test";
import { ExtendFieldRegistry } from "../../core/global/chart/extendFields.ts";

test("extend field names are isolated by chart object kind", () => {
  const registry = new ExtendFieldRegistry();
  registry.register({
    id: "note-marker",
    objectKind: "note",
    field: "marker",
    label: "Note marker",
    kind: "text",
  });
  registry.register({
    id: "event-marker",
    objectKind: "event",
    field: "marker",
    label: "Event marker",
    kind: "text",
  });
  registry.register({
    id: "line-marker",
    objectKind: "judgeLine",
    field: "marker",
    label: "Judge-line marker",
    kind: "text",
  });

  assert.equal(registry.findByField("marker", "note")?.id, "note-marker");
  assert.equal(registry.findByField("marker", "event")?.id, "event-marker");
  assert.equal(registry.findByField("marker", "judgeLine")?.id, "line-marker");
  assert.equal(registry.findByField("marker", "note")?.objectKind, "note");
});
