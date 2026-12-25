/**
 * The flow graph's blocks: connectors, insertion slots, scope blocks, lists,
 * and the standalone node palette.
 *
 * A block renders one statement and the semantic drop anchors around it. Layout
 * and selection arrive as inputs, so nothing here decides where a step sits or
 * which one is selected.
 */

import { Fragment, type MouseEvent as ReactMouseEvent } from "react";
import type { ExtensionScriptStep } from "../../../../../core/scripts/steps.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import { listKey, pathKey } from "./scriptEditorOperations.tsx";
import type {
  BlockLayout,
  DropAnchor,
  ExpressionPath,
  ScriptChildListId,
  StepPath,
} from "./scriptEditorTypes.ts";
import { stepSummary } from "./scriptFlowNodes.tsx";
import { childListsOf } from "./scriptChildLists.ts";
import { EmptyBodyRow, StepConnector, StepConnectorPair } from "./scriptFlowConnectors.tsx";
import { ScriptProcedureBanner } from "./ScriptProcedureBanner.tsx";
import { useScriptI18nEditor } from "./scriptI18nContext.ts";
import type { ExtensionText } from "../../../../../core/scripts/i18n.ts";

/** Return whether a Step has user-editable computed inputs worth opening. */
export function stepNeedsEditor(step: ExtensionScriptStep): boolean {
  void step;
  return true;
}

type ScriptVisualCategory = "flow" | "objects" | "data" | "advanced";
type NonProcedureStep = Exclude<ExtensionScriptStep, { readonly op: "procedure" }>;

/** Project a serialized child list onto its valid Step tree, excluding root Procedures. */
function flowSteps(steps: readonly ExtensionScriptStep[]): readonly NonProcedureStep[] {
  return steps.filter((step): step is NonProcedureStep => step.op !== "procedure");
}

/** Return the session key used by one child list's independent fold state. */
function branchCollapseKey(stepId: string, childListId: ScriptChildListId): string {
  return `${stepId}:${childListId}`;
}

/** Map a script operation to the category used by the flow connector palette. */
function visualCategoryForStep(step: NonProcedureStep): ScriptVisualCategory {
  switch (step.op) {
    case "if":
    case "repeat":
    case "forEach":
    case "goto":
      return "flow";
    case "assign":
    case "create":
    case "update":
    case "delete":
    case "move":
    case "clone":
    case "setBpm":
    case "timing":
    case "lineGroup":
    case "marker":
    case "shaderEvent":
    case "effect":
    case "batchEdit":
    case "cloneEvents":
      return "objects";
    case "define":
    case "set":
      return "data";
    case "notice":
    case "setSelection":
    case "switchLine":
      return "advanced";
  }
}

/** Return the category class shared by a step and its connector-owning element. */
function visualCategoryClass(step: NonProcedureStep): string {
  return `is-category-${visualCategoryForStep(step)}`;
}

/** Count all statements nested inside a step list for collapsed scope badges. */
function countStepsInList(steps: readonly NonProcedureStep[]): number {
  let count = 0;
  for (const step of steps) {
    count += 1;
    if (step.op === "if") {
      count += countStepsInList(flowSteps(step.then));
      if (step.else) {
        count += countStepsInList(flowSteps(step.else));
      }
    } else if (step.op === "repeat" || step.op === "forEach") {
      count += countStepsInList(flowSteps(step.steps));
    }
  }
  return count;
}

/** Return true when a step is part of the active drag operation. */
function isStepBeingDragged(stepId: string, layout: BlockLayout): boolean {
  return layout.draggingId === stepId || (layout.draggingIds?.has(stepId) ?? false);
}

/** Return true while a step is pressed but has not crossed the drag threshold. */
function isStepBeingPressed(stepId: string, layout: BlockLayout): boolean {
  return layout.pressedId === stepId && !isStepBeingDragged(stepId, layout);
}

