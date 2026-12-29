/** Core script compiler module.
 * The script runtime: executes a compiled program's Typed IR against a detached chart.
 *
 * The runtime consumes compiler-lowered IR directly — frame indices, member targets,
 * semantic entity references, and method calls — and produces one detached chart
 * plan through an O(1) incremental entity index. Execution runs either synchronously
 * (`runTypedProgramSnapshot`), cooperatively in yieldable chunks
 * (`runTypedProgramSnapshotChunked`), or inside an isolated worker via `workerEngine.ts`.
 */
/* eslint-disable max-lines -- the runtime keeps the execution machine, snapshot runner, and IR adapters together. */

import type { Chart, ControlPoint, JudgeLineEvent } from "../../global/chart/chart.ts";
import {
  assertChart,
  EVENT_TRACKS,
  EXTENDED_TYPES,
  normalizeChartObjectIds,
  type MutableEventLayer,
} from "../../global/chart/chart.ts";
import {
  createChartObjectId,
  isChartObjectId,
  type ChartObjectId,
} from "../../global/chart/identity.ts";
import {
  BLOCK_AREA_EVENT_TRACKS,
  blockAreaBounds,
  isBlockAreaInverted,
  isUnitSizeNoiseArea,
  type BlockArea,
  type BlockAreaEvent,
  type BlockAreaEventTrackName,
  type BlockAreaInterval,
} from "../../global/chart/noise/blockArea.ts";
import { blockAreaColor } from "../../global/chart/noise/blockAreaColor.ts";
import {
  createDefaultBlockArea,
  DEFAULT_NOISE_READY_FLASH,
} from "../../global/chart/noise/blockAreaFactory.ts";
import {
  mergeBlockAreaTrackEvents,
  noiseAreaSwatchHex,
  type BlockAreaTrackMergeMode,
} from "../../global/chart/noise/blockAreaTracks.ts";
import { NOISE_LINE_FIELD } from "../../global/chart/noise/noiseLineSettings.ts";
import {
  normalizeReadyFlashSeconds,
  readyFlashBeatToSeconds,
} from "../../global/chart/noise/readyFlash.ts";
import { SceneRuntime } from "../../global/chart/runtime/scene.ts";
import {
  beatValue,
  compareBeats,
  fromNumber,
  isBeat,
  parseBeat,
  toBeat,
  type Beat,
} from "../../global/chart/timing/beat.ts";
import { TempoMap } from "../../global/chart/timing/tempo.ts";
import {
  createTimelineMarkerId,
  normalizeMarkerColor,
  readTimelineMarkers,
  type TimelineMarkerPatch,
} from "../../global/chart/timelineMarkers.ts";
import {
  builtinShaderReference,
  shaderAssetPath,
  shaderIdentity,
} from "../../global/chart/shader/shader.ts";
import { shaderTypeFields } from "../../global/chart/shader/shaderEvents.ts";
import type { EditorFocus, EditorSession } from "../../edit/session/session.ts";
import type { HistoryEntryMetadata } from "../../edit/session/history.ts";
import {
  aiTransactionIssues,
  type AiTransactionPolicySnapshot,
} from "../../edit/aiEditingPolicy.ts";
import {
  applyRequest,
  fingerprint,
  transactionChart,
  type MutableTransactionState,
} from "../../edit/transaction/service.ts";
import {
  isChartTransactionRequest,
  type ChartTransactionRequest,
  type TransactionEventInsert,
  type TransactionEventMove,
  type TransactionIssue,
  type TransactionLineInsert,
  type TransactionNoteInsert,
  type TransactionNoteMove,
} from "../../edit/transaction/contract.ts";
import { isRecord } from "../../utils/guards.ts";
import { errorMessage } from "../../utils/errors.ts";
import { setOwnProperty } from "../../utils/safeProperty.ts";
import { freshRandomSeed } from "../../utils/random.ts";
import { parseEventKey } from "../../edit/events/eventTracks.ts";
import { previewMultiEdit } from "../../edit/multiEdit/plan.ts";
import { previewEventClone } from "../../edit/multiEdit/clone.ts";
import type { CloneParameters } from "../../edit/multiEdit/parameters.ts";
import type { SelectionSnapshot } from "../../edit/selection/snapshot.ts";
export { programMutatesChart, requiredProgramCapabilities } from "./capabilities.ts";

import { expressionRegistry } from "../expressionRegistry.ts";
import type { ExtensionText } from "../i18n.ts";
import type { ParamValue } from "../parameters.ts";
import { deterministicRandom, evaluateFormulaMath, isFormulaMath } from "../formulaMath.ts";
import type { Program, SemanticTargetRef } from "./ast.ts";
import { isUnsafePropertyKey } from "./astGuards.ts";
import { programMutatesChart } from "./capabilities.ts";
import {
  contextOf,
  fieldOf,
  fieldRegistration,
  projectField,
  sampleEventStart,
  type LocatedRecord,
} from "./chartAccess.ts";
import { ChartEntityIndex } from "./chartIndex.ts";
import { commitRun, originalObjectIds, type CommitRejectionCode } from "./commit.ts";
import type { CompileEnvironment, CompileResult } from "./compile.ts";
import { compileProgram } from "./compile.ts";
import type { Diagnostic } from "./diagnostics.ts";
import type {
  IrBody,
  IrExpression,
  IrStatement,
  IrTarget,
  MemberTarget,
  TypedProgram,
} from "./ir.ts";
import type { ChartObjectName, EntityName, ObjectName, Type } from "./types.ts";
import {
  aggregate,
  beatFromText,
  binaryValue,
  coerceEventColor,
  coerceField,
  formatScriptValue,
  isStringMethod,
  negateValue,
  stringMethod,
  ValueError,
} from "./values.ts";

/** The frame that owns no binding; a name lowered against it reads as missing. */
const NO_FRAME = -1;

/** Default statement batch size between cooperative async yields in chunked mode. */
const CHUNK_STATEMENTS = 256;

/** Default time slice (ms) between cooperative async yields in chunked mode. */
const CHUNK_BUDGET_MS = 4;

/** The safety bounds one run enforces. */
export interface RuntimeLimits {
  /** The deepest nesting of statement bodies. */
  readonly controlDepth: number;
  /** The largest count a `repeat` may run. */
  readonly repeatCount: number;
  /** The largest number of iterations one loop may perform. */
  readonly loopIterations: number;
  /** The largest number of statements one run may execute. */
  readonly executedStatements: number;
}

/**
 * Default execution bounds sized for realistic Phigros charts (thousands of
 * notes/events) while still guarding against accidental infinite loops.
 */
export const RUNTIME_LIMITS: RuntimeLimits = Object.freeze({
  controlDepth: 16,
  repeatCount: 4096,
  loopIterations: 20_000,
  executedStatements: 200_000,
});

/** The detached chart after one top-level statement completed. */
export interface RuntimeIntermediateState {
  readonly index: number;
  readonly path: readonly (number | string)[];
  readonly op: IrStatement["op"];
  readonly chart: Chart;
  readonly affectedObjectIds: readonly ChartObjectId[];
}

/** Everything one run produced. */
export interface RuntimePlan {
  readonly beforeFingerprint: string;
  readonly afterFingerprint: string;
  readonly chart: Chart;
  readonly affectedObjectIds: readonly ChartObjectId[];
  readonly changedObjectIds: readonly ChartObjectId[];
  readonly currentObjectIds: readonly ChartObjectId[];
  readonly createdObjectIds?: readonly ChartObjectId[];
  readonly selectionChanged?: boolean;
  readonly activeLineChanged?: boolean;
  readonly focus: EditorFocus;
  readonly lineIndex: number;
  readonly eventLayer: number;
  readonly notices: readonly ExtensionText[];
  readonly intermediate: readonly RuntimeIntermediateState[];
}

/** A plan, or the reason the run refused. */
export type RuntimePlanResult =
  | { readonly ok: true; readonly plan: RuntimePlan }
  | {
      readonly ok: false;
      readonly reason: string;
      /** Stable runtime failure code for localized diagnostics. */
      readonly code?: string;
      /** Structured compiler diagnostic when compilation failed, preserving its params. */
      readonly diagnostic?: Diagnostic;
      /** The transaction issues that refused a write, when a write refused. */
      readonly issues?: readonly TransactionIssue[];
    };

/** Whether a plan was committed, made no change, or was rejected. */
export type RuntimeApplyResult =
  | { readonly status: "committed"; readonly plan: RuntimePlan }
  | { readonly status: "unchanged"; readonly plan: RuntimePlan }
  | {
      readonly status: "rejected";
      readonly reason: string;
      readonly code?: CommitRejectionCode;
      readonly plan: RuntimePlan;
    };

/** Options for one plan or plan-and-apply call. */
export interface RunProgramOptions {
  /** The values of the program's file-level parameters. */
  readonly params?: Readonly<Record<string, ParamValue>>;
  /** The history label for the commit; absent means the host default. */
  readonly label?: string;
  readonly metadata?: HistoryEntryMetadata;
  /** Optional tighter execution bounds; values never exceed `RUNTIME_LIMITS`. */
  readonly limits?: Partial<RuntimeLimits>;
  /** Capture per-top-level-statement chart snapshots; defaults to true on small charts. */
  readonly captureIntermediate?: boolean;
  /** Optional stable seed salt for deterministic `random(...)` calls. */
  readonly seed?: string;
  /** Cancellation signal observed by async and worker runners. */
  readonly signal?: AbortSignal;
  /** Wall-clock timeout in milliseconds for async/worker execution. */
  readonly timeoutMs?: number;
  /** Execution strategy for async runners (`auto` prefers Worker isolation). */
  readonly executionMode?: "auto" | "worker" | "chunked";
  /** Called once for each notice, in order, after a commit or an unchanged plan. */
  readonly onNotice?: (message: ExtensionText) => void;
  /** Optional AI policy snapshot enforced inside sync, chunked, and worker runs. */
  readonly aiPolicy?: AiTransactionPolicySnapshot;
  /** Optional policy validator invoked before applying each chart transaction. */
  readonly validateTransaction?: (
    request: ChartTransactionRequest,
    chart: Chart,
  ) => readonly TransactionIssue[];
}

/** The result of running a program through the editor. */
export type RunProgramResult =
  | { readonly ok: true; readonly status: "committed" | "unchanged"; readonly plan: RuntimePlan }
  | {
      readonly ok: false;
      readonly reason: string;
      readonly code?: string;
      readonly diagnostic?: Diagnostic;
      readonly plan?: RuntimePlan;
    };

/**
 * Pure structured-cloneable execution input detached from `EditorSession`.
 *
 * Workers and cooperative async runners operate exclusively on this snapshot so
 * they never touch live editor state or DOM handles.
 */
export interface ChartExecutionSnapshot {
  readonly chart: Chart;
  readonly beforeFingerprint: string;
  readonly originalObjectIds: readonly ChartObjectId[];
  readonly focus: EditorFocus;
  readonly lineIndex: number;
  readonly eventLayer: number;
  readonly division: number;
  readonly readOnly: boolean;
  readonly params: Readonly<Record<string, ParamValue>>;
  readonly typedProgram: TypedProgram;
  readonly limits: RuntimeLimits;
  readonly captureIntermediate: boolean;
  readonly seed: string;
  readonly aiPolicy?: AiTransactionPolicySnapshot;
}

/** Resolve effective execution bounds, clamping custom overrides to `RUNTIME_LIMITS`. */
export function resolveRuntimeLimits(overrides?: Partial<RuntimeLimits>): RuntimeLimits {
  if (!overrides) {
    return RUNTIME_LIMITS;
  }
  const clamp = (value: number | undefined, max: number): number =>
    typeof value === "number" && Number.isInteger(value) && value > 0 ? Math.min(value, max) : max;
  return Object.freeze({
    controlDepth: clamp(overrides.controlDepth, RUNTIME_LIMITS.controlDepth),
    repeatCount: clamp(overrides.repeatCount, RUNTIME_LIMITS.repeatCount),
    loopIterations: clamp(overrides.loopIterations, RUNTIME_LIMITS.loopIterations),
    executedStatements: clamp(overrides.executedStatements, RUNTIME_LIMITS.executedStatements),
  });
}

/** Build a detached execution snapshot from one mounted editor session. */
export function createExecutionSnapshot(
  session: EditorSession,
  typedProgram: TypedProgram,
  options: RunProgramOptions = {},
): ChartExecutionSnapshot {
  const beforeFingerprint = fingerprint(session.chart);
  const chart = structuredClone(session.chart) as Chart;
  normalizeChartObjectIds(chart);
  const original = [...originalObjectIds(session)];
  const division =
    typeof session.division === "number" &&
    Number.isFinite(session.division) &&
    session.division > 0
      ? Math.round(session.division)
      : 4;
  const noteCount = (chart.judgeLineList ?? []).reduce(
    (sum, line) => sum + (line.notes?.length ?? 0),
    0,
  );
  const blockAreaObjectCount = (chart.blockAreaList ?? []).reduce((sum, area) => {
    const intervals = area.activeIntervals?.length ?? 0;
    const events = BLOCK_AREA_EVENT_TRACKS.reduce(
      (trackSum, track) => trackSum + (area[track]?.length ?? 0),
      0,
    );
    return sum + 1 + intervals + events;
  }, 0);
  const captureIntermediate =
    options.captureIntermediate ?? noteCount + blockAreaObjectCount <= 400;
  return {
    chart,
    beforeFingerprint,
    originalObjectIds: original,
    focus: session.focus,
    lineIndex: session.lineIndex,
    eventLayer: session.eventLayer,
    division,
    readOnly: session.readOnly,
    params: options.params ?? {},
    typedProgram,
    limits: resolveRuntimeLimits(options.limits),
    captureIntermediate,
    seed: options.seed ?? beforeFingerprint,
    ...(options.aiPolicy ? { aiPolicy: options.aiPolicy } : {}),
  };
}

/** Compile and plan one program against one editor session. */
export function executeProgram(
  session: EditorSession | null,
  program: Program,
  environment: CompileEnvironment,
  options: RunProgramOptions = {},
): RuntimePlanResult {
  if (!session) {
    return { ok: false, reason: "Editor runtime is unavailable", code: "unavailable" };
  }
  const compiled: CompileResult = compileProgram(program, environment);
  if (!compiled.canExecute || !compiled.typedProgram) {
    const [first] = compiled.diagnostics;
    return {
      ok: false,
      reason: refusalReason(compiled),
      code: first?.code,
      ...(first ? { diagnostic: first } : {}),
    };
  }
  return runTypedProgram(session, compiled.typedProgram, options);
}

/** Plan one already-compiled program synchronously against one editor session. */
export function runTypedProgram(
  session: EditorSession | null,
  typedProgram: TypedProgram,
  options: RunProgramOptions = {},
): RuntimePlanResult {
  if (!session) {
    return { ok: false, reason: "Editor runtime is unavailable", code: "unavailable" };
  }
  if (session.readOnly && programMutatesChart(typedProgram)) {
    return { ok: false, reason: "Editor is read-only", code: "readOnly" };
  }
  const snapshot = createExecutionSnapshot(session, typedProgram, options);
  return runTypedProgramSnapshot(snapshot, options.validateTransaction);
}

/** Execute one detached snapshot synchronously; shared by sync callers and workers. */
export function runTypedProgramSnapshot(
  snapshot: ChartExecutionSnapshot,
  validateTransaction?: (
    request: ChartTransactionRequest,
    chart: Chart,
  ) => readonly TransactionIssue[],
): RuntimePlanResult {
  if (snapshot.readOnly && programMutatesChart(snapshot.typedProgram)) {
    return { ok: false, reason: "Editor is read-only", code: "readOnly" };
  }
  try {
    const machine = createMachine(snapshot, validateTransaction);
    for (const statement of snapshot.typedProgram.statements) {
      machine.statement(statement, 0);
      if (snapshot.captureIntermediate) {
        machine.remember(statement);
      }
    }
    return finalizeMachine(machine, snapshot.beforeFingerprint);
  } catch (error) {
    return failure(error);
  }
}

/** Yield one turn back to the host event loop so UI/timers/abort signals can interleave. */
function yieldEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * Execute one detached snapshot asynchronously in cooperative chunks.
 *
 * Checks `signal` and `timeoutMs` between statement chunks so large charts remain
 * responsive and cancellable even in environments without Worker threads.
 */
export async function runTypedProgramSnapshotChunked(
  snapshot: ChartExecutionSnapshot,
  options: {
    readonly signal?: AbortSignal;
    readonly timeoutMs?: number;
    readonly chunkStatements?: number;
    readonly chunkBudgetMs?: number;
    readonly validateTransaction?: (
      request: ChartTransactionRequest,
      chart: Chart,
    ) => readonly TransactionIssue[];
  } = {},
): Promise<RuntimePlanResult> {
  if (snapshot.readOnly && programMutatesChart(snapshot.typedProgram)) {
    return { ok: false, reason: "Editor is read-only", code: "readOnly" };
  }
  const signal = options.signal;
  const deadline =
    typeof options.timeoutMs === "number" &&
    Number.isFinite(options.timeoutMs) &&
    options.timeoutMs > 0
      ? Date.now() + options.timeoutMs
      : null;
  const chunkStatements = options.chunkStatements ?? CHUNK_STATEMENTS;
  const chunkBudgetMs = options.chunkBudgetMs ?? CHUNK_BUDGET_MS;

  const checkPreempt = (): void => {
    if (signal?.aborted) {
      throw new RuntimeRefusal("Script execution was cancelled", undefined, "cancelled");
    }
    if (deadline !== null && Date.now() >= deadline) {
      throw new RuntimeRefusal(
        `scriptTimeout: Script did not finish within ${options.timeoutMs} ms`,
        undefined,
        "timeout",
      );
    }
  };

  try {
    checkPreempt();
    const machine = createMachine(snapshot, options.validateTransaction);
    let sinceYield = 0;
    let sliceStart = Date.now();
    const maybeYield = async (): Promise<void> => {
      checkPreempt();
      sinceYield += 1;
      if (sinceYield >= chunkStatements || Date.now() - sliceStart >= chunkBudgetMs) {
        await yieldEventLoop();
        checkPreempt();
        sinceYield = 0;
        sliceStart = Date.now();
      }
    };

    for (const statement of snapshot.typedProgram.statements) {
      await machine.statementAsync(statement, 0, maybeYield);
      if (snapshot.captureIntermediate) {
        machine.remember(statement);
      }
    }
    checkPreempt();
    return finalizeMachine(machine, snapshot.beforeFingerprint);
  } catch (error) {
    return failure(error);
  }
}

