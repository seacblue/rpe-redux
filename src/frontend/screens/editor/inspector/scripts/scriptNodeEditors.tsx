/* eslint-disable max-lines -- embedded step editor panels and operation title map share one module. */
/**
 * The per-step editor panels the flow graph embeds.
 *
 * Every editor here edits one step of one kind and reports the whole step back;
 * none of them owns canvas, drag, or selection state, which stays with the flow
 * graph that mounts them.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { FormattedScriptDiagnostic } from "../../../../../core/extensions/compiler/diagnosticMessages.ts";
import type { EntityTargetCandidate } from "../../../../../core/extensions/compiler/entityTargets.ts";
import { RUNTIME_LIMITS } from "../../../../../core/extensions/compiler/runtime.ts";
import type {
  AssignStep,
  ExtensionScriptStep,
  StepAssignableExpression,
  StepAssignmentValue,
  StepCondition,
  StepValueType,
} from "../../../../../core/extensions/steps.ts";
import type { ChartObjectId } from "../../../../../core/global/chart/identity.ts";
import { InlineAlert } from "../../../../../design/components/alert/InlineAlert.tsx";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { ColorField } from "../../../../../design/components/input/ColorField.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Segmented } from "../../../../../design/components/segmented/Segmented.tsx";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import type { ExpressionExpectedType } from "./scriptFormula.ts";
import { AssignmentTargetEditor } from "./AssignmentTargetEditor.tsx";
import {
  ExpressionEditor as ExpressionComposer,
  ExpressionEditorOwnerContext,
} from "./ExpressionEditor.tsx";
import { NumberListEditor } from "./NumberListEditor.tsx";
import type { EmbeddedEditorPosition } from "./scriptEditorModel.ts";
import {
  assignmentFieldObject,
  assignmentTarget,
  assignmentVariable,
  hasInvalidFieldReference,
  isRecord,
} from "./scriptEditorOperations.tsx";
import type {
  BindingInfo,
  EntityTargetCandidatesByEntity,
  ExpressionPath,
  StepValidationFeedback,
  Variable,
} from "./scriptEditorTypes.ts";
import { hasEmptyExpression } from "./scriptExpressionEditorModel.ts";
import { colorHex } from "./scriptFlowNodes.tsx";
import { ConditionEditor, NoticeEditor } from "./scriptNodeEditorFields.tsx";
import { ChartPrimitiveStepEditor, isChartPrimitiveStep } from "./scriptChartPrimitiveEditors.tsx";
import { isObjectOperation, ObjectOperationEditor } from "./scriptObjectOperationEditor.tsx";

/** Derive the active object family from enclosing loop bindings instead of hardcoding `note`. */
function scopeVariable(bindings: readonly BindingInfo[]): Variable {
  const latest = bindings.at(-1)?.object;
  if (latest === "lines") {
    return "line";
  }
  if (latest === "events") {
    return "event";
  }
  return "note";
}

/** Convert a count-based `StepCondition` into an equivalent boolean expression when switching to `when`. */
function conditionToExpression(condition: StepCondition): StepAssignmentValue {
  return {
    kind: "binary",
    operator: condition.operator ?? "greater",
    left: {
      kind: "method",
      method: "count",
      receiver: {
        kind: "member",
        receiver: { kind: condition.source },
        name: condition.kind,
      },
      args: [],
    },
    right: condition.value ?? 0,
  };
}

/** Resolve a business-facing editor title for chart mutation steps. */
function editorTitleKey(step: ExtensionScriptStep, isNew: boolean): string {
  if (isNew) {
    return "workspace.scripts.studio.editor.addTitle";
  }
  if (step.op === "assign") {
    return (
      {
        notes: "workspace.scripts.studio.node.assignNote",
        events: "workspace.scripts.studio.node.assignEvent",
        lines: "workspace.scripts.studio.node.assignLine",
        metadata: "workspace.scripts.studio.node.editMetadata",
      } as const
    )[assignmentFieldObject(step)];
  }
  if (step.op === "update" || step.op === "delete") {
    const action = step.op === "update" ? "update" : "delete";
    const object = step.object === "notes" ? "Note" : step.object === "events" ? "Event" : "Line";
    return `workspace.scripts.studio.node.${action}${object}`;
  }
  if (step.op === "create") {
    const object = step.object === "notes" ? "Note" : step.object === "events" ? "Event" : "Line";
    return `workspace.scripts.studio.node.create${object}`;
  }
  if (step.op === "move") {
    return step.object === "notes"
      ? "workspace.scripts.studio.node.moveNote"
      : "workspace.scripts.studio.node.moveEvent";
  }
  if (step.op === "clone") {
    return step.object === "notes"
      ? "workspace.scripts.studio.node.cloneNote"
      : "workspace.scripts.studio.node.cloneEvent";
  }
  const titleByOperation = {
    notice: "workspace.scripts.studio.node.notice",
    if: "workspace.scripts.studio.node.if",
    repeat: "workspace.scripts.studio.node.repeat",
    forEach: "workspace.scripts.studio.node.forEach",
    define: "workspace.scripts.studio.node.defineVariable",
    set: "workspace.scripts.studio.node.setVariable",
    for: "workspace.scripts.studio.node.for",
    while: "workspace.scripts.studio.node.while",
    setSelection: "workspace.scripts.studio.node.selectObjects",
    switchLine: "workspace.scripts.studio.node.switchLine",
    setBpm: "workspace.scripts.studio.node.setBpm",
    timing: "workspace.scripts.studio.node.setBpm",
    lineGroup: "workspace.scripts.studio.node.lineGroup",
    marker: "workspace.scripts.studio.node.marker",
    shaderEvent: "workspace.scripts.studio.node.shaderEvent",
    effect: "workspace.scripts.studio.node.effect",
  } as const;
  return titleByOperation[step.op];
}

/** Infer the expected value type for one property assignment target. */
function expectedTypeForAssignTarget(step: AssignStep): ExpressionExpectedType {
  const target = assignmentTarget(step);
  if (target?.kind !== "member") {
    return "any";
  }
  const field = target.name;
  if (field === "startTime" || field === "endTime") {
    return "beat";
  }
  if (field === "color") {
    return "color";
  }
  if (field === "rotateWithFather" || field === "isGif") {
    return "boolean";
  }
  if (field === "anchor" || field === "bezierPoints") {
    return "array";
  }
  if (
    field === "Name" ||
    field === "Texture" ||
    field === "attachUI" ||
    field === "name" ||
    field === "composer" ||
    field === "charter" ||
    field === "illustration" ||
    field === "level" ||
    field === "song" ||
    field === "background" ||
    field === "id" ||
    field === "ReduxVersion"
  ) {
    return "string";
  }
  if (field === "start" || field === "end") {
    return "any";
  }
  return "number";
}

