/** Timeline selection gestures publish selection-only session changes. */
import assert from "node:assert/strict";
import test from "node:test";
import { createChart } from "../../../core/global/chart/chart.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { createTimelineEventAction } from "../../../frontend/screens/editor/workspace/timeline/events/eventActions.ts";

test("selection-only session notifications stay distinct from document changes", () => {
  const session = new EditorSession(createChart());
  const kinds = [];
  session.addEventListener("change", (event) => kinds.push(event.detail?.kind));

  session.notifySelection();
  session.notify();

  assert.deepEqual(kinds, ["selection", "document"]);
});

test("selecting an existing event through its command publishes a selection change", () => {
  const session = new EditorSession(createChart());
  const kinds = [];
  session.addEventListener("change", (event) => kinds.push(event.detail?.kind));
  const timeline = {
    gestures: {
      eventPlacementType: null,
      extended: false,
      layer: 0,
      eventInteraction: { pending: false, place() {} },
    },
    cache: { invalidateEvents() {} },
  };
  const action = createTimelineEventAction({
    getSession: () => session,
    timeline,
    currentBeat: () => 0,
    activateEventsPane() {},
    notify() {},
  });

  action("moveXEvents", 0);

  assert.deepEqual([...session.eventSelection], ["moveXEvents:0"]);
  assert.deepEqual(kinds, ["selection"]);
});
