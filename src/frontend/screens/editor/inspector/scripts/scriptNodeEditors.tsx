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
import { expressionToSource } from "../../../../../core/extensions/scriptBlocks.ts";
import { createSchema, updateSchema } from "../../../../../core/extensions/compiler/schema.ts";

import { type ChartObjectId } from "../../../../../core/global/chart/identity.ts";
import { EVENT_TRACKS, NOTE_TYPES, type NoteType } from "../../../../../core/global/chart/chart.ts";
import { isBeat, type Beat } from "../../../../../core/global/chart/timing/beat.ts";

import type {
  AssignStep,
  ExtensionScriptStep,
  StepAssignmentValue,
  StepAssignableExpression,
  StepCondition,
  StepValueType,
} from "../../../../../core/extensions/steps.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { ColorField } from "../../../../../design/components/input/ColorField.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import { ExpressionEditor as ExpressionComposer } from "./ExpressionEditor.tsx";
import { BeatField } from "../beat/BeatField.tsx";
import { fieldPathPart, hasEmptyExpression } from "./scriptExpressionEditorModel.ts";
import { type EmbeddedEditorPosition } from "./scriptEditorModel.ts";

import type {
  BindingInfo,
  ExpressionEditSide,
  ExpressionPath,
  Variable,
} from "./scriptEditorTypes.ts";
import {
  valueKind,
  isRecord,
  noteTypeOrder,
  assignmentTarget,
  assignmentVariable,
  AssignmentFieldPicker,
  assignmentFieldObject,
  assignmentReceiver,
  hasInvalidFieldReference,
} from "./scriptEditorOperations.tsx";
import { colorHex } from "./scriptFlowNodes.tsx";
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

/**
 * Edit one object operation: an insert, a field patch, or a removal.
 *
 * The three share a record but not a schema. An insert has to name the judge line
 * it belongs to and cannot omit the fields the host requires, so its editor
 * offers the create schema; a patch offers only what may change afterwards. The
 * handle ties them together: an insert binds the id it receives, and a patch or
 * removal addresses that same id.
 */
