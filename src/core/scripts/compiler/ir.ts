/** Core script compiler module.
 * Typed IR: the compiled form the runtime executes.
 *
 * The IR is deliberately flatter than the AST. Every slot that demanded a type
 * carries that type, every binding is resolved to the frame that declared it, and
 * every member read records whether it addresses a chart array, a chart object
 * field, or an Extension property. A runtime that walks this IR never
 * re-derives a type and never asks what a name means.
 *
 * Two fields exist only to keep the runtime from re-inferring:
 * `MemberTarget.elementOf` says a read projects the elements of a chart array
 * (`selection.notes.positionX`), which is what makes a field read differ from a
 * field write on the same path; `IrTarget.object` records the chart object whose
 * field the target writes, so the runtime knows which transaction operation the
 * write belongs to. An `Invalid` node only ever appears under a statement the
 * compiler already reported, so the runtime reaches it only when the host chose
 * to run a program it was told not to run (`canExecute` false), and reports the
 * same diagnostic.
 */

import type {
  BinaryOperator,
  BlockAreaAction,
  BpmAction,
  LineGroupAction,
  MarkerAction,
  MutableObjectName,
  NodePath,
  SelectionMutationMode,
  SemanticTargetRef,
  ShaderEffectAction,
  StatementOp,
  UnaryOperator,
} from "./ast.ts";
import type { Diagnostic } from "./diagnostics.ts";
import type { StepState } from "./flow.ts";
import type { AddressSlot } from "./schema.ts";
import type { ChartObjectName, EntityName, ObjectName, Type } from "./types.ts";
import type { BatchEditRecipe, CloneParameters } from "../../edit/multiEdit/parameters.ts";

/** How one member read resolves at run time. */
export type MemberTarget =
  | { readonly kind: "chartArray"; readonly object: ChartObjectName }
  | { readonly kind: "lineChildren"; readonly object: "notes" | "events" }
  | { readonly kind: "bpmList" }
  | { readonly kind: "chartLineGroups" }
  | { readonly kind: "chartMarkers" }
  | { readonly kind: "chartEffects"; readonly source: "effects" | "shaderEvents" }
  | { readonly kind: "chartBlockAreas" }
  | { readonly kind: "chartDivision" }
  | { readonly kind: "bpmField"; readonly hostKey: "startTime" | "bpm" }
  | {
      readonly kind: "controlPointField";
      readonly hostKey: "x" | "alpha" | "pos" | "size" | "skew" | "y" | "easing";
    }
  | { readonly kind: "markerField"; readonly hostKey: "id" | "beat" | "name" | "color" }
  | {
      readonly kind: "shaderEffectField";
      readonly hostKey: "id" | "shader" | "line" | "startTime" | "endTime" | "global" | "order";
    }
  | {
      readonly kind: "blockAreaField";
      readonly hostKey:
        | "id"
        | "index"
        | "Name"
        | "name"
        | "color"
        | "isInvert"
        | "appearTime"
        | "disappearTime"
        | "left"
        | "right"
        | "bottom"
        | "top"
        | "centerX"
        | "centerY"
        | "width"
        | "height"
        | "isUnitSize"
        | "intervalCount"
        | "eventCount";
    }
  | {
      readonly kind: "objectField";
      readonly object: ChartObjectName;
      readonly field: string;
      /** The host field name, when the script spelling differs from the chart's. */
      readonly hostKey: string;
      /** Read one field from each element of a chart array instead of from the array itself. */
      readonly elementOf: boolean;
    }
  | { readonly kind: "metadataField"; readonly hostKey: string }
  | { readonly kind: "extensionField"; readonly object: ObjectName; readonly name: string }
  | { readonly kind: "openField"; readonly name: string };

