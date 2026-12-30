/**
 * Form editor for native noise-area (`op: "blockArea"`) declarative script steps.
 *
 * Supports `create`, `update`, `delete`, `addInterval`, and `setEvents` while
 * reusing shared controls from `scriptChartPrimitiveFields.tsx`.
 */

import { BLOCK_AREA_EVENT_TRACKS } from "../../../../../core/global/chart/noise/blockArea.ts";
import type { BlockAreaStep, StepSchemaField } from "../../../../../core/scripts/steps.ts";
import { EASING_TYPE_NAMES } from "../../../../../core/utils/easing.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import { fieldPathPart } from "./scriptExpressionEditorModel.ts";
import { resolveScriptUiText } from "./scriptFallbackText.ts";
import {
  clearPrimitiveSlots,
  omitStepKey,
  OptionalPrimitiveExpressionSlot,
  PrimitiveBindingInput,
  PrimitiveExpressionSlot,
  PrimitiveFxField,
  PrimitiveSelectField,
  type ChartPrimitiveEditorContext,
} from "./scriptChartPrimitiveFields.tsx";

const BLOCK_AREA_FIELD_SUGGESTIONS: readonly string[] = [
  "Name",
  "width",
  "height",
  "centerX",
  "centerY",
  "color",
  "isInvert",
  "appearTime",
  "disappearTime",
  "fromLine",
  "sampleDivision",
  "followRotation",
];

const BLOCK_AREA_MERGE_MODES = ["append", "replaceRange", "replaceTrack"] as const;

