/* eslint-disable max-lines -- core script flow analysis keeps every statement handler and scope rule in one pass. */
/**
 * Statement flow analysis: walk every statement once, inferring in the right
 * scope and reporting each slot's obligation.
 *
 * The walk answers two questions per statement. What type does each of its slots
 * have — so lowering never re-infers — and what scope continues after it — so the
 * next statement sees exactly the bindings that are actually in scope.
 *
 * A statement that cannot be analyzed becomes `invalid`, and each body it owns
 * becomes `unavailable` with a `blockedBy` path and no diagnostics of its own.
 * That is how one mistake produces one error rather than one error per line
 * beneath it. The suppression is structural: a body is not even walked, so there
 * is nothing to filter afterwards.
 */

import type { Expression, FieldEntry, MutableObjectName, NodePath, Statement } from "./ast.ts";
import { MAX_STATEMENT_DEPTH } from "./astGuards.ts";
import type { Diagnostic } from "./diagnostics.ts";
import { diagnostic } from "./diagnostics.ts";
import type { SlotName } from "./expectations.ts";
import { checkExpectation } from "./expectations.ts";
import type { InferenceContext, TypedExpression } from "./infer.ts";
import { analyzeTarget, expressionPath, inferExpression, satisfiesWrite } from "./infer.ts";
import type { SchemaField } from "./schema.ts";
import { createField, requiredCreateFields, updateField } from "./schema.ts";
import type { Scope } from "./scopes.ts";
import { assignBinding, declare, isBound, lookup, openScope, unavailableIn } from "./scopes.ts";
import {
  arrayOf,
  BEAT,
  BOOLEAN,
  COLOR,
  describeType,
  entityId,
  ERROR_TYPE,
  NUMBER,
  sameType,
  STRING,
  type Type,
} from "./types.ts";

/** Whether one statement compiled, cannot be type-checked, or cannot run at all. */
export type StepState = "valid" | "invalid" | "unavailable";

/** The roles a statement's nested bodies occupy. */
export type BodyRole = "then" | "otherwise" | "body";

/** One analyzed statement. */
export interface StatementAnalysis {
  /** The path to this statement from the program root. */
  readonly path: NodePath;
  readonly op: Statement["op"];
  readonly state: StepState;
  /** The scope current when this statement began. */
  readonly entry: Scope;
  /** The scope that continues after this statement. */
  readonly exit: Scope;
  /** Diagnostics owned by this statement, not by its bodies. */
  readonly diagnostics: readonly Diagnostic[];
  /** For an unavailable body: the statement whose failure blocked it. */
  readonly blockedBy: NodePath | undefined;
  /** The type inferred for each slot this statement analyzed, keyed by role. */
  readonly types: ReadonlyMap<string, Type>;
  /** The write surface an assignment target resolved to, when it resolved. */
  readonly writeType: Type | undefined;
  /** The analyzed bodies of this statement, keyed by role. */
  readonly children: ReadonlyMap<BodyRole, readonly StatementAnalysis[]>;
}

/** What analyzing one statement produced. */
interface StatementOutcome {
  readonly analysis: StatementAnalysis;
  /** The scope that continues after the statement. */
  readonly exit: Scope;
}

/** Analyze one statement list in `scope`, starting at `basePath`. */
export function analyzeStatements(
  context: InferenceContext,
  statements: readonly Statement[],
  scope: Scope,
  basePath: NodePath,
  exit?: { current?: Scope },
): StatementAnalysis[] {
  let current = scope;
  const analyses: StatementAnalysis[] = [];
  const depth = Math.floor(basePath.length / 2);
  for (const [index, statement] of statements.entries()) {
    const path = Object.freeze([...basePath, index]);
    if (depth > MAX_STATEMENT_DEPTH) {
      analyses.push(
        Object.freeze({
          path,
          op: statement.op,
          state: "invalid",
          entry: current,
          exit: current,
          diagnostics: Object.freeze([
            diagnostic("syntax.unknownNode", statement.range, path, {
              detail: "depthExceeded",
            }),
          ]),
          blockedBy: undefined,
          types: EMPTY_TYPES,
          writeType: undefined,
          children: EMPTY_CHILDREN,
        }),
      );
      continue;
    }
    const outcome = analyzeStatement({ ...context, scope: current }, statement, path);
    analyses.push(outcome.analysis);
    current = outcome.exit;
  }
  if (exit) {
    exit.current = current;
  }
  return analyses;
}

/** Analyze one statement, returning its analysis and the scope that continues. */
function analyzeStatement(
  context: InferenceContext,
  statement: Statement,
  path: NodePath,
): StatementOutcome {
  const blocked = unavailableIn(context.scope);
  if (blocked) {
    return {
      analysis: unavailableAnalysis(statement.op, context.scope, path, blocked.blockedBy),
      exit: context.scope,
    };
  }
  switch (statement.op) {
    case "assign":
      return analyzeAssign(context, statement, path);
    case "define":
      return analyzeDefine(context, statement, path);
    case "set":
      return analyzeSet(context, statement, path);
    case "notice":
      return analyzeNotice(context, statement, path);
    case "goto":
      return analyzeGoto(context, statement, path);
    case "if":
      return analyzeIf(context, statement, path);
    case "forEach":
      return analyzeForEach(context, statement, path);
    case "repeat":
      return analyzeRepeat(context, statement, path);
    case "create":
      return analyzeCreate(context, statement, path);
    case "update":
      return analyzeUpdate(context, statement, path);
    case "delete":
      return analyzeDelete(context, statement, path);
    case "move":
      return analyzeMove(context, statement, path);
    case "clone":
      return analyzeClone(context, statement, path);
    case "setSelection":
      return analyzeSelect(context, statement, path);
    case "switchLine":
      return analyzeSwitchLine(context, statement, path);
    case "setBpm":
      return analyzeSetBpm(context, statement, path);
    case "lineGroup":
      return analyzeLineGroup(context, statement, path);
    case "marker":
      return analyzeMarker(context, statement, path);
    case "batchEdit":
      return analyzeBatchTarget(context, statement, path, false);
    case "cloneEvents":
      return analyzeBatchTarget(context, statement, path, true);
    case "shaderEvent":
    case "effect":
      return analyzeShaderEffect(context, statement, path);
    case "blockArea":
      return analyzeBlockArea(context, statement, path);
  }
}

/** Check the expression supplied to a typed batch operation without exposing an object picker. */
function analyzeBatchTarget(
  context: InferenceContext,
  statement: Extract<Statement, { op: "batchEdit" | "cloneEvents" }>,
  path: NodePath,
  eventsOnly: boolean,
): StatementOutcome {
  const targetPath = expressionPath(path, "target");
  const target = inferExpression(context, statement.target, targetPath);
  const diagnostics = [
    ...target.diagnostics,
    ...checkBatchTarget(target, statement.target, targetPath, eventsOnly),
  ];
  return {
    analysis: analysis(context.scope, path, statement.op, {
      exit: context.scope,
      diagnostics,
      types: new Map([["target", target.type]]),
    }),
    exit: context.scope,
  };
}

