/* eslint-disable max-lines -- core script analysis and IR lowering share one lowering pass. */
/**
 * The script compiler's public entry point and its only supported surface.
 *
 * `compileProgram(program, environment)` analyzes a program against the visible
 * Extension declarations and file parameters, and answers in one object: the
 * analysis of every statement, the typed program when everything type-checks,
 * every diagnostic in source order, and one boolean saying whether the program
 * may run.
 *
 * Analysis and lowering share one walk over the analyzed tree. The analyzer
 * decides what each statement means and what type each of its slots has, and
 * records the type of every expression it visited; lowering turns those recorded
 * decisions into executable IR. Nothing downstream re-infers a type, which is
 * what keeps what the editor reports and what the runtime does from ever
 * disagreeing.
 */

import type {
  Expression,
  FieldEntry,
  MutableObjectName,
  NodePath,
  Program,
  Statement,
} from "./ast.ts";
import type { Diagnostic } from "./diagnostics.ts";
import { diagnostic, normalizeDiagnostics } from "./diagnostics.ts";
import type { BodyRole, StatementAnalysis } from "./flow.ts";
import { analyzeStatements } from "./flow.ts";
import type { InferenceContext } from "./infer.ts";
import type {
  IrBody,
  IrExpression,
  IrField,
  IrStatement,
  IrTarget,
  MemberTarget,
  StatementRecord,
  TypedProgram,
} from "./ir.ts";
import type { DeclarationSnapshot } from "./registry.ts";
import { registryFrom } from "./registry.ts";
import { createField, updateField } from "./schema.ts";
import { createRootScope, declaringScope, lookup, openScope, type Scope } from "./scopes.ts";
import type { MemberResolution, MemberSource } from "./symbols.ts";
import { resolveMember } from "./symbols.ts";
import {
  ERROR_TYPE,
  type ChartObjectName,
  objectType,
  type ObjectName,
  type Type,
} from "./types.ts";

/** Lower a known entity-id target family while leaving dynamic parameters to runtime. */
function staticBatchTargetKind(type: Type | undefined): "notes" | "events" | undefined {
  const entity =
    type?.kind === "entityId"
      ? type.entity
      : type?.kind === "array" && type.element.kind === "entityId"
        ? type.element.entity
        : undefined;
  return entity === "note" ? "notes" : entity === "event" ? "events" : undefined;
}

/** Everything a program is compiled against. */
export interface CompileEnvironment {
  /** The Extension declarations visible to the program. */
  readonly declarations: DeclarationSnapshot;
  /** The declared type of every file-level parameter. */
  readonly parameters: ReadonlyMap<string, Type>;
}

/** The compiler's answer. */
export interface CompileResult {
  /** Every statement, in path order, including nested bodies. */
  readonly analysis: readonly StatementRecord[];
  /** The executable form; present only when the program type-checks. */
  readonly typedProgram: TypedProgram | undefined;
  /** Every diagnostic, in source order. */
  readonly diagnostics: readonly Diagnostic[];
  /** Whether the program may run. */
  readonly canExecute: boolean;
}

/** Compile one program against one environment. */
export function compileProgram(program: Program, environment: CompileEnvironment): CompileResult {
  const members: MemberSource = registryFrom(environment.declarations);
  const root = createRootScope(environment.parameters);
  const procedures = program.procedures ?? [];
  const procedureIds = new Set(procedures.map((procedure) => procedure.id));
  const context: InferenceContext = {
    members,
    parameters: environment.parameters,
    scope: root,
    procedureIds,
    expressionTypes: new WeakMap(),
    expressionScopes: new WeakMap(),
  };
  const mainExit: { current?: Scope } = {};
  const analyses = analyzeStatements(context, program.statements, root, EMPTY_PATH, mainExit);
  const procedureBase = mainExit.current ?? root;
  const procedureAnalyses = procedures.map((procedure) => ({
    procedure,
    analyses: analyzeStatements(
      context,
      procedure.statements,
      openScope(procedureBase, Object.freeze([`procedure:${procedure.id}`])),
      Object.freeze([`procedure:${procedure.id}`]),
    ),
  }));
  const diagnostics = normalizeDiagnostics([
    ...collectDiagnostics(analyses),
    ...procedureAnalyses.flatMap((entry) => collectDiagnostics(entry.analyses)),
  ]);
  const analysis = Object.freeze([
    ...flatten(analyses),
    ...procedureAnalyses.flatMap((entry) => flatten(entry.analyses)),
  ]);
  if (diagnostics.length > 0) {
    return Object.freeze({
      analysis,
      typedProgram: undefined,
      diagnostics: Object.freeze(diagnostics),
      canExecute: false,
    });
  }
  const lowering = new Lowering(context);
  const statements = lowering.statements(program.statements, analyses);
  const typedProcedures = procedureAnalyses.map(({ procedure, analyses: procedureStatements }) => ({
    id: procedure.id,
    statements: Object.freeze(lowering.statements(procedure.statements, procedureStatements)),
  }));
  const typedProgram: TypedProgram = Object.freeze({
    statements: Object.freeze(statements),
    ...(typedProcedures.length > 0 ? { procedures: Object.freeze(typedProcedures) } : {}),
    frames: lowering.frameCount,
    index: analysis,
  });
  return Object.freeze({
    analysis,
    typedProgram,
    diagnostics: Object.freeze(diagnostics),
    canExecute: true,
  });
}

