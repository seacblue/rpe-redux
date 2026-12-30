/**
 * Step editor dispatcher and movement/selection/timing/group forms for PR-4
 * declarative chart primitives.
 *
 * Delegates shared controls to `scriptChartPrimitiveFields.tsx` and marker /
 * shader forms to `scriptChartPrimitiveEffects.tsx`. Mounted inside
 * `StepEditorSurface` in `scriptNodeEditors.tsx`.
 */

import type { FormattedScriptDiagnostic } from "../../../../../core/scripts/compiler/diagnosticMessages.ts";
import type { EntityTargetCandidate } from "../../../../../core/scripts/compiler/entityTargets.ts";
import type {
  BlockAreaStep,
  CloneStep,
  ExtensionScriptStep,
  LineGroupStep,
  MarkerStep,
  MoveStep,
  SelectStep,
  SetBpmStep,
  ShaderEffectStep,
  StepValueType,
  SwitchLineStep,
} from "../../../../../core/scripts/steps.ts";
import { EVENT_TRACKS } from "../../../../../core/global/chart/chart.ts";
import type { ChartObjectId } from "../../../../../core/global/chart/identity.ts";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import type {
  BindingInfo,
  EntityTargetCandidatesByEntity,
  ExpressionPath,
  Variable,
} from "./scriptEditorTypes.ts";
import { BlockAreaEditor } from "./scriptBlockAreaEditor.tsx";
import { MarkerEditor, ShaderEffectEditor } from "./scriptChartPrimitiveEffects.tsx";
import {
  clearPrimitiveSlots,
  defaultLineTarget,
  defaultSelectionTarget,
  entityCandidatesOf,
  lineCandidatesOf,
  omitStepKey,
  PrimitiveBindingInput,
  PrimitiveExpressionSlot,
  PrimitiveFxField,
  PrimitiveSelectField,
  type ChartPrimitiveEditorContext,
} from "./scriptChartPrimitiveFields.tsx";

/** Every PR-4 declarative chart-primitive step handled by this module. */
export type ChartPrimitiveStep =
  | MoveStep
  | CloneStep
  | SelectStep
  | SwitchLineStep
  | SetBpmStep
  | LineGroupStep
  | MarkerStep
  | ShaderEffectStep
  | BlockAreaStep;

const CHART_PRIMITIVE_OPS = new Set<string>([
  "move",
  "clone",
  "setSelection",
  "switchLine",
  "setBpm",
  "timing",
  "lineGroup",
  "marker",
  "shaderEvent",
  "effect",
  "blockArea",
]);

/** Return whether `step` belongs to the PR-4 chart-primitive family. */
export function isChartPrimitiveStep(step: ExtensionScriptStep): step is ChartPrimitiveStep {
  return CHART_PRIMITIVE_OPS.has(step.op);
}

