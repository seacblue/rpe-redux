/**
 * The per-step editor panels the flow graph embeds.
 *
 * Every editor here edits one step of one kind and reports the whole step back;
 * none of them owns canvas, drag, or selection state, which stays with the flow
 * graph that mounts them.
 */
/* eslint-disable max-lines -- one cluster of related editors, kept in one place on purpose. */

import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  expressionToSource,
  fieldExpression,
} from "../../../../../core/extensions/scriptBlocks.ts";
import { createSchema, updateSchema } from "../../../../../core/extensions/compiler/schema.ts";

import { isChartObjectId, type ChartObjectId } from "../../../../../core/global/chart/identity.ts";
import { NOTE_TYPES, type NoteType } from "../../../../../core/global/chart/chart.ts";

import {
  inferStepValueType,
  isArrayStepValueType,
  stepArrayElement,
  stepScopeIssues,
} from "../../../../../core/extensions/steps.ts";

import type {
  AssignStep,
  StepSchemaField,
  ExtensionScriptStep,
  StepAssignmentValue,
  StepAssignableExpression,
  StepBinaryOperator,
  StepCondition,
  StepUnaryOperator,
  StepValueType,
} from "../../../../../core/extensions/steps.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { ColorField } from "../../../../../design/components/input/ColorField.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import { ExpressionEditor as ExpressionComposer } from "./ExpressionEditor.tsx";
import { ExpressionInsertMenu } from "./ExpressionInsertMenu.tsx";
import {
  expressionEditorModeForPath,
  fieldPathPart,
  hasEmptyExpression,
} from "./scriptExpressionEditorModel.ts";
import { type EmbeddedEditorPosition } from "./scriptEditorModel.ts";

import type {
  BindingInfo,
  ExpressionEditSide,
  ExpressionPath,
  FieldObject,
  Variable,
} from "./scriptEditorTypes.ts";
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
  noteTypeOrder,
  type ExpressionOperation,
  assignmentTarget,
  assignmentVariable,
  AssignmentFieldPicker,
  assignmentFieldObject,
  assignmentReceiver,
  updateStepExpressionAtPath,
  applyExpressionOperation,
  hasInvalidFieldReference,
} from "./scriptEditorOperations.tsx";
import { colorHex } from "./scriptFlowNodes.tsx";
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

void LegacyExpressionEditor;

/** Edit the chart's four note kinds without exposing their numeric storage values. */
export function NoteTypeSelect({
  value,
  readOnly,
  onChange,
}: {
  value: StepAssignmentValue;
  readOnly: boolean;
  onChange(value: NoteType): void;
}) {
  const { t } = useTranslation();
  const selected = typeof value === "number" && NOTE_TYPES.includes(value as NoteType) ? value : 1;
  const labels: Readonly<Record<NoteType, string>> = {
    1: "editorPanels.inspector.noteType.tap",
    2: "editorPanels.inspector.noteType.hold",
    3: "editorPanels.inspector.noteType.flick",
    4: "editorPanels.inspector.noteType.drag",
  };
  return (
    <Select
      className="redux-script-expression-input"
      value={String(selected)}
      disabled={readOnly}
      aria-label={t("editorPanels.inspector.field.type" as never)}
      onChange={(event) => onChange(Number(event.currentTarget.value) as NoteType)}
    >
      {noteTypeOrder.map((type) => (
        <option value={String(type)} key={type}>
          {t(labels[type] as never)}
        </option>
      ))}
    </Select>
  );
}

/** Chooses one public AST operation for the currently focused expression slot. */
export function ExpressionOperationPalette({
  onChoose,
  mode = "value",
  bindings,
  variables,
}: {
  onChoose(operation: ExpressionOperation): void;
  mode?: "value" | "target";
  bindings?: readonly BindingInfo[];
  variables?: readonly string[];
}) {
  return (
    <ExpressionInsertMenu
      onChoose={onChoose}
      mode={mode}
      bindings={bindings}
      variables={variables}
    />
  );
}