const EMPTY_PATH: NodePath = Object.freeze([]);

/** Collect the diagnostics of a whole analysis tree, in walk order. */
function collectDiagnostics(analyses: readonly StatementAnalysis[]): Diagnostic[] {
  const all: Diagnostic[] = [];
  const visit = (items: readonly StatementAnalysis[]): void => {
    for (const item of items) {
      all.push(...item.diagnostics);
      for (const body of item.children.values()) {
        visit(body);
      }
    }
  };
  visit(analyses);
  return all;
}

/** Flatten the analysis tree into a stable, path-ordered editor index. */
function flatten(analyses: readonly StatementAnalysis[]): StatementRecord[] {
  const records: StatementRecord[] = [];
  const visit = (items: readonly StatementAnalysis[]): void => {
    for (const item of items) {
      records.push(
        Object.freeze({
          path: item.path,
          op: item.op,
          state: item.state,
          blockedBy: item.blockedBy,
          diagnostics: item.diagnostics,
          bindings: Object.freeze(
            [...item.entry.bindings.values()].map((binding) =>
              Object.freeze({ name: binding.name, type: binding.type, bindTo: binding.bindTo }),
            ),
          ),
          types: item.types,
          writeType: item.writeType,
        }),
      );
      for (const body of item.children.values()) {
        visit(body);
      }
    }
  };
  visit(analyses);
  return records.sort((left, right) => comparePaths(left.path, right.path));
}

/** A stable string for a node path, used as a map key. */
export function pathKey(path: NodePath): string {
  return path.join("/");
}

const BODY_ROLE_ORDER: Readonly<Record<string, number>> = Object.freeze({
  then: 0,
  otherwise: 1,
  body: 2,
});

/** Order two node paths structurally, keeping `then` before `otherwise` and parents before children. */
export function comparePaths(left: NodePath, right: NodePath): number {
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const leftPart = left[index];
    const rightPart = right[index];
    if (typeof leftPart === "number" && typeof rightPart === "number") {
      if (leftPart !== rightPart) {
        return leftPart - rightPart;
      }
      continue;
    }
    const leftKey = String(leftPart);
    const rightKey = String(rightPart);
    if (leftKey === rightKey) {
      continue;
    }
    const leftRole = BODY_ROLE_ORDER[leftKey];
    const rightRole = BODY_ROLE_ORDER[rightKey];
    if (leftRole !== undefined && rightRole !== undefined && leftRole !== rightRole) {
      return leftRole - rightRole;
    }
    return leftKey < rightKey ? -1 : 1;
  }
  return left.length - right.length;
}

/**
 * Lowering turns analyzed statements into executable IR.
 *
 * It runs only on a program whose analysis found no diagnostics, so it never
 * invents one. Everything it needs was decided by the analyzer: each statement's
 * slot types, each expression's type, and — through the analyzer's scopes —
 * which frame owns a binding. A frame is allocated the first time a binding is
 * addressed, from the scope that declared the name, so two bodies that both
 * declare `x` address two frames and a `set` from either one addresses the single
 * frame that first declared it.
 *
 * A member read records the object type the analyzer looked the member up on.
 * When the receiver denotes a chart *array*, a read projects the field onto each
 * element (`elementOf`), while a write on the same path chooses the whole array
 * as its container; recording both facts is what lets the runtime tell
 * `selection.notes.positionX` from an intended write to the array object.
 */
