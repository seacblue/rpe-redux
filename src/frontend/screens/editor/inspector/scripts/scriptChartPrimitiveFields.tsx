/**
 * Shared field primitives and context helpers for PR-4 chart-primitive step forms.
 *
 * Owns reusable expression slots, optional-field toggles, progressive `fx`
 * wrappers, select rows, and binding name inputs shared between
 * `scriptChartPrimitiveEditors.tsx` and `scriptChartPrimitiveEffects.tsx`.
 */

import { useState, type ReactNode } from "react";
import type { FormattedScriptDiagnostic } from "../../../../../core/extensions/compiler/diagnosticMessages.ts";
import type { EntityTargetCandidate } from "../../../../../core/extensions/compiler/entityTargets.ts";
import type { StepAssignmentValue, StepValueType } from "../../../../../core/extensions/steps.ts";
import type { ChartObjectId } from "../../../../../core/global/chart/identity.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import { ExpressionEditor as ExpressionComposer } from "./ExpressionEditor.tsx";
import type { ExpressionPathPart } from "./scriptExpressionEditorModel.ts";
import type {
  BindingInfo,
  EntityTargetCandidatesByEntity,
  ExpressionPath,
  Variable,
} from "./scriptEditorTypes.ts";
import type { ExpressionExpectedType } from "./scriptFormula.ts";

/** Shared editor context passed from `StepEditorSurface` into primitive forms. */
export interface ChartPrimitiveEditorContext {
  readonly readOnly: boolean;
  readonly bindings: readonly BindingInfo[];
  readonly variables: readonly string[];
  readonly variableTypes: ReadonlyMap<string, StepValueType>;
  readonly validObjectIds?: ReadonlySet<ChartObjectId>;
  readonly parameterNames: readonly string[];
  readonly targetCandidates: readonly EntityTargetCandidate[];
  readonly targetCandidatesByEntity?: EntityTargetCandidatesByEntity;
  readonly diagnostics: readonly FormattedScriptDiagnostic[];
  readonly onSlotValidityChange?: (slotKey: string, valid: boolean, error?: string | null) => void;
  readonly onExpressionFocus?: (path: ExpressionPath) => void;
}

/** Build the default semantic target expression for a judge-line slot. */
export function defaultLineTarget(
  candidates: readonly EntityTargetCandidate[],
): StepAssignmentValue {
  const first = candidates[0];
  if (first) {
    return first.ref.mode === "binding"
      ? { kind: "identifier", name: first.ref.name }
      : { kind: "target", entity: first.entity, target: first.ref };
  }
  return {
    kind: "target",
    entity: "line",
    target: { mode: "selection", entity: "line", index: 0 },
  };
}

/** Build the default collection expression for `setSelection`. */
export function defaultSelectionTarget(object?: "lines" | "notes" | "events"): StepAssignmentValue {
  return { kind: "member", receiver: { kind: "chart" }, name: object ?? "notes" };
}

/** Return judge-line semantic target candidates from the editor context. */
export function lineCandidatesOf(
  context: ChartPrimitiveEditorContext,
): readonly EntityTargetCandidate[] {
  return (
    context.targetCandidatesByEntity?.line ??
    context.targetCandidates.filter((candidate) => candidate.entity === "line")
  );
}

/** Return semantic target candidates filtered by optional chart entity family. */
export function entityCandidatesOf(
  context: ChartPrimitiveEditorContext,
  object?: "lines" | "notes" | "events",
): readonly EntityTargetCandidate[] {
  if (!object) {
    return context.targetCandidates;
  }
  const entity = object === "lines" ? "line" : object === "notes" ? "note" : "event";
  return (
    context.targetCandidatesByEntity?.[entity] ??
    context.targetCandidates.filter((candidate) => candidate.entity === entity)
  );
}

/** Reset slot validity entries when hiding or removing optional primitive fields. */
export function clearPrimitiveSlots(
  context: ChartPrimitiveEditorContext,
  slots: readonly string[],
): void {
  for (const slot of slots) {
    context.onSlotValidityChange?.(slot, true, null);
  }
}

/** Shallowly copy an object while omitting one optional property key. */
export function omitStepKey<T extends object, K extends keyof T>(obj: T, key: K): Omit<T, K> {
  const copy = { ...obj };
  delete copy[key];
  return copy;
}

