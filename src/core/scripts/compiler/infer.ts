/* eslint-disable max-lines -- core script type inference keeps every expression form and overload rule in one pass. */
/**
 * Expression analysis: bind every expression to a type and report what cannot be.
 *
 * Inference walks the canonical tree once and returns a typed expression plus
 * the diagnostics found inside it. The walk is total: an unresolvable node
 * yields the `error` type so a caller never reports a cascade on top of it, and
 * an expression whose type is genuinely unknown yields `unknown` with a reason.
 *
 * A member read of a chart array is ordinary member access. `selection.notes`
 * reaches `resolveMember`, which the catalog answers with `array<object<notes>>`;
 * no branch here knows the word `notes`.
 */

import type { BinaryOperator, Expression, NodePath, UnaryOperator } from "./ast.ts";
import { isUnsafePropertyKey, MAX_EXPRESSION_DEPTH } from "./astGuards.ts";
import { CONSTANT_NAMES, constantType, methodOverloads, receiverKeyOf } from "./catalog.ts";
import type { Diagnostic } from "./diagnostics.ts";
import { diagnostic } from "./diagnostics.ts";
import type { Binding, Scope } from "./scopes.ts";
import { isBound, lookup, unavailableIn } from "./scopes.ts";
import type { MemberSource } from "./symbols.ts";
import { resolveMember, resolveMemberWrite } from "./symbols.ts";
import {
  arrayOf,
  BEAT,
  BOOLEAN,
  COLOR,
  describeType,
  entityId,
  ERROR_TYPE,
  joinTypes,
  NUMBER,
  objectType,
  sameType,
  STRING,
  unknown,
  type EntityIdType,
  type ObjectName,
  type ObjectType,
  type Type,
} from "./types.ts";

/** The result of analyzing one expression. */
export interface TypedExpression {
  readonly type: Type;
  readonly diagnostics: readonly Diagnostic[];
}

/** Shared context one analysis run threads through every expression. */
export interface InferenceContext {
  readonly members: MemberSource;
  readonly parameters: ReadonlyMap<string, Type>;
  readonly scope: Scope;
  /** Yellow procedure ids available to a goto statement. */
  readonly procedureIds?: ReadonlySet<string>;
  /**
   * One scope per expression node the analyzer visited.
   *
   * Lowering resolves a binding's frame from the scope the analyzer resolved the
   * name in, not from the program's root scope: a name that is bound inside a
   * loop body has no binding at the root, and asking the root would answer with
   * no frame at all. A caller that builds a context only to infer one expression
   * may leave this out.
   */
  readonly expressionScopes?: WeakMap<Expression, Scope>;
  /**
   * The type the analyzer denoted for every expression node it visited.
   *
   * Lowering reads this instead of re-deriving a type, so a member is lowered
   * against exactly the receiver type it was resolved against. Without it, a
   * member read is lowered as an open-record read.
   */
  readonly expressionTypes?: WeakMap<Expression, Type>;
}

/** Path to one expression, derived from the statement path and the expression's role. */
export function expressionPath(statementPath: NodePath, role: string): NodePath {
  return Object.freeze([...statementPath, role]);
}

/** Analyze one expression in `scope` and return its type and every diagnostic inside it. */
export function inferExpression(
  context: InferenceContext,
  expression: Expression,
  path: NodePath,
): TypedExpression {
  const diagnostics: Diagnostic[] = [];
  const report = (item: Diagnostic): void => {
    diagnostics.push(item);
  };
  const type = infer(context, expression, path, report, 0);
  return { type, diagnostics };
}

/** Analyze one expression, calling `report` for each diagnostic found. */
function infer(
  context: InferenceContext,
  expression: Expression,
  path: NodePath,
  report: (item: Diagnostic) => void,
  depth = 0,
): Type {
  if (depth > MAX_EXPRESSION_DEPTH) {
    report(
      diagnostic("syntax.unknownNode", expression.range, path, {
        detail: `Expression nesting exceeds maximum depth of ${MAX_EXPRESSION_DEPTH}`,
      }),
    );
    return ERROR_TYPE;
  }
  context.expressionScopes?.set(expression, context.scope);
  const type = inferNode(context, expression, path, report, depth);
  context.expressionTypes?.set(expression, type);
  return type;
}