class Lowering {
  private allocated = 0;
  private readonly frameIds = new WeakMap<object, number>();
  private readonly context: InferenceContext;

  constructor(context: InferenceContext) {
    this.context = context;
    this.frameIds.set(context.scope.frameKey, 0);
  }

  /** The number of frames the lowered program addresses, including the program scope. */
  get frameCount(): number {
    return this.allocated + 1;
  }

  /** Lower one statement list against the analyses that describe it. */
  statements(
    statements: readonly Statement[],
    analyses: readonly StatementAnalysis[],
  ): IrStatement[] {
    return statements.map((statement, index) => this.statement(statement, analyses[index]));
  }

  /** Lower one statement. */
  private statement(statement: Statement, analysis: StatementAnalysis): IrStatement {
    const common = {
      path: analysis.path,
      state: analysis.state,
      blockedBy: analysis.blockedBy,
      diagnostics: analysis.diagnostics,
    };
    switch (statement.op) {
      case "assign":
        return Object.freeze({
          op: "assign",
          ...common,
          target: this.target(statement.target, analysis),
          value: this.expression(statement.value, analysis.types.get("value")),
        });
      case "define":
        return Object.freeze({
          op: "define",
          ...common,
          name: statement.name,
          frame: this.frameOf(analysis.exit, statement.name),
          value: this.expression(statement.value, analysis.types.get("value")),
        });
      case "set":
        return Object.freeze({
          op: "set",
          ...common,
          name: statement.name,
          frame: this.frameOf(analysis.exit, statement.name),
          value: this.expression(statement.value, analysis.types.get("value")),
        });
      case "notice":
        return Object.freeze({ op: "notice", ...common, message: statement.message });
      case "goto":
        return Object.freeze({ op: "goto", ...common, target: statement.target });
      case "if":
        return Object.freeze({
          op: "if",
          ...common,
          condition: this.expression(statement.condition, analysis.types.get("condition")),
          then: this.body(statement.then, analysis, "then"),
          otherwise: statement.otherwise
            ? this.body(statement.otherwise, analysis, "otherwise")
            : undefined,
        });
      case "forEach": {
        const sourceType = analysis.types.get("source") ?? ERROR_TYPE;
        return Object.freeze({
          op: "forEach",
          ...common,
          source: this.expression(statement.source, analysis.types.get("source")),
          sourceType,
          binding: statement.binding,
          frame: this.bindingFrame(analysis, "body", statement.binding),
          body: this.body(statement.body, analysis, "body"),
        });
      }
      case "repeat":
        return Object.freeze({
          op: "repeat",
          ...common,
          count: this.expression(statement.count, analysis.types.get("count")),
          body: this.body(statement.body, analysis, "body"),
        });
      case "create":
        return Object.freeze({
          op: "create",
          ...common,
          object: statement.object,
          binding: statement.binding,
          frame: this.frameOf(analysis.exit, statement.binding),
          fields: this.fields(statement.object, statement.fields, analysis, true),
        });
      case "update":
        return Object.freeze({
          op: "update",
          ...common,
          object: statement.object,
          id: this.expression(statement.id, analysis.types.get("id")),
          fields: this.fields(statement.object, statement.fields, analysis, false),
        });
      case "delete":
        return Object.freeze({
          op: "delete",
          ...common,
          object: statement.object,
          id: this.expression(statement.id, analysis.types.get("id")),
        });
      case "move":
        return Object.freeze({
          op: "move",
          ...common,
          object: statement.object,
          id: this.expression(statement.id, analysis.types.get("id")),
          ...(statement.lineId === undefined
            ? {}
            : { lineId: this.expression(statement.lineId, analysis.types.get("lineId")) }),
          ...(statement.lineIndex === undefined
            ? {}
            : { lineIndex: this.expression(statement.lineIndex, analysis.types.get("lineIndex")) }),
          ...(statement.eventType === undefined
            ? {}
            : { eventType: this.expression(statement.eventType, analysis.types.get("eventType")) }),
          ...(statement.layer === undefined
            ? {}
            : { layer: this.expression(statement.layer, analysis.types.get("layer")) }),
          fields: statement.fields
            ? this.fields(statement.object, statement.fields, analysis, false)
            : Object.freeze([]),
        });
      case "clone":
        return Object.freeze({
          op: "clone",
          ...common,
          object: statement.object,
          id: this.expression(statement.id, analysis.types.get("id")),
          ...(statement.lineId === undefined
            ? {}
            : { lineId: this.expression(statement.lineId, analysis.types.get("lineId")) }),
          ...(statement.lineIndex === undefined
            ? {}
            : { lineIndex: this.expression(statement.lineIndex, analysis.types.get("lineIndex")) }),
          ...(statement.eventType === undefined
            ? {}
            : { eventType: this.expression(statement.eventType, analysis.types.get("eventType")) }),
          ...(statement.layer === undefined
            ? {}
            : { layer: this.expression(statement.layer, analysis.types.get("layer")) }),
          fields: statement.fields
            ? this.fields(statement.object, statement.fields, analysis, false)
            : Object.freeze([]),
          ...(statement.as === undefined
            ? {}
            : { as: statement.as, frame: this.frameOf(analysis.exit, statement.as) }),
        });
      case "setSelection":
        return Object.freeze({
          op: "setSelection",
          ...common,
          mode: statement.mode,
          ...(statement.target === undefined
            ? {}
            : { target: this.expression(statement.target, analysis.types.get("target")) }),
          ...(statement.object === undefined ? {} : { object: statement.object }),
        });
      case "switchLine":
        return Object.freeze({
          op: "switchLine",
          ...common,
          target: this.expression(statement.target, analysis.types.get("target")),
        });
      case "setBpm":
        return Object.freeze({
          op: "setBpm",
          ...common,
          action: statement.action ?? "set",
          startTime: this.expression(statement.startTime, analysis.types.get("startTime")),
          ...(statement.bpm === undefined
            ? {}
            : { bpm: this.expression(statement.bpm, analysis.types.get("bpm")) }),
        });
      case "lineGroup":
        return Object.freeze({
          op: "lineGroup",
          ...common,
          action: statement.action,
          group: this.expression(statement.group, analysis.types.get("group")),
          ...(statement.lines === undefined
            ? {}
            : { lines: this.expression(statement.lines, analysis.types.get("lines")) }),
        });
      case "marker":
        return Object.freeze({
          op: "marker",
          ...common,
          action: statement.action,
          ...(statement.id === undefined
            ? {}
            : { id: this.expression(statement.id, analysis.types.get("id")) }),
          ...(statement.beat === undefined
            ? {}
            : { beat: this.expression(statement.beat, analysis.types.get("beat")) }),
          ...(statement.name === undefined
            ? {}
            : { name: this.expression(statement.name, analysis.types.get("name")) }),
          ...(statement.color === undefined
            ? {}
            : { color: this.expression(statement.color, analysis.types.get("color")) }),
          ...(statement.action !== "create" || statement.as === undefined
            ? {}
            : { as: statement.as, frame: this.frameOf(analysis.exit, statement.as) }),
        });
      case "batchEdit":
        return Object.freeze({
          op: "batchEdit",
          ...common,
          target: this.expression(statement.target, analysis.types.get("target")),
          kind: staticBatchTargetKind(analysis.types.get("target")),
          recipe: statement.recipe,
        });
      case "cloneEvents":
        return Object.freeze({
          op: "cloneEvents",
          ...common,
          target: this.expression(statement.target, analysis.types.get("target")),
          kind: staticBatchTargetKind(analysis.types.get("target")) as "events" | undefined,
          recipe: statement.recipe,
        });
      case "shaderEvent":
      case "effect":
        return Object.freeze({
          op: statement.op,
          ...common,
          action: statement.action,
          ...(statement.id === undefined
            ? {}
            : { id: this.expression(statement.id, analysis.types.get("id")) }),
          ...(statement.shader === undefined
            ? {}
            : { shader: this.expression(statement.shader, analysis.types.get("shader")) }),
          ...(statement.line === undefined
            ? {}
            : { line: this.expression(statement.line, analysis.types.get("line")) }),
          ...(statement.startTime === undefined
            ? {}
            : { startTime: this.expression(statement.startTime, analysis.types.get("startTime")) }),
          ...(statement.endTime === undefined
            ? {}
            : { endTime: this.expression(statement.endTime, analysis.types.get("endTime")) }),
          ...(statement.global === undefined
            ? {}
            : { global: this.expression(statement.global, analysis.types.get("global")) }),
          ...(statement.order === undefined
            ? {}
            : { order: this.expression(statement.order, analysis.types.get("order")) }),
          vars: Object.freeze(
            (statement.vars ?? []).map((entry, index) =>
              Object.freeze({
                field: entry.field,
                hostKey: entry.field,
                address: undefined,
                value: this.expression(entry.value, analysis.types.get(`var${index}`)),
              }),
            ),
          ),
          ...(statement.action !== "create" || statement.as === undefined
            ? {}
            : { as: statement.as, frame: this.frameOf(analysis.exit, statement.as) }),
        });
      case "blockArea":
        return Object.freeze({
          op: "blockArea",
          ...common,
          action: statement.action,
          ...(statement.target === undefined
            ? {}
            : { target: this.expression(statement.target, analysis.types.get("target")) }),
          fields: Object.freeze(
            (statement.fields ?? []).map((entry, index) =>
              Object.freeze({
                field: entry.field,
                hostKey: entry.field,
                address: undefined,
                value: this.expression(entry.value, analysis.types.get(`field${index}`)),
              }),
            ),
          ),
          ...(statement.startTime === undefined
            ? {}
            : { startTime: this.expression(statement.startTime, analysis.types.get("startTime")) }),
          ...(statement.endTime === undefined
            ? {}
            : { endTime: this.expression(statement.endTime, analysis.types.get("endTime")) }),
          ...(statement.readyFlash === undefined
            ? {}
            : {
                readyFlash: this.expression(statement.readyFlash, analysis.types.get("readyFlash")),
              }),
          ...(statement.readyFlashBeats === undefined
            ? {}
            : {
                readyFlashBeats: this.expression(
                  statement.readyFlashBeats,
                  analysis.types.get("readyFlashBeats"),
                ),
              }),
          ...(statement.replace === undefined
            ? {}
            : { replace: this.expression(statement.replace, analysis.types.get("replace")) }),
          ...(statement.track === undefined
            ? {}
            : { track: this.expression(statement.track, analysis.types.get("track")) }),
          ...(statement.mode === undefined
            ? {}
            : { mode: this.expression(statement.mode, analysis.types.get("mode")) }),
          ...(statement.startValue === undefined
            ? {}
            : {
                startValue: this.expression(statement.startValue, analysis.types.get("startValue")),
              }),
          ...(statement.endValue === undefined
            ? {}
            : { endValue: this.expression(statement.endValue, analysis.types.get("endValue")) }),
          ...(statement.easingType === undefined
            ? {}
            : {
                easingType: this.expression(statement.easingType, analysis.types.get("easingType")),
              }),
          ...(statement.action !== "create" || statement.as === undefined
            ? {}
            : { as: statement.as, frame: this.frameOf(analysis.exit, statement.as) }),
        });
    }
  }

