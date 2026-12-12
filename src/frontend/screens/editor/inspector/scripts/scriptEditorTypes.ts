/**
 * The shapes the script block editor passes between its parts.
 *
 * These are editor-local identities and view facts, not chart data: a step path
 * addresses a statement inside the edited program, and a block layout carries what
 * one render decided about validity, selection, and drag state. Keeping them in one
 * module lets the operations, the node editors, and the flow graph agree without any
 * of them importing the component.
 */
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import type {
  ExtensionScriptStep,
  StepScopeBinding,
} from "../../../../../core/extensions/steps.ts";
import type { FormattedScriptDiagnostic } from "../../../../../core/extensions/compiler/diagnosticMessages.ts";
import type { EntityTargetCandidate } from "../../../../../core/extensions/compiler/entityTargets.ts";
import type { ScriptNodeCategory } from "../../../../../core/extensions/scriptNodeRegistry.ts";
import type { ExpressionPath as ExpressionPathModel } from "./scriptExpressionEditorModel.ts";
import type { InsertionTarget } from "./scriptEditorModel.ts";

/** The object family an expression field belongs to, from the editor's point of view. */
export type Variable = "line" | "note" | "event";

/** The chart record kind an assignment targets. */
export type FieldObject = "lines" | "notes" | "events" | "metadata";

/** One loop binding visible at a step. */
export type BindingInfo = StepScopeBinding;

/** One hop from a statement list to a nested list. */
export type StepPathPart = {
  readonly branch: "root" | "then" | "else" | "steps";
  readonly index: number;
};

/** The address of one statement inside the edited program. */
export type StepPath = readonly StepPathPart[];

/** The address of one expression inside a step. */
export type ExpressionPath = ExpressionPathModel;

/** One palette group. */
export type PaletteCategory = ScriptNodeCategory;

/** Which side of an assignment an open expression editor belongs to. */
export type ExpressionEditSide = "target" | "value";

/** The one selected Step currently shown by the workbench editor. */
export type CurrentStepEditor = {
  readonly stepId: string;
  readonly stepPath: StepPath;
};

/** The expression editor currently open over one step. */
export type ActiveExpressionEditor = {
  /** This value is only present for a second-level expression window. */
  readonly level?: "expression";
  readonly stepId: string;
  readonly side: ExpressionEditSide;
  readonly expressionPath: ExpressionPath;
};

/** Semantic entity target candidates grouped by entity family for CRUD editors. */
export type EntityTargetCandidatesByEntity = {
  readonly line: readonly EntityTargetCandidate[];
  readonly note: readonly EntityTargetCandidate[];
  readonly event: readonly EntityTargetCandidate[];
};

/** Step validation result carrying localized compiler diagnostics for the editor card. */
export type StepValidationFeedback = {
  readonly valid: boolean;
  readonly diagnostics: readonly FormattedScriptDiagnostic[];
  readonly reason?: string;
};

/** Stable step-ID anchor for resolving drops against the pre-drag tree without index drift. */
export type DropAnchor = {
  readonly listOwnerId: string | null;
  readonly branch: StepPathPart["branch"];
  readonly anchorStepId: string | null;
  readonly position: "before" | "after" | "start" | "end";
  readonly fallbackIndex?: number;
};

/** Where a drop would land: one list, one index, and optional stable anchor metadata. */
export type DropTarget = {
  readonly listKey: string;
  readonly index: number;
  readonly pathPrefix?: StepPath;
  readonly branch?: StepPathPart["branch"];
  readonly anchor?: DropAnchor;
};

/** A drop target with the list it resolves to. */
export type NativeDropTarget = DropTarget & {
  readonly pathPrefix: StepPath;
  readonly branch: StepPathPart["branch"];
};

/** Everything one render decided about the graph. */
export type BlockLayout = {
  readonly scopeInvalidIds: ReadonlySet<string>;
  readonly scopeTargetInvalidIds: ReadonlySet<string>;
  readonly scopeExpressionInvalidIds: ReadonlySet<string>;
  readonly expressionTypeInvalidIds: ReadonlySet<string>;
  readonly diagnosticsByStepId?: ReadonlyMap<string, readonly FormattedScriptDiagnostic[]>;
  readonly activeExpressionEditor: ActiveExpressionEditor | null;
  readonly selectedIds: ReadonlySet<string>;
  readonly collapsedScopeIds: ReadonlySet<string>;
  readonly collapsedBranchIds: ReadonlySet<string>;
  readonly draggingId: string | null;
  readonly draggingIds?: ReadonlySet<string>;
  readonly dropTarget: DropTarget | null;
  /** Dimensions reserved at the active slot while the drag preview occupies it. */
  readonly dragPlaceholderHeight: number | null;
  /** Width reserved at the active slot while the drag preview occupies it. */
  readonly dragPlaceholderWidth?: number | null;
  readonly insertionTarget?: InsertionTarget;
  idForPath?(path: StepPath): string | undefined;
  idForStep(step: ExtensionScriptStep): string;
  onBlockClick(path: StepPath, stepId: string, event: ReactMouseEvent<HTMLElement>): boolean;
  onBlockPointerDown(stepId: string, event: ReactPointerEvent<HTMLElement>): void;
  onToggleScope(stepId: string): void;
  onToggleBranch(stepId: string, branch: "then" | "else"): void;
};

/** Where the drag ghost currently sits. */
export type DragGhostPosition = { readonly x: number; readonly y: number };