/** Analyze one expression node; every nested node goes back through `infer` to be recorded. */
function inferNode(
  context: InferenceContext,
  expression: Expression,
  path: NodePath,
  report: (item: Diagnostic) => void,
  depth: number,
): Type {
  const blocked = unavailableIn(context.scope);
  if (blocked) {
    report(
      diagnostic("scope.unavailable", expression.range, path, {
        blockedBy: blocked.blockedBy.join("/"),
        reason: blocked.reason,
      }),
    );
    return ERROR_TYPE;
  }
  switch (expression.kind) {
    case "literal":
      return literalType(expression, path, report);
    case "target":
      return targetType(context, expression, path, report);
    case "parameter":
      return parameterType(context, expression, path, report);
    case "identifier":
      return identifierType(context, expression, path, report);
    case "member":
      return memberType(context, expression, path, report, depth);
    case "index":
      return indexType(context, expression, path, report, depth);
    case "binary":
      return binaryType(context, expression, path, report, depth);
    case "unary":
      return unaryType(context, expression, path, report, depth);
    case "method":
      return methodType(context, expression, path, report, depth);
    case "conditional":
      return conditionalType(context, expression, path, report, depth);
  }
}

/** The type of a literal; a beat literal is the beat triple. */
function literalType(
  expression: Extract<Expression, { kind: "literal" }>,
  path: NodePath,
  report: (item: Diagnostic) => void,
): Type {
  switch (expression.literalKind) {
    case "number":
      if (typeof expression.value !== "number" || !Number.isFinite(expression.value)) {
        report(
          diagnostic("type.mismatch", expression.range, path, {
            expected: "number",
            actual: String(expression.value),
          }),
        );
        return ERROR_TYPE;
      }
      return NUMBER;
    case "string":
      return STRING;
    case "boolean":
      return BOOLEAN;
    case "beat":
      if (
        !Array.isArray(expression.value) ||
        expression.value.length !== 3 ||
        !expression.value.every((entry) => typeof entry === "number" && Number.isFinite(entry)) ||
        !Number.isInteger(expression.value[2]) ||
        expression.value[2] <= 0
      ) {
        report(
          diagnostic("type.mismatch", expression.range, path, {
            expected: "beat",
            actual: JSON.stringify(expression.value),
          }),
        );
        return ERROR_TYPE;
      }
      return BEAT;
    case "numberList":
      if (
        !Array.isArray(expression.value) ||
        expression.value.some((entry) => typeof entry !== "number" || !Number.isFinite(entry))
      ) {
        report(
          diagnostic("type.mismatch", expression.range, path, {
            expected: "array<number>",
            actual: "array<invalid>",
          }),
        );
        return ERROR_TYPE;
      }
      return arrayOf(NUMBER);
    case "entityId":
      if (!expression.entity) {
        report(
          diagnostic("type.expectedObject", expression.range, path, {
            actual: "entityId",
          }),
        );
        return ERROR_TYPE;
      }
      return entityId(expression.entity);
  }
}

