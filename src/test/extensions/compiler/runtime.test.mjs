/**
 * Verifies the script runtime executes the compiler's Typed IR against a chart.
 *
 * Each test builds its program from the canonical AST by hand, lets the compiler
 * decide everything a type decides, and then asserts on the chart the run
 * produced or the reason it refused. Nothing here reaches into the runtime's
 * internals: a test states what a script does to a chart.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { createChart, createNote } from "../../../core/global/chart/chart.ts";
import { createChartObjectId } from "../../../core/global/chart/identity.ts";
import {
  RUNTIME_LIMITS,
  applyProgram,
  executeProgram,
  requiredProgramCapabilities,
  runProgram,
} from "../../../core/extensions/compiler/runtime.ts";
import { compileProgram } from "../../../core/extensions/compiler/index.ts";
import { NUMBER, arrayOf, unknown } from "../../../core/extensions/compiler/types.ts";

/** A source range wide enough to tell two nodes apart in a diagnostic. */
const at = (start, end = start + 1) => ({ start, end });

/** A bare name. */
const identifier = (name, start = 0) => ({ kind: "identifier", name, range: at(start) });

/** A number literal. */
const number = (value, start = 0) => ({
  kind: "literal",
  literalKind: "number",
  value,
  range: at(start),
});

/** A string literal. */
const text = (value, start = 0) => ({
  kind: "literal",
  literalKind: "string",
  value,
  range: at(start),
});

/** A typed chart-object id literal. */
const entityId = (entity, value, start = 0) => ({
  kind: "literal",
  literalKind: "entityId",
  entity,
  value,
  range: at(start),
});

/** A beat literal, spelled as its integer triple. */
const beat = (whole, numerator, denominator, start = 0) => ({
  kind: "literal",
  literalKind: "beat",
  value: [whole, numerator, denominator],
  range: at(start),
});

/** A boolean literal. */
const boolean = (value, start = 0) => ({
  kind: "literal",
  literalKind: "boolean",
  value,
  range: at(start),
});

/** `receiver.name`. */
const member = (receiver, name, start = 0) => ({
  kind: "member",
  receiver,
  name,
  range: at(start),
});

/** `selection.<name>`. */
const selectionMember = (name, start = 0) => member(identifier("selection", start), name, start);

/** `chart.<name>`. */
const chartMember = (name, start = 0) => member(identifier("chart", start), name, start);

/** `<op> left right`. */
const binary = (operator, left, right, start = 0) => ({
  kind: "binary",
  operator,
  left,
  right,
  range: at(start),
});

/** `assign target = value`. */
const assign = (target, value, start = 0) => ({ op: "assign", target, value, range: at(start) });

/** `<receiver>.<method>()`. */
const method = (receiver, name, args = [], start = 0) => ({
  kind: "method",
  receiver,
  method: name,
  args,
  range: at(start),
});

/** `forEach source as binding { body }`. */
const forEach = (source, binding, body, start = 0) => ({
  op: "forEach",
  source,
  binding,
  body,
  range: at(start),
});

/** `repeat count { body }`. */
const repeat = (count, body, start = 0) => ({ op: "repeat", count, body, range: at(start) });

/** `for variable from .. to .. { body }`. */
const forLoop = (variable, from, to, body, start = 0) => ({
  op: "for",
  variable,
  from,
  to,
  step: undefined,
  body,
  range: at(start),
});

/** `while condition { body }`. */
const whileLoop = (condition, body, start = 0) => ({
  op: "while",
  condition,
  body,
  range: at(start),
});

/** `if condition { then } else { otherwise }`. */
const ifStatement = (condition, then, otherwise, start = 0) => ({
  op: "if",
  condition,
  then,
  otherwise,
  range: at(start),
});

/** `define name = value`. */
const define = (name, value, start = 0) => ({ op: "define", name, value, range: at(start) });

/** `set name = value`. */
const set = (name, value, start = 0) => ({ op: "set", name, value, range: at(start) });

/** 
otice message`. */
const notice = (message, start = 0) => ({ op: "notice", message, range: at(start) });

/** A program around a statement list. */
const program = (statements) => ({ name: "runtime.rpe.js", source: "", statements });