export function AssignmentEditor({
  step,
  activeSide,
  readOnly,
  bindings = [],
  variables = [],
  variableTypes = new Map(),
  validObjectIds,
  onExpressionFocus,
  onExpressionSide,
  onChange,
}: {
  step: AssignStep;
  activeSide: ExpressionEditSide | null;
  readOnly: boolean;
  bindings?: readonly BindingInfo[];
  variables?: readonly string[];
  variableTypes?: ReadonlyMap<string, StepValueType>;
  validObjectIds?: ReadonlySet<ChartObjectId>;
  onExpressionFocus?: (path: ExpressionPath) => void;
  onExpressionSide?: (side: ExpressionEditSide) => void;
  onChange(step: AssignStep): void;
}) {
  const { t } = useTranslation();
  const target = assignmentTarget(step);
  const variable = assignmentVariable(step);
  const targetDraft = (target ?? { kind: "empty" }) as unknown as StepAssignmentValue;
  const isColorTarget = target?.kind === "member" && target.name === "color";
  if (!activeSide) {
    return (
      <AssignmentFieldPicker
        step={step}
        onChoose={(field) => {
          const object = assignmentFieldObject(step);
          onChange({
            ...step,
            target: {
              kind: "member",
              receiver: assignmentReceiver(step, object),
              name: field.name,
              ...(field.extension ? { extension: field.extension } : {}),
            },
          });
          onExpressionSide?.("target");
        }}
      />
    );
  }
  return (
    <div
      className={`redux-script-assignment-editor redux-script-assignment-detail is-${activeSide}`}
      data-expression-side={activeSide}
    >
      {activeSide === "target" && (
        <ExpressionComposer
          value={targetDraft}
          variable={variable}
          mode="target"
          bindings={bindings}
          variables={variables}
          variableTypes={variableTypes}
          validObjectIds={validObjectIds}
          readOnly={readOnly}
          allowRemove
          expressionPath={["target"]}
          onChange={(value) =>
            onChange({ ...step, target: value as unknown as StepAssignableExpression })
          }
          onFocus={onExpressionFocus}
        />
      )}
      {activeSide === "value" &&
        (isColorTarget ? (
          <ColorField
            value={colorHex(step.value) ?? "#FFFFFF"}
            disabled={readOnly}
            allowAlpha
            tipDescription={t("workspace.scripts.studio.expression.color" as never)}
            onChange={(value) => onChange({ ...step, value: value.toUpperCase() })}
          />
        ) : (
          <ExpressionComposer
            value={step.value}
            variable={variable}
            mode="value"
            bindings={bindings}
            variables={variables}
            variableTypes={variableTypes}
            validObjectIds={validObjectIds}
            readOnly={readOnly}
            allowRemove
            onChange={(value) => onChange({ ...step, value })}
            expressionPath={["value"]}
            onFocus={onExpressionFocus}
          />
        ))}
    </div>
  );
}

export function ConditionEditor({
  condition,
  readOnly,
  onChange,
}: {
  condition: StepCondition;
  readOnly: boolean;
  onChange(condition: StepCondition): void;
}) {
  const { t, tRaw } = useTranslation();
  return (
    <div className="redux-script-condition-editor">
      <label>
        <span>{t("workspace.scripts.studio.conditionSource" as never)}</span>
        <Select
          value={condition.source}
          disabled={readOnly}
          onChange={(event) =>
            onChange({ ...condition, source: event.currentTarget.value as StepCondition["source"] })
          }
        >
          <option value="selection">
            {tRaw("workspace.scripts.studio.condition.source.selection")}
          </option>
          <option value="chart">{tRaw("workspace.scripts.studio.condition.source.chart")}</option>
        </Select>
      </label>
      <label>
        <span>{t("workspace.scripts.studio.editor.entity" as never)}</span>
        <Select
          value={condition.kind}
          disabled={readOnly}
          onChange={(event) =>
            onChange({ ...condition, kind: event.currentTarget.value as StepCondition["kind"] })
          }
        >
          <option value="lines">{tRaw("workspace.scripts.studio.entity.lines")}</option>
          <option value="notes">{tRaw("workspace.scripts.studio.entity.notes")}</option>
          <option value="events">{tRaw("workspace.scripts.studio.entity.events")}</option>
          <option value="metadata">{tRaw("workspace.scripts.studio.expression.metadata")}</option>
        </Select>
      </label>
      <label>
        <span>{t("workspace.scripts.studio.conditionTest" as never)}</span>
        <Select
          value={condition.test}
          disabled={readOnly}
          onChange={(event) => {
            const test = event.currentTarget.value as StepCondition["test"];
            onChange(
              test === "count"
                ? {
                    ...condition,
                    source: "selection",
                    test,
                    operator: condition.operator ?? "greater",
                    value: condition.value ?? 0,
                  }
                : { ...condition, test },
            );
          }}
        >
          <option value="hasAny">{tRaw("workspace.scripts.studio.condition.test.hasAny")}</option>
          <option value="isEmpty">{tRaw("workspace.scripts.studio.condition.test.isEmpty")}</option>
          <option value="count">{tRaw("workspace.scripts.studio.condition.test.count")}</option>
        </Select>
      </label>
      {condition.test === "count" && (
        <>
          <label>
            <span>{t("workspace.scripts.studio.condition.operator" as never)}</span>
            <Select
              value={condition.operator ?? "greater"}
              disabled={readOnly}
              onChange={(event) =>
                onChange({
                  ...condition,
                  source: "selection",
                  operator: event.currentTarget.value as StepCondition["operator"],
                  value: condition.value ?? 0,
                })
              }
            >
              {["equal", "notEqual", "less", "lessOrEqual", "greater", "greaterOrEqual"].map(
                (operator) => (
                  <option value={operator} key={operator}>
                    {tRaw(`workspace.scripts.studio.condition.operator.${operator}`)}
                  </option>
                ),
              )}
            </Select>
          </label>
          <label>
            <span>{t("workspace.scripts.studio.condition.countValue" as never)}</span>
            <Input
              type="number"
              value={String(condition.value ?? 0)}
              disabled={readOnly}
              onChange={(event) =>
                onChange({
                  ...condition,
                  source: "selection",
                  value: Number(event.currentTarget.value) || 0,
                })
              }
            />
          </label>
        </>
      )}
    </div>
  );
}

