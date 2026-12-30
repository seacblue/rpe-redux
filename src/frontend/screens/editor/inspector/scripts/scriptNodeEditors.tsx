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
import type { FormattedScriptDiagnostic } from "../../../../../core/scripts/compiler/diagnosticMessages.ts";
import type { EntityTargetCandidate } from "../../../../../core/scripts/compiler/entityTargets.ts";
import { RUNTIME_LIMITS } from "../../../../../core/scripts/compiler/runtime.ts";
import type {
  AssignStep,
  BatchEditStep,
  CloneEventsStep,
  ExtensionScriptStep,
  StepAssignableExpression,
  StepAssignmentValue,
  StepCondition,
  StepValueType,
} from "../../../../../core/scripts/steps.ts";
import { inferStepValueType } from "../../../../../core/scripts/steps.ts";
import {
  BATCH_OPERATIONS,
  eventBatchFieldsFor,
  noteBatchFieldsFor,
} from "../../../../../core/edit/multiEdit/planVocabulary.ts";
import {
  CLONE_CHANNELS,
  type CloneChannelType,
} from "../../../../../core/edit/multiEdit/parameters.ts";
import type { ChartObjectId } from "../../../../../core/global/chart/identity.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { FieldRows } from "../../../../../design/components/field/FieldRows.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { ColorField } from "../../../../../design/components/input/ColorField.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { reportValidationIssues } from "../../../../../design/patterns/validationFeedback.ts";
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
import { resolveScriptUiText } from "./scriptFallbackText.ts";
import { NoticeEditor } from "./scriptNodeEditorFields.tsx";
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

/** Convert a legacy count-based `StepCondition` into its equivalent boolean expression. */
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
      : "workspace.scripts.studio.node.cloneSingleEvent";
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
    blockArea: "workspace.scripts.studio.node.blockArea",
    batchEdit: "workspace.scripts.studio.node.batchEdit",
    cloneEvents: "workspace.scripts.studio.node.cloneEvents",
    goto: "workspace.scripts.studio.node.goto",
    procedure: "workspace.scripts.studio.node.procedure",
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
  readonly binding: string;
}

const COMMON_COLLECTIONS = (["selection", "chart"] as const).flatMap((scope) =>
  (["lines", "notes", "events"] as const).map((entity) => ({
    scope,
    entity,
    key: `${scope}.${entity}`,
  })),
);

/** Build the fixed array collections offered by the for-each editor. */
function buildForEachPresets(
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
    binding: entity === "lines" ? "line" : entity === "notes" ? "note" : "event",
  }));
  return options;
}

/** Match an authored `forEach` source back to one of the fixed array collections. */
function matchForEachPresetKey(source: StepAssignmentValue): string {
  if (!isRecord(source)) {
    return "";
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
  }
  return "";
}

/** Infer the chart-object family from a batch target expression in the current scope. */
function batchTargetKind(
  target: StepAssignmentValue,
  variableTypes: ReadonlyMap<string, StepValueType>,
  bindings: readonly BindingInfo[],
): "notes" | "events" | undefined {
  const type = inferStepValueType(
    target,
    variableTypes,
    new Map(bindings.map((binding) => [binding.name, binding.object] as const)),
  );
  const entity = type.kind === "array" ? type.element : undefined;
  return entity === "notes" || entity === "events" ? entity : undefined;
}

