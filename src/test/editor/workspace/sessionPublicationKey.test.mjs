/**
 * The active event layer is part of the authoring context whose changes need a
 * full publication, not a selection-only repaint.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createChart } from "../../../core/global/chart/chart.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { sessionPublicationKey } from "../../../frontend/screens/editor/workspace/runtime/bridge/sessionPublicationKey.ts";

test("changing the active event layer changes the full publication key", () => {
  const session = new EditorSession(createChart());
  const initial = sessionPublicationKey(session);

  session.eventLayer = 2;
  const secondLayer = sessionPublicationKey(session);
  assert.notEqual(secondLayer, initial);

  session.eventLayer = 0;
  assert.equal(sessionPublicationKey(session), initial);
});

test("identical authoring context keeps the same publication key", () => {
  const session = new EditorSession(createChart());
  const key = sessionPublicationKey(session);

  session.notify("selection");
  assert.equal(sessionPublicationKey(session), key);
});