/** Accept an entity id or an entity-id array and let runtime data choose the concrete family. */
function checkBatchTarget(
  typed: TypedExpression,
  expression: Expression,
  path: NodePath,
  eventsOnly: boolean,
): Diagnostic[] {
  if (typed.type.kind === "error" || typed.type.kind === "unknown") {
    return [];
  }
  const expected = eventsOnly
    ? "eventId or array<eventId>"
    : "noteId/eventId or an array of either";
  const validEntity = (entity: string): boolean =>
    eventsOnly ? entity === "event" : entity === "note" || entity === "event";
  if (typed.type.kind === "entityId" && validEntity(typed.type.entity)) {
    return [];
  }
  if (
    typed.type.kind === "array" &&
    (typed.type.element.kind === "unknown" ||
      (typed.type.element.kind === "entityId" && validEntity(typed.type.element.entity)))
  ) {
    return [];
  }
  return [
    diagnostic("type.mismatch", expression.range, path, {
      expected,
      actual: describeType(typed.type),
    }),
  ];
}

/** The analysis of a statement skipped because its enclosing header failed. */
function unavailableAnalysis(
  op: Statement["op"],
  scope: Scope,
  path: NodePath,
  blockedBy: NodePath,
): StatementAnalysis {
  return Object.freeze({
    path,
    op,
    state: "unavailable",
    entry: scope,
    exit: scope,
    diagnostics: Object.freeze([]),
    blockedBy,
    types: EMPTY_TYPES,
    writeType: undefined,
    children: EMPTY_CHILDREN,
  });
}

const EMPTY_TYPES: ReadonlyMap<string, Type> = Object.freeze(new Map());
const EMPTY_CHILDREN: ReadonlyMap<BodyRole, readonly StatementAnalysis[]> = Object.freeze(
  new Map(),
);

/** Build one analysis record, filling the optional fields with their defaults. */
function analysis(
  scope: Scope,
  path: NodePath,
  op: Statement["op"],
  fields: {
    readonly exit: Scope;
    readonly diagnostics: readonly Diagnostic[];
    readonly types?: ReadonlyMap<string, Type>;
    readonly writeType?: Type;
    readonly children?: ReadonlyMap<BodyRole, readonly StatementAnalysis[]>;
  },
): StatementAnalysis {
  return Object.freeze({
    path,
    op,
    state: fields.diagnostics.length === 0 ? "valid" : "invalid",
    entry: scope,
    exit: fields.exit,
    diagnostics: Object.freeze([...fields.diagnostics]),
    blockedBy: undefined,
    types: fields.types ?? EMPTY_TYPES,
    writeType: fields.writeType,
    children: fields.children ?? EMPTY_CHILDREN,
  });
}

/** Report a value that does not satisfy its slot. */
function checkSlot(
  slot: SlotName,
  typed: TypedExpression,
  expression: Expression,
  path: NodePath,
): Diagnostic[] {
  if (typed.type.kind === "error") {
    return [];
  }
  const result = checkExpectation(slot, typed.type);
  if (result.ok) {
    return [];
  }
  return [
    diagnostic(slotDiagnosticCode(slot), expression.range, path, {
      slot,
      expected: result.expected,
      actual: result.actual,
    }),
  ];
}

/** Map a slot to the diagnostic code its mismatch reports. */
function slotDiagnosticCode(slot: SlotName): Diagnostic["code"] {
  switch (slot) {
    case "forEach.source":
      return "type.expectedArray";
    case "if.condition":
      return "type.expectedBoolean";
    case "repeat.count":
      return "type.expectedNumber";
    default:
      return "type.mismatch";
  }
}

/** `target = value`: resolve the target's write surface, then check the right side. */
function analyzeAssign(
  context: InferenceContext,
  statement: Extract<Statement, { op: "assign" }>,
  path: NodePath,
): StatementOutcome {
  const resolve = analyzeTarget(context, statement.target, expressionPath(path, "target"));
  const value = inferExpression(context, statement.value, expressionPath(path, "value"));
  const diagnostics = [...resolve.diagnostics, ...value.diagnostics];
  const types = new Map<string, Type>([
    ["target", resolve.status === "writable" ? resolve.writeType : ERROR_TYPE],
    [
      "receiver",
      inferExpression(context, statement.target.receiver, expressionPath(path, "receiver")).type,
    ],
    ["value", value.type],
  ]);
  if (statement.target.kind === "index") {
    types.set(
      "index",
      inferExpression(context, statement.target.index, expressionPath(path, "index")).type,
    );
  }
  if (resolve.status === "writable" && value.type.kind !== "error") {
    const acceptsValue =
      satisfiesWrite(resolve.writeType, resolve.accepts, value.type) ||
      (resolve.receiverIsArray === true &&
        value.type.kind === "array" &&
        satisfiesWrite(resolve.writeType, resolve.accepts, value.type.element));
    if (!acceptsValue) {
      diagnostics.push(
        diagnostic("type.mismatch", statement.value.range, expressionPath(path, "value"), {
          slot: "assign.value",
          expected: describeType(resolve.writeType),
          actual: describeType(value.type),
        }),
      );
    }
  }
  return {
    analysis: analysis(context.scope, path, statement.op, {
      exit: context.scope,
      diagnostics,
      types,
      writeType: resolve.status === "writable" ? resolve.writeType : undefined,
    }),
    exit: context.scope,
  };
}

/** `define name = value`: the name must be fresh and the value be typed. */
function analyzeDefine(
  context: InferenceContext,
  statement: Extract<Statement, { op: "define" }>,
  path: NodePath,
): StatementOutcome {
  const value = inferExpression(context, statement.value, expressionPath(path, "value"));
  const diagnostics = [...value.diagnostics];
  const types = new Map([["value", value.type]]);
  if (isBound(context.scope, statement.name)) {
    diagnostics.push(diagnostic("name.duplicate", statement.range, path, { name: statement.name }));
    return {
      analysis: analysis(context.scope, path, statement.op, {
        exit: context.scope,
        diagnostics,
        types,
      }),
      exit: context.scope,
    };
  }
  if (value.type.kind === "error") {
    return {
      analysis: analysis(context.scope, path, statement.op, {
        exit: context.scope,
        diagnostics,
        types,
      }),
      exit: context.scope,
    };
  }
  const exit = declare(context.scope, statement.name, value.type, "variable", path);
  return {
    analysis: analysis(context.scope, path, statement.op, { exit, diagnostics, types }),
    exit,
  };
}