/** Editable key/value field list used by `blockArea` create and update steps. */
function BlockAreaFieldsEditor({
  fields,
  context,
  onChange,
}: {
  readonly fields: readonly StepSchemaField[];
  readonly context: ChartPrimitiveEditorContext;
  readonly onChange: (next: readonly StepSchemaField[]) => void;
}) {
  const { t, tRaw, language } = useTranslation();
  const updateField = (index: number, patch: Partial<StepSchemaField>) => {
    onChange(
      fields.map((entry, entryIndex) => (entryIndex === index ? { ...entry, ...patch } : entry)),
    );
  };
  return (
    <div className="redux-script-form-field">
      <span className="redux-script-form-label">
        {resolveScriptUiText(
          tRaw,
          "workspace.scripts.studio.blockArea.fields",
          "Area fields",
          "噪域属性",
          undefined,
          language,
        )}
      </span>
      <div className="redux-script-node-field-group">
        {fields.map((entry, index) => (
          <div className="redux-script-schema-value-slot" key={`ba-field-${index}`}>
            <Input
              value={entry.field}
              disabled={context.readOnly}
              translate="no"
              spellCheck={false}
              placeholder={
                BLOCK_AREA_FIELD_SUGGESTIONS[index % BLOCK_AREA_FIELD_SUGGESTIONS.length]
              }
              aria-label={`${resolveScriptUiText(
                tRaw,
                "workspace.scripts.studio.blockArea.fieldName",
                "Field name",
                "字段名",
                undefined,
                language,
              )} ${index + 1}`}
              onChange={(event) => updateField(index, { field: event.currentTarget.value })}
            />
            <PrimitiveExpressionSlot
              label={entry.field || `#${index + 1}`}
              value={entry.value as never}
              slotKey={fieldPathPart(index)}
              variable="line"
              expectedType={
                entry.field === "isInvert" || entry.field === "followRotation"
                  ? "boolean"
                  : entry.field === "appearTime" || entry.field === "disappearTime"
                    ? "beat"
                    : entry.field === "color"
                      ? "color"
                      : entry.field === "Name" || entry.field === "name"
                        ? "string"
                        : "any"
              }
              context={context}
              onChange={(value) => updateField(index, { value: value as StepSchemaField["value"] })}
            />
            <IconButton
              icon="trash"
              size="small"
              variant="plain"
              disabled={context.readOnly}
              label={t("workspace.scripts.studio.editor.removeField")}
              onClick={() => onChange(fields.filter((_, entryIndex) => entryIndex !== index))}
            />
          </div>
        ))}
        <div className="redux-script-schema-add-row">
          <Button
            type="button"
            size="sm"
            variant="outlined"
            disabled={context.readOnly}
            onClick={() => onChange([...fields, { field: "Name", value: "" }])}
          >
            <Icon name="plus" size={14} />
            <span>
              {resolveScriptUiText(
                tRaw,
                "workspace.scripts.studio.blockArea.addField",
                "Add field",
                "添加属性",
                undefined,
                language,
              )}
            </span>
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Edit a native noise-area (`blockArea`) step across all five actions. */
export function BlockAreaEditor({
  step,
  context,
  onChange,
}: {
  readonly step: BlockAreaStep;
  readonly context: ChartPrimitiveEditorContext;
  readonly onChange: (next: BlockAreaStep) => void;
}) {
  const { t, tRaw, language } = useTranslation();
  const actionOptions: readonly {
    readonly value: BlockAreaStep["action"];
    readonly label: string;
  }[] = [
    {
      value: "create",
      label: resolveScriptUiText(
        tRaw,
        "workspace.scripts.studio.blockArea.action.create",
        "Create",
        "创建",
        undefined,
        language,
      ),
    },
    {
      value: "update",
      label: resolveScriptUiText(
        tRaw,
        "workspace.scripts.studio.blockArea.action.update",
        "Update",
        "修改",
        undefined,
        language,
      ),
    },
    {
      value: "delete",
      label: resolveScriptUiText(
        tRaw,
        "workspace.scripts.studio.blockArea.action.delete",
        "Delete",
        "删除",
        undefined,
        language,
      ),
    },
    {
      value: "addInterval",
      label: resolveScriptUiText(
        tRaw,
        "workspace.scripts.studio.blockArea.action.addInterval",
        "Add interval",
        "添加区间",
        undefined,
        language,
      ),
    },
    {
      value: "setEvents",
      label: resolveScriptUiText(
        tRaw,
        "workspace.scripts.studio.blockArea.action.setEvents",
        "Set events",
        "写入事件",
        undefined,
        language,
      ),
    },
  ];

  const handleActionChange = (nextAction: BlockAreaStep["action"]) => {
    if (nextAction === step.action) {
      return;
    }
    clearPrimitiveSlots(context, [
      "target",
      "startTime",
      "endTime",
      "readyFlash",
      "readyFlashBeats",
      "replace",
      "track",
      "mode",
      "startValue",
      "endValue",
      "easingType",
    ]);
    switch (nextAction) {
      case "create":
        onChange({
          op: "blockArea",
          action: "create",
          fields:
            step.fields && step.fields.length > 0
              ? step.fields
              : [
                  { field: "Name", value: "Noise Area" },
                  { field: "width", value: 300 },
                  { field: "height", value: 300 },
                ],
          ...(step.as === undefined ? {} : { as: step.as }),
        });
        return;
      case "update":
        onChange({
          op: "blockArea",
          action: "update",
          target: step.target ?? 0,
          fields:
            step.fields && step.fields.length > 0
              ? step.fields
              : [{ field: "Name", value: "Noise Area" }],
        });
        return;
      case "delete":
        onChange({
          op: "blockArea",
          action: "delete",
          target: step.target ?? 0,
        });
        return;
      case "addInterval":
        onChange({
          op: "blockArea",
          action: "addInterval",
          target: step.target ?? 0,
          startTime: step.startTime ?? [0, 0, 1],
          endTime: step.endTime ?? [4, 0, 1],
        });
        return;
      case "setEvents":
        onChange({
          op: "blockArea",
          action: "setEvents",
          target: step.target ?? 0,
          track: step.track ?? "scaleXEvents",
          mode: step.mode ?? "replaceRange",
          startTime: step.startTime ?? [0, 0, 1],
          endTime: step.endTime ?? [4, 0, 1],
          startValue: step.startValue ?? 1,
          endValue: step.endValue ?? 1,
          easingType: step.easingType ?? 1,
        });
        return;
    }
  };

  const trackStatic =
    step.track === undefined ||
    (typeof step.track === "string" &&
      (BLOCK_AREA_EVENT_TRACKS as readonly string[]).includes(step.track));
  const modeStatic =
    step.mode === undefined ||
    (typeof step.mode === "string" &&
      (BLOCK_AREA_MERGE_MODES as readonly string[]).includes(step.mode));
  const easingStatic =
    step.easingType === undefined ||
    (typeof step.easingType === "number" &&
      Number.isInteger(step.easingType) &&
      step.easingType >= 1 &&
      step.easingType <= EASING_TYPE_NAMES.length);
  const replaceStatic = step.replace === undefined || typeof step.replace === "boolean";

  return (
    <div className="redux-script-action-form">
      <PrimitiveSelectField
        label={t("workspace.scripts.studio.editor.primitive.action")}
        value={step.action}
        readOnly={context.readOnly}
        options={actionOptions}
        onChange={handleActionChange}
      />

      {step.action !== "create" && (
        <PrimitiveExpressionSlot
          label={resolveScriptUiText(
            tRaw,
            "workspace.scripts.studio.blockArea.target",
            "Target noise area",
            "目标噪域",
            undefined,
            language,
          )}
          value={step.target ?? 0}
          slotKey="target"
          variable="line"
          expectedType="any"
          context={context}
          onChange={(target) => onChange({ ...step, target })}
        />
      )}

      {(step.action === "create" || step.action === "update") && (
        <BlockAreaFieldsEditor
          fields={step.fields ?? []}
          context={context}
          onChange={(fields) => onChange({ ...step, fields })}
        />
      )}

      {step.action === "create" && (
        <>
          <OptionalPrimitiveExpressionSlot
            label={t("workspace.scripts.studio.editor.startTime")}
            value={step.startTime}
            defaultValue={[0, 0, 1]}
            required={false}
            slotKey="startTime"
            expectedType="beat"
            context={context}
            onChange={(startTime) => onChange({ ...step, startTime })}
            onClear={() => onChange(omitStepKey(step, "startTime"))}
          />
          <OptionalPrimitiveExpressionSlot
            label={t("workspace.scripts.studio.editor.endTime")}
            value={step.endTime}
            defaultValue={[4, 0, 1]}
            required={false}
            slotKey="endTime"
            expectedType="beat"
            context={context}
            onChange={(endTime) => onChange({ ...step, endTime })}
            onClear={() => onChange(omitStepKey(step, "endTime"))}
          />
          <PrimitiveBindingInput
            value={step.as}
            readOnly={context.readOnly}
            onChange={(as) => {
              const rest = omitStepKey(step, "as");
              onChange(as === undefined ? rest : { ...rest, as });
            }}
          />
        </>
      )}

      {step.action === "addInterval" && (
        <>
          <PrimitiveExpressionSlot
            label={t("workspace.scripts.studio.editor.startTime")}
            value={step.startTime ?? [0, 0, 1]}
            slotKey="startTime"
            expectedType="beat"
            context={context}
            onChange={(startTime) => onChange({ ...step, startTime })}
          />
          <PrimitiveExpressionSlot
            label={t("workspace.scripts.studio.editor.endTime")}
            value={step.endTime ?? [4, 0, 1]}
            slotKey="endTime"
            expectedType="beat"
            context={context}
            onChange={(endTime) => onChange({ ...step, endTime })}
          />
          <OptionalPrimitiveExpressionSlot
            label={resolveScriptUiText(
              tRaw,
              "workspace.scripts.studio.blockArea.readyFlashBeats",
              "Ready flash (beats)",
              "预闪（拍）",
              undefined,
              language,
            )}
            value={step.readyFlashBeats}
            defaultValue={0.25}
            required={false}
            slotKey="readyFlashBeats"
            expectedType="number"
            context={context}
            onChange={(readyFlashBeats) => onChange({ ...step, readyFlashBeats })}
            onClear={() => onChange(omitStepKey(step, "readyFlashBeats"))}
          />
          <OptionalPrimitiveExpressionSlot
            label={resolveScriptUiText(
              tRaw,
              "workspace.scripts.studio.blockArea.readyFlashSeconds",
              "Ready flash (seconds)",
              "预闪（秒）",
              undefined,
              language,
            )}
            value={step.readyFlash}
            defaultValue={0.5}
            required={false}
            slotKey="readyFlash"
            expectedType="any"
            context={context}
            onChange={(readyFlash) => onChange({ ...step, readyFlash })}
            onClear={() => onChange(omitStepKey(step, "readyFlash"))}
          />
          <PrimitiveFxField
            label={resolveScriptUiText(
              tRaw,
              "workspace.scripts.studio.blockArea.replaceIntervals",
              "Replace existing intervals",
              "替换现有区间",
              undefined,
              language,
            )}
            value={step.replace ?? false}
            fallbackValue={false}
            isStatic={replaceStatic}
            slotKey="replace"
            expectedType="boolean"
            context={context}
            onChange={(replace) => onChange({ ...step, replace })}
            renderStatic={() => (
              <Select
                value={step.replace === undefined ? "" : step.replace ? "true" : "false"}
                disabled={context.readOnly}
                aria-label={resolveScriptUiText(
                  tRaw,
                  "workspace.scripts.studio.blockArea.replaceIntervals",
                  "Replace existing intervals",
                  "替换现有区间",
                  undefined,
                  language,
                )}
                onChange={(event) => {
                  const raw = event.currentTarget.value;
                  onChange(
                    raw === ""
                      ? omitStepKey(step, "replace")
                      : { ...step, replace: raw === "true" },
                  );
                }}
              >
                <option value="">
                  {t("workspace.scripts.studio.editor.primitive.unspecified")}
                </option>
                <option value="true">{t("workspace.scripts.studio.editor.booleanTrue")}</option>
                <option value="false">{t("workspace.scripts.studio.editor.booleanFalse")}</option>
              </Select>
            )}
          />
        </>
      )}

      {step.action === "setEvents" && (
        <>
          <PrimitiveFxField
            label={resolveScriptUiText(
              tRaw,
              "workspace.scripts.studio.blockArea.track",
              "Event track",
              "事件轨道",
              undefined,
              language,
            )}
            value={step.track ?? "scaleXEvents"}
            fallbackValue="scaleXEvents"
            isStatic={trackStatic}
            slotKey="track"
            expectedType="string"
            context={context}
            onChange={(track) => onChange({ ...step, track })}
            renderStatic={() => (
              <Select
                value={typeof step.track === "string" ? step.track : "scaleXEvents"}
                disabled={context.readOnly}
                aria-label={resolveScriptUiText(
                  tRaw,
                  "workspace.scripts.studio.blockArea.track",
                  "Event track",
                  "事件轨道",
                  undefined,
                  language,
                )}
                onChange={(event) => onChange({ ...step, track: event.currentTarget.value })}
              >
                {BLOCK_AREA_EVENT_TRACKS.map((track) => (
                  <option key={track} value={track}>
                    {track}
                  </option>
                ))}
              </Select>
            )}
          />
          <PrimitiveFxField
            label={resolveScriptUiText(
              tRaw,
              "workspace.scripts.studio.blockArea.mergeMode",
              "Merge mode",
              "写入模式",
              undefined,
              language,
            )}
            value={step.mode ?? "replaceRange"}
            fallbackValue="replaceRange"
            isStatic={modeStatic}
            slotKey="mode"
            expectedType="string"
            context={context}
            onChange={(mode) => onChange({ ...step, mode })}
            renderStatic={() => (
              <Select
                value={typeof step.mode === "string" ? step.mode : "replaceRange"}
                disabled={context.readOnly}
                aria-label={resolveScriptUiText(
                  tRaw,
                  "workspace.scripts.studio.blockArea.mergeMode",
                  "Merge mode",
                  "写入模式",
                  undefined,
                  language,
                )}
                onChange={(event) => onChange({ ...step, mode: event.currentTarget.value })}
              >
                {BLOCK_AREA_MERGE_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {resolveScriptUiText(
                      tRaw,
                      `workspace.scripts.studio.blockArea.mode.${mode}`,
                      mode === "append"
                        ? "Append"
                        : mode === "replaceRange"
                          ? "Replace range"
                          : "Replace track",
                      mode === "append"
                        ? "追加"
                        : mode === "replaceRange"
                          ? "替换区间"
                          : "替换整轨",
                      undefined,
                      language,
                    )}
                  </option>
                ))}
              </Select>
            )}
          />
          <PrimitiveExpressionSlot
            label={t("workspace.scripts.studio.editor.startTime")}
            value={step.startTime ?? [0, 0, 1]}
            slotKey="startTime"
            expectedType="beat"
            context={context}
            onChange={(startTime) => onChange({ ...step, startTime })}
          />
          <PrimitiveExpressionSlot
            label={t("workspace.scripts.studio.editor.endTime")}
            value={step.endTime ?? [4, 0, 1]}
            slotKey="endTime"
            expectedType="beat"
            context={context}
            onChange={(endTime) => onChange({ ...step, endTime })}
          />
          <PrimitiveExpressionSlot
            label={resolveScriptUiText(
              tRaw,
              "workspace.scripts.studio.blockArea.startValue",
              "Start value",
              "起始值",
              undefined,
              language,
            )}
            value={step.startValue ?? 1}
            slotKey="startValue"
            expectedType="number"
            context={context}
            onChange={(startValue) => onChange({ ...step, startValue })}
          />
          <PrimitiveExpressionSlot
            label={resolveScriptUiText(
              tRaw,
              "workspace.scripts.studio.blockArea.endValue",
              "End value",
              "结束值",
              undefined,
              language,
            )}
            value={step.endValue ?? 1}
            slotKey="endValue"
            expectedType="number"
            context={context}
            onChange={(endValue) => onChange({ ...step, endValue })}
          />
          <PrimitiveFxField
            label={resolveScriptUiText(
              tRaw,
              "workspace.scripts.studio.blockArea.easingType",
              "Easing",
              "缓动",
              undefined,
              language,
            )}
            value={step.easingType ?? 1}
            fallbackValue={1}
            isStatic={easingStatic}
            slotKey="easingType"
            expectedType="number"
            context={context}
            onChange={(easingType) => onChange({ ...step, easingType })}
            renderStatic={() => (
              <Select
                value={typeof step.easingType === "number" ? String(step.easingType) : "1"}
                disabled={context.readOnly}
                aria-label={resolveScriptUiText(
                  tRaw,
                  "workspace.scripts.studio.blockArea.easingType",
                  "Easing",
                  "缓动",
                  undefined,
                  language,
                )}
                onChange={(event) =>
                  onChange({ ...step, easingType: Number(event.currentTarget.value) })
                }
              >
                {EASING_TYPE_NAMES.map((name, index) => (
                  <option key={name} value={String(index + 1)}>
                    {`${index + 1} · ${name}`}
                  </option>
                ))}
              </Select>
            )}
          />
        </>
      )}
    </div>
  );
}
