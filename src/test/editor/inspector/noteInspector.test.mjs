/**
 * Verifies note inspector property rendering and commits for canonical
 * `noteIsFake` semantics and point-note vs Hold `endTime` rules.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createChart, createNote } from "../../../core/global/chart/chart.ts";
import { noteIsAbove } from "../../../core/global/chart/noteDirection.ts";
import { fromNumber } from "../../../core/global/chart/timing/beat.ts";
import { TempoMap } from "../../../core/global/chart/timing/tempo.ts";
import { extendFields } from "../../../core/global/chart/extendFields.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { createNotesInspectorState } from "../../../frontend/screens/editor/inspector/notes/model.ts";
import {
  disposeProperties,
  renderProperties,
} from "../../../frontend/screens/editor/inspector/notes/noteInspector.ts";
import { t } from "../../../i18n/index.ts";

/** Render note properties for a prepared session and look up one field by key. */
function renderField(session, state, tempo, key, errors = []) {
  renderProperties(session, state, tempo, (error) => errors.push(error), undefined, true);
  const snapshot = state.properties.get();
  assert.ok(snapshot && !snapshot.empty, "expected non-empty note properties snapshot");
  const field = snapshot.fields.find((candidate) => candidate.key === key);
  assert.ok(field, `expected field "${key}"`);
  return field;
}

test("noteInspector carries the Extension owner on contributed fields", () => {
  extendFields.register(
    {
      id: "test-owner-hand",
      objectKind: "note",
      field: "testOwnerHand",
      label: "Hand",
      kind: "text",
    },
    "plugin.hand",
  );
  const chart = createChart();
  chart.judgeLineList[0].notes = [createNote(1, 1, 0)];
  const session = new EditorSession(chart);
  session.selection = new Set([0]);
  const state = createNotesInspectorState();
  try {
    const field = renderField(session, state, new TempoMap(chart.BPMList), "testOwnerHand");
    assert.equal(field.sourceOwner, "plugin.hand");
  } finally {
    disposeProperties(state);
    extendFields.unregister("test-owner-hand", "plugin.hand");
  }
});

test("noteInspector evaluates isFake via canonical noteIsFake across coerced and malformed values", () => {
  const fakeValues = [1, "1", true];
  const nonFakeValues = [0, "0", "false", false, 2, -1, 0.5, "", null, undefined, Number.NaN];

  const state = createNotesInspectorState();
  try {
    for (const isFake of fakeValues) {
      const chart = createChart();
      chart.judgeLineList[0].notes = [{ ...createNote(1, 2, 0), isFake }];
      const session = new EditorSession(chart);
      session.selection = new Set([0]);
      const tempo = new TempoMap(chart.BPMList);

      const field = renderField(session, state, tempo, "isFake");
      assert.equal(field.value, "1", `fake value ${String(isFake)} renders as "1"`);
      assert.equal(field.present, true, `fake value ${String(isFake)} is present`);
      assert.equal(field.dirty, true, `fake value ${String(isFake)} is dirty`);
    }

    for (const isFake of nonFakeValues) {
      const chart = createChart();
      chart.judgeLineList[0].notes = [{ ...createNote(1, 2, 0), isFake }];
      const session = new EditorSession(chart);
      session.selection = new Set([0]);
      const tempo = new TempoMap(chart.BPMList);

      const field = renderField(session, state, tempo, "isFake");
      assert.equal(field.value, "0", `non-fake value ${String(isFake)} renders as "0"`);
      assert.equal(field.present, false, `non-fake value ${String(isFake)} is not present`);
      assert.equal(field.dirty, false, `non-fake value ${String(isFake)} is not dirty`);
    }
  } finally {
    disposeProperties(state);
  }
});