  /**
   * Lower one filled record, resolving each field to the shape the runtime needs.
   *
   * The schema decision — which chart property a field writes, and whether it
   * addresses the object instead — is recorded here so the runtime never looks a
   * field name up again.
   */
  private fields(
    object: MutableObjectName,
    entries: readonly FieldEntry[],
    analysis: StatementAnalysis,
    forCreate: boolean,
  ): IrField[] {
    const lookup = forCreate ? createField : updateField;
    return entries.map((entry, index) => {
      const declared = lookup(object, entry.field);
      return Object.freeze({
        field: entry.field,
        hostKey: declared?.hostKey,
        address: declared?.address,
        value: this.expression(entry.value, analysis.types.get(`field${index}`)),
      });
    });
  }

  /** Lower one statement body from the analyses nested under its owner. */
  private body(statements: readonly Statement[], owner: StatementAnalysis, role: BodyRole): IrBody {
    const nested = owner.children.get(role) ?? [];
    const lowered = statements.map((statement, index) => this.statement(statement, nested[index]));
    return Object.freeze({
      state: lowered.every((item) => item.state === "valid") ? "valid" : "unavailable",
      blockedBy: lowered.find((item) => item.blockedBy)?.blockedBy,
      statements: Object.freeze(lowered),
    });
  }

