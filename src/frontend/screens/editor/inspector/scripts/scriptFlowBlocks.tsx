import { type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { SCRIPT_NODE_REGISTRY } from "../../../../../core/extensions/scriptNodeRegistry.ts";
import { PaletteCategory } from "./scriptEditorTypes.ts";
import { InsertionTarget } from "./scriptEditorModel.ts";
import { nodeSummary, SummaryGroup } from "./scriptFlowNodes.tsx";
import { ExpressionPreview } from "./scriptNodeEditorFields.tsx";
import { assignmentNodeSummary } from "./scriptFlowNodes.tsx";
import { forEachSummary } from "./scriptFlowNodes.tsx";
import { conditionSummary } from "./scriptFlowNodes.tsx";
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

import type {
  ExtensionScriptStep,
  StepAssignmentValue,
} from "../../../../../core/extensions/steps.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import type { ExpressionPath } from "./scriptEditorTypes.ts";
import { type CSSProperties } from "react";

/** Return whether a Step has user-editable computed inputs worth opening. */
export function stepNeedsEditor(step: ExtensionScriptStep): boolean {
  if (step.op === "create" || step.op === "notice" || step.op === "repeat") {
    return false;
  }
  if (step.op === "forEach") {
    return !(step.steps.length === 1 && step.steps[0]?.op === "create");
  }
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
      return "objects";
    case "define":
    case "set":
      return "data";
    case "notice":
      return "advanced";
  }
}

/** Return the category class shared by a step and its connector-owning element. */
function visualCategoryClass(step: ExtensionScriptStep): string {
  return `is-category-${visualCategoryForStep(step)}`;
}