/** Infer and validate a portable semantic target reference. */
function targetType(
  context: InferenceContext,
  expression: Extract<Expression, { kind: "target" }>,
  path: NodePath,
  report: (item: Diagnostic) => void,
): Type {
  const expected = entityId(expression.entity);
  const ref = expression.target;
  switch (ref.mode) {
    case "binding": {
      const found = lookup(context.scope, ref.name);
      if (!found) {
        report(
          diagnostic("name.unknown", expression.range, path, { name: ref.name, kind: "value" }),
        );
        return ERROR_TYPE;
      }
      if (found.binding.type.kind !== "unknown" && !sameType(found.binding.type, expected)) {
        report(
          diagnostic("type.mismatch", expression.range, path, {
            expected: describeType(expected),
            actual: describeType(found.binding.type),
          }),
        );
        return ERROR_TYPE;
      }
      return expected;
    }
    case "param": {
      const declared = context.parameters.get(ref.name);
      if (!declared) {
        report(
          diagnostic("name.unknown", expression.range, path, {
            name: ref.name,
            kind: "parameter",
          }),
        );
        return ERROR_TYPE;
      }
      if (declared.kind === "entityId" && declared.entity !== expression.entity) {
        report(
          diagnostic("type.mismatch", expression.range, path, {
            expected: describeType(expected),
            actual: describeType(declared),
          }),
        );
        return ERROR_TYPE;
      }
      if (
        declared.kind !== "unknown" &&
        declared.kind !== "entityId" &&
        !(
          expression.entity === "line" &&
          (sameType(declared, NUMBER) || sameType(declared, STRING))
        )
      ) {
        report(
          diagnostic("type.mismatch", expression.range, path, {
            expected: describeType(expected),
            actual: describeType(declared),
          }),
        );
        return ERROR_TYPE;
      }
      return expected;
    }
    case "selection":
      if (ref.entity !== expression.entity) {
        report(
          diagnostic("type.mismatch", expression.range, path, {
            expected: describeType(expected),
            actual: `${ref.entity}Id`,
          }),
        );
        return ERROR_TYPE;
      }
      return expected;
    case "lineByIndex":
    case "lineByName":
      if (expression.entity !== "line") {
        report(
          diagnostic("type.mismatch", expression.range, path, {
            expected: describeType(expected),
            actual: "lineId",
          }),
        );
        return ERROR_TYPE;
      }
      return entityId("line");
  }
}

/** A parameter reads its declared type, or reports an unknown name. */
function parameterType(
  context: InferenceContext,
  expression: Extract<Expression, { kind: "parameter" }>,
  path: NodePath,
  report: (item: Diagnostic) => void,
): Type {
  const declared = context.parameters.get(expression.name);
  if (declared) {
    return declared;
  }
  report(
    diagnostic("name.unknown", expression.range, path, {
      name: expression.name,
      kind: "parameter",
    }),
  );
  return ERROR_TYPE;
}

/**
 * A bare name resolves to a constant, a lexical binding, or a file parameter.
 *
 * A parameter is addressed by a `parameter` expression, but its name is also a
 * binding for the whole file, so `items` reads the parameter the caller supplied
 * whatever spelling the editor emitted for it.
 */
function identifierType(
  context: InferenceContext,
  expression: Extract<Expression, { kind: "identifier" }>,
  path: NodePath,
  report: (item: Diagnostic) => void,
): Type {
  if (CONSTANT_NAMES.has(expression.name)) {
    const type = constantType(expression.name);
    if (type) {
      return type;
    }
  }
  const found = lookup(context.scope, expression.name);
  if (found) {
    return found.binding.type;
  }
  const declared = context.parameters.get(expression.name);
  if (declared) {
    return declared;
  }
  report(
    diagnostic("name.unknown", expression.range, path, { name: expression.name, kind: "value" }),
  );
  return ERROR_TYPE;
}

/**
 * Infer the receiver of a member read.
 *
 * A member chain is walked in one recursive call, so the nested receiver's
 * diagnostics land on a `receiver` path under the member, and an object-typed
 * receiver names the object a property is looked up on.
 */
function memberReceiverType(
  context: InferenceContext,
  receiver: Expression,
  path: NodePath,
  report: (item: Diagnostic) => void,
  depth: number,
): Type {
  return infer(context, receiver, expressionPath(path, "receiver"), report, depth + 1);
}

/** Read one member of the receiver; chart arrays arrive here like any other property. */
function memberType(
  context: InferenceContext,
  expression: Extract<Expression, { kind: "member" }>,
  path: NodePath,
  report: (item: Diagnostic) => void,
  depth: number,
): Type {
  if (isUnsafePropertyKey(expression.name)) {
    report(
      diagnostic("property.unknown", expression.range, path, {
        object: "object",
        name: expression.name,
      }),
    );
    return ERROR_TYPE;
  }
  const receiverType = memberReceiverType(context, expression.receiver, path, report, depth);
  if (receiverType.kind === "error") {
    return ERROR_TYPE;
  }
  if (receiverType.kind === "unknown") {
    return unknown(`the member ${expression.name} of a dynamic receiver cannot be checked`);
  }
  // `selection.notes` yields an array; reading a field off that array projects
  // the field across its elements, returning an array of that field's type.
  const isArrayProjection = receiverType.kind === "array";
  const owner = isArrayProjection ? receiverType.element : receiverType;
  const schemaOwner = owner.kind === "entityId" ? entityObjectName(owner) : owner;
  if (schemaOwner.kind !== "object") {
    report(
      diagnostic("member.invalidReceiver", expression.range, path, {
        receiver: describeType(receiverType),
        member: expression.name,
      }),
    );
    return ERROR_TYPE;
  }
  const resolution = resolveMember(context.members, schemaOwner.name, expression.name);
  const memberResult = readResolution(schemaOwner.name, expression, path, resolution, report);
  if (memberResult.kind === "error") {
    return ERROR_TYPE;
  }
  return isArrayProjection ? arrayOf(memberResult) : memberResult;
}