test("noteInspector applies and resets isFake across single and multi-note selections", () => {
  const chart = createChart();
  chart.judgeLineList[0].notes = [createNote(1, 1, 0), createNote(2, 2, 0, 4)];
  const session = new EditorSession(chart);
  session.selection = new Set([0, 1]);
  const tempo = new TempoMap(chart.BPMList);
  const state = createNotesInspectorState();
  const errors = [];

  try {
    const initial = renderField(session, state, tempo, "isFake", errors);
    assert.equal(initial.value, "0");
    assert.equal(initial.present, false);

    initial.apply({ value: "1" });
    assert.equal(errors.length, 0);
    assert.equal(session.notes[0].isFake, 1);
    assert.equal(session.notes[1].isFake, 1);

    const updated = renderField(session, state, tempo, "isFake", errors);
    assert.equal(updated.value, "1");
    assert.equal(updated.present, true);
    assert.equal(updated.dirty, true);

    updated.reset();
    assert.equal(errors.length, 0);
    assert.equal(session.notes[0].isFake, 0);
    assert.equal(session.notes[1].isFake, 0);

    const reset = renderField(session, state, tempo, "isFake", errors);
    assert.equal(reset.value, "0");
    assert.equal(reset.present, false);
    assert.equal(reset.dirty, false);
  } finally {
    disposeProperties(state);
  }
});

test("noteInspector keeps inverted non-Hold endTime read-only and supports zero-length and reversed Hold repairs", () => {
  const state = createNotesInspectorState();
  try {
    // Inverted non-Hold: endTime is disabled, not dirty, no reset, and raw endTime is untouched.
    const tapChart = createChart();
    const invertedTap = { ...createNote(1, 4, 0), endTime: fromNumber(2) };
    tapChart.judgeLineList[0].notes = [invertedTap];
    const tapSession = new EditorSession(tapChart);
    tapSession.selection = new Set([0]);
    const tapTempo = new TempoMap(tapChart.BPMList);

    const tapEnd = renderField(tapSession, state, tapTempo, "endTime");
    assert.equal(tapEnd.disabled, true);
    assert.equal(tapEnd.dirty, false);
    assert.equal(tapEnd.reset, undefined);
    assert.deepEqual(tapSession.notes[0].endTime, fromNumber(2));

    // Zero-length Hold: enabled, accepts endTime === startTime, rejects endTime < startTime.
    const zeroChart = createChart();
    zeroChart.judgeLineList[0].notes = [createNote(2, 4, 0, 4)];
    const zeroSession = new EditorSession(zeroChart);
    zeroSession.selection = new Set([0]);
    const zeroTempo = new TempoMap(zeroChart.BPMList);
    const zeroErrors = [];

    const zeroEnd = renderField(zeroSession, state, zeroTempo, "endTime", zeroErrors);
    assert.equal(zeroEnd.disabled, false);
    assert.equal(zeroEnd.accepts([4, 0, 1]), true);
    assert.equal(zeroEnd.accepts([3, 0, 1]), false);
    zeroEnd.applyBeat([4, 0, 1]);
    assert.equal(zeroErrors.length, 0);
    assert.deepEqual(zeroSession.notes[0].endTime, [4, 0, 1]);

    // Reversed Hold: enabled, dirty, rejects reversed commit, allows repair and reset to start + 1.
    const revChart = createChart();
    const reversedHold = { ...createNote(2, 4, 0, 5), endTime: fromNumber(2) };
    revChart.judgeLineList[0].notes = [reversedHold];
    const revSession = new EditorSession(revChart);
    revSession.selection = new Set([0]);
    const revTempo = new TempoMap(revChart.BPMList);
    const revErrors = [];

    const revEnd = renderField(revSession, state, revTempo, "endTime", revErrors);
    assert.equal(revEnd.disabled, false);
    assert.equal(revEnd.dirty, true);
    assert.ok(typeof revEnd.reset === "function");

    revEnd.applyBeat([3, 0, 1]);
    assert.equal(revErrors.length, 1, "committing endTime < startTime reports an error");
    assert.deepEqual(revSession.notes[0].endTime, fromNumber(2));

    revEnd.applyBeat([6, 0, 1]);
    assert.equal(revErrors.length, 1);
    assert.deepEqual(revSession.notes[0].endTime, [6, 0, 1]);

    const repaired = renderField(revSession, state, revTempo, "endTime", revErrors);
    repaired.reset();
    assert.equal(revErrors.length, 1);
    assert.deepEqual(revSession.notes[0].endTime, [5, 0, 1]);
  } finally {
    disposeProperties(state);
  }
});