function MoveOrCloneEditor({
  step,
  context,
  onChange,
}: {
  readonly step: MoveStep | CloneStep;
  readonly context: ChartPrimitiveEditorContext;
  readonly onChange: (next: MoveStep | CloneStep) => void;
}) {
  const { t, tRaw } = useTranslation();
  const lineCandidates = lineCandidatesOf(context);
  const objectCandidates = entityCandidatesOf(context, step.object);
  const objectVar: Variable = step.object === "events" ? "event" : "note";
  const allowNoLine =
    step.op === "clone" ||
    (step.object === "events" && (step.eventType !== undefined || step.layer !== undefined));
  const lineMode: "lineIndex" | "lineId" | "none" =
    step.lineId !== undefined
      ? "lineId"
      : step.lineIndex !== undefined
        ? "lineIndex"
        : allowNoLine
          ? "none"
          : "lineIndex";

  const withFallbackDestination = (next: MoveStep | CloneStep): MoveStep | CloneStep =>
    next.op === "move" &&
    next.lineId === undefined &&
    next.lineIndex === undefined &&
    (next.object === "notes" || (next.eventType === undefined && next.layer === undefined))
      ? { ...next, lineIndex: 0 }
      : next;

  const lineModeOptions = [
    {
      value: "lineIndex" as const,
      label: t("workspace.scripts.studio.editor.primitive.lineByIndex"),
    },
    { value: "lineId" as const, label: t("workspace.scripts.studio.editor.primitive.lineById") },
    ...(allowNoLine
      ? [
          {
            value: "none" as const,
            label: t("workspace.scripts.studio.editor.primitive.keepOriginal"),
          },
        ]
      : []),
  ];

  const eventTypeStatic =
    step.eventType === undefined ||
    (typeof step.eventType === "string" &&
      (EVENT_TRACKS as readonly string[]).includes(step.eventType));
  const layerStatic =
    step.layer === undefined ||
    step.layer === 0 ||
    step.layer === 1 ||
    step.layer === 2 ||
    step.layer === 3 ||
    step.layer === "extended";

  return (
    <div className="redux-script-action-form">
      <PrimitiveSelectField
        label={t("workspace.scripts.studio.editor.objectType")}
        value={step.object}
        readOnly={context.readOnly}
        options={[
          { value: "notes", label: t("workspace.scripts.studio.entity.notes") },
          { value: "events", label: t("workspace.scripts.studio.entity.events") },
        ]}
        onChange={(nextObject) => {
          if (nextObject === step.object) {
            return;
          }
          if (nextObject === "notes") {
            clearPrimitiveSlots(context, ["eventType", "layer"]);
            onChange(
              withFallbackDestination({
                ...omitStepKey(omitStepKey(step, "eventType"), "layer"),
                object: "notes",
              }),
            );
            return;
          }
          onChange({ ...step, object: "events" });
        }}
      />

      <PrimitiveExpressionSlot
        label={t("workspace.scripts.studio.editor.primitive.targetObject")}
        value={step.id}
        slotKey="id"
        variable={objectVar}
        targetCandidates={objectCandidates}
        context={context}
        onChange={(id) => onChange({ ...step, id })}
      />

      <PrimitiveSelectField
        label={t("workspace.scripts.studio.editor.primitive.lineTargetMode")}
        value={lineMode}
        readOnly={context.readOnly}
        options={lineModeOptions}
        onChange={(nextMode) => {
          const rest = omitStepKey(omitStepKey(step, "lineId"), "lineIndex");
          if (nextMode === "lineIndex") {
            clearPrimitiveSlots(context, ["lineId"]);
            onChange({ ...rest, lineIndex: step.lineIndex ?? 0 });
          } else if (nextMode === "lineId") {
            clearPrimitiveSlots(context, ["lineIndex"]);
            onChange({ ...rest, lineId: step.lineId ?? defaultLineTarget(lineCandidates) });
          } else {
            clearPrimitiveSlots(context, ["lineId", "lineIndex"]);
            onChange(withFallbackDestination(rest));
          }
        }}
      />

      {lineMode === "lineIndex" && (
        <PrimitiveExpressionSlot
          label={t("workspace.scripts.studio.editor.primitive.lineIndex")}
          value={step.lineIndex ?? 0}
          slotKey="lineIndex"
          variable={objectVar}
          expectedType="number"
          targetCandidates={lineCandidates}
          context={context}
          onChange={(lineIndex) => onChange({ ...step, lineIndex })}
        />
      )}

      {lineMode === "lineId" && (
        <PrimitiveExpressionSlot
          label={t("workspace.scripts.studio.editor.lineId")}
          value={step.lineId ?? defaultLineTarget(lineCandidates)}
          slotKey="lineId"
          variable={objectVar}
          targetCandidates={lineCandidates}
          context={context}
          onChange={(lineId) => onChange({ ...step, lineId })}
        />
      )}

      {step.object === "events" && (
        <>
          <PrimitiveFxField
            label={t("workspace.scripts.studio.editor.eventType")}
            value={step.eventType ?? "moveXEvents"}
            fallbackValue="moveXEvents"
            isStatic={eventTypeStatic}
            slotKey="eventType"
            variable={objectVar}
            expectedType="string"
            targetCandidates={objectCandidates}
            context={context}
            onChange={(eventType) => onChange({ ...step, eventType })}
            renderStatic={() => (
              <Select
                value={typeof step.eventType === "string" ? step.eventType : ""}
                disabled={context.readOnly}
                aria-label={t("workspace.scripts.studio.editor.eventType")}
                onChange={(event) => {
                  const next = event.currentTarget.value;
                  onChange(
                    next === ""
                      ? withFallbackDestination(omitStepKey(step, "eventType"))
                      : { ...step, eventType: next },
                  );
                }}
              >
                <option value="">
                  {t("workspace.scripts.studio.editor.primitive.keepOriginal")}
                </option>
                {EVENT_TRACKS.map((track) => (
                  <option value={track} key={track}>
                    {tRaw(`workspace.scripts.studio.editor.eventTrack.${track}`)}
                  </option>
                ))}
              </Select>
            )}
          />

          <PrimitiveFxField
            label={t("workspace.scripts.studio.editor.layer")}
            value={step.layer ?? 0}
            fallbackValue={0}
            isStatic={layerStatic}
            slotKey="layer"
            variable={objectVar}
            expectedType="any"
            targetCandidates={objectCandidates}
            context={context}
            onChange={(layer) => onChange({ ...step, layer })}
            renderStatic={() => (
              <Select
                value={step.layer === undefined ? "" : String(step.layer)}
                disabled={context.readOnly}
                aria-label={t("workspace.scripts.studio.editor.layer")}
                onChange={(event) => {
                  const raw = event.currentTarget.value;
                  onChange(
                    raw === ""
                      ? withFallbackDestination(omitStepKey(step, "layer"))
                      : { ...step, layer: raw === "extended" ? "extended" : Number(raw) },
                  );
                }}
              >
                <option value="">
                  {t("workspace.scripts.studio.editor.primitive.keepOriginal")}
                </option>
                <option value="0">0</option>
                <option value="1">1</option>
                <option value="2">2</option>
                <option value="3">3</option>
                <option value="extended">extended</option>
              </Select>
            )}
          />
        </>
      )}

      {step.op === "clone" && (
        <PrimitiveBindingInput
          value={step.as}
          readOnly={context.readOnly}
          onChange={(as) => {
            const rest = omitStepKey(step, "as");
            onChange(as === undefined ? rest : { ...rest, as });
          }}
        />
      )}
    </div>
  );
}