/** `set name = value`: infer a fresh name, then require compatible later writes. */
function analyzeSet(
  context: InferenceContext,
  statement: Extract<Statement, { op: "set" }>,
  path: NodePath,
): StatementOutcome {
  const value = inferExpression(context, statement.value, expressionPath(path, "value"));
  const diagnostics = [...value.diagnostics];
  const types = new Map([["value", value.type]]);
  if (value.type.kind === "error") {
    return {
      analysis: analysis(context.scope, path, statement.op, {
        exit: context.scope,
        diagnostics,
        types,
      }),
      exit: context.scope,
    };
  }
  const existing = lookup(context.scope, statement.name);
  if (!existing) {
    const exit = declare(context.scope, statement.name, value.type, "variable", path);
    return {
      analysis: analysis(context.scope, path, statement.op, { exit, diagnostics, types }),
      exit,
    };
  }
  const compatibleSet =
    sameType(existing.binding.type, value.type) ||
    (sameType(existing.binding.type, BEAT) && sameType(value.type, NUMBER));
  if (!compatibleSet) {
    diagnostics.push(
      diagnostic("type.mismatch", statement.range, path, {
        expected: describeType(existing.binding.type),
        actual: describeType(value.type),
      }),
    );
    return {
      analysis: analysis(context.scope, path, statement.op, {
        exit: context.scope,
        diagnostics,
        types,
      }),
      exit: context.scope,
    };
  }
  const exit = assignBinding(context.scope, statement.name, path);
  return {
    analysis: analysis(context.scope, path, statement.op, { exit, diagnostics, types }),
    exit,
  };
}

/** `notice`: the message is a template the runtime resolves; nothing to type. */
function analyzeNotice(
  context: InferenceContext,
  statement: Extract<Statement, { op: "notice" }>,
  path: NodePath,
): StatementOutcome {
  return {
    analysis: analysis(context.scope, path, statement.op, { exit: context.scope, diagnostics: [] }),
    exit: context.scope,
  };
}

/** `goto target`: the target must name one yellow procedure, never the main flow. */
function analyzeGoto(
  context: InferenceContext,
  statement: Extract<Statement, { op: "goto" }>,
  path: NodePath,
): StatementOutcome {
  const diagnostics = context.procedureIds?.has(statement.target)
    ? []
    : [diagnostic("goto.unknownTarget", statement.range, path, { target: statement.target })];
  return {
    analysis: analysis(context.scope, path, statement.op, {
      exit: context.scope,
      diagnostics,
    }),
    exit: context.scope,
  };
}

/** `if`: the condition must be boolean; either branch may declare locals. */
function analyzeIf(
  context: InferenceContext,
  statement: Extract<Statement, { op: "if" }>,
  path: NodePath,
): StatementOutcome {
  const conditionPath = expressionPath(path, "condition");
  const condition = inferExpression(context, statement.condition, conditionPath);
  const diagnostics = [
    ...condition.diagnostics,
    ...checkSlot("if.condition", condition, statement.condition, conditionPath),
  ];
  const types = new Map([["condition", condition.type]]);
  const children = new Map<BodyRole, readonly StatementAnalysis[]>();
  if (condition.type.kind !== "error") {
    children.set("then", analyzeBody(context, statement.then, path, "then"));
    if (statement.otherwise) {
      children.set("otherwise", analyzeBody(context, statement.otherwise, path, "otherwise"));
    }
  } else {
    children.set("then", blockedBody(context, statement.then, path, "then"));
    if (statement.otherwise) {
      children.set("otherwise", blockedBody(context, statement.otherwise, path, "otherwise"));
    }
  }
  return {
    analysis: analysis(context.scope, path, statement.op, {
      exit: context.scope,
      diagnostics,
      types,
      children,
    }),
    exit: context.scope,
  };
}

/** Analyze one body in a child scope. */
function analyzeBody(
  context: InferenceContext,
  body: readonly Statement[],
  ownerPath: NodePath,
  role: BodyRole,
): readonly StatementAnalysis[] {
  const bodyPath: NodePath = Object.freeze([...ownerPath, role]);
  return analyzeStatements(context, body, openScope(context.scope, bodyPath), bodyPath);
}

/** `forEach source as name`: an array source is required and its element types the binding. */
function analyzeForEach(
  context: InferenceContext,
  statement: Extract<Statement, { op: "forEach" }>,
  path: NodePath,
): StatementOutcome {
  const sourcePath = expressionPath(path, "source");
  const source = inferExpression(context, statement.source, sourcePath);
  const diagnostics = [
    ...source.diagnostics,
    ...checkSlot("forEach.source", source, statement.source, sourcePath),
  ];
  const types = new Map([["source", source.type]]);
  const children = new Map<BodyRole, readonly StatementAnalysis[]>();
  if (source.type.kind === "array") {
    const bodyPath: NodePath = Object.freeze([...path, "body"]);
    const opened = openScope(context.scope, bodyPath);
    const bound = declare(opened, statement.binding, source.type.element, "binding", path);
    children.set("body", analyzeStatements(context, statement.body, bound, bodyPath));
  } else {
    children.set("body", blockedBody(context, statement.body, path, "body"));
  }
  return {
    analysis: analysis(context.scope, path, statement.op, {
      exit: context.scope,
      diagnostics,
      types,
      children,
    }),
    exit: context.scope,
  };
}

/** Record every statement and nested body that cannot run as unavailable while preserving tree paths. */
function blockedBody(
  context: InferenceContext,
  body: readonly Statement[],
  ownerPath: NodePath,
  role: BodyRole = "body",
  blockedBy: NodePath = ownerPath,
): readonly StatementAnalysis[] {
  const bodyPath: NodePath = Object.freeze([...ownerPath, role]);
  return body.map((statement, index) => {
    const statementPath = Object.freeze([...bodyPath, index]);
    const nested = new Map<BodyRole, readonly StatementAnalysis[]>();
    if (statement.op === "if") {
      nested.set("then", blockedBody(context, statement.then, statementPath, "then", blockedBy));
      if (statement.otherwise) {
        nested.set(
          "otherwise",
          blockedBody(context, statement.otherwise, statementPath, "otherwise", blockedBy),
        );
      }
    } else if (statement.op === "forEach" || statement.op === "repeat") {
      nested.set("body", blockedBody(context, statement.body, statementPath, "body", blockedBy));
    }
    return Object.freeze({
      path: statementPath,
      op: statement.op,
      state: "unavailable" as const,
      entry: context.scope,
      exit: context.scope,
      diagnostics: Object.freeze([]),
      blockedBy,
      types: EMPTY_TYPES,
      writeType: undefined,
      children: nested.size === 0 ? EMPTY_CHILDREN : nested,
    });
  });
}

/** `repeat count`: a numeric count, bounded by the runtime. */
function analyzeRepeat(
  context: InferenceContext,
  statement: Extract<Statement, { op: "repeat" }>,
  path: NodePath,
): StatementOutcome {
  const countPath = expressionPath(path, "count");
  const count = inferExpression(context, statement.count, countPath);
  const diagnostics = [
    ...count.diagnostics,
    ...checkSlot("repeat.count", count, statement.count, countPath),
  ];
  const types = new Map([["count", count.type]]);
  const children = new Map<BodyRole, readonly StatementAnalysis[]>([
    ["body", analyzeBody(context, statement.body, path, "body")],
  ]);
  return {
    analysis: analysis(context.scope, path, statement.op, {
      exit: context.scope,
      diagnostics,
      types,
      children,
    }),
    exit: context.scope,
  };
}