/** Map an opaque entity id back to the schema namespace used for its fields. */
function entityObjectName(type: EntityIdType): ObjectType {
  const name = type.entity === "line" ? "lines" : type.entity === "note" ? "notes" : "events";
  return objectType(name);
}

/** Turn one member resolution into a type, reporting a missing property. */
function readResolution(
  object: ObjectName,
  expression: Extract<Expression, { kind: "member" }>,
  path: NodePath,
  resolution: ReturnType<typeof resolveMember>,
  report: (item: Diagnostic) => void,
): Type {
  if (resolution.status === "missing") {
    report(
      diagnostic("property.unknown", expression.range, path, {
        object,
        name: expression.name,
      }),
    );
    return ERROR_TYPE;
  }
  if (resolution.status === "open") {
    return unknown(`${object}.${expression.name} is an open record field`);
  }
  return resolution.type;
}

/** Index into an array, or read a dynamic field of an open record. */
function indexType(
  context: InferenceContext,
  expression: Extract<Expression, { kind: "index" }>,
  path: NodePath,
  report: (item: Diagnostic) => void,
  depth: number,
): Type {
  const receiverType = infer(
    context,
    expression.receiver,
    expressionPath(path, "receiver"),
    report,
    depth + 1,
  );
  const indexTypeValue = infer(
    context,
    expression.index,
    expressionPath(path, "index"),
    report,
    depth + 1,
  );
  if (receiverType.kind === "error" || indexTypeValue.kind === "error") {
    return ERROR_TYPE;
  }
  if (receiverType.kind === "unknown") {
    return unknown("indexing a dynamic receiver cannot be checked");
  }
  if (receiverType.kind !== "array") {
    report(
      diagnostic("index.notIndexable", expression.range, path, {
        receiver: describeType(receiverType),
      }),
    );
    return ERROR_TYPE;
  }
  if (indexTypeValue.kind !== "unknown" && !sameType(indexTypeValue, NUMBER)) {
    report(
      diagnostic("index.invalidArgument", expression.index.range, expressionPath(path, "index"), {
        actual: describeType(indexTypeValue),
      }),
    );
    return ERROR_TYPE;
  }
  return receiverType.element;
}

/** Classify one binary operator's operand contract. */
type BinaryContract =
  { readonly family: "boolean" } | { readonly family: "numeric" } | { readonly family: "equality" };

const BINARY_CONTRACTS: Readonly<Record<BinaryOperator, BinaryContract>> = Object.freeze({
  add: { family: "numeric" },
  subtract: { family: "numeric" },
  multiply: { family: "numeric" },
  divide: { family: "numeric" },
  modulo: { family: "numeric" },
  equal: { family: "equality" },
  notEqual: { family: "equality" },
  less: { family: "numeric" },
  lessOrEqual: { family: "numeric" },
  greater: { family: "numeric" },
  greaterOrEqual: { family: "numeric" },
  and: { family: "boolean" },
  or: { family: "boolean" },
});

/** Return whether one operand satisfies the operator's contract. */
function fitsContract(contract: BinaryContract, operand: Type): boolean {
  if (contract.family === "equality") {
    return true;
  }
  if (contract.family === "boolean") {
    return operand.kind === "unknown" || sameType(operand, BOOLEAN);
  }
  return isNumericOperand(operand);
}

/** Return whether a type can take part in numeric arithmetic. */
function isNumericOperand(type: Type): boolean {
  return type.kind === "unknown" || sameType(type, NUMBER) || sameType(type, BEAT);
}

