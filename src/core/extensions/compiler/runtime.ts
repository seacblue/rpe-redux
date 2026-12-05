/**
 * The script runtime: executes a compiled program's Typed IR.
 *
 * The runtime never asks what a name means and never derives a type. It reads the
 * decisions lowering recorded — which frame owns a binding, whether a member read
 * addresses a chart array, a chart field, or an Extension property — and turns
 * them into one detached chart plus the ids it touched. Everything that can refuse
 * does so before the first statement runs, so a program either fails with a reason
 * and no plan, or produces a plan describing exactly what happened.
 *
 * The recommended entry point is `executeProgram`, which compiles and plans in one
 * step. `runTypedProgram` accepts a program a caller already compiled.
 */
/* eslint-disable max-lines -- the runtime keeps one execution machine and its IR adapters together. */

import type { Chart } from "../../global/chart/chart.ts";
import { assertChart, normalizeChartObjectIds } from "../../global/chart/chart.ts";
import { isChartObjectId, type ChartObjectId } from "../../global/chart/identity.ts";
import type { EditorFocus, EditorSession } from "../../edit/session/session.ts";
import type { HistoryEntryMetadata } from "../../edit/session/history.ts";
import { collectChartObjectIds } from "../../edit/transaction/locations.ts";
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
  type TransactionIssue,
  type TransactionLineInsert,
  type TransactionNoteInsert,
} from "../../edit/transaction/contract.ts";
import { isRecord } from "../../utils/guards.ts";
export { requiredProgramCapabilities } from "./capabilities.ts";

import type { ExtensionText } from "../i18n.ts";
import type { ParamValue } from "../scriptUi.ts";
import { evaluateFormulaMath, isFormulaMath } from "../formulaMath.ts";
import type { Program } from "./ast.ts";
import {
  chartObjectNameOf,
  contextOf,
  elementsOfArray,
  fieldOf,
  fieldRegistration,
  idsOf,
  projectField,
  projectFieldFromIds,
  recordOfId,
  sampleEventStart,
  type LocatedRecord,
} from "./chartAccess.ts";
import { commitRun, originalObjectIds } from "./commit.ts";
import type { CompileEnvironment, CompileResult } from "./compile.ts";
import { compileProgram } from "./compile.ts";
import type {
  IrBody,
  IrExpression,
  IrStatement,
  IrTarget,
  MemberTarget,
  TypedProgram,
} from "./ir.ts";
import type { ChartObjectName, ObjectName, Type } from "./types.ts";
import { aggregate, binaryValue, coerceField, isStringMethod, stringMethod } from "./values.ts";

/** The frame that owns no binding; a name lowered against it reads as missing. */
const NO_FRAME = -1;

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

