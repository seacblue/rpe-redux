/** Core script compiler module.
 * The canonical script AST the compiler consumes.
 *
 * Two rules shape this file. First, an expression that reads a chart array is
 * ordinary member access: `selection.notes` is `member(member(selection,
 * "notes"))`, never a special collection node, so the compiler has one path for
 * every property read. Second, every node carries a `range` into the source the
 * node was parsed from, so a diagnostic always points at the text it is about.
 *
 * The AST is the compiler's input and the editor's storage format. It is not the
 * legacy step vocabulary in `steps.ts`: nodes named `collection`, `binding`,
 * `field`, or a `kind + field + target` assignment do not exist here, and
 * `astGuards.ts` rejects anything that tries to enter as one.
 */

/** A half-open range into the source text a node was parsed from. */
export interface SourceRange {
  /** Inclusive character offset of the first character. */
  readonly start: number;
  /** Exclusive character offset just past the last character. */
  readonly end: number;
}

/** A source range whose origin is known, for objects built by the editor rather than parsed. */
export const SYNTHETIC_RANGE: SourceRange = Object.freeze({ start: 0, end: 0 });

import type { BatchEditRecipe, CloneParameters } from "../../edit/multiEdit/parameters.ts";

/** The primitive literal spellings the parser produces. */
export type LiteralKind = "number" | "string" | "boolean" | "beat" | "numberList" | "entityId";

/** A literal value. Beat literals are stored in their canonical triple form. */
export type LiteralValue = number | string | boolean | readonly number[];

/** A literal expression. */
export interface LiteralExpression {
  readonly kind: "literal";
  readonly literalKind: LiteralKind;
  readonly value: LiteralValue;
  /** Entity family carried by an entityId literal. */
  readonly entity?: "line" | "note" | "event";
  readonly range: SourceRange;
}

/** A reference to a file-level parameter, resolved from the script's parameters. */
export interface ParameterExpression {
  readonly kind: "parameter";
  readonly name: string;
  readonly range: SourceRange;
}

/** A reference to a name in the enclosing lexical scope. */
export interface IdentifierExpression {
  readonly kind: "identifier";
  readonly name: string;
  readonly range: SourceRange;
}

/** Read a named member of a value. Chart array reads and user fields both use this. */
export interface MemberExpression {
  readonly kind: "member";
  readonly receiver: Expression;
  readonly name: string;
  readonly range: SourceRange;
}

/** Read the element at a position. */
export interface IndexExpression {
  readonly kind: "index";
  readonly receiver: Expression;
  readonly index: Expression;
  readonly range: SourceRange;
}

/** The operators the runtime implements. */
export type BinaryOperator =
  | "add"
  | "subtract"
  | "multiply"
  | "divide"
  | "modulo"
  | "equal"
  | "notEqual"
  | "less"
  | "lessOrEqual"
  | "greater"
  | "greaterOrEqual"
  | "and"
  | "or";

/** A binary expression. */
export interface BinaryExpression {
  readonly kind: "binary";
  readonly operator: BinaryOperator;
  readonly left: Expression;
  readonly right: Expression;
  readonly range: SourceRange;
}

/** The boolean and numeric prefix operators. */
export type UnaryOperator = "negate" | "not";

/** A unary expression. */
export interface UnaryExpression {
  readonly kind: "unary";
  readonly operator: UnaryOperator;
  readonly operand: Expression;
  readonly range: SourceRange;
}

/** A method call: receiver, method name, and arguments. */
export interface MethodExpression {
  readonly kind: "method";
  readonly receiver: Expression;
  readonly method: string;
  readonly args: readonly Expression[];
  readonly range: SourceRange;
}

/** `when <condition> then <value> else <value>`. */
export interface ConditionalExpression {
  readonly kind: "conditional";
  readonly condition: Expression;
  readonly whenTrue: Expression;
  readonly whenFalse: Expression;
  readonly range: SourceRange;
}

/** A portable semantic target reference resolved to a runtime entity id when executed. */
export type SemanticTargetRef =
  | { readonly mode: "binding"; readonly name: string }
  | { readonly mode: "param"; readonly name: string }
  | {
      readonly mode: "selection";
      readonly entity: "line" | "note" | "event";
      readonly index?: number;
    }
  | { readonly mode: "lineByIndex"; readonly index: number }
  | { readonly mode: "lineByName"; readonly name: string };

/** A semantic entity target expression that survives chart export/reload without persisted UUIDs. */
export interface TargetExpression {
  readonly kind: "target";
  readonly entity: "line" | "note" | "event";
  readonly target: SemanticTargetRef;
  readonly range: SourceRange;
}

/** Every expression shape the compiler accepts. */
export type Expression =
  | LiteralExpression
  | TargetExpression
  | ParameterExpression
  | IdentifierExpression
  | MemberExpression
  | IndexExpression
  | BinaryExpression
  | UnaryExpression
  | MethodExpression
  | ConditionalExpression;

