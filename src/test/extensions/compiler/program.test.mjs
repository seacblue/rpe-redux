/**
 * Verifies the script compiler's type algebra, scope model, and diagnostics.
 *
 * These tests treat `compileProgram` as the only entry point, because that is the
 * contract the editor and the runtime will share. A program is built from the
 * canonical AST by hand — there is no parser yet — and each test asserts on the
 * compiler's answer rather than on any intermediate structure.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  BOOLEAN,
  NUMBER,
  STRING,
  arrayOf,
  compileProgram,
  describeType,
  joinTypes,
  objectType,
  sameType,
  unknown,
} from "../../../core/extensions/compiler/index.ts";

/** A source range wide enough to identify which node a diagnostic points at. */
const at = (start, end = start + 1) => ({ start, end });

/** `selection.notes` — the canonical spelling of a chart array read. */
const selectionNotes = (start = 0) => ({
  kind: "member",
  receiver: { kind: "identifier", name: "selection", range: at(start) },
  name: "notes",
  range: at(start),
});

/** `X.field` for any receiver expression. */
const member = (receiver, name, start = 0) => ({
  kind: "member",
  receiver,
  name,
  range: at(start),
});

/** A bare name. */
const identifier = (name, start = 0) => ({
  kind: "identifier",
  name,
  range: at(start),
});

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