  /** Lower one assignment target to its write surface. */
  private target(
    target: Extract<Expression, { kind: "member" | "index" }>,
    analysis: StatementAnalysis,
  ): IrTarget {
    const writeType = analysis.writeType ?? ERROR_TYPE;
    if (target.kind === "index") {
      return Object.freeze({
        kind: "index",
        writeType,
        receiver: this.expression(target.receiver, analysis.types.get("receiver")),
        index: this.expression(target.index, analysis.types.get("index")),
      });
    }
    const receiverType = analysis.types.get("receiver") ?? ERROR_TYPE;
    const resolved = this.memberTarget(receiverType, target.name, false);
    return Object.freeze({
      kind: "member",
      writeType,
      receiver: this.expression(target.receiver, receiverType),
      target: resolved.target,
      object: resolved.object,
    });
  }

  /**
   * Resolve how one member is read or written at run time.
   *
   * `receiverType` is the type the analyzer looked the member up on. `forRead` is
   * true only for a member read, where a chart array receiver projects the field
   * onto its elements; a write uses the array itself as the container.
   */
  private memberTarget(
    receiverType: Type,
    name: string,
    forRead: boolean,
  ): { readonly target: MemberTarget; readonly object: ChartObjectName | undefined } {
    if (chartArrayOfType(receiverType)) {
      const object = chartObjectOf(receiverType);
      return {
        target: Object.freeze({
          kind: "objectField",
          object,
          field: name,
          hostKey: hostKeyOf(object, name),
          elementOf: forRead,
        }),
        object,
      };
    }
    const schemaReceiver =
      receiverType.kind === "entityId"
        ? objectType(
            receiverType.entity === "line"
              ? "lines"
              : receiverType.entity === "note"
                ? "notes"
                : "events",
          )
        : receiverType;
    if (schemaReceiver.kind !== "object") {
      return { target: Object.freeze({ kind: "openField", name }), object: undefined };
    }
    const resolution: MemberResolution = resolveMember(
      this.context.members,
      schemaReceiver.name,
      name,
    );
    if (resolution.status === "open") {
      return { target: Object.freeze({ kind: "openField", name }), object: undefined };
    }
    if (schemaReceiver.name === "lines" && (name === "notes" || name === "events")) {
      return {
        target: Object.freeze({ kind: "lineChildren", object: name }),
        object: name,
      };
    }
    if (schemaReceiver.name === "chart" && name === "bpmList") {
      return {
        target: Object.freeze({ kind: "bpmList" }),
        object: undefined,
      };
    }
    if (schemaReceiver.name === "chart" && name === "lineGroups") {
      return {
        target: Object.freeze({ kind: "chartLineGroups" }),
        object: undefined,
      };
    }
    if (schemaReceiver.name === "chart" && name === "markers") {
      return {
        target: Object.freeze({ kind: "chartMarkers" }),
        object: undefined,
      };
    }
    if (schemaReceiver.name === "chart" && (name === "effects" || name === "shaderEvents")) {
      return {
        target: Object.freeze({ kind: "chartEffects", source: name }),
        object: undefined,
      };
    }
    if (schemaReceiver.name === "chart" && name === "blockAreas") {
      return {
        target: Object.freeze({ kind: "chartBlockAreas" }),
        object: undefined,
      };
    }
    if (schemaReceiver.name === "chart" && name === "division") {
      return {
        target: Object.freeze({ kind: "chartDivision" }),
        object: undefined,
      };
    }
    if (schemaReceiver.name === "bpm" && (name === "startTime" || name === "bpm")) {
      return {
        target: Object.freeze({ kind: "bpmField", hostKey: name }),
        object: undefined,
      };
    }
    if (
      schemaReceiver.name === "controlPoint" &&
      (name === "x" ||
        name === "alpha" ||
        name === "pos" ||
        name === "size" ||
        name === "skew" ||
        name === "y" ||
        name === "easing")
    ) {
      return {
        target: Object.freeze({ kind: "controlPointField", hostKey: name }),
        object: undefined,
      };
    }
    if (
      schemaReceiver.name === "marker" &&
      (name === "id" || name === "beat" || name === "name" || name === "color")
    ) {
      return {
        target: Object.freeze({ kind: "markerField", hostKey: name }),
        object: undefined,
      };
    }
    if (
      schemaReceiver.name === "shaderEffect" &&
      (name === "id" ||
        name === "shader" ||
        name === "line" ||
        name === "startTime" ||
        name === "endTime" ||
        name === "global" ||
        name === "order")
    ) {
      return {
        target: Object.freeze({ kind: "shaderEffectField", hostKey: name }),
        object: undefined,
      };
    }
    if (
      schemaReceiver.name === "blockArea" &&
      (name === "id" ||
        name === "index" ||
        name === "Name" ||
        name === "name" ||
        name === "color" ||
        name === "isInvert" ||
        name === "appearTime" ||
        name === "disappearTime" ||
        name === "left" ||
        name === "right" ||
        name === "bottom" ||
        name === "top" ||
        name === "centerX" ||
        name === "centerY" ||
        name === "width" ||
        name === "height" ||
        name === "isUnitSize" ||
        name === "intervalCount" ||
        name === "eventCount")
    ) {
      return {
        target: Object.freeze({ kind: "blockAreaField", hostKey: name }),
        object: undefined,
      };
    }
    if (resolution.status === "read" && chartArrayOfType(resolution.type)) {
      const object = chartObjectOf(resolution.type);
      return { target: Object.freeze({ kind: "chartArray", object }), object };
    }
    if (schemaReceiver.name === "metadata") {
      return { target: Object.freeze({ kind: "metadataField", hostKey: name }), object: undefined };
    }
    if (isChartObjectName(schemaReceiver.name)) {
      return {
        target: Object.freeze({
          kind: "objectField",
          object: schemaReceiver.name,
          field: name,
          hostKey: hostKeyOf(schemaReceiver.name, name),
          elementOf: false,
        }),
        object: schemaReceiver.name,
      };
    }
    if (chartArrayOfType(receiverType)) {
      const object = chartObjectOf(receiverType);
      return {
        target: Object.freeze({
          kind: "objectField",
          object,
          field: name,
          hostKey: hostKeyOf(object, name),
          elementOf: forRead,
        }),
        object,
      };
    }
    return {
      target: Object.freeze({ kind: "extensionField", object: schemaReceiver.name, name }),
      object: undefined,
    };
  }