function SetSelectionEditor({
  step,
  context,
  onChange,
}: {
  readonly step: SelectStep;
  readonly context: ChartPrimitiveEditorContext;
  readonly onChange: (next: SelectStep) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="redux-script-action-form">
      <PrimitiveSelectField
        label={t("workspace.scripts.studio.editor.primitive.selectionMode")}
        value={step.mode}
        readOnly={context.readOnly}
        options={[
          { value: "set", label: t("workspace.scripts.studio.editor.primitive.selectionMode.set") },
          { value: "add", label: t("workspace.scripts.studio.editor.primitive.selectionMode.add") },
          {
            value: "remove",
            label: t("workspace.scripts.studio.editor.primitive.selectionMode.remove"),
          },
          {
            value: "clear",
            label: t("workspace.scripts.studio.editor.primitive.selectionMode.clear"),
          },
        ]}
        onChange={(mode) => {
          if (mode === "clear") {
            clearPrimitiveSlots(context, ["target"]);
            onChange({ ...omitStepKey(step, "target"), mode });
            return;
          }
          onChange({ ...step, mode, target: step.target ?? defaultSelectionTarget(step.object) });
        }}
      />

      <PrimitiveSelectField
        label={t("workspace.scripts.studio.editor.objectType")}
        value={step.object ?? ""}
        readOnly={context.readOnly}
        options={[
          { value: "", label: t("workspace.scripts.studio.editor.primitive.anyObject") },
          { value: "notes", label: t("workspace.scripts.studio.entity.notes") },
          { value: "events", label: t("workspace.scripts.studio.entity.events") },
          { value: "lines", label: t("workspace.scripts.studio.entity.lines") },
        ]}
        onChange={(raw) => {
          const rest = omitStepKey(step, "object");
          onChange(raw === "" ? rest : { ...rest, object: raw });
        }}
      />

      {step.mode !== "clear" && (
        <PrimitiveExpressionSlot
          label={t("workspace.scripts.studio.editor.primitive.targetExpression")}
          value={step.target ?? defaultSelectionTarget(step.object)}
          slotKey="target"
          variable={step.object === "lines" ? "line" : step.object === "events" ? "event" : "note"}
          targetCandidates={entityCandidatesOf(context, step.object)}
          context={context}
          onChange={(target) => onChange({ ...step, target })}
        />
      )}
    </div>
  );
}