/** The default bounds. A caller may pick narrower ones; nothing here raises them. */
export const RUNTIME_LIMITS: RuntimeLimits = Object.freeze({
  controlDepth: 8,
  repeatCount: 64,
  loopIterations: 64,
  executedStatements: 1024,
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
      /** The transaction issues that refused a write, when a write refused. */
      readonly issues?: readonly TransactionIssue[];
    };

/** Whether a plan was committed, made no change, or was rejected. */
export type RuntimeApplyResult =
  | { readonly status: "committed"; readonly plan: RuntimePlan }
  | { readonly status: "unchanged"; readonly plan: RuntimePlan }
  | { readonly status: "rejected"; readonly reason: string; readonly plan: RuntimePlan };

/** Options for one plan or plan-and-apply call. */
export interface RunProgramOptions {
  /** The values of the program's file-level parameters. */
  readonly params?: Readonly<Record<string, ParamValue>>;
  /** The history label for the commit; absent means the host default. */
  readonly label?: string;
  readonly metadata?: HistoryEntryMetadata;
  /** Called once for each notice, in order, after a commit or an unchanged plan. */
  readonly onNotice?: (message: ExtensionText) => void;
}

/** The result of running a program through the editor. */
export type RunProgramResult =
  | { readonly ok: true; readonly status: "committed" | "unchanged"; readonly plan: RuntimePlan }
  | { readonly ok: false; readonly reason: string; readonly plan?: RuntimePlan };

/** Compile and plan one program against one editor session. */
export function executeProgram(
  session: EditorSession | null,
  program: Program,
  environment: CompileEnvironment,
  options: RunProgramOptions = {},
): RuntimePlanResult {
  const refused = refusalOf(session);
  if (refused) {
    return refused;
  }
  const compiled: CompileResult = compileProgram(program, environment);
  if (!compiled.canExecute || !compiled.typedProgram) {
    return { ok: false, reason: refusalReason(compiled) };
  }
  return runTypedProgram(session, compiled.typedProgram, options);
}

/** Plan one already-compiled program against one editor session. */
export function runTypedProgram(
  session: EditorSession | null,
  typedProgram: TypedProgram,
  options: RunProgramOptions = {},
): RuntimePlanResult {
  const refused = refusalOf(session);
  if (refused || !session) {
    return refused ?? { ok: false, reason: "Editor runtime is unavailable" };
  }
  const beforeFingerprint = fingerprint(session.chart);
  try {
    const chart = structuredClone(session.chart) as Chart;
    normalizeChartObjectIds(chart);
    const original = originalObjectIds(session);
    const machine = new Machine(
      {
        chart,
        params: options.params ?? {},
        currentObjectIds: new Set(original),
        changedObjectIds: new Set(),
        affectedObjectIds: new Set(),
        focus: session.focus,
        lineIndex: session.lineIndex,
        eventLayer: session.eventLayer,
        frames: Array.from({ length: Math.max(1, typedProgram.frames) }, () => new Map()),
        notices: [],
        intermediate: [],
        executed: 0,
      },
      RUNTIME_LIMITS,
    );
    for (const statement of typedProgram.statements) {
      machine.statement(statement, 0);
      machine.remember(statement);
    }
    assertChart(machine.state.chart);
    const plan: RuntimePlan = Object.freeze({
      beforeFingerprint,
      afterFingerprint: fingerprint(machine.state.chart),
      chart: machine.state.chart,
      affectedObjectIds: Object.freeze([...machine.state.affectedObjectIds]),
      changedObjectIds: Object.freeze([...machine.state.changedObjectIds]),
      currentObjectIds: Object.freeze([...machine.state.currentObjectIds]),
      focus: machine.state.focus,
      lineIndex: machine.state.lineIndex,
      eventLayer: machine.state.eventLayer,
      notices: Object.freeze([...machine.state.notices]),
      intermediate: Object.freeze([...machine.state.intermediate]),
    });
    return { ok: true, plan };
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
    ? { status: "rejected", reason: outcome.reason, plan }
    : { status: outcome.status, plan };
}

/** Compile, plan, and apply one program; the convenience path an Extension script uses. */
export function runProgram(
  session: EditorSession | null,
  program: Program,
  environment: CompileEnvironment,
  options: RunProgramOptions = {},
): RunProgramResult {
  const planned = executeProgram(session, program, environment, options);
  return planned.ok ? commitPlanned(session, planned.plan, options) : planned;
}

/** Plan and apply one already-compiled program. */
export function runTypedProgramThrough(
  session: EditorSession | null,
  typedProgram: TypedProgram,
  options: RunProgramOptions = {},
): RunProgramResult {
  const planned = runTypedProgram(session, typedProgram, options);
  return planned.ok ? commitPlanned(session, planned.plan, options) : planned;
}

/** Commit one plan and report its notices, shared by both convenience paths. */
function commitPlanned(
  session: EditorSession | null,
  plan: RuntimePlan,
  options: RunProgramOptions,
): RunProgramResult {
  const applied = applyProgram(
    session as EditorSession,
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

/** The refusal a session that cannot run a script produces, or undefined when it can. */
function refusalOf(session: EditorSession | null): RuntimePlanResult | undefined {
  if (!session) {
    return { ok: false, reason: "Editor runtime is unavailable" };
  }
  if (session.readOnly) {
    return { ok: false, reason: "Editor is read-only" };
  }
  return undefined;
}

/** A refusal raised from inside a statement, carrying the issues behind it. */
class RuntimeRefusal extends Error {
  readonly issues: readonly TransactionIssue[] | undefined;

  constructor(message: string, issues?: readonly TransactionIssue[]) {
    super(message);
    this.name = "RuntimeRefusal";
    this.issues = issues;
  }
}

/** Turn whatever a statement raised into a failed plan. */
function failure(error: unknown): RuntimePlanResult {
  if (error instanceof RuntimeRefusal) {
    return error.issues
      ? { ok: false, reason: error.message, issues: error.issues }
      : { ok: false, reason: error.message };
  }
  return { ok: false, reason: error instanceof Error ? error.message : String(error) };
}

/** The state one run mutates; `frames` is indexed by the ids lowering allocated. */
interface MachineState {
  chart: Chart;
  readonly params: Readonly<Record<string, ParamValue>>;
  currentObjectIds: Set<ChartObjectId>;
  changedObjectIds: Set<ChartObjectId>;
  readonly affectedObjectIds: Set<ChartObjectId>;
  focus: EditorFocus;
  lineIndex: number;
  eventLayer: number;
  readonly frames: Map<string, unknown>[];
  readonly notices: ExtensionText[];
  readonly intermediate: RuntimeIntermediateState[];
  executed: number;
}

/**
 * One run of one compiled program.
 *
 * The machine owns the detached chart, the frame stack, and the selection the plan
 * carries. A frame stays unmaterialized until a statement addresses it, so a body
 * that was never entered costs nothing. A loop writes its binding into the frame
 * the compiler allocated for it and restores that frame afterwards, so two
 * iterations of one loop and two sibling loops never observe each other's binding.
 */
class Machine {
  readonly state: MachineState;
  private readonly limits: RuntimeLimits;

  constructor(state: MachineState, limits: RuntimeLimits) {
    this.state = state;
    this.limits = limits;
  }

  /** Execute one statement at one nesting depth. */
  statement(statement: IrStatement, depth: number): void {
    this.state.executed += 1;
    if (this.state.executed > this.limits.executedStatements) {
      throw new RuntimeRefusal(
        `Script exceeds ${this.limits.executedStatements} executed statements`,
      );
    }
    switch (statement.op) {
      case "assign":
        this.assign(statement.target, this.value(statement.value));
        return;
      case "define":
      case "set":
        this.frame(statement.frame).set(statement.name, this.value(statement.value));
        return;
      case "notice":
        this.state.notices.push(statement.message as ExtensionText);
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
      case "for":
        this.forLoop(statement, depth);
        return;
      case "while":
        this.whileLoop(statement, depth);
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
    }
  }

  /**
   * Add one chart object and bind the id the host assigned.
   *
   * The handle is the whole point: the run reports the new object's id so a later
   * statement in the same program can patch or remove exactly what it created,
   * without searching the chart for a record that happens to match.
   */
  private create(statement: Extract<IrStatement, { op: "create" }>): void {
    const payload: Record<string, unknown> = {};
    let lineId: string | undefined;
    let eventType: string | undefined;
    let layer: number | undefined;
    let startFromTrack = false;
    let endValueIsOffset = false;
    for (const field of statement.fields) {
      const value = this.value(field.value);
      if (field.address === "line") {
        lineId = String(value);
        continue;
      }
      if (field.address === "eventType") {
        eventType = String(value);
        continue;
      }
      if (field.address === "layer") {
        layer = Number(value);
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
      payload[key] =
        statement.object === "events" &&
        (field.field === "startValue" || field.field === "endValue")
          ? value
          : coerceField(statement.object, field.field, undefined, value);
    }
    if (statement.object === "lines") {
      const created = this.transaction({
        lines: {
          insert: [{ line: payload as TransactionLineInsert["line"] }],
        },
      });
      const [id] = created;
      if (id === undefined) {
        throw new RuntimeRefusal("A created object received no chart identity");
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
        layer,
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
    if (statement.object === "events" && eventType === "colorEvents") {
      for (const key of ["start", "end"] as const) {
        const value = payload[key];
        if (value === undefined || (key === "start" && startFromTrack)) {
          continue;
        }
        if (typeof value !== "string" || !/^#[\da-f]{6}$/iu.test(value)) {
          throw new RuntimeRefusal("Color event values must use #RRGGBB");
        }
        payload[key] = [1, 3, 5].map((offset) => parseInt(value.slice(offset, offset + 2), 16));
      }
    } else if (statement.object === "events") {
      for (const key of ["start", "end"] as const) {
        if (
          payload[key] !== undefined &&
          (typeof payload[key] !== "number" || !Number.isFinite(payload[key]))
        ) {
          throw new RuntimeRefusal("Numeric event values must be numbers");
        }
      }
      if (
        eventType === "alphaEvents" &&
        typeof payload.end === "number" &&
        (payload.end < 0 || payload.end > 255)
      ) {
        throw new RuntimeRefusal("Opacity event values must be between 0 and 255");
      }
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
    );
    const [id] = created;
    if (id === undefined) {
      throw new RuntimeRefusal("A created object received no chart identity");
    }
    this.frame(statement.frame).set(statement.binding, id);
    this.state.focus = statement.object;
  }

  /** Patch one chart object addressed by its handle and exactly one field. */
  private update(statement: Extract<IrStatement, { op: "update" }>): void {
    if (statement.fields.length !== 1) {
      throw new RuntimeRefusal("An update must change exactly one field");
    }
    const id = this.handleOf(statement.id);
    const patch: Record<string, unknown> = {};
    for (const field of statement.fields) {
      const key = field.hostKey ?? field.field;
      const value = this.value(field.value);
      patch[key] =
        statement.object === "lines"
          ? value
          : coerceField(statement.object, field.field, undefined, value);
    }
    this.transaction(
      statement.object === "lines"
        ? { lines: { update: [{ id, patch }] } }
        : { [statement.object]: { update: [{ id, patch }] } },
    );
    if (statement.object === "notes" || statement.object === "events") {
      this.state.focus = statement.object;
    }
  }

  /** Remove one chart object addressed by its handle. */
  private remove(statement: Extract<IrStatement, { op: "delete" }>): void {
    const id = this.handleOf(statement.id);
    this.transaction(
      statement.object === "lines"
        ? { lines: { delete: [id] } }
        : { [statement.object]: { delete: [id] } },
    );
    if (statement.object === "notes" || statement.object === "events") {
      this.state.focus = statement.object;
    }
  }

  /** Read one handle expression, refusing a value that is not an object id. */
  private handleOf(expression: IrExpression): ChartObjectId {
    const value = String(this.value(expression));
    if (!isChartObjectId(value)) {
      throw new RuntimeRefusal(`Script handle is not a chart object id: ${value}`);
    }
    return value;
  }

  /** Record the detached chart and ids after one top-level statement completed. */
  remember(statement: IrStatement): void {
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

  /** Run one optional body at one depth. */
  private body(body: IrBody | undefined, depth: number): void {
    if (!body) {
      return;
    }
    if (depth > this.limits.controlDepth) {
      throw new RuntimeRefusal(`Script nesting exceeds ${this.limits.controlDepth} levels`);
    }
    for (const statement of body.statements) {
      this.statement(statement, depth);
    }
  }

  /** The frame with one index, created on first use. */
  private frame(index: number): Map<string, unknown> {
    if (index === NO_FRAME) {
      throw new RuntimeRefusal("Script addressed a binding no frame owns");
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
    const frame = this.frame(statement.frame);
    const hadBinding = frame.has(statement.binding);
    const previous = frame.get(statement.binding);
    try {
      for (const element of elements) {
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

  /** Run one body a fixed number of times. */
  private repeat(statement: Extract<IrStatement, { op: "repeat" }>, depth: number): void {
    const count = Number(this.value(statement.count));
    if (!Number.isInteger(count) || count < 0 || count > this.limits.repeatCount) {
      throw new RuntimeRefusal(
        `Repeat count must be an integer between 0 and ${this.limits.repeatCount}`,
      );
    }
    for (let iteration = 0; iteration < count; iteration += 1) {
      this.body(statement.body, depth + 1);
    }
  }

  /** Run one body for each value of a numeric range. */
  private forLoop(statement: Extract<IrStatement, { op: "for" }>, depth: number): void {
    const from = Number(this.value(statement.from));
    const to = Number(this.value(statement.to));
    const increment = statement.step === undefined ? 1 : Number(this.value(statement.step));
    if (![from, to, increment].every(Number.isFinite) || increment === 0) {
      throw new RuntimeRefusal("For-loop bounds must be finite and its step cannot be zero");
    }
    const frame = this.frame(statement.frame);
    const continues =
      increment > 0 ? (value: number) => value <= to : (value: number) => value >= to;
    let iterations = 0;
    for (let current = from; continues(current); current += increment) {
      if (iterations >= this.limits.loopIterations) {
        throw new RuntimeRefusal(`For loop exceeds ${this.limits.loopIterations} iterations`);
      }
      frame.set(statement.variable, current);
      this.body(statement.body, depth + 1);
      iterations += 1;
    }
  }

  /** Run one body while its condition holds, bounded by the loop limit. */
  private whileLoop(statement: Extract<IrStatement, { op: "while" }>, depth: number): void {
    let iterations = 0;
    while (this.value(statement.condition)) {
      if (iterations >= this.limits.loopIterations) {
        throw new RuntimeRefusal(`While loop exceeds ${this.limits.loopIterations} iterations`);
      }
      this.body(statement.body, depth + 1);
      iterations += 1;
    }
  }

  /** Evaluate one expression to a script value. */
  private value(expression: IrExpression): unknown {
    switch (expression.kind) {
      case "literal":
        return Array.isArray(expression.value) ? [...expression.value] : expression.value;
      case "parameter":
        return this.parameter(expression.name);
      case "binding": {
        const frame = this.state.frames[expression.frame];
        if (!frame || !frame.has(expression.name)) {
          throw new RuntimeRefusal(`Unknown script variable: ${expression.name}`);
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
        return isRecord(receiver) ? receiver[String(index)] : undefined;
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
        const number = Number(operand);
        return Number.isFinite(number) ? -number : 0;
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
        );
    }
  }

  /** Read one parameter, refusing a name the caller did not supply. */
  private parameter(name: string): ParamValue {
    if (!Object.hasOwn(this.state.params, name)) {
      throw new RuntimeRefusal(`Unknown script parameter: ${name}`);
    }
    return this.state.params[name];
  }

  /** Read one member through the shape lowering chose for it. */
  private readMember(receiver: unknown, target: MemberTarget): unknown {
    switch (target.kind) {
      case "chartArray": {
        const context = contextOf(receiver);
        if (!context) {
          return undefined;
        }
        const ids = idsOf(this.state.chart, target.object);
        return context === "chart" ? ids : ids.filter((id) => this.state.currentObjectIds.has(id));
      }
      case "objectField": {
        const object = target.object;
        if (target.elementOf) {
          return Array.isArray(receiver)
            ? projectFieldFromIds(this.state.chart, receiver, object, target.hostKey)
            : projectField(receiver, target.hostKey);
        }
        if (typeof receiver === "string") {
          return recordOfId(this.state.chart, object, receiver as ChartObjectId)?.[target.hostKey];
        }
        return fieldOf(receiver, target.hostKey);
      }
      case "metadataField":
        return this.state.chart.META?.[target.hostKey];
      case "extensionField":
        return this.readExtensionField(receiver, target.object, target.name);
      case "openField":
        return projectField(receiver, target.name);
    }
  }

  /** Read one Extension field; its value is the chart property of the same name. */
  private readExtensionField(receiver: unknown, object: ObjectName, name: string): unknown {
    // An unregistered name is invisible to the language, so reading it is a
    // compiler defect rather than a value to guess at.
    if (!fieldRegistration(object, name)) {
      throw new RuntimeRefusal(`Unknown Extension field: ${object}.${name}`);
    }
    return projectField(receiver, name);
  }

  /** Find the detached record behind an opaque UUID without exposing it to scripts. */
  private recordsForId(id: ChartObjectId): Record<string, unknown>[] {
    return (["lines", "notes", "events"] as const).flatMap((object) => {
      const record = recordOfId(this.state.chart, object, id);
      return record === undefined ? [] : [record];
    });
  }

  /** Evaluate one method call: a string method, a count, or an aggregate over a field. */
  private callMethod(
    method: string,
    receiver: unknown,
    args: readonly unknown[],
    field: string | undefined,
  ): unknown {
    if (method === "count") {
      return Array.isArray(receiver) ? receiver.length : String(receiver ?? "").length;
    }
    if (isStringMethod(method)) {
      return stringMethod(method, String(receiver ?? ""), args);
    }
    if (typeof receiver === "number" && isFormulaMath(method)) {
      return evaluateFormulaMath(method, receiver, args);
    }
    if (!field && Array.isArray(receiver) && receiver.every((item) => typeof item === "number")) {
      return aggregate(method, receiver);
    }
    if (!field) {
      throw new RuntimeRefusal(`Aggregation ${method} needs a field name`);
    }
    const records = Array.isArray(receiver)
      ? receiver.flatMap((entry) => {
          if (isRecord(entry)) {
            return [entry];
          }
          if (isChartObjectId(entry)) {
            return this.recordsForId(entry);
          }
          return [];
        })
      : [];
    return aggregate(
      method,
      records.map((entry) => entry[field]),
    );
  }

  /** Resolve an expression to the elements one loop iterates. */
  private elementsOf(source: IrExpression, sourceType: Type): unknown[] {
    const resolved = this.value(source);
    if (!Array.isArray(resolved)) {
      throw new RuntimeRefusal("For-each source did not produce an array");
    }
    const object =
      sourceType.kind === "array" && sourceType.element.kind === "object"
        ? chartObjectNameOf(sourceType.element.name)
        : undefined;
    // Only an event array is routed across tracks; lines and notes keep the order
    // the chart holds them in.
    if (object !== "events") {
      return [...resolved];
    }
    return elementsOfArray(this.state.chart, resolved, object, this.state.eventLayer);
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

  /** Write one array element or open-record field in place. */
  private assignIndex(target: Extract<IrTarget, { kind: "index" }>, value: unknown): void {
    const receiver = this.value(target.receiver);
    const index = this.value(target.index);
    if (Array.isArray(receiver) && Number.isInteger(Number(index))) {
      receiver[Number(index)] = value;
      return;
    }
    if (isRecord(receiver)) {
      receiver[String(index)] = value;
      return;
    }
    throw new RuntimeRefusal("Assignment index did not address an array element or record field");
  }

  /** Write one chart field on every record a member target addresses. */
  private assignMember(target: Extract<IrTarget, { kind: "member" }>, value: unknown): void {
    const member = target.target;
    if (member.kind === "metadataField") {
      // Metadata is a single record with typed fields, so a write replaces the one
      // key it names through the same transaction the rest of the run uses.
      this.transaction({ metadata: { [member.hostKey]: value } });
      return;
    }
    if (member.kind !== "objectField" && member.kind !== "openField") {
      throw new RuntimeRefusal("Assignment target is not a writable chart field");
    }
    const receivers = this.value(target.receiver);
    const values = Array.isArray(receivers) ? receivers : [receivers];
    const records = values.flatMap((entry) => {
      if (isRecord(entry)) {
        return [{ record: entry, id: isChartObjectId(entry.id) ? entry.id : undefined }];
      }
      if (typeof entry === "string" && member.kind === "objectField") {
        const id = entry as ChartObjectId;
        const record = recordOfId(this.state.chart, member.object, id);
        return record === undefined ? [] : [{ record, id }];
      }
      return [];
    });
    const located: (LocatedRecord & { readonly field: string })[] = records.map(
      ({ record, id }) => {
        const object = member.kind === "objectField" ? member.object : this.objectOfRecord(record);
        if (!object) {
          throw new RuntimeRefusal("Assignment target names no chart object");
        }
        return {
          object,
          record,
          field: member.kind === "objectField" ? member.hostKey : member.name,
          id,
        };
      },
    );
    if (located.length === 0) {
      throw new RuntimeRefusal("Assignment target did not address any chart object");
    }
    const updates: Record<
      ChartObjectName,
      { id: ChartObjectId; patch: Record<string, unknown> }[]
    > = { lines: [], notes: [], events: [] };
    for (const entry of located) {
      const coerced =
        entry.object === "lines"
          ? value
          : coerceField(entry.object, entry.field, entry.record[entry.field], value);
      if (entry.id === undefined) {
        entry.record[entry.field] = coerced;
        continue;
      }
      updates[entry.object].push({ id: entry.id, patch: { [entry.field]: coerced } });
    }
    for (const family of ["lines", "notes", "events"] as const) {
      if (updates[family].length > 0) {
        this.transaction({ [family]: { update: updates[family] } });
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
   * Apply one transaction request to the detached chart, keeping the ids that survive.
   *
   * Returns the ids the request created, in the order the kernel reported them: a
   * create statement needs the handle of the object it just made, and diffing the
   * chart's identity set is the only way to learn an id the host assigned.
   */
  private transaction(request: ChartTransactionRequest): ChartObjectId[] {
    if (!isChartTransactionRequest(request)) {
      throw new RuntimeRefusal("Script write is not a valid chart transaction");
    }
    const before = collectChartObjectIds(this.state.chart);
    const chart = transactionChart(this.state.chart);
    const state: MutableTransactionState = {
      chart,
      issues: [],
      affected: [],
      usedIds: collectChartObjectIds(chart),
      relationTouched: new Set(),
      clonedLines: new Set(),
    };
    applyRequest(state, request);
    if (state.issues.length > 0) {
      throw new RuntimeRefusal(issueReason(state.issues[0]), state.issues);
    }
    normalizeChartObjectIds(chart);
    assertChart(chart);
    for (const id of state.affected) {
      this.state.affectedObjectIds.add(id);
    }
    const existing = collectChartObjectIds(chart);
    const created = state.affected.filter((id) => existing.has(id) && !before.has(id));
    this.state.chart = chart;
    this.state.changedObjectIds = new Set(state.affected.filter((id) => existing.has(id)));
    this.state.currentObjectIds = new Set(
      [...this.state.currentObjectIds].filter((id) => existing.has(id)),
    );
    return created;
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
