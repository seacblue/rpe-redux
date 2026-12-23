/**
 * The flow graph's blocks: connectors, insertion slots, scope blocks, lists,
 * and the standalone node palette.
 *
 * A block renders one statement and the semantic drop anchors around it. Layout
 * and selection arrive as inputs, so nothing here decides where a step sits or
 * which one is selected.
 */

import {
  Fragment,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { SCRIPT_NODE_REGISTRY } from "../../../../../core/scripts/scriptNodeRegistry.ts";
import type { ExtensionScriptStep } from "../../../../../core/scripts/steps.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import type { InsertionTarget } from "./scriptEditorModel.ts";
import { listKey, pathKey } from "./scriptEditorOperations.tsx";
import type {
  BlockLayout,
  DropAnchor,
  ExpressionPath,
  PaletteCategory,
  ScriptChildListId,
  StepPath,
} from "./scriptEditorTypes.ts";
import { stepSummary } from "./scriptFlowNodes.tsx";
import { childListsOf } from "./scriptChildLists.ts";
import { EmptyBodyRow, StepConnector, StepConnectorPair } from "./scriptFlowConnectors.tsx";

/** Return whether a Step has user-editable computed inputs worth opening. */
export function stepNeedsEditor(step: ExtensionScriptStep): boolean {
  void step;
  return true;
}

type ScriptVisualCategory = "flow" | "objects" | "data" | "advanced";

/** Return the session key used by one child list's independent fold state. */
function branchCollapseKey(stepId: string, childListId: ScriptChildListId): string {
  return `${stepId}:${childListId}`;
}

/** Map a script operation to the category used by the flow connector palette. */
function visualCategoryForStep(step: ExtensionScriptStep): ScriptVisualCategory {
  switch (step.op) {
    case "if":
    case "repeat":
    case "forEach":
    case "for":
    case "while":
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
function visualCategoryClass(step: ExtensionScriptStep): string {
  return `is-category-${visualCategoryForStep(step)}`;
}

/** Count all statements nested inside a step list for collapsed scope badges. */
function countStepsInList(steps: readonly ExtensionScriptStep[]): number {
  let count = 0;
  for (const step of steps) {
    count += 1;
    if (step.op === "if") {
      count += countStepsInList(step.then);
      if (step.else) {
        count += countStepsInList(step.else);
      }
    } else if (
      step.op === "repeat" ||
      step.op === "forEach" ||
      step.op === "for" ||
      step.op === "while"
    ) {
      count += countStepsInList(step.steps);
    }
  }
  return count;
}

/** Return true when a step is part of the active drag operation. */
function isStepBeingDragged(stepId: string, layout: BlockLayout): boolean {
  return layout.draggingId === stepId || (layout.draggingIds?.has(stepId) ?? false);
}

/** Render the session-only disclosure control for a scope step. */
function ScopeDisclosure({ collapsed, onToggle }: { collapsed: boolean; onToggle(): void }) {
  const { t } = useTranslation();
  return (
    <IconButton
      icon={collapsed ? "chevronRight" : "chevronDown"}
      size={16}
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
    ></div>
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
}: {
  steps: readonly ExtensionScriptStep[];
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
}) {
  const { tRaw } = useTranslation();
  const isDragging = layout.draggingId !== null;
  const isNested = childListId !== "root" || pathPrefix.length > 0;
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
              nested={isNested}
              highlightConnector={highlightConnectors}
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
  readonly steps: readonly ExtensionScriptStep[];
  readonly label: string | null;
};

/**
 * Render one child list of an If. The paired else list uses the same block
 * surface and disclosure as If itself; its connector follows the If's nesting
 * level because the two blocks are selected and removed as one unit.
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
  nested,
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
  nested: boolean;
  continuationRail: boolean;
  trailingRail: boolean;
  railHighlighted: boolean;
}) {
  const { t } = useTranslation();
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
            {nested && (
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
  nested,
  hasFollowingSibling,
  hasConnectorContinuation,
  highlightConnector = false,
}: {
  step: ExtensionScriptStep;
  readOnly: boolean;
  path: StepPath;
  selected: boolean;
  selectedPath: StepPath | null;
  onEdit(path: StepPath, expressionPath?: ExpressionPath): void;
  layout: BlockLayout;
  scopePath: StepPath | null;
  nested: boolean;
  hasFollowingSibling: boolean;
  hasConnectorContinuation: boolean;
  highlightConnector?: boolean;
}) {
  const { t, tRaw } = useTranslation();
  const currentPathKey = pathKey(path);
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
  const blockClass = `${invalid ? " is-scope-invalid" : ""}${dragged ? " is-dragging" : ""}`;
  const edit = (event: ReactMouseEvent<HTMLElement>) => {
    const accepted = layout.onBlockClick(path, stepId, event);
    if (accepted && stepNeedsEditor(step) && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
      const anchor =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>("[data-expression-anchor]")
          : null;
      const expressionPart = anchor?.dataset.expressionAnchor;
      onEdit(path, expressionPart ? [expressionPart as ExpressionPath[number]] : undefined);
    }
  };
  if (step.op === "if") {
    const childLists = childListsOf(step);
    const primaryChildList = childLists[0];
    const primaryChildListId = primaryChildList?.id;
    const primaryCollapsed = primaryChildListId
      ? layout.collapsedBranchIds.has(branchCollapseKey(stepId, primaryChildListId))
      : false;
    const primaryHiddenCount = primaryCollapsed
      ? countStepsInList(primaryChildList?.steps ?? [])
      : 0;
    const branches: readonly ScriptBranch[] = childLists.map((childList, index) => ({
      childListId: childList.id,
      steps: childList.steps,
      label: index === 0 ? null : tRaw("workspace.scripts.studio.elseBranch"),
    }));
    const hasElse = branches.length > 1;
    const railHighlighted = highlightConnector || selected;
    return (
      <div
        className={`redux-script-step-container redux-script-scope ${visualCategoryClass(step)}${blockClass}`}
        data-script-step-id={stepId}
        onPointerDownCapture={(event) => layout.onBlockPointerDown(stepId, event)}
      >
        {nested && (
          <>
            <StepConnector position="top" highlighted={railHighlighted} />
            {!hasElse && (hasFollowingSibling || hasConnectorContinuation) && (
              <StepConnector position="bottom" highlighted={railHighlighted} />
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
            })}
            {primaryCollapsed && primaryHiddenCount > 0 && (
              <span className="redux-script-collapse-badge">
                {t("workspace.scripts.studio.collapse.summary" as never, {
                  count: primaryHiddenCount,
                })}
              </span>
            )}
          </Button>
          {nested && hasElse && <StepConnector position="bottom" highlighted={railHighlighted} />}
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
            selected={selected}
            onParentClick={edit}
            nested={nested}
            continuationRail={nested && hasElse && index === 0}
            trailingRail={
              nested && hasElse && index > 0 && (hasFollowingSibling || hasConnectorContinuation)
            }
            railHighlighted={railHighlighted}
          />
        ))}
      </div>
    );
  }
  if (step.op === "repeat" || step.op === "forEach" || step.op === "for" || step.op === "while") {
    const bodyScopePath = step.op === "forEach" ? path : scopePath;
    const bodyChildList = childListsOf(step)[0];
    const bodyChildListId = bodyChildList?.id ?? "root";
    const bodySteps = bodyChildList?.steps ?? [];
    const hiddenCount = collapsed ? countStepsInList(bodySteps) : 0;
    return (
      <div
        className={`redux-script-step-container redux-script-scope ${visualCategoryClass(step)}${blockClass}`}
        data-script-step-id={stepId}
        onPointerDownCapture={(event) => layout.onBlockPointerDown(stepId, event)}
      >
        {nested && (
          <StepConnectorPair
            showBottom={hasFollowingSibling || hasConnectorContinuation}
            highlighted={highlightConnector || selected}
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
      {nested && (
        <StepConnectorPair
          showBottom={hasFollowingSibling || hasConnectorContinuation}
          highlighted={highlightConnector || selected}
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
          className={`redux-script-flow-node redux-script-step-surface${selected ? " is-selected" : ""}${invalid ? " is-scope-invalid" : ""}`}
          aria-invalid={invalid || undefined}
          data-tip-title={diagnosticTipTitle}
          data-tip-desc={diagnosticTipDesc}
          onClick={edit}
        >
          {stepSummary(step, tRaw, {
            scopeInvalid: invalid,
            targetInvalid,
            expressionInvalid,
          })}
        </Button>
      </div>
    </div>
  );
}

export function NodePalette({
  targets,
  selectedTarget,
  onTargetChange,
  onChoose,
  onStartDrag,
  onCreateParameter,
}: {
  targets: readonly InsertionTarget[];
  selectedTarget: InsertionTarget;
  onTargetChange(target: InsertionTarget): void;
  onChoose(step: ExtensionScriptStep): void;
  onStartDrag(step: ExtensionScriptStep, event: ReactPointerEvent<HTMLElement>): void;
  onCreateParameter?: () => void;
}) {
  const { t, tRaw } = useTranslation();
  const categories: readonly PaletteCategory[] = ["selection", "notes", "events", "control"];
  return (
    <div
      className="redux-script-node-palette"
      role="menu"
      aria-label={t("workspace.scripts.studio.nodePalette" as never)}
    >
      {targets.length > 1 && (
        <div
          className="redux-script-insertion-targets"
          role="group"
          aria-label={t("workspace.scripts.studio.insertTarget" as never)}
        >
          {targets.map((target, index) => (
            <Button
              key={`${target.childListId}:${target.index}:${index}`}
              variant={
                target.childListId === selectedTarget.childListId &&
                target.index === selectedTarget.index
                  ? "solid"
                  : "outlined"
              }
              size="sm"
              onClick={() => onTargetChange(target)}
            >
              {target.childListId === "root"
                ? t("workspace.scripts.studio.insert.after" as never)
                : tRaw(
                    target.childListId === "then"
                      ? "workspace.scripts.studio.thenBranch"
                      : target.childListId === "else"
                        ? "workspace.scripts.studio.elseBranch"
                        : "workspace.scripts.studio.body",
                  )}
            </Button>
          ))}
        </div>
      )}
      {categories.map((category) => (
        <section key={category} className="redux-script-node-palette-group">
          <h3>{tRaw(`workspace.scripts.studio.nodeCategory.${category}`)}</h3>
          {SCRIPT_NODE_REGISTRY.filter((item) => item.category === category).map((item) => (
            <Fragment key={item.id}>
              <Button
                variant="plain"
                block
                className="redux-script-node-palette-item"
                role="menuitem"
                onPointerDown={(event) => onStartDrag(item.create(), event)}
                onClick={() => onChoose(item.create())}
              >
                {tRaw(item.labelKey)}
              </Button>
              {item.id === "define-variable" && onCreateParameter && (
                <Button
                  variant="plain"
                  block
                  className="redux-script-node-palette-item"
                  role="menuitem"
                  data-script-parameter-step-type="true"
                  onClick={onCreateParameter}
                >
                  {tRaw("workspace.scripts.studio.node.defineParameter")}
                </Button>
              )}
            </Fragment>
          ))}
        </section>
      ))}
    </div>
  );
}