export function NoticeEditor({
  step,
  onChange,
}: {
  step: Extract<ExtensionScriptStep, { op: "notice" }>;
  onChange(step: Extract<ExtensionScriptStep, { op: "notice" }>): void;
}) {
  const { t } = useTranslation();
  return (
    <label className="redux-script-node-field">
      <span>{t("workspace.scripts.studio.notice.message" as never)}</span>
      <Input
        value={typeof step.message === "string" ? step.message : step.message.key}
        onChange={(event) => onChange({ ...step, message: event.currentTarget.value })}
      />
    </label>
  );
}

/** Render an expression as non-interactive syntax-highlighted text for the flow preview. */
export function ExpressionPreview({
  value,
  variable,
  memberJoinLabel,
  propertySuffixLabel,
}: {
  value: StepAssignmentValue;
  variable: Variable;
  memberJoinLabel: string;
  propertySuffixLabel: string;
}): ReactNode {
  const token = (className: string, text: string) => (
    <span className={`redux-script-token-${className}`} translate="no">
      {text}
    </span>
  );
  const punctuation = (text: string) => token("punctuation", text);
  const operator = (text: string) => token("operator", text);
  const child = (next: StepAssignmentValue): ReactNode => (
    <ExpressionPreview
      value={next}
      variable={variable}
      memberJoinLabel={memberJoinLabel}
      propertySuffixLabel={propertySuffixLabel}
    />
  );
  const kind = valueKind(value);
  if (kind === "literal-number") {
    return token("number", String(value));
  }
  if (kind === "literal-boolean") {
    return token("parameter", String(value));
  }
  if (kind === "literal-string") {
    return token("string", JSON.stringify(value));
  }
  if (kind === "parameter") {
    const name = isRecord(value) ? String(value.parameter ?? value.expression ?? "") : "";
    return token("parameter", `params.${name}`);
  }
  if (kind === "variable") {
    return token("variable", isRecord(value) ? String(value.name ?? "") : "");
  }
  if (kind === "binding") {
    return token("binding", isRecord(value) ? String(value.name ?? "") : "");
  }
  if (kind === "inlineVariable") {
    return token("variable", isRecord(value) ? String(value.name ?? "") : "");
  }
  if (kind === "field") {
    const reference = fieldReference(value, variable);
    const fieldName = isRecord(value) ? String(value.field ?? "") : "";
    const target =
      reference.kind === "binding"
        ? reference.name
        : reference.kind === "metadata"
          ? "metadata"
          : `${reference.object === "notes" ? "note" : reference.object === "events" ? "event" : "line"}[${reference.id}]`;
    return (
      <>
        {token("object", target)}
        {punctuation(memberJoinLabel)}
        {token("field", fieldName)}
        {punctuation(propertySuffixLabel)}
      </>
    );
  }
  if (kind === "member" && isRecord(value)) {
    return (
      <>
        {child(value.receiver as StepAssignmentValue)}
        {punctuation(memberJoinLabel)}
        {token("field", String(value.name ?? ""))}
        {punctuation(propertySuffixLabel)}
      </>
    );
  }
  if (kind === "unary" && isRecord(value)) {
    const unary = String(value.operator) === "not" ? "!" : "−";
    return (
      <>
        {operator(unary)}
        {punctuation("(")}
        {child(value.value as StepAssignmentValue)}
        {punctuation(")")}
      </>
    );
  }
  if (kind === "binary" && isRecord(value)) {
    const symbols: Record<string, string> = {
      add: "+",
      subtract: "−",
      multiply: "×",
      divide: "÷",
      modulo: "%",
      equal: "===",
      notEqual: "!==",
      less: "<",
      lessOrEqual: "≤",
      greater: ">",
      greaterOrEqual: "≥",
      and: "&&",
      or: "||",
    };
    return (
      <>
        {punctuation("(")}
        {child(value.left as StepAssignmentValue)}
        {operator(` ${symbols[String(value.operator)] ?? "?"} `)}
        {child(value.right as StepAssignmentValue)}
        {punctuation(")")}
      </>
    );
  }
  if (kind === "conditional" && isRecord(value)) {
    return (
      <>
        {punctuation("(")}
        {child(value.condition as StepAssignmentValue)}
        {operator(" ? ")}
        {child(value.whenTrue as StepAssignmentValue)}
        {operator(" : ")}
        {child(value.whenFalse as StepAssignmentValue)}
        {punctuation(")")}
      </>
    );
  }
  if (kind === "beatOffset" && isRecord(value)) {
    return (
      <>
        {token("function", "addBeat")}
        {punctuation("(")}
        {child(value.value as StepAssignmentValue)}
        {punctuation(`, ${String(value.numerator)}, ${String(value.denominator)})`)}
      </>
    );
  }
  return token("plain", expressionToSource(value, variable));
}