/** Return whether a type can be stringified in string concatenation with `+`. */
function isStringConcatOperand(type: Type): boolean {
  return (
    type.kind === "unknown" ||
    sameType(type, STRING) ||
    sameType(type, NUMBER) ||
    sameType(type, BOOLEAN) ||
    sameType(type, BEAT) ||
    sameType(type, COLOR)
  );
}

/** Return whether a numeric-family operator is a comparison, whose result is a boolean. */
function isComparison(operator: BinaryOperator): boolean {
  return (
    operator === "less" ||
    operator === "lessOrEqual" ||
    operator === "greater" ||
    operator === "greaterOrEqual"
  );
}

/** Compare and combine binary operands. */
function binaryType(
  context: InferenceContext,
  expression: Extract<Expression, { kind: "binary" }>,
  path: NodePath,
  report: (item: Diagnostic) => void,
  depth: number,
): Type {
  const left = infer(context, expression.left, expressionPath(path, "left"), report, depth + 1);
  const right = infer(context, expression.right, expressionPath(path, "right"), report, depth + 1);
  if (left.kind === "error" || right.kind === "error") {
    return ERROR_TYPE;
  }
  if (expression.operator === "add" && (sameType(left, STRING) || sameType(right, STRING))) {
    if (!isStringConcatOperand(left) || !isStringConcatOperand(right)) {
      report(
        diagnostic("binary.invalidOperands", expression.range, path, {
          operator: expression.operator,
          left: describeType(left),
          right: describeType(right),
        }),
      );
      return ERROR_TYPE;
    }
    return STRING;
  }
  const contract = BINARY_CONTRACTS[expression.operator];
  if (!fitsContract(contract, left) || !fitsContract(contract, right)) {
    report(
      diagnostic("binary.invalidOperands", expression.range, path, {
        operator: expression.operator,
        left: describeType(left),
        right: describeType(right),
      }),
    );
    return ERROR_TYPE;
  }
  if (
    contract.family === "boolean" ||
    contract.family === "equality" ||
    isComparison(expression.operator)
  ) {
    return BOOLEAN;
  }
  return beatAwareResult(expression.operator, left, right);
}

/**
 * Beat arithmetic keeps exact beat typing for same-unit operations and additive
 * or modular beat offsets, while scaling a beat by a number stays numeric.
 */
function beatAwareResult(operator: BinaryOperator, left: Type, right: Type): Type {
  if (sameType(left, BEAT) && sameType(right, BEAT)) {
    return BEAT;
  }
  if (
    (operator === "add" || operator === "subtract" || operator === "modulo") &&
    (sameType(left, BEAT) || sameType(right, BEAT))
  ) {
    return BEAT;
  }
  return NUMBER;
}

/** Negation needs a number or beat; logical not needs a boolean. */
function unaryType(
  context: InferenceContext,
  expression: Extract<Expression, { kind: "unary" }>,
  path: NodePath,
  report: (item: Diagnostic) => void,
  depth: number,
): Type {
  const operand = infer(
    context,
    expression.operand,
    expressionPath(path, "operand"),
    report,
    depth + 1,
  );
  if (operand.kind === "error") {
    return ERROR_TYPE;
  }
  const operator: UnaryOperator = expression.operator;
  const accepted =
    operand.kind === "unknown" ||
    (operator === "not" ? sameType(operand, BOOLEAN) : isNumericOperand(operand));
  if (!accepted) {
    report(
      diagnostic("unary.invalidOperand", expression.range, path, {
        operator,
        operand: describeType(operand),
      }),
    );
    return ERROR_TYPE;
  }
  if (operator === "not") {
    return BOOLEAN;
  }
  return sameType(operand, BEAT) ? BEAT : NUMBER;
}