/** One compiled expression. */
export type IrExpression =
  | {
      readonly kind: "literal";
      readonly type: Type;
      readonly value: number | string | boolean | readonly number[];
    }
  | {
      readonly kind: "target";
      readonly type: Type;
      readonly entity: EntityName;
      readonly target: SemanticTargetRef;
      readonly frame?: number;
    }
  | { readonly kind: "parameter"; readonly type: Type; readonly name: string }
  | { readonly kind: "binding"; readonly type: Type; readonly name: string; readonly frame: number }
  | {
      readonly kind: "constant";
      readonly type: Type;
      readonly name: "selection" | "chart" | "metadata";
    }
  | {
      readonly kind: "member";
      readonly type: Type;
      readonly receiver: IrExpression;
      readonly target: MemberTarget;
    }
  | {
      readonly kind: "index";
      readonly type: Type;
      readonly receiver: IrExpression;
      readonly index: IrExpression;
    }
  | {
      readonly kind: "binary";
      readonly type: Type;
      readonly operator: BinaryOperator;
      readonly left: IrExpression;
      readonly right: IrExpression;
    }
  | {
      readonly kind: "unary";
      readonly type: Type;
      readonly operator: UnaryOperator;
      readonly operand: IrExpression;
    }
  | {
      readonly kind: "method";
      readonly type: Type;
      readonly receiver: IrExpression;
      readonly method: string;
      /** The field an aggregation reads from each element, or undefined for every other method. */
      readonly field: string | undefined;
      readonly args: readonly IrExpression[];
    }
  | {
      readonly kind: "conditional";
      readonly type: Type;
      readonly condition: IrExpression;
      readonly whenTrue: IrExpression;
      readonly whenFalse: IrExpression;
    }
  | { readonly kind: "invalid"; readonly type: Type; readonly diagnostic: Diagnostic };

/** A compiled write target. */
export type IrTarget =
  | {
      /** Write one field of one chart object. */
      readonly kind: "member";
      readonly writeType: Type;
      readonly receiver: IrExpression;
      readonly target: MemberTarget;
      /** The chart object whose field is written, when the target addresses one. */
      readonly object: ChartObjectName | undefined;
    }
  | {
      /** Write one element of an array. */
      readonly kind: "index";
      readonly writeType: Type;
      readonly receiver: IrExpression;
      readonly index: IrExpression;
    }
  | {
      /** Write one variable in a frame. */
      readonly kind: "binding";
      readonly writeType: Type;
      readonly name: string;
      readonly frame: number;
    };

/** One field of a create or update record, with the shape lowering resolved for it. */
export interface IrField {
  /** The spelling the program wrote. */
  readonly field: string;
  /** The chart property this field writes; absent when it addresses the object. */
  readonly hostKey: string | undefined;
  /** The addressing slot this field fills; absent when it patches the record. */
  readonly address: AddressSlot | undefined;
  readonly value: IrExpression;
}

/** The body of a statement that owns one. */
export interface IrBody {
  readonly state: StepState;
  readonly blockedBy: NodePath | undefined;
  readonly statements: readonly IrStatement[];
}

