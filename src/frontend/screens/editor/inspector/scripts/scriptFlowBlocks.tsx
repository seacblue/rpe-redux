import { type MouseEvent as ReactMouseEvent } from "react";
import { SCRIPT_NODE_REGISTRY } from "../../../../../core/extensions/scriptNodeRegistry.ts";
import { PaletteCategory } from "./scriptEditorTypes.ts";
import { InsertionTarget } from "./scriptEditorModel.ts";
import { nodeSummary } from "./scriptFlowNodes.tsx";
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
/* eslint-disable max-lines -- the block shell and its slot geometry share one set of selectors. */

/**
 * The per-step editor panels the flow graph embeds.
 *
 * Every editor here edits one step of one kind and reports the whole step back;
 * none of them owns canvas, drag, or selection state, which stays with the flow
 * graph that mounts them.
 */

import { type ReactNode } from "react";
import { expressionToSource } from "../../../../../core/extensions/scriptBlocks.ts";

import { isChartObjectId, type ChartObjectId } from "../../../../../core/global/chart/identity.ts";

import type {
  ExtensionScriptStep,
  StepAssignmentValue,
  StepBinaryOperator,
  StepUnaryOperator,
  StepValueType,
} from "../../../../../core/extensions/steps.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";

import { Input } from "../../../../../design/components/input/Input.tsx";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";

import type { BindingInfo, ExpressionPath, FieldObject, Variable } from "./scriptEditorTypes.ts";
import {
  binaryOperators,
  unaryOperators,
  noteFields,
  eventFields,
  valueKind,
  isRecord,
  fieldReference,
  fieldsForReference,
  updateRecord,
} from "./scriptEditorOperations.tsx";