/** The outcome of analyzing one filled record against a schema. */
interface FieldAnalysis {
  readonly diagnostics: readonly Diagnostic[];
  readonly types: ReadonlyMap<string, Type>;
  /** The field names filled at least once. */
  readonly filled: ReadonlySet<string>;
}

/**
 * Analyze the fields of one create or update record.
 *
 * A name outside the schema is an error rather than a new chart property,
 * because the transaction kernel would refuse it. A field written twice is
 * ambiguous, so it is reported instead of letting the last entry win. A value is
 * checked against that one field's write surface, so a beat where a number
 * belongs is caught here instead of after the run has already begun.
 */
function analyzeFields(
  context: InferenceContext,
  object: MutableObjectName,
  fields: readonly FieldEntry[],
  path: NodePath,
  lookupField: (object: MutableObjectName, name: string) => SchemaField | undefined,
  slot: Extract<SlotName, "create.field" | "update.field">,
): FieldAnalysis {
  const diagnostics: Diagnostic[] = [];
  const types = new Map<string, Type>();
  const filled = new Set<string>();
  for (const [index, entry] of fields.entries()) {
    const valuePath: NodePath = Object.freeze([...path, "fields", index, "value"]);
    const value = inferExpression(context, entry.value, valuePath);
    diagnostics.push(...value.diagnostics);
    types.set(`field${index}`, value.type);
    const declared = lookupField(object, entry.field);
    if (!declared) {
      diagnostics.push(
        diagnostic("schema.unknownField", entry.range, valuePath, { object, name: entry.field }),
      );
      continue;
    }
    if (filled.has(entry.field)) {
      diagnostics.push(
        diagnostic("schema.duplicateField", entry.range, valuePath, { object, name: entry.field }),
      );
      continue;
    }
    filled.add(entry.field);
    if (
      value.type.kind !== "error" &&
      !satisfiesWrite(declared.type, declared.accepts, value.type)
    ) {
      diagnostics.push(
        diagnostic("type.mismatch", entry.value.range, valuePath, {
          slot,
          expected: describeType(declared.type),
          actual: describeType(value.type),
        }),
      );
    }
  }
  return { diagnostics, types, filled };
}

/**
 * `create object as name from { ... }`: the record must fill its schema and the
 * name is a fresh handle.
 *
 * The declared value is a string, because the id the host assigns is the handle
 * the rest of the program addresses the object with, and an id is a string.
 */
function analyzeCreate(
  context: InferenceContext,
  statement: Extract<Statement, { op: "create" }>,
  path: NodePath,
): StatementOutcome {
  const fields = analyzeFields(
    context,
    statement.object,
    statement.fields,
    path,
    createField,
    "create.field",
  );
  const diagnostics = [...fields.diagnostics];
  for (const name of requiredCreateFields(statement.object)) {
    if (!fields.filled.has(name)) {
      // Each missing field gets its own node path: one diagnostic per field is what
      // lets the editor list them all instead of collapsing them into one.
      diagnostics.push(
        diagnostic(
          "schema.missingField",
          statement.range,
          Object.freeze([...path, "fields", name]),
          { object: statement.object, name },
        ),
      );
    }
  }
  if (isBound(context.scope, statement.binding)) {
    diagnostics.push(
      diagnostic("name.duplicate", statement.range, path, { name: statement.binding }),
    );
  }
  if (diagnostics.length > 0) {
    return {
      analysis: analysis(context.scope, path, statement.op, {
        exit: context.scope,
        diagnostics,
        types: fields.types,
      }),
      exit: context.scope,
    };
  }
  const entity =
    statement.object === "lines" ? "line" : statement.object === "notes" ? "note" : "event";
  const exit = declare(context.scope, statement.binding, entityId(entity), "variable", path);
  return {
    analysis: analysis(context.scope, path, statement.op, {
      exit,
      diagnostics,
      types: fields.types,
    }),
    exit,
  };
}

/** Check that a CRUD id is the UUID family addressed by the operation. */
function checkEntityId(
  typed: TypedExpression,
  expression: Expression,
  path: NodePath,
  object: MutableObjectName,
): Diagnostic[] {
  if (typed.type.kind === "error") {
    return [];
  }
  const expected = object === "lines" ? "line" : object === "notes" ? "note" : "event";
  if (typed.type.kind === "entityId" && typed.type.entity === expected) {
    return [];
  }
  return [
    diagnostic("type.mismatch", expression.range, path, {
      expected: `${expected}Id`,
      actual: describeType(typed.type),
    }),
  ];
}

/** `update object id from { ... }`: the id is a handle and every field must patch. */
function analyzeUpdate(
  context: InferenceContext,
  statement: Extract<Statement, { op: "update" }>,
  path: NodePath,
): StatementOutcome {
  const idPath = expressionPath(path, "id");
  const id = inferExpression(context, statement.id, idPath);
  const fields = analyzeFields(
    context,
    statement.object,
    statement.fields,
    path,
    updateField,
    "update.field",
  );
  const diagnostics = [
    ...(statement.fields.length >= 1
      ? []
      : [
          diagnostic("schema.missingField", statement.range, path, {
            object: statement.object,
            name: "fields",
          }),
        ]),
    ...id.diagnostics,
    ...checkEntityId(id, statement.id, idPath, statement.object),
    ...fields.diagnostics,
  ];
  const types = new Map<string, Type>([...fields.types, ["id", id.type]]);
  return {
    analysis: analysis(context.scope, path, statement.op, {
      exit: context.scope,
      diagnostics,
      types,
    }),
    exit: context.scope,
  };
}

/** Check that an id expression is an entityId (or optionally an array of entityIds) of `object`. */
function checkEntityIdOrArray(
  typed: TypedExpression,
  expression: Expression,
  path: NodePath,
  object: MutableObjectName,
): Diagnostic[] {
  if (typed.type.kind === "error" || typed.type.kind === "unknown") {
    return [];
  }
  const expected = object === "lines" ? "line" : object === "notes" ? "note" : "event";
  if (typed.type.kind === "entityId" && typed.type.entity === expected) {
    return [];
  }
  if (
    typed.type.kind === "array" &&
    (typed.type.element.kind === "unknown" ||
      (typed.type.element.kind === "entityId" && typed.type.element.entity === expected))
  ) {
    return [];
  }
  return [
    diagnostic("type.mismatch", expression.range, path, {
      expected: `${expected}Id`,
      actual: describeType(typed.type),
    }),
  ];
}

/** Check an optional expression against one primary type plus accepted alternatives. */
function checkTypedSlot(
  typed: TypedExpression,
  expression: Expression,
  path: NodePath,
  primary: Type,
  accepts: readonly Type[],
  slot: string,
): Diagnostic[] {
  if (typed.type.kind === "error") {
    return [];
  }
  if (satisfiesWrite(primary, accepts, typed.type)) {
    return [];
  }
  return [
    diagnostic("type.mismatch", expression.range, path, {
      slot,
      expected: describeType(primary),
      actual: describeType(typed.type),
    }),
  ];
}

