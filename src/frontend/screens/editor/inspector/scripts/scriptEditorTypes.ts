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
import type { ExtensionScriptStep, StepScopeBinding } from "../../../../../core/scripts/steps.ts";
import type { FormattedScriptDiagnostic } from "../../../../../core/scripts/compiler/diagnosticMessages.ts";
import type { EntityTargetCandidate } from "../../../../../core/scripts/compiler/entityTargets.ts";
import type { ScriptNodeCategory } from "../../../../../core/scripts/scriptNodeRegistry.ts";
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
  readonly childListId: ScriptChildListId;
  readonly index: number;
};

/** The address of one statement inside the edited program. */
export type StepPath = readonly StepPathPart[];

/** Opaque identifier for one ordered child list exposed by a Step. */
export type ScriptChildListId = string;

/** The branch header currently selected inside one If Step. */
export type ActiveScriptBranch = {
  readonly stepId: string;
  readonly childListId: ScriptChildListId;
};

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
  readonly childListId: ScriptChildListId;
  readonly anchorStepId: string | null;
  readonly position: "before" | "after" | "start" | "end";
  readonly fallbackIndex?: number;
};

/** Where a drop would land: one list, one index, and optional stable anchor metadata. */
export type DropTarget = {
  readonly listKey: string;
  readonly index: number;
  readonly pathPrefix?: StepPath;
  readonly childListId?: ScriptChildListId;
  readonly anchor?: DropAnchor;
};

/** A drop target with the list it resolves to. */
export type NativeDropTarget = DropTarget & {
  readonly pathPrefix: StepPath;
  readonly childListId: ScriptChildListId;
};

/** Screen-space-independent geometry of the single visible insertion line. */
export type DropPreview = {
  readonly left: number;
  readonly top: number;
  readonly width: number;
};

/** Everything one render decided about the graph. */
export type BlockLayout = {
  readonly scopeInvalidIds: ReadonlySet<string>;
  readonly scopeTargetInvalidIds: ReadonlySet<string>;
  readonly scopeExpressionInvalidIds: ReadonlySet<string>;
  readonly setNameInvalidIds: ReadonlySet<string>;
  readonly expressionTypeInvalidIds: ReadonlySet<string>;
  readonly diagnosticsByStepId?: ReadonlyMap<string, readonly FormattedScriptDiagnostic[]>;
  readonly activeExpressionEditor: ActiveExpressionEditor | null;
  /** Selected If branch header; null when the current selection is not a branch. */
  readonly selectedBranch: ActiveScriptBranch | null;
  readonly selectedIds: ReadonlySet<string>;
  readonly collapsedScopeIds: ReadonlySet<string>;
  readonly collapsedBranchIds: ReadonlySet<string>;
  /** Step whose pointer is currently armed, before the drag threshold is crossed. */
  readonly pressedId: string | null;
  readonly draggingId: string | null;
  readonly draggingIds?: ReadonlySet<string>;
  readonly dropTarget: DropTarget | null;
  readonly dropPreview?: DropPreview | null;
  readonly insertionTarget?: InsertionTarget;
  readonly procedureChoices?: readonly { readonly id: string; readonly name: string }[];
  onRenameProcedure?(id: string, name: string): void;
  onGroupPointerDown?(groupId: string, event: ReactPointerEvent<HTMLElement>): void;
  onGroupPointerMove?(event: ReactPointerEvent<HTMLElement>): void;
  onGroupPointerUp?(event: ReactPointerEvent<HTMLElement>): void;
  onGroupPointerCancel?(event: ReactPointerEvent<HTMLElement>): void;
  idForPath?(path: StepPath): string | undefined;
  idForStep(step: ExtensionScriptStep): string;
  onBlockClick(
    path: StepPath,
    stepId: string,
    event: ReactMouseEvent<HTMLElement>,
    branchId?: ScriptChildListId,
  ): boolean;
  onBlockPointerDown(stepId: string, event: ReactPointerEvent<HTMLElement>): void;
  onToggleScope(stepId: string): void;
  onToggleBranch(stepId: string, childListId: ScriptChildListId): void;
};