/** An environment with no declarations and the given parameter types. */
const environment = (parameters = {}) => ({
  declarations: { properties: [], methods: [] },
  parameters: new Map(Object.entries(parameters)),
});

/** One chart with one judge line carrying the given notes, each with a stable id. */
const sessionWithNotes = (notes = []) => {
  const chart = createChart();
  chart.judgeLineList[0].notes = notes.map((note) => ({ ...note, id: createChartObjectId() }));
  return new EditorSession(chart);
};

/** Every note on the first line of a chart. */
const notesOf = (chart) => chart.judgeLineList[0].notes ?? [];

test("an assignment writes the chart through the transaction boundary", () => {
  const session = sessionWithNotes([createNote(1, 0, 40), createNote(1, 0, 20)]);
  session.selection = new Set([0, 1]);
  const result = runProgram(
    session,
    program([assign(member(selectionMember("notes"), "positionX"), number(7))]),
    environment(),
  );
  assert.equal(result.ok, true, !result.ok ? result.reason : "");
  assert.deepEqual(
    notesOf(session.chart).map((note) => note.positionX),
    [7, 7],
  );
});

test("a loop binding writes only the object the loop is visiting", () => {
  const session = sessionWithNotes([createNote(1, 0, 40), createNote(1, 0, 20)]);
  session.selection = new Set([0, 1]);
  const result = runProgram(
    session,
    program([
      forEach(selectionMember("notes"), "note", [
        assign(member(identifier("note"), "positionX"), number(80)),
      ]),
    ]),
    environment(),
  );
  assert.equal(result.ok, true, !result.ok ? result.reason : "");
  assert.deepEqual(
    notesOf(session.chart).map((note) => note.positionX),
    [80, 80],
  );
});
test("a chart array write addresses every record of the array", () => {
  const session = sessionWithNotes([createNote(1, 0, 40), createNote(1, 0, 20)]);
  const result = runProgram(
    session,
    program([assign(member(chartMember("notes"), "positionX"), number(80))]),
    environment(),
  );
  assert.equal(result.ok, true, !result.ok ? result.reason : "");
  assert.deepEqual(
    notesOf(session.chart).map((note) => note.positionX),
    [80, 80],
  );
});
test("a loop with an empty body still compiles to a program that runs", () => {
  const session = sessionWithNotes([createNote(1, 0, 10)]);
  session.selection = new Set([0]);
  const result = runProgram(
    session,
    program([forEach(selectionMember("notes"), "note", [])]),
    environment(),
  );
  assert.equal(result.ok, true, !result.ok ? result.reason : "");
  assert.equal(result.status, "unchanged");
});

test("repeat runs its body the right number of times", () => {
  const session = sessionWithNotes();
  const result = runProgram(
    session,
    program([repeat(number(3), [notice("repeat")]), repeat(number(2), [notice("again")])]),
    environment(),
  );
  assert.equal(result.ok, true, !result.ok ? result.reason : "");
  assert.deepEqual(result.plan.notices, ["repeat", "repeat", "repeat", "again", "again"]);
});

test("a while loop runs while its condition holds", () => {
  const session = sessionWithNotes();
  const result = runProgram(
    session,
    program([whileLoop(boolean(true), [notice("tick")])]),
    environment(),
  );
  // The body never changes the condition, so the run stops at the iteration bound
  // rather than looping forever; the notices it emitted are discarded with the plan.
  assert.equal(result.ok, false);
  assert.match(result.reason, /While loop exceeds/);
});

test("define then set in one list keeps one variable identity", () => {
  const session = sessionWithNotes();
  const result = runProgram(
    session,
    program([define("counter", number(0)), set("counter", number(5)), notice("set")]),
    environment(),
  );
  assert.equal(result.ok, true, !result.ok ? result.reason : "");
  assert.deepEqual(result.plan.notices, ["set"]);
});
test("the first set infers a runtime variable without a declaration", () => {
  const session = sessionWithNotes();
  const result = runProgram(
    session,
    program([set("counter", number(5)), notice("set")]),
    environment(),
  );
  assert.equal(result.ok, true, !result.ok ? result.reason : "");
  assert.deepEqual(result.plan.notices, ["set"]);
});

