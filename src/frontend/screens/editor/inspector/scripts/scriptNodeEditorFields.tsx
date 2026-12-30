/**
 * Shared field editors and read-only expression rendering for script node panels.
 *
 * These controls own presentation of individual values only. Step orchestration,
 * object-operation editing, and canvas state remain in their owning modules.
 */

import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import type { SemanticTargetRef } from "../../../../../core/scripts/compiler/ast.ts";
import { expressionToSource } from "../../../../../core/scripts/scriptBlocks.ts";
import type {
  ExtensionScriptStep,
  StepAssignmentValue,
  StepScopeBinding,
} from "../../../../../core/scripts/steps.ts";
import { NOTE_TYPES, type NoteType } from "../../../../../core/global/chart/chart.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { useAnchoredPopover } from "../../../../../design/patterns/useAnchoredPopover.ts";
import { useTranslation } from "../../../../../i18n/react.ts";
import {
  eventFields,
  isRecord,
  lineFields,
  metadataFields,
  noteFields,
  noteTypeOrder,
  valueKind,
} from "./scriptEditorOperations.tsx";
import type { Variable } from "./scriptEditorTypes.ts";
import { isBeatValue } from "./scriptExpressionEditorModel.ts";
import { useScriptI18nEditor } from "./scriptI18nContext.ts";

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

interface NoticeReferenceItem {
  readonly key: string;
  readonly text: string;
}

interface NoticeReferenceGroup {
  readonly id: string;
  readonly tone: "binding" | "variable" | "parameter" | "selection" | "chart" | "metadata";
  readonly label: string;
  readonly items: readonly NoticeReferenceItem[];
}