/** Commit a planned program once; `commit.ts` owns the stale-plan guard. */
export function applyProgram(
  session: EditorSession,
  plan: RuntimePlan,
  label: string,
  metadata: HistoryEntryMetadata = {},
): RuntimeApplyResult {
  const outcome = commitRun(session, plan, label, metadata);
  return outcome.status === "rejected"
    ? {
        status: "rejected",
        reason: outcome.reason,
        ...(outcome.code ? { code: outcome.code } : {}),
        plan,
      }
    : { status: outcome.status, plan };
}

/** Compile, plan, and apply one program synchronously; the convenience path for scripts. */
export function runProgram(
  session: EditorSession | null,
  program: Program,
  environment: CompileEnvironment,
  options: RunProgramOptions = {},
): RunProgramResult {
  const planned = executeProgram(session, program, environment, options);
  return planned.ok ? commitPlanned(session, planned.plan, options) : planned;
}

/** Plan and apply one already-compiled program synchronously. */
export function runTypedProgramThrough(
  session: EditorSession | null,
  typedProgram: TypedProgram,
  options: RunProgramOptions = {},
): RunProgramResult {
  const planned = runTypedProgram(session, typedProgram, options);
  return planned.ok ? commitPlanned(session, planned.plan, options) : planned;
}

/** Commit one plan and report its notices, shared by sync and async runners. */
export function commitPlanned(
  session: EditorSession | null,
  plan: RuntimePlan,
  options: RunProgramOptions,
): RunProgramResult {
  if (!session) {
    return { ok: false, reason: "Editor runtime is unavailable", code: "unavailable", plan };
  }
  const applied = applyProgram(
    session,
    plan,
    options.label ?? "Extension script",
    options.metadata,
  );
  if (applied.status === "rejected") {
    return { ok: false, reason: applied.reason, plan: applied.plan };
  }
  for (const notice of plan.notices) {
    options.onNotice?.(notice);
  }
  return { ok: true, status: applied.status, plan: applied.plan };
}

/** Build a fresh execution machine from one detached snapshot. */
function createMachine(
  snapshot: ChartExecutionSnapshot,
  validateTransaction?: (
    request: ChartTransactionRequest,
    chart: Chart,
  ) => readonly TransactionIssue[],
): Machine {
  const chart = snapshot.chart;
  normalizeChartObjectIds(chart);
  const index = new ChartEntityIndex(chart);
  const aiPolicy = snapshot.aiPolicy;
  const effectiveValidator =
    aiPolicy && validateTransaction
      ? (request: ChartTransactionRequest, currentChart: Chart) => [
          ...aiTransactionIssues(request, currentChart, aiPolicy),
          ...validateTransaction(request, currentChart),
        ]
      : aiPolicy
        ? (request: ChartTransactionRequest, currentChart: Chart) =>
            aiTransactionIssues(request, currentChart, aiPolicy)
        : validateTransaction;
  return new Machine(
    {
      chart,
      index,
      params: snapshot.params,
      currentObjectIds: new Set(snapshot.originalObjectIds),
      changedObjectIds: new Set(),
      affectedObjectIds: new Set(),
      createdObjectIds: new Set(),
      focus: snapshot.focus,
      lineIndex: snapshot.lineIndex,
      eventLayer: snapshot.eventLayer,
      division: snapshot.division,
      readOnly: snapshot.readOnly,
      seed: snapshot.seed,
      selectionChanged: false,
      activeLineChanged: false,
      frames: Array.from({ length: Math.max(1, snapshot.typedProgram.frames) }, () => new Map()),
      procedures: new Map(
        (snapshot.typedProgram.procedures ?? []).map((procedure) => [
          procedure.id,
          procedure.statements,
        ]),
      ),
      notices: [],
      intermediate: [],
      executed: 0,
      mutated: false,
    },
    snapshot.limits,
    effectiveValidator,
  );
}

/** Collect all root-level marker, shader/effect, and noise block-area ids stored on `chart`. */
function collectRootSupplementalIds(chart: Chart): Set<string> {
  const ids = new Set<string>();
  for (const marker of readTimelineMarkers(chart)) {
    if (typeof marker.id === "string" && marker.id) {
      ids.add(marker.id);
    }
  }
  const containers = [chart.shaderEvents, chart.effects, chart.META?.effects, chart.blockAreaList];
  for (const list of containers) {
    if (!Array.isArray(list)) {
      continue;
    }
    for (const item of list) {
      if (isRecord(item) && typeof item.id === "string" && item.id) {
        ids.add(item.id);
      }
    }
  }
  return ids;
}

/** Validate the final detached chart once and assemble an immutable `RuntimePlan`. */
function finalizeMachine(machine: Machine, beforeFingerprint: string): RuntimePlanResult {
  if (machine.state.mutated) {
    normalizeChartObjectIds(machine.state.chart);
    assertChart(machine.state.chart);
  }
  const afterFingerprint = machine.state.mutated
    ? fingerprint(machine.state.chart)
    : beforeFingerprint;
  const supplementalIds = collectRootSupplementalIds(machine.state.chart);
  const survivingChanged = [...machine.state.changedObjectIds].filter(
    (id) => machine.state.index.hasId(id) || supplementalIds.has(id),
  );
  const survivingCreated = [...machine.state.createdObjectIds].filter(
    (id) => machine.state.index.hasId(id) || supplementalIds.has(id),
  );
  const survivingCurrent = [...machine.state.currentObjectIds].filter((id) =>
    machine.state.index.hasId(id),
  );
  const plan: RuntimePlan = Object.freeze({
    beforeFingerprint,
    afterFingerprint,
    chart: machine.state.chart,
    affectedObjectIds: Object.freeze([...machine.state.affectedObjectIds]),
    changedObjectIds: Object.freeze(survivingChanged),
    currentObjectIds: Object.freeze(survivingCurrent),
    createdObjectIds: Object.freeze(survivingCreated),
    selectionChanged: machine.state.selectionChanged,
    activeLineChanged: machine.state.activeLineChanged,
    focus: machine.state.focus,
    lineIndex: machine.state.lineIndex,
    eventLayer: machine.state.eventLayer,
    notices: Object.freeze([...machine.state.notices]),
    intermediate: Object.freeze([...machine.state.intermediate]),
  });
  return { ok: true, plan };
}

/** A refusal raised from inside a statement, carrying the issues and optional code behind it. */
class RuntimeRefusal extends Error {
  readonly issues: readonly TransactionIssue[] | undefined;
  readonly code: string | undefined;

  constructor(message: string, issues?: readonly TransactionIssue[], code?: string) {
    super(message);
    this.name = "RuntimeRefusal";
    this.issues = issues;
    this.code = code;
  }
}

/** Turn whatever a statement raised into a failed plan. */
function failure(error: unknown): RuntimePlanResult {
  if (error instanceof RuntimeRefusal) {
    return {
      ok: false,
      reason: error.message,
      ...(error.code ? { code: error.code } : {}),
      ...(error.issues ? { issues: error.issues } : {}),
    };
  }
  if (error instanceof ValueError) {
    const code = /Division by zero/i.test(error.message)
      ? "divisionByZero"
      : /Modulo by zero/i.test(error.message)
        ? "moduloByZero"
        : /event value/i.test(error.message)
          ? "invalidEventValue"
          : undefined;
    return { ok: false, reason: error.message, ...(code ? { code } : {}) };
  }
  return { ok: false, reason: errorMessage(error) };
}

/** The state one run mutates; `frames` is indexed by the ids lowering allocated. */
interface MachineState {
  chart: Chart;
  readonly index: ChartEntityIndex;
  readonly params: Readonly<Record<string, ParamValue>>;
  currentObjectIds: Set<ChartObjectId>;
  readonly changedObjectIds: Set<ChartObjectId>;
  readonly affectedObjectIds: Set<ChartObjectId>;
  readonly createdObjectIds: Set<ChartObjectId>;
  focus: EditorFocus;
  lineIndex: number;
  eventLayer: number;
  readonly division: number;
  readonly readOnly: boolean;
  readonly seed: string;
  selectionChanged: boolean;
  activeLineChanged: boolean;
  readonly frames: Map<string, unknown>[];
  readonly procedures: ReadonlyMap<string, readonly IrStatement[]>;
  readonly notices: ExtensionText[];
  readonly intermediate: RuntimeIntermediateState[];
  executed: number;
  mutated: boolean;
}

/**
 * One run of one compiled program.
 *
 * The machine owns the detached chart, incremental entity index, frame stack,
 * and accumulated mutations. Both sync and chunked async execution share every
 * semantic rule on this class.
 */
class Machine {
  readonly state: MachineState;
  private readonly limits: RuntimeLimits;
  private readonly validateTransaction?: (
    request: ChartTransactionRequest,
    chart: Chart,
  ) => readonly TransactionIssue[];

  constructor(
    state: MachineState,
    limits: RuntimeLimits,
    validateTransaction?: (
      request: ChartTransactionRequest,
      chart: Chart,
    ) => readonly TransactionIssue[],
  ) {
    this.state = state;
    this.limits = limits;
    this.validateTransaction = validateTransaction;
  }

  /** Increment executed-statement count and enforce the safety cap. */
  private countStatement(): void {
    this.state.executed += 1;
    if (this.state.executed > this.limits.executedStatements) {
      throw new RuntimeRefusal(
        `Script exceeds ${this.limits.executedStatements} executed statements`,
        undefined,
        "statementLimit",
      );
    }
  }

  /** Execute one statement synchronously at one nesting depth. */
  statement(statement: IrStatement, depth: number): void {
    this.countStatement();
    switch (statement.op) {
      case "assign":
        this.assign(statement.target, this.value(statement.value));
        return;
      case "define":
      case "set":
        this.frame(statement.frame).set(statement.name, this.value(statement.value));
        return;
      case "notice":
        this.state.notices.push(this.interpolateNotice(statement.message) as ExtensionText);
        return;
      case "goto":
        this.procedure(statement.target, depth + 1);
        return;
      case "if":
        this.body(
          this.value(statement.condition) ? statement.then : statement.otherwise,
          depth + 1,
        );
        return;
      case "forEach":
        this.forEach(statement, depth);
        return;
      case "repeat":
        this.repeat(statement, depth);
        return;
      case "create":
        this.create(statement);
        return;
      case "update":
        this.update(statement);
        return;
      case "delete":
        this.remove(statement);
        return;
      case "move":
        this.move(statement);
        return;
      case "clone":
        this.clone(statement);
        return;
      case "setSelection":
        this.selectObjects(statement);
        return;
      case "batchEdit":
        this.batchEdit(statement);
        return;
      case "cloneEvents":
        this.cloneEvents(statement);
        return;
      case "switchLine":
        this.switchLine(statement);
        return;
      case "setBpm":
        this.setBpm(statement);
        return;
      case "lineGroup":
        this.lineGroup(statement);
        return;
      case "marker":
        this.marker(statement);
        return;
      case "shaderEvent":
      case "effect":
        this.shaderEffect(statement);
        return;
      case "blockArea":
        this.blockArea(statement);
        return;
    }
  }

  /** Execute one statement asynchronously, yielding cooperatively inside loops and branches. */
  async statementAsync(
    statement: IrStatement,
    depth: number,
    maybeYield: () => Promise<void>,
  ): Promise<void> {
    await maybeYield();
    this.countStatement();
    switch (statement.op) {
      case "assign":
        this.assign(statement.target, this.value(statement.value));
        return;
      case "define":
      case "set":
        this.frame(statement.frame).set(statement.name, this.value(statement.value));
        return;
      case "notice":
        this.state.notices.push(this.interpolateNotice(statement.message) as ExtensionText);
        return;
      case "goto":
        await this.procedureAsync(statement.target, depth + 1, maybeYield);
        return;
      case "if":
        await this.bodyAsync(
          this.value(statement.condition) ? statement.then : statement.otherwise,
          depth + 1,
          maybeYield,
        );
        return;
      case "forEach":
        await this.forEachAsync(statement, depth, maybeYield);
        return;
      case "repeat":
        await this.repeatAsync(statement, depth, maybeYield);
        return;
      case "create":
        this.create(statement);
        return;
      case "update":
        this.update(statement);
        return;
      case "delete":
        this.remove(statement);
        return;
      case "move":
        this.move(statement);
        return;
      case "clone":
        this.clone(statement);
        return;
      case "setSelection":
        this.selectObjects(statement);
        return;
      case "batchEdit":
        this.batchEdit(statement);
        return;
      case "cloneEvents":
        this.cloneEvents(statement);
        return;
      case "switchLine":
        this.switchLine(statement);
        return;
      case "setBpm":
        this.setBpm(statement);
        return;
      case "lineGroup":
        this.lineGroup(statement);
        return;
      case "marker":
        this.marker(statement);
        return;
      case "shaderEvent":
      case "effect":
        this.shaderEffect(statement);
        return;
      case "blockArea":
        this.blockArea(statement);
        return;
    }
  }

  /** Add one chart object and bind the id the host assigned. */
  private create(statement: Extract<IrStatement, { op: "create" }>): void {
    const payload: Record<string, unknown> = {};
    let lineId: string | undefined;
    let eventType: string | undefined;
    let layer: number | "extended" | undefined;
    let startFromTrack = false;
    let endValueIsOffset = false;
    for (const field of statement.fields) {
      const value = this.value(field.value);
      if (field.address === "line" || field.address === "lineIndex") {
        lineId = this.resolveLineAddress(value);
        continue;
      }
      if (field.address === "eventType") {
        eventType = String(value);
        continue;
      }
      if (field.address === "layer") {
        layer = this.normalizeEventLayer(value);
        continue;
      }
      if (statement.object === "events" && field.field === "startFromTrack") {
        startFromTrack = value === true;
        continue;
      }
      if (statement.object === "events" && field.field === "endValueIsOffset") {
        endValueIsOffset = value === true;
        continue;
      }
      const key = field.hostKey ?? field.field;
      if (statement.object === "lines") {
        this.applyLinePatchField(payload, key, value);
        continue;
      }
      payload[key] =
        statement.object === "events" &&
        (field.field === "startValue" ||
          field.field === "endValue" ||
          field.field === "start" ||
          field.field === "end")
          ? value
          : coerceField(statement.object, field.field, undefined, value, eventType);
    }
    if (statement.object === "lines") {
      const hasParentId = Object.hasOwn(payload, "parentId");
      const parentIdValue = payload.parentId;
      const insertPayload = hasParentId
        ? Object.fromEntries(Object.entries(payload).filter(([k]) => k !== "parentId"))
        : payload;
      const created = this.transaction(
        {
          lines: {
            insert: [{ line: insertPayload as TransactionLineInsert["line"] }],
          },
        },
        true,
      );
      const [id] = created;
      if (id === undefined) {
        throw new RuntimeRefusal("A created object received no chart identity");
      }
      if (hasParentId) {
        if (parentIdValue !== null && !isChartObjectId(parentIdValue)) {
          throw new RuntimeRefusal(
            `Invalid parentId: ${String(parentIdValue)}`,
            undefined,
            "invalidHandle",
          );
        }
        this.transaction({ lines: { update: [{ id, patch: { parentId: parentIdValue } }] } }, true);
      }
      this.frame(statement.frame).set(statement.binding, id);
      return;
    }
    if (lineId === undefined) {
      throw new RuntimeRefusal("A created object needs the id of its judge line");
    }
    if (startFromTrack) {
      const sampled = sampleEventStart(
        this.state.chart,
        lineId,
        eventType ?? "",
        typeof layer === "number" ? layer : undefined,
        payload.startTime,
      );
      if (sampled === undefined) {
        throw new RuntimeRefusal("The event's starting value could not be sampled");
      }
      payload.start = sampled;
    }
    if (endValueIsOffset) {
      if (typeof payload.start !== "number" || typeof payload.end !== "number") {
        throw new RuntimeRefusal("Relative event values must be numbers");
      }
      payload.end += payload.start;
    }
    if (statement.object === "events") {
      this.normalizeCreatedEventValues(eventType, payload, startFromTrack);
    }
    const created = this.transaction(
      statement.object === "notes"
        ? {
            notes: {
              insert: [
                {
                  lineId: lineId as ChartObjectId,
                  note: payload as TransactionNoteInsert["note"],
                },
              ],
            },
          }
        : {
            events: {
              insert: [
                {
                  lineId: lineId as ChartObjectId,
                  eventType: eventType ?? "",
                  ...(layer === undefined ? {} : { layer }),
                  event: payload as TransactionEventInsert["event"],
                },
              ],
            },
          },
      true,
    );
    const [id] = created;
    if (id === undefined) {
      throw new RuntimeRefusal("A created object received no chart identity");
    }
    this.frame(statement.frame).set(statement.binding, id);
    this.state.focus = statement.object;
  }

  /** Validate and normalize `start`/`end` payloads for newly created events across all track kinds. */
  private normalizeCreatedEventValues(
    eventType: string | undefined,
    payload: Record<string, unknown>,
    startFromTrack: boolean,
  ): void {
    if (eventType === "colorEvents") {
      for (const key of ["start", "end"] as const) {
        const value = payload[key];
        if (value === undefined || (key === "start" && startFromTrack)) {
          continue;
        }
        payload[key] = coerceEventColor(value);
      }
      return;
    }
    if (eventType === "textEvents") {
      for (const key of ["start", "end"] as const) {
        const value = payload[key];
        if (value === undefined || (key === "start" && startFromTrack)) {
          continue;
        }
        payload[key] = typeof value === "string" ? value : formatScriptValue(value);
      }
      return;
    }
    for (const key of ["start", "end"] as const) {
      if (
        payload[key] !== undefined &&
        (typeof payload[key] !== "number" || !Number.isFinite(payload[key]))
      ) {
        throw new RuntimeRefusal(
          "Numeric event values must be numbers",
          undefined,
          "invalidEventValue",
        );
      }
    }
    if (eventType === "alphaEvents") {
      for (const key of ["start", "end"] as const) {
        const val = payload[key];
        if (typeof val === "number" && (val < 0 || val > 255)) {
          throw new RuntimeRefusal(
            "Opacity event values must be between 0 and 255",
            undefined,
            "invalidEventValue",
          );
        }
      }
    }
  }