test("noteInspector lists Above before Below for Hold and point notes and keeps each value domain", () => {
  const cases = [
    { note: createNote(2, 4, 0, 6), values: ["1", "0"] },
    { note: createNote(1, 2, 0), values: ["1", "2"] },
  ];
  const state = createNotesInspectorState();
  try {
    for (const { note, values } of cases) {
      const chart = createChart();
      chart.judgeLineList[0].notes = [note];
      const session = new EditorSession(chart);
      session.selection = new Set([0]);
      const tempo = new TempoMap(chart.BPMList);

      const field = renderField(session, state, tempo, "above");
      assert.deepEqual(
        field.options.map(([value]) => value),
        values,
      );
      assert.deepEqual(
        field.options.map(([, label]) => label),
        [t("editorPanels.inspector.direction.above"), t("editorPanels.inspector.direction.below")],
      );
      assert.equal(field.value, "1");

      field.apply({ value: values[1] });
      assert.equal(noteIsAbove(session.notes[0]), false);
      field.apply({ value: "1" });
      assert.equal(noteIsAbove(session.notes[0]), true);
    }
  } finally {
    disposeProperties(state);
  }
});

test("noteInspector keeps the form key stable while the displayed note does not move", () => {
  const chart = createChart();
  chart.judgeLineList[0].notes = [createNote(1, 1, 0), createNote(2, 2, 0), createNote(3, 3, 0)];
  const session = new EditorSession(chart);
  const tempo = new TempoMap(chart.BPMList);
  const state = createNotesInspectorState();
  /** Publish properties and return the identity the view keys its drafts on. */
  const formKey = () => {
    renderProperties(session, state, tempo, () => {});
    const snapshot = state.properties.get();
    assert.ok(snapshot && !snapshot.empty, "expected non-empty note properties snapshot");
    return snapshot.formKey;
  };
  try {
    session.selection = new Set([0]);
    const single = formKey();

    session.selection = new Set([0, 1, 2]);
    assert.equal(
      formKey(),
      single,
      "a wider selection behind the same focus note keeps the form mounted",
    );

    session.selection = new Set([1]);
    const focused = formKey();
    assert.notEqual(focused, single, "a different focus note reseeds the form");

    chart.judgeLineList[0].notes[1] = { ...chart.judgeLineList[0].notes[1], positionX: 42 };
    assert.notEqual(formKey(), focused, "an external value change reseeds the form");
  } finally {
    disposeProperties(state);
  }
});

test("noteInspector invalid programmatic isFake.apply() restores canonical 0 or 1 for coerced values", () => {
  const cases = [
    [2, "0"],
    ["false", "0"],
    [true, "1"],
    ["1", "1"],
  ];
  const state = createNotesInspectorState();
  try {
    for (const [rawValue, expectedCanonical] of cases) {
      const chart = createChart();
      chart.judgeLineList[0].notes = [{ ...createNote(1, 2, 0), isFake: rawValue }];
      const session = new EditorSession(chart);
      session.selection = new Set([0]);
      const tempo = new TempoMap(chart.BPMList);
      const errors = [];

      const isFakeField = renderField(session, state, tempo, "isFake", errors);
      const control = { value: "invalid" };
      isFakeField.apply(control);

      assert.equal(errors.length, 1);
      assert.equal(
        control.value,
        expectedCanonical,
        `coerced isFake=${String(rawValue)} restores canonical "${expectedCanonical}"`,
      );
    }
  } finally {
    disposeProperties(state);
  }
});