function SetBpmEditor({
  step,
  context,
  onChange,
}: {
  readonly step: SetBpmStep;
  readonly context: ChartPrimitiveEditorContext;
  readonly onChange: (next: SetBpmStep) => void;
}) {
  const { t } = useTranslation();
  const action = step.action ?? "set";
  return (
    <div className="redux-script-action-form">
      <PrimitiveSelectField
        label={t("workspace.scripts.studio.editor.primitive.action")}
        value={action}
        readOnly={context.readOnly}
        options={[
          { value: "set", label: t("workspace.scripts.studio.editor.primitive.bpmAction.set") },
          { value: "add", label: t("workspace.scripts.studio.editor.primitive.bpmAction.add") },
          {
            value: "update",
            label: t("workspace.scripts.studio.editor.primitive.bpmAction.update"),
          },
          {
            value: "remove",
            label: t("workspace.scripts.studio.editor.primitive.bpmAction.remove"),
          },
        ]}
        onChange={(nextAction) => {
          if (nextAction === "remove") {
            clearPrimitiveSlots(context, ["bpm"]);
            onChange({ ...omitStepKey(step, "bpm"), action: nextAction });
            return;
          }
          onChange({ ...step, action: nextAction, bpm: step.bpm ?? 120 });
        }}
      />

      <PrimitiveExpressionSlot
        label={t("workspace.scripts.studio.editor.startTime")}
        value={step.startTime}
        slotKey="startTime"
        expectedType="beat"
        context={context}
        onChange={(startTime) => onChange({ ...step, startTime })}
      />

      {action !== "remove" && (
        <PrimitiveExpressionSlot
          label={t("workspace.scripts.studio.editor.primitive.bpm")}
          value={step.bpm ?? 120}
          slotKey="bpm"
          expectedType="number"
          context={context}
          onChange={(bpm) => onChange({ ...step, bpm })}
        />
      )}
    </div>
  );
}