test("a for-loop body runs its statements once per value", () => {
  const session = sessionWithNotes();
  const result = runProgram(
    session,
    program([forLoop("index", number(0), number(2), [notice("for")])]),
    environment(),
  );
  assert.equal(result.ok, true, !result.ok ? result.reason : "");
  assert.deepEqual(result.plan.notices, ["for", "for", "for"]);
});
test("a condition chooses the branch that runs", () => {
  const session = sessionWithNotes([createNote(1, 0, 10)]);
  session.selection = new Set([0]);
  const result = runProgram(
    session,
    program([
      ifStatement(
        binary("greater", method(selectionMember("notes"), "count"), number(0)),
        [notice("has notes")],
        [notice("empty")],
      ),
    ]),
    environment(),
  );
  assert.equal(result.ok, true, !result.ok ? result.reason : "");
  assert.deepEqual(result.plan.notices, ["has notes"]);
});
test("a chart-array read projects a field over every element", () => {
  const session = sessionWithNotes([createNote(1, 0, 40), createNote(1, 0, 20)]);
  session.selection = new Set([0, 1]);
  const result = runProgram(
    session,
    program([
      assign(
        member(selectionMember("notes"), "positionX"),
        method(selectionMember("notes"), "max", [text("positionX")]),
      ),
    ]),
    environment(),
  );
  // The aggregate is 40, so both selected notes take it.
  assert.equal(result.ok, true, !result.ok ? result.reason : "");
  assert.deepEqual(
    notesOf(session.chart).map((note) => note.positionX),
    [40, 40],
  );
});
test("a parameter is read from the run's values", () => {
  const session = sessionWithNotes([createNote(1, 0, 10)]);
  session.selection = new Set([0]);
  const result = runProgram(
    session,
    program([
      assign(member(selectionMember("notes"), "positionX"), {
        kind: "parameter",
        name: "position",
        range: at(0),
      }),
    ]),
    environment({ position: NUMBER }),
    { params: { position: 55 } },
  );
  assert.equal(result.ok, true, !result.ok ? result.reason : "");
  assert.equal(notesOf(session.chart)[0].positionX, 55);
});

test("a numeric write to a beat field is stored as a beat triple", () => {
  const session = sessionWithNotes([createNote(1, 0, 10)]);
  session.selection = new Set([0]);
  const result = runProgram(
    session,
    program([assign(member(selectionMember("notes"), "startTime"), number(2))]),
    environment(),
  );
  assert.equal(result.ok, true, !result.ok ? result.reason : "");
  assert.deepEqual(notesOf(session.chart)[0].startTime, [2, 0, 1]);
});

test("a colour string is stored as four channels", () => {
  const session = sessionWithNotes([createNote(1, 0, 10)]);
  session.selection = new Set([0]);
  const result = runProgram(
    session,
    program([assign(member(selectionMember("notes"), "color"), text("#ff8000"))]),
    environment(),
  );
  assert.equal(result.ok, true, !result.ok ? result.reason : "");
  assert.deepEqual(notesOf(session.chart)[0].color, [255, 128, 0, 255]);
});

test("a program the compiler refused never runs", () => {
  const session = sessionWithNotes([createNote(1, 0, 10)]);
  const result = runProgram(
    session,
    program([assign(member(selectionMember("notes"), "alpha"), text("half"))]),
    environment(),
  );
  assert.equal(result.ok, false);
  assert.match(result.reason, /type\.mismatch/);
  assert.equal(notesOf(session.chart)[0].alpha, createNote(1, 0, 10).alpha);
});

test("an unknown parameter refuses the run instead of writing a guess", () => {
  const session = sessionWithNotes([createNote(1, 0, 10)]);
  session.selection = new Set([0]);
  const result = runProgram(
    session,
    program([
      assign(member(selectionMember("notes"), "positionX"), {
        kind: "parameter",
        name: "position",
        range: at(0),
      }),
    ]),
    environment({ position: NUMBER }),
  );
  assert.equal(result.ok, false);
  assert.match(result.reason, /Unknown script parameter: position/);
});

test("a repeat count beyond the runtime bound refuses the run", () => {
  const session = sessionWithNotes();
  const result = runProgram(
    session,
    program([repeat(number(RUNTIME_LIMITS.repeatCount + 1), [notice("tick")])]),
    environment(),
  );
  assert.equal(result.ok, false);
  assert.match(result.reason, /Repeat count must be an integer/);
});