/** Edit the structured fields shared with the multi-edit inspector. */
function BatchEditStepEditor({
  step,
  readOnly,
  bindings,
  variables,
  variableTypes,
  targetCandidates,
  parameterNames,
  diagnostics,
  onSlotValidityChange,
  onExpressionFocus,
  onChange,
}: {
  step: BatchEditStep;
  readOnly: boolean;
  bindings: readonly BindingInfo[];
  variables: readonly string[];
  variableTypes: ReadonlyMap<string, StepValueType>;
  targetCandidates?: readonly EntityTargetCandidate[];
  parameterNames?: readonly string[];
  diagnostics?: readonly FormattedScriptDiagnostic[];
  onSlotValidityChange?: (slotKey: string, valid: boolean, error?: string | null) => void;
  onExpressionFocus?: (path: ExpressionPath) => void;
  onChange(step: BatchEditStep): void;
}) {
  const { t } = useTranslation();
  const kind = batchTargetKind(step.target, variableTypes, bindings);
  const fields = kind === "events" ? eventBatchFieldsFor({}) : noteBatchFieldsFor({});
  const selectedField = fields.find((entry) => entry.key === step.recipe.field) ?? fields[0];
  const operations = selectedField?.value.operations ?? BATCH_OPERATIONS.map(([key]) => key);
  const updateRecipe = <K extends keyof BatchEditStep["recipe"]>(
    key: K,
    value: BatchEditStep["recipe"][K],
  ) => onChange({ ...step, recipe: { ...step.recipe, [key]: value } });
  return (
    <div className="redux-script-action-form redux-script-batch-editor">
      <FieldRows gap="compact">
        <FieldRow
          layout="inline"
          density="compact"
          label={t("workspace.scripts.studio.batch.target" as never)}
          control={() => (
            <ExpressionComposer
              value={step.target}
              variable={scopeVariable(bindings)}
              bindings={bindings}
              variables={variables}
              variableTypes={variableTypes}
              parameterNames={parameterNames}
              targetCandidates={targetCandidates}
              diagnostics={diagnostics}
              readOnly={readOnly}
              compact
              advanced
              expressionPath={["target"]}
              onValidityChange={(valid, error) => onSlotValidityChange?.("target", valid, error)}
              onFocus={onExpressionFocus}
              onChange={(target) => onChange({ ...step, target })}
            />
          )}
        />
        <FieldRow
          layout="inline"
          density="compact"
          label={t("editorPanels.multiEdit.field" as never)}
          control={(id) => (
            <Select
              id={id}
              value={selectedField?.key ?? step.recipe.field}
              disabled={readOnly}
              onChange={(event) => updateRecipe("field", event.currentTarget.value)}
            >
              {fields.map((field) => (
                <option key={field.key} value={field.key}>
                  {t(field.label as never)}
                </option>
              ))}
            </Select>
          )}
        />
        <FieldRow
          layout="inline"
          density="compact"
          label={t("editorPanels.multiEdit.operation" as never)}
          control={(id) => (
            <Select
              id={id}
              value={step.recipe.operation}
              disabled={readOnly}
              onChange={(event) => updateRecipe("operation", event.currentTarget.value)}
            >
              {BATCH_OPERATIONS.filter(([key]) => operations.includes(key)).map(([key, label]) => (
                <option key={key} value={key}>
                  {t(label as never)}
                </option>
              ))}
            </Select>
          )}
        />
        {(["lower", "upper", "cycle", "disturbance"] as const).map((key) => (
          <FieldRow
            key={key}
            layout="inline"
            density="compact"
            label={t(`editorPanels.multiEdit.distribution.${key}` as never)}
            control={(id) => (
              <Input
                id={id}
                value={step.recipe[key]}
                disabled={readOnly}
                onChange={(event) => updateRecipe(key, event.currentTarget.value)}
              />
            )}
          />
        ))}
        <FieldRow
          layout="inline"
          density="compact"
          label={t("editorPanels.multiEdit.distribution.easingType" as never)}
          control={(id) => (
            <Input
              id={id}
              type="number"
              value={step.recipe.easingType}
              disabled={readOnly}
              onChange={(event) =>
                updateRecipe("easingType", Number(event.currentTarget.value) || 1)
              }
            />
          )}
        />
        {kind === "events" && (
          <>
            <FieldRow
              layout="inline"
              density="compact"
              label={t("workspace.scripts.studio.batch.eventApplicationMode" as never)}
              control={(id) => (
                <Select
                  id={id}
                  value={step.recipe.eventApplicationMode}
                  disabled={readOnly}
                  onChange={(event) =>
                    updateRecipe("eventApplicationMode", event.currentTarget.value)
                  }
                >
                  <option value="per-line">
                    {t("workspace.scripts.studio.batch.perLine" as never)}
                  </option>
                  <option value="global">
                    {t("workspace.scripts.studio.batch.global" as never)}
                  </option>
                </Select>
              )}
            />
            <FieldRow
              layout="inline"
              density="compact"
              label={t("workspace.scripts.studio.batch.eventTypes" as never)}
              control={(id) => (
                <Input
                  id={id}
                  value={step.recipe.eventTypes.join(", ")}
                  disabled={readOnly}
                  onChange={(event) =>
                    updateRecipe(
                      "eventTypes",
                      event.currentTarget.value
                        .split(",")
                        .map((value) => value.trim())
                        .filter(Boolean),
                    )
                  }
                />
              )}
            />
          </>
        )}
      </FieldRows>
    </div>
  );
}