/** Return whether a step adds, patches, or removes one chart object. */
function isObjectOperation(
  step: ExtensionScriptStep,
): step is Extract<ExtensionScriptStep, { op: "create" | "update" | "delete" }> {
  return step.op === "create" || step.op === "update" || step.op === "delete";
}

/** The record a switched object starts from: the fields its family needs to run. */
function defaultRecord(
  object: "notes" | "events",
  op: "create" | "update",
): readonly StepSchemaField[] {
  if (op === "update") {
    return [
      object === "notes"
        ? { field: "positionX", value: 0 }
        : { field: "startTime", value: [0, 0, 1] },
    ];
  }
  const fields: StepSchemaField[] = [
    { field: "lineId", value: fieldExpression("id", "lines", "line") },
    object === "notes" ? { field: "type", value: 1 } : { field: "eventType", value: "moveX" },
    { field: "startTime", value: [0, 0, 1] },
    { field: "endTime", value: [0, 0, 1] },
  ];
  if (object === "notes") {
    fields.push({ field: "positionX", value: 0 });
  }
  return fields;
}

/**
 * Edit one object operation: an insert, a field patch, or a removal.
 *
 * The three share a record but not a schema. An insert has to name the judge line
 * it belongs to and cannot omit the fields the host requires, so its editor
 * offers the create schema; a patch offers only what may change afterwards. The
 * handle ties them together: an insert binds the id it receives, and a patch or
 * removal addresses that same id.
 */
export function ObjectOperationEditor({
  step,
  readOnly,
  bindings = [],
  variables = [],
  variableTypes = new Map(),
  onExpressionFocus,
  onChange,
}: {
  step: Extract<ExtensionScriptStep, { op: "create" | "update" | "delete" }>;
  readOnly: boolean;
  bindings?: readonly BindingInfo[];
  variables?: readonly string[];
  variableTypes?: ReadonlyMap<string, StepValueType>;
  onExpressionFocus?: (path: ExpressionPath) => void;
  onChange(step: Extract<ExtensionScriptStep, { op: "create" | "update" | "delete" }>): void;
}) {
  const { t, tRaw } = useTranslation();
  const variable: Variable = step.object === "events" ? "event" : "note";
  const schema = (
    step.op === "delete"
      ? []
      : step.op === "create"
        ? createSchema(step.object)
        : updateSchema(step.object)
  ).map((field) => field.name);
  const switchObject = (object: "notes" | "events"): void => {
    onChange(
      step.op === "delete"
        ? { ...step, object }
        : { ...step, object, fields: defaultRecord(object, step.op) },
    );
  };
  const replaceField = (index: number, field: string): void => {
    if (step.op === "delete") {
      return;
    }
    const fields = [...step.fields];
    fields[index] = { field, value: 0 };
    onChange({ ...step, fields });
  };
  return (
    <div className="redux-script-object-operation-editor">
      <label>
        <span>{t("workspace.scripts.studio.editor.entity" as never)}</span>
        <Select
          value={step.object}
          disabled={readOnly}
          onChange={(event) => switchObject(event.currentTarget.value as "notes" | "events")}
        >
          <option value="notes">{tRaw("workspace.scripts.studio.entity.notes")}</option>
          <option value="events">{tRaw("workspace.scripts.studio.entity.events")}</option>
        </Select>
      </label>
      {step.op === "create" ? (
        <label>
          <span>{t("workspace.scripts.studio.editor.handle" as never)}</span>
          <input
            value={step.binding}
            disabled={readOnly}
            onChange={(event) => onChange({ ...step, binding: event.currentTarget.value })}
          />
        </label>
      ) : (
        <label>
          <span>{t("workspace.scripts.studio.editor.handle" as never)}</span>
          <ExpressionComposer
            value={step.id}
            variable={variable}
            bindings={bindings}
            variables={variables}
            variableTypes={variableTypes}
            readOnly={readOnly}
            onChange={(value) => onChange({ ...step, id: value })}
            expressionPath={["id"]}
            onFocus={onExpressionFocus}
          />
        </label>
      )}
      {step.op !== "delete" && (
        <div className="redux-script-schema-fields">
          {step.fields.map((entry, index) => (
            <div className="redux-script-schema-field" key={`${entry.field}-${String(index)}`}>
              <Select
                value={entry.field}
                disabled={readOnly}
                onChange={(event) => replaceField(index, event.currentTarget.value)}
              >
                {(schema.includes(entry.field) ? schema : [entry.field, ...schema]).map((name) => (
                  <option value={name} key={name}>
                    {name}
                  </option>
                ))}
              </Select>
              {step.object === "notes" && entry.field === "type" ? (
                <NoteTypeSelect
                  value={entry.value}
                  readOnly={readOnly}
                  onChange={(value) => {
                    const fields = [...step.fields];
                    fields[index] = { field: entry.field, value };
                    onChange({ ...step, fields });
                  }}
                />
              ) : (
                <ExpressionComposer
                  value={entry.value}
                  variable={variable}
                  bindings={bindings}
                  variables={variables}
                  variableTypes={variableTypes}
                  readOnly={readOnly}
                  allowRemove
                  onChange={(value) => {
                    const fields = [...step.fields];
                    fields[index] = { field: entry.field, value };
                    onChange({ ...step, fields });
                  }}
                  expressionPath={[fieldPathPart(index), "value"]}
                  onFocus={onExpressionFocus}
                />
              )}
              <Button
                variant="ghost"
                size="sm"
                disabled={readOnly}
                onClick={() =>
                  onChange({
                    ...step,
                    fields: step.fields.filter((_, at) => at !== index),
                  })
                }
              >
                {t("workspace.scripts.studio.editor.removeField" as never)}
              </Button>
            </div>
          ))}
          <Button
            variant="outlined"
            size="sm"
            disabled={readOnly || schema.length === 0}
            onClick={() => {
              const next = schema.find((name) => !step.fields.some((e) => e.field === name));
              if (next) {
                onChange({ ...step, fields: [...step.fields, { field: next, value: 0 }] });
              }
            }}
          >
            {t("workspace.scripts.studio.editor.addField" as never)}
          </Button>
        </div>
      )}
    </div>
  );
}
/** Edit a named variable declaration or update without exposing JavaScript. */
export function VariableEditor({
  step,
  bindings,
  variables,
  variableTypes = new Map(),
  onExpressionFocus,
  onChange,
}: {
  step: Extract<ExtensionScriptStep, { op: "define" | "set" }>;
  bindings: readonly BindingInfo[];
  variables: readonly string[];
  variableTypes?: ReadonlyMap<string, StepValueType>;
  onExpressionFocus?: (path: ExpressionPath) => void;
  onChange(step: Extract<ExtensionScriptStep, { op: "define" | "set" }>): void;
}) {
  const { t } = useTranslation();
  return (
    <div className="redux-script-node-field-group">
      <label className="redux-script-node-field">
        <span>{t("workspace.scripts.studio.variable.name" as never)}</span>
        <Input
          value={step.name}
          translate="no"
          spellCheck={false}
          onChange={(event) => onChange({ ...step, name: event.currentTarget.value })}
        />
      </label>
      <label className="redux-script-node-field">
        <span>{t("workspace.scripts.studio.editor.value" as never)}</span>
        <ExpressionComposer
          value={step.value}
          variable="note"
          bindings={bindings}
          variables={variables}
          variableTypes={variableTypes}
          readOnly={false}
          allowRemove
          onChange={(value) => onChange({ ...step, value })}
          expressionPath={["value"]}
          onFocus={onExpressionFocus}
        />
      </label>
    </div>
  );
}