/** A value the editor can produce without naming a variable. */
export type ExpressionKind = Expression["kind"];

/** The operations that cannot nest a body. */
export interface AssignStatement {
  readonly op: "assign";
  readonly target: MemberExpression | IndexExpression;
  readonly value: Expression;
  readonly range: SourceRange;
}

/** Declare one variable in the current scope. */
export interface DefineStatement {
  readonly op: "define";
  readonly name: string;
  readonly value: Expression;
  readonly range: SourceRange;
}

/** Write one already-declared variable. */
export interface SetStatement {
  readonly op: "set";
  readonly name: string;
  readonly value: Expression;
  readonly range: SourceRange;
}

/** Emit one message. `template` interpolation is resolved by the runtime. */
export interface NoticeStatement {
  readonly op: "notice";
  readonly message: string;
  readonly range: SourceRange;
}

/** Enter a named yellow procedure and return here after its final statement. */
export interface GotoStatement {
  readonly op: "goto";
  readonly target: string;
  readonly range: SourceRange;
}

/** Branch on a boolean condition. */
export interface IfStatement {
  readonly op: "if";
  readonly condition: Expression;
  readonly then: readonly Statement[];
  readonly otherwise: readonly Statement[] | undefined;
  readonly range: SourceRange;
}

/** Run a body once per element of an array. */
export interface ForEachStatement {
  readonly op: "forEach";
  readonly source: Expression;
  readonly binding: string;
  readonly body: readonly Statement[];
  readonly range: SourceRange;
}

/** Run a body a bounded number of times. */
export interface RepeatStatement {
  readonly op: "repeat";
  readonly count: Expression;
  readonly body: readonly Statement[];
  readonly range: SourceRange;
}

/** One field of the record a `create` or `update` statement fills. */
export interface FieldEntry {
  /** The script spelling of a note or event field. */
  readonly field: string;
  readonly value: Expression;
  readonly range: SourceRange;
}

/** The chart families a script may add to, patch, or remove from. */
export type MutableObjectName = "lines" | "notes" | "events";

/**
 * Add one line, note, or event from a filled record.
 *
 * The new object's id is the handle every later `update` and `delete` addresses,
 * so the statement declares one variable: `binding` receives that id. Reading
 * `id` off an existing note or event yields the same kind of handle, which is
 * why there is no separate type for it.
 */
export interface CreateStatement {
  readonly op: "create";
  readonly object: MutableObjectName;
  readonly binding: string;
  readonly fields: readonly FieldEntry[];
  readonly range: SourceRange;
}

/** Patch one line, note, or event addressed by its id. */
export interface UpdateStatement {
  readonly op: "update";
  readonly object: MutableObjectName;
  /** The id of the object to patch. */
  readonly id: Expression;
  readonly fields: readonly FieldEntry[];
  readonly range: SourceRange;
}

/** Remove one line, note, or event addressed by its id. */
export interface DeleteStatement {
  readonly op: "delete";
  readonly object: MutableObjectName;
  readonly id: Expression;
  readonly range: SourceRange;
}

/** Selection mutation mode for the `select` statement. */
export type SelectionMutationMode = "set" | "add" | "remove" | "clear";

/** Tempo-map mutation action for `setBpm`. */
export type BpmAction = "set" | "add" | "update" | "remove";

/** Line-group mutation action for `lineGroup`. */
export type LineGroupAction = "create" | "assign" | "createAndAssign";

/** Timeline marker mutation action for `marker`. */
export type MarkerAction = "create" | "update" | "delete";

/** Shader/effect mutation action for `shaderEvent` and `effect`. */
export type ShaderEffectAction = "create" | "update" | "delete";

/** Native noise-area (`blockAreaList`) mutation action for `op: "blockArea"`. */
export type BlockAreaAction = "create" | "update" | "delete" | "addInterval" | "setEvents";

/** Move one or more existing notes/events to a target judge line, layer, or track while preserving UUIDs. */
export interface MoveStatement {
  readonly op: "move";
  readonly object: "notes" | "events";
  readonly id: Expression;
  readonly lineId?: Expression;
  readonly lineIndex?: Expression;
  readonly eventType?: Expression;
  readonly layer?: Expression;
  readonly fields?: readonly FieldEntry[];
  readonly range: SourceRange;
}

/** Clone one or more existing notes/events to a target judge line, layer, or track with optional overrides. */
export interface CloneStatement {
  readonly op: "clone";
  readonly object: "notes" | "events";
  readonly id: Expression;
  readonly lineId?: Expression;
  readonly lineIndex?: Expression;
  readonly eventType?: Expression;
  readonly layer?: Expression;
  readonly fields?: readonly FieldEntry[];
  /** Optional variable binding receiving the newly cloned id (or id array). */
  readonly as?: string;
  readonly range: SourceRange;
}

/** Mutate the active editor selection of notes, events, or judge lines on commit. */
export interface SelectStatement {
  readonly op: "setSelection";
  readonly mode: SelectionMutationMode;
  readonly target?: Expression;
  readonly object?: MutableObjectName;
  readonly range: SourceRange;
}