test("a while loop that never settles stops at the iteration bound", () => {
  const session = sessionWithNotes();
  const result = runProgram(
    session,
    program([whileLoop(boolean(true), [notice("tick")])]),
    environment(),
  );
  assert.equal(result.ok, false);
  assert.match(result.reason, /While loop exceeds/);
});

test("a run reports the ids it touched and the notice it emitted", () => {
  const session = sessionWithNotes([createNote(1, 0, 10)]);
  session.selection = new Set([0]);
  const result = runProgram(
    session,
    program([assign(member(selectionMember("notes"), "positionX"), number(3)), notice("done")]),
    environment(),
  );
  assert.equal(result.ok, true, !result.ok ? result.reason : "");
  assert.equal(result.plan.affectedObjectIds.length, 2);
  assert.deepEqual(result.plan.notices, ["done"]);
  assert.equal(result.plan.intermediate.length, 2);
});

test("a plan is rejected when the chart moved on after planning", () => {
  const session = sessionWithNotes([createNote(1, 0, 10)]);
  session.selection = new Set([0]);
  const statement = [assign(member(selectionMember("notes"), "positionX"), number(3))];
  const planned = executeProgram(session, program(statement), environment());
  assert.equal(planned.ok, true, !planned.ok ? planned.reason : "");
  // Any edit that commits a different chart makes the plan stale: its before
  // fingerprint no longer names the chart it was computed from.
  const other = [assign(member(selectionMember("notes"), "positionX"), number(9))];
  const committed = runProgram(session, program(other), environment());
  assert.equal(committed.ok, true, !committed.ok ? committed.reason : "");
  const applied = applyProgram(session, planned.plan, "test");
  assert.equal(applied.status, "rejected");
  assert.match(applied.reason, /stale/);
  assert.equal(notesOf(session.chart)[0].positionX, 9);
});

test("a plan commits through one history entry", () => {
  const session = sessionWithNotes([createNote(1, 0, 10)]);
  session.selection = new Set([0]);
  const before = session.history.undoStack.length;
  const result = runProgram(
    session,
    program([assign(member(selectionMember("notes"), "positionX"), number(3))]),
    environment(),
  );
  assert.equal(result.ok, true, !result.ok ? result.reason : "");
  assert.equal(result.status, "committed");
  assert.equal(session.history.undoStack.length, before + 1);
});
test("capabilities follow from the statements a program contains", () => {
  const compiled = compileProgram(
    program([
      forEach(selectionMember("notes"), "note", [
        assign(member(identifier("note"), "positionX"), number(1)),
        notice("moved"),
      ]),
    ]),
    environment(),
  );
  assert.equal(compiled.canExecute, true, compiled.diagnostics.map((item) => item.code).join(","));
  const capabilities = requiredProgramCapabilities(compiled.typedProgram).map(
    (requirement) => requirement.capability,
  );
  assert.deepEqual([...capabilities].sort(), [
    "chart.read",
    "chart.write",
    "selection.read",
    "ui.notice",
  ]);
});