const INTERNAL_EVENT_FIELDS = new Set(["startFromTrack", "endValueIsOffset"]);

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
  )
    .map((field) => field.name)
    .filter((name) => name !== "lineId" && !INTERNAL_EVENT_FIELDS.has(name));
  const fieldLabel = (name: string): string => {
    const keyByName: Readonly<Record<string, string>> = {
      type: "workspace.scripts.studio.editor.noteType",
      eventType: "workspace.scripts.studio.editor.eventType",
      layer: "workspace.scripts.studio.editor.layer",
      startTime: "workspace.scripts.studio.editor.startTime",
      endTime: "workspace.scripts.studio.editor.endTime",
      positionX: "workspace.scripts.studio.editor.positionX",
      above: "workspace.scripts.studio.editor.above",
      isFake: "workspace.scripts.studio.editor.isFake",
      speed: "workspace.scripts.studio.editor.speed",
      size: "workspace.scripts.studio.editor.size",
      yOffset: "workspace.scripts.studio.editor.yOffset",
      visibleTime: "workspace.scripts.studio.editor.visibleTime",
      alpha: "workspace.scripts.studio.editor.alpha",
      color: "workspace.scripts.studio.editor.color",
      easingType: "workspace.scripts.studio.editor.easingType",
      easingLeft: "workspace.scripts.studio.editor.easingLeft",
      easingRight: "workspace.scripts.studio.editor.easingRight",
      bezier: "workspace.scripts.studio.editor.bezier",
      bezierPoints: "workspace.scripts.studio.editor.bezierPoints",
      linkgroup: "workspace.scripts.studio.editor.linkgroup",
      startValue: "workspace.scripts.studio.editor.startValue",
      endValue: "workspace.scripts.studio.editor.endValue",
      startFromTrack: "workspace.scripts.studio.editor.startFromTrack",
      endValueIsOffset: "workspace.scripts.studio.editor.endValueIsOffset",
    };
    const key = keyByName[name];
    return key ? tRaw(key as never) : name;
  };
  const replaceField = (index: number, field: string): void => {
    if (step.op === "delete") {
      return;
    }
    const fields = [...step.fields];
    fields[index] = {
      field,
      value:
        field === "eventType"
          ? "moveXEvents"
          : field === "startTime" || field === "endTime"
            ? [0, 0, 1]
            : 0,
    };
    onChange({ ...step, fields });
  };
  const updateField = (index: number, value: StepAssignmentValue): void => {
    if (step.op === "delete") {
      return;
    }
    const fields = [...step.fields];
    fields[index] = { field: fields[index].field, value };
    onChange({ ...step, fields });
  };
  return (
    <div className="redux-script-object-operation-editor">
      {step.op === "create" ? (
        <div className="redux-script-create-summary">
          <span>{t("workspace.scripts.studio.editor.createSummary" as never)}</span>
        </div>
      ) : (
        <label>
          <span>{t("workspace.scripts.studio.editor.objectVariable" as never)}</span>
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
      {step.op !== "delete" && step.op !== "create" && (
        <div className="redux-script-schema-fields">
          {step.fields.map((entry, index) =>
            entry.field === "lineId" || INTERNAL_EVENT_FIELDS.has(entry.field) ? null : (
              <div className="redux-script-schema-field" key={`${entry.field}-${String(index)}`}>
                <Select
                  value={entry.field}
                  disabled={readOnly}
                  onChange={(event) => replaceField(index, event.currentTarget.value)}
                >
                  {(schema.includes(entry.field) ? schema : [entry.field, ...schema]).map(
                    (name) => (
                      <option value={name} key={name}>
                        {fieldLabel(name)}
                      </option>
                    ),
                  )}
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
                ) : step.object === "events" && entry.field === "eventType" ? (
                  <Select
                    value={String(entry.value)}
                    disabled={readOnly}
                    onChange={(event) => updateField(index, event.currentTarget.value)}
                  >
                    {!EVENT_TRACKS.includes(
                      String(entry.value) as (typeof EVENT_TRACKS)[number],
                    ) && <option value={String(entry.value)}>{String(entry.value)}</option>}
                    {EVENT_TRACKS.map((eventType) => (
                      <option value={eventType} key={eventType}>
                        {eventType}
                      </option>
                    ))}
                  </Select>
                ) : (entry.field === "startTime" || entry.field === "endTime") &&
                  isBeat(entry.value) ? (
                  <BeatField
                    value={entry.value as Beat}
                    disabled={readOnly}
                    preservePartsOnBlur
                    dataField={entry.field}
                    onCommit={(value) => updateField(index, value)}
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
              </div>
            ),
          )}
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

/** Return the top-level expression fields that can be switched in the editor header. */
export function editableExpressionSides(
  step: ExtensionScriptStep,
): readonly (ExpressionEditSide | "binding" | "source")[] {
  if (step.op === "assign") {
    return ["target", "value"];
  }
  if (step.op === "forEach") {
    return ["binding", "source"];
  }
  return [];
}

export function StepEditorSurface({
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
  onExpressionFocus,
  onExpressionSide,
  onExpressionPath,
  onClose,
  onApply,
  validateStep,
  connected = !isNew,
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
  onExpressionFocus(path: ExpressionPath): void;
  onExpressionSide(side: ExpressionEditSide): void;
  onExpressionPath(path: ExpressionPath): void;
  onClose(): void;
  onApply(step: ExtensionScriptStep): void;
  validateStep?(step: ExtensionScriptStep): boolean;
  connected?: boolean;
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
  const expressionVariable: Variable = draft.op === "assign" ? assignmentVariable(draft) : "note";
  useEffect(() => {
    if (!positionReady) {
      return;
    }
    const frame = window.requestAnimationFrame(() => setIsEntered(true));
    return () => window.cancelAnimationFrame(frame);
  }, [positionReady]);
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
  // The compiler projection is authoritative for the draft.
  const draftCompilerInvalid = validateStep !== undefined && !validateStep(draft);
  const draftScopeInvalid = false;
  const draftHasEmptyExpression = hasEmptyExpression(draft);
  const assignmentSide: ExpressionEditSide | null =
    draft.op === "assign" &&
    (activeExpressionPath?.[0] === "target" || activeExpressionPath?.[0] === "value")
      ? activeExpressionPath[0]
      : null;
  const focusedItem = expressionEditorItemLabel(activeExpressionPath, t);
  const expressionSides = editableExpressionSides(draft);
  const activeSideIndex = expressionSides.findIndex((side) => side === activeExpressionPath?.[0]);
  const cycleExpressionSide = () => {
    if (expressionSides.length < 2) {
      return;
    }
    const nextIndex = (activeSideIndex + 1 + expressionSides.length) % expressionSides.length;
    const nextSide = expressionSides[nextIndex];
    if (nextSide === "target" || nextSide === "value") {
      onExpressionSide(nextSide);
    } else {
      onExpressionPath([nextSide]);
    }
  };
  const headerTitle =
    !isNew && focusedItem
      ? t("workspace.scripts.studio.editor.editing" as never, { item: focusedItem })
      : t(
          (isNew
            ? "workspace.scripts.studio.editor.addTitle"
            : "workspace.scripts.studio.editor.editTitle") as never,
        );
  return (
    <section
      className={`redux-script-editor-card${connected ? " is-connected" : ""}${isEntered ? " is-entered" : ""}${isDragging ? " is-dragging" : ""}`}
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
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div
        className="redux-script-editor-card-header"
        onPointerDown={beginPanelDrag}
        onPointerMove={movePanelDrag}
        onPointerUp={endPanelDrag}
        onPointerCancel={endPanelDrag}
      >
        <strong>{headerTitle}</strong>
        {expressionSides.length > 1 && !isNew && (
          <Button
            variant="plain"
            size="sm"
            className="redux-script-editor-cycle-field"
            aria-label={t("workspace.scripts.studio.editor.cycleField" as never)}
            onClick={cycleExpressionSide}
          >
            {t("workspace.scripts.studio.editor.cycleField" as never)}
            <span aria-hidden>
              {activeSideIndex >= 0 ? activeSideIndex + 1 : 1}/{expressionSides.length}
            </span>
          </Button>
        )}
        <IconButton
          icon="close"
          size="small"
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
            <div className="redux-script-action-form">
              {draft.when === undefined ? (
                <ConditionEditor
                  condition={draft.condition}
                  readOnly={false}
                  onChange={(condition) => setDraft({ ...draft, condition })}
                />
              ) : (
                <ExpressionComposer
                  value={draft.when}
                  variable="note"
                  bindings={bindings}
                  variables={variables}
                  variableTypes={variableTypes}
                  readOnly={false}
                  onChange={(when) => setDraft({ ...draft, when })}
                />
              )}
              <Button
                size="sm"
                variant="plain"
                onClick={() =>
                  setDraft({ ...draft, when: draft.when === undefined ? true : undefined })
                }
              >
                {t(
                  draft.when === undefined
                    ? "workspace.scripts.studio.action.conditionFx"
                    : "workspace.scripts.studio.action.backParameters",
                )}
              </Button>
            </div>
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
          disabled={
            invalidReference || draftScopeInvalid || draftCompilerInvalid || draftHasEmptyExpression
          }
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
