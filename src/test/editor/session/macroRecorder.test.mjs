/** Verifies the macro recorder's history baseline and local-edit filtering. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  bindMacroRecorderSession,
  clearMacroRecording,
  getMacroRecorderSnapshot,
  startMacroRecording,
  stopMacroRecording,
} from "../../../core/edit/session/macroRecorder.ts";

function fakeSession(initialUndo = []) {
  let entries = { undo: initialUndo, redo: [], discarded: 0, discardedEntries: [] };
  const listeners = new Set();
  return {
    session: {
      history: {
        entries: () => entries,
        subscribe(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
    },
    setUndo(nextUndo) {
      entries = { ...entries, undo: nextUndo };
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

function entry(id, overrides = {}) {
  return {
    id,
    label: `Edit ${id}`,
    at: id,
    affectedCount: 1,
    discarded: false,
    ...overrides,
  };
}

test("starts after the existing history and captures later local edits", () => {
  const fake = fakeSession([entry(1)]);
  bindMacroRecorderSession(fake.session);
  assert.equal(startMacroRecording(100), true);

  fake.setUndo([entry(1), entry(2)]);
  assert.deepEqual(
    getMacroRecorderSnapshot().steps.map((step) => step.historyId),
    [2],
  );

  stopMacroRecording();
  assert.equal(getMacroRecorderSnapshot().recording, false);
  clearMacroRecording();
});

test("ignores selection-only and remote collaboration entries", () => {
  const fake = fakeSession();
  bindMacroRecorderSession(fake.session);
  startMacroRecording(100);

  fake.setUndo([
    entry(1, { affectedCount: 0 }),
    entry(2, { origin: { kind: "collaboration-remote" } }),
    entry(3),
  ]);
  assert.deepEqual(
    getMacroRecorderSnapshot().steps.map((step) => step.historyId),
    [3],
  );

  clearMacroRecording();
});

test("ignores a BPM-list-only history edit instead of recording an audit step", () => {
  const fake = fakeSession();
  const before = {
    META: {},
    judgeLineList: [],
    BPMList: [{ bpm: 120, startTime: [0, 0, 1] }],
  };
  const after = {
    ...before,
    BPMList: [{ bpm: 140, startTime: [0, 0, 1] }],
  };
  fake.session.history.undoStack = [{ id: 7, label: "Tempo change", before, after }];
  bindMacroRecorderSession(fake.session);
  startMacroRecording(100);
  fake.setUndo([entry(7, { label: "Tempo change" })]);
  assert.deepEqual(getMacroRecorderSnapshot().steps, []);
  clearMacroRecording();
});