import { type CSSProperties } from "react";
export function LegacyExpressionEditor({
  value,
  variable,
  bindings = [],
  variables = [],
  readOnly,
  onChange,
  onRemove,
  allowRemove = true,
  expressionPath = [],
  onFocus,
  onAdd,
  depth = 0,
}: {
  value: StepAssignmentValue;
  variable: Variable;
  bindings?: readonly BindingInfo[];
  variables?: readonly string[];
  variableTypes?: ReadonlyMap<string, StepValueType>;
  readOnly: boolean;
  onChange(value: StepAssignmentValue): void;
  onRemove?: () => void;
  allowRemove?: boolean;
  expressionPath?: ExpressionPath;
  onFocus?: (path: ExpressionPath) => void;
  onAdd?: (path: ExpressionPath) => void;
  depth?: number;
}) {
  const { t } = useTranslation();
  const fields = variable === "note" ? noteFields : eventFields;
  const kind = valueKind(value);
  let controls: ReactNode;
  if (kind === "field") {
    const fieldName = isRecord(value) && typeof value.field === "string" ? value.field : fields[0];
    const reference = fieldReference(value, variable);
    const fieldOptions = fieldsForReference(reference, variable);
    const visibleBindings = [
      ...bindings,
      ...(reference.kind === "binding" &&
      !bindings.some((binding) => binding.name === reference.name)
        ? [{ name: reference.name, object: reference.object }]
        : []),
    ];
    const bindingIsOutOfScope =
      reference.kind === "binding" &&
      !bindings.some(
        (binding) => binding.name === reference.name && binding.object === reference.object,
      );
    const objectLabel: FieldObject =
      reference.kind === "object" ? reference.object : variable === "note" ? "notes" : "events";
    controls = (
      <span className="redux-script-field-reference">
        <Select
          className="redux-script-expression-input"
          data-select-tone={bindingIsOutOfScope ? "danger" : undefined}
          value={
            reference.kind === "binding"
              ? `binding:${reference.name}`
              : reference.kind === "metadata"
                ? "metadata"
                : "object"
          }
          disabled={readOnly}
          aria-label={t("workspace.scripts.studio.expression.reference" as never)}
          onChange={(event) =>
            onChange(
              updateRecord(value, {
                reference: event.currentTarget.value.startsWith("binding:")
                  ? {
                      kind: "binding",
                      name: event.currentTarget.value.slice("binding:".length),
                      object:
                        bindings.find(
                          (binding) => `binding:${binding.name}` === event.currentTarget.value,
                        )?.object ?? (variable === "note" ? "notes" : "events"),
                    }
                  : event.currentTarget.value === "metadata"
                    ? { kind: "metadata" }
                    : { kind: "object", object: objectLabel, id: "" as ChartObjectId },
              }),
            )
          }
        >
          {visibleBindings.map((binding) => (
            <option
              value={`binding:${binding.name}`}
              key={`binding:${binding.name}:${binding.object}`}
              data-select-tone={
                bindingIsOutOfScope &&
                reference.kind === "binding" &&
                binding.name === reference.name
                  ? "danger"
                  : undefined
              }
              translate="no"
            >
              {binding.name}
            </option>
          ))}
          <option value="object">
            {t("workspace.scripts.studio.expression.specificObject" as never)}
          </option>
          <option value="metadata" translate="no">
            metadata
          </option>
        </Select>
        {reference.kind === "object" && (
          <>
            <Select
              className="redux-script-expression-input"
              value={reference.object}
              disabled={readOnly}
              aria-label={t("workspace.scripts.studio.expression.objectType" as never)}
              onChange={(event) =>
                onChange(
                  updateRecord(value, {
                    reference: { ...reference, object: event.currentTarget.value },
                  }),
                )
              }
            >
              <option value="notes" translate="no">
                note
              </option>
              <option value="events" translate="no">
                event
              </option>
              <option value="lines" translate="no">
                line
              </option>
            </Select>
            <Input
              className="redux-script-expression-input is-uuid"
              value={reference.id}
              disabled={readOnly}
              spellCheck={false}
              translate="no"
              aria-invalid={!isChartObjectId(reference.id)}
              aria-label={t("workspace.scripts.studio.expression.objectId" as never)}
              onChange={(event) =>
                onChange(
                  updateRecord(value, {
                    reference: { ...reference, id: event.currentTarget.value as ChartObjectId },
                  }),
                )
              }
            />
          </>
        )}
        <Select
          className="redux-script-expression-input"
          value={fieldOptions.includes(fieldName) ? fieldName : fieldOptions[0]}
          disabled={readOnly}
          aria-label={t("workspace.scripts.studio.expression.field" as never)}
          onChange={(event) => onChange(updateRecord(value, { field: event.currentTarget.value }))}
        >
          {fieldOptions.map((field) => (
            <option value={field} key={field} translate="no">
              {field}
            </option>
          ))}
        </Select>
        {reference.kind === "object" && !isChartObjectId(reference.id) && (
          <small className="redux-script-expression-error" aria-live="polite">
            {t("workspace.scripts.studio.expression.invalidObjectId" as never)}
          </small>
        )}
      </span>
    );
  } else if (kind === "literal-number") {
    controls = (
      <input
        className="redux-script-expression-input"
        type="number"
        value={Number.isFinite(value as number) ? (value as number) : 0}
        disabled={readOnly}
        aria-label={t("workspace.scripts.studio.expression.number" as never)}
        onChange={(event) => onChange(Number(event.currentTarget.value) || 0)}
      />
    );
  } else if (kind === "literal-boolean") {
    controls = (
      <Select
        className="redux-script-expression-input"
        value={String(value)}
        disabled={readOnly}
        aria-label={t("workspace.scripts.studio.expression.boolean" as never)}
        onChange={(event) => onChange(event.currentTarget.value === "true")}
      >
        <option value="true">true</option>
        <option value="false">false</option>
      </Select>
    );
  } else if (kind === "literal-string") {
    controls = (
      <input
        className="redux-script-expression-input is-string"
        value={value as string}
        disabled={readOnly}
        aria-label={t("workspace.scripts.studio.expression.string" as never)}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    );
  } else if (kind === "parameter") {
    const name = isRecord(value) ? String(value.parameter ?? value.expression ?? "") : "";
    controls = (
      <input
        className="redux-script-expression-input is-parameter"
        value={name}
        disabled={readOnly}
        aria-label={t("workspace.scripts.studio.expression.parameter" as never)}
        onChange={(event) => onChange({ parameter: event.currentTarget.value })}
      />
    );
  } else if (kind === "array") {
    const serialized = JSON.stringify(value);
    controls = (
      <Input
        className="redux-script-expression-input is-string"
        value={serialized === undefined ? "[]" : serialized}
        disabled={readOnly}
        spellCheck={false}
        translate="no"
        aria-label={t("workspace.scripts.studio.expression.array" as never)}
        onChange={(event) => {
          try {
            const parsed: unknown = JSON.parse(event.currentTarget.value);
            if (Array.isArray(parsed)) {
              onChange(parsed as StepAssignmentValue);
            }
          } catch {
            // Keep the last valid array while the user is typing JSON.
          }
        }}
      />
    );
  } else if (kind === "variable") {
    const name = isRecord(value) ? String(value.name ?? "") : "";
    const variableIsOutOfScope = !variables.includes(name);
    controls = (
      <Input
        className={`redux-script-expression-input is-parameter${variableIsOutOfScope ? " is-scope-invalid" : ""}`}
        value={name}
        disabled={readOnly}
        translate="no"
        spellCheck={false}
        aria-label={t("workspace.scripts.studio.expression.variable" as never)}
        onChange={(event) => onChange({ kind: "variable", name: event.currentTarget.value })}
      />
    );
  } else if (kind === "unary") {
    const expression = value as {
      operator: StepUnaryOperator;
      value: StepAssignmentValue;
    };
    controls = (
      <span className="redux-script-expression-group">
        <Select
          className="redux-script-operator"
          value={expression.operator}
          disabled={readOnly}
          aria-label={t("workspace.scripts.studio.expression.operator" as never)}
          onChange={(event) => {
            const nextOperator = event.currentTarget.value;
            onChange(
              nextOperator === "none"
                ? expression.value
                : {
                    kind: "unary",
                    operator: nextOperator as StepUnaryOperator,
                    value: expression.value,
                  },
            );
          }}
        >
          <option value="none">{t("workspace.scripts.studio.expression.noUnary" as never)}</option>
          {unaryOperators.map((item) => (
            <option value={item.value} key={item.value} translate="no">
              {item.label}
            </option>
          ))}
        </Select>
        <LegacyExpressionEditor
          value={expression.value}
          variable={variable}
          readOnly={readOnly}
          onChange={(child) => onChange(updateRecord(value, { value: child }))}
          bindings={bindings}
          variables={variables}
          allowRemove={allowRemove}
          onRemove={() => onChange(expression.value)}
          expressionPath={[...expressionPath, "operand"]}
          onFocus={onFocus}
          onAdd={onAdd}
          depth={depth + 1}
        />
      </span>
    );
  } else if (kind === "binary") {
    const expression = value as {
      operator: StepBinaryOperator;
      left: StepAssignmentValue;
      right: StepAssignmentValue;
    };
    controls = (
      <span className="redux-script-expression-group">
        <LegacyExpressionEditor
          value={expression.left}
          variable={variable}
          readOnly={readOnly}
          onChange={(left) => onChange(updateRecord(value, { left }))}
          bindings={bindings}
          variables={variables}
          allowRemove={allowRemove}
          onRemove={() => onChange(updateRecord(value, { left: 0 }))}
          expressionPath={[...expressionPath, "left"]}
          onFocus={onFocus}
          onAdd={onAdd}
          depth={depth + 1}
        />
        <Select
          className="redux-script-operator"
          value={expression.operator}
          disabled={readOnly}
          aria-label={t("workspace.scripts.studio.expression.operator" as never)}
          onChange={(event) =>
            onChange(updateRecord(value, { operator: event.currentTarget.value }))
          }
        >
          {binaryOperators.map((item) => (
            <option value={item.value} key={item.value}>
              {item.symbol}
            </option>
          ))}
        </Select>
        <LegacyExpressionEditor
          value={expression.right}
          variable={variable}
          readOnly={readOnly}
          onChange={(right) => onChange(updateRecord(value, { right }))}
          bindings={bindings}
          variables={variables}
          allowRemove={allowRemove}
          onRemove={() => onChange(updateRecord(value, { right: 0 }))}
          expressionPath={[...expressionPath, "right"]}
          onFocus={onFocus}
          onAdd={onAdd}
          depth={depth + 1}
        />
      </span>
    );
  } else if (kind === "conditional") {
    const expression = value as {
      condition: StepAssignmentValue;
      whenTrue: StepAssignmentValue;
      whenFalse: StepAssignmentValue;
    };
    controls = (
      <span className="redux-script-expression-group">
        <LegacyExpressionEditor
          value={expression.condition}
          variable={variable}
          readOnly={readOnly}
          onChange={(condition) => onChange(updateRecord(value, { condition }))}
          bindings={bindings}
          variables={variables}
          allowRemove={allowRemove}
          onRemove={() => onChange(updateRecord(value, { condition: false }))}
          expressionPath={[...expressionPath, "condition"]}
          onFocus={onFocus}
          onAdd={onAdd}
          depth={depth + 1}
        />
        <span className="redux-script-expression-symbol">?</span>
        <LegacyExpressionEditor
          value={expression.whenTrue}
          variable={variable}
          readOnly={readOnly}
          onChange={(whenTrue) => onChange(updateRecord(value, { whenTrue }))}
          bindings={bindings}
          variables={variables}
          allowRemove={allowRemove}
          onRemove={() => onChange(updateRecord(value, { whenTrue: 0 }))}
          expressionPath={[...expressionPath, "whenTrue"]}
          onFocus={onFocus}
          onAdd={onAdd}
          depth={depth + 1}
        />
        <span className="redux-script-expression-symbol">:</span>
        <LegacyExpressionEditor
          value={expression.whenFalse}
          variable={variable}
          readOnly={readOnly}
          onChange={(whenFalse) => onChange(updateRecord(value, { whenFalse }))}
          bindings={bindings}
          variables={variables}
          allowRemove={allowRemove}
          onRemove={() => onChange(updateRecord(value, { whenFalse: 0 }))}
          expressionPath={[...expressionPath, "whenFalse"]}
          onFocus={onFocus}
          onAdd={onAdd}
          depth={depth + 1}
        />
      </span>
    );
  } else if (kind === "beatOffset") {
    const expression = value as {
      value: StepAssignmentValue;
      numerator: number;
      denominator: number | "lineCount";
    };
    controls = (
      <span className="redux-script-expression-group">
        <span className="redux-script-expression-function">addBeat</span>
        <LegacyExpressionEditor
          value={expression.value}
          variable={variable}
          readOnly={readOnly}
          onChange={(child) => onChange(updateRecord(value, { value: child }))}
          bindings={bindings}
          variables={variables}
          allowRemove={allowRemove}
          onRemove={() => onChange(updateRecord(value, { value: 0 }))}
          expressionPath={[...expressionPath, "beatValue"]}
          onFocus={onFocus}
          onAdd={onAdd}
          depth={depth + 1}
        />
        <input
          className="redux-script-expression-number"
          type="number"
          value={expression.numerator}
          disabled={readOnly}
          aria-label={t("workspace.scripts.studio.expression.numerator" as never)}
          onChange={(event) =>
            onChange(updateRecord(value, { numerator: Number(event.currentTarget.value) || 0 }))
          }
        />
        <Select
          className="redux-script-expression-input"
          value={String(expression.denominator)}
          disabled={readOnly}
          onChange={(event) =>
            onChange(
              updateRecord(value, {
                denominator:
                  event.currentTarget.value === "lineCount"
                    ? "lineCount"
                    : Number(event.currentTarget.value) || 1,
              }),
            )
          }
        >
          <option value="lineCount">lineCount</option>
          <option value="1">1</option>
          <option value="2">2</option>
          <option value="4">4</option>
          <option value="8">8</option>
        </Select>
      </span>
    );
  } else {
    controls = (
      <input
        className="redux-script-expression-input"
        value={String(value)}
        disabled={readOnly}
        aria-label={t("workspace.scripts.studio.expression.value" as never)}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    );
  }
  return (
    <div
      className={`redux-script-expression-editor${depth > 0 ? " is-nested" : ""}`}
      data-expression-path={expressionPath.join(".")}
      onFocusCapture={() => onFocus?.(expressionPath)}
    >
      <div className="redux-script-expression-controls">
        {!readOnly && onAdd && (
          <IconButton
            icon="plus"
            size="caption"
            variant="plain"
            label={t("workspace.scripts.studio.expression.add" as never)}
            onClick={(event) => {
              event.stopPropagation();
              onFocus?.(expressionPath);
              onAdd(expressionPath);
            }}
          />
        )}
        {controls}
        {!readOnly && allowRemove && onRemove && (
          <IconButton
            icon="trash"
            size="caption"
            variant="plain"
            label={t("workspace.scripts.studio.expression.remove" as never)}
            onClick={onRemove}
          />
        )}
      </div>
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
      aria-hidden={end ? undefined : "true"}
      style={
        isDragTarget
          ? ({
              "--redux-script-drag-placeholder-height": `${layout.dragPlaceholderHeight}px`,
            } as CSSProperties)
          : undefined
      }
    >
      {end && (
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
  nested = false,
  pathPrefix = [],
  branch = "root",
  selectedPath,
  onEdit,
  layout,
  scopePath = null,
  scopeBodyPath = null,
  showEndMarker = false,
}: {
  steps: readonly ExtensionScriptStep[];
  readOnly: boolean;
  nested?: boolean;
  pathPrefix?: StepPath;
  branch?: StepPathPart["branch"];
  selectedPath: StepPath | null;
  onEdit(path: StepPath, expressionPath?: ExpressionPath): void;
  layout: BlockLayout;
  scopePath?: StepPath | null;
  scopeBodyPath?: StepPath | null;
  showEndMarker?: boolean;
}) {
  const { t } = useTranslation();
  const isDragging = layout.draggingId !== null && layout.dragPlaceholderHeight !== null;
  return (
    <div
      className={`redux-script-block-list${nested ? " is-nested" : ""}${scopeBodyPath ? " redux-script-scope-body" : ""}${isDragging ? " is-dragging" : ""}`}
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
      {scopeBodyPath && <span className="redux-script-scope-body-rail" aria-hidden="true" />}
      <InsertionSlot
        pathPrefix={pathPrefix}
        branch={branch}
        index={0}
        empty={steps.length === 0}
        end={showEndMarker && steps.length === 0}
        layout={layout}
      />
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
      {!readOnly && nested && steps.length === 0 && (
        <span className="redux-script-empty-branch">
          {t("workspace.scripts.studio.emptyBranch" as never)}
        </span>
      )}
    </div>
  );
}

export function StepBlock({
  step,
  readOnly,
  path,
  selected: selectedProp,
  selectedPath,
  onEdit,
  layout,
  scopePath,
}: {
  step: ExtensionScriptStep;
  readOnly: boolean;
  path: StepPath;
  selected: boolean;
  selectedPath: StepPath | null;
  onEdit(path: StepPath, expressionPath?: ExpressionPath): void;
  layout: BlockLayout;
  scopePath: StepPath | null;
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
  const edit = (event: ReactMouseEvent<HTMLElement>) => {
    const accepted = layout.onBlockClick(path, stepId, event);
    if (accepted && !readOnly && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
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
        className={`redux-script-block-row${invalid ? " is-scope-invalid" : ""}${layout.draggingId === stepId ? " is-dragging" : ""}`}
        data-script-step-id={stepId}
        onPointerDownCapture={(event) => layout.onBlockPointerDown(stepId, event)}
      >
        <div
          className={`redux-script-block redux-script-block-control${selected ? " is-selected" : ""}${blockClass}`}
        >
          <Button variant="plain" className={`redux-script-flow-node${blockClass}`} onClick={edit}>
            <strong>{tRaw("workspace.scripts.studio.node.if")}</strong>
            <span>{conditionSummary(step.condition, tRaw)}</span>
          </Button>
          <div className="redux-script-branch">
            <span className="redux-script-branch-label">
              {tRaw("workspace.scripts.studio.thenBranch")}
            </span>
            <StepList
              steps={step.then}
              readOnly={readOnly}
              nested
              branch="then"
              pathPrefix={path}
              selectedPath={selectedPath}
              onEdit={onEdit}
              layout={layout}
              scopePath={scopePath}
            />
          </div>
          <div className="redux-script-branch">
            <span className="redux-script-branch-label">
              {tRaw("workspace.scripts.studio.elseBranch")}
            </span>
            <StepList
              steps={step.else ?? []}
              readOnly={readOnly}
              nested
              branch="else"
              pathPrefix={path}
              selectedPath={selectedPath}
              onEdit={onEdit}
              layout={layout}
              scopePath={scopePath}
            />
          </div>
        </div>
      </div>
    );
  }
  if (step.op === "repeat" || step.op === "forEach" || step.op === "for" || step.op === "while") {
    const bodyScopePath = step.op === "forEach" ? path : scopePath;
    return (
      <div
        className={`redux-script-scope${invalid ? " is-scope-invalid" : ""}${layout.draggingId === stepId ? " is-dragging" : ""}`}
        data-script-step-id={stepId}
        onPointerDownCapture={(event) => layout.onBlockPointerDown(stepId, event)}
      >
        <div className="redux-script-block-row">
          {step.op === "forEach" ? (
            <Button
              variant="plain"
              className={`redux-script-block redux-script-block-control redux-script-scope-header redux-script-flow-node${selected ? " is-selected" : ""}${blockClass}`}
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
            <div
              className={`redux-script-block redux-script-block-control redux-script-scope-header${selected ? " is-selected" : ""}${blockClass}`}
              data-active-expression-part={activeExpressionPart}
            >
              <div className={`redux-script-flow-node${blockClass}`}>
                <strong>
                  {step.op === "for"
                    ? tRaw("workspace.scripts.studio.node.for")
                    : step.op === "while"
                      ? tRaw("workspace.scripts.studio.node.while")
                      : tRaw("workspace.scripts.studio.node.repeat")}
                </strong>
                {step.op === "for" ? (
                  <code className="redux-script-code-label" translate="no">
                    {step.variable} = {expressionToSource(step.from)}…{expressionToSource(step.to)}
                  </code>
                ) : step.op === "while" ? (
                  <code className="redux-script-code-label" translate="no">
                    {expressionToSource(step.condition)}
                  </code>
                ) : (
                  <>
                    <span>{String(step.count)}</span>
                    <span>{tRaw("workspace.scripts.studio.repeatSuffix")}</span>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
        <StepList
          steps={step.steps}
          readOnly={readOnly}
          nested
          branch="steps"
          pathPrefix={path}
          selectedPath={selectedPath}
          onEdit={onEdit}
          layout={layout}
          scopePath={bodyScopePath}
          scopeBodyPath={step.op === "forEach" ? path : null}
          showEndMarker
        />
      </div>
    );
  }
  return (
    <div
      className={`redux-script-block-row${invalid ? " is-scope-invalid" : ""}${layout.draggingId === stepId ? " is-dragging" : ""}`}
      data-script-step-id={stepId}
    >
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
                className="redux-script-flow-node redux-script-assignment-flow-node"
                onClick={edit}
              >
                {assignmentNodeSummary(step, tRaw, targetInvalid, expressionInvalid)}
              </Button>
            ) : (
              <Button variant="plain" className="redux-script-flow-node" onClick={edit}>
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
}: {
  targets: readonly InsertionTarget[];
  selectedTarget: InsertionTarget;
  onTargetChange(target: InsertionTarget): void;
  onChoose(step: ExtensionScriptStep): void;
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
