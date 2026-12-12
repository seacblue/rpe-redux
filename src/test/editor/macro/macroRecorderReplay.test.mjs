/**
 * End-to-end tests for structured macro recording, undo sync, session draft
 * isolation, v1/v2 JSON serialization, single-transaction replay, workbench
 * bridge export, and real declarative script compilation + execution.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createChart, createLine, createNote } from "../../../core/global/chart/chart.ts";
import { chartFingerprint } from "../../../core/edit/document/chartRevision.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import {
  bindMacroRecorderSession,
  clearMacroRecording,
  getMacroRecorderSnapshot,
  loadImportedMacroSteps,
  macroStepsToDeclarativeScript,
  replayMacro,
  startMacroRecording,
  stopMacroRecording,
} from "../../../core/edit/session/macroRecorder.ts";
import {
  parseMacroDocument,
  serializeMacroDocument,
} from "../../../core/edit/session/macroPayload.ts";
import {
  exportMacroToWorkbenchScript,
  registerMacroToWorkbenchHandler,
} from "../../../core/edit/session/macroWorkbenchBridge.ts";
import {
  placeNoteAtTarget,
  updateNotesAtTarget,
} from "../../../core/edit/timeline/noteCommands.ts";
import { placeEventAtTarget } from "../../../core/edit/events/eventCommands.ts";
import {
  commitSelectionEdit,
  editCapturedSelection,
  nudgeSelection,
  shiftedTime,
} from "../../../core/edit/selection/edits.ts";
import { captureSelection } from "../../../core/edit/selection/snapshot.ts";
import { applyChartTransaction } from "../../../core/edit/transaction/preview.ts";
import { programFromSteps } from "../../../core/extensions/stepProgram.ts";
import {
  EMPTY_DECLARATIONS,
  compileProgram,
  runProgram,
} from "../../../core/extensions/compiler/index.ts";

const EMPTY_COMPILE_ENV = {
  declarations: EMPTY_DECLARATIONS,
  parameters: new Map(),
};

function makeSessionWithSeedChart(metaId = "macro-test-chart") {
  const chart = createChart();
  chart.META.id = metaId;
  chart.judgeLineList = [createLine("Main"), createLine("Secondary")];
  return new EditorSession(chart);
}

test("records serializable payloads across real note, selection, event, and transaction edits", () => {
  const session = makeSessionWithSeedChart("record-real-edits");
  bindMacroRecorderSession(session);
  assert.equal(startMacroRecording(1000), true);

  // 1. Place note via noteCommands
  const placed = placeNoteAtTarget(session, 1, {
    lineIndex: 0,
    from: { beat: 2, positionX: 120 },
  });
  assert.equal(placed.status, "committed");

  // 2. Move the newly selected note via commitSelectionEdit (triggers diff inference)
  const snapshot = captureSelection(session);
  const moved = commitSelectionEdit(
    session,
    editCapturedSelection(snapshot, {
      note: (note) => ({
        ...shiftedTime(note, [0, 1, 2]),
        positionX: Number(note.positionX ?? 0) + 40,
      }),
    }),
    "Move note",
  );
  assert.equal(moved, true);

  // 3. Place an event via eventCommands
  const eventResult = placeEventAtTarget(session, {
    target: {
      lineIndex: 0,
      layer: 0,
      eventType: "alphaEvents",
      from: { beat: 2, positionX: 0 },
      to: { beat: 4, positionX: 0 },
    },
    payload: { start: 120, end: 255, easingType: 1 },
  });
  assert.equal(eventResult.status, "committed");

  // 4. Create a judge line via chart transaction
  const txLine = applyChartTransaction(session, {
    label: "Add macro line",
    lines: {
      insert: [{ line: { Name: "Macro Layer", zOrder: 3 } }],
    },
  });
  assert.equal(txLine.status, "committed");

  // 5. Update note speed via transaction
  const noteId = session.chart.judgeLineList[0].notes[0].id;
  const txNotePatch = applyChartTransaction(session, {
    label: "Boost speed",
    notes: {
      update: [{ id: noteId, patch: { speed: 1.75 } }],
    },
  });
  assert.equal(txNotePatch.status, "committed");

  stopMacroRecording();
  const recorded = getMacroRecorderSnapshot().steps;
  assert.equal(recorded.length, 5);
  assert.deepEqual(
    recorded.map((step) => step.payload?.kind),
    ["notes.create", "notes.move", "events.create", "lines.create", "notes.update"],
  );
  for (const step of recorded) {
    assert.equal(step.replayable, true);
    assert.deepEqual(JSON.parse(JSON.stringify(step.payload)), step.payload);
  }

  clearMacroRecording();
});

test("removes undone steps while recording and allows clean subsequent edits", () => {
  const session = makeSessionWithSeedChart("undo-sync");
  bindMacroRecorderSession(session);
  startMacroRecording(2000);

  placeNoteAtTarget(session, 1, { lineIndex: 0, from: { beat: 1, positionX: -100 } });
  placeNoteAtTarget(session, 3, { lineIndex: 0, from: { beat: 2, positionX: 100 } });
  assert.equal(getMacroRecorderSnapshot().steps.length, 2);

  // Undo the second edit while still recording
  assert.equal(session.travel("undo"), true);
  assert.equal(getMacroRecorderSnapshot().steps.length, 1);
  assert.equal(getMacroRecorderSnapshot().steps[0].payload?.kind, "notes.create");

  // Redo should re-capture cleanly because seenHistoryIds pruned the undone id
  assert.equal(session.travel("redo"), true);
  assert.equal(getMacroRecorderSnapshot().steps.length, 2);

  // Undo again and make a brand new edit instead
  assert.equal(session.travel("undo"), true);
  assert.equal(getMacroRecorderSnapshot().steps.length, 1);
  placeNoteAtTarget(session, 4, { lineIndex: 0, from: { beat: 3, positionX: 200 } });
  assert.equal(getMacroRecorderSnapshot().steps.length, 2);
  assert.equal(getMacroRecorderSnapshot().steps[1].payload?.notes[0].type, 4);

  clearMacroRecording();
});

test("preserves unsaved macro drafts across session switches and document keys", () => {
  const sessionA = makeSessionWithSeedChart("doc-A");
  const sessionB = makeSessionWithSeedChart("doc-B");

  bindMacroRecorderSession(sessionA, "doc-A");
  startMacroRecording(3000);
  placeNoteAtTarget(sessionA, 1, { lineIndex: 0, from: { beat: 1, positionX: 0 } });
  assert.equal(getMacroRecorderSnapshot().steps.length, 1);
  assert.equal(getMacroRecorderSnapshot().recording, true);

  // Switch to another session: stops recording and isolates draft
  bindMacroRecorderSession(sessionB, "doc-B");
  assert.equal(getMacroRecorderSnapshot().recording, false);
  assert.equal(getMacroRecorderSnapshot().steps.length, 0);

  // Switch back to session A: unsaved draft is restored intact
  bindMacroRecorderSession(sessionA, "doc-A");
  assert.equal(getMacroRecorderSnapshot().recording, false);
  assert.equal(getMacroRecorderSnapshot().steps.length, 1);
  assert.equal(getMacroRecorderSnapshot().steps[0].payload?.kind, "notes.create");

  // Even a new EditorSession bound to the same documentKey restores the draft
  const sessionAReloaded = makeSessionWithSeedChart("doc-A");
  bindMacroRecorderSession(sessionAReloaded, "doc-A");
  assert.equal(getMacroRecorderSnapshot().steps.length, 1);

  clearMacroRecording();
});

test("round-trips v2 macro JSON, degrades v1 legacy exports, and rejects invalid v2 payloads", () => {
  const session = makeSessionWithSeedChart("codec-roundtrip");
  bindMacroRecorderSession(session);
  startMacroRecording(4000);
  placeNoteAtTarget(session, 1, { lineIndex: 0, from: { beat: 1, positionX: 80 } });
  stopMacroRecording();

  const original = getMacroRecorderSnapshot().steps;
  const serialized = serializeMacroDocument(original);
  const parsedV2 = parseMacroDocument(serialized);
  assert.equal(parsedV2.ok, true);
  assert.equal(parsedV2.version, 2);
  assert.equal(parsedV2.steps.length, 1);
  assert.equal(parsedV2.steps[0].replayable, true);
  assert.deepEqual(parsedV2.steps[0].payload, original[0].payload);

  // Load imported steps back into the recorder store
  clearMacroRecording();
  assert.equal(getMacroRecorderSnapshot().steps.length, 0);
  loadImportedMacroSteps(parsedV2.steps);
  assert.equal(getMacroRecorderSnapshot().steps.length, 1);
  assert.equal(getMacroRecorderSnapshot().steps[0].replayable, true);

  // v1 legacy metadata-only export degrades cleanly to replayable: false
  const parsedV1 = parseMacroDocument(
    JSON.stringify({
      version: 1,
      kind: "rpe-redux-macro",
      steps: [{ historyId: 7, label: "Legacy edit", affectedCount: 2, at: 1234 }],
    }),
  );
  assert.equal(parsedV1.ok, true);
  assert.equal(parsedV1.version, 1);
  assert.equal(parsedV1.steps[0].replayable, false);
  assert.equal(parsedV1.steps[0].payload, undefined);

  // Malformed v2 payload is rejected
  const invalidV2 = parseMacroDocument(
    JSON.stringify({
      version: 2,
      kind: "rpe-redux-macro",
      steps: [
        {
          historyId: 1,
          label: "Bad",
          affectedCount: 1,
          at: 1,
          replayable: true,
          payload: { kind: "notes.create", lineIndex: -5, notes: [] },
        },
      ],
    }),
  );
  assert.equal(invalidV2.ok, false);

  clearMacroRecording();
});

test("replays multiple recorded steps with beatOffset in a single atomic undoable commit", () => {
  const sourceSession = makeSessionWithSeedChart("replay-source");
  bindMacroRecorderSession(sourceSession);
  startMacroRecording(5000);

  placeNoteAtTarget(sourceSession, 1, { lineIndex: 0, from: { beat: 2, positionX: 100 } });
  assert.equal(nudgeSelection(sourceSession, "ArrowRight", 4, 8), true);
  placeEventAtTarget(sourceSession, {
    target: {
      lineIndex: 0,
      layer: 0,
      eventType: "alphaEvents",
      from: { beat: 2, positionX: 0 },
      to: { beat: 3, positionX: 0 },
    },
    payload: { start: 100, end: 200, easingType: 1 },
  });
  applyChartTransaction(sourceSession, {
    label: "Add replay line",
    lines: { insert: [{ line: { Name: "Replayed Line" } }] },
  });
  stopMacroRecording();

  const recordedSteps = getMacroRecorderSnapshot().steps;
  assert.equal(recordedSteps.length, 4);

  const targetSession = makeSessionWithSeedChart("replay-target");
  const initialFingerprint = chartFingerprint(targetSession.chart);
  const initialUndoLength = targetSession.history.entries().undo.length;

  const outcome = replayMacro(recordedSteps, targetSession, { beatOffset: 1 });
  assert.equal(outcome.ok, true);
  assert.equal(outcome.appliedSteps, 4);
  assert.equal(outcome.skippedSteps, 0);

  // Exactly ONE history entry must be pushed for the entire multi-step replay
  assert.equal(targetSession.history.entries().undo.length, initialUndoLength + 1);

  // Verify mutations took effect with beatOffset: +1
  const line0Notes = targetSession.chart.judgeLineList[0].notes;
  assert.equal(line0Notes.length, 1);
  assert.deepEqual(line0Notes[0].startTime, [3, 0, 1]);
  assert.ok(line0Notes[0].positionX > 100, "nudged X delta should apply to created note");

  const alphaEvents = targetSession.chart.judgeLineList[0].eventLayers[0].alphaEvents;
  assert.equal(alphaEvents.length, 2);
  assert.deepEqual(alphaEvents[1].startTime, [3, 0, 1]);
  assert.deepEqual(alphaEvents[1].endTime, [4, 0, 1]);
  assert.equal(alphaEvents[1].start, 100);
  assert.equal(alphaEvents[1].end, 200);

  assert.equal(targetSession.chart.judgeLineList.length, 3);
  assert.equal(targetSession.chart.judgeLineList[2].Name, "Replayed Line");

  // One single undo restores the entire target chart identically
  assert.equal(targetSession.travel("undo"), true);
  assert.equal(chartFingerprint(targetSession.chart), initialFingerprint);
  assert.equal(targetSession.chart.judgeLineList.length, 2);
  assert.equal(targetSession.chart.judgeLineList[0].notes.length, 0);

  clearMacroRecording();
});

test("converts recorded macro steps into real declarative scripts that compile and run", () => {
  const sourceSession = makeSessionWithSeedChart("script-source");
  bindMacroRecorderSession(sourceSession);
  startMacroRecording(6000);

  // Create a tap note and a hold note
  placeNoteAtTarget(sourceSession, 1, { lineIndex: 0, from: { beat: 1, positionX: 150 } });
  placeNoteAtTarget(sourceSession, 2, {
    lineIndex: 0,
    from: { beat: 2, positionX: -150 },
    to: { beat: 3, positionX: -150 },
  });
  // Update notes via updateNotesAtTarget (explicit note update)
  updateNotesAtTarget(sourceSession, {
    target: { lineIndex: 0, from: { beat: 1, positionX: 150 } },
    payload: { positionX: 180 },
  });
  // Move selected note via commitSelectionEdit
  const snap = captureSelection(sourceSession);
  commitSelectionEdit(
    sourceSession,
    editCapturedSelection(snap, {
      note: (note) => ({
        ...shiftedTime(note, [1, 0, 1]),
        positionX: Number(note.positionX ?? 0) + 25,
      }),
    }),
    "Shift note",
  );
  // Mirror selected note (notes.transform: mirrorX)
  sourceSession.transformSelection("Mirror X", (note) => ({
    ...note,
    positionX: -Number(note.positionX ?? 0),
  }));
  // Create a moveX event and a new judge line
  placeEventAtTarget(sourceSession, {
    target: {
      lineIndex: 0,
      layer: 0,
      eventType: "moveXEvents",
      from: { beat: 2, positionX: 0 },
      to: { beat: 4, positionX: 0 },
    },
    payload: { start: 0, end: 320, easingType: 2 },
  });
  applyChartTransaction(sourceSession, {
    label: "Add scripted line",
    lines: { insert: [{ line: { Name: "Scripted Line", zOrder: 5 } }] },
  });

  stopMacroRecording();
  const recorded = getMacroRecorderSnapshot().steps;
  assert.equal(recorded.length, 7);

  const converted = macroStepsToDeclarativeScript(recorded);
  assert.equal(converted.convertedCount, 7);
  assert.equal(converted.skipped.length, 0);
  assert.ok(converted.steps.length >= 7);

  // Compile through the real compiler pipeline
  const program = programFromSteps(converted.steps, { name: "Recorded macro" });
  const compiled = compileProgram(program, EMPTY_COMPILE_ENV);
  assert.deepEqual(compiled.diagnostics, []);
  assert.equal(compiled.canExecute, true);
  assert.ok(compiled.typedProgram);

  // Execute through the real runtime on a fresh target chart with one selected note
  const targetSession = makeSessionWithSeedChart("script-target");
  targetSession.insertNotesAt(0, [createNote(1, [4, 0, 1], 50)]);
  targetSession.selection = new Set([0]);
  const existingNoteId = targetSession.chart.judgeLineList[0].notes[0].id;

  const runResult = runProgram(targetSession, program, EMPTY_COMPILE_ENV, {
    label: "Run macro script",
  });
  assert.equal(runResult.ok, true);
  assert.equal(runResult.status, "committed");

  // Verify newly created notes, event, line, and mutations on the selected note
  const targetNotes = targetSession.chart.judgeLineList[0].notes;
  assert.equal(targetNotes.length, 3);
  const mutatedExisting = targetNotes.find((note) => note.id === existingNoteId);
  assert.ok(mutatedExisting);
  // Selected note was set to X=180, moved +25 X & +1 beat -> 205, then mirrored -> -205
  assert.equal(mutatedExisting.positionX, -205);
  assert.deepEqual(mutatedExisting.startTime, [5, 0, 1]);

  const moveXEvents = targetSession.chart.judgeLineList[0].eventLayers[0].moveXEvents;
  assert.equal(moveXEvents.length, 2);
  assert.deepEqual(moveXEvents[1].startTime, [2, 0, 1]);
  assert.deepEqual(moveXEvents[1].endTime, [4, 0, 1]);
  assert.equal(moveXEvents[1].end, 320);

  assert.equal(targetSession.chart.judgeLineList.length, 3);
  assert.equal(targetSession.chart.judgeLineList[2].Name, "Scripted Line");
  assert.equal(targetSession.chart.judgeLineList[2].zOrder, 5);

  clearMacroRecording();
});

test("routes macro script exports through macroWorkbenchBridge and cleans up on dispose", async () => {
  const unregistered = await exportMacroToWorkbenchScript({
    name: "Test Macro",
    steps: [],
  });
  assert.equal(unregistered.ok, false);

  let received = null;
  const dispose = registerMacroToWorkbenchHandler((input) => {
    received = input;
    return { ok: true, scriptId: "macro-script-1" };
  });

  const exported = await exportMacroToWorkbenchScript({
    name: "Exported Macro",
    steps: [{ op: "notice", message: "ok" }],
    openWorkbench: true,
  });
  assert.deepEqual(exported, { ok: true, scriptId: "macro-script-1" });
  assert.equal(received.name, "Exported Macro");
  assert.equal(received.openWorkbench, true);

  dispose();
  const afterDispose = await exportMacroToWorkbenchScript({
    name: "After Dispose",
    steps: [],
  });
  assert.equal(afterDispose.ok, false);
});

test("rejects unsafe, prototype-polluting, or out-of-bounds macro JSON payloads", () => {
  const wrap = (payload) =>
    JSON.stringify({
      version: 2,
      kind: "rpe-redux-macro",
      steps: [
        {
          historyId: 1,
          label: "Untrusted",
          affectedCount: 1,
          at: 1,
          replayable: true,
          payload,
        },
      ],
    });

  // Out-of-bounds layerIndex (DoS allocation vector) and invalid track/layer pairing
  for (const badPayload of [
    {
      kind: "events.create",
      lineIndex: 0,
      layerIndex: 1_000_000,
      eventType: "alphaEvents",
      events: [{ startTime: [0, 0, 1], endTime: [1, 0, 1], start: 0, end: 255, easingType: 1 }],
    },
    {
      kind: "events.create",
      lineIndex: 0,
      layerIndex: 4,
      eventType: "alphaEvents",
      events: [{ startTime: [0, 0, 1], endTime: [1, 0, 1], start: 0, end: 255, easingType: 1 }],
    },
    {
      kind: "events.create",
      lineIndex: 0,
      layerIndex: -1,
      eventType: "alphaEvents",
      events: [{ startTime: [0, 0, 1], endTime: [1, 0, 1], start: 0, end: 255, easingType: 1 }],
    },
    {
      kind: "events.create",
      lineIndex: 0,
      layerIndex: 0,
      eventType: "colorEvents",
      events: [
        {
          startTime: [0, 0, 1],
          endTime: [1, 0, 1],
          start: [255, 255, 255],
          end: [0, 0, 0],
          easingType: 1,
        },
      ],
    },
    {
      kind: "events.create",
      lineIndex: 0,
      layerIndex: 0,
      eventType: "bogusEvents",
      events: [{ startTime: [0, 0, 1], endTime: [1, 0, 1], start: 0, end: 1, easingType: 1 }],
    },
    {
      kind: "notes.update",
      lineIndex: 0,
      targets: [{ index: 0 }],
      patch: { positionX: "not-a-number" },
    },
    {
      kind: "lines.update",
      lineIndex: 0,
      patch: { unknownField: 123 },
    },
  ]) {
    const parsed = parseMacroDocument(wrap(badPayload));
    assert.equal(parsed.ok, false, `expected rejection for ${JSON.stringify(badPayload)}`);
  }

  // Prototype-polluting JSON key must be rejected even inside nested objects.
  const protoJson = `{"version":2,"kind":"rpe-redux-macro","steps":[{"historyId":1,"label":"Proto","affectedCount":1,"at":1,"replayable":true,"payload":{"kind":"lines.create","props":{"Name":"Bad","__proto__":{"polluted":true}}}}]}`;
  assert.equal(parseMacroDocument(protoJson).ok, false);
});

test("preserves earlier recorded macro steps when undo history evicts old entries", () => {
  const session = makeSessionWithSeedChart("eviction-safe");
  session.history.limit = 2;
  bindMacroRecorderSession(session);
  startMacroRecording(7000);

  for (let i = 1; i <= 5; i += 1) {
    const res = placeNoteAtTarget(session, 1, {
      lineIndex: 0,
      from: { beat: i, positionX: i * 10 },
    });
    assert.equal(res.status, "committed");
  }
  assert.equal(session.history.entries().undo.length, 2);
  assert.equal(
    getMacroRecorderSnapshot().steps.length,
    5,
    "undo stack capacity eviction must not delete already recorded macro steps",
  );

  // Explicit undo removes only the undone step (the 5th), preserving the earlier 4 steps.
  assert.equal(session.travel("undo"), true);
  assert.equal(getMacroRecorderSnapshot().steps.length, 4);

  clearMacroRecording();
});

test("cross-chart replay skips mismatched targets without blind index fallback and rejects out-of-bounds notes.move", () => {
  const targetSession = makeSessionWithSeedChart("cross-chart-safe");
  targetSession.insertNotesAt(0, [createNote(1, [1, 0, 1], 42)]);
  const beforeFingerprint = chartFingerprint(targetSession.chart);

  // 1. Matcher with explicit structural criteria that do NOT match target note[0]
  // must NOT blindly fall back to index 0 and corrupt the note.
  const mismatchedStep = {
    historyId: 1,
    label: "Mismatched update",
    affectedCount: 1,
    at: 1,
    replayable: true,
    payload: {
      kind: "notes.update",
      lineIndex: 0,
      targets: [{ index: 0, startTime: [12, 0, 1], positionX: 500, type: 1 }],
      patch: { positionX: -999 },
    },
  };
  const mismatchOutcome = replayMacro([mismatchedStep], targetSession);
  assert.equal(mismatchOutcome.ok, false);
  assert.equal(mismatchOutcome.appliedSteps, 0);
  assert.equal(mismatchOutcome.skippedSteps, 1);
  assert.equal(targetSession.chart.judgeLineList[0].notes[0].positionX, 42);
  assert.equal(chartFingerprint(targetSession.chart), beforeFingerprint);

  // 2. notes.move with out-of-range targetLineDelta must error explicitly instead of modulo wrapping.
  const outOfRangeMove = {
    historyId: 2,
    label: "Out of bounds line move",
    affectedCount: 1,
    at: 2,
    replayable: true,
    payload: {
      kind: "notes.move",
      lineIndex: 0,
      targetLineDelta: 5,
      targets: [{ index: 0, startTime: [1, 0, 1], positionX: 42, type: 1 }],
      deltaBeat: [0, 0, 1],
      deltaX: 10,
    },
  };
  const moveOutcome = replayMacro([outOfRangeMove], targetSession);
  assert.equal(moveOutcome.ok, false);
  assert.match(moveOutcome.reason ?? "", /out of range/i);
  assert.equal(targetSession.chart.judgeLineList[0].notes.length, 1);
  assert.equal(targetSession.chart.judgeLineList[1].notes.length, 0);
  assert.equal(chartFingerprint(targetSession.chart), beforeFingerprint);
});
