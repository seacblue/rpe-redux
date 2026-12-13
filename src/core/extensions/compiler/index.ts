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
  BpmAction,
  CloneStatement,
  ConditionalExpression,
  DefineStatement,
  Expression,
  ExpressionKind,
  ForEachStatement,
  ForStatement,
  IdentifierExpression,
  IfStatement,
  IndexExpression,
  LineGroupAction,
  LineGroupStatement,
  LiteralExpression,
  LiteralKind,
  LiteralValue,
  MarkerAction,
  MarkerStatement,
  MemberExpression,
  MethodExpression,
  MoveStatement,
  NodePath,
  NoticeStatement,
  ParameterExpression,
  Program,
  RepeatStatement,
  SelectStatement,
  SelectionMutationMode,
  SemanticTargetRef,
  SetBpmStatement,
  SetStatement,
  ShaderEffectAction,
  ShaderEffectStatement,
  SourceRange,
  Statement,
  StatementOp,
  SwitchLineStatement,
  TargetExpression,
  UnaryExpression,
  UnaryOperator,
  WhileStatement,
  AssignStatement,
} from "./ast.ts";
export { SYNTHETIC_RANGE } from "./ast.ts";

export type { ShapeRejection, ShapeResult } from "./astGuards.ts";
export {
  MAX_EXPRESSION_DEPTH,
  MAX_STATEMENT_DEPTH,
  asExpression,
  asStatement,
  checkExpression,
  checkExpressions,
  checkProgramShape,
  checkStatement,
  checkStatements,
  isRecord,
  isUnsafePropertyKey,
} from "./astGuards.ts";

export type { MethodEntry, MethodOverload, PropertyEntry, ReceiverKey } from "./catalog.ts";
export {
  BPM_PROPERTIES,
  CHART_PROPERTIES,
  CLOSED_OBJECT_NAMES,
  CONSTANT_NAMES,
  CONTROL_POINT_PROPERTIES,
  EVENT_PROPERTIES,
  LINE_PROPERTIES,
  MARKER_PROPERTIES,
  METADATA_PROPERTIES,
  METHOD_TABLE,
  NOTE_PROPERTIES,
  OBJECT_PROPERTIES,
  SELECTION_PROPERTIES,
  SHADER_EFFECT_PROPERTIES,
  TRIGGER_PROPERTIES,
  constantType,
  methodOverloads,
  receiverKeyOf,
} from "./catalog.ts";

export type { CompileEnvironment, CompileResult } from "./compile.ts";
export { comparePaths, compileProgram, hostRefusal, pathKey } from "./compile.ts";

export { programMutatesChart, requiredProgramCapabilities } from "./capabilities.ts";

export type { CommitOutcome, CommitRejectionCode, CommittableRun } from "./commit.ts";
export { commitRun, originalObjectIds } from "./commit.ts";

export type { LocatedEvent, LocatedRecord } from "./chartAccess.ts";
export {
  chartObjectNameOf,
  contextOf,
  declarationsFromExpressionRegistry,
  elementsOfArray,
  eventsAtLayer,
  fieldOf,
  fieldRegistration,
  locateAllEvents,
  projectField,
  recordsOf,
  sampleEventStart,
  selectedRecords,
} from "./chartAccess.ts";

export type { IndexedEvent, IndexedLine, IndexedNote } from "./chartIndex.ts";
export { ChartEntityIndex } from "./chartIndex.ts";

export type { EntityTargetCandidate, SemanticTargetContext } from "./entityTargets.ts";
export { entityNameForObject, entityTargetCandidates } from "./entityTargets.ts";

export type {
  DiagnosticLocation,
  FormattedScriptDiagnostic,
  ScriptRuntimeErrorCode,
} from "./diagnosticMessages.ts";
export {
  classifyRuntimeError,
  formatCompilerDiagnostic,
  formatRuntimeFailure,
  localizeTypeDescription,
  splitDiagnosticNodePath,
} from "./diagnosticMessages.ts";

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
  ChartExecutionSnapshot,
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
  commitPlanned,
  createExecutionSnapshot,
  executeProgram,
  normalizeScriptTriggerContext,
  resolveRuntimeLimits,
  runProgram,
  runTypedProgram,
  runTypedProgramSnapshot,
  runTypedProgramSnapshotChunked,
  runTypedProgramThrough,
} from "./runtime.ts";

export type {
  AsyncExecutionMeta,
  AsyncRunProgramResult,
  AsyncRuntimePlanResult,
} from "./workerEngine.ts";
export {
  DEFAULT_ASYNC_SCRIPT_TIMEOUT_MS,
  executeProgramAsync,
  requiresHostExpressionRegistry,
  runProgramAsync,
  runTypedProgramAsync,
  runTypedProgramSnapshotAsync,
} from "./workerEngine.ts";

export type {
  EntityDeltaStats,
  PlanPreviewFrameOptions,
  PlanPreviewResult,
  PlanPreviewSummary,
} from "./planPreview.ts";
export { renderPlanPreview, summarizeRuntimePlan } from "./planPreview.ts";

export type { BinaryOperatorName } from "./values.ts";
export {
  MAX_SCRIPT_STRING_LENGTH,
  ValueError,
  aggregate,
  binaryValue,
  coerceEventColor,
  coerceEventValue,
  coerceField,
  formatScriptValue,
  negateValue,
  stringMethod,
} from "./values.ts";