/** Render the session-only disclosure control for a scope step. */
function ScopeDisclosure({ collapsed, onToggle }: { collapsed: boolean; onToggle(): void }) {
  const { t } = useTranslation();
  return (
    <IconButton
      icon={collapsed ? "chevronRight" : "chevronDown"}
      size={14}
      variant="plain"
      className={`redux-script-scope-disclosure${collapsed ? " is-collapsed" : ""}`}
      aria-expanded={!collapsed}
      label={t(collapsed ? "common.action.expand" : "common.action.collapse")}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
    />
  );
}

/** Resolve the visible header card used as the visual connector anchor for a step. */
export function connectorAnchor(node: HTMLElement): HTMLElement {
  return (
    node.querySelector<HTMLElement>(
      ".redux-script-scope-header, .redux-script-block-control, .redux-script-block",
    ) ?? node
  );
}

export function InsertionSlot({
  pathPrefix,
  childListId,
  index,
  ownerStepId = null,
  anchorStepId = null,
  anchorPosition,
  empty = false,
  end = false,
  layout,
}: {
  pathPrefix: StepPath;
  childListId: ScriptChildListId;
  index: number;
  ownerStepId?: string | null;
  anchorStepId?: string | null;
  anchorPosition?: DropAnchor["position"];
  empty?: boolean;
  end?: boolean;
  layout: BlockLayout;
}) {
  const targetKey = listKey(pathPrefix, childListId);
  const resolvedPosition: DropAnchor["position"] =
    anchorPosition ?? (end ? "end" : index === 0 ? "start" : "before");
  const isDragging = layout.draggingId !== null;
  const isDragTarget =
    isDragging && layout.dropTarget?.listKey === targetKey && layout.dropTarget.index === index;
  return (
    <div
      className={`redux-script-insertion-slot${isDragging ? " is-dragging" : ""}${isDragTarget ? " is-drag-target" : ""}`}
      data-script-drop-slot="true"
      data-script-drop-list={targetKey}
      data-script-drop-path={pathKey(pathPrefix)}
      data-script-drop-child-list-id={childListId}
      data-script-drop-index={index}
      data-script-owner-id={ownerStepId ?? ""}
      data-script-child-list-id={childListId}
      data-script-anchor-id={anchorStepId ?? ""}
      data-script-anchor-pos={resolvedPosition}
      data-script-drop-empty={empty ? "true" : undefined}
      data-script-drop-end={end ? "true" : undefined}
      aria-hidden={!isDragging ? "true" : undefined}
    >
      {isDragTarget && (
        <div className="redux-script-drop-line" data-script-drop-line="true" aria-hidden="true" />
      )}
    </div>
  );
}