/** Call one method, selecting the overload whose parameters accept the arguments. */
function methodType(
  context: InferenceContext,
  expression: Extract<Expression, { kind: "method" }>,
  path: NodePath,
  report: (item: Diagnostic) => void,
  depth: number,
): Type {
  const receiverType = infer(
    context,
    expression.receiver,
    expressionPath(path, "receiver"),
    report,
    depth + 1,
  );
  const argumentTypes = expression.args.map((argument, index) =>
    infer(context, argument, expressionPath(path, `arg${index}`), report, depth + 1),
  );
  if (receiverType.kind === "error" || argumentTypes.some((type) => type.kind === "error")) {
    return ERROR_TYPE;
  }
  const receiverKey = receiverKeyOf(receiverType);
  const overloads = methodDeclarations(context, expression.method, receiverKey);
  if (!overloads) {
    report(
      diagnostic("method.unknown", expression.range, path, {
        method: expression.method,
        receiver: describeType(receiverType),
      }),
    );
    return ERROR_TYPE;
  }
  const arityMatches = overloads.filter(
    (overload) => overload.params.length === argumentTypes.length,
  );
  if (arityMatches.length === 0) {
    report(
      diagnostic("method.argumentCount", expression.range, path, {
        method: expression.method,
        expected: overloads.map((overload) => String(overload.params.length)).join(" or "),
        actual: String(argumentTypes.length),
      }),
    );
    return ERROR_TYPE;
  }
  const selected = arityMatches.find((overload) =>
    overload.params.every((expected, index) => acceptsParameter(expected, argumentTypes[index])),
  );
  if (!selected) {
    const overload = arityMatches[0];
    const mismatched = overload.params.findIndex(
      (expected, index) => !acceptsParameter(expected, argumentTypes[index]),
    );
    const argument = expression.args[mismatched];
    report(
      diagnostic(
        "method.argumentType",
        argument?.range ?? expression.range,
        expressionPath(path, `arg${mismatched}`),
        {
          method: expression.method,
          position: String(mismatched + 1),
          expected: describeType(overload.params[mismatched]),
          actual: describeType(argumentTypes[mismatched]),
        },
      ),
    );
    return ERROR_TYPE;
  }
  if (receiverType.kind === "array") {
    if (expression.method === "filter") {
      return receiverType;
    }
    if (expression.method === "map") {
      const [fieldArg] = expression.args;
      if (fieldArg?.kind === "literal" && fieldArg.literalKind === "string") {
        const elementType = resolveArrayFieldType(
          context,
          receiverType.element,
          String(fieldArg.value),
          fieldArg.range,
          expressionPath(path, "arg0"),
          report,
        );
        return elementType.kind === "error" ? ERROR_TYPE : arrayOf(elementType);
      }
      return selected.returns;
    }
    if (expression.method === "min" || expression.method === "max" || expression.method === "sum") {
      if (expression.args.length === 0 && sameType(receiverType.element, BEAT)) {
        return BEAT;
      }
      const [fieldArg] = expression.args;
      if (fieldArg?.kind === "literal" && fieldArg.literalKind === "string") {
        const elementType = resolveArrayFieldType(
          context,
          receiverType.element,
          String(fieldArg.value),
          fieldArg.range,
          expressionPath(path, "arg0"),
          report,
        );
        if (elementType.kind === "error") {
          return ERROR_TYPE;
        }
        return sameType(elementType, BEAT) ? BEAT : NUMBER;
      }
    }
  }
  return selected.returns;
}

/** Resolve one named field on an array's element schema for `map` and aggregations. */
function resolveArrayFieldType(
  context: InferenceContext,
  element: Type,
  fieldName: string,
  range: Expression["range"],
  path: NodePath,
  report: (item: Diagnostic) => void,
): Type {
  if (element.kind === "unknown") {
    return unknown(`field ${fieldName} on dynamic array element`);
  }
  const schemaOwner = element.kind === "entityId" ? entityObjectName(element) : element;
  if (schemaOwner.kind !== "object") {
    return NUMBER;
  }
  const resolution = resolveMember(context.members, schemaOwner.name, fieldName);
  if (resolution.status === "missing") {
    report(
      diagnostic("property.unknown", range, path, {
        object: schemaOwner.name,
        name: fieldName,
      }),
    );
    return ERROR_TYPE;
  }
  if (resolution.status === "open") {
    return unknown(`${schemaOwner.name}.${fieldName} is an open record field`);
  }
  return resolution.type;
}