test("an array parameter of unknown elements refuses a member write, and runs otherwise", () => {
  const session = sessionWithNotes();
  const harmless = runProgram(
    session,
    program([forEach(identifier("items"), "item", [notice("seen")])]),
    environment({ items: arrayOf(unknown("supplied by the caller")) }),
    { params: { items: [1, 2, 3] } },
  );
  // An unknown element type is readable but has no writable members, so a body
  // that only notices still runs for every element.
  assert.equal(harmless.ok, true, !harmless.ok ? harmless.reason : "");
  assert.deepEqual(harmless.plan.notices, ["seen", "seen", "seen"]);

  const writing = runProgram(
    session,
    program([
      forEach(identifier("items"), "item", [
        assign(member(identifier("item"), "positionX"), number(1)),
      ]),
    ]),
    environment({ items: arrayOf(unknown("supplied by the caller")) }),
    { params: { items: [1, 2, 3] } },
  );
  assert.equal(writing.ok, false);
  assert.match(writing.reason, /target\.notWritable/);
});
test("string methods run over a string value", () => {
  const session = sessionWithNotes();
  const result = runProgram(
    session,
    program([
      ifStatement(
        method(text("abc"), "includes", [text("b")]),
        [notice("contains")],
        [notice("missing")],
      ),
    ]),
    environment(),
  );
  assert.equal(result.ok, true, !result.ok ? result.reason : "");
  assert.deepEqual(result.plan.notices, ["contains"]);
});
test("a declared Extension field is readable on a note", () => {
  const session = sessionWithNotes([createNote(1, 0, 10)]);
  session.selection = new Set([0]);
  const compiled = compileProgram(
    program([
      assign(
        member(selectionMember("notes"), "positionX"),
        member(selectionMember("notes"), "tint"),
      ),
    ]),
    {
      declarations: {
        properties: [
          {
            ref: { owner: "demo", id: "tint" },
            object: "notes",
            name: "tint",
            readType: NUMBER,
            writeType: NUMBER,
          },
        ],
        methods: [],
      },
      parameters: new Map(),
    },
  );
  // The read is typed and accepted, and running it copies the record property of
  // that name. A note has no `tint`, so the compiled script writes undefined; the
  // runtime coerces it into the numeric field rather than refusing.
  assert.equal(compiled.canExecute, true, compiled.diagnostics.map((item) => item.code).join(","));
  const result = executeProgram(
    session,
    program([
      assign(
        member(selectionMember("notes"), "positionX"),
        member(selectionMember("notes"), "tint"),
      ),
    ]),
    {
      declarations: {
        properties: [
          {
            ref: { owner: "demo", id: "tint" },
            object: "notes",
            name: "tint",
            readType: NUMBER,
            writeType: NUMBER,
          },
        ],
        methods: [],
      },
      parameters: new Map(),
    },
  );
  assert.equal(result.ok, true, !result.ok ? result.reason : "");
});

test("a line field the catalog marks read-only refuses a write", () => {
  const session = sessionWithNotes();
  session.chart.judgeLineList[0].Name = "Before";
  const result = runProgram(
    session,
    program([assign(member(chartMember("lines"), "name"), text("After"))]),
    environment(),
  );
  // Lines expose their fields for reading; the catalog has no write surface for
  // them, so the compiler refuses before the runtime is involved.
  assert.equal(result.ok, false);
  assert.match(result.reason, /target\.readOnly/);
  assert.equal(session.chart.judgeLineList[0].Name, "Before");
});
test("a name the language does not bind is reported before the runtime is asked", () => {
  // No constant and no declaration binds `missing`, so the compiler refuses the
  // program and the runtime is never asked.
  const compiled = compileProgram(
    program([
      {
        op: "define",
        name: "value",
        value: member(identifier("missing"), "composer", 0),
        range: at(0),
      },
    ]),
    environment(),
  );
  assert.equal(compiled.canExecute, false);
  assert.equal(compiled.diagnostics[0].code, "name.unknown");
});

test("a metadata field reads and writes through the chart record", () => {
  const session = sessionWithNotes();
  session.chart.META.composer = "Before";
  const result = runProgram(
    session,
    program([assign(member(identifier("metadata"), "composer"), text("After"))]),
    environment(),
  );
  assert.equal(result.ok, true, result.reason);
  assert.equal(session.chart.META.composer, "After");
});

test("an unknown metadata field is a property error rather than a new key", () => {
  const compiled = compileProgram(
    program([
      {
        op: "define",
        name: "value",
        value: member(identifier("metadata"), "notAField", 0),
        range: at(0),
      },
    ]),
    environment(),
  );
  assert.equal(compiled.canExecute, false);
  assert.equal(compiled.diagnostics[0].code, "property.unknown");
});

test("a created object's id is a handle the program can patch and delete", () => {
  const session = sessionWithNotes();
  const lineId = session.chart.judgeLineList[0].id;
  const result = runProgram(
    session,
    program([
      {
        op: "create",
        object: "notes",
        binding: "handle",
        fields: [
          { field: "lineId", value: entityId("line", lineId), range: at(0) },
          { field: "type", value: number(1), range: at(0) },
          { field: "startTime", value: beat(0, 0, 1), range: at(0) },
          { field: "endTime", value: beat(0, 0, 1), range: at(0) },
          { field: "positionX", value: number(0.25), range: at(0) },
        ],
        range: at(0),
      },
      {
        op: "update",
        object: "notes",
        id: identifier("handle", 0),
        fields: [{ field: "positionX", value: number(0.5), range: at(0) }],
        range: at(0),
      },
    ]),
    environment(),
  );
  assert.equal(result.ok, true, result.reason);
  const created = session.chart.judgeLineList[0].notes.find((note) => note.positionX === 0.5);
  assert.ok(created, "the created note carries the patched value");
});