export function StepList({
  steps,
  readOnly,
  pathPrefix = [],
  childListId = "root",
  ownerStepId,
  selectedPath,
  onEdit,
  layout,
  scopePath = null,
  showEndMarker = false,
  continueLastConnector = false,
  highlightConnectors = false,
  suppressFirstConnector = false,
}: {
  steps: readonly NonProcedureStep[];
  readOnly: boolean;
  pathPrefix?: StepPath;
  childListId?: ScriptChildListId;
  ownerStepId?: string | null;
  selectedPath: StepPath | null;
  onEdit(path: StepPath, expressionPath?: ExpressionPath): void;
  layout: BlockLayout;
  scopePath?: StepPath | null;
  showEndMarker?: boolean;
  continueLastConnector?: boolean;
  highlightConnectors?: boolean;
  /** Omit the incoming rail for the first visible step in an independent root flow. */
  suppressFirstConnector?: boolean;
}) {
  const { tRaw } = useTranslation();
  const isDragging = layout.draggingId !== null;
  const isNested = pathPrefix.length > 0;
  const currentListKey = listKey(pathPrefix, childListId);
  const resolvedOwnerId =
    ownerStepId !== undefined
      ? ownerStepId
      : pathPrefix.length > 0
        ? (layout.idForPath?.(pathPrefix) ?? null)
        : null;
  const visibleEntries = steps
    .map((step, index) => ({ step, index, stepId: layout.idForStep(step) }))
    .filter(({ stepId }) => !isStepBeingDragged(stepId, layout));
  const firstVisible = visibleEntries[0];
  const lastVisible = visibleEntries.at(-1);
  const isEmptyList = steps.length === 0;
  const nextVisibleIdByIndex: Array<string | null> = new Array(steps.length).fill(null);
  let visibleCursor = 0;
  for (let index = 0; index < steps.length; index += 1) {
    while (visibleCursor < visibleEntries.length && visibleEntries[visibleCursor].index <= index) {
      visibleCursor += 1;
    }
    nextVisibleIdByIndex[index] = visibleEntries[visibleCursor]?.stepId ?? null;
  }
  return (
    <div
      className={`redux-script-step-list redux-script-block-list${isNested ? " is-nested" : ""}${isDragging ? " is-dragging" : ""}`}
      data-script-drop-list={currentListKey}
      data-script-drop-path={pathKey(pathPrefix)}
      data-script-drop-child-list-id={childListId}
      data-script-owner-id={resolvedOwnerId ?? ""}
    >
      <InsertionSlot
        pathPrefix={pathPrefix}
        childListId={childListId}
        index={0}
        ownerStepId={resolvedOwnerId}
        anchorStepId={firstVisible ? firstVisible.stepId : null}
        anchorPosition={firstVisible ? "before" : "start"}
        empty={isEmptyList}
        end={showEndMarker && isEmptyList}
        layout={layout}
      />
      {isEmptyList && isNested && (
        <EmptyBodyRow
          message={tRaw("workspace.scripts.studio.emptyBranch")}
          showBottom={continueLastConnector}
          highlighted={highlightConnectors}
        />
      )}
      {steps.map((step, index) => {
        const path = [...pathPrefix, { childListId, index }] as const;
        const stepId = layout.idForStep(step);
        const nextVisibleId = nextVisibleIdByIndex[index] ?? null;
        const anchorStepId = nextVisibleId ?? lastVisible?.stepId ?? null;
        const anchorPosition = nextVisibleId ? "before" : lastVisible ? "after" : "start";
        const isLastStep = index === steps.length - 1;
        return (
          <Fragment key={stepId}>
            <StepBlock
              step={step}
              readOnly={readOnly}
              path={path}
              selected={pathKey(selectedPath) === pathKey(path)}
              selectedPath={selectedPath}
              onEdit={onEdit}
              layout={layout}
              scopePath={scopePath}
              highlightConnector={highlightConnectors}
              showTopConnector={!(suppressFirstConnector && firstVisible?.index === index)}
              suppressLeadingSurfaceRail={suppressFirstConnector && firstVisible?.index === index}
              hasFollowingSibling={nextVisibleId !== null}
              hasConnectorContinuation={continueLastConnector && isLastStep}
            />
            <InsertionSlot
              pathPrefix={pathPrefix}
              childListId={childListId}
              index={index + 1}
              ownerStepId={resolvedOwnerId}
              anchorStepId={anchorStepId}
              anchorPosition={anchorPosition}
              end={showEndMarker && isLastStep}
              layout={layout}
            />
          </Fragment>
        );
      })}
    </div>
  );
}

type ScriptBranch = {
  readonly childListId: ScriptChildListId;
  readonly steps: readonly NonProcedureStep[];
  readonly label: string | null;
};

/**
 * Render one child list of an If. Branch selection lights the connectors of
 * its direct children; an active parent list separately lights the outer trunk
 * that continues through this scope, without lighting nested children.
 */
