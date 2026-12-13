import { type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { SCRIPT_NODE_REGISTRY } from "../../../../../core/extensions/scriptNodeRegistry.ts";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { PaletteCategory } from "./scriptEditorTypes.ts";
import { InsertionTarget } from "./scriptEditorModel.ts";
import { stepSummary } from "./scriptFlowNodes.tsx";
import { Fragment } from "react";
import { pathKey } from "./scriptEditorOperations.tsx";
import { listKey } from "./scriptEditorOperations.tsx";
import { BlockLayout } from "./scriptEditorTypes.ts";
import { StepPathPart } from "./scriptEditorTypes.ts";
import { StepPath } from "./scriptEditorTypes.ts";
/**
 * The flow graph's blocks: the connector, the insertion slot, one block, one list,
 * and the palette.
 *
 * A block renders one statement and the places a drop can land around it. Layout and
 * selection arrive as inputs, so nothing here decides where a step sits or which one
 * is selected.
 */

/**
 * The per-step editor panels the flow graph embeds.
 *
 * Every editor here edits one step of one kind and reports the whole step back;
 * none of them owns canvas, drag, or selection state, which stays with the flow
 * graph that mounts them.
 */

import type { ExtensionScriptStep } from "../../../../../core/extensions/steps.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import type { ExpressionPath } from "./scriptEditorTypes.ts";

/** Return whether a Step has user-editable computed inputs worth opening. */
export function stepNeedsEditor(step: ExtensionScriptStep): boolean {
  void step;
  return true;
}

type ScriptVisualCategory = "flow" | "objects" | "data" | "advanced";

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

type StepConnectorPosition = "top" | "bottom";

/** Render one explicit tree connector segment owned by its step row. */
function StepConnector({ position }: { position: StepConnectorPosition }) {
  return (
    <span
      className={`redux-script-tree-connector redux-script-tree-connector-${position}`}
      aria-hidden="true"
    />
  );
}

/** Render the upper and optional lower connector segments for one step. */
function StepConnectorPair({ showBottom }: { showBottom: boolean }) {
  return (
    <>
      <StepConnector position="top" />
      {showBottom && <StepConnector position="bottom" />}
    </>
  );
}

/** Render the session-only disclosure control for a scope step. */
function ScopeDisclosure({ collapsed, onToggle }: { collapsed: boolean; onToggle(): void }) {
  const { t } = useTranslation();
  return (
    <IconButton
      icon={collapsed ? "chevronRight" : "chevronDown"}
      size={12}
      compact
      variant="plain"
      className="redux-script-scope-disclosure"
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

/** Render the stable row used when a nested body has no statement yet. */
function EmptyBodyRow({ message, showBottom }: { message: string; showBottom: boolean }) {
  return (
    <div className="redux-script-block-row redux-script-empty-body-row is-category-flow">
      <StepConnectorPair showBottom={showBottom} />
      <span className="redux-script-empty-body-hint">{message}</span>
    </div>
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
  branch,
  index,
  empty = false,
  end = false,
  layout,
}: {
  pathPrefix: StepPath;
  branch: StepPathPart["branch"];
  index: number;
  empty?: boolean;
  end?: boolean;
  layout: BlockLayout;
}) {
  const { t } = useTranslation();
  const targetKey = listKey(pathPrefix, branch);
  const isDragging = layout.draggingId !== null;
  const isDragTarget =
    isDragging && layout.dropTarget?.listKey === targetKey && layout.dropTarget.index === index;
  const placeholderHeight = isDragTarget ? layout.dragPlaceholderHeight : null;
  const placeholderWidth = isDragTarget ? layout.dragPlaceholderWidth : null;
  return (
    <div
      className={`redux-script-insertion-slot${isDragging ? " is-dragging" : ""}${isDragTarget ? " is-drag-target" : ""}`}
      data-script-drop-slot="true"
      data-script-drop-list={targetKey}
      data-script-drop-path={pathKey(pathPrefix)}
      data-script-drop-branch={branch}
      data-script-drop-index={index}
      data-script-drop-empty={empty ? "true" : undefined}
      data-script-drop-end={end ? "true" : undefined}
      aria-hidden={!isDragging ? "true" : undefined}
      style={
        placeholderHeight !== null || placeholderWidth !== null
          ? {
              height: placeholderHeight !== null ? `${placeholderHeight}px` : undefined,
              width: placeholderWidth !== null ? `${placeholderWidth}px` : undefined,
              minHeight: placeholderHeight !== null ? `${placeholderHeight}px` : undefined,
              minWidth: placeholderWidth !== null ? `${placeholderWidth}px` : undefined,
            }
          : undefined
      }
    >
      {end && isDragging && (
        <span className="redux-script-scope-end-marker">
          {t("workspace.scripts.studio.traversalEnd" as never)}
        </span>
      )}
    </div>
  );
}

export function StepList({
  steps,
  readOnly,
  pathPrefix = [],
  branch = "root",
  selectedPath,
  onEdit,
  layout,
  scopePath = null,
  showEndMarker = false,
  continueLastConnector = false,
}: {
  steps: readonly ExtensionScriptStep[];
  readOnly: boolean;
  pathPrefix?: StepPath;
  branch?: StepPathPart["branch"];
  selectedPath: StepPath | null;
  onEdit(path: StepPath, expressionPath?: ExpressionPath): void;
  layout: BlockLayout;
  scopePath?: StepPath | null;
  showEndMarker?: boolean;
  continueLastConnector?: boolean;
}) {
  const { tRaw } = useTranslation();
  const isDragging = layout.draggingId !== null;
  const isNested = branch !== "root" || pathPrefix.length > 0;
  return (
    <div
      className={`redux-script-step-list redux-script-block-list${branch !== "root" || pathPrefix.length > 0 ? " is-nested" : ""}${isDragging ? " is-dragging" : ""}`}
      data-script-drop-list={listKey(pathPrefix, branch)}
      data-script-drop-path={pathKey(pathPrefix)}
      data-script-drop-branch={branch}
    >
      <InsertionSlot
        pathPrefix={pathPrefix}
        branch={branch}
        index={0}
        empty={steps.length === 0}
        end={showEndMarker && steps.length === 0}
        layout={layout}
      />
      {steps.length === 0 && isNested && (
        <EmptyBodyRow
          message={tRaw("workspace.scripts.studio.emptyBranch")}
          showBottom={continueLastConnector}
        />
      )}
      {steps.map((step, index) => {
        const path = [...pathPrefix, { branch, index }] as const;
        return (
          <Fragment key={layout.idForStep(step)}>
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
              hasFollowingSibling={index < steps.length - 1}
              hasConnectorContinuation={continueLastConnector && index === steps.length - 1}
            />
            <InsertionSlot
              pathPrefix={pathPrefix}
              branch={branch}
              index={index + 1}
              end={showEndMarker && index + 1 === steps.length}
              layout={layout}
            />
          </Fragment>
        );
      })}
    </div>
  );
}

type ScriptBranch = {
  readonly branch: "then" | "else";
  readonly steps: readonly ExtensionScriptStep[];
  readonly label: string | null;
};

/** Render one branch with one shared node and connector implementation. */
function ScriptBranchView({
  branch,
  steps,
  path,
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
}: ScriptBranch & {
  path: StepPath;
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
}) {
  return (
    <section className="redux-script-branch" data-script-branch={branch}>
      <div className="redux-script-branch-body">
        <div
          className={`redux-script-branch-content redux-script-collapsible-body${collapsed ? " is-collapsed" : ""}`}
          aria-hidden={collapsed}
        >
          {label !== null && (
            <div className="redux-script-block-row redux-script-scope-header-row">
              <StepConnectorPair
                showBottom={steps.length > 0 || hasFollowingSibling || !collapsed}
              />
              <ScopeDisclosure collapsed={collapsed} onToggle={onToggle} />
              <Button
                variant="plain"
                className={`redux-script-block redux-script-block-control redux-script-scope-header redux-script-flow-node redux-script-step-surface${selected ? " is-selected" : ""}`}
                onClick={onParentClick}
                aria-label={label}
              >
                <span>{label}</span>
              </Button>
            </div>
          )}
          <StepList
            steps={steps}
            readOnly={readOnly}
            branch={branch}
            pathPrefix={path}
            selectedPath={selectedPath}
            onEdit={onEdit}
            layout={layout}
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
}) {
  const { tRaw } = useTranslation();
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
  const activeExpressionPart =
    layout.activeExpressionEditor?.stepId === stepId
      ? layout.activeExpressionEditor.expressionPath[0]
      : undefined;
  const blockClass = `${invalid ? " is-scope-invalid" : ""}${layout.draggingId === stepId ? " is-dragging" : ""}`;
  const edit = (event: ReactMouseEvent<HTMLElement>) => {
    if (readOnly) {
      return;
    }
    const accepted = layout.onBlockClick(path, stepId, event);
    if (
      accepted &&
      !readOnly &&
      stepNeedsEditor(step) &&
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      const anchor =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>("[data-expression-anchor]")
          : null;
      const expressionPart = anchor?.dataset.expressionAnchor;
      const editorPath =
        step.op === "forEach" && step.steps.length === 1 && step.steps[0]?.op === "create"
          ? ([...path, { branch: "steps", index: 0 }] as const)
          : path;
      onEdit(editorPath, expressionPart ? [expressionPart as ExpressionPath[number]] : undefined);
    }
  };
  if (step.op === "forEach" && step.steps.length === 1 && step.steps[0]?.op === "create") {
    const createStep = step.steps[0];
    const createStepId = layout.idForStep(createStep);
    return (
      <div
        className={`redux-script-block-row ${visualCategoryClass(createStep)}${invalid ? " is-scope-invalid" : ""}${layout.draggingId === stepId ? " is-dragging" : ""}`}
        data-script-step-id={stepId}
      >
        {nested && (
          <StepConnectorPair showBottom={hasFollowingSibling || hasConnectorContinuation} />
        )}
        <div
          className={`redux-script-block${selected ? " is-selected" : ""}${blockClass}`}
          data-script-step-id={stepId}
          data-script-editor-anchor-id={createStepId}
          data-active-expression-part={activeExpressionPart}
          onPointerDownCapture={(event) => layout.onBlockPointerDown(stepId, event)}
          onClick={edit}
        >
          <Button
            variant="plain"
            className={`redux-script-flow-node redux-script-step-surface${selected ? " is-selected" : ""}`}
            onClick={edit}
          >
            {stepSummary(createStep, tRaw, {
              scopeInvalid: invalid,
              expressionTypeInvalid,
            })}
          </Button>
        </div>
      </div>
    );
  }
  if (step.op === "if") {
    const thenCollapsed = layout.collapsedBranchIds.has(`${stepId}:then`);
    const elseCollapsed = layout.collapsedBranchIds.has(`${stepId}:else`);
    const branches: readonly ScriptBranch[] = [
      {
        branch: "then",
        steps: step.then,
        label: null,
      },
      {
        branch: "else",
        steps: step.else ?? [],
        label: tRaw("workspace.scripts.studio.elseBranch"),
      },
    ];
    return (
      <div
        className={`redux-script-step-container redux-script-scope ${visualCategoryClass(step)}${invalid ? " is-scope-invalid" : ""}${layout.draggingId === stepId ? " is-dragging" : ""}`}
        data-script-step-id={stepId}
        onPointerDownCapture={(event) => layout.onBlockPointerDown(stepId, event)}
      >
        {nested && (
          <StepConnectorPair showBottom={hasFollowingSibling || hasConnectorContinuation} />
        )}
        <div className="redux-script-block-row redux-script-scope-header-row">
          <ScopeDisclosure
            collapsed={thenCollapsed}
            onToggle={() => layout.onToggleBranch(stepId, "then")}
          />
          <Button
            variant="plain"
            className={`redux-script-block redux-script-block-control redux-script-scope-header redux-script-flow-node redux-script-step-surface${selected ? " is-selected" : ""}${blockClass}`}
            data-active-expression-part={activeExpressionPart}
            onClick={edit}
          >
            {stepSummary(step, tRaw, {
              scopeInvalid: invalid,
              expressionTypeInvalid,
            })}
          </Button>
        </div>
        {branches.map((branch, index) => (
          <ScriptBranchView
            key={branch.branch}
            {...branch}
            path={path}
            readOnly={readOnly}
            selectedPath={selectedPath}
            onEdit={onEdit}
            layout={layout}
            scopePath={scopePath}
            hasFollowingSibling={hasFollowingSibling || index < branches.length - 1}
            collapsed={branch.branch === "then" ? thenCollapsed : elseCollapsed}
            onToggle={() => layout.onToggleBranch(stepId, branch.branch)}
            selected={selected}
            onParentClick={edit}
          />
        ))}
      </div>
    );
  }
  if (step.op === "repeat" || step.op === "forEach" || step.op === "for" || step.op === "while") {
    const bodyScopePath = step.op === "forEach" ? path : scopePath;
    return (
      <div
        className={`redux-script-step-container redux-script-scope ${visualCategoryClass(step)}${invalid ? " is-scope-invalid" : ""}${layout.draggingId === stepId ? " is-dragging" : ""}`}
        data-script-step-id={stepId}
        onPointerDownCapture={(event) => layout.onBlockPointerDown(stepId, event)}
      >
        {nested && (
          <StepConnectorPair showBottom={hasFollowingSibling || hasConnectorContinuation} />
        )}
        <div className="redux-script-block-row redux-script-scope-header-row">
          <ScopeDisclosure collapsed={collapsed} onToggle={() => layout.onToggleScope(stepId)} />
          <Button
            variant="plain"
            className={`redux-script-block redux-script-block-control redux-script-scope-header redux-script-flow-node redux-script-step-surface${selected ? " is-selected" : ""}${blockClass}`}
            data-active-expression-part={activeExpressionPart}
            onClick={edit}
          >
            {stepSummary(step, tRaw, {
              scopeInvalid: invalid,
              expressionTypeInvalid,
            })}
          </Button>
        </div>
        <div
          className={`redux-script-step-children redux-script-collapsible-body${collapsed ? " is-collapsed" : ""}`}
          aria-hidden={collapsed}
        >
          <StepList
            steps={step.steps}
            readOnly={readOnly}
            branch="steps"
            pathPrefix={path}
            selectedPath={selectedPath}
            onEdit={onEdit}
            layout={layout}
            scopePath={bodyScopePath}
            showEndMarker
            continueLastConnector={hasFollowingSibling}
          />
        </div>
      </div>
    );
  }
  return (
    <div
      className={`redux-script-block-row ${visualCategoryClass(step)}${invalid ? " is-scope-invalid" : ""}${layout.draggingId === stepId ? " is-dragging" : ""}`}
      data-script-step-id={stepId}
    >
      {nested && <StepConnectorPair showBottom={hasFollowingSibling || hasConnectorContinuation} />}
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
          className={`redux-script-flow-node redux-script-step-surface${selected ? " is-selected" : ""}`}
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
}: {
  targets: readonly InsertionTarget[];
  selectedTarget: InsertionTarget;
  onTargetChange(target: InsertionTarget): void;
  onChoose(step: ExtensionScriptStep): void;
  onStartDrag(step: ExtensionScriptStep, event: ReactPointerEvent<HTMLElement>): void;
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
              key={`${target.branch}:${target.index}:${index}`}
              variant={
                target.branch === selectedTarget.branch && target.index === selectedTarget.index
                  ? "solid"
                  : "outlined"
              }
              size="sm"
              onClick={() => onTargetChange(target)}
            >
              {target.branch === "root"
                ? t("workspace.scripts.studio.insert.after" as never)
                : tRaw(
                    target.branch === "then"
                      ? "workspace.scripts.studio.thenBranch"
                      : target.branch === "else"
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
            <Button
              variant="plain"
              block
              className="redux-script-node-palette-item"
              role="menuitem"
              key={item.id}
              onPointerDown={(event) => onStartDrag(item.create(), event)}
              onClick={() => onChoose(item.create())}
            >
              {tRaw(item.labelKey)}
            </Button>
          ))}
        </section>
      ))}
    </div>
  );
}