  /** Lower one expression to its executable form. */
  private expression(expression: Expression, type: Type | undefined): IrExpression {
    const resolved = type ?? ERROR_TYPE;
    switch (expression.kind) {
      case "literal":
        return Object.freeze({ kind: "literal", type: resolved, value: expression.value });
      case "target": {
        const frame =
          expression.target.mode === "binding"
            ? this.frameOf(this.scopeOf(expression), expression.target.name)
            : undefined;
        return Object.freeze({
          kind: "target",
          type: resolved,
          entity: expression.entity,
          target: expression.target,
          ...(frame === undefined ? {} : { frame }),
        });
      }
      case "parameter":
        return Object.freeze({ kind: "parameter", type: resolved, name: expression.name });
      case "identifier": {
        if (
          expression.name === "selection" ||
          expression.name === "chart" ||
          expression.name === "metadata"
        ) {
          return Object.freeze({ kind: "constant", type: resolved, name: expression.name });
        }
        // Check lexical scopes before file parameters so loop variables and local
        // definitions shadow identically named parameters consistently with inference.
        const scope = this.scopeOf(expression);
        const found = lookup(scope, expression.name);
        if (found && found.binding.bindTo !== "parameter") {
          return Object.freeze({
            kind: "binding",
            type: resolved,
            name: expression.name,
            frame: this.frameOf(scope, expression.name),
          });
        }
        if (this.context.parameters.has(expression.name)) {
          return Object.freeze({ kind: "parameter", type: resolved, name: expression.name });
        }
        return Object.freeze({
          kind: "binding",
          type: resolved,
          name: expression.name,
          frame: this.frameOf(scope, expression.name),
        });
      }
      case "member":
        return Object.freeze({
          kind: "member",
          type: resolved,
          receiver: this.expression(expression.receiver, this.typeOf(expression.receiver)),
          target: this.memberTarget(
            this.typeOf(expression.receiver) ?? ERROR_TYPE,
            expression.name,
            true,
          ).target,
        });
      case "index":
        return Object.freeze({
          kind: "index",
          type: resolved,
          receiver: this.expression(expression.receiver, this.typeOf(expression.receiver)),
          index: this.expression(expression.index, this.typeOf(expression.index)),
        });
      case "binary":
        return Object.freeze({
          kind: "binary",
          type: resolved,
          operator: expression.operator,
          left: this.expression(expression.left, this.typeOf(expression.left)),
          right: this.expression(expression.right, this.typeOf(expression.right)),
        });
      case "unary":
        return Object.freeze({
          kind: "unary",
          type: resolved,
          operator: expression.operator,
          operand: this.expression(expression.operand, this.typeOf(expression.operand)),
        });
      case "method":
        return Object.freeze({
          kind: "method",
          type: resolved,
          receiver: this.expression(expression.receiver, this.typeOf(expression.receiver)),
          method: expression.method,
          field: methodField(expression.args),
          args: Object.freeze(
            expression.args.map((argument) => this.expression(argument, this.typeOf(argument))),
          ),
        });
      case "conditional":
        return Object.freeze({
          kind: "conditional",
          type: resolved,
          condition: this.expression(expression.condition, this.typeOf(expression.condition)),
          whenTrue: this.expression(expression.whenTrue, this.typeOf(expression.whenTrue)),
          whenFalse: this.expression(expression.whenFalse, this.typeOf(expression.whenFalse)),
        });
    }
  }