function LineGroupEditor({
  step,
  context,
  onChange,
}: {
  readonly step: LineGroupStep;
  readonly context: ChartPrimitiveEditorContext;
  readonly onChange: (next: LineGroupStep) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="redux-script-action-form">
      <PrimitiveSelectField
        label={t("workspace.scripts.studio.editor.primitive.action")}
        value={step.action}
        readOnly={context.readOnly}
        options={[
          {
            value: "create",
            label: t("workspace.scripts.studio.editor.primitive.lineGroupAction.create"),
          },
          {
            value: "assign",
            label: t("workspace.scripts.studio.editor.primitive.lineGroupAction.assign"),
          },
          {
            value: "createAndAssign",
            label: t("workspace.scripts.studio.editor.primitive.lineGroupAction.createAndAssign"),
          },
        ]}
        onChange={(nextAction) => {
          if (nextAction === "create") {
            clearPrimitiveSlots(context, ["lines"]);
            onChange({ ...omitStepKey(step, "lines"), action: nextAction });
            return;
          }
          onChange({
            ...step,
            action: nextAction,
            lines: step.lines ?? { kind: "member", receiver: { kind: "selection" }, name: "lines" },
          });
        }}
      />

      <PrimitiveExpressionSlot
        label={t("workspace.scripts.studio.editor.primitive.groupName")}
        value={step.group}
        slotKey="group"
        variable="line"
        expectedType={step.action === "assign" ? "any" : "string"}
        context={context}
        onChange={(group) => onChange({ ...step, group })}
      />

      {step.action !== "create" && (
        <PrimitiveExpressionSlot
          label={t("workspace.scripts.studio.editor.primitive.targetLines")}
          value={step.lines ?? { kind: "member", receiver: { kind: "selection" }, name: "lines" }}
          slotKey="lines"
          variable="line"
          expectedType="array"
          targetCandidates={lineCandidatesOf(context)}
          context={context}
          onChange={(lines) => onChange({ ...step, lines })}
        />
      )}
    </div>
  );
}

/** Render the embedded form editor for any PR-4 declarative chart-primitive step. */
export function ChartPrimitiveStepEditor({
  step,
  readOnly,
  bindings = [],
  variables = [],
  variableTypes = new Map(),
  validObjectIds,
  parameterNames = [],
  targetCandidates = [],
  targetCandidatesByEntity,
  diagnostics = [],
  onSlotValidityChange,
  onExpressionFocus,
  onChange,
}: {
  readonly step: ChartPrimitiveStep;
  readonly readOnly: boolean;
  readonly bindings?: readonly BindingInfo[];
  readonly variables?: readonly string[];
  readonly variableTypes?: ReadonlyMap<string, StepValueType>;
  readonly validObjectIds?: ReadonlySet<ChartObjectId>;
  readonly parameterNames?: readonly string[];
  readonly targetCandidates?: readonly EntityTargetCandidate[];
  readonly targetCandidatesByEntity?: EntityTargetCandidatesByEntity;
  readonly diagnostics?: readonly FormattedScriptDiagnostic[];
  readonly onSlotValidityChange?: (slotKey: string, valid: boolean, error?: string | null) => void;
  readonly onExpressionFocus?: (path: ExpressionPath) => void;
  readonly onChange: (step: ChartPrimitiveStep) => void;
}) {
  const { t } = useTranslation();
  const context: ChartPrimitiveEditorContext = {
    readOnly,
    bindings,
    variables,
    variableTypes,
    validObjectIds,
    parameterNames,
    targetCandidates,
    targetCandidatesByEntity,
    diagnostics,
    onSlotValidityChange,
    onExpressionFocus,
  };

  switch (step.op) {
    case "move":
    case "clone":
      return <MoveOrCloneEditor step={step} context={context} onChange={onChange} />;
    case "setSelection":
      return <SetSelectionEditor step={step} context={context} onChange={onChange} />;
    case "switchLine":
      return (
        <div className="redux-script-action-form">
          <PrimitiveExpressionSlot
            label={t("workspace.scripts.studio.editor.primitive.targetLine")}
            value={step.target}
            slotKey="target"
            variable="line"
            targetCandidates={lineCandidatesOf(context)}
            context={context}
            onChange={(target) => onChange({ ...step, target })}
          />
        </div>
      );
    case "setBpm":
    case "timing":
      return <SetBpmEditor step={step} context={context} onChange={onChange} />;
    case "lineGroup":
      return <LineGroupEditor step={step} context={context} onChange={onChange} />;
    case "marker":
      return <MarkerEditor step={step} context={context} onChange={onChange} />;
    case "shaderEvent":
    case "effect":
      return <ShaderEffectEditor step={step} context={context} onChange={onChange} />;
    case "blockArea":
      return <BlockAreaEditor step={step} context={context} onChange={onChange} />;
  }
}
