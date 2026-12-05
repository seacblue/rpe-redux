/**
 * The script compiler.
 *
 * Import from here, not from the individual modules: `compile.ts` is the entry
 * point, and everything else is an input to it or a type it answers with. The
 * runtime lives beside the compiler as `runtime.ts` and imports these modules
 * directly, so this barrel stays a description of the language rather than of
 * the editor. The module is deliberately independent of `steps.ts`, which lets the
 * legacy step vocabulary be deleted without touching a single line below.
 */

export type {
  BeatValue,
  BinaryOperator,
  BinaryExpression,
  ConditionalExpression,
  DefineStatement,
  Expression,
  ExpressionKind,
  ForEachStatement,
  ForStatement,
  IdentifierExpression,
  IfStatement,
  IndexExpression,
  LiteralExpression,
  LiteralKind,
  LiteralValue,
  MemberExpression,
  MethodExpression,
  NodePath,
  NoticeStatement,
  ParameterExpression,
  Program,
  RepeatStatement,
  SetStatement,
  SourceRange,
  Statement,
  StatementOp,
  UnaryExpression,
  UnaryOperator,
  WhileStatement,
  AssignStatement,
} from "./ast.ts";
export { SYNTHETIC_RANGE } from "./ast.ts";

export type { ShapeRejection, ShapeResult } from "./astGuards.ts";
export {
  asExpression,
  asStatement,
  checkExpression,
  checkExpressions,
  checkProgramShape,
  checkStatement,
  checkStatements,
  isRecord,
} from "./astGuards.ts";

export type { MethodEntry, MethodOverload, PropertyEntry, ReceiverKey } from "./catalog.ts";
export {
  CHART_PROPERTIES,
  CLOSED_OBJECT_NAMES,
  CONSTANT_NAMES,
  EVENT_PROPERTIES,
  LINE_PROPERTIES,
  METADATA_PROPERTIES,
  METHOD_TABLE,
  NOTE_PROPERTIES,
  OBJECT_PROPERTIES,
  SELECTION_PROPERTIES,
  constantType,
  methodOverloads,
  receiverKeyOf,
} from "./catalog.ts";

export type { CompileEnvironment, CompileResult } from "./compile.ts";
export { comparePaths, compileProgram, hostRefusal, pathKey } from "./compile.ts";

export { requiredProgramCapabilities } from "./capabilities.ts";

export type { CommitOutcome, CommittableRun } from "./commit.ts";
export { commitRun, originalObjectIds } from "./commit.ts";

export type { LocatedEvent, LocatedRecord } from "./chartAccess.ts";
export {
  chartObjectNameOf,
  contextOf,
  elementsOfArray,
  eventsAtLayer,
  fieldOf,
  fieldRegistration,
  projectField,
  recordsOf,
  selectedRecords,
} from "./chartAccess.ts";

export type { Diagnostic, DiagnosticCode, DiagnosticParams } from "./diagnostics.ts";
export {
  DIAGNOSTIC_CODES,
  compareDiagnostics,
  diagnostic,
  normalizeDiagnostics,
} from "./diagnostics.ts";

export type { SlotExpectation, SlotName } from "./expectations.ts";
export { SLOT_EXPECTATIONS, checkExpectation, valueSlotOf } from "./expectations.ts";

export type { BodyRole, StepState, StatementAnalysis } from "./flow.ts";
export { analyzeStatements } from "./flow.ts";

export type { InferenceContext, TargetResolution, TypedExpression } from "./infer.ts";
export {
  analyzeTarget,
  expressionPath,
  hasVisibleName,
  inferExpression,
  satisfiesWrite,
} from "./infer.ts";

export type {
  IrBody,
  IrExpression,
  IrStatement,
  IrTarget,
  MemberTarget,
  StatementRecord,
  TypedProgram,
} from "./ir.ts";

export type {
  DeclarationRef,
  DeclarationSnapshot,
  MethodDeclaration,
  PropertyDeclaration,
  Registry,
} from "./registry.ts";
export {
  DeclarationError,
  EMPTY_DECLARATIONS,
  registryFrom,
  validateDeclaration,
  validateSnapshot,
} from "./registry.ts";

export type { Binding, Scope, UnavailableReason } from "./scopes.ts";
export {
  assignBinding,
  createRootScope,
  declare,
  declaringScope,
  isBound,
  lookup,
  markUnavailable,
  objectNameOf,
  openScope,
  unavailableIn,
} from "./scopes.ts";

export type { AddressSlot, SchemaField } from "./schema.ts";
export {
  createField,
  createSchema,
  isMutableObject,
  requiredCreateFields,
  updateField,
  updateSchema,
} from "./schema.ts";

export type { MemberResolution, MemberSource, MemberWrite, MethodOverloads } from "./symbols.ts";
export {
  chartArrayOf,
  isChartObjectName,
  resolveMember,
  resolveMemberWrite,
  sameWriteSurface,
} from "./symbols.ts";

export type {
  ArrayType,
  EntityIdType,
  EntityName,
  ChartObjectName,
  ErrorType,
  ObjectName,
  ObjectType,
  PrimitiveName,
  PrimitiveType,
  Type,
  UnknownType,
} from "./types.ts";
export {
  BEAT,
  BOOLEAN,
  COLOR,
  ERROR_TYPE,
  NUMBER,
  PRIMITIVE_NAMES,
  STRING,
  arrayOf,
  chartObject,
  entityId,
  describeType,
  isChartObjectArray,
  isErrorType,
  isPrimitive,
  isUnresolved,
  joinTypes,
  objectType,
  sameType,
  primitive,
  unknown,
} from "./types.ts";
export type {
  RunProgramOptions,
  RunProgramResult,
  RuntimeApplyResult,
  RuntimeIntermediateState,
  RuntimeLimits,
  RuntimePlan,
  RuntimePlanResult,
} from "./runtime.ts";
export {
  RUNTIME_LIMITS,
  applyProgram,
  executeProgram,
  runProgram,
  runTypedProgram,
  runTypedProgramThrough,
} from "./runtime.ts";

export type { BinaryOperatorName } from "./values.ts";
export { ValueError, aggregate, binaryValue, coerceField, stringMethod } from "./values.ts";
