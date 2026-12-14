/**
 * Shared field editors and read-only expression rendering for script node panels.
 *
 * These controls own presentation of individual values only. Step orchestration,
 * object-operation editing, and canvas state remain in their owning modules.
 */

import { useState, type ReactNode } from "react";
import type { SemanticTargetRef } from "../../../../../core/extensions/compiler/ast.ts";
import { expressionToSource } from "../../../../../core/extensions/scriptBlocks.ts";
import type {
  ExtensionScriptStep,
  StepAssignmentValue,
  StepCondition,
} from "../../../../../core/extensions/steps.ts";
import { NOTE_TYPES, type NoteType } from "../../../../../core/global/chart/chart.ts";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import { isRecord, noteTypeOrder, valueKind } from "./scriptEditorOperations.tsx";
import type { Variable } from "./scriptEditorTypes.ts";
import { isBeatValue } from "./scriptExpressionEditorModel.ts";

type ConditionTestMode = "hasAny" | "isEmpty" | "count";

/** Infer the initial predicate test mode from a persisted condition shape. */
function initialConditionTestMode(condition: StepCondition): ConditionTestMode {
  const rawTest = condition.test as string;
  if (rawTest === "hasAny") {
    return "hasAny";
  }
  if (rawTest === "isEmpty") {
    return "isEmpty";
  }
  return "count";
}

/** Format a portable semantic target reference for syntax-highlighted preview chips. */
function formatSemanticTargetToken(ref: SemanticTargetRef): string {
  switch (ref.mode) {
    case "binding":
      return ref.name;
    case "param":
      return `params.${ref.name}`;
    case "selection":
      return `selection.${ref.entity}[${ref.index ?? 0}]`;
    case "lineByIndex":
      return `line#${ref.index}`;
    case "lineByName":
      return `line:${JSON.stringify(ref.name)}`;
  }
}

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
  const { t, tRaw } = useTranslation();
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
      aria-label={t("editorPanels.inspector.field.type")}
      onChange={(event) => onChange(Number(event.currentTarget.value) as NoteType)}
    >
      {noteTypeOrder.map((type) => (
        <option value={String(type)} key={type}>
          {tRaw(labels[type])}
        </option>
      ))}
    </Select>
  );
}