  /** Patch one chart object addressed by its handle, routing ownership fields through UUID-preserving move. */
  private update(statement: Extract<IrStatement, { op: "update" }>): void {
    if (statement.fields.length === 0) {
      throw new RuntimeRefusal("An update must change at least one field");
    }
    const id = this.handleOf(statement.id, statement.object === "lines" ? "line" : undefined);
    const patch: Record<string, unknown> = {};
    const eventEntry = statement.object === "events" ? this.state.index.event(id) : undefined;
    const previousRecord = this.state.index.record(statement.object, id);
    let structural = false;
    let moveLineId: ChartObjectId | undefined;
    let moveLineIndex: number | undefined;
    let moveEventType: string | undefined;
    let moveLayer: number | "extended" | undefined;
    const deferredFields: { readonly key: string; readonly value: unknown }[] = [];
    for (const field of statement.fields) {
      const value = this.value(field.value);
      if (statement.object !== "lines" && field.address === "line") {
        moveLineId = this.resolveLineTargetId(value);
        continue;
      }
      if (statement.object !== "lines" && field.address === "lineIndex") {
        moveLineIndex = this.resolveLineIndexValue(value);
        continue;
      }
      if (statement.object === "events" && field.address === "eventType") {
        moveEventType = String(value);
        continue;
      }
      if (statement.object === "events" && field.address === "layer") {
        moveLayer = this.normalizeEventLayer(value);
        continue;
      }
      const key = field.hostKey ?? field.field;
      if (statement.object === "lines") {
        if (key === "parentId" || key === "father") {
          structural = true;
        }
        this.applyLinePatchField(patch, key, value);
      } else {
        deferredFields.push({ key, value });
      }
    }
    const effectiveEventType = moveEventType ?? eventEntry?.eventType;
    for (const entry of deferredFields) {
      patch[entry.key] = coerceField(
        statement.object,
        entry.key,
        previousRecord?.[entry.key],
        entry.value,
        effectiveEventType,
      );
    }
    const hasMove =
      moveLineId !== undefined ||
      moveLineIndex !== undefined ||
      moveEventType !== undefined ||
      moveLayer !== undefined;
    if (hasMove && statement.object === "notes") {
      const hasPatch = Object.keys(patch).length > 0;
      this.transaction(
        {
          notes: {
            move: [
              {
                id,
                ...(moveLineId !== undefined ? { lineId: moveLineId } : {}),
                ...(moveLineIndex !== undefined ? { lineIndex: moveLineIndex } : {}),
                ...(hasPatch ? { patch } : {}),
              },
            ],
          },
        },
        true,
      );
      this.state.focus = "notes";
      return;
    }
    if (hasMove && statement.object === "events") {
      const hasPatch = Object.keys(patch).length > 0;
      this.transaction(
        {
          events: {
            move: [
              {
                id,
                ...(moveLineId !== undefined ? { lineId: moveLineId } : {}),
                ...(moveLineIndex !== undefined ? { lineIndex: moveLineIndex } : {}),
                ...(moveEventType !== undefined ? { eventType: moveEventType } : {}),
                ...(moveLayer !== undefined ? { layer: moveLayer } : {}),
                ...(hasPatch ? { patch } : {}),
              },
            ],
          },
        },
        true,
      );
      this.state.focus = "events";
      return;
    }
    this.transaction(
      statement.object === "lines"
        ? { lines: { update: [{ id, patch }] } }
        : { [statement.object]: { update: [{ id, patch }] } },
      structural,
    );
    if (statement.object === "notes" || statement.object === "events") {
      this.state.focus = statement.object;
    }
  }

  /** Remove one chart object addressed by its handle. */
  private remove(statement: Extract<IrStatement, { op: "delete" }>): void {
    const id = this.handleOf(statement.id, statement.object === "lines" ? "line" : undefined);
    this.transaction(
      statement.object === "lines"
        ? { lines: { delete: [id] } }
        : { [statement.object]: { delete: [id] } },
      true,
    );
    if (statement.object === "notes" || statement.object === "events") {
      this.state.focus = statement.object;
    }
  }

  /** Move one or more notes/events to another judge line, layer, or track preserving original UUIDs. */
  private move(statement: Extract<IrStatement, { op: "move" }>): void {
    const ids = [...new Set(this.handlesOf(statement.id))];
    if (ids.length === 0) {
      return;
    }
    const lineId =
      statement.lineId === undefined
        ? undefined
        : this.resolveLineTargetId(this.value(statement.lineId));
    const lineIndex =
      statement.lineIndex === undefined
        ? undefined
        : this.resolveLineIndexValue(this.value(statement.lineIndex));
    const eventType =
      statement.eventType === undefined ? undefined : String(this.value(statement.eventType));
    const layer =
      statement.layer === undefined
        ? undefined
        : this.normalizeEventLayer(this.value(statement.layer));
    const rawFields = statement.fields.map((field) => ({
      key: field.hostKey ?? field.field,
      value: this.value(field.value),
    }));
    if (statement.object === "notes") {
      const moves: TransactionNoteMove[] = ids.map((id) => {
        const previous = this.state.index.record("notes", id);
        const patch: Record<string, unknown> = {};
        for (const entry of rawFields) {
          patch[entry.key] = coerceField("notes", entry.key, previous?.[entry.key], entry.value);
        }
        return {
          id,
          ...(lineId !== undefined ? { lineId } : {}),
          ...(lineIndex !== undefined ? { lineIndex } : {}),
          ...(Object.keys(patch).length > 0 ? { patch } : {}),
        };
      });
      this.transaction({ notes: { move: moves } }, true);
      this.state.focus = "notes";
      return;
    }
    const moves: TransactionEventMove[] = ids.map((id) => {
      const entry = this.state.index.event(id);
      const effectiveEventType = eventType ?? entry?.eventType;
      const previous = entry?.event as Record<string, unknown> | undefined;
      const patch: Record<string, unknown> = {};
      for (const field of rawFields) {
        patch[field.key] = coerceField(
          "events",
          field.key,
          previous?.[field.key],
          field.value,
          effectiveEventType,
        );
      }
      return {
        id,
        ...(lineId !== undefined ? { lineId } : {}),
        ...(lineIndex !== undefined ? { lineIndex } : {}),
        ...(eventType !== undefined ? { eventType } : {}),
        ...(layer !== undefined ? { layer } : {}),
        ...(Object.keys(patch).length > 0 ? { patch } : {}),
      };
    });
    this.transaction({ events: { move: moves } }, true);
    this.state.focus = "events";
  }

  /** Clone one or more existing notes/events with optional destination and field overrides. */
  private clone(statement: Extract<IrStatement, { op: "clone" }>): void {
    const rawId = this.value(statement.id);
    const wasArray = Array.isArray(rawId);
    const ids = this.extractHandles(rawId);
    if (ids.length === 0) {
      if (statement.as !== undefined && statement.frame !== undefined) {
        this.frame(statement.frame).set(statement.as, wasArray ? [] : "");
      }
      return;
    }
    const overrideLineId =
      statement.lineId === undefined
        ? undefined
        : this.resolveLineTargetId(this.value(statement.lineId));
    const overrideLineIndex =
      statement.lineIndex === undefined
        ? undefined
        : this.resolveLineIndexValue(this.value(statement.lineIndex));
    const overrideEventType =
      statement.eventType === undefined ? undefined : String(this.value(statement.eventType));
    const overrideLayer =
      statement.layer === undefined
        ? undefined
        : this.normalizeEventLayer(this.value(statement.layer));
    const rawFields = statement.fields.map((field) => ({
      key: field.hostKey ?? field.field,
      value: this.value(field.value),
    }));
    const targetLineFromOverride =
      overrideLineId !== undefined
        ? { lineId: overrideLineId }
        : overrideLineIndex !== undefined
          ? { lineIndex: overrideLineIndex }
          : undefined;
    if (statement.object === "notes") {
      const inserts: TransactionNoteInsert[] = ids.map((id) => {
        const indexed = this.state.index.note(id);
        if (!indexed) {
          throw new RuntimeRefusal(`Note ${id} was not found`, undefined, "targetNotFound");
        }
        const cloned = structuredClone(indexed.note) as Record<string, unknown>;
        delete cloned.id;
        for (const field of rawFields) {
          cloned[field.key] = coerceField("notes", field.key, cloned[field.key], field.value);
        }
        return {
          ...(targetLineFromOverride ??
            (indexed.lineId ? { lineId: indexed.lineId } : { lineIndex: indexed.lineIndex })),
          note: cloned as TransactionNoteInsert["note"],
        };
      });
      const created = this.transaction({ notes: { insert: inserts } }, true);
      this.state.focus = "notes";
      if (statement.as !== undefined && statement.frame !== undefined) {
        this.frame(statement.frame).set(statement.as, wasArray ? created : (created[0] ?? ""));
      }
      return;
    }
    const inserts: TransactionEventInsert[] = ids.map((id) => {
      const indexed = this.state.index.event(id);
      if (!indexed) {
        throw new RuntimeRefusal(`Event ${id} was not found`, undefined, "targetNotFound");
      }
      const targetEventType = overrideEventType ?? indexed.eventType;
      const isExtendedTarget = (EXTENDED_TYPES as readonly string[]).includes(targetEventType);
      const targetLayer: number | "extended" =
        overrideLayer !== undefined
          ? overrideLayer
          : isExtendedTarget
            ? "extended"
            : indexed.layer >= 0
              ? indexed.layer
              : 0;
      const cloned = structuredClone(indexed.event) as Record<string, unknown>;
      delete cloned.id;
      for (const field of rawFields) {
        cloned[field.key] = coerceField(
          "events",
          field.key,
          cloned[field.key],
          field.value,
          targetEventType,
        );
      }
      return {
        ...(targetLineFromOverride ??
          (indexed.lineId ? { lineId: indexed.lineId } : { lineIndex: indexed.lineIndex })),
        eventType: targetEventType,
        layer: targetLayer,
        event: cloned as TransactionEventInsert["event"],
      };
    });
    const created = this.transaction({ events: { insert: inserts } }, true);
    this.state.focus = "events";
    if (statement.as !== undefined && statement.frame !== undefined) {
      this.frame(statement.frame).set(statement.as, wasArray ? created : (created[0] ?? ""));
    }
  }

  /** Mutate the detached plan's active selection set; applied to the session on commit. */
  private batchEdit(statement: Extract<IrStatement, { op: "batchEdit" }>): void {
    if (this.state.readOnly) {
      throw new RuntimeRefusal("Editor is read-only", undefined, "readOnly");
    }
    const target = this.resolveBatchTarget(this.value(statement.target), statement.kind, false);
    const snapshot = this.batchSelectionSnapshot(new Set(target.ids));
    const result = previewMultiEdit(snapshot, target.kind, {
      ...structuredClone(statement.recipe),
      seed: freshRandomSeed(),
    });
    this.applyBatchResult(result);
  }

  /** Execute one structured event-clone recipe with the same planner as the panel. */
  private cloneEvents(statement: Extract<IrStatement, { op: "cloneEvents" }>): void {
    if (this.state.readOnly) {
      throw new RuntimeRefusal("Editor is read-only", undefined, "readOnly");
    }
    const target = this.resolveBatchTarget(this.value(statement.target), statement.kind, true);
    const result = previewEventClone(
      this.batchSelectionSnapshot(new Set(target.ids)),
      structuredClone(statement.recipe) as CloneParameters,
      statement.recipe.division,
      freshRandomSeed(),
    ).result;
    this.applyBatchResult(result);
  }

  /** Resolve a batch target expression and infer one homogeneous chart-object family. */
  private resolveBatchTarget(
    raw: unknown,
    staticKind: "notes" | "events" | undefined,
    eventsOnly: boolean,
  ): { readonly ids: readonly ChartObjectId[]; readonly kind: "notes" | "events" } {
    const items = Array.isArray(raw) ? raw : [raw];
    const ids = items.filter((item): item is ChartObjectId => isChartObjectId(item));
    if (ids.length !== items.length) {
      throw new RuntimeRefusal(
        "Batch target must resolve to chart object ids or an array of chart object ids",
        undefined,
        "targetTypeMismatch",
      );
    }
    const kinds = new Set<"notes" | "events">();
    for (const id of ids) {
      if (this.state.index.note(id) !== undefined) {
        kinds.add("notes");
      } else if (this.state.index.event(id) !== undefined) {
        kinds.add("events");
      } else {
        throw new RuntimeRefusal(
          `Batch target id "${id}" does not exist`,
          undefined,
          "targetNotFound",
        );
      }
    }
    const actualKind = [...kinds][0];
    const kind = staticKind ?? actualKind;
    if (
      !kind ||
      kinds.size > 1 ||
      (staticKind !== undefined && actualKind !== undefined && staticKind !== actualKind) ||
      (eventsOnly && kind !== "events")
    ) {
      throw new RuntimeRefusal(
        eventsOnly
          ? "Clone target must resolve to events"
          : "Batch target must resolve to notes or events of one family",
        undefined,
        "targetTypeMismatch",
      );
    }
    return { ids, kind };
  }

  /** Validate `batchEdit` / `cloneEvents` mutations against `validateTransaction` and hard bounds. */
  private validateBatchPolicy(beforeChart: Chart, afterChart: Chart): void {
    const MAX_BATCH_OPERATIONS = 20_000;
    const noteInserts: TransactionNoteInsert[] = [];
    const noteUpdates: { readonly id: ChartObjectId; readonly patch: Record<string, unknown> }[] =
      [];
    const noteDeletes: ChartObjectId[] = [];
    const eventInserts: TransactionEventInsert[] = [];
    const eventUpdates: { readonly id: ChartObjectId; readonly patch: Record<string, unknown> }[] =
      [];
    const eventDeletes: ChartObjectId[] = [];

    const diffFields = (
      before: Record<string, unknown>,
      after: Record<string, unknown>,
    ): Record<string, unknown> => {
      const patch: Record<string, unknown> = {};
      const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
      for (const key of keys) {
        if (key === "id") {
          continue;
        }
        if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
          patch[key] = after[key];
        }
      }
      return patch;
    };

    const beforeLines = beforeChart.judgeLineList ?? [];
    const afterLines = afterChart.judgeLineList ?? [];
    const lineCount = Math.max(beforeLines.length, afterLines.length);
    for (let lineIndex = 0; lineIndex < lineCount; lineIndex += 1) {
      const beforeLine = beforeLines[lineIndex];
      const afterLine = afterLines[lineIndex];
      if (beforeLine === afterLine) {
        continue;
      }
      if (beforeLine?.notes !== afterLine?.notes) {
        const beforeNotes = new Map<ChartObjectId, Record<string, unknown>>();
        for (const note of beforeLine?.notes ?? []) {
          if (isChartObjectId(note.id)) {
            beforeNotes.set(note.id, note as unknown as Record<string, unknown>);
          }
        }
        const afterNotes = new Map<ChartObjectId, Record<string, unknown>>();
        for (const note of afterLine?.notes ?? []) {
          if (isChartObjectId(note.id)) {
            afterNotes.set(note.id, note as unknown as Record<string, unknown>);
          }
        }
        for (const [id, note] of afterNotes) {
          const prev = beforeNotes.get(id);
          if (!prev) {
            noteInserts.push({ lineIndex, note: note as unknown as TransactionNoteInsert["note"] });
          } else if (prev !== note) {
            const patch = diffFields(prev, note);
            if (Object.keys(patch).length > 0) {
              noteUpdates.push({ id, patch });
            }
          }
        }
        for (const id of beforeNotes.keys()) {
          if (!afterNotes.has(id)) {
            noteDeletes.push(id);
          }
        }
      }

      const layerCount = Math.max(
        beforeLine?.eventLayers?.length ?? 0,
        afterLine?.eventLayers?.length ?? 0,
      );
      const layersToDiff: readonly (readonly [
        number | "extended",
        MutableEventLayer | null | undefined,
        MutableEventLayer | null | undefined,
      ])[] = [
        ...Array.from(
          { length: layerCount },
          (_unused, layerIndex) =>
            [
              layerIndex,
              beforeLine?.eventLayers?.[layerIndex] as MutableEventLayer | null | undefined,
              afterLine?.eventLayers?.[layerIndex] as MutableEventLayer | null | undefined,
            ] as const,
        ),
        [
          "extended",
          beforeLine?.extended as MutableEventLayer | undefined,
          afterLine?.extended as MutableEventLayer | undefined,
        ] as const,
      ];
      for (const [layer, beforeLayer, afterLayer] of layersToDiff) {
        if (beforeLayer === afterLayer) {
          continue;
        }
        for (const eventType of EVENT_TRACKS) {
          const beforeTrack = beforeLayer?.[eventType];
          const afterTrack = afterLayer?.[eventType];
          if (beforeTrack === afterTrack) {
            continue;
          }
          const beforeEvents = new Map<ChartObjectId, Record<string, unknown>>();
          for (const event of beforeTrack ?? []) {
            if (isChartObjectId(event.id)) {
              beforeEvents.set(event.id, event as unknown as Record<string, unknown>);
            }
          }
          const afterEvents = new Map<ChartObjectId, Record<string, unknown>>();
          for (const event of afterTrack ?? []) {
            if (isChartObjectId(event.id)) {
              afterEvents.set(event.id, event as unknown as Record<string, unknown>);
            }
          }
          for (const [id, event] of afterEvents) {
            const prev = beforeEvents.get(id);
            if (!prev) {
              eventInserts.push({
                lineIndex,
                eventType,
                layer,
                event: event as unknown as TransactionEventInsert["event"],
              });
            } else if (prev !== event) {
              const patch = diffFields(prev, event);
              if (Object.keys(patch).length > 0) {
                eventUpdates.push({ id, patch });
              }
            }
          }
          for (const id of beforeEvents.keys()) {
            if (!afterEvents.has(id)) {
              eventDeletes.push(id);
            }
          }
        }
      }
    }