/** `delete object id`: the id is a handle and nothing else is required. */
function analyzeDelete(
  context: InferenceContext,
  statement: Extract<Statement, { op: "delete" }>,
  path: NodePath,
): StatementOutcome {
  const idPath = expressionPath(path, "id");
  const id = inferExpression(context, statement.id, idPath);
  const diagnostics = [
    ...id.diagnostics,
    ...checkEntityId(id, statement.id, idPath, statement.object),
  ];
  const types = new Map<string, Type>([["id", id.type]]);
  return {
    analysis: analysis(context.scope, path, statement.op, {
      exit: context.scope,
      diagnostics,
      types,
    }),
    exit: context.scope,
  };
}

/** Shared target & optional-field analysis for `move` and `clone`. */
function analyzeMoveOrCloneSlots(
  context: InferenceContext,
  statement: Extract<Statement, { op: "move" | "clone" }>,
  path: NodePath,
  requireDestination: boolean,
): {
  readonly diagnostics: Diagnostic[];
  readonly types: Map<string, Type>;
  readonly idType: Type;
} {
  const idPath = expressionPath(path, "id");
  const id = inferExpression(context, statement.id, idPath);
  const diagnostics: Diagnostic[] = [
    ...id.diagnostics,
    ...checkEntityIdOrArray(id, statement.id, idPath, statement.object),
  ];
  const types = new Map<string, Type>([["id", id.type]]);
  const hasDestination =
    statement.lineId !== undefined ||
    statement.lineIndex !== undefined ||
    (statement.object === "events" &&
      (statement.eventType !== undefined || statement.layer !== undefined));
  if (requireDestination && !hasDestination) {
    diagnostics.push(
      diagnostic("schema.missingField", statement.range, path, {
        object: statement.object,
        name: "lineId",
      }),
    );
  }
  if (statement.lineId !== undefined) {
    const slotPath = expressionPath(path, "lineId");
    const inferred = inferExpression(context, statement.lineId, slotPath);
    types.set("lineId", inferred.type);
    diagnostics.push(
      ...inferred.diagnostics,
      ...checkTypedSlot(
        inferred,
        statement.lineId,
        slotPath,
        entityId("line"),
        [STRING, NUMBER],
        `${statement.op}.lineId`,
      ),
    );
  }
  if (statement.lineIndex !== undefined) {
    const slotPath = expressionPath(path, "lineIndex");
    const inferred = inferExpression(context, statement.lineIndex, slotPath);
    types.set("lineIndex", inferred.type);
    diagnostics.push(
      ...inferred.diagnostics,
      ...checkTypedSlot(
        inferred,
        statement.lineIndex,
        slotPath,
        NUMBER,
        [],
        `${statement.op}.lineIndex`,
      ),
    );
  }
  if (statement.eventType !== undefined) {
    const slotPath = expressionPath(path, "eventType");
    const inferred = inferExpression(context, statement.eventType, slotPath);
    types.set("eventType", inferred.type);
    diagnostics.push(
      ...inferred.diagnostics,
      ...checkTypedSlot(
        inferred,
        statement.eventType,
        slotPath,
        STRING,
        [],
        `${statement.op}.eventType`,
      ),
    );
  }
  if (statement.layer !== undefined) {
    const slotPath = expressionPath(path, "layer");
    const inferred = inferExpression(context, statement.layer, slotPath);
    types.set("layer", inferred.type);
    diagnostics.push(
      ...inferred.diagnostics,
      ...checkTypedSlot(
        inferred,
        statement.layer,
        slotPath,
        NUMBER,
        [STRING],
        `${statement.op}.layer`,
      ),
    );
  }
  if (statement.fields && statement.fields.length > 0) {
    const fields = analyzeFields(
      context,
      statement.object,
      statement.fields,
      path,
      updateField,
      "update.field",
    );
    diagnostics.push(...fields.diagnostics);
    for (const [key, value] of fields.types) {
      types.set(key, value);
    }
  }
  return { diagnostics, types, idType: id.type };
}

/** `move`: move one or more notes/events to another line, layer, or track preserving UUIDs. */
function analyzeMove(
  context: InferenceContext,
  statement: Extract<Statement, { op: "move" }>,
  path: NodePath,
): StatementOutcome {
  const { diagnostics, types } = analyzeMoveOrCloneSlots(context, statement, path, true);
  return {
    analysis: analysis(context.scope, path, statement.op, {
      exit: context.scope,
      diagnostics,
      types,
    }),
    exit: context.scope,
  };
}

/** `clone`: copy one or more notes/events with optional destination/field overrides and binding. */
function analyzeClone(
  context: InferenceContext,
  statement: Extract<Statement, { op: "clone" }>,
  path: NodePath,
): StatementOutcome {
  const { diagnostics, types, idType } = analyzeMoveOrCloneSlots(context, statement, path, false);
  if (statement.as !== undefined) {
    if (!statement.as.trim()) {
      diagnostics.push(
        diagnostic("schema.missingField", statement.range, path, {
          object: statement.object,
          name: "as",
        }),
      );
    } else if (isBound(context.scope, statement.as)) {
      diagnostics.push(diagnostic("name.duplicate", statement.range, path, { name: statement.as }));
    }
  }
  if (diagnostics.length > 0 || statement.as === undefined) {
    return {
      analysis: analysis(context.scope, path, statement.op, {
        exit: context.scope,
        diagnostics,
        types,
      }),
      exit: context.scope,
    };
  }
  const entity = statement.object === "notes" ? "note" : "event";
  const boundType = idType.kind === "array" ? arrayOf(entityId(entity)) : entityId(entity);
  const exit = declare(context.scope, statement.as, boundType, "variable", path);
  return {
    analysis: analysis(context.scope, path, statement.op, { exit, diagnostics, types }),
    exit,
  };
}

/** `setSelection`: set, add, remove, or clear the active editor selection on commit. */
function analyzeSelect(
  context: InferenceContext,
  statement: Extract<Statement, { op: "setSelection" }>,
  path: NodePath,
): StatementOutcome {
  const diagnostics: Diagnostic[] = [];
  const types = new Map<string, Type>();
  if (statement.mode !== "clear" && statement.target === undefined) {
    diagnostics.push(
      diagnostic("schema.missingField", statement.range, path, {
        object: "selection",
        name: "target",
      }),
    );
  }
  if (statement.target !== undefined) {
    const targetPath = expressionPath(path, "target");
    const inferred = inferExpression(context, statement.target, targetPath);
    types.set("target", inferred.type);
    diagnostics.push(...inferred.diagnostics);
    if (inferred.type.kind !== "error" && inferred.type.kind !== "unknown") {
      if (statement.object === "lines") {
        const isLineTarget =
          (inferred.type.kind === "entityId" && inferred.type.entity === "line") ||
          (inferred.type.kind === "primitive" && inferred.type.name === "number") ||
          (inferred.type.kind === "array" &&
            (inferred.type.element.kind === "unknown" ||
              (inferred.type.element.kind === "entityId" &&
                inferred.type.element.entity === "line") ||
              (inferred.type.element.kind === "primitive" &&
                inferred.type.element.name === "number")));
        if (!isLineTarget) {
          diagnostics.push(
            diagnostic("type.mismatch", statement.target.range, targetPath, {
              slot: "select.target",
              expected: "lineId, number, or array<lineId | number>",
              actual: describeType(inferred.type),
            }),
          );
        }
      } else if (statement.object !== undefined) {
        diagnostics.push(
          ...checkEntityIdOrArray(inferred, statement.target, targetPath, statement.object),
        );
      } else {
        const isValidEntity =
          inferred.type.kind === "entityId" ||
          (inferred.type.kind === "array" &&
            (inferred.type.element.kind === "entityId" ||
              inferred.type.element.kind === "unknown"));
        if (!isValidEntity) {
          diagnostics.push(
            diagnostic("type.mismatch", statement.target.range, targetPath, {
              slot: "select.target",
              expected: "entityId or array<entityId>",
              actual: describeType(inferred.type),
            }),
          );
        }
      }
    }
  }
  return {
    analysis: analysis(context.scope, path, statement.op, {
      exit: context.scope,
      diagnostics,
      types,
    }),
    exit: context.scope,
  };
}