function ScriptBranchView({
  childListId,
  steps,
  path,
  ownerStepId,
  readOnly,
  selectedPath,
  onEdit,
  layout,
  scopePath,
  hasFollowingSibling,
  label,
  collapsed,
  onToggle,
  selected,
  onParentClick,
  continuationRail,
  trailingRail,
  railHighlighted,
}: ScriptBranch & {
  path: StepPath;
  ownerStepId: string;
  readOnly: boolean;
  selectedPath: StepPath | null;
  onEdit(path: StepPath, expressionPath?: ExpressionPath): void;
  layout: BlockLayout;
  scopePath: StepPath | null;
  hasFollowingSibling: boolean;
  selected: boolean;
  collapsed: boolean;
  onToggle(): void;
  onParentClick(event: ReactMouseEvent<HTMLElement>): void;
  continuationRail: boolean;
  trailingRail: boolean;
  /** The outer trunk is active because this If belongs to a highlighted list. */
  railHighlighted: boolean;
}) {
  const { t } = useTranslation();
  const isNested = path.length > 1;
  const hiddenCount = collapsed ? countStepsInList(steps) : 0;
  return (
    <section className="redux-script-branch" data-script-branch={childListId}>
      <div className="redux-script-branch-body">
        {continuationRail && (
          <span
            className={`redux-script-tree-connector redux-script-tree-connector-continuation${railHighlighted ? " is-highlighted" : ""}`}
            aria-hidden="true"
          />
        )}
        {label !== null && (
          <div className="redux-script-block-row redux-script-scope-header-row">
            {isNested && (
              <>
                <StepConnector position="top" highlighted={railHighlighted} />
                {trailingRail && <StepConnector position="bottom" highlighted={railHighlighted} />}
              </>
            )}
            <ScopeDisclosure collapsed={collapsed} onToggle={onToggle} />
            <Button
              variant="plain"
              className={`redux-script-block redux-script-block-control redux-script-scope-header redux-script-flow-node redux-script-step-surface${selected ? " is-selected" : ""}`}
              data-script-non-draggable="true"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={onParentClick}
              aria-label={label}
            >
              <span>{label}</span>
              {collapsed && hiddenCount > 0 && (
                <span className="redux-script-collapse-badge">
                  {t("workspace.scripts.studio.collapse.summary" as never, { count: hiddenCount })}
                </span>
              )}
            </Button>
          </div>
        )}
        <div
          className={`redux-script-branch-content redux-script-collapsible-body${collapsed ? " is-collapsed" : ""}`}
          aria-hidden={collapsed}
          inert={collapsed || undefined}
        >
          {trailingRail && (
            <span
              className={`redux-script-tree-connector redux-script-tree-connector-continuation${railHighlighted ? " is-highlighted" : ""}`}
              aria-hidden="true"
            />
          )}
          <StepList
            steps={steps}
            readOnly={readOnly}
            childListId={childListId}
            pathPrefix={path}
            ownerStepId={ownerStepId}
            selectedPath={selectedPath}
            onEdit={onEdit}
            layout={layout}
            highlightConnectors={selected}
            scopePath={scopePath}
            continueLastConnector={hasFollowingSibling}
          />
        </div>
      </div>
    </section>
  );
}