/** Edit the bounds and body-independent settings of a numeric for loop. */
export function ForEditor({
  step,
  bindings,
  variables,
  variableTypes = new Map(),
  onExpressionFocus,
  onChange,
}: {
  step: Extract<ExtensionScriptStep, { op: "for" }>;
  bindings: readonly BindingInfo[];
  variables: readonly string[];
  variableTypes?: ReadonlyMap<string, StepValueType>;
  onExpressionFocus?: (path: ExpressionPath) => void;
  onChange(step: Extract<ExtensionScriptStep, { op: "for" }>): void;
}) {
  const { t } = useTranslation();
  const update = (key: "from" | "to" | "step", value: StepAssignmentValue) =>
    onChange({ ...step, [key]: value });
  return (
    <div className="redux-script-node-field-group">
      <label className="redux-script-node-field">
        <span>{t("workspace.scripts.studio.for.variable" as never)}</span>
        <Input
          value={step.variable}
          translate="no"
          spellCheck={false}
          onChange={(event) => onChange({ ...step, variable: event.currentTarget.value })}
        />
      </label>
      <label className="redux-script-node-field">
        <span>{t("workspace.scripts.studio.for.from" as never)}</span>
        <ExpressionComposer
          value={step.from}
          variable="note"
          bindings={bindings}
          variables={variables}
          variableTypes={variableTypes}
          readOnly={false}
          allowRemove
          onChange={(value) => update("from", value)}
          expressionPath={["from"]}
          onFocus={onExpressionFocus}
        />
      </label>
      <label className="redux-script-node-field">
        <span>{t("workspace.scripts.studio.for.to" as never)}</span>
        <ExpressionComposer
          value={step.to}
          variable="note"
          bindings={bindings}
          variables={variables}
          variableTypes={variableTypes}
          readOnly={false}
          allowRemove
          onChange={(value) => update("to", value)}
          expressionPath={["to"]}
          onFocus={onExpressionFocus}
        />
      </label>
      <label className="redux-script-node-field">
        <span>{t("workspace.scripts.studio.for.step" as never)}</span>
        <ExpressionComposer
          value={step.step ?? 1}
          variable="note"
          bindings={bindings}
          variables={variables}
          variableTypes={variableTypes}
          readOnly={false}
          allowRemove
          onChange={(value) => update("step", value)}
          expressionPath={["step"]}
          onFocus={onExpressionFocus}
        />
      </label>
    </div>
  );
}

