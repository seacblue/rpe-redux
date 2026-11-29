/**
 * Verifies that the compiler surface accepts exactly one AST.
 *
 * A program that does not have the canonical shape is malformed input: an unknown
 * kind, a missing field, or a value of the wrong shape. There is no second
 * vocabulary to translate, so a value shaped like an older node is simply an
 * unknown kind and gets no special treatment.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  checkExpression,
  checkProgramShape,
  checkStatement,
  compileProgram,
} from "../../../core/extensions/compiler/index.ts";

/** A range wide enough to identify a node. */
const at = (start, end = start + 1) => ({ start, end });

/** A minimal valid program, for mutation. */
const program = (statements) => ({ name: "script.rpe.js", source: "", statements });

/** An environment with nothing declared. */
const environment = { declarations: { properties: [], methods: [] }, parameters: new Map() };

/** The rejection reason for a guarded value. */
const reasonOf = (result) => (result.ok ? "accepted" : result.rejection.reason);

/** The dotted path a rejection points at. */
const pathOf = (result) => (result.ok ? undefined : result.rejection.path);

test("an unknown expression kind is refused by name", () => {
  for (const kind of ["collection", "binding", "field", "object", "inlineVariable"]) {
    const expression = checkExpression({ kind, range: at(0) }, "root");
    assert.equal(reasonOf(expression), "unknownKind", `${kind} must be refused`);
  }
});

test("an unknown statement op is refused by name", () => {
  for (const op of ["batch", "transaction", "select", "crud"]) {
    const result = checkStatement({ op, range: at(0) }, "0");
    assert.equal(reasonOf(result), "unknownKind", `${op} must be refused`);
  }
});

test("a value that is not an expression node is refused", () => {
  assert.equal(reasonOf(checkExpression(3, "root")), "notAnObject");
  assert.equal(reasonOf(checkExpression("0.5", "root")), "notAnObject");
  assert.equal(reasonOf(checkExpression(true, "root")), "notAnObject");
  assert.equal(reasonOf(checkExpression([1, 2], "root")), "notAnObject");
});

test("an assignment without a member or index target is refused", () => {
  const result = checkStatement(
    {
      op: "assign",
      kind: "notes",
      field: "alpha",
      value: { kind: "literal", literalKind: "number", value: 1, range: at(0) },
      range: at(0),
    },
    "0",
  );
  assert.equal(reasonOf(result), "missingField");
  assert.equal(pathOf(result), "0/target");
});

test("the canonical shapes are accepted", () => {
  const canonical = program([
    {
      op: "forEach",
      source: {
        kind: "member",
        receiver: { kind: "identifier", name: "selection", range: at(0) },
        name: "notes",
        range: at(0),
      },
      binding: "note",
      body: [
        {
          op: "assign",
          target: {
            kind: "member",
            receiver: { kind: "identifier", name: "note", range: at(1) },
            name: "alpha",
            range: at(1),
          },
          value: { kind: "literal", literalKind: "number", value: 0.5, range: at(1) },
          range: at(1),
        },
      ],
      range: at(0),
    },
  ]);
  assert.equal(reasonOf(checkProgramShape(canonical)), "accepted");
  const result = compileProgram(canonical, environment);
  assert.equal(result.canExecute, true);
});

test("a malformed program reports the field that is missing", () => {
  assert.equal(reasonOf(checkProgramShape(null)), "notAnObject");
  assert.equal(reasonOf(checkProgramShape({ source: "", statements: [] })), "missingField");
  assert.equal(pathOf(checkProgramShape({ name: "a", source: "", statements: [] })), undefined);
  assert.equal(reasonOf(checkStatement({ op: "notice", message: "hi" }, "0")), "missingField");
  assert.equal(reasonOf(checkStatement({ op: "dance", range: at(0) }, "0")), "unknownKind");
});