  /**
   * The scope the analyzer resolved one expression in.
   *
   * A binding's frame is owned by the scope that declared it, and only the scope
   * the analyzer was in can say which one that is: a name first bound by a loop
   * header is declared in the loop's body scope, not in the program's root.
   */
  private scopeOf(expression: Expression): Scope {
    return this.context.expressionScopes?.get(expression) ?? this.context.scope;
  }

  /** The type the analyzer denoted for one expression node. */
  private typeOf(expression: Expression): Type | undefined {
    return this.context.expressionTypes?.get(expression);
  }

  /** The index of the frame that declares `name` in `scope`, allocating on first use. */
  private frameOf(scope: Scope, name: string): number {
    const declared = declaringScope(scope, name);
    if (!declared) {
      return -1;
    }
    return this.frameFor(declared);
  }

  /**
   * The frame that owns the binding one loop header introduces.
   *
   * The analyzer opens the body scope while it analyzes the body, so the frame the
   * binding lives in is only observable through a statement inside that body. An
   * empty body cannot be observed that way, and the binding is still a frame of its
   * own: a header name never resolves before its body scope opens, so a header
   * binding is always the innermost one and its frame is fresh by construction.
   */
  private bindingFrame(owner: StatementAnalysis, role: BodyRole, name: string): number {
    const body = owner.children.get(role);
    if (body?.length) {
      return this.frameOf(body[0].entry, name);
    }
    this.allocated += 1;
    return this.allocated;
  }