/** Edit the condition and finite safety limit of a while loop. */
export function WhileEditor({
  step,
  bindings,
  variables,
  variableTypes = new Map(),
  onExpressionFocus,
  onChange,
}: {
  step: Extract<ExtensionScriptStep, { op: "while" }>;
  bindings: readonly BindingInfo[];
  variables: readonly string[];
  variableTypes?: ReadonlyMap<string, StepValueType>;
  onExpressionFocus?: (path: ExpressionPath) => void;
  onChange(step: Extract<ExtensionScriptStep, { op: "while" }>): void;
}) {
  const { t } = useTranslation();
  return (
    <div className="redux-script-node-field-group">
      <label className="redux-script-node-field">
        <span>{t("workspace.scripts.studio.while.condition" as never)}</span>
        <ExpressionComposer
          value={step.condition}
          variable="note"
          bindings={bindings}
          variables={variables}
          variableTypes={variableTypes}
          readOnly={false}
          allowRemove
          onChange={(condition) => onChange({ ...step, condition })}
          expressionPath={["condition"]}
          onFocus={onExpressionFocus}
        />
      </label>
      <label className="redux-script-node-field">
        <span>{t("workspace.scripts.studio.while.limit" as never)}</span>
        <input
          type="number"
          min={1}
          max={64}
          value={step.maxIterations ?? 64}
          onChange={(event) =>
            onChange({
              ...step,
              maxIterations: Math.max(1, Math.min(64, Number(event.currentTarget.value) || 1)),
            })
          }
        />
      </label>
    </div>
  );
}

/** Return the top-level expression slots that can be rotated from the node header. */
export function editableExpressionPaths(step: ExtensionScriptStep): readonly ExpressionPath[] {
  if (step.op === "assign") {
    return [["target"], ["value"]];
  }
  if (step.op === "forEach") {
    return [["binding"], ["source"]];
  }
  return [];
}

/** Localize the focused expression slot shown by the node editor header. */
export function expressionEditorItemLabel(
  path: ExpressionPath | null,
  t: (key: never, values?: Record<string, string | number>) => string,
): string | null {
  const part = path?.at(-1);
  if (!part) {
    return null;
  }
  if (part === "target") {
    return t("workspace.scripts.studio.assign.editTarget" as never);
  }
  if (part === "value") {
    return t("workspace.scripts.studio.assign.editValue" as never);
  }
  if (part === "binding") {
    return t("workspace.scripts.studio.forEachBinding" as never);
  }
  if (part === "source") {
    return t("workspace.scripts.studio.forEachCollection" as never);
  }
  return t(`workspace.scripts.studio.expression.path.${part}` as never);
}