/** `switchLine`: switch active judge line by id, index, or name on commit. */
function analyzeSwitchLine(
  context: InferenceContext,
  statement: Extract<Statement, { op: "switchLine" }>,
  path: NodePath,
): StatementOutcome {
  const targetPath = expressionPath(path, "target");
  const target = inferExpression(context, statement.target, targetPath);
  const diagnostics = [
    ...target.diagnostics,
    ...checkTypedSlot(
      target,
      statement.target,
      targetPath,
      entityId("line"),
      [NUMBER, STRING],
      "switchLine.target",
    ),
  ];
  return {
    analysis: analysis(context.scope, path, statement.op, {
      exit: context.scope,
      diagnostics,
      types: new Map([["target", target.type]]),
    }),
    exit: context.scope,
  };
}

/** `setBpm`: add, update, upsert, or remove a BPM entry in `chart.BPMList`. */
function analyzeSetBpm(
  context: InferenceContext,
  statement: Extract<Statement, { op: "setBpm" }>,
  path: NodePath,
): StatementOutcome {
  const action = statement.action ?? "set";
  const startPath = expressionPath(path, "startTime");
  const startTime = inferExpression(context, statement.startTime, startPath);
  const diagnostics = [
    ...startTime.diagnostics,
    ...checkTypedSlot(
      startTime,
      statement.startTime,
      startPath,
      BEAT,
      [NUMBER],
      "setBpm.startTime",
    ),
  ];
  const types = new Map<string, Type>([["startTime", startTime.type]]);
  if (action !== "remove" && statement.bpm === undefined) {
    diagnostics.push(
      diagnostic("schema.missingField", statement.range, path, {
        object: "timing",
        name: "bpm",
      }),
    );
  }
  if (statement.bpm !== undefined) {
    const bpmPath = expressionPath(path, "bpm");
    const bpm = inferExpression(context, statement.bpm, bpmPath);
    types.set("bpm", bpm.type);
    diagnostics.push(
      ...bpm.diagnostics,
      ...checkTypedSlot(bpm, statement.bpm, bpmPath, NUMBER, [], "setBpm.bpm"),
    );
  }
  return {
    analysis: analysis(context.scope, path, statement.op, {
      exit: context.scope,
      diagnostics,
      types,
    }),
    exit: context.scope,
  };
}

/** `lineGroup`: create a line group and/or assign lines to a group. */
function analyzeLineGroup(
  context: InferenceContext,
  statement: Extract<Statement, { op: "lineGroup" }>,
  path: NodePath,
): StatementOutcome {
  const groupPath = expressionPath(path, "group");
  const group = inferExpression(context, statement.group, groupPath);
  const diagnostics = [
    ...group.diagnostics,
    ...checkTypedSlot(
      group,
      statement.group,
      groupPath,
      STRING,
      statement.action === "assign" ? [NUMBER] : [],
      "lineGroup.group",
    ),
  ];
  const types = new Map<string, Type>([["group", group.type]]);
  if (statement.action !== "create" && statement.lines === undefined) {
    diagnostics.push(
      diagnostic("schema.missingField", statement.range, path, {
        object: "lineGroups",
        name: "lines",
      }),
    );
  }
  if (statement.lines !== undefined) {
    const linesPath = expressionPath(path, "lines");
    const lines = inferExpression(context, statement.lines, linesPath);
    types.set("lines", lines.type);
    diagnostics.push(
      ...lines.diagnostics,
      ...checkTypedSlot(
        lines,
        statement.lines,
        linesPath,
        arrayOf(entityId("line")),
        [entityId("line"), NUMBER, arrayOf(NUMBER)],
        "lineGroup.lines",
      ),
    );
  }
  return {
    analysis: analysis(context.scope, path, statement.op, {
      exit: context.scope,
      diagnostics,
      types,
    }),
    exit: context.scope,
  };
}

/** `marker`: create, update, or delete timeline markers on the chart root. */
function analyzeMarker(
  context: InferenceContext,
  statement: Extract<Statement, { op: "marker" }>,
  path: NodePath,
): StatementOutcome {
  const diagnostics: Diagnostic[] = [];
  const types = new Map<string, Type>();
  if (statement.action === "create") {
    if (statement.beat === undefined) {
      diagnostics.push(
        diagnostic("schema.missingField", statement.range, path, {
          object: "marker",
          name: "beat",
        }),
      );
    }
    if (statement.name === undefined) {
      diagnostics.push(
        diagnostic("schema.missingField", statement.range, path, {
          object: "marker",
          name: "name",
        }),
      );
    }
  } else {
    if (statement.id === undefined) {
      diagnostics.push(
        diagnostic("schema.missingField", statement.range, path, {
          object: "marker",
          name: "id",
        }),
      );
    }
    if (
      statement.action === "update" &&
      statement.beat === undefined &&
      statement.name === undefined &&
      statement.color === undefined
    ) {
      diagnostics.push(
        diagnostic("schema.missingField", statement.range, path, {
          object: "marker",
          name: "fields",
        }),
      );
    }
  }
  if (statement.id !== undefined) {
    const slotPath = expressionPath(path, "id");
    const inferred = inferExpression(context, statement.id, slotPath);
    types.set("id", inferred.type);
    diagnostics.push(
      ...inferred.diagnostics,
      ...checkTypedSlot(inferred, statement.id, slotPath, STRING, [], "marker.id"),
    );
  }
  if (statement.beat !== undefined) {
    const slotPath = expressionPath(path, "beat");
    const inferred = inferExpression(context, statement.beat, slotPath);
    types.set("beat", inferred.type);
    diagnostics.push(
      ...inferred.diagnostics,
      ...checkTypedSlot(inferred, statement.beat, slotPath, BEAT, [NUMBER], "marker.beat"),
    );
  }
  if (statement.name !== undefined) {
    const slotPath = expressionPath(path, "name");
    const inferred = inferExpression(context, statement.name, slotPath);
    types.set("name", inferred.type);
    diagnostics.push(
      ...inferred.diagnostics,
      ...checkTypedSlot(inferred, statement.name, slotPath, STRING, [], "marker.name"),
    );
  }
  if (statement.color !== undefined) {
    const slotPath = expressionPath(path, "color");
    const inferred = inferExpression(context, statement.color, slotPath);
    types.set("color", inferred.type);
    diagnostics.push(
      ...inferred.diagnostics,
      ...checkTypedSlot(inferred, statement.color, slotPath, COLOR, [STRING], "marker.color"),
    );
  }
  if (statement.action === "create" && statement.as !== undefined) {
    if (!statement.as.trim()) {
      diagnostics.push(
        diagnostic("schema.missingField", statement.range, path, {
          object: "marker",
          name: "as",
        }),
      );
    } else if (isBound(context.scope, statement.as)) {
      diagnostics.push(diagnostic("name.duplicate", statement.range, path, { name: statement.as }));
    }
  }
  const exit =
    diagnostics.length === 0 && statement.action === "create" && statement.as !== undefined
      ? declare(context.scope, statement.as, STRING, "variable", path)
      : context.scope;
  return {
    analysis: analysis(context.scope, path, statement.op, { exit, diagnostics, types }),
    exit,
  };
}