type StepConnectorPosition = "top" | "bottom" | "branch";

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
  const isDragging = layout.draggingId !== null && layout.dragPlaceholderHeight !== null;
  const isDragTarget =
    isDragging && layout.dropTarget?.listKey === targetKey && layout.dropTarget.index === index;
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
        isDragTarget
          ? ({
              "--redux-script-drag-placeholder-height": `${layout.dragPlaceholderHeight}px`,
            } as CSSProperties)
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
  scopeBodyPath = null,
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
  scopeBodyPath?: StepPath | null;
  showEndMarker?: boolean;
  continueLastConnector?: boolean;
}) {
  const { tRaw } = useTranslation();
  const isDragging = layout.draggingId !== null && layout.dragPlaceholderHeight !== null;
  const isNested = branch !== "root" || pathPrefix.length > 0;
  return (
    <div
      className={`redux-script-step-list redux-script-block-list${branch !== "root" || pathPrefix.length > 0 ? " is-nested" : ""}${isDragging ? " is-dragging" : ""}`}
      data-script-drop-list={listKey(pathPrefix, branch)}
      data-script-drop-path={pathKey(pathPrefix)}
      data-script-drop-branch={branch}
      style={
        isDragging
          ? ({
              "--redux-script-drag-placeholder-height": `${layout.dragPlaceholderHeight}px`,
            } as CSSProperties)
          : undefined
      }
    >
      <InsertionSlot
        pathPrefix={pathPrefix}
        branch={branch}
        index={0}
        empty={steps.length === 0}
        end={showEndMarker && steps.length === 0}
        layout={layout}
      />
      {steps.length === 0 && scopeBodyPath && (
        <span className="redux-script-empty-body-hint is-category-flow">
          {isNested && <StepConnectorPair showBottom={continueLastConnector} />}
          {tRaw("workspace.scripts.studio.emptyBranch")}
        </span>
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
  const invalid = layout.scopeInvalidIds.has(stepId);
  const targetInvalid = layout.scopeTargetInvalidIds.has(stepId);
  const expressionInvalid = layout.scopeExpressionInvalidIds.has(stepId);
  const expressionTypeInvalid = layout.expressionTypeInvalidIds.has(stepId);
  const activeExpressionPart =
    layout.activeExpressionEditor?.stepId === stepId
      ? layout.activeExpressionEditor.expressionPath[0]
      : undefined;
  const blockClass = `${invalid ? " is-scope-invalid" : ""}${layout.draggingId === stepId ? " is-dragging" : ""}`;
  const preview = (value: StepAssignmentValue, variable: "line" | "note" | "event" = "note") => (
    <ExpressionPreview
      value={value}
      variable={variable}
      memberJoinLabel={tRaw("workspace.scripts.studio.expression.memberJoin")}
      propertySuffixLabel={tRaw("workspace.scripts.studio.expression.propertySuffix")}
    />
  );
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
      onEdit(path, expressionPart ? [expressionPart as ExpressionPath[number]] : undefined);
    }
  };
  if (step.op === "if") {
    return (
      <div
        className={`redux-script-step-container redux-script-scope ${visualCategoryClass(step)}${invalid ? " is-scope-invalid" : ""}${layout.draggingId === stepId ? " is-dragging" : ""}`}
        data-script-step-id={stepId}
        onPointerDownCapture={(event) => layout.onBlockPointerDown(stepId, event)}
      >
        {nested && (
          <StepConnectorPair showBottom={hasFollowingSibling || hasConnectorContinuation} />
        )}
        <div className="redux-script-block-row">
          <div
            className={`redux-script-block redux-script-block-control${selected ? " is-selected" : ""}${blockClass}`}
          >
            <Button
              variant="plain"
              className={`redux-script-flow-node redux-script-step-surface${selected ? " is-selected" : ""}${blockClass}`}
              data-active-expression-part={activeExpressionPart}
              onClick={edit}
            >
              <SummaryGroup>
                <strong>{tRaw("workspace.scripts.studio.node.if")}</strong>{" "}
                <span>
                  {step.when === undefined
                    ? conditionSummary(step.condition, tRaw)
                    : preview(step.when)}
                </span>
              </SummaryGroup>
            </Button>
          </div>
        </div>
        <div className="redux-script-step-children">
          <StepList
            steps={step.then}
            readOnly={readOnly}
            branch="then"
            pathPrefix={path}
            selectedPath={selectedPath}
            onEdit={onEdit}
            layout={layout}
            scopePath={scopePath}
            continueLastConnector={hasFollowingSibling || Boolean(step.else?.length)}
          />
        </div>
        <div className="redux-script-block-row redux-script-else-block-row is-category-flow">
          <StepConnector position="branch" />
          <Button
            variant="plain"
            className={`redux-script-block redux-script-else-block redux-script-step-surface${selected ? " is-selected" : ""}${blockClass}`}
            data-active-expression-part={activeExpressionPart}
            onClick={edit}
          >
            <strong>{tRaw("workspace.scripts.studio.elseBranch")}</strong>
          </Button>
        </div>
        <div className="redux-script-step-children">
          <StepList
            steps={step.else ?? []}
            readOnly={readOnly}
            branch="else"
            pathPrefix={path}
            selectedPath={selectedPath}
            onEdit={onEdit}
            layout={layout}
            scopePath={scopePath}
            continueLastConnector={hasFollowingSibling}
          />
        </div>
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
        <div className="redux-script-block-row">
          {step.op === "forEach" ? (
            <Button
              variant="plain"
              className={`redux-script-block redux-script-block-control redux-script-scope-header redux-script-for-each-header redux-script-flow-node redux-script-step-surface${selected ? " is-selected" : ""}${blockClass}`}
              data-active-expression-part={activeExpressionPart}
              onClick={edit}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  edit(event as unknown as ReactMouseEvent<HTMLElement>);
                }
              }}
            >
              {forEachSummary(step, tRaw, expressionTypeInvalid)}
            </Button>
          ) : (
            <Button
              variant="plain"
              className={`redux-script-block redux-script-block-control redux-script-scope-header redux-script-step-surface${selected ? " is-selected" : ""}${blockClass}`}
              data-active-expression-part={activeExpressionPart}
              onClick={edit}
            >
              <SummaryGroup>
                <strong>
                  {step.op === "for"
                    ? tRaw("workspace.scripts.studio.node.for")
                    : step.op === "while"
                      ? tRaw("workspace.scripts.studio.node.while")
                      : tRaw("workspace.scripts.studio.node.repeat")}
                </strong>{" "}
                {step.op === "for" ? (
                  <code className="redux-script-code-label" translate="no">
                    {step.variable} = {preview(step.from)}…{preview(step.to)}
                  </code>
                ) : step.op === "while" ? (
                  <code className="redux-script-code-label" translate="no">
                    {preview(step.condition)}
                  </code>
                ) : (
                  <>
                    <span>{String(step.count)}</span>{" "}
                    <span>{tRaw("workspace.scripts.studio.repeatSuffix")}</span>
                  </>
                )}
              </SummaryGroup>
            </Button>
          )}
        </div>
        <div className="redux-script-step-children">
          <StepList
            steps={step.steps}
            readOnly={readOnly}
            branch="steps"
            pathPrefix={path}
            selectedPath={selectedPath}
            onEdit={onEdit}
            layout={layout}
            scopePath={bodyScopePath}
            scopeBodyPath={path}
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
      {(() => {
        const className =
          step.op === "assign"
            ? "redux-script-block-assignment redux-script-block-expression"
            : step.op === "create" || step.op === "update" || step.op === "delete"
              ? "redux-script-block-object-operation redux-script-block-write"
              : step.op === "define" || step.op === "set"
                ? "redux-script-block-variable"
                : "";
        return (
          <div
            className={`redux-script-block ${className}${selected ? " is-selected" : ""}${blockClass}`}
            data-script-step-id={stepId}
            data-active-expression-part={activeExpressionPart}
            onClick={(event) => {
              if (step.op === "assign" || event.target === event.currentTarget) {
                edit(event);
              }
            }}
            onPointerDownCapture={(event) => layout.onBlockPointerDown(stepId, event)}
          >
            {step.op === "assign" ? (
              <Button
                variant="plain"
                className="redux-script-flow-node redux-script-step-surface redux-script-assignment-flow-node"
                onClick={edit}
              >
                {assignmentNodeSummary(step, tRaw, targetInvalid, expressionInvalid)}
              </Button>
            ) : (
              <Button
                variant="plain"
                className="redux-script-flow-node redux-script-step-surface"
                onClick={edit}
              >
                {nodeSummary(step, tRaw, invalid)}
              </Button>
            )}
          </div>
        );
      })()}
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