export function EmbeddedNodeEditor({
  step,
  isNew,
  bindings = [],
  variables = [],
  variableTypes = new Map(),
  validObjectIds,
  position,
  positionReady,
  isDragging,
  canvasScale,
  onPositionChange,
  onDraggingChange,
  activeExpressionPath,
  expressionOperationCommand,
  onExpressionOperationConsumed,
  onExpressionFocus,
  onExpressionSide,
  onExpressionPath,
  onClose,
  onApply,
}: {
  step: ExtensionScriptStep;
  isNew: boolean;
  bindings?: readonly BindingInfo[];
  variables?: readonly string[];
  variableTypes?: ReadonlyMap<string, StepValueType>;
  validObjectIds?: ReadonlySet<ChartObjectId>;
  position: EmbeddedEditorPosition;
  positionReady: boolean;
  isDragging: boolean;
  canvasScale: number;
  onPositionChange(position: EmbeddedEditorPosition): void;
  onDraggingChange(dragging: boolean): void;
  activeExpressionPath: ExpressionPath | null;
  expressionOperationCommand: { id: number; operation: ExpressionOperation } | null;
  onExpressionOperationConsumed(): void;
  onExpressionFocus(path: ExpressionPath): void;
  onExpressionSide(side: ExpressionEditSide): void;
  onExpressionPath(path: ExpressionPath): void;
  onClose(): void;
  onApply(step: ExtensionScriptStep): void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(step);
  const [isEntered, setIsEntered] = useState(false);
  const panelGesture = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    dragging: boolean;
    currentX: number;
    currentY: number;
    frame: number | null;
  } | null>(null);
  const sourceType =
    draft.op === "forEach"
      ? inferStepValueType(
          draft.source,
          variableTypes,
          new Map(bindings.map((binding) => [binding.name, binding.object] as const)),
        )
      : ({ kind: "unknown" } as const);
  const expressionVariable: Variable =
    draft.op === "assign"
      ? assignmentVariable(draft)
      : isArrayStepValueType(sourceType) && stepArrayElement(sourceType) === "events"
        ? "event"
        : "note";
  useEffect(() => {
    if (!positionReady) {
      return;
    }
    const frame = window.requestAnimationFrame(() => setIsEntered(true));
    return () => window.cancelAnimationFrame(frame);
  }, [positionReady]);
  useEffect(() => {
    if (!expressionOperationCommand || !activeExpressionPath) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      setDraft((current) =>
        updateStepExpressionAtPath(current, activeExpressionPath, (value) =>
          applyExpressionOperation(
            value,
            expressionOperationCommand.operation,
            expressionVariable,
            variables,
            bindings,
            expressionEditorModeForPath(activeExpressionPath),
          ),
        ),
      );
      onExpressionOperationConsumed();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [
    activeExpressionPath,
    draft.op,
    expressionVariable,
    expressionOperationCommand,
    bindings,
    onExpressionOperationConsumed,
    variables,
  ]);
  const beginPanelDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (event.button !== 0 || target.closest("button, input, select, textarea, a")) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    panelGesture.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: position.x,
      originY: position.y,
      dragging: false,
      currentX: position.x,
      currentY: position.y,
      frame: null,
    };
  };
  const movePanelDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = panelGesture.current;
    if (!gesture || gesture.pointerId !== event.pointerId) {
      return;
    }
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    if (!gesture.dragging && Math.hypot(dx, dy) < 4) {
      return;
    }
    if (!gesture.dragging) {
      gesture.dragging = true;
      onDraggingChange(true);
    }
    const scale = Number.isFinite(canvasScale) && canvasScale > 0 ? canvasScale : 1;
    gesture.currentX = gesture.originX + dx / scale;
    gesture.currentY = gesture.originY + dy / scale;
    if (gesture.frame === null) {
      gesture.frame = window.requestAnimationFrame(() => {
        const current = panelGesture.current;
        if (!current || current !== gesture) {
          return;
        }
        current.frame = null;
        onPositionChange({
          x: current.currentX,
          y: current.currentY,
          detached: true,
        });
      });
    }
  };
  const endPanelDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = panelGesture.current;
    if (gesture?.pointerId !== event.pointerId) {
      return;
    }
    if (gesture.frame !== null) {
      window.cancelAnimationFrame(gesture.frame);
      gesture.frame = null;
    }
    if (gesture.dragging) {
      onPositionChange({
        x: gesture.currentX,
        y: gesture.currentY,
        detached: true,
      });
      onDraggingChange(false);
    }
    panelGesture.current = null;
  };
  const cancelPanelDrag = (event: ReactPointerEvent<HTMLElement>) => {
    event.stopPropagation();
    const gesture = panelGesture.current;
    if (gesture?.frame !== null && gesture?.frame !== undefined) {
      window.cancelAnimationFrame(gesture.frame);
    }
    if (gesture?.dragging) {
      onDraggingChange(false);
    }
    panelGesture.current = null;
  };
  const invalidReference = hasInvalidFieldReference(draft, validObjectIds);
  const draftScopeInvalid = stepScopeIssues(draft, { variables, bindings }).length > 0;
  const draftHasEmptyExpression = hasEmptyExpression(draft);
  const assignmentSide: ExpressionEditSide | null =
    draft.op === "assign" &&
    (activeExpressionPath?.[0] === "target" || activeExpressionPath?.[0] === "value")
      ? activeExpressionPath[0]
      : null;
  const cyclePaths = editableExpressionPaths(draft);
  const activeCycleIndex = cyclePaths.findIndex(
    (path) => path.join(".") === activeExpressionPath?.slice(0, 1).join("."),
  );
  const focusedItem = expressionEditorItemLabel(activeExpressionPath, t);
  const headerTitle =
    !isNew && focusedItem
      ? t("workspace.scripts.studio.editor.editing" as never, { item: focusedItem })
      : t(
          (isNew
            ? "workspace.scripts.studio.editor.addTitle"
            : "workspace.scripts.studio.editor.editTitle") as never,
        );
  const cycleExpressionPath = () => {
    if (cyclePaths.length < 2) {
      return;
    }
    const nextIndex = activeCycleIndex < 0 ? 0 : (activeCycleIndex + 1) % cyclePaths.length;
    onExpressionPath(cyclePaths[nextIndex]);
  };
  return (
    <section
      className={`redux-script-editor-card${!isNew ? " is-connected" : ""}${isEntered ? " is-entered" : ""}${isDragging ? " is-dragging" : ""}`}
      data-editor-card="true"
      data-control-popup-boundary="escape"
      data-control-popup-stack="above-sidebar"
      style={{ left: position.x, top: position.y }}
      aria-label={t("workspace.scripts.studio.editor.ariaLabel" as never)}
      onPointerDown={(event) => event.stopPropagation()}
      onPointerMove={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()}
      onPointerCancel={cancelPanelDrag}
      onWheelCapture={(event) => event.stopPropagation()}
    >
      <div
        className="redux-script-editor-card-header"
        onPointerDown={beginPanelDrag}
        onPointerMove={movePanelDrag}
        onPointerUp={endPanelDrag}
        onPointerCancel={endPanelDrag}
      >
        <strong>{headerTitle}</strong>
        {cyclePaths.length > 1 && !isNew && (
          <Button
            variant="plain"
            size="sm"
            className="redux-script-editor-cycle-field"
            aria-label={t("workspace.scripts.studio.editor.cycleField" as never)}
            onClick={cycleExpressionPath}
          >
            {t("workspace.scripts.studio.editor.cycleField" as never)}
            <span aria-hidden="true">
              {t("workspace.scripts.studio.editor.cycleFieldPosition" as never, {
                current: activeCycleIndex < 0 ? 1 : activeCycleIndex + 1,
                count: cyclePaths.length,
              })}
            </span>
          </Button>
        )}
        <IconButton
          icon="close"
          size="caption"
          variant="plain"
          label={t("workspace.scripts.studio.editor.cancel" as never)}
          onClick={onClose}
        />
      </div>
      <div className="redux-script-editor-card-body">
        <div className="redux-script-editor-card-content">
          {draft.op === "assign" && (
            <AssignmentEditor
              step={draft}
              activeSide={assignmentSide}
              bindings={bindings}
              variables={variables}
              variableTypes={variableTypes}
              validObjectIds={validObjectIds}
              readOnly={false}
              onChange={setDraft}
              onExpressionFocus={onExpressionFocus}
              onExpressionSide={onExpressionSide}
            />
          )}
          {draft.op === "notice" && <NoticeEditor step={draft} onChange={setDraft} />}
          {draft.op === "if" && (
            <ConditionEditor
              condition={draft.condition}
              readOnly={false}
              onChange={(condition) => setDraft({ ...draft, condition })}
            />
          )}
          {draft.op === "repeat" && (
            <label className="redux-script-node-field">
              <span>{t("workspace.scripts.studio.repeatCount" as never)}</span>
              <input
                type="number"
                min={0}
                max={64}
                value={typeof draft.count === "number" ? draft.count : 1}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    count: Math.max(0, Math.min(64, Number(event.currentTarget.value) || 0)),
                  })
                }
              />
            </label>
          )}
          {draft.op === "forEach" && (
            <div className="redux-script-for-each-editor">
              {activeExpressionPath?.[0] === "binding" ? (
                <label className="redux-script-node-field redux-script-for-each-binding-editor">
                  <span>{t("workspace.scripts.studio.forEachBinding" as never)}</span>
                  <Input
                    className="redux-script-for-each-binding-input"
                    value={draft.binding}
                    translate="no"
                    spellCheck={false}
                    inputMode="text"
                    data-expression-role="binding"
                    data-expression-value-type="string"
                    aria-label={t("workspace.scripts.studio.forEachBinding" as never)}
                    onChange={(event) => setDraft({ ...draft, binding: event.currentTarget.value })}
                  />
                </label>
              ) : (
                <div className="redux-script-for-each-source">
                  <ExpressionComposer
                    value={draft.source}
                    variable={expressionVariable}
                    bindings={bindings}
                    variables={variables}
                    variableTypes={variableTypes}
                    validObjectIds={validObjectIds}
                    readOnly={false}
                    mode="value"
                    allowRemove
                    expressionPath={["source"]}
                    onChange={(value) => setDraft({ ...draft, source: value })}
                    onFocus={onExpressionFocus}
                  />
                </div>
              )}
            </div>
          )}
          {(draft.op === "define" || draft.op === "set") && (
            <VariableEditor
              step={draft}
              bindings={bindings}
              variables={variables}
              variableTypes={variableTypes}
              onExpressionFocus={onExpressionFocus}
              onChange={setDraft}
            />
          )}
          {draft.op === "for" && (
            <ForEditor
              step={draft}
              bindings={bindings}
              variables={variables}
              variableTypes={variableTypes}
              onExpressionFocus={onExpressionFocus}
              onChange={setDraft}
            />
          )}
          {draft.op === "while" && (
            <WhileEditor
              step={draft}
              bindings={bindings}
              variables={variables}
              variableTypes={variableTypes}
              onExpressionFocus={onExpressionFocus}
              onChange={setDraft}
            />
          )}
          {isObjectOperation(draft) && (
            <ObjectOperationEditor
              step={draft}
              bindings={bindings}
              variables={variables}
              variableTypes={variableTypes}
              readOnly={false}
              onExpressionFocus={onExpressionFocus}
              onChange={setDraft}
            />
          )}
        </div>
      </div>
      <div className="redux-script-editor-card-footer">
        <Button variant="outlined" size="md" onClick={onClose}>
          {t("workspace.scripts.studio.editor.cancel" as never)}
        </Button>
        <Button
          variant="solid"
          size="md"
          disabled={invalidReference || draftScopeInvalid || draftHasEmptyExpression}
          onClick={() => onApply(draft)}
        >
          {t(
            (isNew
              ? "workspace.scripts.studio.editor.add"
              : "workspace.scripts.studio.editor.apply") as never,
          )}
        </Button>
      </div>
    </section>
  );
}