/** The method's overloads: an Extension declaration when present, else the catalog. */
function methodDeclarations(
  context: InferenceContext,
  name: string,
  receiverKey: string | undefined,
): readonly { readonly params: readonly Type[]; readonly returns: Type }[] | undefined {
  if (receiverKey !== undefined) {
    const declared = context.members.method(name, receiverKey);
    if (declared) {
      return declared.overloads;
    }
  }
  const fromCatalog = methodOverloads(name);
  if (!fromCatalog || receiverKey === undefined) {
    return undefined;
  }
  return fromCatalog.get(receiverKey);
}

/** Return whether one argument type may be passed for a declared parameter. */
function acceptsParameter(expected: Type, actual: Type): boolean {
  if (expected.kind === "unknown" || actual.kind === "unknown") {
    return true;
  }
  return sameType(expected, actual);
}

/** Both alternatives join; the condition must be boolean. */
function conditionalType(
  context: InferenceContext,
  expression: Extract<Expression, { kind: "conditional" }>,
  path: NodePath,
  report: (item: Diagnostic) => void,
  depth: number,
): Type {
  const condition = infer(
    context,
    expression.condition,
    expressionPath(path, "condition"),
    report,
    depth + 1,
  );
  const whenTrue = infer(
    context,
    expression.whenTrue,
    expressionPath(path, "whenTrue"),
    report,
    depth + 1,
  );
  const whenFalse = infer(
    context,
    expression.whenFalse,
    expressionPath(path, "whenFalse"),
    report,
    depth + 1,
  );
  if (condition.kind === "error" || whenTrue.kind === "error" || whenFalse.kind === "error") {
    return ERROR_TYPE;
  }
  if (condition.kind !== "unknown" && !sameType(condition, BOOLEAN)) {
    report(
      diagnostic(
        "conditional.invalidCondition",
        expression.condition.range,
        expressionPath(path, "condition"),
        {
          actual: describeType(condition),
        },
      ),
    );
    return ERROR_TYPE;
  }
  return joinTypes(whenTrue, whenFalse);
}

/** The write surface of one assignment target, or the diagnostics that stop it. */
export type TargetResolution =
  | {
      readonly status: "writable";
      readonly writeType: Type;
      readonly accepts: readonly Type[];
      readonly diagnostics: readonly Diagnostic[];
      /** Set when the target is a variable binding rather than a chart member. */
      readonly binding: Binding | undefined;
      /** True when writing a member across a chart array (broadcast or elementwise). */
      readonly receiverIsArray?: boolean;
    }
  | { readonly status: "invalid"; readonly diagnostics: readonly Diagnostic[] };

/**
 * Resolve an assignment target: the left side of `assign` is compiled as a
 * target, and the caller then checks the right side against `writeType`.
 */
export function analyzeTarget(
  context: InferenceContext,
  target: MemberExpressionTarget,
  path: NodePath,
): TargetResolution {
  const blocked = unavailableIn(context.scope);
  if (blocked) {
    return {
      status: "invalid",
      diagnostics: Object.freeze([
        diagnostic("scope.unavailable", target.range, path, {
          blockedBy: blocked.blockedBy.join("/"),
          reason: blocked.reason,
        }),
      ]),
    };
  }
  const diagnostics: Diagnostic[] = [];
  const report = (item: Diagnostic): void => {
    diagnostics.push(item);
  };
  const resolved = resolveTarget(context, target, path, report);
  if (resolved.status === "invalid") {
    return { status: "invalid", diagnostics };
  }
  return { ...resolved, diagnostics };
}

/** One shape an assignment target can take. */
export type MemberExpressionTarget = Extract<Expression, { kind: "member" | "index" }>;

type ResolvedTarget =
  | {
      readonly status: "writable";
      readonly writeType: Type;
      readonly accepts: readonly Type[];
      readonly binding: Binding | undefined;
      readonly receiverIsArray?: boolean;
    }
  | { readonly status: "invalid" };