/** Edit one property assignment step, including Plan-A `fx` switching for color targets. */
export function AssignmentEditor({
  step,
  readOnly,
  bindings = [],
  variables = [],
  variableTypes = new Map(),
  validObjectIds,
  parameterNames = [],
  targetCandidates = [],
  diagnostics = [],
  onSlotValidityChange,
  onExpressionFocus,
  onChange,
}: {
  step: AssignStep;
  readOnly: boolean;
  bindings?: readonly BindingInfo[];
  variables?: readonly string[];
  variableTypes?: ReadonlyMap<string, StepValueType>;
  validObjectIds?: ReadonlySet<ChartObjectId>;
  parameterNames?: readonly string[];
  targetCandidates?: readonly EntityTargetCandidate[];
  diagnostics?: readonly FormattedScriptDiagnostic[];
  onSlotValidityChange?: (slotKey: string, valid: boolean, error?: string | null) => void;
  onExpressionFocus?: (path: ExpressionPath) => void;
  onChange(step: AssignStep): void;
}) {
  const { t } = useTranslation();
  const [colorFx, setColorFx] = useState(false);
  const target = assignmentTarget(step);
  const variable = assignmentVariable(step);
  const targetDraft = (target ?? { kind: "empty" }) as unknown as StepAssignmentValue;
  const isColorTarget = target?.kind === "member" && target.name === "color";
  const staticColor = colorHex(step.value);
  const colorInFxMode = isColorTarget && (colorFx || staticColor === null);
  const valueExpectedType = expectedTypeForAssignTarget(step);
  return (
    <div className="redux-script-assignment-editor">
      <div className="redux-script-form-field">
        <span className="redux-script-form-label">
          {t("workspace.scripts.studio.assign.target")}
        </span>
        {target.kind === "member" ? (
          <AssignmentTargetEditor
            step={step}
            bindings={bindings}
            readOnly={readOnly}
            onChange={onChange}
          />
        ) : target ? (
          <ExpressionComposer
            value={targetDraft}
            variable={variable}
            mode="target"
            bindings={bindings}
            variables={variables}
            variableTypes={variableTypes}
            validObjectIds={validObjectIds}
            parameterNames={parameterNames}
            targetCandidates={targetCandidates}
            diagnostics={diagnostics}
            readOnly={readOnly}
            allowRemove
            expressionPath={["target"]}
            onValidityChange={(valid, error) => onSlotValidityChange?.("target", valid, error)}
            onChange={(value) =>
              onChange({ ...step, target: value as unknown as StepAssignableExpression })
            }
            onFocus={onExpressionFocus}
          />
        ) : null}
      </div>
      <div className="redux-script-form-field">
        <span className="redux-script-form-label">
          {t("workspace.scripts.studio.assign.value")}
        </span>
        {isColorTarget ? (
          <div className="redux-script-schema-value-slot">
            {colorInFxMode ? (
              <ExpressionComposer
                value={step.value}
                variable={variable}
                mode="value"
                expectedType="color"
                bindings={bindings}
                variables={variables}
                variableTypes={variableTypes}
                validObjectIds={validObjectIds}
                parameterNames={parameterNames}
                targetCandidates={targetCandidates}
                diagnostics={diagnostics}
                readOnly={readOnly}
                compact
                advanced
                onValidityChange={(valid, error) => onSlotValidityChange?.("value", valid, error)}
                onChange={(value) => onChange({ ...step, value })}
                expressionPath={["value"]}
                onFocus={onExpressionFocus}
              />
            ) : (
              <ColorField
                value={staticColor ?? "#FFFFFF"}
                disabled={readOnly}
                allowAlpha
                tipDescription={t("workspace.scripts.studio.expression.color")}
                onChange={(value) => onChange({ ...step, value: value.toUpperCase() })}
              />
            )}
            <Button
              type="button"
              size="sm"
              density="compact"
              variant="plain"
              disabled={readOnly}
              className={`reduxScriptExpressionFxButton${colorInFxMode ? " active" : ""}`}
              aria-pressed={colorInFxMode}
              aria-label={t(
                colorInFxMode
                  ? "workspace.scripts.studio.expression.switchToForm"
                  : "workspace.scripts.studio.expression.switchToFormula",
              )}
              onClick={() => {
                if (colorInFxMode) {
                  setColorFx(false);
                  onSlotValidityChange?.("value", true, null);
                  if (staticColor === null) {
                    onChange({ ...step, value: "#FFFFFF" });
                  }
                } else {
                  setColorFx(true);
                }
              }}
            >
              <Icon name="fx" size={14} />
            </Button>
          </div>
        ) : (
          <ExpressionComposer
            value={step.value}
            variable={variable}
            mode="value"
            expectedType={valueExpectedType}
            bindings={bindings}
            variables={variables}
            variableTypes={variableTypes}
            validObjectIds={validObjectIds}
            parameterNames={parameterNames}
            targetCandidates={targetCandidates}
            diagnostics={diagnostics}
            readOnly={readOnly}
            compact
            advanced
            onValidityChange={(valid, error) => onSlotValidityChange?.("value", valid, error)}
            onChange={(value) => onChange({ ...step, value })}
            expressionPath={["value"]}
            onFocus={onExpressionFocus}
          />
        )}
      </div>
    </div>
  );
}