/** Secondary floating picker for inserting notice placeholders at the remembered caret. */
function NoticeReferencePopover({
  anchorRef,
  portalHost,
  groups,
  onSelect,
  onClose,
}: {
  readonly anchorRef: RefObject<HTMLButtonElement | null>;
  readonly portalHost: HTMLElement;
  readonly groups: readonly NoticeReferenceGroup[];
  onSelect(text: string): void;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const panelRef = useRef<HTMLDivElement>(null);
  const { style, side } = useAnchoredPopover({
    open: true,
    anchor: anchorRef,
    panel: panelRef,
    onClose,
    align: "end",
    gap: 8,
    maxHeight: 440,
  });
  return createPortal(
    <div
      ref={panelRef}
      className="redux-script-notice-reference-popover"
      role="dialog"
      aria-label={t("workspace.scripts.studio.notice.references")}
      tabIndex={-1}
      data-notice-reference-popover="true"
      data-placement={side}
      style={style}
    >
      <header className="redux-script-notice-reference-header">
        <div className="redux-script-notice-reference-heading">
          <Icon name="fx" size={14} />
          <h3>{t("workspace.scripts.studio.notice.references")}</h3>
        </div>
        <IconButton
          type="button"
          icon="close"
          size="small"
          variant="plain"
          label={t("common.action.close")}
          onClick={onClose}
        />
      </header>
      <div className="reduxScriptExpressionReferences">
        {groups.map((group) => (
          <div
            key={group.id}
            className={`reduxScriptExpressionReferenceGroup is-${group.tone}`}
            role="group"
            aria-label={group.label}
          >
            <span>{group.label}</span>
            {group.items.map((item) => (
              <Button
                key={item.key}
                className="reduxScriptExpressionReferenceButton"
                type="button"
                variant="outlined"
                size="sm"
                density="compact"
                data-notice-reference={item.text}
                onClick={() => onSelect(item.text)}
              >
                {item.text}
              </Button>
            ))}
          </div>
        ))}
      </div>
    </div>,
    portalHost,
  );
}

/** Edit the user-facing message emitted by a notice step while preserving i18n keys until edited. */
export function NoticeEditor({
  step,
  readOnly = false,
  bindings = [],
  variables = [],
  parameterNames = [],
  onChange,
}: {
  step: Extract<ExtensionScriptStep, { op: "notice" }>;
  readOnly?: boolean;
  bindings?: readonly StepScopeBinding[];
  variables?: readonly string[];
  parameterNames?: readonly string[];
  onChange(step: Extract<ExtensionScriptStep, { op: "notice" }>): void;
}) {
  const { t, tRaw } = useTranslation();
  const i18n = useScriptI18nEditor();
  const [fxOpen, setFxOpen] = useState(false);
  const [fxPortalHost, setFxPortalHost] = useState<HTMLElement>(document.body);
  const inputRef = useRef<HTMLInputElement>(null);
  const fxButtonRef = useRef<HTMLButtonElement>(null);
  const selectionRef = useRef<{ start: number; end: number } | null>(null);
  const pendingCaretRef = useRef<number | null>(null);
  const focusedRef = useRef(false);
  const messageKey = typeof step.message === "string" ? null : step.message.key;
  const translated = messageKey !== null && i18n !== null;
  const canEditTranslation = translated && i18n.editable;
  const storedText = translated ? i18n.rawText(messageKey, i18n.editingLanguage) : "";
  const fallbackText = translated
    ? i18n.resolveText({ key: messageKey }, i18n.editingLanguage)
    : "";
  const [draftText, setDraftText] = useState(storedText);
  useEffect(() => {
    if (!focusedRef.current) {
      setDraftText(storedText);
    }
  }, [storedText, messageKey, i18n?.editingLanguage]);
  const shownValue = translated
    ? canEditTranslation
      ? draftText
      : fallbackText || storedText
    : typeof step.message === "string"
      ? step.message
      : tRaw(step.message.key);
  const placeholder =
    translated && canEditTranslation && draftText === "" && fallbackText !== ""
      ? fallbackText
      : undefined;
  const keyReadOnly = readOnly || (translated && !canEditTranslation);
  useLayoutEffect(() => {
    const pendingCaret = pendingCaretRef.current;
    const input = inputRef.current;
    if (pendingCaret === null || !input) {
      return;
    }
    pendingCaretRef.current = null;
    input.focus();
    const caret = Math.min(pendingCaret, input.value.length);
    input.setSelectionRange(caret, caret);
  }, [shownValue]);
  const rememberSelection = (input: HTMLInputElement): void => {
    selectionRef.current = {
      start: input.selectionStart ?? input.value.length,
      end: input.selectionEnd ?? input.value.length,
    };
  };
  /** Insert one placeholder at the text selection that preceded the fx-button click. */
  const insertReference = (text: string): void => {
    const input = inputRef.current;
    const remembered = selectionRef.current ?? {
      start: input?.selectionStart ?? shownValue.length,
      end: input?.selectionEnd ?? shownValue.length,
    };
    const start = Math.min(
      shownValue.length,
      Math.max(0, Math.min(remembered.start, remembered.end)),
    );
    const end = Math.min(
      shownValue.length,
      Math.max(start, Math.max(remembered.start, remembered.end)),
    );
    pendingCaretRef.current = start + text.length;
    setFxOpen(false);
    const next = `${shownValue.slice(0, start)}${text}${shownValue.slice(end)}`;
    if (next === shownValue) {
      input?.focus();
      input?.setSelectionRange(pendingCaretRef.current, pendingCaretRef.current);
      pendingCaretRef.current = null;
      return;
    }
    if (translated && canEditTranslation) {
      setDraftText(next);
      i18n.setText(messageKey, next, i18n.editingLanguage);
      return;
    }
    onChange({ ...step, message: next });
  };
  const referenceGroups: NoticeReferenceGroup[] = [];
  for (const binding of bindings) {
    const fields =
      binding.object === "notes"
        ? noteFields
        : binding.object === "events"
          ? eventFields
          : lineFields;
    referenceGroups.push({
      id: `binding:${binding.name}:${binding.object}`,
      tone: "binding",
      label: `${t("workspace.scripts.studio.expression.binding")} · ${binding.name}（${tRaw(`workspace.scripts.studio.entity.${binding.object}` as never)}）`,
      items: fields.map((field) => ({
        key: `${binding.name}.${field}`,
        text: `{${binding.name}.${field}}`,
      })),
    });
  }
  const displayedVariables = variables.filter((name) => !parameterNames.includes(name));
  if (displayedVariables.length > 0) {
    referenceGroups.push({
      id: "variables",
      tone: "variable",
      label: t("workspace.scripts.studio.expression.variables"),
      items: displayedVariables.map((name) => ({ key: `variable:${name}`, text: `{${name}}` })),
    });
  }
  if (parameterNames.length > 0) {
    referenceGroups.push({
      id: "parameters",
      tone: "parameter",
      label: t("workspace.scripts.studio.expression.parameter"),
      items: parameterNames.map((name) => ({
        key: `parameter:${name}`,
        text: `{params.${name}}`,
      })),
    });
  }
  referenceGroups.push({
    id: "selection-counts",
    tone: "selection",
    label: t("workspace.scripts.studio.notice.selectionCounts"),
    items: [
      { key: "selection.notes.count()", text: "{selection.notes.count()}" },
      { key: "selection.events.count()", text: "{selection.events.count()}" },
      { key: "selection.lines.count()", text: "{selection.lines.count()}" },
    ],
  });
  referenceGroups.push({
    id: "chart-counts",
    tone: "chart",
    label: t("workspace.scripts.studio.notice.chartCounts"),
    items: [
      { key: "chart.notes.count()", text: "{chart.notes.count()}" },
      { key: "chart.events.count()", text: "{chart.events.count()}" },
      { key: "chart.lines.count()", text: "{chart.lines.count()}" },
      { key: "chart.bpmList.count()", text: "{chart.bpmList.count()}" },
      { key: "chart.markers.count()", text: "{chart.markers.count()}" },
      { key: "chart.blockAreas.count()", text: "{chart.blockAreas.count()}" },
    ],
  });
  referenceGroups.push({
    id: "metadata",
    tone: "metadata",
    label: t("workspace.scripts.studio.expression.metadata"),
    items: metadataFields.map((field) => ({
      key: `metadata.${field}`,
      text: `{metadata.${field}}`,
    })),
  });
  return (
    <div className="redux-script-notice-editor">
      <div className="redux-script-node-field">
        <span>{t("workspace.scripts.studio.notice.message")}</span>
        <div className="redux-script-notice-input-row">
          <Input
            ref={inputRef}
            value={shownValue}
            placeholder={placeholder}
            disabled={keyReadOnly}
            aria-label={t("workspace.scripts.studio.notice.message")}
            onChange={(event) => {
              const next = event.currentTarget.value;
              if (translated && canEditTranslation) {
                setDraftText(next);
                return;
              }
              if (typeof step.message !== "string" && next === shownValue) {
                return;
              }
              onChange({ ...step, message: next });
            }}
            onFocus={() => {
              focusedRef.current = true;
            }}
            onBlur={() => {
              focusedRef.current = false;
              if (translated && canEditTranslation && draftText !== storedText) {
                i18n.setText(messageKey, draftText, i18n.editingLanguage);
              }
            }}
            onSelect={(event) => rememberSelection(event.currentTarget)}
          />
          {!keyReadOnly && (
            <Button
              ref={fxButtonRef}
              type="button"
              className={`reduxScriptExpressionFxButton${fxOpen ? " active" : ""}`}
              size="sm"
              density="compact"
              variant="plain"
              aria-label={t("workspace.scripts.studio.notice.fx")}
              aria-expanded={fxOpen}
              aria-haspopup="dialog"
              onClick={(event) => {
                if (inputRef.current) {
                  rememberSelection(inputRef.current);
                }
                setFxPortalHost(
                  event.currentTarget.closest<HTMLElement>(".redux-app-root") ?? document.body,
                );
                setFxOpen((open) => !open);
              }}
            >
              <Icon name="fx" size={14} />
            </Button>
          )}
        </div>
      </div>
      {fxOpen && !keyReadOnly && (
        <NoticeReferencePopover
          anchorRef={fxButtonRef}
          portalHost={fxPortalHost}
          groups={referenceGroups}
          onSelect={insertReference}
          onClose={() => setFxOpen(false)}
        />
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
  invalidExpressionKeys,
  path = [],
}: {
  value: StepAssignmentValue;
  variable: Variable;
  memberJoinLabel: string;
  propertySuffixLabel: string;
  /** Compiler expression-path keys that should underline their exact token. */
  invalidExpressionKeys?: ReadonlySet<string>;
  /** Compiler path of this value, rooted at the current step. */
  path?: readonly (string | number)[];
}): ReactNode {
  const invalidHere = invalidExpressionKeys?.has(path.join("/")) ?? false;
  const token = (className: string, text: string, invalid = false) => (
    <span
      className={`redux-script-token-${className}${invalid ? " is-expression-invalid" : ""}`}
      translate="no"
    >
      {text}
    </span>
  );
  const punctuation = (text: string) => token("punctuation", text);
  const operator = (text: string) => token("operator", text);
  const child = (next: StepAssignmentValue, segment: string | number): ReactNode => (
    <ExpressionPreview
      value={next}
      variable={variable}
      memberJoinLabel={memberJoinLabel}
      propertySuffixLabel={propertySuffixLabel}
      invalidExpressionKeys={invalidExpressionKeys}
      path={[...path, segment]}
    />
  );
  const kind = valueKind(value);
  if (isBeatValue(value)) {
    return token("literal", `[${value.join(", ")}]`, invalidHere);
  }
  if (kind === "literal-number") {
    return token("literal", String(value), invalidHere);
  }
  if (kind === "literal-boolean") {
    return token("literal", String(value), invalidHere);
  }
  if (kind === "literal-string") {
    return token("literal", JSON.stringify(value), invalidHere);
  }
  if (kind === "numberList" && isRecord(value) && Array.isArray(value.items)) {
    return token("literal", `[${value.items.join(", ")}]`, invalidHere);
  }
  if (
    isRecord(value) &&
    (value.kind === "literal" ||
      value.literalKind === "beat" ||
      value.literalKind === "numberList") &&
    Array.isArray(value.value)
  ) {
    return token("literal", `[${value.value.join(", ")}]`, invalidHere);
  }
  if (kind === "literal-beat" && Array.isArray(value)) {
    return token("literal", `[${value.join(", ")}]`, invalidHere);
  }
  if (kind === "parameter") {
    const name = isRecord(value) ? String(value.parameter ?? value.expression ?? "") : "";
    return token("parameter", `params.${name}`, invalidHere);
  }
  if (kind === "chart") {
    return token("inline-variable", kind, invalidHere);
  }
  if (kind === "selection" || kind === "metadata") {
    return token("constant", kind, invalidHere);
  }
  if (kind === "variable") {
    return token("variable", isRecord(value) ? String(value.name ?? "") : "", invalidHere);
  }
  if (kind === "binding" || kind === "identifier") {
    return token("binding", isRecord(value) ? String(value.name ?? "") : "", invalidHere);
  }
  if (kind === "target" && isRecord(value) && isRecord(value.target)) {
    const ref = value.target as SemanticTargetRef;
    return token(
      ref.mode === "param" ? "parameter" : ref.mode === "selection" ? "constant" : "binding",
      formatSemanticTargetToken(ref),
      invalidHere,
    );
  }
  if (kind === "inlineVariable") {
    return token("variable", isRecord(value) ? String(value.name ?? "") : "", invalidHere);
  }
  if (kind === "member" && isRecord(value)) {
    return (
      <>
        {child(value.receiver as StepAssignmentValue, "receiver")}
        {punctuation(memberJoinLabel)}
        {token("field", String(value.name ?? ""), invalidHere)}
        {punctuation(propertySuffixLabel)}
      </>
    );
  }
  if (kind === "index" && isRecord(value)) {
    return (
      <>
        {child(value.receiver as StepAssignmentValue, "receiver")}
        {punctuation("[")}
        {child(value.index as StepAssignmentValue, "index")}
        {punctuation("]")}
      </>
    );
  }
  if (kind === "method" && isRecord(value)) {
    const args = Array.isArray(value.args) ? (value.args as StepAssignmentValue[]) : [];
    const legacyField = typeof value.field === "string" ? value.field : undefined;
    const receiver = value.receiver as StepAssignmentValue;
    return (
      <>
        {typeof receiver === "number" ? (
          <>
            {punctuation("(")}
            {child(receiver, "receiver")}
            {punctuation(")")}
          </>
        ) : (
          child(receiver, "receiver")
        )}
        {punctuation(".")}
        {token("function", String(value.method ?? ""), invalidHere)}
        {punctuation("(")}
        {args.length > 0
          ? args.map((argument, index) => (
              <Fragment key={index}>
                {index > 0 ? punctuation(", ") : null}
                {child(argument, `arg${index}`)}
              </Fragment>
            ))
          : legacyField
            ? token("literal", JSON.stringify(legacyField))
            : null}
        {punctuation(")")}
      </>
    );
  }
  if (kind === "unary" && isRecord(value)) {
    const unary = String(value.operator) === "not" ? "!" : "−";
    return (
      <>
        {operator(unary)}
        {punctuation("(")}
        {child(value.value as StepAssignmentValue, "operand")}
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
        {child(value.left as StepAssignmentValue, "left")}
        {operator(` ${symbols[String(value.operator)] ?? "?"} `)}
        {child(value.right as StepAssignmentValue, "right")}
        {punctuation(")")}
      </>
    );
  }
  if (kind === "conditional" && isRecord(value)) {
    return (
      <>
        {punctuation("(")}
        {child(value.condition as StepAssignmentValue, "condition")}
        {operator(" ? ")}
        {child(value.whenTrue as StepAssignmentValue, "whenTrue")}
        {operator(" : ")}
        {child(value.whenFalse as StepAssignmentValue, "whenFalse")}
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
        {child(value.value as StepAssignmentValue, "value")}
        {punctuation(", ")}
        {token("literal", String(value.numerator))}
        {punctuation(", ")}
        {denominatorToken}
        {punctuation(")")}
      </>
    );
  }
  return token("plain", expressionToSource(value, variable), invalidHere);
}