/** `assign` on a member target. */
const assign = (target, value, start = 0) => ({
  op: "assign",
  target,
  value,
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

/** A program around a statement list. */
const program = (statements) => ({
  name: "test.rpe.js",
  source: "",
  statements,
});

/** An environment with no declarations and no parameters. */
const environment = (parameters = {}) => ({
  declarations: { properties: [], methods: [] },
  parameters: new Map(Object.entries(parameters)),
});

/** Compile a statement list and return the result. */
const compile = (statements, parameters = {}) =>
  compileProgram(program(statements), environment(parameters));

/** Every diagnostic code, sorted, so a test states what it expects without ordering noise. */
const codes = (diagnostics) => [...new Set(diagnostics.map((item) => item.code))].sort();

/** The statement record at one path. */
const stateAt = (result, path) =>
  result.analysis.find((item) => item.path.join("/") === path)?.state;

test("the type algebra has no escape hatch", () => {
  // The four constructed families are structurally comparable, and the joined
  // type of two disagreeing alternatives is unknown rather than one of them.
  assert.equal(sameType(NUMBER, NUMBER), true);
  assert.equal(sameType(NUMBER, STRING), false);
  assert.equal(sameType(arrayOf(objectType("notes")), arrayOf(objectType("notes"))), true);
  assert.equal(sameType(arrayOf(objectType("notes")), arrayOf(objectType("events"))), false);
  assert.equal(sameType(unknown("a"), unknown("b")), true);
  assert.equal(joinTypes(NUMBER, STRING).kind, "unknown");
  assert.equal(joinTypes(NUMBER, NUMBER), NUMBER);
  assert.equal(describeType(arrayOf(objectType("notes"))), "array<object<notes>>");
});

test("selection.notes is an ordinary member read that types as an array", () => {
  const result = compile([
    forEach(selectionNotes(), "note", [assign(member(identifier("note"), "positionX"), number(1))]),
  ]);
  assert.equal(result.canExecute, true);
  assert.deepEqual(result.diagnostics, []);
  const source = result.typedProgram.statements[0];
  assert.equal(source.op, "forEach");
  assert.equal(source.source.kind, "member");
  assert.deepEqual(source.source.type, arrayOf(objectType("notes")));
  assert.equal(source.source.target.kind, "chartArray");
});

test("any array expression may be a for-each source, not only a chart array", () => {
  const defined = {
    op: "define",
    name: "positions",
    value: number(1),
    range: at(0),
  };
  const result = compile([
    forEach(selectionNotes(), "note", [defined]),
    // A number is not an array and cannot be iterated.
    forEach(number(3), "item", [], 1),
  ]);
  assert.equal(stateAt(result, "0"), "valid");
  assert.equal(stateAt(result, "1"), "invalid");
  assert.deepEqual(codes(result.diagnostics), ["type.expectedArray"]);
});

test("an invalid for-each source blocks its body with one root diagnostic", () => {
  const before = assign(member(selectionNotes(), "alpha", 2), number(1), 2);
  const after = assign(member(selectionNotes(), "alpha", 3), number(1), 3);
  const result = compile([forEach(number(3), "item", [before, after])]);

  // One diagnostic for the header, and none for the two statements inside it.
  assert.equal(result.diagnostics.length, 1);
  assert.equal(result.diagnostics[0].code, "type.expectedArray");
  assert.equal(result.diagnostics[0].node.join("/"), "0/source");

  // The body is unavailable and points at the statement that blocked it.
  const body = result.analysis.filter((item) => item.path[1] === "body");
  assert.deepEqual(
    body.map((item) => item.state),
    ["unavailable", "unavailable"],
  );
  for (const item of body) {
    assert.deepEqual(item.blockedBy, [0]);
    assert.deepEqual(item.diagnostics, []);
  }
});

test("array<unknown> keeps the body available with an unknown binding", () => {
  const result = compile(
    [
      forEach(identifier("items"), "item", [
        assign(member(identifier("item"), "value", 1), number(1), 1),
      ]),
    ],
    { items: arrayOf(unknown("a parameter typed by its caller")) },
  );
  // The binding is unknown, so the member write is refused on the target rather
  // than silently accepted: an unknown receiver has no writable members.
  assert.equal(stateAt(result, "0/body/0"), "invalid");
  assert.ok(result.diagnostics.every((item) => item.code !== "scope.unavailable"));
});

test("a literal assigned to a note field is checked in both directions", () => {
  const field = (name) => member(selectionNotes(), name);

  // A string cannot be written into alpha.
  const mismatch = compile([assign(field("alpha"), text("0.5"))]);
  assert.deepEqual(codes(mismatch.diagnostics), ["type.mismatch"]);
  assert.equal(mismatch.diagnostics[0].params.expected, "number");

  // A number can.
  assert.equal(compile([assign(field("alpha"), number(0.5))]).canExecute, true);

  // A read-only member exists but refuses a write. `lines` exposes a readable
  // `name` and no writable surface, so writing it reports exactly that.
  const readOnly = compile([
    assign(member(member(identifier("selection"), "lines", 0), "name", 0), number(1)),
  ]);
  assert.deepEqual(codes(readOnly.diagnostics), ["target.readOnly"]);
  assert.equal(readOnly.diagnostics[0].params.object, "lines");
  assert.equal(readOnly.diagnostics[0].params.name, "name");
});

test("an unknown property on a closed object is an error, not a dynamic value", () => {
  const result = compile([assign(member(selectionNotes(), "shade"), number(1))]);
  assert.deepEqual(codes(result.diagnostics), ["property.unknown"]);
  assert.equal(result.diagnostics[0].params.object, "notes");
});

test("a for-each binding carries the element type into the body", () => {
  const result = compile([
    forEach(selectionNotes(), "note", [
      assign(member(identifier("note"), "startTime"), number(1)),
      assign(member(identifier("note"), "alpha"), text("x"), 1),
    ]),
  ]);
  // startTime accepts a number; alpha does not accept a string.
  assert.deepEqual(codes(result.diagnostics), ["type.mismatch"]);
  assert.equal(result.diagnostics[0].node.join("/"), "0/body/1/value");
});

test("define then set: the variable keeps one declared type", () => {
  const result = compile([
    { op: "define", name: "count", value: number(1), range: at(0) },
    { op: "set", name: "count", value: text("two"), range: at(1) },
    // The set itself is rejected because count was declared as a number.
    assign(member(selectionNotes(), "alpha", 2), identifier("count", 2), 2),
  ]);
  assert.deepEqual(codes(result.diagnostics), ["type.mismatch"]);
  assert.equal(result.diagnostics[0].params.actual, "string");
});

test("a compatible set preserves the declared variable type for later reads", () => {
  const result = compile([
    { op: "define", name: "count", value: number(1), range: at(0) },
    { op: "set", name: "count", value: number(2), range: at(1) },
    assign(member(selectionNotes(), "alpha", 2), identifier("count", 2), 2),
  ]);
  assert.deepEqual(codes(result.diagnostics), []);
  assert.equal(result.canExecute, true);
});

test("the first set infers a variable type without an explicit declaration", () => {
  const result = compile([
    { op: "set", name: "count", value: number(1), range: at(0) },
    { op: "set", name: "count", value: number(2), range: at(1) },
    assign(member(selectionNotes(), "alpha", 2), identifier("count", 2), 2),
  ]);
  assert.deepEqual(codes(result.diagnostics), []);
  assert.equal(result.canExecute, true);
});

test("a later set with an incompatible inferred type is rejected", () => {
  const result = compile([
    { op: "set", name: "count", value: number(1), range: at(0) },
    { op: "set", name: "count", value: text("two"), range: at(1) },
  ]);
  assert.deepEqual(codes(result.diagnostics), ["type.mismatch"]);
  assert.equal(result.diagnostics[0].params.expected, "number");
});

test("a duplicate define is rejected, and a shadowing one is not", () => {
  const duplicate = compile([
    { op: "define", name: "x", value: number(1), range: at(0) },
    { op: "define", name: "x", value: number(2), range: at(1) },
  ]);
  assert.deepEqual(codes(duplicate.diagnostics), ["name.duplicate"]);

  // A loop binding may reuse an outer name; the body sees the binding.
  const shadow = compile([
    { op: "define", name: "note", value: number(1), range: at(0) },
    forEach(
      selectionNotes(),
      "note",
      [assign(member(identifier("note"), "alpha", 1), number(1), 1)],
      1,
    ),
  ]);
  assert.equal(shadow.canExecute, true);
});

test("the if condition must be a boolean and its branches see the outer scope", () => {
  const valid = compile([
    {
      op: "define",
      name: "flag",
      value: { kind: "literal", literalKind: "boolean", value: true, range: at(0) },
      range: at(0),
    },
    {
      op: "if",
      condition: identifier("flag"),
      then: [assign(member(selectionNotes(), "alpha", 1), number(1), 1)],
      otherwise: undefined,
      range: at(1),
    },
  ]);
  assert.equal(valid.canExecute, true);

  const invalid = compile([
    {
      op: "if",
      condition: number(1),
      then: [],
      otherwise: [],
      range: at(0),
    },
  ]);
  assert.deepEqual(codes(invalid.diagnostics), ["type.expectedBoolean"]);
});

test("a variable declared in one branch does not escape it", () => {
  const result = compile([
    {
      op: "if",
      condition: { kind: "literal", literalKind: "boolean", value: true, range: at(0) },
      then: [{ op: "define", name: "inner", value: number(1), range: at(1) }],
      otherwise: [],
      range: at(0),
    },
    // `inner` was declared inside the branch and is not visible here.
    assign(member(selectionNotes(), "alpha", 2), identifier("inner", 2), 2),
  ]);
  assert.deepEqual(codes(result.diagnostics), ["name.unknown"]);
  assert.equal(result.diagnostics[0].params.name, "inner");
});

test("for and while demand numeric limits and a boolean condition", () => {
  const ok = compile([
    {
      op: "for",
      variable: "i",
      from: number(0),
      to: number(3),
      step: undefined,
      body: [assign(member(selectionNotes(), "alpha", 1), identifier("i", 1), 1)],
      range: at(0),
    },
  ]);
  assert.equal(ok.canExecute, true);

  const badFrom = compile([
    {
      op: "for",
      variable: "i",
      from: text("0"),
      to: number(3),
      step: undefined,
      body: [],
      range: at(0),
    },
  ]);
  assert.deepEqual(codes(badFrom.diagnostics), ["type.expectedNumber"]);

  const badWhile = compile([{ op: "while", condition: number(0), body: [], range: at(0) }]);
  assert.deepEqual(codes(badWhile.diagnostics), ["type.expectedBoolean"]);
});

test("an unknown type is allowed through a slot and recorded as dynamic", () => {
  const result = compile(
    [
      {
        op: "while",
        condition: identifier("keepGoing"),
        body: [],
        range: at(0),
      },
      assign(member(selectionNotes(), "alpha", 1), identifier("value"), 1),
    ],
    { keepGoing: unknown("typed by the caller"), value: unknown("typed by the caller") },
  );
  assert.equal(result.canExecute, true);
  assert.deepEqual(result.diagnostics, []);
});

test("parameter references are resolved against the environment", () => {
  const known = compile(
    [
      assign(member(selectionNotes(), "alpha"), {
        kind: "parameter",
        name: "opacity",
        range: at(0),
      }),
    ],
    {
      opacity: NUMBER,
    },
  );
  assert.equal(known.canExecute, true);

  const missing = compile([
    assign(member(selectionNotes(), "alpha"), { kind: "parameter", name: "nope", range: at(0) }),
  ]);
  assert.deepEqual(codes(missing.diagnostics), ["name.unknown"]);
  assert.equal(missing.diagnostics[0].params.kind, "parameter");
});

test("method calls select an overload and report bad arguments precisely", () => {
  const count = compile([
    assign(
      member(selectionNotes(), "alpha", 0),
      { kind: "method", receiver: selectionNotes(), method: "count", args: [], range: at(0) },
      0,
    ),
  ]);
  assert.equal(count.canExecute, true);

  const unknownMethod = compile([
    assign(
      member(selectionNotes(), "alpha", 0),
      { kind: "method", receiver: selectionNotes(), method: "median", args: [], range: at(0) },
      0,
    ),
  ]);
  assert.deepEqual(codes(unknownMethod.diagnostics), ["method.unknown"]);

  const badArity = compile([
    assign(
      member(selectionNotes(), "alpha", 0),
      { kind: "method", receiver: text("abc"), method: "slice", args: [], range: at(0) },
      0,
    ),
  ]);
  assert.deepEqual(codes(badArity.diagnostics), ["method.argumentCount"]);
  assert.equal(badArity.diagnostics[0].params.expected, "2 or 1");

  const badArgument = compile([
    assign(
      member(selectionNotes(), "alpha", 0),
      {
        kind: "method",
        receiver: text("abc"),
        method: "slice",
        args: [number(0), text("1")],
        range: at(0),
      },
      0,
    ),
  ]);
  assert.deepEqual(codes(badArgument.diagnostics), ["method.argumentType"]);
  assert.equal(badArgument.diagnostics[0].params.position, "2");
});

test("index reads carry the element type and index writes are checked", () => {
  const read = compile([
    forEach(selectionNotes(), "note", [
      assign(
        member(identifier("note"), "alpha", 1),
        member(
          {
            kind: "index",
            receiver: member(identifier("selection"), "notes", 1),
            index: number(0, 1),
            range: at(1),
          },
          "alpha",
          1,
        ),
        1,
      ),
    ]),
  ]);
  assert.equal(read.canExecute, true);

  const badIndex = compile([
    assign(
      member(
        {
          kind: "index",
          receiver: member(identifier("selection"), "notes"),
          index: text("first"),
          range: at(0),
        },
        "alpha",
      ),
      number(1),
    ),
  ]);
  assert.deepEqual(codes(badIndex.diagnostics), ["index.invalidArgument"]);
});

test("binary operators combine types instead of widening to value", () => {
  const beats = compile([
    assign(
      member(selectionNotes(), "startTime", 0),
      {
        kind: "binary",
        operator: "add",
        left: { kind: "literal", literalKind: "beat", value: [1, 0, 1], range: at(0) },
        right: { kind: "literal", literalKind: "beat", value: [0, 1, 2], range: at(1) },
        range: at(0),
      },
      0,
    ),
  ]);
  assert.equal(beats.canExecute, true);

  const comparison = compile([
    {
      op: "while",
      condition: {
        kind: "binary",
        operator: "less",
        left: number(0),
        right: number(1),
        range: at(0),
      },
      body: [],
      range: at(0),
    },
  ]);
  assert.equal(comparison.canExecute, true);

  const booleanArithmetic = compile([
    {
      op: "while",
      condition: {
        kind: "binary",
        operator: "and",
        left: number(1),
        right: { kind: "literal", literalKind: "boolean", value: true, range: at(1) },
        range: at(0),
      },
      body: [],
      range: at(0),
    },
  ]);
  assert.deepEqual(codes(booleanArithmetic.diagnostics), ["binary.invalidOperands"]);
});

test("arithmetic keeps the beat type only when both operands are beats", () => {
  const arithmetic = (operator, left, right) =>
    compile([
      {
        op: "while",
        condition: { kind: "literal", literalKind: "boolean", value: true, range: at(9) },
        body: [
          assign(
            member(selectionNotes(), "alpha", 0),
            { kind: "binary", operator, left, right, range: at(0) },
            0,
          ),
        ],
        range: at(0),
      },
    ]);
  const beat = () => ({ kind: "literal", literalKind: "beat", value: [1, 0, 1], range: at(0) });

  // Number arithmetic stays a number: a numeric field accepts it, a beat field does not.
  for (const operator of ["subtract", "multiply", "divide", "modulo"]) {
    assert.equal(arithmetic(operator, number(2), number(3)).canExecute, true, operator);
  }
  assert.deepEqual(
    codes(arithmetic("multiply", beat(), number(2)).diagnostics).filter(
      (code) => code === "type.mismatch",
    ),
    [],
    "mixing a beat with a number stays numeric",
  );
  // Beat arithmetic keeps the beat type, so writing it into a numeric field is refused.
  assert.deepEqual(codes(arithmetic("subtract", beat(), beat()).diagnostics), ["type.mismatch"]);
});

test("the compiled program reports canExecute false whenever anything is reported", () => {
  const result = compile([assign(member(selectionNotes(), "alpha"), text("not a number"))]);
  assert.equal(result.canExecute, false);
  assert.equal(result.typedProgram, undefined);
  assert.ok(result.diagnostics.length > 0);
});

test("a clean program lowers to typed IR with one frame per binding site", () => {
  const result = compile([
    forEach(selectionNotes(), "note", [
      assign(member(identifier("note"), "alpha", 1), number(1), 1),
    ]),
  ]);
  assert.equal(result.canExecute, true);
  const typed = result.typedProgram;
  assert.ok(typed);
  const loop = typed.statements[0];
  assert.equal(loop.op, "forEach");
  // The binding lives in a frame of its own, and the body reads that frame.
  assert.ok(loop.frame > 0);
  const inner = loop.body.statements[0];
  assert.equal(inner.op, "assign");
  // `note.alpha` is a plain member write: the receiver `note` is the loop binding.
  assert.equal(inner.target.kind, "member");
  assert.equal(inner.target.target.kind, "objectField");
  assert.equal(inner.target.target.object, "notes");
  assert.equal(inner.target.target.field, "alpha");
  assert.equal(inner.target.receiver.kind, "binding");
  assert.equal(inner.target.receiver.frame, loop.frame);
});

test("declarations supply Extension members and methods to the program", () => {
  const declarations = {
    properties: [
      {
        ref: { owner: "demo", id: "tint" },
        object: "notes",
        name: "tint",
        readType: BOOLEAN,
        writeType: BOOLEAN,
      },
    ],
    methods: [
      {
        ref: { owner: "demo", id: "average" },
        name: "average",
        receivers: [arrayOf(objectType("notes"))],
        overloads: [{ params: [], returns: NUMBER }],
      },
    ],
  };
  const result = compileProgram(
    program([
      assign(member(selectionNotes(), "tint"), {
        kind: "literal",
        literalKind: "boolean",
        value: true,
        range: at(0),
      }),
      assign(
        member(selectionNotes(), "alpha", 1),
        { kind: "method", receiver: selectionNotes(1), method: "average", args: [], range: at(1) },
        1,
      ),
    ]),
    { declarations, parameters: new Map() },
  );
  assert.equal(result.canExecute, true);
  assert.deepEqual(result.diagnostics, []);
});

test("a program with no statements compiles and executes", () => {
  const result = compile([]);
  assert.equal(result.canExecute, true);
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(result.typedProgram.statements, []);
  assert.equal(result.typedProgram.frames, 1);
});