/** Switch the active editor judge line by index, id, or name on commit. */
export interface SwitchLineStatement {
  readonly op: "switchLine";
  readonly target: Expression;
  readonly range: SourceRange;
}

/** Add, update, upsert, or remove a BPM entry in `chart.BPMList`. */
export interface SetBpmStatement {
  readonly op: "setBpm";
  readonly action?: BpmAction;
  readonly startTime: Expression;
  readonly bpm?: Expression;
  readonly range: SourceRange;
}

/** Create a judge-line group and/or assign judge lines to a group. */
export interface LineGroupStatement {
  readonly op: "lineGroup";
  readonly action: LineGroupAction;
  readonly group: Expression;
  readonly lines?: Expression;
  readonly range: SourceRange;
}

/** Create, update, or delete a timeline marker on the chart root. */
export interface MarkerStatement {
  readonly op: "marker";
  readonly action: MarkerAction;
  readonly id?: Expression;
  readonly beat?: Expression;
  readonly name?: Expression;
  readonly color?: Expression;
  readonly as?: string;
  readonly range: SourceRange;
}

/** Create, update, or delete a chart shader event or effect entry. */
export interface ShaderEffectStatement {
  readonly op: "shaderEvent" | "effect";
  readonly action: ShaderEffectAction;
  readonly id?: Expression;
  readonly shader?: Expression;
  readonly line?: Expression;
  readonly startTime?: Expression;
  readonly endTime?: Expression;
  readonly global?: Expression;
  readonly order?: Expression;
  readonly vars?: readonly FieldEntry[];
  readonly as?: string;
  readonly range: SourceRange;
}

/** Create, update, delete, or author intervals/events on native noise areas (`chart.blockAreaList`). */
export interface BlockAreaStatement {
  readonly op: "blockArea";
  readonly action: BlockAreaAction;
  /** Target area UUID or 0-based index (update, delete, addInterval, setEvents). */
  readonly target?: Expression;
  /** Top-level fields for create/update (Name, color, isInvert, appearTime, disappearTime, width, height, centerX, centerY, bottomLeft, topRight, fromLine, followRotation, sampleDivision). */
  readonly fields?: readonly FieldEntry[];
  readonly startTime?: Expression;
  readonly endTime?: Expression;
  /** Lead-in flash duration in seconds or boolean (addInterval). */
  readonly readyFlash?: Expression;
  /** Lead-in flash duration in beats converted against `startTime` (addInterval). */
  readonly readyFlashBeats?: Expression;
  /** Clear/replace existing intervals (addInterval) or overlapping events (setEvents). */
  readonly replace?: Expression;
  /** Transform track name (setEvents): moveXEvents | moveYEvents | rotateEvents | scaleXEvents | scaleYEvents. */
  readonly track?: Expression;
  /** Merge mode (setEvents): append | replaceRange | replaceTrack. */
  readonly mode?: Expression;
  readonly startValue?: Expression;
  readonly endValue?: Expression;
  readonly easingType?: Expression;
  /** Optional variable binding receiving the newly created noise-area id (create). */
  readonly as?: string;
  readonly range: SourceRange;
}

/** Apply one multi-edit distribution to a typed note/event target. */
export interface BatchEditStatement {
  readonly op: "batchEdit";
  readonly target: Expression;
  readonly recipe: BatchEditRecipe;
  readonly range: SourceRange;
}

/** Clone a typed event target to target lines with channel distributions. */
export interface CloneEventsStatement {
  readonly op: "cloneEvents";
  readonly target: Expression;
  readonly recipe: CloneParameters & { readonly division: number };
  readonly range: SourceRange;
}

/** Every statement shape the compiler accepts. */
export type Statement =
  | AssignStatement
  | DefineStatement
  | SetStatement
  | NoticeStatement
  | IfStatement
  | ForEachStatement
  | RepeatStatement
  | CreateStatement
  | UpdateStatement
  | DeleteStatement
  | MoveStatement
  | CloneStatement
  | SelectStatement
  | SwitchLineStatement
  | SetBpmStatement
  | LineGroupStatement
  | MarkerStatement
  | ShaderEffectStatement
  | BlockAreaStatement
  | BatchEditStatement
  | CloneEventsStatement
  | GotoStatement;

/** The statement operations a statement can have. */
export type StatementOp = Statement["op"];

/** One compiled program: a file name, the program text, and its statements. */
export interface Program {
  readonly name: string;
  readonly source: string;
  readonly statements: readonly Statement[];
  /** Named yellow procedures; they execute only through a goto statement. */
  readonly procedures?: readonly {
    readonly id: string;
    readonly name?: string;
    readonly statements: readonly Statement[];
  }[];
}

/** A path from the program root to one node. Stable across recompiles of the same shape. */
export type NodePath = readonly (number | string)[];

/** An integer literal triple `[whole, numerator, denominator]` used by beat values. */
export type BeatValue = readonly [number, number, number];