/** Edit the source, entity, test mode, operator, and count used by a conditional step. */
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
  const [testMode, setTestMode] = useState<ConditionTestMode>(() =>
    initialConditionTestMode(condition),
  );
  const handleTestModeChange = (nextMode: ConditionTestMode) => {
    setTestMode(nextMode);
    if (nextMode === "hasAny") {
      onChange({ ...condition, test: "count", operator: "greater", value: 0 });
      return;
    }
    if (nextMode === "isEmpty") {
      onChange({ ...condition, test: "count", operator: "equal", value: 0 });
      return;
    }
    onChange({
      ...condition,
      test: "count",
      operator: condition.operator ?? "greater",
      value: typeof condition.value === "number" ? condition.value : 0,
    });
  };
  return (
    <div className="redux-script-condition-editor">
      <label>
        <span>{t("workspace.scripts.studio.conditionSource")}</span>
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
        <span>{t("workspace.scripts.studio.editor.entity")}</span>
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
        </Select>
      </label>
      <label>
        <span>{t("workspace.scripts.studio.conditionTest")}</span>
        <Select
          value={testMode}
          disabled={readOnly}
          onChange={(event) => handleTestModeChange(event.currentTarget.value as ConditionTestMode)}
        >
          <option value="hasAny">{t("workspace.scripts.studio.condition.test.hasAny")}</option>
          <option value="isEmpty">{t("workspace.scripts.studio.condition.test.isEmpty")}</option>
          <option value="count">{t("workspace.scripts.studio.condition.test.count")}</option>
        </Select>
      </label>
      {testMode === "count" && (
        <>
          <label>
            <span>{t("workspace.scripts.studio.condition.operator")}</span>
            <Select
              value={condition.operator ?? "greater"}
              disabled={readOnly}
              onChange={(event) =>
                onChange({
                  ...condition,
                  test: "count",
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
            <span>{t("workspace.scripts.studio.condition.countValue")}</span>
            <Input
              type="number"
              value={String(condition.value ?? 0)}
              disabled={readOnly}
              onChange={(event) =>
                onChange({
                  ...condition,
                  test: "count",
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

/** Edit the user-facing message emitted by a notice step while preserving i18n keys until edited. */
export function NoticeEditor({
  step,
  readOnly = false,
  onChange,
}: {
  step: Extract<ExtensionScriptStep, { op: "notice" }>;
  readOnly?: boolean;
  onChange(step: Extract<ExtensionScriptStep, { op: "notice" }>): void;
}) {
  const { t, tRaw } = useTranslation();
  const isLocalizedRef = typeof step.message !== "string";
  const resolvedPreview = isLocalizedRef ? tRaw(step.message.key) : step.message;
  const shownValue = isLocalizedRef
    ? resolvedPreview !== step.message.key
      ? resolvedPreview
      : step.message.key
    : step.message;
  return (
    <div className="redux-script-notice-editor">
      <label className="redux-script-node-field">
        <span>{t("workspace.scripts.studio.notice.message")}</span>
        <Input
          value={shownValue}
          disabled={readOnly}
          onChange={(event) => {
            const next = event.currentTarget.value;
            if (isLocalizedRef && next === shownValue) {
              return;
            }
            onChange({ ...step, message: next });
          }}
        />
      </label>
      {isLocalizedRef && (
        <small className="redux-script-notice-key-hint" translate="no">
          {step.message.key}
        </small>
      )}
    </div>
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
  if (isBeatValue(value)) {
    return token("literal", `[${value.join(", ")}]`);
  }
  if (kind === "literal-number") {
    return token("literal", String(value));
  }
  if (kind === "literal-boolean") {
    return token("literal", String(value));
  }
  if (kind === "literal-string") {
    return token("literal", JSON.stringify(value));
  }
  if (kind === "numberList" && isRecord(value) && Array.isArray(value.items)) {
    return token("literal", `[${value.items.join(", ")}]`);
  }
  if (
    isRecord(value) &&
    (value.kind === "literal" ||
      value.literalKind === "beat" ||
      value.literalKind === "numberList") &&
    Array.isArray(value.value)
  ) {
    return token("literal", `[${value.value.join(", ")}]`);
  }
  if (kind === "literal-beat" && Array.isArray(value)) {
    return token("literal", `[${value.join(", ")}]`);
  }
  if (kind === "parameter") {
    const name = isRecord(value) ? String(value.parameter ?? value.expression ?? "") : "";
    return token("parameter", `params.${name}`);
  }
  if (kind === "chart") {
    return token("inline-variable", kind);
  }
  if (kind === "selection" || kind === "metadata") {
    return token("constant", kind);
  }
  if (kind === "variable") {
    return token("variable", isRecord(value) ? String(value.name ?? "") : "");
  }
  if (kind === "binding" || kind === "identifier") {
    return token("binding", isRecord(value) ? String(value.name ?? "") : "");
  }
  if (kind === "target" && isRecord(value) && isRecord(value.target)) {
    const ref = value.target as SemanticTargetRef;
    return token(
      ref.mode === "param" ? "parameter" : ref.mode === "selection" ? "constant" : "binding",
      formatSemanticTargetToken(ref),
    );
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
    const denominator = value.denominator;
    const denominatorToken =
      typeof denominator === "number"
        ? token("literal", String(denominator))
        : token("constant", String(denominator));
    return (
      <>
        {token("function", "addBeat")}
        {punctuation("(")}
        {child(value.value as StepAssignmentValue)}
        {punctuation(", ")}
        {token("literal", String(value.numerator))}
        {punctuation(", ")}
        {denominatorToken}
        {punctuation(")")}
      </>
    );
  }
  return token("plain", expressionToSource(value, variable));
}