/** `shaderEvent` / `effect`: create, update, or delete root shader effects. */
function analyzeShaderEffect(
  context: InferenceContext,
  statement: Extract<Statement, { op: "shaderEvent" | "effect" }>,
  path: NodePath,
): StatementOutcome {
  const diagnostics: Diagnostic[] = [];
  const types = new Map<string, Type>();
  if (statement.action === "create") {
    if (statement.shader === undefined) {
      diagnostics.push(
        diagnostic("schema.missingField", statement.range, path, {
          object: statement.op,
          name: "shader",
        }),
      );
    }
    if (statement.startTime === undefined) {
      diagnostics.push(
        diagnostic("schema.missingField", statement.range, path, {
          object: statement.op,
          name: "startTime",
        }),
      );
    }
    if (statement.endTime === undefined) {
      diagnostics.push(
        diagnostic("schema.missingField", statement.range, path, {
          object: statement.op,
          name: "endTime",
        }),
      );
    }
  } else {
    if (statement.id === undefined) {
      diagnostics.push(
        diagnostic("schema.missingField", statement.range, path, {
          object: statement.op,
          name: "id",
        }),
      );
    }
    if (
      statement.action === "update" &&
      statement.shader === undefined &&
      statement.line === undefined &&
      statement.startTime === undefined &&
      statement.endTime === undefined &&
      statement.global === undefined &&
      statement.order === undefined &&
      (!statement.vars || statement.vars.length === 0)
    ) {
      diagnostics.push(
        diagnostic("schema.missingField", statement.range, path, {
          object: statement.op,
          name: "fields",
        }),
      );
    }
  }
  if (statement.id !== undefined) {
    const slotPath = expressionPath(path, "id");
    const inferred = inferExpression(context, statement.id, slotPath);
    types.set("id", inferred.type);
    diagnostics.push(
      ...inferred.diagnostics,
      ...checkTypedSlot(inferred, statement.id, slotPath, STRING, [], `${statement.op}.id`),
    );
  }
  if (statement.shader !== undefined) {
    const slotPath = expressionPath(path, "shader");
    const inferred = inferExpression(context, statement.shader, slotPath);
    types.set("shader", inferred.type);
    diagnostics.push(
      ...inferred.diagnostics,
      ...checkTypedSlot(inferred, statement.shader, slotPath, STRING, [], `${statement.op}.shader`),
    );
  }
  if (statement.line !== undefined) {
    const slotPath = expressionPath(path, "line");
    const inferred = inferExpression(context, statement.line, slotPath);
    types.set("line", inferred.type);
    diagnostics.push(
      ...inferred.diagnostics,
      ...checkTypedSlot(
        inferred,
        statement.line,
        slotPath,
        entityId("line"),
        [NUMBER, STRING],
        `${statement.op}.line`,
      ),
    );
  }
  if (statement.startTime !== undefined) {
    const slotPath = expressionPath(path, "startTime");
    const inferred = inferExpression(context, statement.startTime, slotPath);
    types.set("startTime", inferred.type);
    diagnostics.push(
      ...inferred.diagnostics,
      ...checkTypedSlot(
        inferred,
        statement.startTime,
        slotPath,
        BEAT,
        [NUMBER],
        `${statement.op}.startTime`,
      ),
    );
  }
  if (statement.endTime !== undefined) {
    const slotPath = expressionPath(path, "endTime");
    const inferred = inferExpression(context, statement.endTime, slotPath);
    types.set("endTime", inferred.type);
    diagnostics.push(
      ...inferred.diagnostics,
      ...checkTypedSlot(
        inferred,
        statement.endTime,
        slotPath,
        BEAT,
        [NUMBER],
        `${statement.op}.endTime`,
      ),
    );
  }
  if (statement.global !== undefined) {
    const slotPath = expressionPath(path, "global");
    const inferred = inferExpression(context, statement.global, slotPath);
    types.set("global", inferred.type);
    diagnostics.push(
      ...inferred.diagnostics,
      ...checkTypedSlot(
        inferred,
        statement.global,
        slotPath,
        BOOLEAN,
        [],
        `${statement.op}.global`,
      ),
    );
  }
  if (statement.order !== undefined) {
    const slotPath = expressionPath(path, "order");
    const inferred = inferExpression(context, statement.order, slotPath);
    types.set("order", inferred.type);
    diagnostics.push(
      ...inferred.diagnostics,
      ...checkTypedSlot(inferred, statement.order, slotPath, NUMBER, [], `${statement.op}.order`),
    );
  }
  if (statement.vars) {
    for (const [index, entry] of statement.vars.entries()) {
      const valuePath: NodePath = Object.freeze([...path, "vars", index, "value"]);
      const inferred = inferExpression(context, entry.value, valuePath);
      types.set(`var${index}`, inferred.type);
      diagnostics.push(...inferred.diagnostics);
    }
  }
  if (statement.action === "create" && statement.as !== undefined) {
    if (!statement.as.trim()) {
      diagnostics.push(
        diagnostic("schema.missingField", statement.range, path, {
          object: statement.op,
          name: "as",
        }),
      );
    } else if (isBound(context.scope, statement.as)) {
      diagnostics.push(diagnostic("name.duplicate", statement.range, path, { name: statement.as }));
    }
  }
  const exit =
    diagnostics.length === 0 && statement.action === "create" && statement.as !== undefined
      ? declare(context.scope, statement.as, STRING, "variable", path)
      : context.scope;
  return {
    analysis: analysis(context.scope, path, statement.op, { exit, diagnostics, types }),
    exit,
  };
}