    const totalOps =
      noteInserts.length +
      noteUpdates.length +
      noteDeletes.length +
      eventInserts.length +
      eventUpdates.length +
      eventDeletes.length;
    if (totalOps > MAX_BATCH_OPERATIONS) {
      throw new RuntimeRefusal(
        `Batch script operation exceeds limit of ${MAX_BATCH_OPERATIONS} items`,
      );
    }
    if (!this.validateTransaction || totalOps === 0) {
      return;
    }
    const policyRequest: ChartTransactionRequest = {
      ...(noteInserts.length || noteUpdates.length || noteDeletes.length
        ? {
            notes: {
              ...(noteInserts.length ? { insert: noteInserts } : {}),
              ...(noteUpdates.length ? { update: noteUpdates } : {}),
              ...(noteDeletes.length ? { delete: noteDeletes } : {}),
            },
          }
        : {}),
      ...(eventInserts.length || eventUpdates.length || eventDeletes.length
        ? {
            events: {
              ...(eventInserts.length ? { insert: eventInserts } : {}),
              ...(eventUpdates.length ? { update: eventUpdates } : {}),
              ...(eventDeletes.length ? { delete: eventDeletes } : {}),
            },
          }
        : {}),
    };
    const policyIssues = this.validateTransaction(policyRequest, beforeChart);
    if (policyIssues.length > 0) {
      throw new RuntimeRefusal(issueReason(policyIssues[0]), policyIssues);
    }
  }

  /** Apply a planner result to the detached runtime chart and selection state. */
  private applyBatchResult(result: ReturnType<typeof previewMultiEdit>): void {
    normalizeChartObjectIds(result.chart);
    if (result.changes.length === 0) {
      return;
    }
    this.validateBatchPolicy(this.state.chart, result.chart);
    const beforeIds = new Set(this.state.index.usedIds);
    this.state.chart = result.chart;
    this.state.index.rebuild(result.chart);
    this.state.mutated = true;
    for (const change of result.changes) {
      const afterId = change.after.id;
      if (isChartObjectId(afterId)) {
        this.state.affectedObjectIds.add(afterId);
        this.state.changedObjectIds.add(afterId);
      }
      if (!change.copy && isChartObjectId(change.before.id)) {
        this.state.affectedObjectIds.add(change.before.id);
        this.state.changedObjectIds.add(change.before.id);
      }
    }
    for (const id of this.state.index.usedIds) {
      if (!beforeIds.has(id)) {
        this.state.createdObjectIds.add(id);
      }
    }
    const selected = new Set<ChartObjectId>();
    const noteLines = new Map<number, Set<number>>();
    for (const [lineIndex, values] of result.multiLineSelection ?? []) {
      noteLines.set(lineIndex, new Set(values));
    }
    if (result.selection.size > 0) {
      const set = noteLines.get(result.lineIndex) ?? new Set<number>();
      for (const index of result.selection) {
        set.add(index);
      }
      noteLines.set(result.lineIndex, set);
    }
    for (const [lineIndex, indices] of noteLines) {
      const notes = result.chart.judgeLineList?.[lineIndex]?.notes ?? [];
      for (const index of indices) {
        const id = notes[index]?.id;
        if (isChartObjectId(id)) {
          selected.add(id);
        }
      }
    }
    const collectEvents = (lineIndex: number, layerIndex: number, keys: Iterable<string>) => {
      const line = result.chart.judgeLineList?.[lineIndex];
      for (const key of keys) {
        const parsed = parseEventKey(String(key));
        if (!parsed) {
          continue;
        }
        const container = layerIndex < 0 ? line?.extended : line?.eventLayers?.[layerIndex];
        const events = (
          container as Record<string, readonly JudgeLineEvent[] | undefined> | undefined
        )?.[parsed.type];
        const id = events?.[parsed.index]?.id;
        if (isChartObjectId(id)) {
          selected.add(id);
        }
      }
    };
    const eventLines = new Map<number, Set<string>>();
    for (const [lineIndex, values] of result.multiEventSelection ?? []) {
      eventLines.set(lineIndex, new Set(values));
    }
    if (result.eventSelection.size > 0) {
      const set = eventLines.get(result.lineIndex) ?? new Set<string>();
      for (const key of result.eventSelection) {
        set.add(key);
      }
      eventLines.set(result.lineIndex, set);
    }
    for (const [lineIndex, keys] of eventLines) {
      collectEvents(lineIndex, result.eventLayer, keys);
    }
    this.state.currentObjectIds = selected;
    this.state.focus = result.focus;
    this.state.lineIndex = result.lineIndex;
    this.state.eventLayer = result.eventLayer;
    this.state.selectionChanged = true;
  }

  /** Build the same captured selection shape the batch planners receive from the editor panel. */
  private batchSelectionSnapshot(selected = this.state.currentObjectIds): SelectionSnapshot {
    const notes: SelectionSnapshot["notes"] = [];
    const events: SelectionSnapshot["events"] = [];
    for (const [lineIndex, line] of (this.state.chart.judgeLineList ?? []).entries()) {
      for (const [index, note] of (line.notes ?? []).entries()) {
        if (isChartObjectId(note.id) && selected.has(note.id)) {
          notes.push({ lineIndex, index, note });
        }
      }
      const layers: readonly (readonly [number, Record<string, unknown> | undefined])[] = [
        ...(line.eventLayers ?? []).map(
          (layer, layerIndex) => [layerIndex, layer as Record<string, unknown>] as const,
        ),
        [-1, line.extended as Record<string, unknown> | undefined] as const,
      ];
      for (const [, layer] of layers) {
        if (!layer) {
          continue;
        }
        for (const [type, list] of Object.entries(layer)) {
          if (!Array.isArray(list)) {
            continue;
          }
          for (const [index, event] of list.entries()) {
            if (isRecord(event) && isChartObjectId(event.id) && selected.has(event.id)) {
              events.push({ lineIndex, type, index, event: event as JudgeLineEvent });
            }
          }
        }
      }
    }
    return {
      chart: this.state.chart,
      lineIndex: this.state.lineIndex,
      eventLayer: this.state.eventLayer,
      focus: this.state.focus,
      notes,
      events,
    };
  }

  /** Mutate the detached plan's active selection set; applied to the session on commit. */
  private selectObjects(statement: Extract<IrStatement, { op: "setSelection" }>): void {
    if (statement.mode === "clear") {
      if (statement.object === undefined) {
        this.state.currentObjectIds.clear();
      } else {
        const familyIds = new Set(this.state.index.ids(statement.object));
        for (const id of [...this.state.currentObjectIds]) {
          if (familyIds.has(id)) {
            this.state.currentObjectIds.delete(id);
          }
        }
      }
      this.state.selectionChanged = true;
      return;
    }
    const raw = statement.target ? this.value(statement.target) : [];
    const items = Array.isArray(raw) ? raw : [raw];
    const resolved: ChartObjectId[] = [];
    for (const item of items) {
      if (statement.object === "lines" && typeof item === "number" && Number.isInteger(item)) {
        const line = this.state.index.lineAt(item);
        if (line) {
          resolved.push(line.id);
        }
        continue;
      }
      if (isChartObjectId(item) && this.state.index.hasId(item)) {
        resolved.push(item);
      }
    }
    if (statement.mode === "set") {
      this.state.currentObjectIds = new Set(resolved);
    } else if (statement.mode === "add") {
      for (const id of resolved) {
        this.state.currentObjectIds.add(id);
      }
    } else if (statement.mode === "remove") {
      for (const id of resolved) {
        this.state.currentObjectIds.delete(id);
      }
    }
    this.state.selectionChanged = true;
    const hasNotes = resolved.some((id) => this.state.index.note(id) !== undefined);
    const hasEvents = resolved.some((id) => this.state.index.event(id) !== undefined);
    if (hasNotes && !hasEvents) {
      this.state.focus = "notes";
    } else if (hasEvents && !hasNotes) {
      this.state.focus = "events";
    }
  }

  /** Switch the plan's active judge line by index, UUID, or line name; applied on commit. */
  private switchLine(statement: Extract<IrStatement, { op: "switchLine" }>): void {
    const raw = this.value(statement.target);
    const resolved = this.resolveLineEntry(raw);
    this.state.lineIndex = resolved.index;
    this.state.activeLineChanged = true;
  }

  /** Add, update, upsert, or remove a BPM entry in `chart.BPMList` via the timing transaction. */
  private setBpm(statement: Extract<IrStatement, { op: "setBpm" }>): void {
    const targetBeat = this.coerceNonNegativeBeat(this.value(statement.startTime), "startTime");
    const current = (this.state.chart.BPMList ?? []).map((entry) => structuredClone(entry));
    const matchIndex = current.findIndex(
      (entry) => compareBeats(entry.startTime, targetBeat) === 0,
    );
    if (statement.action === "remove") {
      if (matchIndex < 0) {
        throw new RuntimeRefusal(
          `BPM entry at beat ${formatScriptValue(targetBeat)} was not found`,
          undefined,
          "targetNotFound",
        );
      }
      if (current.length <= 1) {
        throw new RuntimeRefusal("Chart must retain at least one BPM entry");
      }
      current.splice(matchIndex, 1);
      this.transaction({ timing: { bpmList: current } }, false);
      return;
    }
    const rawBpm = statement.bpm ? Number(this.value(statement.bpm)) : Number.NaN;
    if (!Number.isFinite(rawBpm) || rawBpm <= 0) {
      throw new RuntimeRefusal("BPM value must be a positive finite number");
    }
    if (statement.action === "update") {
      if (matchIndex < 0) {
        throw new RuntimeRefusal(
          `BPM entry at beat ${formatScriptValue(targetBeat)} was not found`,
          undefined,
          "targetNotFound",
        );
      }
      current[matchIndex] = { ...current[matchIndex], bpm: rawBpm, startTime: targetBeat };
    } else if (matchIndex >= 0) {
      current[matchIndex] = { ...current[matchIndex], bpm: rawBpm, startTime: targetBeat };
    } else {
      current.push({ startTime: targetBeat, bpm: rawBpm });
    }
    this.transaction({ timing: { bpmList: current } }, false);
  }

  /** Create a judge-line group and/or assign lines through the transaction kernel. */
  private lineGroup(statement: Extract<IrStatement, { op: "lineGroup" }>): void {
    const rawGroup = this.value(statement.group);
    const normalizeGroupName = (value: unknown): string =>
      String(value ?? "")
        .replace(/[，,()（）]/gu, "")
        .trim();
    if (statement.action === "create") {
      this.transaction({ lineGroups: { create: [{ name: String(rawGroup ?? "") }] } }, false);
      return;
    }
    const rawLines = statement.lines ? this.value(statement.lines) : [];
    const items = Array.isArray(rawLines) ? rawLines : [rawLines];
    const lineIds: ChartObjectId[] = [];
    const seenLineIds = new Set<ChartObjectId>();
    for (const item of items) {
      let resolvedId: ChartObjectId;
      if (typeof item === "number" && Number.isInteger(item)) {
        const entry = this.state.index.lineAt(item);
        if (!entry) {
          throw new RuntimeRefusal(
            `Judge line index ${item} does not exist`,
            undefined,
            "targetNotFound",
          );
        }
        resolvedId = entry.id;
      } else if (isChartObjectId(item)) {
        resolvedId = item;
      } else {
        throw new RuntimeRefusal(
          `Invalid judge line target for lineGroup: ${String(item)}`,
          undefined,
          "invalidHandle",
        );
      }
      if (!seenLineIds.has(resolvedId)) {
        seenLineIds.add(resolvedId);
        lineIds.push(resolvedId);
      }
    }
    if (statement.action === "assign") {
      if (lineIds.length === 0) {
        return;
      }
      const groupTarget =
        typeof rawGroup === "number" && Number.isInteger(rawGroup)
          ? rawGroup
          : normalizeGroupName(rawGroup);
      this.transaction(
        {
          lineGroups: {
            assign: [{ group: groupTarget, lineIds }],
          },
        },
        false,
      );
      return;
    }
    const name = normalizeGroupName(rawGroup);
    const existing = this.state.chart.judgeLineGroup ?? [""];
    const alreadyExists = existing.some(
      (entry) =>
        String(entry ?? "")
          .trim()
          .toLocaleLowerCase() === name.toLocaleLowerCase(),
    );
    if (lineIds.length === 0) {
      if (!alreadyExists) {
        this.transaction({ lineGroups: { create: [{ name }] } }, false);
      }
      return;
    }
    this.transaction(
      {
        lineGroups: {
          ...(alreadyExists ? {} : { create: [{ name }] }),
          assign: [{ group: name, lineIds }],
        },
      },
      false,
    );
  }

  /** Create, update, or delete timeline markers on the detached chart root via transactions. */
  private marker(statement: Extract<IrStatement, { op: "marker" }>): void {
    if (this.state.readOnly) {
      throw new RuntimeRefusal("Editor is read-only", undefined, "readOnly");
    }
    const current = readTimelineMarkers(this.state.chart);
    if (statement.action === "create") {
      const rawBeat = statement.beat ? this.value(statement.beat) : Number.NaN;
      const beat = isBeat(rawBeat) ? beatValue(rawBeat) : Number(rawBeat);
      if (!Number.isFinite(beat) || beat < 0) {
        throw new RuntimeRefusal("Marker beat must be a non-negative finite number");
      }
      const name = String(statement.name ? this.value(statement.name) : "").trim();
      if (!name) {
        throw new RuntimeRefusal("Marker name must be non-empty");
      }
      const rawColor = statement.color ? this.value(statement.color) : undefined;
      const color = rawColor === undefined ? undefined : normalizeMarkerColor(rawColor);
      if (rawColor !== undefined && rawColor !== "" && !color) {
        throw new RuntimeRefusal("Marker color must use #rrggbb");
      }
      const explicitId = statement.id ? String(this.value(statement.id)).trim() : "";
      const existingIds = new Set(current.map((entry) => entry.id));
      let id = explicitId || createTimelineMarkerId();
      while (existingIds.has(id)) {
        id = createTimelineMarkerId();
      }
      this.transaction(
        {
          markers: {
            insert: [
              {
                marker: {
                  id,
                  beat,
                  name,
                  ...(color ? { color } : {}),
                },
              },
            ],
          },
        },
        false,
      );
      this.state.affectedObjectIds.add(id as ChartObjectId);
      this.state.changedObjectIds.add(id as ChartObjectId);
      if (statement.as !== undefined && statement.frame !== undefined) {
        this.frame(statement.frame).set(statement.as, id);
      }
      return;
    }
    const id = String(statement.id ? this.value(statement.id) : "").trim();
    if (!id || !current.some((entry) => entry.id === id)) {
      throw new RuntimeRefusal(
        `Timeline marker "${id}" was not found`,
        undefined,
        "targetNotFound",
      );
    }
    if (statement.action === "delete") {
      this.transaction({ markers: { delete: [id] } }, false);
      this.state.affectedObjectIds.add(id as ChartObjectId);
      this.state.changedObjectIds.delete(id as ChartObjectId);
      return;
    }
    const patch: TimelineMarkerPatch = {};
    if (statement.beat !== undefined) {
      const rawBeat = this.value(statement.beat);
      const beat = isBeat(rawBeat) ? beatValue(rawBeat) : Number(rawBeat);
      if (!Number.isFinite(beat) || beat < 0) {
        throw new RuntimeRefusal("Marker beat must be a non-negative finite number");
      }
      patch.beat = beat;
    }
    if (statement.name !== undefined) {
      const name = String(this.value(statement.name) ?? "").trim();
      if (!name) {
        throw new RuntimeRefusal("Marker name must be non-empty");
      }
      patch.name = name;
    }
    if (statement.color !== undefined) {
      const rawColor = this.value(statement.color);
      if (rawColor === "" || rawColor === null) {
        patch.color = "";
      } else {
        const color = normalizeMarkerColor(rawColor);
        if (!color) {
          throw new RuntimeRefusal("Marker color must use #rrggbb");
        }
        patch.color = color;
      }
    }
    this.transaction({ markers: { update: [{ id, patch }] } }, false);
    this.state.affectedObjectIds.add(id as ChartObjectId);
    this.state.changedObjectIds.add(id as ChartObjectId);
  }

  /** Create, update, or delete root `shaderEvents` or `effects` entries via transactions. */
  private shaderEffect(statement: Extract<IrStatement, { op: "shaderEvent" | "effect" }>): void {
    if (this.state.readOnly) {
      throw new RuntimeRefusal("Editor is read-only", undefined, "readOnly");
    }
    const primaryKey = statement.op === "shaderEvent" ? "shaderEvents" : "effects";
    const resolveShaderFields = (rawShader: unknown): Record<string, unknown> => {
      const name = String(rawShader ?? "").trim();
      if (!name) {
        throw new RuntimeRefusal("Shader name must be non-empty");
      }
      if (!builtinShaderReference(name) && shaderAssetPath(name)) {
        return { shader: name };
      }
      const typed = shaderTypeFields(shaderIdentity({ shader: name }));
      return { shader: typed.shader, ...(typed.clone ? { clone: true } : {}) };
    };
    const evaluateVars = (): Record<string, unknown> | undefined => {
      if (!statement.vars.length) {
        return undefined;
      }
      const vars: Record<string, unknown> = {};
      for (const entry of statement.vars) {
        if (isUnsafePropertyKey(entry.field)) {
          throw new RuntimeRefusal(`Unsafe shader variable name "${entry.field}" is not allowed`);
        }
        vars[entry.field] = structuredClone(this.value(entry.value));
      }
      return vars;
    };

    if (statement.action === "create") {
      const shaderFields = resolveShaderFields(
        statement.shader ? this.value(statement.shader) : "",
      );
      const startBeat = this.coerceNonNegativeBeat(
        statement.startTime ? this.value(statement.startTime) : [0, 0, 1],
        "startTime",
      );
      const endBeat = this.coerceNonNegativeBeat(
        statement.endTime ? this.value(statement.endTime) : startBeat,
        "endTime",
      );
      if (compareBeats(endBeat, startBeat) < 0) {
        throw new RuntimeRefusal("Shader event endTime must not precede startTime");
      }
      let lineIndex: number;
      if (statement.line === undefined) {
        const lineCount = this.state.chart.judgeLineList?.length ?? 0;
        if (lineCount === 0) {
          throw new RuntimeRefusal(
            "Chart has no judge lines for shader event",
            undefined,
            "targetNotFound",
          );
        }
        lineIndex = Math.min(Math.max(0, this.state.lineIndex), lineCount - 1);
      } else {
        lineIndex = this.resolveLineEntry(this.value(statement.line)).index;
      }
      const global =
        statement.global === undefined ? undefined : Boolean(this.value(statement.global));
      const order = statement.order === undefined ? undefined : Number(this.value(statement.order));
      if (order !== undefined && !Number.isFinite(order)) {
        throw new RuntimeRefusal("Shader event order must be a finite number");
      }
      const vars = evaluateVars();
      const id = createChartObjectId();
      const entry: Record<string, unknown> & { readonly id: ChartObjectId } = {
        id,
        ...shaderFields,
        line: lineIndex,
        start: startBeat,
        end: endBeat,
        ...(global === undefined ? {} : { global }),
        ...(order === undefined ? {} : { order }),
        ...(vars ? { vars } : {}),
      };
      this.transaction(
        primaryKey === "shaderEvents"
          ? { shaderEvents: { insert: [{ event: entry }] } }
          : { effects: { insert: [{ effect: entry }] } },
        false,
      );
      this.state.createdObjectIds.add(id);
      if (statement.as !== undefined && statement.frame !== undefined) {
        this.frame(statement.frame).set(statement.as, id);
      }
      return;
    }

    const id = String(statement.id ? this.value(statement.id) : "").trim();
    if (!id) {
      throw new RuntimeRefusal("Shader event id is required", undefined, "invalidHandle");
    }
    const containerOrder: readonly ("shaderEvents" | "effects" | "metaEffects")[] =
      primaryKey === "shaderEvents"
        ? ["shaderEvents", "effects", "metaEffects"]
        : ["effects", "shaderEvents", "metaEffects"];
    let foundContainer: "shaderEvents" | "effects" | "metaEffects" | undefined;
    let currentEntry: Record<string, unknown> | undefined;
    for (const container of containerOrder) {
      const candidate =
        container === "metaEffects" ? this.state.chart.META?.effects : this.state.chart[container];
      if (!Array.isArray(candidate)) {
        continue;
      }
      const match = candidate.find((item) => isRecord(item) && item.id === id);
      if (match) {
        foundContainer = container;
        currentEntry = match as Record<string, unknown>;
        break;
      }
    }
    if (!foundContainer || !currentEntry) {
      throw new RuntimeRefusal(`Shader effect "${id}" was not found`, undefined, "targetNotFound");
    }
    const txSection = foundContainer === "shaderEvents" ? "shaderEvents" : "effects";
    if (statement.action === "delete") {
      this.transaction({ [txSection]: { delete: [id as ChartObjectId] } }, false);
      this.state.changedObjectIds.delete(id as ChartObjectId);
      return;
    }
    const patch: Record<string, unknown> = {};
    if (statement.shader !== undefined) {
      const resolved = resolveShaderFields(this.value(statement.shader));
      Object.assign(patch, resolved);
      if (!("clone" in resolved) && "clone" in currentEntry) {
        patch.clone = undefined;
      }
    }
    if (statement.line !== undefined) {
      patch.line = this.resolveLineEntry(this.value(statement.line)).index;
    }
    if (statement.startTime !== undefined) {
      const startBeat = this.coerceNonNegativeBeat(this.value(statement.startTime), "startTime");
      patch.start = startBeat;
      if ("startTime" in currentEntry) {
        patch.startTime = startBeat;
      }
    }
    if (statement.endTime !== undefined) {
      const endBeat = this.coerceNonNegativeBeat(this.value(statement.endTime), "endTime");
      patch.end = endBeat;
      if ("endTime" in currentEntry) {
        patch.endTime = endBeat;
      }
    }
    if (statement.startTime !== undefined || statement.endTime !== undefined) {
      const rawStart =
        patch.startTime ?? patch.start ?? currentEntry.startTime ?? currentEntry.start;
      const rawEnd = patch.endTime ?? patch.end ?? currentEntry.endTime ?? currentEntry.end;
      const effectiveStart = this.coerceNonNegativeBeat(rawStart ?? [0, 0, 1], "startTime");
      const effectiveEnd = this.coerceNonNegativeBeat(rawEnd ?? effectiveStart, "endTime");
      if (compareBeats(effectiveEnd, effectiveStart) < 0) {
        throw new RuntimeRefusal("Shader event endTime must not precede startTime");
      }
    }
    if (statement.global !== undefined) {
      patch.global = Boolean(this.value(statement.global));
    }
    if (statement.order !== undefined) {
      const order = Number(this.value(statement.order));
      if (!Number.isFinite(order)) {
        throw new RuntimeRefusal("Shader event order must be a finite number");
      }
      patch.order = order;
    }
    const vars = evaluateVars();
    if (vars) {
      patch.vars = {
        ...(isRecord(currentEntry.vars) ? currentEntry.vars : {}),
        ...vars,
      };
    }
    this.transaction({ [txSection]: { update: [{ id: id as ChartObjectId, patch }] } }, false);
  }

  /** Resolve one native noise area by UUID, `#index` shorthand, or 0-based index. */
  private resolveBlockAreaEntry(raw: unknown): {
    readonly area: BlockArea;
    readonly index: number;
    readonly id?: ChartObjectId;
  } {
    const areas = this.state.chart.blockAreaList ?? [];
    if (typeof raw === "number") {
      if (!Number.isSafeInteger(raw) || raw < 0 || raw >= areas.length) {
        throw new RuntimeRefusal(
          `Noise area index ${raw} was not found`,
          undefined,
          "targetNotFound",
        );
      }
      const area = areas[raw];
      return { area, index: raw, ...(isChartObjectId(area.id) ? { id: area.id } : {}) };
    }
    const text = String(raw ?? "").trim();
    if (!text) {
      throw new RuntimeRefusal("Noise area target is required", undefined, "targetNotFound");
    }
    const byId = areas.findIndex((candidate) => candidate.id === text);
    if (byId >= 0) {
      const area = areas[byId];
      return { area, index: byId, ...(isChartObjectId(area.id) ? { id: area.id } : {}) };
    }
    const match = /^#?(\d+)$/.exec(text);
    if (match) {
      const index = Number(match[1]);
      if (index >= 0 && index < areas.length) {
        const area = areas[index];
        return { area, index, ...(isChartObjectId(area.id) ? { id: area.id } : {}) };
      }
    }
    throw new RuntimeRefusal(`Noise area "${text}" was not found`, undefined, "targetNotFound");
  }

  /** Build a native `BlockArea` baked from one judge line's world trajectory (zero `_reduxNoiseLine`). */
  private bakeBlockAreaFromLine(options: {
    readonly id: ChartObjectId;
    readonly lineIndex: number;
    readonly startBeat: Beat;
    readonly endBeat: Beat;
    readonly width: number;
    readonly height: number;
    readonly name: string;
    readonly color?: unknown;
    readonly isInvert: boolean;
    readonly followRotation: boolean;
    readonly sampleDivision: number;
  }): BlockArea {
    const tempo = new TempoMap(
      this.state.chart.BPMList?.length
        ? this.state.chart.BPMList
        : [{ bpm: 120, startTime: [0, 0, 1] }],
    );
    const scene = new SceneRuntime();
    scene.compile(this.state.chart, tempo);
    const startVal = beatValue(options.startBeat);
    const endVal = beatValue(options.endBeat);
    const span = Math.max(0, endVal - startVal);
    const div = Math.max(4, Math.min(64, Math.round(options.sampleDivision)));
    const steps = span <= 0 ? 1 : Math.max(1, Math.min(2048, Math.ceil(span * div)));
    const moveXEvents: BlockAreaEvent[] = [];
    const moveYEvents: BlockAreaEvent[] = [];
    const rotateEvents: BlockAreaEvent[] = [];
    const makeLinear = (aBeat: Beat, bBeat: Beat, aVal: number, bVal: number): BlockAreaEvent => ({
      id: createChartObjectId(),
      startTime: [...aBeat],
      endTime: [...bBeat],
      start: aVal,
      end: bVal,
      easingType: 1,
      easingLeft: 0,
      easingRight: 1,
      bezier: 0,
      bezierPoints: [0, 0, 1, 1],
      linkgroup: 0,
    });
    const sampleAt = (stepIndex: number): { beat: Beat; x: number; y: number; rot: number } => {
      const beat: Beat =
        stepIndex === 0
          ? [...options.startBeat]
          : stepIndex === steps
            ? [...options.endBeat]
            : fromNumber(startVal + (span * stepIndex) / steps, 128);
      const state = scene.sample(tempo.seconds(beat))[options.lineIndex];
      const x = Number.isFinite(state?.x) ? state.x : 0;
      const y = Number.isFinite(state?.y) ? state.y : 0;
      const rot = Number.isFinite(state?.rotation) ? state.rotation : 0;
      return { beat, x, y, rot };
    };
    let previous = sampleAt(0);
    if (span <= 0) {
      moveXEvents.push(makeLinear(previous.beat, previous.beat, previous.x, previous.x));
      moveYEvents.push(makeLinear(previous.beat, previous.beat, previous.y, previous.y));
      rotateEvents.push(
        makeLinear(
          previous.beat,
          previous.beat,
          options.followRotation ? previous.rot : 0,
          options.followRotation ? previous.rot : 0,
        ),
      );
    } else {
      for (let step = 1; step <= steps; step += 1) {
        const next = sampleAt(step);
        moveXEvents.push(makeLinear(previous.beat, next.beat, previous.x, next.x));
        moveYEvents.push(makeLinear(previous.beat, next.beat, previous.y, next.y));
        if (options.followRotation) {
          rotateEvents.push(makeLinear(previous.beat, next.beat, previous.rot, next.rot));
        }
        previous = next;
      }
      if (!options.followRotation) {
        rotateEvents.push(makeLinear(options.startBeat, options.endBeat, 0, 0));
      }
    }
    const base = createDefaultBlockArea({
      id: options.id,
      name: options.name,
      color: options.color,
      isInvert: options.isInvert,
      width: options.width,
      height: options.height,
      appearTime: options.startBeat,
      disappearTime: options.endBeat,
      activeIntervals: [
        {
          startTime: [...options.startBeat],
          endTime: [...options.endBeat],
          readyFlash: DEFAULT_NOISE_READY_FLASH,
        },
      ],
    });
    return {
      ...base,
      moveXEvents,
      moveYEvents,
      rotateEvents,
    };
  }

  /** Execute `op: "blockArea"` (`create | update | delete | addInterval | setEvents`) strictly via `this.transaction`. */
  private blockArea(statement: Extract<IrStatement, { op: "blockArea" }>): void {
    if (this.state.readOnly) {
      throw new RuntimeRefusal("Editor is read-only", undefined, "readOnly");
    }
    const readFields = (): Map<string, unknown> => {
      const map = new Map<string, unknown>();
      for (const entry of statement.fields) {
        if (
          isUnsafePropertyKey(entry.field) ||
          entry.field === NOISE_LINE_FIELD ||
          entry.field === "isSubtract"
        ) {
          throw new RuntimeRefusal(`Unsupported blockArea field "${entry.field}"`);
        }
        map.set(entry.field, this.value(entry.value));
      }
      return map;
    };

    if (statement.action === "create") {
      const fields = readFields();
      const id = createChartObjectId();
      const name = String(fields.get("Name") ?? fields.get("name") ?? "");
      const rawColor = fields.get("color");
      if (rawColor !== undefined && rawColor !== "" && rawColor !== null) {
        if (blockAreaColor(rawColor) === null) {
          throw new RuntimeRefusal("Noise area color is invalid");
        }
      }
      const color =
        rawColor === undefined || rawColor === "" || rawColor === null ? undefined : rawColor;
      const isInvert = Boolean(fields.get("isInvert") ?? false);
      const rawWidth = fields.get("width");
      const rawHeight = fields.get("height");
      const width =
        rawWidth !== undefined && Number.isFinite(Number(rawWidth)) ? Number(rawWidth) : 300;
      const height =
        rawHeight !== undefined && Number.isFinite(Number(rawHeight)) ? Number(rawHeight) : 300;
      const rawCenterX = fields.get("centerX");
      const rawCenterY = fields.get("centerY");
      const centerX =
        rawCenterX !== undefined && Number.isFinite(Number(rawCenterX))
          ? Number(rawCenterX)
          : undefined;
      const centerY =
        rawCenterY !== undefined && Number.isFinite(Number(rawCenterY))
          ? Number(rawCenterY)
          : undefined;
      const appearTime = fields.has("appearTime")
        ? this.coerceNonNegativeBeat(fields.get("appearTime"), "appearTime")
        : statement.startTime !== undefined
          ? this.coerceNonNegativeBeat(this.value(statement.startTime), "startTime")
          : ([0, 0, 1] as Beat);
      const disappearTime = fields.has("disappearTime")
        ? this.coerceNonNegativeBeat(fields.get("disappearTime"), "disappearTime")
        : statement.endTime !== undefined
          ? this.coerceNonNegativeBeat(this.value(statement.endTime), "endTime")
          : undefined;
      if (disappearTime && compareBeats(disappearTime, appearTime) < 0) {
        throw new RuntimeRefusal("Noise area disappearTime must not precede appearTime");
      }

      let area: BlockArea;
      if (fields.has("fromLine")) {
        const lineEntry = this.resolveLineEntry(fields.get("fromLine"));
        const endBeat = disappearTime ?? ([beatValue(appearTime) + 16, 0, 1] as Beat);
        const followRotation = fields.has("followRotation")
          ? Boolean(fields.get("followRotation"))
          : true;
        const sampleDivision = fields.has("sampleDivision")
          ? Number(fields.get("sampleDivision"))
          : 16;
        area = this.bakeBlockAreaFromLine({
          id,
          lineIndex: lineEntry.index,
          startBeat: appearTime,
          endBeat,
          width,
          height,
          name: name || (lineEntry.line.Name ? `${lineEntry.line.Name} Noise` : ""),
          color,
          isInvert,
          followRotation,
          sampleDivision: Number.isFinite(sampleDivision) ? sampleDivision : 16,
        });
      } else {
        const rawBottomLeft = fields.get("bottomLeft");
        const rawTopRight = fields.get("topRight");
        area = createDefaultBlockArea({
          id,
          name,
          color,
          isInvert,
          width,
          height,
          centerX,
          centerY,
          appearTime,
          disappearTime,
          ...(isRecord(rawBottomLeft) &&
          typeof rawBottomLeft.x === "number" &&
          typeof rawBottomLeft.y === "number"
            ? { bottomLeft: { x: rawBottomLeft.x, y: rawBottomLeft.y } }
            : {}),
          ...(isRecord(rawTopRight) &&
          typeof rawTopRight.x === "number" &&
          typeof rawTopRight.y === "number"
            ? { topRight: { x: rawTopRight.x, y: rawTopRight.y } }
            : {}),
        });
      }
      this.transaction(
        {
          blockAreas: {
            insert: [{ area: area as BlockArea & { readonly id: ChartObjectId } }],
          },
        },
        false,
      );
      this.state.createdObjectIds.add(id);
      if (statement.as !== undefined && statement.frame !== undefined) {
        this.frame(statement.frame).set(statement.as, id);
      }
      return;
    }

    const located = this.resolveBlockAreaEntry(
      statement.target ? this.value(statement.target) : undefined,
    );
    const selector = located.id ? { id: located.id } : { index: located.index };

    if (statement.action === "delete") {
      this.transaction({ blockAreas: { delete: [located.id ?? located.index] } }, false);
      if (located.id) {
        this.state.changedObjectIds.delete(located.id);
      }
      return;
    }

    if (statement.action === "update") {
      const fields = readFields();
      const patch: Record<string, unknown> = {};
      if (fields.has("Name") || fields.has("name")) {
        patch.Name = String(fields.get("Name") ?? fields.get("name") ?? "");
      }
      if (fields.has("isInvert")) {
        patch.isInvert = Boolean(fields.get("isInvert"));
      }
      if (fields.has("color")) {
        const rawColor = fields.get("color");
        if (rawColor === "" || rawColor === null || rawColor === undefined) {
          patch.color = undefined;
        } else if (blockAreaColor(rawColor) === null) {
          throw new RuntimeRefusal("Noise area color is invalid");
        } else {
          patch.color = structuredClone(rawColor);
        }
      }
      if (fields.has("appearTime")) {
        patch.appearTime = this.coerceNonNegativeBeat(fields.get("appearTime"), "appearTime");
      }
      if (fields.has("disappearTime")) {
        patch.disappearTime = this.coerceNonNegativeBeat(
          fields.get("disappearTime"),
          "disappearTime",
        );
      }
      if (
        fields.has("width") ||
        fields.has("height") ||
        fields.has("centerX") ||
        fields.has("centerY")
      ) {
        const bounds = blockAreaBounds(located.area);
        const w = fields.has("width") ? Number(fields.get("width")) : bounds.right - bounds.left;
        const h = fields.has("height") ? Number(fields.get("height")) : bounds.top - bounds.bottom;
        const cx = fields.has("centerX") ? Number(fields.get("centerX")) : bounds.centerX;
        const cy = fields.has("centerY") ? Number(fields.get("centerY")) : bounds.centerY;
        if (
          !Number.isFinite(w) ||
          !Number.isFinite(h) ||
          !Number.isFinite(cx) ||
          !Number.isFinite(cy)
        ) {
          throw new RuntimeRefusal(
            "Noise area width, height, centerX, and centerY must be finite numbers",
          );
        }
        patch.bottomLeft = { x: cx - w / 2, y: cy - h / 2 };
        patch.topRight = { x: cx + w / 2, y: cy + h / 2 };
      }
      if (fields.has("bottomLeft")) {
        patch.bottomLeft = fields.get("bottomLeft");
      }
      if (fields.has("topRight")) {
        patch.topRight = fields.get("topRight");
      }
      this.transaction({ blockAreas: { update: [{ ...selector, patch }] } }, false);
      return;
    }

    if (statement.action === "addInterval") {
      const startBeat = this.coerceNonNegativeBeat(
        statement.startTime ? this.value(statement.startTime) : [0, 0, 1],
        "startTime",
      );
      const endBeat = this.coerceNonNegativeBeat(
        statement.endTime ? this.value(statement.endTime) : startBeat,
        "endTime",
      );
      if (compareBeats(endBeat, startBeat) < 0) {
        throw new RuntimeRefusal("Noise active interval endTime must not precede startTime");
      }
      let readyFlash: number | boolean | undefined;
      if (statement.readyFlashBeats !== undefined) {
        const rawLead = this.value(statement.readyFlashBeats);
        const leadBeat = isBeat(rawLead)
          ? (rawLead as Beat)
          : typeof rawLead === "number" && Number.isFinite(rawLead)
            ? rawLead <= 0
              ? ([0, 0, 1] as Beat)
              : fromNumber(rawLead, 128)
            : null;
        if (!leadBeat || compareBeats(leadBeat, [0, 0, 1]) < 0) {
          throw new RuntimeRefusal("readyFlashBeats must be a non-negative number or beat");
        }
        if (compareBeats(leadBeat, [0, 0, 1]) === 0) {
          readyFlash = false;
        } else {
          const tempo = new TempoMap(
            this.state.chart.BPMList?.length
              ? this.state.chart.BPMList
              : [{ bpm: 120, startTime: [0, 0, 1] }],
          );
          const seconds = readyFlashBeatToSeconds(tempo, startBeat, leadBeat);
          readyFlash = seconds > 0 ? seconds : false;
        }
      } else if (statement.readyFlash !== undefined) {
        const rawFlash = this.value(statement.readyFlash);
        if (typeof rawFlash === "boolean") {
          readyFlash = rawFlash;
        } else if (typeof rawFlash === "number" && Number.isFinite(rawFlash) && rawFlash >= 0) {
          readyFlash = rawFlash === 0 ? false : normalizeReadyFlashSeconds(rawFlash);
        } else {
          throw new RuntimeRefusal("readyFlash must be a boolean or non-negative number");
        }
      }
      const interval: BlockAreaInterval = {
        startTime: [...startBeat],
        endTime: [...endBeat],
        ...(readyFlash !== undefined ? { readyFlash } : {}),
      };
      const replace = statement.replace ? Boolean(this.value(statement.replace)) : false;
      const existingIntervals = Array.isArray(located.area.activeIntervals)
        ? located.area.activeIntervals
        : [];
      const nextIntervals = replace ? [interval] : [...existingIntervals, interval];
      nextIntervals.sort((left, right) => {
        const startOrder = compareBeats(left.startTime, right.startTime);
        return startOrder !== 0 ? startOrder : compareBeats(left.endTime, right.endTime);
      });
      const patch: Record<string, unknown> = { activeIntervals: nextIntervals };
      if (isBeat(located.area.appearTime) && compareBeats(startBeat, located.area.appearTime) < 0) {
        patch.appearTime = [...startBeat];
      }
      if (
        isBeat(located.area.disappearTime) &&
        beatValue(located.area.disappearTime) < 1_000_000 &&
        compareBeats(endBeat, located.area.disappearTime) > 0
      ) {
        patch.disappearTime = [...endBeat];
      }
      this.transaction(
        { blockAreas: { update: [{ ...selector, patch }] } },
        false,
        located.id && this.state.createdObjectIds.has(located.id) ? located.id : undefined,
      );
      return;
    }

    // action === "setEvents"
    const trackName = String(statement.track ? this.value(statement.track) : "");
    if (!(BLOCK_AREA_EVENT_TRACKS as readonly string[]).includes(trackName)) {
      throw new RuntimeRefusal(`Invalid noise-area track "${trackName}"`);
    }
    const track = trackName as BlockAreaEventTrackName;
    const startBeat = this.coerceNonNegativeBeat(
      statement.startTime ? this.value(statement.startTime) : [0, 0, 1],
      "startTime",
    );
    const endBeat = this.coerceNonNegativeBeat(
      statement.endTime ? this.value(statement.endTime) : startBeat,
      "endTime",
    );
    if (compareBeats(endBeat, startBeat) < 0) {
      throw new RuntimeRefusal("Noise event endTime must not precede startTime");
    }
    const startVal = Number(statement.startValue ? this.value(statement.startValue) : Number.NaN);
    const endVal = Number(statement.endValue ? this.value(statement.endValue) : Number.NaN);
    if (!Number.isFinite(startVal) || !Number.isFinite(endVal)) {
      throw new RuntimeRefusal("Noise event startValue and endValue must be finite numbers");
    }
    const rawEasing = statement.easingType ? Number(this.value(statement.easingType)) : 1;
    const easingType = Number.isInteger(rawEasing) ? rawEasing : 1;
    const rawMode = statement.mode ? String(this.value(statement.mode)) : "";
    const mode: BlockAreaTrackMergeMode =
      rawMode === "append" || rawMode === "replaceRange" || rawMode === "replaceTrack"
        ? rawMode
        : statement.replace && Boolean(this.value(statement.replace))
          ? "replaceTrack"
          : "replaceRange";
    const event: BlockAreaEvent = {
      id: createChartObjectId(),
      startTime: [...startBeat],
      endTime: [...endBeat],
      start: startVal,
      end: endVal,
      easingType,
      easingLeft: 0,
      easingRight: 1,
      bezier: 0,
      bezierPoints: [0, 0, 1, 1],
      linkgroup: 0,
    };
    const existingTrack = Array.isArray(located.area[track]) ? located.area[track] : [];
    const merged = mergeBlockAreaTrackEvents(existingTrack, [event], {
      mode,
      range: [startBeat, endBeat],
    });
    this.transaction(
      { blockAreas: { update: [{ ...selector, patch: { [track]: merged } }] } },
      false,
      located.id && this.state.createdObjectIds.has(located.id) ? located.id : undefined,
    );
  }

  /** Write a judge-line patch key, adapting `parentId`, UUID-valued `father`, and control curves. */
  private applyLinePatchField(patch: Record<string, unknown>, key: string, value: unknown): void {
    if (isUnsafePropertyKey(key)) {
      throw new RuntimeRefusal(`Unsafe judge line field "${key}" is not allowed`);
    }
    if (key === "parentId") {
      if (value === null || value === "" || value === -1) {
        patch.parentId = null;
        return;
      }
      if (typeof value === "number" && Number.isInteger(value) && value >= 0) {
        const targetLine = this.state.index.lineAt(value);
        if (!targetLine) {
          throw new RuntimeRefusal(
            `Judge line index ${value} does not exist`,
            undefined,
            "targetNotFound",
          );
        }
        patch.parentId = targetLine.id;
        return;
      }
      if (typeof value === "string" && isChartObjectId(value)) {
        patch.parentId = value;
        return;
      }
      throw new RuntimeRefusal(`Invalid parentId: ${String(value)}`, undefined, "invalidHandle");
    }
    if (key === "father") {
      if (typeof value === "string" && isChartObjectId(value)) {
        patch.parentId = value;
        return;
      }
      if (typeof value !== "number" || !Number.isInteger(value) || value < -1) {
        throw new RuntimeRefusal(`Invalid judge line father index: ${String(value)}`);
      }
      patch.father = value;
      return;
    }
    if (key === "zOrder" || key === "isCover") {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new RuntimeRefusal(`Judge line field ${key} must be a finite number`);
      }
      patch[key] = value;
      return;
    }
    if (key === "bpmfactor") {
      if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
        throw new RuntimeRefusal("Judge line field bpmfactor must be a positive finite number");
      }
      patch.bpmfactor = value;
      return;
    }
    if (key === "anchor") {
      if (
        !Array.isArray(value) ||
        value.length !== 2 ||
        typeof value[0] !== "number" ||
        !Number.isFinite(value[0]) ||
        typeof value[1] !== "number" ||
        !Number.isFinite(value[1])
      ) {
        throw new RuntimeRefusal("Judge line anchor must be a two-element finite number array");
      }
      patch.anchor = [value[0], value[1]];
      return;
    }
    if (
      key === "alphaControl" ||
      key === "posControl" ||
      key === "sizeControl" ||
      key === "skewControl" ||
      key === "yControl"
    ) {
      patch[key] = this.coerceControlCurve(key, value);
      return;
    }
    patch[key] = value;
  }

  /**
   * Coerce a control-curve write from `ControlPoint[]`, nested `[x, value, easing?][]`
   * tuples, flat `[x, value, easing, ...]` triples, or JSON text.
   *
   * Flat numeric arrays always use stride 3 (`[x, value, easing]`) so lengths that
   * are multiples of 6 have no pair-vs-triple ambiguity; callers that want omitted
   * easing pass nested `[x, value]` tuples or point objects.
   */
  private coerceControlCurve(
    field: "alphaControl" | "posControl" | "sizeControl" | "skewControl" | "yControl",
    raw: unknown,
  ): ControlPoint[] {
    const property =
      field === "alphaControl"
        ? "alpha"
        : field === "posControl"
          ? "pos"
          : field === "sizeControl"
            ? "size"
            : field === "skewControl"
              ? "skew"
              : "y";
    let parsed: unknown = raw;
    if (typeof parsed === "string") {
      try {
        parsed = JSON.parse(parsed);
      } catch {
        throw new RuntimeRefusal(`Invalid JSON control curve for ${field}`);
      }
    }
    if (!Array.isArray(parsed)) {
      throw new RuntimeRefusal(`Control curve ${field} must be an array`);
    }
    if (parsed.length === 0) {
      return [];
    }
    if (parsed.every((item) => typeof item === "number")) {
      const numbers = parsed as number[];
      if (!numbers.every(Number.isFinite)) {
        throw new RuntimeRefusal(`Numeric control curve ${field} must contain only finite numbers`);
      }
      if (numbers.length % 3 !== 0) {
        throw new RuntimeRefusal(
          `Flat numeric control curve ${field} must contain [x, value, easing] triples; use [[x, value], ...] tuples or point objects to omit easing`,
        );
      }
      const points: ControlPoint[] = [];
      for (let i = 0; i < numbers.length; i += 3) {
        points.push({
          x: numbers[i],
          [property]: numbers[i + 1],
          easing: numbers[i + 2],
        });
      }
      return points;
    }
    return parsed.map((entry, index) => {
      if (Array.isArray(entry)) {
        if (entry.length !== 2 && entry.length !== 3) {
          throw new RuntimeRefusal(
            `Control point tuple at ${field}[${index}] must be [x, value] or [x, value, easing]`,
          );
        }
        const x = Number(entry[0]);
        const val = Number(entry[1]);
        const easing = entry.length === 3 ? Number(entry[2]) : 1;
        if (
          typeof entry[0] !== "number" ||
          typeof entry[1] !== "number" ||
          (entry.length === 3 && typeof entry[2] !== "number") ||
          !Number.isFinite(x) ||
          !Number.isFinite(val) ||
          !Number.isFinite(easing)
        ) {
          throw new RuntimeRefusal(`Control point at ${field}[${index}] must use finite numbers`);
        }
        return { x, [property]: val, easing };
      }
      if (!isRecord(entry)) {
        throw new RuntimeRefusal(`Invalid control point at ${field}[${index}]`);
      }
      const rawValue = Object.hasOwn(entry, property)
        ? entry[property]
        : Object.hasOwn(entry, "value")
          ? entry.value
          : undefined;
      const x = Number(entry.x);
      const val = Number(rawValue);
      const easing = entry.easing === undefined ? 1 : Number(entry.easing);
      if (
        typeof entry.x !== "number" ||
        typeof rawValue !== "number" ||
        (entry.easing !== undefined && typeof entry.easing !== "number") ||
        !Number.isFinite(x) ||
        !Number.isFinite(val) ||
        !Number.isFinite(easing)
      ) {
        throw new RuntimeRefusal(`Control point at ${field}[${index}] must use finite numbers`);
      }
      return { x, [property]: val, easing };
    });
  }

  /** Normalize a script event layer value (`0..N`, `-1`, or `"extended"`) for transactions. */
  private normalizeEventLayer(value: unknown): number | "extended" {
    if (value === "extended" || value === -1) {
      return "extended";
    }
    const parsed = Number(value);
    if (Number.isInteger(parsed) && parsed >= 0) {
      return parsed;
    }
    throw new RuntimeRefusal(`Invalid event layer: ${String(value)}`);
  }

  /** Coerce a beat or finite number into a non-negative normalized Beat triple. */
  private coerceNonNegativeBeat(value: unknown, field: string): Beat {
    let beat: Beat;
    if (isBeat(value)) {
      beat = [value[0], value[1], value[2]];
    } else if (typeof value === "string") {
      try {
        beat = parseBeat(value);
      } catch {
        throw new RuntimeRefusal(`Invalid non-negative beat for ${field}`);
      }
    } else {
      beat = coerceField("notes", "startTime", undefined, value) as Beat;
    }
    if (!isBeat(beat) || compareBeats(beat, [0, 0, 1]) < 0) {
      throw new RuntimeRefusal(`Invalid non-negative beat for ${field}`);
    }
    return beat;
  }

  /** Resolve a line reference (UUID, index, or name) to its indexed judge line entry. */
  private resolveLineEntry(raw: unknown) {
    if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0) {
      const line = this.state.index.lineAt(raw);
      if (line) {
        return line;
      }
      throw new RuntimeRefusal(
        `Judge line index ${raw} does not exist`,
        undefined,
        "targetNotFound",
      );
    }
    if (typeof raw === "string") {
      if (isChartObjectId(raw)) {
        const line = this.state.index.line(raw);
        if (line) {
          return line;
        }
      }
      const byName = this.state.index.lineByName(raw);
      if (byName) {
        return byName;
      }
      const numeric = Number(raw);
      if (raw.trim() !== "" && Number.isInteger(numeric) && numeric >= 0) {
        const byIndex = this.state.index.lineAt(numeric);
        if (byIndex) {
          return byIndex;
        }
      }
    }
    throw new RuntimeRefusal(
      `Judge line target "${String(raw)}" was not found`,
      undefined,
      "targetNotFound",
    );
  }

  /** Resolve a line target value to its validated runtime UUID. */
  private resolveLineTargetId(raw: unknown): ChartObjectId {
    return this.resolveLineEntry(raw).id;
  }

  /** Validate a non-negative integer judge-line index. */
  private resolveLineIndexValue(raw: unknown): number {
    const index = Number(raw);
    if (!Number.isInteger(index) || index < 0) {
      throw new RuntimeRefusal(
        `Invalid judge line index: ${String(raw)}`,
        undefined,
        "targetNotFound",
      );
    }
    if (!this.state.index.lineAt(index)) {
      throw new RuntimeRefusal(
        `Judge line index ${index} does not exist`,
        undefined,
        "targetNotFound",
      );
    }
    return index;
  }

  /** Resolve a line address slot accepting a runtime UUID, numeric index, or line name. */
  private resolveLineAddress(value: unknown): string {
    if (typeof value === "number" && Number.isInteger(value) && value >= 0) {
      const line = this.state.index.lineAt(value);
      if (line) {
        return line.id;
      }
    }
    if (typeof value === "string" && !isChartObjectId(value)) {
      const line = this.state.index.lineByName(value);
      if (line) {
        return line.id;
      }
    }
    return String(value);
  }

  /** Resolve an expression yielding either one entity id or an array of entity ids. */
  private handlesOf(expression: IrExpression): ChartObjectId[] {
    return this.extractHandles(this.value(expression));
  }

  /** Validate one handle or an array of handles into a flat list of `ChartObjectId`s. */
  private extractHandles(raw: unknown): ChartObjectId[] {
    const items = Array.isArray(raw) ? raw : [raw];
    const handles: ChartObjectId[] = [];
    for (const item of items) {
      const value = String(item);
      if (!isChartObjectId(value)) {
        throw new RuntimeRefusal(
          `Script handle is not a chart object id: ${value}`,
          undefined,
          "invalidHandle",
        );
      }
      handles.push(value);
    }
    return handles;
  }

  /** Read one handle expression, refusing a value that is not a chart object id. */
  private handleOf(expression: IrExpression, entityHint?: EntityName): ChartObjectId {
    const raw = this.value(expression);
    if (entityHint === "line" && typeof raw === "number" && Number.isInteger(raw) && raw >= 0) {
      const line = this.state.index.lineAt(raw);
      if (line) {
        return line.id;
      }
    }
    const value = String(raw);
    if (!isChartObjectId(value)) {
      throw new RuntimeRefusal(
        `Script handle is not a chart object id: ${value}`,
        undefined,
        "invalidHandle",
      );
    }
    return value;
  }

  /** Record the detached chart and ids after one top-level statement completed (capped at 32 frames). */
  remember(statement: IrStatement): void {
    if (this.state.intermediate.length >= 32) {
      return;
    }
    this.state.intermediate.push(
      Object.freeze({
        index: this.state.intermediate.length,
        path: statement.path,
        op: statement.op,
        chart: structuredClone(this.state.chart),
        affectedObjectIds: Object.freeze([...this.state.affectedObjectIds]),
      }),
    );
  }

  /** Run one optional body synchronously at one depth. */
  private body(body: IrBody | undefined, depth: number): void {
    if (!body) {
      return;
    }
    if (depth > this.limits.controlDepth) {
      throw new RuntimeRefusal(
        `Script nesting exceeds ${this.limits.controlDepth} levels`,
        undefined,
        "depthLimit",
      );
    }
    for (const statement of body.statements) {
      this.statement(statement, depth);
    }
  }

  /** Enter one yellow procedure and return after its final statement. */
  private procedure(target: string, depth: number): void {
    const statements = this.state.procedures.get(target);
    if (!statements) {
      throw new RuntimeRefusal(
        `Procedure "${target}" was not found`,
        undefined,
        "unknownProcedure",
      );
    }
    if (depth > this.limits.controlDepth) {
      throw new RuntimeRefusal(
        `Script nesting exceeds ${this.limits.controlDepth} levels`,
        undefined,
        "depthLimit",
      );
    }
    for (const statement of statements) {
      this.statement(statement, depth);
    }
  }

  /** Run one optional body asynchronously at one depth. */
  private async bodyAsync(
    body: IrBody | undefined,
    depth: number,
    maybeYield: () => Promise<void>,
  ): Promise<void> {
    if (!body) {
      return;
    }
    if (depth > this.limits.controlDepth) {
      throw new RuntimeRefusal(
        `Script nesting exceeds ${this.limits.controlDepth} levels`,
        undefined,
        "depthLimit",
      );
    }
    for (const statement of body.statements) {
      await this.statementAsync(statement, depth, maybeYield);
    }
  }

  /** Enter one yellow procedure asynchronously; the caller resumes after it finishes. */
  private async procedureAsync(
    target: string,
    depth: number,
    maybeYield: () => Promise<void>,
  ): Promise<void> {
    const statements = this.state.procedures.get(target);
    if (!statements) {
      throw new RuntimeRefusal(
        `Procedure "${target}" was not found`,
        undefined,
        "unknownProcedure",
      );
    }
    if (depth > this.limits.controlDepth) {
      throw new RuntimeRefusal(
        `Script nesting exceeds ${this.limits.controlDepth} levels`,
        undefined,
        "depthLimit",
      );
    }
    for (const statement of statements) {
      await this.statementAsync(statement, depth, maybeYield);
    }
  }

  /** The frame with one index, created on first use. */
  private frame(index: number): Map<string, unknown> {
    if (index === NO_FRAME) {
      throw new RuntimeRefusal(
        "Script addressed a binding no frame owns",
        undefined,
        "unknownVariable",
      );
    }
    const existing = this.state.frames[index];
    if (existing) {
      return existing;
    }
    const created = new Map<string, unknown>();
    this.state.frames[index] = created;
    return created;
  }

  /** Run one body once per element of an array. */
  private forEach(statement: Extract<IrStatement, { op: "forEach" }>, depth: number): void {
    const elements = this.elementsOf(statement.source, statement.sourceType);
    if (elements.length > this.limits.loopIterations) {
      throw new RuntimeRefusal(
        `For-each loop exceeds ${this.limits.loopIterations} iterations`,
        undefined,
        "loopLimit",
      );
    }
    const frame = this.frame(statement.frame);
    const hadBinding = frame.has(statement.binding);
    const previous = frame.get(statement.binding);
    try {
      for (const element of elements) {
        this.countStatement();
        frame.set(statement.binding, element);
        this.body(statement.body, depth + 1);
      }
    } finally {
      if (hadBinding) {
        frame.set(statement.binding, previous);
      } else {
        frame.delete(statement.binding);
      }
    }
  }

  /** Run one body asynchronously once per element of an array. */
  private async forEachAsync(
    statement: Extract<IrStatement, { op: "forEach" }>,
    depth: number,
    maybeYield: () => Promise<void>,
  ): Promise<void> {
    const elements = this.elementsOf(statement.source, statement.sourceType);
    if (elements.length > this.limits.loopIterations) {
      throw new RuntimeRefusal(
        `For-each loop exceeds ${this.limits.loopIterations} iterations`,
        undefined,
        "loopLimit",
      );
    }
    const frame = this.frame(statement.frame);
    const hadBinding = frame.has(statement.binding);
    const previous = frame.get(statement.binding);
    try {
      for (const element of elements) {
        await maybeYield();
        this.countStatement();
        frame.set(statement.binding, element);
        await this.bodyAsync(statement.body, depth + 1, maybeYield);
      }
    } finally {
      if (hadBinding) {
        frame.set(statement.binding, previous);
      } else {
        frame.delete(statement.binding);
      }
    }
  }

  /** Run one body a fixed number of times. */
  private repeat(statement: Extract<IrStatement, { op: "repeat" }>, depth: number): void {
    const count = Number(this.value(statement.count));
    if (!Number.isInteger(count) || count < 0 || count > this.limits.repeatCount) {
      throw new RuntimeRefusal(
        `Repeat count must be an integer between 0 and ${this.limits.repeatCount}`,
        undefined,
        "loopLimit",
      );
    }
    for (let iteration = 0; iteration < count; iteration += 1) {
      this.countStatement();
      this.body(statement.body, depth + 1);
    }
  }

  /** Run one body asynchronously a fixed number of times. */
  private async repeatAsync(
    statement: Extract<IrStatement, { op: "repeat" }>,
    depth: number,
    maybeYield: () => Promise<void>,
  ): Promise<void> {
    const count = Number(this.value(statement.count));
    if (!Number.isInteger(count) || count < 0 || count > this.limits.repeatCount) {
      throw new RuntimeRefusal(
        `Repeat count must be an integer between 0 and ${this.limits.repeatCount}`,
        undefined,
        "loopLimit",
      );
    }
    for (let iteration = 0; iteration < count; iteration += 1) {
      await maybeYield();
      this.countStatement();
      await this.bodyAsync(statement.body, depth + 1, maybeYield);
    }
  }

  /** Resolve a portable semantic entity reference to its current runtime UUID. */
  private resolveTarget(
    entity: EntityName,
    target: SemanticTargetRef,
    frameIndex?: number,
  ): ChartObjectId {
    switch (target.mode) {
      case "binding": {
        const frame = frameIndex === undefined ? undefined : this.state.frames[frameIndex];
        if (!frame || !frame.has(target.name)) {
          throw new RuntimeRefusal(
            `Unknown script variable: ${target.name}`,
            undefined,
            "unknownVariable",
          );
        }
        const value = frame.get(target.name);
        if (isChartObjectId(value)) {
          return value;
        }
        throw new RuntimeRefusal(
          `Target binding "${target.name}" did not resolve to a ${entity} id`,
          undefined,
          "targetNotFound",
        );
      }
      case "param": {
        const raw = this.parameter(target.name);
        if (isChartObjectId(raw)) {
          return raw;
        }
        if (entity === "line") {
          if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0) {
            const line = this.state.index.lineAt(raw);
            if (line) {
              return line.id;
            }
          }
          if (typeof raw === "string") {
            const line = this.state.index.lineByName(raw);
            if (line) {
              return line.id;
            }
          }
        }
        throw new RuntimeRefusal(
          `Target parameter "${target.name}" did not resolve to a ${entity} id`,
          undefined,
          "targetNotFound",
        );
      }
      case "selection": {
        const family: ChartObjectName =
          target.entity === "line" ? "lines" : target.entity === "note" ? "notes" : "events";
        const selected = this.state.index
          .ids(family)
          .filter((id) => this.state.currentObjectIds.has(id));
        const pick = selected[target.index ?? 0];
        if (!pick) {
          throw new RuntimeRefusal(
            `Selection has no ${target.entity} at index ${target.index ?? 0}`,
            undefined,
            "targetNotFound",
          );
        }
        return pick;
      }
      case "lineByIndex": {
        const line = this.state.index.lineAt(target.index);
        if (!line) {
          throw new RuntimeRefusal(
            `Judge line index ${target.index} does not exist`,
            undefined,
            "targetNotFound",
          );
        }
        return line.id;
      }
      case "lineByName": {
        const line = this.state.index.lineByName(target.name);
        if (!line) {
          throw new RuntimeRefusal(
            `Judge line named "${target.name}" was not found`,
            undefined,
            "targetNotFound",
          );
        }
        return line.id;
      }
    }
  }

  /** Interpolate `{variable}` / `{object.field}` / `{selection.notes.count()}` placeholders in a notice message. */
  private interpolateNotice(template: string): string {
    if (typeof template !== "string") {
      return String(template ?? "");
    }
    if (!template.includes("{") && !template.includes("}")) {
      return template;
    }
    return template.replace(/\{\{|\}\}|\{([^{}]+)\}/gu, (full, rawExpr: string | undefined) => {
      if (full === "{{") {
        return "{";
      }
      if (full === "}}") {
        return "}";
      }
      const expr = (rawExpr ?? "").trim();
      if (!expr) {
        return full;
      }
      const resolved = this.resolveNoticeExpression(expr);
      return resolved === undefined ? full : formatScriptValue(resolved);
    });
  }

  /** Resolve a simple dotted/count expression inside a notice template. */
  private resolveNoticeExpression(expr: string): unknown {
    const wantsCount = expr.endsWith(".count()");
    const path = wantsCount ? expr.slice(0, -".count()".length) : expr;
    const segments = path
      .split(".")
      .map((part) => part.trim())
      .filter(Boolean);
    if (segments.length === 0) {
      return undefined;
    }
    const [head, ...rest] = segments;
    let current: unknown = this.lookupNoticeRoot(head);
    if (current === undefined) {
      return undefined;
    }
    for (const part of rest) {
      if (isUnsafePropertyKey(part)) {
        return undefined;
      }
      const context = contextOf(current);
      if (context === "chart" || context === "selection") {
        if (part === "lines" || part === "notes" || part === "events") {
          const all = this.state.index.ids(part);
          current =
            context === "chart" ? all : all.filter((id) => this.state.currentObjectIds.has(id));
          continue;
        }
        if (context === "chart" && part === "division") {
          current = this.state.division;
          continue;
        }
        if (context === "chart" && part === "bpmList") {
          current = this.state.chart.BPMList ?? [];
          continue;
        }
        if (context === "chart" && part === "lineGroups") {
          current = this.state.chart.judgeLineGroup ?? [""];
          continue;
        }
        if (context === "chart" && part === "markers") {
          current = readTimelineMarkers(this.state.chart);
          continue;
        }
        if (context === "chart" && (part === "effects" || part === "shaderEvents")) {
          current = this.readChartEffectEntries(part);
          continue;
        }
        return undefined;
      }
      if (context === "metadata") {
        const meta = this.state.chart.META;
        current = meta && Object.hasOwn(meta, part) ? meta[part] : undefined;
        continue;
      }
      if (isChartObjectId(current)) {
        current = this.state.index.readAnyField(current, part);
        continue;
      }
      if (isRecord(current)) {
        current = Object.hasOwn(current, part) ? current[part] : undefined;
        continue;
      }
      return undefined;
    }
    if (wantsCount) {
      return Array.isArray(current) ? current.length : String(current ?? "").length;
    }
    return current;
  }

  /** Look up the root identifier of a notice placeholder across active frames, params, and contexts. */
  private lookupNoticeRoot(name: string): unknown {
    if (name === "selection" || name === "chart" || name === "metadata") {
      return Object.freeze({ __scriptContext: name });
    }
    for (let index = this.state.frames.length - 1; index >= 0; index -= 1) {
      const frame = this.state.frames[index];
      if (frame?.has(name)) {
        return frame.get(name);
      }
    }
    if (Object.hasOwn(this.state.params, name)) {
      return this.state.params[name];
    }
    if (name === "params") {
      return this.state.params;
    }
    return undefined;
  }

  /** Evaluate one expression to a script value. */
  private value(expression: IrExpression): unknown {
    switch (expression.kind) {
      case "literal":
        return Array.isArray(expression.value) ? [...expression.value] : expression.value;
      case "target":
        return this.resolveTarget(expression.entity, expression.target, expression.frame);
      case "parameter":
        return this.parameter(expression.name, expression.type);
      case "binding": {
        const frame = this.state.frames[expression.frame];
        if (!frame || !frame.has(expression.name)) {
          throw new RuntimeRefusal(
            `Unknown script variable: ${expression.name}`,
            undefined,
            "unknownVariable",
          );
        }
        return frame.get(expression.name);
      }
      case "constant":
        return Object.freeze({ __scriptContext: expression.name });
      case "member":
        return this.readMember(this.value(expression.receiver), expression.target);
      case "index": {
        const receiver = this.value(expression.receiver);
        const index = this.value(expression.index);
        if (Array.isArray(receiver)) {
          const position = Number(index);
          if (!Number.isInteger(position) || position < 0 || position >= receiver.length) {
            throw new RuntimeRefusal("Array index is outside the list");
          }
          return receiver[position];
        }
        if (isRecord(receiver)) {
          const key = String(index);
          if (isUnsafePropertyKey(key)) {
            return undefined;
          }
          return Object.hasOwn(receiver, key) ? receiver[key] : undefined;
        }
        return undefined;
      }
      case "binary":
        return binaryValue(
          expression.operator,
          this.value(expression.left),
          this.value(expression.right),
        );
      case "unary": {
        const operand = this.value(expression.operand);
        if (expression.operator === "not") {
          return !operand;
        }
        return negateValue(operand);
      }
      case "method":
        return this.callMethod(
          expression.method,
          this.value(expression.receiver),
          expression.args.map((argument) => this.value(argument)),
          expression.field,
        );
      case "conditional":
        return this.value(
          this.value(expression.condition) ? expression.whenTrue : expression.whenFalse,
        );
      case "invalid":
        throw new RuntimeRefusal(
          `Script reached ${expression.diagnostic.code}, which the compiler reported`,
          undefined,
          expression.diagnostic.code,
        );
    }
  }

  /**
   * Read one parameter, refusing an unsupplied name and resolving numeric
   * `judgeLine` indices to runtime line UUIDs when typed as `lineId`.
   */
  private parameter(name: string, expectedType?: Type): unknown {
    if (!Object.hasOwn(this.state.params, name)) {
      throw new RuntimeRefusal(`Unknown script parameter: ${name}`, undefined, "unknownParameter");
    }
    const raw = this.state.params[name];
    if (
      expectedType?.kind === "primitive" &&
      expectedType.name === "beat" &&
      typeof raw === "string"
    ) {
      try {
        return parseBeat(raw);
      } catch {
        throw new RuntimeRefusal(`Invalid beat parameter "${name}": ${raw}`);
      }
    }
    if (expectedType?.kind === "entityId" && expectedType.entity === "line") {
      if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0) {
        const line = this.state.index.lineAt(raw);
        if (!line) {
          throw new RuntimeRefusal(
            `Judge line index ${raw} does not exist`,
            undefined,
            "targetNotFound",
          );
        }
        return line.id;
      }
    }
    if (
      expectedType?.kind === "array" &&
      expectedType.element.kind === "entityId" &&
      expectedType.element.entity === "line" &&
      Array.isArray(raw)
    ) {
      return raw.map((entry) => {
        if (typeof entry === "number" && Number.isInteger(entry) && entry >= 0) {
          const line = this.state.index.lineAt(entry);
          if (!line) {
            throw new RuntimeRefusal(
              `Judge line index ${entry} does not exist`,
              undefined,
              "targetNotFound",
            );
          }
          return line.id;
        }
        return entry;
      });
    }
    return raw;
  }

  /** Read one member through the shape lowering chose for it in O(1). */
  private readMember(receiver: unknown, target: MemberTarget): unknown {
    switch (target.kind) {
      case "chartArray": {
        const context = contextOf(receiver);
        if (!context) {
          return undefined;
        }
        const ids = this.state.index.ids(target.object);
        return context === "chart" ? ids : ids.filter((id) => this.state.currentObjectIds.has(id));
      }
      case "lineChildren": {
        if (isChartObjectId(receiver)) {
          return this.state.index.lineChildren(receiver, target.object);
        }
        if (Array.isArray(receiver)) {
          return receiver.map((entry) =>
            isChartObjectId(entry) ? this.state.index.lineChildren(entry, target.object) : [],
          );
        }
        return [];
      }
      case "bpmList":
        return (this.state.chart.BPMList ?? []).map((entry) =>
          Object.freeze({
            startTime: [...entry.startTime],
            bpm: entry.bpm,
          }),
        );
      case "chartLineGroups":
        return [...(this.state.chart.judgeLineGroup ?? [""])];
      case "chartMarkers":
        return readTimelineMarkers(this.state.chart).map((entry) =>
          Object.freeze({
            id: entry.id ?? "",
            beat: entry.beat,
            name: entry.name,
            color: entry.color ?? "",
          }),
        );
      case "chartEffects": {
        return this.readChartEffectEntries(target.source).map((entry) => {
          const rawStart = entry.startTime ?? entry.start;
          const rawEnd = entry.endTime ?? entry.end;
          const startTime = isBeat(rawStart) ? [...rawStart] : toBeat(Number(rawStart) || 0);
          const endTime = isBeat(rawEnd) ? [...rawEnd] : toBeat(Number(rawEnd) || 0);
          return Object.freeze({
            id: typeof entry.id === "string" ? entry.id : "",
            shader: shaderIdentity(entry),
            line: Number.isInteger(entry.line) ? Number(entry.line) : 0,
            startTime,
            endTime,
            global: Boolean(entry.global),
            order: Number(entry.order ?? 0),
          });
        });
      }
      case "chartBlockAreas":
        return (this.state.chart.blockAreaList ?? []).map((area, index) => {
          const bounds = blockAreaBounds(area);
          const eventCount = BLOCK_AREA_EVENT_TRACKS.reduce(
            (sum, track) => sum + (area[track]?.length ?? 0),
            0,
          );
          return Object.freeze({
            id: typeof area.id === "string" ? area.id : "",
            index,
            Name: typeof area.Name === "string" ? area.Name : "",
            name: typeof area.Name === "string" ? area.Name : "",
            color: noiseAreaSwatchHex(area.color),
            isInvert: isBlockAreaInverted(area),
            appearTime: [...area.appearTime],
            disappearTime: [...area.disappearTime],
            left: bounds.left,
            right: bounds.right,
            bottom: bounds.bottom,
            top: bounds.top,
            centerX: bounds.centerX,
            centerY: bounds.centerY,
            width: bounds.right - bounds.left,
            height: bounds.top - bounds.bottom,
            isUnitSize: isUnitSizeNoiseArea(area),
            intervalCount: area.activeIntervals?.length ?? 0,
            eventCount,
          });
        });
      case "chartDivision":
        return this.state.division;
      case "bpmField":
      case "controlPointField":
      case "markerField":
      case "shaderEffectField":
      case "blockAreaField":
        return fieldOf(receiver, target.hostKey);
      case "objectField": {
        const object = target.object;
        if (target.elementOf) {
          if (Array.isArray(receiver)) {
            return receiver.map((entry) => {
              if (isChartObjectId(entry)) {
                return this.state.index.readField(object, entry, target.field);
              }
              return isRecord(entry) &&
                !isUnsafePropertyKey(target.hostKey) &&
                Object.hasOwn(entry, target.hostKey)
                ? entry[target.hostKey]
                : undefined;
            });
          }
          return projectField(receiver, target.hostKey);
        }
        if (isChartObjectId(receiver)) {
          return this.state.index.readField(object, receiver, target.field);
        }
        return fieldOf(receiver, target.hostKey);
      }
      case "metadataField": {
        const meta = this.state.chart.META;
        return meta && !isUnsafePropertyKey(target.hostKey) && Object.hasOwn(meta, target.hostKey)
          ? meta[target.hostKey]
          : undefined;
      }
      case "extensionField":
        return this.readExtensionField(receiver, target.object, target.name);
      case "openField":
        if (isChartObjectId(receiver)) {
          return this.state.index.readAnyField(receiver, target.name);
        }
        return projectField(receiver, target.name);
    }
  }

  /** Read one Extension field; resolves UUID handles to their underlying records first. */
  private readExtensionField(receiver: unknown, object: ObjectName, name: string): unknown {
    if (isUnsafePropertyKey(name) || !fieldRegistration(object, name)) {
      throw new RuntimeRefusal(`Unknown Extension field: ${object}.${name}`);
    }
    const family =
      object === "lines" || object === "notes" || object === "events" ? object : undefined;
    if (isChartObjectId(receiver)) {
      const record = family
        ? this.state.index.record(family, receiver)
        : this.state.index.locateAny(receiver)?.record;
      return record && Object.hasOwn(record, name) ? record[name] : undefined;
    }
    if (Array.isArray(receiver)) {
      return receiver.map((entry) => {
        if (isChartObjectId(entry)) {
          const record = family
            ? this.state.index.record(family, entry)
            : this.state.index.locateAny(entry)?.record;
          return record && Object.hasOwn(record, name) ? record[name] : undefined;
        }
        return isRecord(entry) && Object.hasOwn(entry, name) ? entry[name] : undefined;
      });
    }
    return projectField(receiver, name);
  }

  /** Evaluate one method call: math, deterministic random, string, collection filter/map/aggregates, or Extension methods. */
  private callMethod(
    method: string,
    receiver: unknown,
    args: readonly unknown[],
    field: string | undefined,
  ): unknown {
    if (method === "isNumber") {
      return typeof receiver === "number" && Number.isFinite(receiver);
    }
    if (method === "count") {
      return Array.isArray(receiver) ? receiver.length : String(receiver ?? "").length;
    }
    if (method === "random") {
      return this.callRandom(receiver, args);
    }
    if (isStringMethod(method)) {
      return stringMethod(method, String(receiver ?? ""), args);
    }
    if (typeof receiver === "number" && isFormulaMath(method)) {
      return evaluateFormulaMath(method, receiver, args);
    }
    if (Array.isArray(receiver) && method === "filter") {
      return this.filterArray(receiver, args);
    }
    if (Array.isArray(receiver) && method === "map") {
      return this.mapArray(receiver, args);
    }
    if (method === "min" || method === "max" || method === "sum") {
      return this.aggregateArray(method, receiver, args, field);
    }
    const registered = this.callRegisteredExtensionMethod(method, receiver, args);
    if (registered.handled) {
      return registered.value;
    }
    throw new RuntimeRefusal(`Unsupported script method: ${method}`);
  }

  /** Compute a reproducible deterministic random value bound to `this.state.seed`. */
  private callRandom(receiver: unknown, args: readonly unknown[]): number {
    const context = contextOf(receiver);
    if (context === "chart") {
      const key = args[0];
      if (typeof key !== "string" && typeof key !== "number") {
        throw new RuntimeRefusal("chart.random requires a string or numeric key");
      }
      const min = args.length >= 3 ? Number(args[1]) : 0;
      const max = args.length >= 3 ? Number(args[2]) : args.length === 2 ? Number(args[1]) : 1;
      return deterministicRandom(`${this.state.seed}:${String(key)}`, min, max);
    }
    if (typeof receiver === "string" || typeof receiver === "number") {
      const min = args.length >= 2 ? Number(args[0]) : 0;
      const max = args.length >= 2 ? Number(args[1]) : args.length === 1 ? Number(args[0]) : 1;
      return deterministicRandom(`${this.state.seed}:${String(receiver)}`, min, max);
    }
    throw new RuntimeRefusal("random requires a numeric, string, or chart receiver");
  }

  /** Filter an entity/record array by `(field, value)` or `(field, operator, value)`. */
  private filterArray(items: readonly unknown[], args: readonly unknown[]): unknown[] {
    const fieldName = typeof args[0] === "string" ? args[0] : "";
    if (!fieldName) {
      throw new RuntimeRefusal("filter requires a field name");
    }
    const hasOperator = args.length >= 3;
    const operator = hasOperator ? String(args[1]) : "equal";
    const expected = hasOperator ? args[2] : args[1];
    return items.filter((entry) => {
      const actual = this.readElementField(entry, fieldName);
      return this.matchesFilter(actual, operator, expected);
    });
  }

  /** Collect raw root shader/effect entries, aligning `effects` reads with `META.effects`. */
  private readChartEffectEntries(source: "effects" | "shaderEvents"): Record<string, unknown>[] {
    const entries: Record<string, unknown>[] = [];
    const rootList = this.state.chart[source];
    if (Array.isArray(rootList)) {
      for (const entry of rootList) {
        if (isRecord(entry)) {
          entries.push(entry);
        }
      }
    }
    if (source === "effects") {
      const metaEffects = this.state.chart.META?.effects;
      if (Array.isArray(metaEffects) && metaEffects !== rootList) {
        for (const entry of metaEffects) {
          if (isRecord(entry)) {
            entries.push(entry);
          }
        }
      }
    }
    return entries;
  }

  /** Compare one element field against a filter predicate. */
  private matchesFilter(actual: unknown, operator: string, expected: unknown): boolean {
    const toComparableBeat = (value: unknown): Beat | null => {
      if (isBeat(value)) {
        return value;
      }
      const fromText = beatFromText(value);
      if (fromText) {
        return fromText;
      }
      if (typeof value === "number" && Number.isFinite(value)) {
        return toBeat(value);
      }
      return null;
    };
    const involvesBeat = isBeat(actual) || isBeat(expected);
    const compare = (): number | null => {
      if (involvesBeat) {
        const leftBeat = toComparableBeat(actual);
        const rightBeat = toComparableBeat(expected);
        if (!leftBeat || !rightBeat) {
          return null;
        }
        return compareBeats(leftBeat, rightBeat);
      }
      const leftNum = Number(actual);
      const rightNum = Number(expected);
      if (!Number.isFinite(leftNum) || !Number.isFinite(rightNum)) {
        return null;
      }
      return leftNum - rightNum;
    };
    switch (operator) {
      case "==":
      case "===":
      case "equal": {
        if (involvesBeat) {
          const cmp = compare();
          return cmp !== null && cmp === 0;
        }
        return actual === expected;
      }
      case "!=":
      case "!==":
      case "notEqual": {
        if (involvesBeat) {
          const cmp = compare();
          return cmp === null || cmp !== 0;
        }
        return actual !== expected;
      }
      case "<":
      case "less": {
        const cmp = compare();
        return cmp !== null && cmp < 0;
      }
      case "<=":
      case "lessOrEqual": {
        const cmp = compare();
        return cmp !== null && cmp <= 0;
      }
      case ">":
      case "greater": {
        const cmp = compare();
        return cmp !== null && cmp > 0;
      }
      case ">=":
      case "greaterOrEqual": {
        const cmp = compare();
        return cmp !== null && cmp >= 0;
      }
      case "includes":
      case "in":
        return Array.isArray(expected)
          ? expected.includes(actual)
          : String(actual ?? "").includes(String(expected ?? ""));
      default:
        throw new RuntimeRefusal(`Unsupported filter operator: ${operator}`);
    }
  }

  /** Project one field across every element of an entity or record array. */
  private mapArray(items: readonly unknown[], args: readonly unknown[]): unknown[] {
    const fieldName = typeof args[0] === "string" ? args[0] : "";
    if (!fieldName) {
      throw new RuntimeRefusal("map requires a field name");
    }
    return items.map((entry) => this.readElementField(entry, fieldName));
  }

  /** Read a field off an element that may be an entity UUID or a plain object record. */
  private readElementField(entry: unknown, fieldName: string): unknown {
    if (isUnsafePropertyKey(fieldName)) {
      return undefined;
    }
    if (isChartObjectId(entry)) {
      return this.state.index.readAnyField(entry, fieldName);
    }
    return isRecord(entry) && Object.hasOwn(entry, fieldName) ? entry[fieldName] : undefined;
  }

  /** Aggregate a numeric/beat array or a named field across an entity/record array. */
  private aggregateArray(
    method: string,
    receiver: unknown,
    args: readonly unknown[],
    staticField: string | undefined,
  ): unknown {
    const field = staticField ?? (typeof args[0] === "string" && args[0] ? args[0] : undefined);
    if (
      !field &&
      Array.isArray(receiver) &&
      (receiver.every((item) => typeof item === "number") || receiver.every(isBeat))
    ) {
      return aggregate(method, receiver);
    }
    if (!field) {
      throw new RuntimeRefusal(`Aggregation ${method} needs a field name`);
    }
    const values = Array.isArray(receiver)
      ? receiver.map((entry) => this.readElementField(entry, field))
      : [];
    return aggregate(method, values);
  }

  /** Invoke an Extension-registered expression method when present on `expressionRegistry`. */
  private callRegisteredExtensionMethod(
    name: string,
    receiver: unknown,
    args: readonly unknown[],
  ): { readonly handled: boolean; readonly value?: unknown } {
    const registered = expressionRegistry.snapshot().methods.find((entry) => entry.name === name);
    if (!registered) {
      return { handled: false };
    }
    const resolvedReceiver = isChartObjectId(receiver)
      ? (this.state.index.locateAny(receiver)?.record ?? receiver)
      : Array.isArray(receiver)
        ? receiver.map((item) =>
            isChartObjectId(item) ? (this.state.index.locateAny(item)?.record ?? item) : item,
          )
        : receiver;
    const result = registered.evaluate(
      {
        chart: this.state.chart,
        signal: new AbortController().signal,
        params: this.state.params,
        selectedObjects: [],
        selectedLines: [],
        bindings: new Map(),
        variables: new Map(),
      },
      resolvedReceiver,
      args as never,
    );
    if (result instanceof Promise) {
      throw new RuntimeRefusal(
        `Extension method "${name}" must evaluate synchronously in programs`,
      );
    }
    return { handled: true, value: result };
  }

  /** Resolve an expression to the elements one `forEach` loop iterates. */
  private elementsOf(source: IrExpression, _sourceType: Type): unknown[] {
    const resolved = this.value(source);
    if (!Array.isArray(resolved)) {
      throw new RuntimeRefusal("For-each source did not produce an array");
    }
    return [...resolved];
  }

  /** Write one value into the locations a target addresses. */
  private assign(target: IrTarget, value: unknown): void {
    if (target.kind === "binding") {
      this.frame(target.frame).set(target.name, value);
      return;
    }
    if (target.kind === "index") {
      this.assignIndex(target, value);
      return;
    }
    this.assignMember(target, value);
  }

  /** Write one array element or open-record field, routing chart fields through transactions. */
  private assignIndex(target: Extract<IrTarget, { kind: "index" }>, value: unknown): void {
    if (
      target.receiver.kind === "member" &&
      target.receiver.target.kind === "objectField" &&
      !target.receiver.target.elementOf
    ) {
      const ownerValue = this.value(target.receiver.receiver);
      const rawIndex = this.value(target.index);
      if (isChartObjectId(ownerValue)) {
        const object = target.receiver.target.object;
        const field = target.receiver.target.hostKey;
        const current = this.state.index.readField(object, ownerValue, field);
        if (!Array.isArray(current)) {
          throw new RuntimeRefusal(`Field ${field} is not an indexable array`);
        }
        const position = Number(rawIndex);
        if (!Number.isInteger(position) || position < 0 || position >= current.length) {
          throw new RuntimeRefusal(`Array index is outside the list: ${String(rawIndex)}`);
        }
        const next = current.map((item) =>
          isRecord(item) ? { ...item } : Array.isArray(item) ? [...item] : item,
        );
        next[position] = value;
        if (object === "lines") {
          const patch: Record<string, unknown> = {};
          this.applyLinePatchField(patch, field, next);
          this.transaction({ lines: { update: [{ id: ownerValue, patch }] } }, false);
          return;
        }
        const eventType =
          object === "events" ? this.state.index.event(ownerValue)?.eventType : undefined;
        const coerced = coerceField(object, field, current, next, eventType);
        this.transaction(
          { [object]: { update: [{ id: ownerValue, patch: { [field]: coerced } }] } },
          false,
        );
        return;
      }
    }
    const receiver = this.value(target.receiver);
    const index = this.value(target.index);
    if (Array.isArray(receiver)) {
      const position = Number(index);
      if (!Number.isInteger(position) || position < 0 || position >= receiver.length) {
        throw new RuntimeRefusal(`Array index is outside the list: ${String(index)}`);
      }
      receiver[position] = value;
      return;
    }
    if (isRecord(receiver)) {
      const key = String(index);
      if (isUnsafePropertyKey(key)) {
        throw new RuntimeRefusal(`Unsafe property key "${key}" is not allowed`);
      }
      setOwnProperty(receiver, key, value);
      return;
    }
    throw new RuntimeRefusal("Assignment index did not address an array element or record field");
  }

  /** Write one chart field on every record a member target addresses. */
  private assignMember(target: Extract<IrTarget, { kind: "member" }>, value: unknown): void {
    const member = target.target;
    if (member.kind === "metadataField") {
      this.transaction({ metadata: { [member.hostKey]: value } }, false);
      return;
    }
    if (member.kind !== "objectField" && member.kind !== "openField") {
      throw new RuntimeRefusal("Assignment target is not a writable chart field");
    }
    const receivers = this.value(target.receiver);
    const receiverWasArray = Array.isArray(receivers);
    const values = receiverWasArray ? receivers : [receivers];
    const records = values.flatMap((entry) => {
      if (isRecord(entry)) {
        return [{ record: entry, id: isChartObjectId(entry.id) ? entry.id : undefined }];
      }
      if (isChartObjectId(entry)) {
        const record =
          member.kind === "objectField"
            ? this.state.index.record(member.object, entry)
            : this.state.index.locateAny(entry)?.record;
        return record === undefined ? [] : [{ record, id: entry }];
      }
      return [];
    });
    const located: (LocatedRecord & { readonly field: string; readonly eventType?: string })[] =
      records.map(({ record, id }) => {
        const object =
          member.kind === "objectField"
            ? member.object
            : id
              ? this.state.index.locateAny(id)?.object
              : this.objectOfRecord(record);
        if (!object) {
          throw new RuntimeRefusal("Assignment target names no chart object");
        }
        const eventType =
          object === "events" && id ? this.state.index.event(id)?.eventType : undefined;
        return {
          object,
          record,
          field: member.kind === "objectField" ? member.hostKey : member.name,
          id,
          eventType,
        };
      });
    if (located.length === 0) {
      throw new RuntimeRefusal("Assignment target did not address any chart object");
    }
    const updates: Record<
      ChartObjectName,
      { id: ChartObjectId; patch: Record<string, unknown> }[]
    > = { lines: [], notes: [], events: [] };
    const noteMoves: TransactionNoteMove[] = [];
    const eventMoves: TransactionEventMove[] = [];
    let structural = false;
    const isColorValue =
      Array.isArray(value) &&
      (value.length === 3 || value.length === 4) &&
      value.every((channel) => typeof channel === "number" && Number.isFinite(channel)) &&
      located.every(
        (entry) =>
          (entry.object === "notes" && entry.field === "color") ||
          (entry.object === "events" &&
            entry.eventType === "colorEvents" &&
            (entry.field === "start" || entry.field === "end")),
      );
    const elementwise =
      receiverWasArray &&
      target.writeType.kind !== "array" &&
      Array.isArray(value) &&
      !isBeat(value) &&
      !isColorValue &&
      located.length > 0;
    if (elementwise && (value as readonly unknown[]).length !== located.length) {
      throw new RuntimeRefusal(
        `Elementwise assignment length mismatch: expected ${located.length}, got ${(value as readonly unknown[]).length}`,
      );
    }
    for (let position = 0; position < located.length; position += 1) {
      const entry = located[position];
      const itemValue = elementwise ? (value as readonly unknown[])[position] : value;
      if (entry.object === "lines") {
        const patch: Record<string, unknown> = {};
        if (entry.field === "parentId" || entry.field === "father") {
          structural = true;
        }
        this.applyLinePatchField(patch, entry.field, itemValue);
        if (entry.id === undefined) {
          for (const [key, patchValue] of Object.entries(patch)) {
            setOwnProperty(entry.record, key, patchValue);
          }
          continue;
        }
        updates.lines.push({ id: entry.id, patch });
        continue;
      }
      if (entry.object === "notes" && (entry.field === "lineId" || entry.field === "lineIndex")) {
        if (entry.id === undefined) {
          throw new RuntimeRefusal("Cannot move a note without a chart identity");
        }
        noteMoves.push(
          entry.field === "lineId"
            ? { id: entry.id, lineId: this.resolveLineTargetId(itemValue) }
            : { id: entry.id, lineIndex: this.resolveLineIndexValue(itemValue) },
        );
        continue;
      }
      if (
        entry.object === "events" &&
        (entry.field === "lineId" ||
          entry.field === "lineIndex" ||
          entry.field === "eventType" ||
          entry.field === "layer")
      ) {
        if (entry.id === undefined) {
          throw new RuntimeRefusal("Cannot move an event without a chart identity");
        }
        if (entry.field === "lineId") {
          eventMoves.push({ id: entry.id, lineId: this.resolveLineTargetId(itemValue) });
        } else if (entry.field === "lineIndex") {
          eventMoves.push({ id: entry.id, lineIndex: this.resolveLineIndexValue(itemValue) });
        } else if (entry.field === "eventType") {
          eventMoves.push({ id: entry.id, eventType: String(itemValue) });
        } else {
          eventMoves.push({ id: entry.id, layer: this.normalizeEventLayer(itemValue) });
        }
        continue;
      }
      const coerced = coerceField(
        entry.object,
        entry.field,
        entry.record[entry.field],
        itemValue,
        entry.eventType,
      );
      if (entry.id === undefined) {
        setOwnProperty(entry.record, entry.field, coerced);
        continue;
      }
      updates[entry.object].push({ id: entry.id, patch: { [entry.field]: coerced } });
    }
    if (noteMoves.length > 0) {
      this.transaction({ notes: { move: noteMoves } }, true);
    }
    if (eventMoves.length > 0) {
      this.transaction({ events: { move: eventMoves } }, true);
    }
    for (const family of ["lines", "notes", "events"] as const) {
      if (updates[family].length > 0) {
        this.transaction({ [family]: { update: updates[family] } }, structural);
      }
    }
    const [first] = located;
    if (first.object === "notes" || first.object === "events") {
      this.state.focus = first.object;
    }
  }

  /** The chart family a detached record belongs to, when the chart still holds it. */
  private objectOfRecord(record: Record<string, unknown>): ChartObjectName | undefined {
    const chart = this.state.chart;
    if ((chart.judgeLineList ?? []).some((line) => (line as unknown as object) === record)) {
      return "lines";
    }
    const isNote = (chart.judgeLineList ?? []).some((line) =>
      (line.notes ?? []).some((note) => (note as unknown as object) === record),
    );
    return isNote ? "notes" : undefined;
  }

  /**
   * Apply one transaction request to the detached chart and update the incremental
   * entity index in O(affected) for pure patches or O(N) on structural edits.
   */
  private transaction(
    request: ChartTransactionRequest,
    structural: boolean,
    newlyCreatedBlockAreaId?: ChartObjectId,
  ): ChartObjectId[] {
    if (this.state.readOnly) {
      throw new RuntimeRefusal("Editor is read-only", undefined, "readOnly");
    }
    if (!isChartTransactionRequest(request)) {
      throw new RuntimeRefusal("Script write is not a valid chart transaction");
    }
    if (this.validateTransaction) {
      let policyChart = this.state.chart;
      if (newlyCreatedBlockAreaId && Array.isArray(policyChart.blockAreaList)) {
        // Updating a noise area created earlier in this same run replaces only
        // its freshly minted scaffold, not pre-existing user chart content.
        policyChart = {
          ...policyChart,
          blockAreaList: policyChart.blockAreaList.map((area) =>
            area.id === newlyCreatedBlockAreaId
              ? {
                  ...area,
                  activeIntervals: [],
                  moveXEvents: [],
                  moveYEvents: [],
                  rotateEvents: [],
                  scaleXEvents: [],
                  scaleYEvents: [],
                }
              : area,
          ),
        };
      }
      const policyIssues = this.validateTransaction(request, policyChart);
      if (policyIssues.length > 0) {
        throw new RuntimeRefusal(issueReason(policyIssues[0]), policyIssues);
      }
    }
    const beforeIds = structural ? new Set(this.state.index.usedIds) : undefined;
    const chart = transactionChart(this.state.chart);
    const state: MutableTransactionState = {
      chart,
      issues: [],
      affected: [],
      usedIds: this.state.index.usedIds,
      relationTouched: new Set(),
      clonedLines: new Set(),
    };
    applyRequest(state, request);
    if (state.issues.length > 0) {
      throw new RuntimeRefusal(issueReason(state.issues[0]), state.issues);
    }
    this.state.chart = chart;
    this.state.mutated = true;
    for (const id of state.affected) {
      this.state.affectedObjectIds.add(id);
      this.state.changedObjectIds.add(id);
    }
    if (structural) {
      this.state.index.rebuild(chart);
      const created = state.affected.filter(
        (id) => this.state.index.hasId(id) && !(beforeIds?.has(id) ?? false),
      );
      for (const id of created) {
        this.state.createdObjectIds.add(id);
      }
      this.state.currentObjectIds = new Set(
        [...this.state.currentObjectIds].filter((id) => this.state.index.hasId(id)),
      );
      return created;
    }
    this.state.index.refreshUpdated(chart, state.affected);
    return [];
  }
}

/** The reason a refused compilation reports. */
function refusalReason(compiled: CompileResult): string {
  const [first] = compiled.diagnostics;
  if (!first) {
    return "Script could not be compiled";
  }
  const node = first.node.join("/");
  return `Script has an error at ${node || "<program>"}: ${first.code}`;
}

/** One transaction issue flattened into one message. */
function issueReason(issue: TransactionIssue): string {
  return [issue.code, issue.path, issue.message].filter(Boolean).join(": ");
}