  /** Allocate one frame id for a lexical block, reusing it across declarations in that block. */
  private frameFor(scope: Scope): number {
    const known = this.frameIds.get(scope.frameKey);
    if (known !== undefined) {
      return known;
    }
    this.allocated += 1;
    this.frameIds.set(scope.frameKey, this.allocated);
    return this.allocated;
  }
}

/** Return whether a type is an array of opaque chart entity ids. */
function chartArrayOfType(type: Type): boolean {
  return type.kind === "array" && type.element.kind === "entityId";
}

/** The chart object family an array of entity ids carries. */
function chartObjectOf(type: Type): ChartObjectName {
  if (type.kind === "array" && type.element.kind === "entityId") {
    return type.element.entity === "line"
      ? "lines"
      : type.element.entity === "note"
        ? "notes"
        : "events";
  }
  return "notes";
}

/** Return whether a name is one of the chart object families. */
function isChartObjectName(name: string): name is ChartObjectName {
  return name === "lines" || name === "notes" || name === "events";
}

/**
 * The host field name for one script member spelling.
 *
 * A script spells a judge line's name in lower case while the chart stores it as
 * `Name`. Every other field is spelled in the chart exactly as the catalog names
 * it, so this mapping has exactly one entry.
 */
export function hostKeyOf(object: ChartObjectName, field: string): string {
  return object === "lines" && field === "name" ? "Name" : field;
}

/** The field an aggregation method reads, when its single argument names one. */
function methodField(args: readonly Expression[]): string | undefined {
  const [only] = args;
  return args.length === 1 && only?.kind === "literal" && only.literalKind === "string"
    ? String(only.value)
    : undefined;
}

/** Build a diagnostic for a refusal the host makes before running a program. */
export function hostRefusal(range: { readonly start: number; readonly end: number }): Diagnostic {
  return diagnostic("type.mismatch", range, EMPTY_PATH, {
    slot: "host",
    expected: "",
    actual: "",
  });
}

/** The host object a type names, when it names one. */
export function objectNameOfType(type: Type): ObjectName | undefined {
  return type.kind === "object" ? type.name : undefined;
}