/** Render one statement and its child lists. */
export function StepBlock({
  step,
  readOnly,
  path,
  selected: selectedProp,
  selectedPath,
  onEdit,
  layout,
  scopePath,
  hasFollowingSibling,
  hasConnectorContinuation,
  highlightConnector = false,
  showTopConnector = true,
  suppressLeadingSurfaceRail = false,
}: {
  step: ExtensionScriptStep;
  readOnly: boolean;
  path: StepPath;
  selected: boolean;
  selectedPath: StepPath | null;
  onEdit(path: StepPath, expressionPath?: ExpressionPath): void;
  layout: BlockLayout;
  scopePath: StepPath | null;
  hasFollowingSibling: boolean;
  hasConnectorContinuation: boolean;
  highlightConnector?: boolean;
  showTopConnector?: boolean;
  /** Hide the category rail on the first Step surface of an independent root flow. */
  suppressLeadingSurfaceRail?: boolean;
}) {
  const { t, tRaw } = useTranslation();
  const i18n = useScriptI18nEditor();
  const noticeText = (text: ExtensionText): string =>
    i18n?.resolveText(text) ?? (typeof text === "string" ? text : text.key);
  const currentPathKey = pathKey(path);
  const isNested = path.length > 1;
  const stepId = layout.idForStep(step);
  const selectedByMultiSelect = layout.selectedIds.has(stepId);
  const selectedByActivePath = pathKey(selectedPath) === currentPathKey;
  const selected = selectedProp || selectedByMultiSelect || selectedByActivePath;
  const collapsed = layout.collapsedScopeIds.has(stepId);
  const invalid = layout.scopeInvalidIds.has(stepId);
  const targetInvalid = layout.scopeTargetInvalidIds.has(stepId);
  const expressionInvalid = layout.scopeExpressionInvalidIds.has(stepId);
  const expressionTypeInvalid = layout.expressionTypeInvalidIds.has(stepId);
  const stepDiagnostics = layout.diagnosticsByStepId?.get(stepId);
  const diagnosticTipTitle = invalid ? tRaw("workspace.scripts.studio.scope.error") : undefined;
  const diagnosticTipDesc =
    invalid && stepDiagnostics && stepDiagnostics.length > 0
      ? stepDiagnostics.map((item) => item.message).join(" ")
      : invalid
        ? tRaw("workspace.scripts.studio.scope.invalid")
        : undefined;
  const activeExpressionPart =
    layout.activeExpressionEditor?.stepId === stepId
      ? layout.activeExpressionEditor.expressionPath[0]
      : undefined;
  const dragged = isStepBeingDragged(stepId, layout);
  const pressed = isStepBeingPressed(stepId, layout);
  const blockClass = `${invalid ? " is-scope-invalid" : ""}${pressed ? " is-pressed" : ""}${dragged ? " is-dragging" : ""}${suppressLeadingSurfaceRail ? " is-procedure-root-step" : ""}`;
  const edit = (event: ReactMouseEvent<HTMLElement>, branchId?: ScriptChildListId) => {
    const targetBranchId =
      branchId ?? (step.op === "if" ? (childListsOf(step)[0]?.id ?? undefined) : undefined);
    const accepted = layout.onBlockClick(path, stepId, event, targetBranchId);
    if (accepted && stepNeedsEditor(step) && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
      const anchor =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>("[data-expression-anchor]")
          : null;
      const expressionPart = anchor?.dataset.expressionAnchor;
      onEdit(path, expressionPart ? [expressionPart as ExpressionPath[number]] : undefined);
    }
  };
  if (step.op === "procedure") {
    return (
      <section
        className="redux-script-procedure-block"
        data-script-procedure-id={step.id}
        data-script-step-id={stepId}
      >
        <ScriptProcedureBanner
          id={step.id}
          name={step.name}
          collapsed={collapsed}
          readOnly={readOnly}
          onRename={(name) => layout.onRenameProcedure?.(step.id, name)}
          onToggleCollapsed={() => layout.onToggleScope(stepId)}
          onPointerDown={(event) => layout.onGroupPointerDown?.(step.id, event)}
          onPointerMove={(event) => layout.onGroupPointerMove?.(event)}
          onPointerUp={(event) => layout.onGroupPointerUp?.(event)}
          onPointerCancel={(event) => layout.onGroupPointerCancel?.(event)}
        />
        <div
          className={`redux-script-procedure-body${collapsed ? " is-collapsed" : ""}`}
          aria-hidden={collapsed}
          inert={collapsed || undefined}
        >
          <StepList
            steps={flowSteps(step.steps)}
            readOnly={readOnly}
            childListId="steps"
            pathPrefix={path}
            ownerStepId={stepId}
            selectedPath={selectedPath}
            onEdit={onEdit}
            layout={layout}
            scopePath={scopePath}
            highlightConnectors={false}
            continueLastConnector={false}
            suppressFirstConnector
          />
        </div>
      </section>
    );
  }
  if (step.op === "if") {
    const childLists = childListsOf(step);
    const primaryChildList = childLists[0];
    const primaryChildListId = primaryChildList?.id;
    const primaryCollapsed = primaryChildListId
      ? layout.collapsedBranchIds.has(branchCollapseKey(stepId, primaryChildListId))
      : false;
    const primaryHiddenCount = primaryCollapsed
      ? countStepsInList(flowSteps(primaryChildList?.steps ?? []))
      : 0;
    const branches: readonly ScriptBranch[] = childLists.map((childList, index) => ({
      childListId: childList.id,
      steps: flowSteps(childList.steps),
      label: index === 0 ? null : tRaw("workspace.scripts.studio.elseBranch"),
    }));
    const hasElse = branches.length > 1;
    const primaryBranchId = branches[0]?.childListId ?? null;
    const selectedBranchId =
      layout.selectedBranch?.stepId === stepId
        ? layout.selectedBranch.childListId
        : primaryBranchId;
    const scopeHeaderSelected = selected && selectedBranchId === primaryBranchId;
    return (
      <div
        className={`redux-script-step-container redux-script-scope ${visualCategoryClass(step)}${blockClass}`}
        data-script-step-id={stepId}
        onPointerDownCapture={(event) => layout.onBlockPointerDown(stepId, event)}
      >
        {isNested && showTopConnector && (
          <>
            <StepConnector position="top" highlighted={highlightConnector} />
            {!hasElse && (hasFollowingSibling || hasConnectorContinuation) && (
              <StepConnector position="bottom" highlighted={highlightConnector} />
            )}
          </>
        )}
        <div className="redux-script-block-row redux-script-scope-header-row">
          <ScopeDisclosure
            collapsed={primaryCollapsed}
            onToggle={() => {
              if (primaryChildListId) {
                layout.onToggleBranch(stepId, primaryChildListId);
              }
            }}
          />
          <Button
            variant="plain"
            className={`redux-script-block redux-script-block-control redux-script-scope-header redux-script-flow-node redux-script-step-surface${scopeHeaderSelected ? " is-selected" : ""}${blockClass}`}
            data-active-expression-part={activeExpressionPart}
            aria-invalid={invalid || undefined}
            data-tip-title={diagnosticTipTitle}
            data-tip-desc={diagnosticTipDesc}
            onClick={edit}
          >
            {stepSummary(step, tRaw, {
              scopeInvalid: invalid,
              expressionTypeInvalid,
              noticeText,
            })}
            {primaryCollapsed && primaryHiddenCount > 0 && (
              <span className="redux-script-collapse-badge">
                {t("workspace.scripts.studio.collapse.summary" as never, {
                  count: primaryHiddenCount,
                })}
              </span>
            )}
          </Button>
          {isNested && hasElse && (
            <StepConnector position="bottom" highlighted={highlightConnector} />
          )}
        </div>
        {branches.map((branch, index) => (
          <ScriptBranchView
            key={branch.childListId}
            {...branch}
            path={path}
            ownerStepId={stepId}
            readOnly={readOnly}
            selectedPath={selectedPath}
            onEdit={onEdit}
            layout={layout}
            scopePath={scopePath}
            hasFollowingSibling={hasFollowingSibling || index < branches.length - 1}
            collapsed={layout.collapsedBranchIds.has(branchCollapseKey(stepId, branch.childListId))}
            onToggle={() => layout.onToggleBranch(stepId, branch.childListId)}
            selected={selected && selectedBranchId === branch.childListId}
            onParentClick={(event) => edit(event, branch.childListId)}
            continuationRail={isNested && hasElse && index === 0}
            trailingRail={
              isNested && hasElse && index > 0 && (hasFollowingSibling || hasConnectorContinuation)
            }
            railHighlighted={highlightConnector}
          />
        ))}
      </div>
    );
  }
  if (step.op === "repeat" || step.op === "forEach") {
    const bodyScopePath = step.op === "forEach" ? path : scopePath;
    const bodyChildList = childListsOf(step)[0];
    const bodyChildListId = bodyChildList?.id ?? "root";
    const bodySteps = flowSteps(bodyChildList?.steps ?? []);
    const hiddenCount = collapsed ? countStepsInList(bodySteps) : 0;
    return (
      <div
        className={`redux-script-step-container redux-script-scope ${visualCategoryClass(step)}${blockClass}`}
        data-script-step-id={stepId}
        onPointerDownCapture={(event) => layout.onBlockPointerDown(stepId, event)}
      >
        {isNested && (
          <StepConnectorPair
            showTop={showTopConnector}
            showBottom={hasFollowingSibling || hasConnectorContinuation}
            highlighted={highlightConnector}
            highlightTop={highlightConnector}
            highlightBottom={highlightConnector}
          />
        )}
        <div className="redux-script-block-row redux-script-scope-header-row">
          <ScopeDisclosure collapsed={collapsed} onToggle={() => layout.onToggleScope(stepId)} />
          <Button
            variant="plain"
            className={`redux-script-block redux-script-block-control redux-script-scope-header redux-script-flow-node redux-script-step-surface${selected ? " is-selected" : ""}${blockClass}`}
            data-active-expression-part={activeExpressionPart}
            aria-invalid={invalid || undefined}
            data-tip-title={diagnosticTipTitle}
            data-tip-desc={diagnosticTipDesc}
            onClick={edit}
          >
            {stepSummary(step, tRaw, {
              scopeInvalid: invalid,
              expressionTypeInvalid,
              noticeText,
            })}
            {collapsed && hiddenCount > 0 && (
              <span className="redux-script-collapse-badge">
                {t("workspace.scripts.studio.collapse.summary" as never, { count: hiddenCount })}
              </span>
            )}
          </Button>
        </div>
        <div
          className={`redux-script-step-children redux-script-collapsible-body${collapsed ? " is-collapsed" : ""}`}
          aria-hidden={collapsed}
          inert={collapsed || undefined}
        >
          <StepList
            steps={bodySteps}
            readOnly={readOnly}
            childListId={bodyChildListId}
            pathPrefix={path}
            ownerStepId={stepId}
            selectedPath={selectedPath}
            onEdit={onEdit}
            layout={layout}
            scopePath={bodyScopePath}
            showEndMarker
            continueLastConnector={hasFollowingSibling}
            highlightConnectors={selected}
          />
        </div>
      </div>
    );
  }
  return (
    <div
      className={`redux-script-block-row ${visualCategoryClass(step)}${blockClass}`}
      data-script-step-id={stepId}
    >
      {isNested && (
        <StepConnectorPair
          showTop={showTopConnector}
          showBottom={hasFollowingSibling || hasConnectorContinuation}
          highlighted={highlightConnector}
          highlightTop={highlightConnector}
          highlightBottom={highlightConnector}
        />
      )}
      <div
        className={`redux-script-block${selected ? " is-selected" : ""}${blockClass}`}
        data-script-step-id={stepId}
        data-active-expression-part={activeExpressionPart}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            edit(event);
          }
        }}
        onPointerDownCapture={(event) => layout.onBlockPointerDown(stepId, event)}
      >
        <Button
          variant="plain"
          className={`redux-script-flow-node redux-script-step-surface${selected ? " is-selected" : ""}${pressed ? " is-pressed" : ""}${invalid ? " is-scope-invalid" : ""}`}
          aria-invalid={invalid || undefined}
          data-script-goto-target={step.op === "goto" ? step.target : undefined}
          data-tip-title={diagnosticTipTitle}
          data-tip-desc={diagnosticTipDesc}
          onClick={edit}
        >
          {stepSummary(step, tRaw, {
            scopeInvalid: invalid,
            targetInvalid,
            expressionInvalid,
            noticeText,
            gotoTargetLabel:
              step.op === "goto"
                ? layout.procedureChoices?.find((choice) => choice.id === step.target)?.name
                : undefined,
          })}
        </Button>
      </div>
    </div>
  );
}

export { ScriptNodePalette as NodePalette } from "./ScriptNodePalette.tsx";