/** Edit clone targets and every per-channel distribution without exposing JSON. */
function CloneEventsStepEditor({
  step,
  readOnly,
  bindings,
  variables,
  variableTypes,
  targetCandidates,
  parameterNames,
  diagnostics,
  onSlotValidityChange,
  onExpressionFocus,
  onChange,
}: {
  step: CloneEventsStep;
  readOnly: boolean;
  bindings: readonly BindingInfo[];
  variables: readonly string[];
  variableTypes: ReadonlyMap<string, StepValueType>;
  targetCandidates?: readonly EntityTargetCandidate[];
  parameterNames?: readonly string[];
  diagnostics?: readonly FormattedScriptDiagnostic[];
  onSlotValidityChange?: (slotKey: string, valid: boolean, error?: string | null) => void;
  onExpressionFocus?: (path: ExpressionPath) => void;
  onChange(step: CloneEventsStep): void;
}) {
  const { t } = useTranslation();
  const updateRecipe = (patch: Partial<CloneEventsStep["recipe"]>) =>
    onChange({ ...step, recipe: { ...step.recipe, ...patch } });
  const channelLabel = (channel: CloneChannelType): string => {
    const key = channel
      .replace("moveXEvents", "x")
      .replace("moveYEvents", "y")
      .replace("rotateEvents", "rotation")
      .replace("alphaEvents", "opacity")
      .replace("speedEvents", "speed")
      .replace("scaleXEvents", "scaleX")
      .replace("scaleYEvents", "scaleY");
    return t(`editorPanels.multiEdit.clone.channel.${key}` as never);
  };
  return (
    <div className="redux-script-action-form redux-script-clone-events-editor">
      <FieldRows gap="compact">
        <FieldRow
          layout="inline"
          density="compact"
          label={t("workspace.scripts.studio.batch.target" as never)}
          control={() => (
            <ExpressionComposer
              value={step.target}
              variable={scopeVariable(bindings)}
              bindings={bindings}
              variables={variables}
              variableTypes={variableTypes}
              parameterNames={parameterNames}
              targetCandidates={targetCandidates}
              diagnostics={diagnostics}
              readOnly={readOnly}
              compact
              advanced
              expressionPath={["target"]}
              onValidityChange={(valid, error) => onSlotValidityChange?.("target", valid, error)}
              onFocus={onExpressionFocus}
              onChange={(target) => onChange({ ...step, target })}
            />
          )}
        />
        <FieldRow
          layout="inline"
          density="compact"
          label={t("editorPanels.multiEdit.clone.targets" as never)}
          control={(id) => (
            <Input
              id={id}
              value={step.recipe.targets}
              disabled={readOnly}
              onChange={(event) => updateRecipe({ targets: event.currentTarget.value })}
            />
          )}
        />
        <FieldRow
          layout="inline"
          density="compact"
          label={t("editorPanels.multiEdit.clone.increment" as never)}
          control={(id) => (
            <Input
              id={id}
              value={step.recipe.increment}
              disabled={readOnly}
              onChange={(event) => updateRecipe({ increment: event.currentTarget.value })}
            />
          )}
        />
        <FieldRow
          layout="inline"
          density="compact"
          label={t("workspace.scripts.studio.cloneEvents.division" as never)}
          control={(id) => (
            <Input
              id={id}
              type="number"
              value={step.recipe.division}
              disabled={readOnly}
              onChange={(event) =>
                updateRecipe({ division: Number(event.currentTarget.value) || 4 })
              }
            />
          )}
        />
        <FieldRow
          layout="inline"
          density="compact"
          label={t("editorPanels.multiEdit.clone.retainSource" as never)}
          control={(id) => (
            <Input
              id={id}
              type="checkbox"
              checked={step.recipe.retainSource}
              disabled={readOnly}
              onChange={(event) => updateRecipe({ retainSource: event.currentTarget.checked })}
            />
          )}
        />
        {CLONE_CHANNELS.map((channel) => {
          const values = step.recipe.channels[channel];
          return (
            <fieldset key={channel} className="redux-script-clone-channel">
              <legend>{channelLabel(channel)}</legend>
              <FieldRows gap="compact">
                {(["lower", "upper", "cycle", "disturbance"] as const).map((key) => (
                  <FieldRow
                    key={key}
                    layout="inline"
                    density="compact"
                    label={t(`editorPanels.multiEdit.distribution.${key}` as never)}
                    control={(id) => (
                      <Input
                        id={id}
                        value={values[key]}
                        disabled={readOnly}
                        onChange={(event) =>
                          onChange({
                            ...step,
                            recipe: {
                              ...step.recipe,
                              channels: {
                                ...step.recipe.channels,
                                [channel]: { ...values, [key]: event.currentTarget.value },
                              },
                            },
                          })
                        }
                      />
                    )}
                  />
                ))}
                <FieldRow
                  layout="inline"
                  density="compact"
                  label={t("editorPanels.multiEdit.distribution.easingType" as never)}
                  control={(id) => (
                    <Input
                      id={id}
                      type="number"
                      value={values.easingType}
                      disabled={readOnly}
                      onChange={(event) =>
                        onChange({
                          ...step,
                          recipe: {
                            ...step.recipe,
                            channels: {
                              ...step.recipe.channels,
                              [channel]: {
                                ...values,
                                easingType: Number(event.currentTarget.value) || 1,
                              },
                            },
                          },
                        })
                      }
                    />
                  )}
                />
              </FieldRows>
            </fieldset>
          );
        })}
      </FieldRows>
    </div>
  );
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
  procedureChoices = [],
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
  procedureChoices?: readonly { readonly id: string; readonly name: string }[];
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
  // A read-only card exposes the current values without allowing local edits.
  const readOnly = locked;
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
  const forEachPresets = useMemo(() => buildForEachPresets(t), [t]);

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
  }, [draft, syncInvalidFormulaState]);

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
  const loopCollection = draft.op === "forEach" ? matchForEachPresetKey(draft.source) : "";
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
  const formIncomplete =
    invalidReference ||
    draftScopeInvalid ||
    draftCompilerInvalid ||
    draftHasEmptyExpression ||
    hasInvalidFormula ||
    slotFormulaErrors.size > 0;
  const applyDisabled = locked || formIncomplete;
  const activeStepDiagnostics = validationDetails?.diagnostics ?? (isDirty ? [] : stepDiagnostics);
  const titleKey = editorTitleKey(draft, isNew);
  const headerTitle =
    titleKey === "workspace.scripts.studio.node.blockArea"
      ? resolveScriptUiText(tRaw, titleKey, "Noise area", "噪域")
      : tRaw(titleKey);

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
              <NoticeEditor
                step={draft}
                readOnly={readOnly}
                bindings={bindings}
                variables={variables}
                parameterNames={parameterNames}
                onChange={setDraft}
              />
            )}
            {draft.op === "batchEdit" && (
              <BatchEditStepEditor
                step={draft}
                readOnly={readOnly}
                bindings={bindings}
                variables={variables}
                variableTypes={variableTypes}
                targetCandidates={targetCandidates}
                parameterNames={parameterNames}
                diagnostics={activeStepDiagnostics}
                onSlotValidityChange={handleSlotValidityChange}
                onExpressionFocus={onExpressionFocus}
                onChange={setDraft}
              />
            )}
            {draft.op === "cloneEvents" && (
              <CloneEventsStepEditor
                step={draft}
                readOnly={readOnly}
                bindings={bindings}
                variables={variables}
                variableTypes={variableTypes}
                targetCandidates={targetCandidates}
                parameterNames={parameterNames}
                diagnostics={activeStepDiagnostics}
                onSlotValidityChange={handleSlotValidityChange}
                onExpressionFocus={onExpressionFocus}
                onChange={setDraft}
              />
            )}
            {draft.op === "if" && (
              <div className="redux-script-action-form">
                <div className="redux-script-form-field">
                  <span className="redux-script-form-label">
                    {t("workspace.scripts.studio.conditionTest")}
                  </span>
                  <ExpressionComposer
                    value={draft.when ?? conditionToExpression(draft.condition)}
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
                    compactTextMode="formula"
                    advanced
                    expressionPath={["when"]}
                    onValidityChange={(valid, error) =>
                      handleSlotValidityChange("when", valid, error)
                    }
                    onFocus={onExpressionFocus}
                    onChange={(when) => setDraft({ ...draft, when })}
                  />
                </div>
                <FieldRow
                  layout="inline"
                  density="compact"
                  className="redux-script-if-else-toggle"
                  label={t("workspace.scripts.studio.editor.enableElse" as never)}
                  disabled={readOnly}
                  control={(id) => (
                    <Input
                      id={id}
                      type="checkbox"
                      checked={draft.else !== undefined}
                      disabled={readOnly}
                      onChange={(event) => {
                        if (event.currentTarget.checked) {
                          setDraft({ ...draft, else: draft.else ?? [] });
                          return;
                        }
                        const next = { ...draft };
                        delete next.else;
                        setDraft(next);
                      }}
                    />
                  )}
                />
              </div>
            )}
            {draft.op === "goto" && (
              <div className="redux-script-action-form">
                <FieldRow
                  layout="inline"
                  density="compact"
                  label={t("workspace.scripts.studio.goto.target" as never)}
                  control={(id) => (
                    <Select
                      id={id}
                      value={draft.target}
                      disabled={readOnly}
                      onChange={(event) =>
                        setDraft({ ...draft, target: event.currentTarget.value })
                      }
                    >
                      {!procedureChoices.some((choice) => choice.id === draft.target) && (
                        <option value={draft.target}>
                          {draft.target || t("workspace.scripts.studio.goto.noTarget" as never)}
                        </option>
                      )}
                      {procedureChoices.map((choice) => (
                        <option key={choice.id} value={choice.id}>
                          {choice.name}
                        </option>
                      ))}
                    </Select>
                  )}
                />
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
                <div className="redux-script-form-field redux-script-for-each-source">
                  <span className="redux-script-form-label">
                    {t("workspace.scripts.studio.forEachInCollection")}
                  </span>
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
                          setDraft({ ...draft, source: option.source, binding: option.binding });
                        }
                      }}
                    >
                      {loopCollection === "" && (
                        <option value="">
                          {t("workspace.scripts.studio.editor.forEachUnsupported")}
                        </option>
                      )}
                      {forEachPresets.map(({ key, label }) => (
                        <option key={key} value={key}>
                          {label}
                        </option>
                      ))}
                    </Select>
                  </div>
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
              disabled={locked}
              data-validation-state={formIncomplete ? "incomplete" : undefined}
              onClick={(event) => {
                if (applyDisabled) {
                  const invalidControls = Array.from(
                    cardRef.current?.querySelectorAll<HTMLElement>("[aria-invalid='true']") ?? [],
                  );
                  reportValidationIssues(
                    event.currentTarget,
                    blockingMessages.map((message, index) => ({
                      control: invalidControls[index] ?? invalidControls[0] ?? null,
                      message,
                    })),
                  );
                  return;
                }
                onApply(draft);
              }}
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