/** One compiled statement. */
export type IrStatement =
  | {
      readonly op: "assign";
      readonly path: NodePath;
      readonly state: StepState;
      readonly blockedBy: NodePath | undefined;
      readonly diagnostics: readonly Diagnostic[];
      readonly target: IrTarget;
      readonly value: IrExpression;
    }
  | {
      readonly op: "define";
      readonly path: NodePath;
      readonly state: StepState;
      readonly blockedBy: NodePath | undefined;
      readonly diagnostics: readonly Diagnostic[];
      readonly name: string;
      readonly frame: number;
      readonly value: IrExpression;
    }
  | {
      readonly op: "set";
      readonly path: NodePath;
      readonly state: StepState;
      readonly blockedBy: NodePath | undefined;
      readonly diagnostics: readonly Diagnostic[];
      readonly name: string;
      readonly frame: number;
      readonly value: IrExpression;
    }
  | {
      readonly op: "notice";
      readonly path: NodePath;
      readonly state: StepState;
      readonly blockedBy: NodePath | undefined;
      readonly diagnostics: readonly Diagnostic[];
      readonly message: string;
    }
  | {
      readonly op: "goto";
      readonly path: NodePath;
      readonly state: StepState;
      readonly blockedBy: NodePath | undefined;
      readonly diagnostics: readonly Diagnostic[];
      readonly target: string;
    }
  | {
      readonly op: "if";
      readonly path: NodePath;
      readonly state: StepState;
      readonly blockedBy: NodePath | undefined;
      readonly diagnostics: readonly Diagnostic[];
      readonly condition: IrExpression;
      readonly then: IrBody;
      readonly otherwise: IrBody | undefined;
    }
  | {
      readonly op: "forEach";
      readonly path: NodePath;
      readonly state: StepState;
      readonly blockedBy: NodePath | undefined;
      readonly diagnostics: readonly Diagnostic[];
      readonly source: IrExpression;
      /** The element type the analyzer accepted for `source`; the loop binds one element of it. */
      readonly sourceType: Type;
      readonly binding: string;
      readonly frame: number;
      readonly body: IrBody;
    }
  | {
      readonly op: "repeat";
      readonly path: NodePath;
      readonly state: StepState;
      readonly blockedBy: NodePath | undefined;
      readonly diagnostics: readonly Diagnostic[];
      readonly count: IrExpression;
      readonly body: IrBody;
    }
  | {
      readonly op: "create";
      readonly path: NodePath;
      readonly state: StepState;
      readonly blockedBy: NodePath | undefined;
      readonly diagnostics: readonly Diagnostic[];
      readonly object: MutableObjectName;
      /** The variable that receives the new object's id. */
      readonly binding: string;
      readonly frame: number;
      readonly fields: readonly IrField[];
    }
  | {
      readonly op: "update";
      readonly path: NodePath;
      readonly state: StepState;
      readonly blockedBy: NodePath | undefined;
      readonly diagnostics: readonly Diagnostic[];
      readonly object: MutableObjectName;
      readonly id: IrExpression;
      readonly fields: readonly IrField[];
    }
  | {
      readonly op: "delete";
      readonly path: NodePath;
      readonly state: StepState;
      readonly blockedBy: NodePath | undefined;
      readonly diagnostics: readonly Diagnostic[];
      readonly object: MutableObjectName;
      readonly id: IrExpression;
    }
  | {
      readonly op: "move";
      readonly path: NodePath;
      readonly state: StepState;
      readonly blockedBy: NodePath | undefined;
      readonly diagnostics: readonly Diagnostic[];
      readonly object: "notes" | "events";
      readonly id: IrExpression;
      readonly lineId?: IrExpression;
      readonly lineIndex?: IrExpression;
      readonly eventType?: IrExpression;
      readonly layer?: IrExpression;
      readonly fields: readonly IrField[];
    }
  | {
      readonly op: "clone";
      readonly path: NodePath;
      readonly state: StepState;
      readonly blockedBy: NodePath | undefined;
      readonly diagnostics: readonly Diagnostic[];
      readonly object: "notes" | "events";
      readonly id: IrExpression;
      readonly lineId?: IrExpression;
      readonly lineIndex?: IrExpression;
      readonly eventType?: IrExpression;
      readonly layer?: IrExpression;
      readonly fields: readonly IrField[];
      readonly as?: string;
      readonly frame?: number;
    }
  | {
      readonly op: "setSelection";
      readonly path: NodePath;
      readonly state: StepState;
      readonly blockedBy: NodePath | undefined;
      readonly diagnostics: readonly Diagnostic[];
      readonly mode: SelectionMutationMode;
      readonly target?: IrExpression;
      readonly object?: MutableObjectName;
    }
  | {
      readonly op: "switchLine";
      readonly path: NodePath;
      readonly state: StepState;
      readonly blockedBy: NodePath | undefined;
      readonly diagnostics: readonly Diagnostic[];
      readonly target: IrExpression;
    }
  | {
      readonly op: "setBpm";
      readonly path: NodePath;
      readonly state: StepState;
      readonly blockedBy: NodePath | undefined;
      readonly diagnostics: readonly Diagnostic[];
      readonly action: BpmAction;
      readonly startTime: IrExpression;
      readonly bpm?: IrExpression;
    }
  | {
      readonly op: "lineGroup";
      readonly path: NodePath;
      readonly state: StepState;
      readonly blockedBy: NodePath | undefined;
      readonly diagnostics: readonly Diagnostic[];
      readonly action: LineGroupAction;
      readonly group: IrExpression;
      readonly lines?: IrExpression;
    }
  | {
      readonly op: "marker";
      readonly path: NodePath;
      readonly state: StepState;
      readonly blockedBy: NodePath | undefined;
      readonly diagnostics: readonly Diagnostic[];
      readonly action: MarkerAction;
      readonly id?: IrExpression;
      readonly beat?: IrExpression;
      readonly name?: IrExpression;
      readonly color?: IrExpression;
      readonly as?: string;
      readonly frame?: number;
    }
  | {
      readonly op: "batchEdit";
      readonly path: NodePath;
      readonly state: StepState;
      readonly blockedBy: NodePath | undefined;
      readonly diagnostics: readonly Diagnostic[];
      readonly target: IrExpression;
      /** Static family when the target type is known; runtime infers dynamic values. */
      readonly kind?: "notes" | "events";
      readonly recipe: BatchEditRecipe;
    }
  | {
      readonly op: "cloneEvents";
      readonly path: NodePath;
      readonly state: StepState;
      readonly blockedBy: NodePath | undefined;
      readonly diagnostics: readonly Diagnostic[];
      readonly target: IrExpression;
      /** Static family is always `events` for known clone targets. */
      readonly kind?: "events";
      readonly recipe: CloneParameters & { readonly division: number };
    }
  | {
      readonly op: "shaderEvent" | "effect";
      readonly path: NodePath;
      readonly state: StepState;
      readonly blockedBy: NodePath | undefined;
      readonly diagnostics: readonly Diagnostic[];
      readonly action: ShaderEffectAction;
      readonly id?: IrExpression;
      readonly shader?: IrExpression;
      readonly line?: IrExpression;
      readonly startTime?: IrExpression;
      readonly endTime?: IrExpression;
      readonly global?: IrExpression;
      readonly order?: IrExpression;
      readonly vars: readonly IrField[];
      readonly as?: string;
      readonly frame?: number;
    }
  | {
      readonly op: "blockArea";
      readonly path: NodePath;
      readonly state: StepState;
      readonly blockedBy: NodePath | undefined;
      readonly diagnostics: readonly Diagnostic[];
      readonly action: BlockAreaAction;
      readonly target?: IrExpression;
      readonly fields: readonly IrField[];
      readonly startTime?: IrExpression;
      readonly endTime?: IrExpression;
      readonly readyFlash?: IrExpression;
      readonly readyFlashBeats?: IrExpression;
      readonly replace?: IrExpression;
      readonly track?: IrExpression;
      readonly mode?: IrExpression;
      readonly startValue?: IrExpression;
      readonly endValue?: IrExpression;
      readonly easingType?: IrExpression;
      readonly as?: string;
      readonly frame?: number;
    };

/** One compiled program. */
export interface TypedProgram {
  /** The program's statements, in order. */
  readonly statements: readonly IrStatement[];
  /** Named yellow procedures entered only by goto; main statements are the entry. */
  readonly procedures?: readonly {
    readonly id: string;
    readonly statements: readonly IrStatement[];
  }[];
  /** One entry per lexical frame; index zero is the program scope. */
  readonly frames: number;
  /** Every statement in program order, including nested bodies, for editor surfaces. */
  readonly index: readonly StatementRecord[];
}

/** The editor-facing record for one statement. */
export interface StatementRecord {
  readonly path: NodePath;
  readonly op: StatementOp;
  readonly state: StepState;
  readonly blockedBy: NodePath | undefined;
  readonly diagnostics: readonly Diagnostic[];
  /** Visible lexical bindings at statement entry, projected for editor consumers. */
  readonly bindings: readonly {
    readonly name: string;
    readonly type: Type;
    readonly bindTo: string;
  }[];
  /** Compiler-inferred types for the statement's named slots. */
  readonly types: ReadonlyMap<string, Type>;
  /** Compiler-inferred write type for an assignment target, when present. */
  readonly writeType: Type | undefined;
}