/** `blockArea`: create, update, delete, or author intervals/events on native noise areas. */
function analyzeBlockArea(
  context: InferenceContext,
  statement: Extract<Statement, { op: "blockArea" }>,
  path: NodePath,
): StatementOutcome {
  const diagnostics: Diagnostic[] = [];
  const types = new Map<string, Type>();
  if (statement.action !== "create" && statement.target === undefined) {
    diagnostics.push(
      diagnostic("schema.missingField", statement.range, path, {
        object: "blockArea",
        name: "target",
      }),
    );
  }
  if (statement.action === "update" && (!statement.fields || statement.fields.length === 0)) {
    diagnostics.push(
      diagnostic("schema.missingField", statement.range, path, {
        object: "blockArea",
        name: "fields",
      }),
    );
  }
  if (statement.action === "addInterval") {
    if (statement.startTime === undefined) {
      diagnostics.push(
        diagnostic("schema.missingField", statement.range, path, {
          object: "blockArea",
          name: "startTime",
        }),
      );
    }
    if (statement.endTime === undefined) {
      diagnostics.push(
        diagnostic("schema.missingField", statement.range, path, {
          object: "blockArea",
          name: "endTime",
        }),
      );
    }
  }
  if (statement.action === "setEvents") {
    for (const required of ["track", "startTime", "endTime", "startValue", "endValue"] as const) {
      if (statement[required] === undefined) {
        diagnostics.push(
          diagnostic("schema.missingField", statement.range, path, {
            object: "blockArea",
            name: required,
          }),
        );
      }
    }
  }
  if (statement.target !== undefined) {
    const slotPath = expressionPath(path, "target");
    const inferred = inferExpression(context, statement.target, slotPath);
    types.set("target", inferred.type);
    diagnostics.push(
      ...inferred.diagnostics,
      ...checkTypedSlot(inferred, statement.target, slotPath, STRING, [NUMBER], "blockArea.target"),
    );
  }
  if (statement.fields) {
    for (const [index, entry] of statement.fields.entries()) {
      const valuePath: NodePath = Object.freeze([...path, "fields", index, "value"]);
      const inferred = inferExpression(context, entry.value, valuePath);
      types.set(`field${index}`, inferred.type);
      diagnostics.push(...inferred.diagnostics);
    }
  }
  if (statement.startTime !== undefined) {
    const slotPath = expressionPath(path, "startTime");
    const inferred = inferExpression(context, statement.startTime, slotPath);
    types.set("startTime", inferred.type);
    diagnostics.push(
      ...inferred.diagnostics,
      ...checkTypedSlot(
        inferred,
        statement.startTime,
        slotPath,
        BEAT,
        [NUMBER],
        "blockArea.startTime",
      ),
    );
  }
  if (statement.endTime !== undefined) {
    const slotPath = expressionPath(path, "endTime");
    const inferred = inferExpression(context, statement.endTime, slotPath);
    types.set("endTime", inferred.type);
    diagnostics.push(
      ...inferred.diagnostics,
      ...checkTypedSlot(inferred, statement.endTime, slotPath, BEAT, [NUMBER], "blockArea.endTime"),
    );
  }
  if (statement.readyFlash !== undefined) {
    const slotPath = expressionPath(path, "readyFlash");
    const inferred = inferExpression(context, statement.readyFlash, slotPath);
    types.set("readyFlash", inferred.type);
    diagnostics.push(
      ...inferred.diagnostics,
      ...checkTypedSlot(
        inferred,
        statement.readyFlash,
        slotPath,
        NUMBER,
        [BOOLEAN],
        "blockArea.readyFlash",
      ),
    );
  }
  if (statement.readyFlashBeats !== undefined) {
    const slotPath = expressionPath(path, "readyFlashBeats");
    const inferred = inferExpression(context, statement.readyFlashBeats, slotPath);
    types.set("readyFlashBeats", inferred.type);
    diagnostics.push(
      ...inferred.diagnostics,
      ...checkTypedSlot(
        inferred,
        statement.readyFlashBeats,
        slotPath,
        NUMBER,
        [BEAT],
        "blockArea.readyFlashBeats",
      ),
    );
  }
  if (statement.replace !== undefined) {
    const slotPath = expressionPath(path, "replace");
    const inferred = inferExpression(context, statement.replace, slotPath);
    types.set("replace", inferred.type);
    diagnostics.push(
      ...inferred.diagnostics,
      ...checkTypedSlot(inferred, statement.replace, slotPath, BOOLEAN, [], "blockArea.replace"),
    );
  }
  if (statement.track !== undefined) {
    const slotPath = expressionPath(path, "track");
    const inferred = inferExpression(context, statement.track, slotPath);
    types.set("track", inferred.type);
    diagnostics.push(
      ...inferred.diagnostics,
      ...checkTypedSlot(inferred, statement.track, slotPath, STRING, [], "blockArea.track"),
    );
  }
  if (statement.mode !== undefined) {
    const slotPath = expressionPath(path, "mode");
    const inferred = inferExpression(context, statement.mode, slotPath);
    types.set("mode", inferred.type);
    diagnostics.push(
      ...inferred.diagnostics,
      ...checkTypedSlot(inferred, statement.mode, slotPath, STRING, [], "blockArea.mode"),
    );
  }
  if (statement.startValue !== undefined) {
    const slotPath = expressionPath(path, "startValue");
    const inferred = inferExpression(context, statement.startValue, slotPath);
    types.set("startValue", inferred.type);
    diagnostics.push(
      ...inferred.diagnostics,
      ...checkTypedSlot(
        inferred,
        statement.startValue,
        slotPath,
        NUMBER,
        [],
        "blockArea.startValue",
      ),
    );
  }
  if (statement.endValue !== undefined) {
    const slotPath = expressionPath(path, "endValue");
    const inferred = inferExpression(context, statement.endValue, slotPath);
    types.set("endValue", inferred.type);
    diagnostics.push(
      ...inferred.diagnostics,
      ...checkTypedSlot(inferred, statement.endValue, slotPath, NUMBER, [], "blockArea.endValue"),
    );
  }
  if (statement.easingType !== undefined) {
    const slotPath = expressionPath(path, "easingType");
    const inferred = inferExpression(context, statement.easingType, slotPath);
    types.set("easingType", inferred.type);
    diagnostics.push(
      ...inferred.diagnostics,
      ...checkTypedSlot(
        inferred,
        statement.easingType,
        slotPath,
        NUMBER,
        [],
        "blockArea.easingType",
      ),
    );
  }
  if (statement.action === "create" && statement.as !== undefined) {
    if (!statement.as.trim()) {
      diagnostics.push(
        diagnostic("schema.missingField", statement.range, path, {
          object: "blockArea",
          name: "as",
        }),
      );
    } else if (isBound(context.scope, statement.as)) {
      diagnostics.push(diagnostic("name.duplicate", statement.range, path, { name: statement.as }));
    }
  }
  const exit =
    diagnostics.length === 0 && statement.action === "create" && statement.as !== undefined
      ? declare(context.scope, statement.as, STRING, "variable", path)
      : context.scope;
  return {
    analysis: analysis(context.scope, path, statement.op, { exit, diagnostics, types }),
    exit,
  };
}