/** Labeled `<Select>` field bound to a discrete string option list. */
export function PrimitiveSelectField<T extends string>({
  label,
  value,
  options,
  readOnly,
  onChange,
}: {
  readonly label: string;
  readonly value: T;
  readonly options: readonly { readonly value: T; readonly label: string }[];
  readonly readOnly: boolean;
  readonly onChange: (next: T) => void;
}) {
  return (
    <label className="redux-script-form-field">
      <span className="redux-script-form-label">{label}</span>
      <Select
        value={value}
        disabled={readOnly}
        aria-label={label}
        onChange={(event) => onChange(event.currentTarget.value as T)}
      >
        {options.map((option) => (
          <option value={option.value} key={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </label>
  );
}

/** Labeled expression slot backed by `ExpressionEditor` with optional clear button. */
export function PrimitiveExpressionSlot({
  label,
  value,
  slotKey,
  variable = "note",
  expectedType = "any",
  targetCandidates,
  context,
  onChange,
  onClear,
  clearDisabled = false,
}: {
  readonly label: string;
  readonly value: StepAssignmentValue;
  readonly slotKey: ExpressionPathPart;
  readonly variable?: Variable;
  readonly expectedType?: ExpressionExpectedType;
  readonly targetCandidates?: readonly EntityTargetCandidate[];
  readonly context: ChartPrimitiveEditorContext;
  readonly onChange: (next: StepAssignmentValue) => void;
  readonly onClear?: () => void;
  readonly clearDisabled?: boolean;
}) {
  const { t } = useTranslation();
  const composer = (
    <ExpressionComposer
      value={value}
      variable={variable}
      expectedType={expectedType}
      bindings={context.bindings}
      variables={context.variables}
      variableTypes={context.variableTypes}
      validObjectIds={context.validObjectIds}
      parameterNames={context.parameterNames}
      targetCandidates={targetCandidates ?? context.targetCandidates}
      diagnostics={context.diagnostics}
      readOnly={context.readOnly}
      compact
      advanced
      expressionPath={[slotKey]}
      onValidityChange={(valid, error) => context.onSlotValidityChange?.(slotKey, valid, error)}
      onFocus={context.onExpressionFocus}
      onChange={onChange}
    />
  );

  return (
    <div className="redux-script-form-field">
      <span className="redux-script-form-label">{label}</span>
      {onClear ? (
        <div className="redux-script-schema-value-slot">
          {composer}
          <IconButton
            icon="trash"
            size="small"
            variant="plain"
            disabled={context.readOnly || clearDisabled}
            label={t("workspace.scripts.studio.editor.removeField")}
            onClick={() => {
              clearPrimitiveSlots(context, [slotKey]);
              onClear();
            }}
          />
        </div>
      ) : (
        composer
      )}
    </div>
  );
}

/** Expression slot that starts collapsed behind an enable button when optional and unset. */
export function OptionalPrimitiveExpressionSlot({
  label,
  value,
  defaultValue,
  required,
  slotKey,
  variable = "note",
  expectedType = "any",
  targetCandidates,
  context,
  onChange,
  onClear,
  clearDisabled = false,
}: {
  readonly label: string;
  readonly value: StepAssignmentValue | undefined;
  readonly defaultValue: StepAssignmentValue;
  readonly required: boolean;
  readonly slotKey: ExpressionPathPart;
  readonly variable?: Variable;
  readonly expectedType?: ExpressionExpectedType;
  readonly targetCandidates?: readonly EntityTargetCandidate[];
  readonly context: ChartPrimitiveEditorContext;
  readonly onChange: (next: StepAssignmentValue) => void;
  readonly onClear: () => void;
  readonly clearDisabled?: boolean;
}) {
  const { t } = useTranslation();
  if (!required && value === undefined) {
    return (
      <div className="redux-script-form-field">
        <span className="redux-script-form-label">{label}</span>
        <Button
          type="button"
          size="sm"
          variant="outlined"
          disabled={context.readOnly}
          onClick={() => onChange(defaultValue)}
        >
          <Icon name="plus" size={14} />
          <span>{t("workspace.scripts.studio.editor.primitive.setOptional")}</span>
        </Button>
      </div>
    );
  }
  return (
    <PrimitiveExpressionSlot
      label={label}
      value={value ?? defaultValue}
      slotKey={slotKey}
      variable={variable}
      expectedType={expectedType}
      targetCandidates={targetCandidates}
      context={context}
      onChange={onChange}
      onClear={required ? undefined : onClear}
      clearDisabled={clearDisabled}
    />
  );
}

/** Progressive static-control / Plan-A `fx` expression field wrapper. */
export function PrimitiveFxField({
  label,
  value,
  fallbackValue,
  isStatic,
  slotKey,
  variable = "note",
  expectedType,
  targetCandidates,
  context,
  renderStatic,
  onChange,
  onClear,
  clearDisabled = false,
}: {
  readonly label: string;
  readonly value: StepAssignmentValue;
  readonly fallbackValue: StepAssignmentValue;
  readonly isStatic: boolean;
  readonly slotKey: ExpressionPathPart;
  readonly variable?: Variable;
  readonly expectedType: ExpressionExpectedType;
  readonly targetCandidates?: readonly EntityTargetCandidate[];
  readonly context: ChartPrimitiveEditorContext;
  readonly renderStatic: () => ReactNode;
  readonly onChange: (next: StepAssignmentValue) => void;
  readonly onClear?: () => void;
  readonly clearDisabled?: boolean;
}) {
  const { t } = useTranslation();
  const [fxOpen, setFxOpen] = useState(false);
  const showFx = fxOpen || !isStatic;

  return (
    <div className="redux-script-form-field">
      <span className="redux-script-form-label">{label}</span>
      <div className="redux-script-schema-value-slot">
        {showFx ? (
          <ExpressionComposer
            value={value}
            variable={variable}
            expectedType={expectedType}
            bindings={context.bindings}
            variables={context.variables}
            variableTypes={context.variableTypes}
            validObjectIds={context.validObjectIds}
            parameterNames={context.parameterNames}
            targetCandidates={targetCandidates ?? context.targetCandidates}
            diagnostics={context.diagnostics}
            readOnly={context.readOnly}
            compact
            advanced
            expressionPath={[slotKey]}
            onValidityChange={(valid, error) =>
              context.onSlotValidityChange?.(slotKey, valid, error)
            }
            onFocus={context.onExpressionFocus}
            onChange={onChange}
          />
        ) : (
          renderStatic()
        )}
        <Button
          type="button"
          size="sm"
          density="compact"
          variant="plain"
          disabled={context.readOnly}
          className={`reduxScriptExpressionFxButton${showFx ? " active" : ""}`}
          aria-pressed={showFx}
          aria-label={t(
            showFx
              ? "workspace.scripts.studio.expression.switchToForm"
              : "workspace.scripts.studio.expression.switchToFormula",
          )}
          onClick={() => {
            if (showFx) {
              setFxOpen(false);
              clearPrimitiveSlots(context, [slotKey]);
              if (!isStatic) {
                onChange(fallbackValue);
              }
            } else {
              setFxOpen(true);
            }
          }}
        >
          <Icon name="fx" size={14} />
        </Button>
        {onClear && (
          <IconButton
            icon="trash"
            size="small"
            variant="plain"
            disabled={context.readOnly || clearDisabled}
            label={t("workspace.scripts.studio.editor.removeField")}
            onClick={() => {
              clearPrimitiveSlots(context, [slotKey]);
              onClear();
            }}
          />
        )}
      </div>
    </div>
  );
}

/** Optional variable-binding (`as`) input that omits blank values to satisfy compiler checks. */
export function PrimitiveBindingInput({
  value,
  readOnly,
  onChange,
}: {
  readonly value?: string;
  readonly readOnly: boolean;
  readonly onChange: (next?: string) => void;
}) {
  const { t } = useTranslation();
  const label = t("workspace.scripts.studio.editor.primitive.resultBinding");
  return (
    <label className="redux-script-node-field">
      <span>{label}</span>
      <Input
        value={value ?? ""}
        disabled={readOnly}
        translate="no"
        spellCheck={false}
        inputMode="text"
        aria-label={label}
        onChange={(event) => {
          const next = event.currentTarget.value;
          onChange(next.trim() === "" ? undefined : next);
        }}
      />
    </label>
  );
}