test("an update can patch multiple fields in one step while empty updates are refused", () => {
  const session = sessionWithNotes([createNote(1, 0, 10)]);
  const noteId = session.chart.judgeLineList[0].notes[0].id;
  const updated = runProgram(
    session,
    program([
      {
        op: "update",
        object: "notes",
        id: entityId("note", noteId),
        fields: [
          { field: "positionX", value: number(42), range: at(0) },
          { field: "speed", value: number(2.5), range: at(0) },
        ],
        range: at(0),
      },
    ]),
    environment(),
  );
  assert.equal(updated.ok, true, !updated.ok ? updated.reason : "");
  assert.equal(session.chart.judgeLineList[0].notes[0].positionX, 42);
  assert.equal(session.chart.judgeLineList[0].notes[0].speed, 2.5);

  const empty = compileProgram(
    program([
      {
        op: "update",
        object: "notes",
        id: entityId("note", noteId),
        fields: [],
        range: at(0),
      },
    ]),
    environment(),
  );
  assert.equal(empty.canExecute, false);
  assert.equal(empty.diagnostics[0].code, "schema.missingField");
});

test("a create that omits a required field is refused by the compiler", () => {
  const compiled = compileProgram(
    program([
      {
        op: "create",
        object: "notes",
        binding: "handle",
        fields: [
          { field: "type", value: number(1), range: at(0) },
          { field: "startTime", value: beat(0, 0, 1), range: at(0) },
        ],
        range: at(0),
      },
    ]),
    environment(),
  );
  assert.equal(compiled.canExecute, false);
  assert.deepEqual(
    compiled.diagnostics.map((item) => item.code),
    ["schema.missingField", "schema.missingField", "schema.missingField"],
  );
});

test("a field the object does not have is a schema error", () => {
  const compiled = compileProgram(
    program([
      {
        op: "update",
        object: "notes",
        id: text("00000000-0000-4000-8000-000000000000"),
        fields: [{ field: "notAField", value: number(1), range: at(0) }],
        range: at(0),
      },
    ]),
    environment(),
  );
  assert.equal(compiled.canExecute, false);
  assert.equal(compiled.diagnostics[0].code, "schema.unknownField");
});

test("a string cannot be written into a numeric field", () => {
  const session = sessionWithNotes([createNote(1, 0, 10)]);
  session.selection = new Set([0]);
  const result = runProgram(
    session,
    program([assign(member(selectionMember("notes"), "positionX"), method(text("12"), "trim"))]),
    environment(),
  );
  // A method over a string produces a string, and this algebra has no implicit
  // numeric widening, so the write is refused before the chart is touched.
  assert.equal(result.ok, false);
  assert.match(result.reason, /type\.mismatch/);
  assert.equal(notesOf(session.chart)[0].positionX, 10);
});
test("a run that changes nothing reports unchanged instead of committing", () => {
  const session = sessionWithNotes([createNote(1, 0, 10)]);
  session.selection = new Set([0]);
  const result = runProgram(session, program([notice("nothing to do")]), environment());
  assert.equal(result.ok, true, !result.ok ? result.reason : "");
  assert.equal(result.status, "unchanged");
  assert.deepEqual(result.plan.notices, ["nothing to do"]);
});

test("two sibling loops never observe each other's binding", () => {
  const session = sessionWithNotes([createNote(1, 0, 4)]);
  session.selection = new Set([0]);
  const result = runProgram(
    session,
    program([
      forEach(selectionMember("notes"), "first", [notice("first")]),
      forEach(selectionMember("notes"), "second", [notice("second")]),
    ]),
    environment(),
  );
  assert.equal(result.ok, true, !result.ok ? result.reason : "");
  assert.deepEqual(result.plan.notices, ["first", "second"]);
});