/** Resolve one target node into its write surface. */
function resolveTarget(
  context: InferenceContext,
  target: MemberExpressionTarget,
  path: NodePath,
  report: (item: Diagnostic) => void,
): ResolvedTarget | { readonly status: "invalid" } {
  if (target.kind === "index") {
    const receiverType = infer(context, target.receiver, expressionPath(path, "receiver"), report);
    const indexValue = infer(context, target.index, expressionPath(path, "index"), report);
    if (receiverType.kind === "error" || indexValue.kind === "error") {
      return { status: "invalid" };
    }
    if (receiverType.kind === "unknown") {
      report(
        diagnostic("target.notWritable", target.range, path, {
          reason: "the indexed receiver is dynamic",
        }),
      );
      return { status: "invalid" };
    }
    if (receiverType.kind !== "array") {
      report(
        diagnostic("index.notIndexable", target.range, path, {
          receiver: describeType(receiverType),
        }),
      );
      return { status: "invalid" };
    }
    if (indexValue.kind !== "unknown" && !sameType(indexValue, NUMBER)) {
      report(
        diagnostic("index.invalidArgument", target.index.range, expressionPath(path, "index"), {
          actual: describeType(indexValue),
        }),
      );
      return { status: "invalid" };
    }
    if (receiverType.element.kind === "entityId") {
      report(
        diagnostic("target.notWritable", target.range, path, {
          reason: "chart entity collections cannot be replaced by index",
        }),
      );
      return { status: "invalid" };
    }
    return { status: "writable", writeType: receiverType.element, accepts: [], binding: undefined };
  }

  if (isUnsafePropertyKey(target.name)) {
    report(
      diagnostic("property.unknown", target.range, path, {
        object: "object",
        name: target.name,
      }),
    );
    return { status: "invalid" };
  }
  const receiverType = infer(context, target.receiver, expressionPath(path, "receiver"), report);
  if (receiverType.kind === "error") {
    return { status: "invalid" };
  }
  if (receiverType.kind === "unknown") {
    report(
      diagnostic("target.notWritable", target.range, path, {
        reason: "the receiver is dynamic",
      }),
    );
    return { status: "invalid" };
  }
  const receiverIsArray = receiverType.kind === "array";
  const rawOwner = receiverIsArray ? receiverType.element : receiverType;
  const owner = rawOwner.kind === "entityId" ? entityObjectName(rawOwner) : rawOwner;
  if (owner.kind !== "object") {
    report(
      diagnostic("target.notWritable", target.range, path, {
        reason: `a ${describeType(receiverType)} has no writable members`,
      }),
    );
    return { status: "invalid" };
  }
  const read = resolveMember(context.members, owner.name, target.name);
  if (read.status === "read" && read.writeType === undefined) {
    report(
      diagnostic("target.readOnly", target.range, path, {
        object: owner.name,
        name: target.name,
      }),
    );
    return { status: "invalid" };
  }
  const write = resolveMemberWrite(context.members, owner.name, target.name);
  if (write.status === "missing") {
    report(
      diagnostic("property.unknown", target.range, path, {
        object: owner.name,
        name: target.name,
      }),
    );
    return { status: "invalid" };
  }
  if (write.status === "readOnly") {
    report(
      diagnostic("target.readOnly", target.range, path, {
        object: owner.name,
        name: target.name,
      }),
    );
    return { status: "invalid" };
  }
  const isConstant = owner.name === "selection" || owner.name === "chart";
  return {
    status: "writable",
    writeType: write.writeType,
    accepts: write.accepts,
    binding: isConstant ? undefined : bindingOfReceiver(context, target.receiver),
    receiverIsArray,
  };
}

/** The lexical binding a member write ultimately assigns, when its receiver is a name. */
function bindingOfReceiver(context: InferenceContext, receiver: Expression): Binding | undefined {
  if (receiver.kind !== "identifier") {
    return undefined;
  }
  const found = lookup(context.scope, receiver.name);
  return found && found.binding.bindTo !== "parameter" ? found.binding : undefined;
}

/** Report whether `actual` may be written into a slot that accepts `writeType` plus `accepts`. */
export function satisfiesWrite(writeType: Type, accepts: readonly Type[], actual: Type): boolean {
  if (actual.kind === "unknown") {
    return true;
  }
  if (actual.kind === "error") {
    return false;
  }
  if (sameType(writeType, actual)) {
    return true;
  }
  return accepts.some((candidate) => sameType(candidate, actual));
}

/** Return whether a name is currently declared as a variable in some visible scope. */
export function hasVisibleName(scope: Scope, name: string): boolean {
  return isBound(scope, name);
}
