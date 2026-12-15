/**
 * Local AI collaborator presence: independent cursor/working set, TTL,
 * runtime-driven last-action updates, and no writes to the human selection.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  AI_PRESENCE_MEMBER_ID,
  AI_PRESENCE_TTL_MS,
  aiPresenceFocusSequence,
  buildPresenceChanges,
  clearAiPresence,
  getAiPresence,
  getFreshAiPresence,
  installAiPresenceRuntimeRecorder,
  isAiPresenceVisible,
  recordAiPresenceFrame,
  recordAiPresencePreview,
  requestAiPresenceFocus,
  resetAiPresenceForTests,
  setAiPresenceVisible,
  subscribeAiPresence,
  toggleAiPresenceVisible,
  updateAiPresence,
} from "../../../core/edit/codecell/presence.ts";
import { collaborationRoom, EMPTY_COLLABORATION_STATE } from "../../../core/collaboration/ui.ts";
import { connectSelectionApi } from "../../../core/edit/selection/api.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { emitCodeCellRuntimeEvent } from "../../../core/codecell/runtimeEvents.ts";
import { createChart } from "../../../core/global/chart/chart.ts";
import { createChartObjectId } from "../../../core/global/chart/identity.ts";

function makeFixture() {
  const chart = createChart();
  const line = chart.judgeLineList[0];
  const lineId = createChartObjectId();
  const noteId = createChartObjectId();
  line.id = lineId;
  line.notes = [
    {
      id: noteId,
      type: 1,
      startTime: [2, 0, 1],
      endTime: [2, 0, 1],
      positionX: 25,
      above: 1,
      isFake: 0,
      speed: 1,
      alpha: 255,
      size: 1,
      visibleTime: 999999,
      yOffset: 0,
    },
  ];
  line.numOfNotes = 1;
  const session = new EditorSession(chart);
  session.selection = new Set([0]);
  const dispose = connectSelectionApi({ session: () => session });
  return { chart, session, lineId, noteId, dispose };
}

function diffFor(noteId) {
  return {
    lines: { inserted: 0, updated: 0, deleted: 0 },
    notes: { inserted: 0, updated: 1, deleted: 0 },
    events: { inserted: 0, updated: 0, deleted: 0 },
    metadataFields: [],
    timingChanged: false,
    lineGroupsChanged: false,
    affectedLineIndices: [0],
    beatRange: { start: 2, end: 2 },
    changes: [
      { kind: "note", action: "update", lineIndex: 0, objectId: noteId, fields: ["positionX"] },
    ],
  };
}

test("presence is frozen, notifies subscribers, expires by TTL, and clears", () => {
  resetAiPresenceForTests();
  try {
    assert.equal(getAiPresence(), null);
    const state = updateAiPresence(
      { phase: "working", beat: 4, playheadBeat: 4, selectedNoteIds: ["note-a"] },
      1000,
    );
    assert.equal(state.memberId, AI_PRESENCE_MEMBER_ID);
    assert.equal(state.area, "edit");
    assert.equal(state.updatedAt, 1000);
    assert.ok(Object.isFrozen(state));
    assert.ok(Object.isFrozen(state.selectedNoteIds));
    assert.equal(getFreshAiPresence(1000 + AI_PRESENCE_TTL_MS), state);
    assert.equal(getFreshAiPresence(1000 + AI_PRESENCE_TTL_MS + 1), null);

    let notices = 0;
    const stop = subscribeAiPresence(() => {
      notices += 1;
    });
    updateAiPresence({ beat: 5 }, 2000);
    assert.equal(notices, 1);
    assert.equal(getAiPresence().beat, 5);
    clearAiPresence();
    assert.equal(notices, 2);
    assert.equal(getAiPresence(), null);
    stop();
  } finally {
    resetAiPresenceForTests();
  }
});

test("a preview diff becomes the AI working set without changing the human selection or chart", () => {
  resetAiPresenceForTests();
  const fixture = makeFixture();
  try {
    const beforeSelection = [...fixture.session.selection];
    const beforePosition = fixture.session.chart.judgeLineList[0].notes[0].positionX;
    recordAiPresencePreview(diffFor(fixture.noteId), {
      label: "quantize selected note",
      status: "previewed",
      affectedObjectIds: [fixture.noteId],
    });
    const presence = getAiPresence();
    assert.equal(presence.phase, "working");
    assert.equal(presence.action.kind, "preview");
    assert.equal(presence.action.label, "quantize selected note");
    assert.deepEqual(presence.action.changes, [{ kind: "note", count: 1 }]);
    assert.deepEqual(presence.selectedNoteIds, [fixture.noteId]);
    assert.equal(presence.beat, 2);
    assert.equal(presence.playheadBeat, 2);
    assert.equal(presence.lineId, fixture.lineId);
    assert.equal(presence.positionX, 25);
    assert.equal(presence.timelineArea, "notes");
    assert.deepEqual([...fixture.session.selection], beforeSelection);
    assert.equal(fixture.session.chart.judgeLineList[0].notes[0].positionX, beforePosition);
  } finally {
    fixture.dispose();
    resetAiPresenceForTests();
  }
});

test("runtime events publish working state and the last committed action", () => {
  resetAiPresenceForTests();
  const fixture = makeFixture();
  const disposeRecorder = installAiPresenceRuntimeRecorder();
  try {
    emitCodeCellRuntimeEvent({
      type: "start",
      run: { id: "run-1", profile: "write", startedAt: 1 },
      source: "return 1;",
    });
    assert.equal(getAiPresence().phase, "working");
    assert.equal(getAiPresence().runId, "run-1");
    emitCodeCellRuntimeEvent({
      type: "transaction",
      runId: "run-1",
      record: {
        source: "transaction",
        status: "committed",
        label: "AI moved a note",
        affectedObjectIds: [fixture.noteId],
        diff: diffFor(fixture.noteId),
        issues: [],
      },
    });
    const edited = getAiPresence();
    assert.equal(edited.action.kind, "edit");
    assert.equal(edited.action.status, "committed");
    assert.equal(edited.action.label, "AI moved a note");
    assert.deepEqual(edited.selectedNoteIds, [fixture.noteId]);
    assert.deepEqual([...fixture.session.selection], [0]);

    emitCodeCellRuntimeEvent({
      type: "finish",
      runId: "run-1",
      result: { ok: true, value: null, logs: [], durationMs: 1 },
      transactions: [],
      assetChanges: [],
    });
    assert.equal(getAiPresence().phase, "done");

    recordAiPresenceFrame({ beat: [4, 1, 2] });
    assert.equal(getAiPresence().beat, 4.5);
    assert.equal(getAiPresence().playheadBeat, 4.5);
  } finally {
    disposeRecorder();
    fixture.dispose();
    resetAiPresenceForTests();
  }
});

test("presence changes list every affected family in display order", () => {
  assert.deepEqual(buildPresenceChanges(undefined), []);
  assert.deepEqual(buildPresenceChanges(diffFor("note-1")), [{ kind: "note", count: 1 }]);
  const changes = buildPresenceChanges({
    lines: { inserted: 1, updated: 1, deleted: 0 },
    notes: { inserted: 2, updated: 0, deleted: 1 },
    events: { inserted: 0, updated: 3, deleted: 0 },
    shaderEvents: { inserted: 1, updated: 0, deleted: 0 },
    blockAreas: { inserted: 0, updated: 0, deleted: 1 },
    markers: { inserted: 2, updated: 0, deleted: 0 },
    metadataFields: ["name", "composer"],
    timingChanged: true,
    lineGroupsChanged: true,
    affectedLineIndices: [0],
    beatRange: { start: 1, end: 2 },
    changes: [],
  });
  assert.deepEqual(changes, [
    { kind: "line", count: 2 },
    { kind: "lineGroup", count: 1 },
    { kind: "note", count: 3 },
    { kind: "event", count: 3 },
    { kind: "shaderEvent", count: 1 },
    { kind: "blockArea", count: 1 },
    { kind: "marker", count: 2 },
    { kind: "metadata", count: 2 },
    { kind: "timing", count: 1 },
  ]);
});

test("the AI cursor can be hidden, shown again, and located on request", () => {
  resetAiPresenceForTests();
  try {
    assert.equal(isAiPresenceVisible(), true);
    setAiPresenceVisible(false);
    assert.equal(isAiPresenceVisible(), false);
    toggleAiPresenceVisible();
    assert.equal(isAiPresenceVisible(), true);
    toggleAiPresenceVisible();
    assert.equal(isAiPresenceVisible(), false);
    assert.equal(aiPresenceFocusSequence(), 0);
    requestAiPresenceFocus();
    assert.equal(aiPresenceFocusSequence(), 1);
    assert.equal(isAiPresenceVisible(), true, "locating the AI reveals its cursor");
    requestAiPresenceFocus();
    assert.equal(aiPresenceFocusSequence(), 2);
  } finally {
    resetAiPresenceForTests();
  }
  assert.equal(isAiPresenceVisible(), true);
});

test("joining a collaboration room clears any local AI presence", () => {
  resetAiPresenceForTests();
  collaborationRoom.set(EMPTY_COLLABORATION_STATE);
  const disposeRecorder = installAiPresenceRuntimeRecorder();
  try {
    updateAiPresence({ phase: "working", beat: 3 });
    assert.ok(getAiPresence());
    collaborationRoom.set({
      ...EMPTY_COLLABORATION_STATE,
      status: "connected",
      roomId: "room-1",
    });
    assert.equal(getAiPresence(), null);
  } finally {
    disposeRecorder();
    collaborationRoom.set(EMPTY_COLLABORATION_STATE);
    resetAiPresenceForTests();
  }
});