/** Edit a named variable declaration or update with Plan-A expression and list support. */
export function VariableEditor({
  step,
  readOnly = false,
  bindings,
  variables,
  variableTypes = new Map(),
  validObjectIds,
  parameterNames = [],
  targetCandidates = [],
  diagnostics = [],
  onSlotValidityChange,
  onExpressionFocus,
  onChange,
}: {
  step: Extract<ExtensionScriptStep, { op: "define" | "set" }>;
  readOnly?: boolean;
  bindings: readonly BindingInfo[];
  variables: readonly string[];
  variableTypes?: ReadonlyMap<string, StepValueType>;
  validObjectIds?: ReadonlySet<ChartObjectId>;
  parameterNames?: readonly string[];
  targetCandidates?: readonly EntityTargetCandidate[];
  diagnostics?: readonly FormattedScriptDiagnostic[];
  onSlotValidityChange?: (slotKey: string, valid: boolean, error?: string | null) => void;
  onExpressionFocus?: (path: ExpressionPath) => void;
  onChange(step: Extract<ExtensionScriptStep, { op: "define" | "set" }>): void;
}) {
  const { t } = useTranslation();
  const [listFx, setListFx] = useState(false);
  const variable = scopeVariable(bindings);
  const isNumberList =
    isRecord(step.value) &&
    step.value.kind === "numberList" &&
    Array.isArray(step.value.items) &&
    step.value.items.every((item) => typeof item === "number");
  const showNumberList = isNumberList && !listFx;
  return (
    <div className="redux-script-node-field-group">
      <label className="redux-script-node-field">
        <span>{t("workspace.scripts.studio.variable.name")}</span>
        <Input
          value={step.name}
          disabled={readOnly}
          translate="no"
          spellCheck={false}
          onChange={(event) => onChange({ ...step, name: event.currentTarget.value })}
        />
      </label>
      <div className="redux-script-form-field">
        <span className="redux-script-form-label">
          {t("workspace.scripts.studio.editor.value")}
        </span>
        <div className="redux-script-schema-value-slot">
          {showNumberList ? (
            <NumberListEditor
              items={(step.value as { readonly items: readonly number[] }).items}
              readOnly={readOnly}
              onChange={(items) => onChange({ ...step, value: { kind: "numberList", items } })}
            />
          ) : (
            <ExpressionComposer
              value={step.value}
              variable={variable}
              expectedType={isNumberList ? "array" : "any"}
              bindings={bindings}
              variables={variables}
              variableTypes={variableTypes}
              validObjectIds={validObjectIds}
              parameterNames={parameterNames}
              targetCandidates={targetCandidates}
              diagnostics={diagnostics}
              readOnly={readOnly}
              compact
              advanced
              onValidityChange={(valid, error) => onSlotValidityChange?.("value", valid, error)}
              onChange={(value) => onChange({ ...step, value })}
              expressionPath={["value"]}
              onFocus={onExpressionFocus}
            />
          )}
          {isNumberList && (
            <Button
              type="button"
              size="sm"
              density="compact"
              variant="plain"
              disabled={readOnly}
              className={`reduxScriptExpressionFxButton${listFx ? " active" : ""}`}
              aria-pressed={listFx}
              aria-label={t(
                listFx
                  ? "workspace.scripts.studio.expression.switchToForm"
                  : "workspace.scripts.studio.expression.switchToFormula",
              )}
              onClick={() => setListFx((open) => !open)}
            >
              <Icon name="fx" size={14} />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Edit the bounds and body-independent settings of a numeric for loop. */
export function ForEditor({
  step,
  readOnly = false,
  bindings,
  variables,
  variableTypes = new Map(),
  validObjectIds,
  parameterNames = [],
  diagnostics = [],
  onSlotValidityChange,
  onExpressionFocus,
  onChange,
}: {
  step: Extract<ExtensionScriptStep, { op: "for" }>;
  readOnly?: boolean;
  bindings: readonly BindingInfo[];
  variables: readonly string[];
  variableTypes?: ReadonlyMap<string, StepValueType>;
  validObjectIds?: ReadonlySet<ChartObjectId>;
  parameterNames?: readonly string[];
  diagnostics?: readonly FormattedScriptDiagnostic[];
  onSlotValidityChange?: (slotKey: string, valid: boolean, error?: string | null) => void;
  onExpressionFocus?: (path: ExpressionPath) => void;
  onChange(step: Extract<ExtensionScriptStep, { op: "for" }>): void;
}) {
  const { t } = useTranslation();
  const variable = scopeVariable(bindings);
  const update = (key: "from" | "to" | "step", value: StepAssignmentValue) =>
    onChange({ ...step, [key]: value });
  return (
    <div className="redux-script-node-field-group">
      <label className="redux-script-node-field">
        <span>{t("workspace.scripts.studio.for.variable")}</span>
        <Input
          value={step.variable}
          disabled={readOnly}
          translate="no"
          spellCheck={false}
          onChange={(event) => onChange({ ...step, variable: event.currentTarget.value })}
        />
      </label>
      <div className="redux-script-form-field">
        <span className="redux-script-form-label">{t("workspace.scripts.studio.for.from")}</span>
        <ExpressionComposer
          value={step.from}
          variable={variable}
          expectedType="number"
          bindings={bindings}
          variables={variables}
          variableTypes={variableTypes}
          validObjectIds={validObjectIds}
          parameterNames={parameterNames}
          diagnostics={diagnostics}
          readOnly={readOnly}
          compact
          advanced
          onValidityChange={(valid, error) => onSlotValidityChange?.("from", valid, error)}
          onChange={(value) => update("from", value)}
          expressionPath={["from"]}
          onFocus={onExpressionFocus}
        />
      </div>
      <div className="redux-script-form-field">
        <span className="redux-script-form-label">{t("workspace.scripts.studio.for.to")}</span>
        <ExpressionComposer
          value={step.to}
          variable={variable}
          expectedType="number"
          bindings={bindings}
          variables={variables}
          variableTypes={variableTypes}
          validObjectIds={validObjectIds}
          parameterNames={parameterNames}
          diagnostics={diagnostics}
          readOnly={readOnly}
          compact
          advanced
          onValidityChange={(valid, error) => onSlotValidityChange?.("to", valid, error)}
          onChange={(value) => update("to", value)}
          expressionPath={["to"]}
          onFocus={onExpressionFocus}
        />
      </div>
      <div className="redux-script-form-field">
        <span className="redux-script-form-label">{t("workspace.scripts.studio.for.step")}</span>
        <ExpressionComposer
          value={step.step ?? 1}
          variable={variable}
          expectedType="number"
          bindings={bindings}
          variables={variables}
          variableTypes={variableTypes}
          validObjectIds={validObjectIds}
          parameterNames={parameterNames}
          diagnostics={diagnostics}
          readOnly={readOnly}
          compact
          advanced
          onValidityChange={(valid, error) => onSlotValidityChange?.("step", valid, error)}
          onChange={(value) => update("step", value)}
          expressionPath={["step"]}
          onFocus={onExpressionFocus}
        />
      </div>
    </div>
  );
}

/** Edit the condition and finite safety limit of a while loop. */
export function WhileEditor({
  step,
  readOnly = false,
  bindings,
  variables,
  variableTypes = new Map(),
  validObjectIds,
  parameterNames = [],
  diagnostics = [],
  onSlotValidityChange,
  onExpressionFocus,
  onChange,
}: {
  step: Extract<ExtensionScriptStep, { op: "while" }>;
  readOnly?: boolean;
  bindings: readonly BindingInfo[];
  variables: readonly string[];
  variableTypes?: ReadonlyMap<string, StepValueType>;
  validObjectIds?: ReadonlySet<ChartObjectId>;
  parameterNames?: readonly string[];
  diagnostics?: readonly FormattedScriptDiagnostic[];
  onSlotValidityChange?: (slotKey: string, valid: boolean, error?: string | null) => void;
  onExpressionFocus?: (path: ExpressionPath) => void;
  onChange(step: Extract<ExtensionScriptStep, { op: "while" }>): void;
}) {
  const { t } = useTranslation();
  const variable = scopeVariable(bindings);
  const maxLimit = RUNTIME_LIMITS.loopIterations;
  const currentLimit = step.maxIterations ?? 256;
  const [limitDraft, setLimitDraft] = useState<{
    readonly base: number;
    readonly text: string;
  } | null>(null);
  const shownLimit =
    limitDraft && limitDraft.base === currentLimit ? limitDraft.text : String(currentLimit);
  const parsedLimit = Number(shownLimit.trim());
  const limitInvalid =
    shownLimit.trim() === "" ||
    !Number.isInteger(parsedLimit) ||
    parsedLimit < 1 ||
    parsedLimit > maxLimit;

  return (
    <div className="redux-script-node-field-group">
      <div className="redux-script-form-field">
        <span className="redux-script-form-label">
          {t("workspace.scripts.studio.while.condition")}
        </span>
        <ExpressionComposer
          value={step.condition}
          variable={variable}
          mode="predicate"
          expectedType="boolean"
          bindings={bindings}
          variables={variables}
          variableTypes={variableTypes}
          validObjectIds={validObjectIds}
          parameterNames={parameterNames}
          diagnostics={diagnostics}
          readOnly={readOnly}
          compact
          advanced
          onValidityChange={(valid, error) => onSlotValidityChange?.("condition", valid, error)}
          onChange={(condition) => onChange({ ...step, condition })}
          expressionPath={["condition"]}
          onFocus={onExpressionFocus}
        />
      </div>
      <label className="redux-script-node-field">
        <span>{t("workspace.scripts.studio.while.limit")}</span>
        <Input
          type="number"
          min={1}
          max={maxLimit}
          value={shownLimit}
          disabled={readOnly}
          aria-invalid={limitInvalid}
          onChange={(event) => {
            const text = event.currentTarget.value;
            const parsed = Number(text.trim());
            if (
              text.trim() !== "" &&
              Number.isInteger(parsed) &&
              parsed >= 1 &&
              parsed <= maxLimit
            ) {
              setLimitDraft({ base: parsed, text });
              onChange({ ...step, maxIterations: parsed });
            } else {
              setLimitDraft({ base: currentLimit, text });
            }
          }}
          onBlur={() => {
            if (!limitInvalid) {
              setLimitDraft(null);
            }
          }}
        />
      </label>
    </div>
  );
}

/** Edit a repeat loop's numeric or expression count up to the runtime repeat budget. */
function RepeatEditor({
  step,
  readOnly,
  bindings,
  variables,
  variableTypes,
  validObjectIds,
  parameterNames = [],
  diagnostics = [],
  onSlotValidityChange,
  onExpressionFocus,
  onChange,
}: {
  step: Extract<ExtensionScriptStep, { op: "repeat" }>;
  readOnly: boolean;
  bindings: readonly BindingInfo[];
  variables: readonly string[];
  variableTypes: ReadonlyMap<string, StepValueType>;
  validObjectIds?: ReadonlySet<ChartObjectId>;
  parameterNames?: readonly string[];
  diagnostics?: readonly FormattedScriptDiagnostic[];
  onSlotValidityChange?: (slotKey: string, valid: boolean, error?: string | null) => void;
  onExpressionFocus?: (path: ExpressionPath) => void;
  onChange(step: Extract<ExtensionScriptStep, { op: "repeat" }>): void;
}) {
  const { t } = useTranslation();
  const [fxMode, setFxMode] = useState(false);
  const maxCount = RUNTIME_LIMITS.repeatCount;
  const numericCount = typeof step.count === "number" ? step.count : null;
  const inFxMode = fxMode || numericCount === null;
  const [countDraft, setCountDraft] = useState<{
    readonly base: number;
    readonly text: string;
  } | null>(null);
  const shownCount =
    numericCount !== null
      ? countDraft && countDraft.base === numericCount
        ? countDraft.text
        : String(numericCount)
      : "1";
  const parsedCount = Number(shownCount.trim());
  const countInvalid =
    !inFxMode &&
    (shownCount.trim() === "" ||
      !Number.isInteger(parsedCount) ||
      parsedCount < 0 ||
      parsedCount > maxCount);

  return (
    <div className="redux-script-form-field">
      <span className="redux-script-form-label">{t("workspace.scripts.studio.repeatCount")}</span>
      <div className="redux-script-schema-value-slot">
        {inFxMode ? (
          <ExpressionComposer
            value={step.count as StepAssignmentValue}
            variable={scopeVariable(bindings)}
            expectedType="number"
            bindings={bindings}
            variables={variables}
            variableTypes={variableTypes}
            validObjectIds={validObjectIds}
            parameterNames={parameterNames}
            diagnostics={diagnostics}
            readOnly={readOnly}
            compact
            advanced
            expressionPath={["count"]}
            onValidityChange={(valid, error) => onSlotValidityChange?.("count", valid, error)}
            onFocus={onExpressionFocus}
            onChange={(count) => onChange({ ...step, count: count as typeof step.count })}
          />
        ) : (
          <Input
            type="number"
            min={0}
            max={maxCount}
            value={shownCount}
            disabled={readOnly}
            aria-label={t("workspace.scripts.studio.repeatCount")}
            aria-invalid={countInvalid}
            onChange={(event) => {
              const text = event.currentTarget.value;
              const parsed = Number(text.trim());
              if (
                text.trim() !== "" &&
                Number.isInteger(parsed) &&
                parsed >= 0 &&
                parsed <= maxCount
              ) {
                setCountDraft({ base: parsed, text });
                onChange({ ...step, count: parsed });
              } else {
                setCountDraft({ base: numericCount ?? 0, text });
              }
            }}
            onBlur={() => {
              if (!countInvalid) {
                setCountDraft(null);
              }
            }}
          />
        )}
        <Button
          type="button"
          size="sm"
          density="compact"
          variant="plain"
          disabled={readOnly}
          className={`reduxScriptExpressionFxButton${inFxMode ? " active" : ""}`}
          aria-pressed={inFxMode}
          aria-label={t(
            inFxMode
              ? "workspace.scripts.studio.expression.switchToForm"
              : "workspace.scripts.studio.expression.switchToFormula",
          )}
          onClick={() => {
            if (inFxMode) {
              setFxMode(false);
              if (numericCount === null) {
                onChange({ ...step, count: 1 });
              }
            } else {
              setFxMode(true);
            }
          }}
        >
          <Icon name="fx" size={14} />
        </Button>
      </div>
    </div>
  );
}

interface ForEachPresetOption {
  readonly key: string;
  readonly label: string;
  readonly source: StepAssignmentValue;
}

const COMMON_COLLECTIONS = (["selection", "chart"] as const).flatMap((scope) =>
  (["lines", "notes", "events"] as const).map((entity) => ({
    scope,
    entity,
    key: `${scope}.${entity}`,
  })),
);

/** Build quick collection options covering common scopes, array variables, and bound line children. */
function buildForEachPresets(
  bindings: readonly BindingInfo[],
  variables: readonly string[],
  variableTypes: ReadonlyMap<string, StepValueType>,
  t: ReturnType<typeof useTranslation>["t"],
): readonly ForEachPresetOption[] {
  const options: ForEachPresetOption[] = COMMON_COLLECTIONS.map(({ key, scope, entity }) => ({
    key,
    label: `${t(`workspace.scripts.studio.condition.source.${scope}`)} · ${t(`workspace.scripts.studio.entity.${entity}`)}`,
    source: {
      kind: "member",
      receiver: { kind: scope },
      name: entity,
    },
  }));
  const seenLineNames = new Set<string>();
  for (const name of variables) {
    const type = variableTypes.get(name);
    if (type?.kind === "array") {
      options.push({
        key: `var:${name}`,
        label: name,
        source: { kind: "identifier", name },
      });
    } else if (type?.kind === "object" && type.name === "lines") {
      seenLineNames.add(name);
    }
  }
  for (const binding of bindings) {
    if (binding.object === "lines") {
      seenLineNames.add(binding.name);
    }
  }
  for (const lineName of seenLineNames) {
    options.push({
      key: `member:${lineName}.notes`,
      label: `${lineName}.notes`,
      source: {
        kind: "member",
        receiver: { kind: "identifier", name: lineName },
        name: "notes",
      },
    });
    options.push({
      key: `member:${lineName}.events`,
      label: `${lineName}.events`,
      source: {
        kind: "member",
        receiver: { kind: "identifier", name: lineName },
        name: "events",
      },
    });
  }
  return options;
}

/** Match an authored `forEach` source back to one of the quick preset keys, if any. */
function matchForEachPresetKey(
  source: StepAssignmentValue,
  presets: readonly ForEachPresetOption[],
): string {
  if (!isRecord(source)) {
    return "";
  }
  if (source.kind === "identifier" || source.kind === "variable") {
    const key = `var:${String(source.name ?? "")}`;
    return presets.some((entry) => entry.key === key) ? key : "";
  }
  if (source.kind === "member" && source.extension === undefined && isRecord(source.receiver)) {
    const receiver = source.receiver;
    const common = COMMON_COLLECTIONS.find(
      ({ scope, entity }) =>
        source.name === entity &&
        (receiver.kind === "identifier"
          ? receiver.name === scope
          : receiver.kind === scope && Object.keys(receiver).length === 1),
    );
    if (common) {
      return common.key;
    }
    if (
      (receiver.kind === "identifier" ||
        receiver.kind === "variable" ||
        receiver.kind === "binding") &&
      (source.name === "notes" || source.name === "events")
    ) {
      const key = `member:${String(receiver.name ?? "")}.${source.name}`;
      return presets.some((entry) => entry.key === key) ? key : "";
    }
  }
  return "";
}

/** Render and edit the selected step's canvas card. */
export function StepEditorSurface({
  step,
  isNew,
  readOnly: locked = false,
  bindings = [],
  variables = [],
  variableTypes = new Map(),
  targetCandidates = [],
  targetCandidatesByEntity,
  parameterNames = [],
  stepDiagnostics = [],
  validateStepDetails,
  activeExpressionPart: unusedActiveExpressionPart,
  onDirtyChange,
  viewportBounds,
  validObjectIds,
  position,
  positionReady,
  isDragging,
  isClosing = false,
  canvasScale,
  onPositionChange,
  onDraggingChange,
  onExpressionFocus,
  onClose,
  onCloseAnimationEnd,
  onApply,
  validateStep,
  connected = !isNew,
}: {
  step: ExtensionScriptStep;
  isNew: boolean;
  readOnly?: boolean;
  bindings?: readonly BindingInfo[];
  variables?: readonly string[];
  variableTypes?: ReadonlyMap<string, StepValueType>;
  validObjectIds?: ReadonlySet<ChartObjectId>;
  position: EmbeddedEditorPosition;
  positionReady: boolean;
  isDragging: boolean;
  isClosing?: boolean;
  targetCandidates?: readonly EntityTargetCandidate[];
  targetCandidatesByEntity?: EntityTargetCandidatesByEntity;
  parameterNames?: readonly string[];
  stepDiagnostics?: readonly FormattedScriptDiagnostic[];
  validateStepDetails?: (step: ExtensionScriptStep) => StepValidationFeedback;
  activeExpressionPart?: ExpressionPath;
  onDirtyChange?: (dirty: boolean) => void;
  viewportBounds?: { readonly width: number; readonly height: number };
  canvasScale: number;
  onPositionChange(position: EmbeddedEditorPosition): void;
  onDraggingChange(dragging: boolean): void;
  onExpressionFocus(path: ExpressionPath): void;
  onClose(): void;
  onCloseAnimationEnd?(): void;
  onApply(step: ExtensionScriptStep): void;
  validateStep?(step: ExtensionScriptStep): boolean;
  connected?: boolean;
}) {
  void unusedActiveExpressionPart;
  // A read-only card is an inspection surface: its controls stay clickable and
  // change only the local draft. The locked flag hides Apply, and the parent
  // still rejects every write, so inspecting never alters the script.
  const readOnly = false;
  const { t, tRaw } = useTranslation();
  const [draft, setDraft] = useState<ExtensionScriptStep>(step);
  const [activeSurface, setActiveSurface] = useState<"primary" | "secondary">("primary");
  const [isEntered, setIsEntered] = useState(false);
  const [hasInvalidFormula, setHasInvalidFormula] = useState(false);
  const [slotFormulaErrors, setSlotFormulaErrors] = useState<ReadonlyMap<string, string>>(
    () => new Map(),
  );
  const handleSlotValidityChange = useCallback(
    (slotKey: string, valid: boolean, error?: string | null) => {
      setSlotFormulaErrors((previous) => {
        const current = previous.get(slotKey);
        if (valid) {
          if (current === undefined) {
            return previous;
          }
          const next = new Map(previous);
          next.delete(slotKey);
          return next;
        }
        const message = error?.trim() || "";
        if (current === message) {
          return previous;
        }
        const next = new Map(previous);
        next.set(slotKey, message);
        return next;
      });
    },
    [],
  );
  const cardRef = useRef<HTMLElement>(null);
  const expressionCloseHandlers = useRef(new Set<() => void>());
  const activeExpressionClose = useRef<(() => void) | null>(null);
  const onDirtyChangeRef = useRef(onDirtyChange);
  const forEachPresets = useMemo(
    () => buildForEachPresets(bindings, variables, variableTypes, t),
    [bindings, variables, variableTypes, t],
  );
  const initialForEachMode: "preset" | "expression" =
    step.op === "forEach" && matchForEachPresetKey(step.source, forEachPresets) === ""
      ? "expression"
      : "preset";
  const [forEachMode, setForEachMode] = useState<"preset" | "expression">(initialForEachMode);

  const isDirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(step), [draft, step]);

  useEffect(() => {
    onDirtyChangeRef.current = onDirtyChange;
  }, [onDirtyChange]);

  useEffect(() => {
    onDirtyChangeRef.current?.(isDirty);
  }, [isDirty]);

  useEffect(
    () => () => {
      onDirtyChangeRef.current?.(false);
    },
    [],
  );

  const syncInvalidFormulaState = useCallback(() => {
    const invalid = cardRef.current?.querySelector("[aria-invalid='true']") !== null;
    setHasInvalidFormula(invalid);
  }, []);

  useEffect(() => {
    syncInvalidFormulaState();
  }, [draft, forEachMode, syncInvalidFormulaState]);

  const registerExpressionClose = useCallback((close: () => void) => {
    expressionCloseHandlers.current.add(close);
    return () => {
      expressionCloseHandlers.current.delete(close);
      if (activeExpressionClose.current === close) {
        activeExpressionClose.current = null;
      }
    };
  }, []);
  const activateExpression = useCallback((close: () => void) => {
    const previous = activeExpressionClose.current;
    if (previous && previous !== close) {
      previous();
    }
    activeExpressionClose.current = close;
  }, []);
  const closeEditor = () => {
    for (const close of expressionCloseHandlers.current) {
      close();
    }
    onClose();
  };
  const panelGesture = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    dragging: boolean;
    currentX: number;
    currentY: number;
    scale: number;
    frame: number | null;
  } | null>(null);
  const loopCollection =
    draft.op === "forEach" ? matchForEachPresetKey(draft.source, forEachPresets) : "";
  useEffect(() => {
    if (!positionReady) {
      return;
    }
    const frame = window.requestAnimationFrame(() => setIsEntered(true));
    return () => window.cancelAnimationFrame(frame);
  }, [positionReady]);
  useEffect(() => {
    if (!isClosing) {
      return;
    }
    for (const close of expressionCloseHandlers.current) {
      close();
    }
  }, [isClosing]);
  const clampDraggedPosition = (
    x: number,
    y: number,
  ): { readonly x: number; readonly y: number } => {
    if (!viewportBounds) {
      return { x, y };
    }
    const maxX = Math.max(8, viewportBounds.width - 120);
    const maxY = Math.max(8, viewportBounds.height - 64);
    return {
      x: Math.max(8, Math.min(maxX, x)),
      y: Math.max(8, Math.min(maxY, y)),
    };
  };
  const beginPanelDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (event.button !== 0 || target.closest("button, input, select, textarea, a")) {
      return;
    }
    const surface = event.currentTarget.closest<HTMLElement>(".redux-script-flow-canvas-surface");
    const renderedScale =
      surface && surface.offsetWidth > 0
        ? surface.getBoundingClientRect().width / surface.offsetWidth
        : viewportBounds
          ? 1
          : canvasScale;
    const safeScale = Number.isFinite(renderedScale) && renderedScale > 0 ? renderedScale : 1;
    const panel = event.currentTarget.closest<HTMLElement>("[data-editor-card='true']");
    const surfaceRect = surface?.getBoundingClientRect();
    const panelRect = panel?.getBoundingClientRect();
    const originX =
      surfaceRect && panelRect ? (panelRect.left - surfaceRect.left) / safeScale : position.x;
    const originY =
      surfaceRect && panelRect ? (panelRect.top - surfaceRect.top) / safeScale : position.y;
    onDraggingChange(true);
    event.currentTarget.setPointerCapture(event.pointerId);
    panelGesture.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX,
      originY,
      dragging: false,
      currentX: originX,
      currentY: originY,
      scale: safeScale,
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
    }
    gesture.currentX = gesture.originX + dx / gesture.scale;
    gesture.currentY = gesture.originY + dy / gesture.scale;
    const clamped = clampDraggedPosition(gesture.currentX, gesture.currentY);
    gesture.currentX = clamped.x;
    gesture.currentY = clamped.y;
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
      const clamped = clampDraggedPosition(gesture.currentX, gesture.currentY);
      onPositionChange({
        x: clamped.x,
        y: clamped.y,
        detached: true,
      });
    }
    onDraggingChange(false);
    panelGesture.current = null;
  };
  const cancelPanelDrag = (event: ReactPointerEvent<HTMLElement>) => {
    event.stopPropagation();
    const gesture = panelGesture.current;
    if (gesture?.frame !== null && gesture?.frame !== undefined) {
      window.cancelAnimationFrame(gesture.frame);
    }
    if (gesture) {
      onDraggingChange(false);
    }
    panelGesture.current = null;
  };

  const handleCardKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      event.stopPropagation();
      closeEditor();
      return;
    }
    const lowerKey = event.key.toLowerCase();
    if (
      event.key === "Backspace" ||
      event.key === "Delete" ||
      ((event.ctrlKey || event.metaKey) && (lowerKey === "z" || lowerKey === "y"))
    ) {
      event.stopPropagation();
    }
  };

  const invalidReference = hasInvalidFieldReference(draft, validObjectIds);
  const validationDetails = validateStepDetails?.(draft);
  // The compiler projection is authoritative for the draft.
  const draftCompilerInvalid =
    validationDetails !== undefined
      ? !validationDetails.valid
      : validateStep !== undefined && !validateStep(draft);
  const draftScopeInvalid = false;
  const draftHasEmptyExpression = hasEmptyExpression(draft);
  const blockingMessages = useMemo(() => {
    const messages: string[] = [];
    const seen = new Set<string>();
    const push = (text: string | undefined) => {
      const trimmed = text?.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        messages.push(trimmed);
      }
    };
    const activeDiagnostics = validationDetails?.diagnostics ?? (isDirty ? [] : stepDiagnostics);
    for (const diagnostic of activeDiagnostics) {
      push(diagnostic.message);
    }
    for (const errorMessage of slotFormulaErrors.values()) {
      push(errorMessage || t("workspace.scripts.studio.expression.formulaSyntaxError"));
    }
    if (hasInvalidFormula && slotFormulaErrors.size === 0) {
      push(t("workspace.scripts.studio.expression.formulaSyntaxError"));
    }
    if (draftHasEmptyExpression) {
      push(t("workspace.scripts.studio.expression.emptySlot"));
    }
    if (invalidReference) {
      push(t("workspace.scripts.studio.expression.invalidObjectId"));
    }
    if (draftCompilerInvalid && messages.length === 0) {
      push(validationDetails?.reason ?? t("workspace.scripts.studio.expression.invalidValue"));
    }
    return messages;
  }, [
    draftCompilerInvalid,
    draftHasEmptyExpression,
    hasInvalidFormula,
    invalidReference,
    isDirty,
    slotFormulaErrors,
    stepDiagnostics,
    t,
    validationDetails,
  ]);
  const applyDisabled =
    locked ||
    invalidReference ||
    draftScopeInvalid ||
    draftCompilerInvalid ||
    draftHasEmptyExpression ||
    hasInvalidFormula ||
    slotFormulaErrors.size > 0;
  const activeStepDiagnostics = validationDetails?.diagnostics ?? (isDirty ? [] : stepDiagnostics);
  const headerTitle = tRaw(editorTitleKey(draft, isNew));
  const ifMode: "count" | "expression" =
    draft.op === "if" && draft.when !== undefined ? "expression" : "count";

  return (
    <section
      ref={cardRef}
      role="dialog"
      aria-modal="false"
      className={`redux-script-floating-window redux-script-editor-card${connected ? " is-connected" : ""}${activeSurface === "primary" ? " is-active-surface" : ""}${isEntered ? " is-entered" : ""}${isDragging ? " is-dragging" : ""}${isClosing ? " is-closing" : ""}`}
      data-editor-card="true"
      data-readonly-inspection={locked ? "true" : undefined}
      aria-readonly={locked || undefined}
      data-control-popup-boundary="escape"
      data-control-popup-stack="above-sidebar"
      style={{
        left: position.x,
        top: position.y,
      }}
      aria-label={t("workspace.scripts.studio.editor.ariaLabel")}
      onPointerDown={(event) => {
        setActiveSurface("primary");
        event.stopPropagation();
      }}
      onFocusCapture={() => setActiveSurface("primary")}
      onPointerMove={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()}
      onPointerCancel={cancelPanelDrag}
      onInputCapture={() => window.requestAnimationFrame(syncInvalidFormulaState)}
      onChangeCapture={() => window.requestAnimationFrame(syncInvalidFormulaState)}
      onAnimationEnd={(event) => {
        if (event.animationName === "redux-script-floating-window-exit") {
          onCloseAnimationEnd?.();
        }
      }}
      onWheelCapture={(event) => event.stopPropagation()}
      onKeyDown={handleCardKeyDown}
    >
      <ExpressionEditorOwnerContext.Provider
        value={{
          registerClose: registerExpressionClose,
          activate: activateExpression,
          activeSurface,
          setActiveSurface,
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
          {locked && (
            <span className="redux-script-inspection-badge">
              {t("workspace.scripts.studio.canvas.readOnlyBanner" as never)}
            </span>
          )}
          <IconButton
            icon="close"
            size="small"
            variant="plain"
            label={t("workspace.scripts.studio.editor.cancel")}
            onClick={closeEditor}
          />
        </div>
        <div className="redux-script-editor-card-body">
          <div className="redux-script-editor-card-content">
            {draft.op === "assign" && (
              <AssignmentEditor
                step={draft}
                bindings={bindings}
                variables={variables}
                variableTypes={variableTypes}
                validObjectIds={validObjectIds}
                parameterNames={parameterNames}
                targetCandidates={targetCandidates}
                diagnostics={activeStepDiagnostics}
                onSlotValidityChange={handleSlotValidityChange}
                readOnly={readOnly}
                onChange={setDraft}
                onExpressionFocus={onExpressionFocus}
              />
            )}
            {draft.op === "notice" && (
              <NoticeEditor step={draft} readOnly={readOnly} onChange={setDraft} />
            )}
            {draft.op === "if" && (
              <div className="redux-script-action-form">
                <Segmented
                  ariaLabel={t("workspace.scripts.studio.conditionTest")}
                  value={ifMode}
                  disabled={readOnly}
                  options={[
                    {
                      value: "count",
                      label: t("workspace.scripts.studio.editor.conditionMode.count"),
                    },
                    {
                      value: "expression",
                      label: t("workspace.scripts.studio.editor.conditionMode.expression"),
                    },
                  ]}
                  onChange={(mode) => {
                    if (mode === "expression") {
                      setDraft({
                        ...draft,
                        when: draft.when ?? conditionToExpression(draft.condition),
                      });
                    } else {
                      handleSlotValidityChange("when", true, null);
                      setDraft({ ...draft, when: undefined });
                    }
                  }}
                />
                {ifMode === "expression" ? (
                  <div className="redux-script-form-field">
                    <span className="redux-script-form-label">
                      {t("workspace.scripts.studio.conditionTest")}
                    </span>
                    <ExpressionComposer
                      value={draft.when ?? true}
                      variable={scopeVariable(bindings)}
                      mode="predicate"
                      expectedType="boolean"
                      bindings={bindings}
                      variables={variables}
                      variableTypes={variableTypes}
                      validObjectIds={validObjectIds}
                      parameterNames={parameterNames}
                      targetCandidates={targetCandidates}
                      diagnostics={activeStepDiagnostics}
                      readOnly={readOnly}
                      compact
                      advanced
                      expressionPath={["when"]}
                      onValidityChange={(valid, error) =>
                        handleSlotValidityChange("when", valid, error)
                      }
                      onFocus={onExpressionFocus}
                      onChange={(when) => setDraft({ ...draft, when })}
                    />
                  </div>
                ) : (
                  <ConditionEditor
                    condition={draft.condition}
                    readOnly={readOnly}
                    onChange={(condition) => setDraft({ ...draft, condition, when: undefined })}
                  />
                )}
              </div>
            )}
            {draft.op === "repeat" && (
              <RepeatEditor
                step={draft}
                readOnly={readOnly}
                bindings={bindings}
                variables={variables}
                variableTypes={variableTypes}
                validObjectIds={validObjectIds}
                parameterNames={parameterNames}
                diagnostics={activeStepDiagnostics}
                onSlotValidityChange={handleSlotValidityChange}
                onExpressionFocus={onExpressionFocus}
                onChange={setDraft}
              />
            )}
            {draft.op === "forEach" && (
              <div className="redux-script-for-each-editor">
                <label className="redux-script-form-field redux-script-for-each-binding-editor">
                  <span className="redux-script-form-label">
                    {t("workspace.scripts.studio.forEachBinding")}
                  </span>
                  <Input
                    className="redux-script-for-each-binding-input"
                    value={draft.binding}
                    disabled={readOnly}
                    translate="no"
                    spellCheck={false}
                    inputMode="text"
                    data-expression-role="binding"
                    data-expression-value-type="string"
                    aria-label={t("workspace.scripts.studio.forEachBinding")}
                    onChange={(event) => setDraft({ ...draft, binding: event.currentTarget.value })}
                  />
                </label>
                <Segmented
                  ariaLabel={t("workspace.scripts.studio.forEachCollection")}
                  value={forEachMode}
                  disabled={readOnly}
                  options={[
                    {
                      value: "preset",
                      label: t("workspace.scripts.studio.editor.forEachSourceMode.preset"),
                    },
                    {
                      value: "expression",
                      label: t("workspace.scripts.studio.editor.forEachSourceMode.expression"),
                    },
                  ]}
                  onChange={(mode) => {
                    if (mode === "preset") {
                      handleSlotValidityChange("source", true, null);
                    }
                    setForEachMode(mode);
                  }}
                />
                <div className="redux-script-form-field redux-script-for-each-source">
                  <span className="redux-script-form-label">
                    {t("workspace.scripts.studio.forEachInCollection")}
                  </span>
                  {forEachMode === "expression" ? (
                    <ExpressionComposer
                      value={draft.source}
                      variable={scopeVariable(bindings)}
                      expectedType="array"
                      bindings={bindings}
                      variables={variables}
                      variableTypes={variableTypes}
                      validObjectIds={validObjectIds}
                      parameterNames={parameterNames}
                      targetCandidates={targetCandidates}
                      diagnostics={activeStepDiagnostics}
                      readOnly={readOnly}
                      compact
                      advanced
                      expressionPath={["source"]}
                      onValidityChange={(valid, error) =>
                        handleSlotValidityChange("source", valid, error)
                      }
                      onFocus={onExpressionFocus}
                      onChange={(source) => setDraft({ ...draft, source })}
                    />
                  ) : (
                    <div className="redux-script-for-each-source-controls">
                      <Select
                        value={loopCollection}
                        disabled={readOnly}
                        aria-label={t("workspace.scripts.studio.forEachInCollection")}
                        onChange={(event) => {
                          const option = forEachPresets.find(
                            ({ key }) => key === event.currentTarget.value,
                          );
                          if (option) {
                            setDraft({ ...draft, source: option.source });
                          }
                        }}
                      >
                        {loopCollection === "" && (
                          <option value="">
                            {t("workspace.scripts.studio.expression.customCollection")}
                          </option>
                        )}
                        {forEachPresets.map(({ key, label }) => (
                          <option key={key} value={key}>
                            {label}
                          </option>
                        ))}
                      </Select>
                    </div>
                  )}
                </div>
              </div>
            )}
            {(draft.op === "define" || draft.op === "set") && (
              <VariableEditor
                step={draft}
                readOnly={readOnly}
                bindings={bindings}
                variables={variables}
                variableTypes={variableTypes}
                validObjectIds={validObjectIds}
                parameterNames={parameterNames}
                targetCandidates={targetCandidates}
                diagnostics={activeStepDiagnostics}
                onSlotValidityChange={handleSlotValidityChange}
                onExpressionFocus={onExpressionFocus}
                onChange={setDraft}
              />
            )}
            {draft.op === "for" && (
              <ForEditor
                step={draft}
                readOnly={readOnly}
                bindings={bindings}
                variables={variables}
                variableTypes={variableTypes}
                validObjectIds={validObjectIds}
                parameterNames={parameterNames}
                diagnostics={activeStepDiagnostics}
                onSlotValidityChange={handleSlotValidityChange}
                onExpressionFocus={onExpressionFocus}
                onChange={setDraft}
              />
            )}
            {draft.op === "while" && (
              <WhileEditor
                step={draft}
                readOnly={readOnly}
                bindings={bindings}
                variables={variables}
                variableTypes={variableTypes}
                validObjectIds={validObjectIds}
                parameterNames={parameterNames}
                diagnostics={activeStepDiagnostics}
                onSlotValidityChange={handleSlotValidityChange}
                onExpressionFocus={onExpressionFocus}
                onChange={setDraft}
              />
            )}
            {isObjectOperation(draft) && (
              <ObjectOperationEditor
                step={draft}
                targetCandidates={targetCandidates}
                targetCandidatesByEntity={targetCandidatesByEntity}
                bindings={bindings}
                variables={variables}
                variableTypes={variableTypes}
                validObjectIds={validObjectIds}
                parameterNames={parameterNames}
                diagnostics={activeStepDiagnostics}
                onSlotValidityChange={handleSlotValidityChange}
                readOnly={readOnly}
                onExpressionFocus={onExpressionFocus}
                onChange={setDraft}
              />
            )}
            {isChartPrimitiveStep(draft) && (
              <ChartPrimitiveStepEditor
                step={draft}
                targetCandidates={targetCandidates}
                targetCandidatesByEntity={targetCandidatesByEntity}
                bindings={bindings}
                variables={variables}
                variableTypes={variableTypes}
                validObjectIds={validObjectIds}
                parameterNames={parameterNames}
                diagnostics={activeStepDiagnostics}
                onSlotValidityChange={handleSlotValidityChange}
                readOnly={readOnly}
                onExpressionFocus={onExpressionFocus}
                onChange={setDraft}
              />
            )}
          </div>
        </div>
        {blockingMessages.length > 0 && (
          <div className="redux-script-editor-diagnostics">
            <InlineAlert
              tone="danger"
              title={t("workspace.scripts.studio.editor.applyBlockedTitle")}
            >
              <ul className="redux-script-editor-diagnostics-list">
                {blockingMessages.map((message, index) => (
                  <li key={`${index}-${message}`}>{message}</li>
                ))}
              </ul>
            </InlineAlert>
          </div>
        )}
        <div className="redux-script-editor-card-footer">
          <Button variant="outlined" size="md" onClick={closeEditor}>
            {t(
              locked
                ? ("workspace.scripts.studio.inspection.close" as never)
                : "workspace.scripts.studio.editor.cancel",
            )}
          </Button>
          {!locked && (
            <Button
              variant="solid"
              size="md"
              disabled={applyDisabled}
              onClick={() => onApply(draft)}
            >
              {t(
                isNew
                  ? "workspace.scripts.studio.editor.add"
                  : "workspace.scripts.studio.editor.apply",
              )}
            </Button>
          )}
        </div>
      </ExpressionEditorOwnerContext.Provider>
    </section>
  );
}
