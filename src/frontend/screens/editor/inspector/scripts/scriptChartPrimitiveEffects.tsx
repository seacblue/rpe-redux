/**
 * Form editors for root timeline `marker`, `shaderEvent`, and `effect` steps.
 *
 * Uses shared controls from `scriptChartPrimitiveFields.tsx` and guarantees that
 * `create`, `update`, and `delete` mode transitions maintain compiler-valid
 * required fields.
 */

import type { MarkerStep, ShaderEffectStep } from "../../../../../core/scripts/steps.ts";
import { ColorField } from "../../../../../design/components/input/ColorField.tsx";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import { colorHex } from "./scriptFlowNodes.tsx";
import { fallbackLabel } from "../../../../../design/patterns/fallbackLabel.ts";
import {
  clearPrimitiveSlots,
  lineCandidatesOf,
  omitStepKey,
  OptionalPrimitiveExpressionSlot,
  PrimitiveBindingInput,
  PrimitiveExpressionSlot,
  PrimitiveFxField,
  PrimitiveSelectField,
  type ChartPrimitiveEditorContext,
} from "./scriptChartPrimitiveFields.tsx";

/** Edit a `marker` step (`create`, `update`, or `delete`). */
export function MarkerEditor({
  step,
  context,
  onChange,
}: {
  readonly step: MarkerStep;
  readonly context: ChartPrimitiveEditorContext;
  readonly onChange: (next: MarkerStep) => void;
}) {
  const { t } = useTranslation();
  const updateFieldCount =
    Number(step.beat !== undefined) +
    Number(step.name !== undefined) +
    Number(step.color !== undefined);
  const staticColor = step.color === undefined ? null : colorHex(step.color);

  const handleActionChange = (nextAction: MarkerStep["action"]) => {
    if (nextAction === step.action) {
      return;
    }
    if (nextAction === "create") {
      clearPrimitiveSlots(context, ["id"]);
      onChange({
        op: "marker",
        action: "create",
        beat: step.beat ?? [0, 0, 1],
        name: step.name ?? "Section",
        ...(step.color === undefined ? {} : { color: step.color }),
        ...(step.id === undefined ? {} : { id: step.id }),
        ...(step.as === undefined ? {} : { as: step.as }),
      });
      return;
    }
    if (nextAction === "delete") {
      clearPrimitiveSlots(context, ["beat", "name", "color"]);
      onChange({ op: "marker", action: "delete", id: step.id ?? "" });
      return;
    }
    onChange({
      op: "marker",
      action: "update",
      id: step.id ?? "",
      ...(updateFieldCount > 0
        ? {
            ...(step.beat === undefined ? {} : { beat: step.beat }),
            ...(step.name === undefined ? {} : { name: step.name }),
            ...(step.color === undefined ? {} : { color: step.color }),
          }
        : { name: "Section" }),
    });
  };

  return (
    <div className="redux-script-action-form">
      <PrimitiveSelectField
        label={t("workspace.scripts.studio.editor.primitive.action")}
        value={step.action}
        readOnly={context.readOnly}
        options={[
          {
            value: "create",
            label: t("workspace.scripts.studio.editor.primitive.crudAction.create"),
          },
          {
            value: "update",
            label: t("workspace.scripts.studio.editor.primitive.crudAction.update"),
          },
          {
            value: "delete",
            label: t("workspace.scripts.studio.editor.primitive.crudAction.delete"),
          },
        ]}
        onChange={handleActionChange}
      />

      <OptionalPrimitiveExpressionSlot
        label={t("workspace.scripts.studio.editor.primitive.markerId")}
        value={step.id}
        defaultValue={step.action === "create" ? "marker-1" : ""}
        required={step.action !== "create"}
        slotKey="id"
        expectedType="string"
        context={context}
        onChange={(id) => onChange({ ...step, id })}
        onClear={() => onChange(omitStepKey(step, "id"))}
      />

      {step.action !== "delete" && (
        <>
          <OptionalPrimitiveExpressionSlot
            label={t("workspace.scripts.studio.editor.primitive.beat")}
            value={step.beat}
            defaultValue={[0, 0, 1]}
            required={step.action === "create"}
            slotKey="beat"
            expectedType="beat"
            context={context}
            onChange={(beat) => onChange({ ...step, beat })}
            onClear={() => onChange(omitStepKey(step, "beat"))}
            clearDisabled={step.action === "update" && updateFieldCount <= 1}
          />

          <OptionalPrimitiveExpressionSlot
            label={t("workspace.scripts.studio.editor.primitive.markerLabel")}
            value={step.name}
            defaultValue="Section"
            required={step.action === "create"}
            slotKey="name"
            expectedType="string"
            context={context}
            onChange={(name) => onChange({ ...step, name })}
            onClear={() => onChange(omitStepKey(step, "name"))}
            clearDisabled={step.action === "update" && updateFieldCount <= 1}
          />

          {step.color === undefined ? (
            <OptionalPrimitiveExpressionSlot
              label={t("workspace.scripts.studio.editor.color")}
              value={undefined}
              defaultValue="#FFFFFF"
              required={false}
              slotKey="color"
              expectedType="color"
              context={context}
              onChange={(color) => onChange({ ...step, color })}
              onClear={() => onChange(omitStepKey(step, "color"))}
            />
          ) : (
            <PrimitiveFxField
              label={t("workspace.scripts.studio.editor.color")}
              value={step.color}
              fallbackValue="#FFFFFF"
              isStatic={staticColor !== null}
              slotKey="color"
              expectedType="color"
              context={context}
              onChange={(color) => onChange({ ...step, color })}
              onClear={() => onChange(omitStepKey(step, "color"))}
              clearDisabled={step.action === "update" && updateFieldCount <= 1}
              renderStatic={() => (
                <ColorField
                  value={staticColor ?? "#FFFFFF"}
                  disabled={context.readOnly}
                  tipDescription={t("workspace.scripts.studio.expression.color")}
                  onChange={(color) => onChange({ ...step, color: color.toUpperCase() })}
                />
              )}
            />
          )}
        </>
      )}

      {step.action === "create" && (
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

/** Edit a `shaderEvent` or `effect` step (`create`, `update`, or `delete`). */
export function ShaderEffectEditor({
  step,
  context,
  onChange,
}: {
  readonly step: ShaderEffectStep;
  readonly context: ChartPrimitiveEditorContext;
  readonly onChange: (next: ShaderEffectStep) => void;
}) {
  const { t } = useTranslation();
  const lineCandidates = lineCandidatesOf(context);
  const defaultShader = step.op === "effect" ? "glitch" : "chromatic";
  const updateFieldCount =
    Number(step.shader !== undefined) +
    Number(step.line !== undefined) +
    Number(step.startTime !== undefined) +
    Number(step.endTime !== undefined) +
    Number(step.global !== undefined) +
    Number(step.order !== undefined) +
    Number((step.vars?.length ?? 0) > 0);
  const globalIsStatic = step.global === undefined || typeof step.global === "boolean";

  const handleActionChange = (nextAction: ShaderEffectStep["action"]) => {
    if (nextAction === step.action) {
      return;
    }
    if (nextAction === "create") {
      clearPrimitiveSlots(context, ["id"]);
      onChange({
        op: step.op,
        action: "create",
        shader: step.shader ?? defaultShader,
        line: step.line ?? 0,
        startTime: step.startTime ?? [0, 0, 1],
        endTime: step.endTime ?? [4, 0, 1],
        ...(step.global === undefined ? {} : { global: step.global }),
        ...(step.order === undefined ? {} : { order: step.order }),
        ...(step.vars === undefined ? {} : { vars: step.vars }),
        ...(step.as === undefined ? {} : { as: step.as }),
      });
      return;
    }
    if (nextAction === "delete") {
      clearPrimitiveSlots(context, ["shader", "line", "startTime", "endTime", "global", "order"]);
      onChange({ op: step.op, action: "delete", id: step.id ?? "" });
      return;
    }
    onChange({
      op: step.op,
      action: "update",
      id: step.id ?? "",
      ...(updateFieldCount > 0
        ? {
            ...(step.shader === undefined ? {} : { shader: step.shader }),
            ...(step.line === undefined ? {} : { line: step.line }),
            ...(step.startTime === undefined ? {} : { startTime: step.startTime }),
            ...(step.endTime === undefined ? {} : { endTime: step.endTime }),
            ...(step.global === undefined ? {} : { global: step.global }),
            ...(step.order === undefined ? {} : { order: step.order }),
            ...(step.vars === undefined ? {} : { vars: step.vars }),
          }
        : { shader: defaultShader }),
    });
  };

  return (
    <div className="redux-script-action-form">
      <PrimitiveSelectField
        label={t("workspace.scripts.studio.editor.primitive.action")}
        value={step.action}
        readOnly={context.readOnly}
        options={[
          {
            value: "create",
            label: t("workspace.scripts.studio.editor.primitive.crudAction.create"),
          },
          {
            value: "update",
            label: t("workspace.scripts.studio.editor.primitive.crudAction.update"),
          },
          {
            value: "delete",
            label: t("workspace.scripts.studio.editor.primitive.crudAction.delete"),
          },
        ]}
        onChange={handleActionChange}
      />

      {step.action !== "create" && (
        <PrimitiveExpressionSlot
          label={t("workspace.scripts.studio.editor.primitive.effectId")}
          value={step.id ?? ""}
          slotKey="id"
          expectedType="string"
          context={context}
          onChange={(id) => onChange({ ...step, id })}
        />
      )}

      {step.action !== "delete" && (
        <>
          <OptionalPrimitiveExpressionSlot
            label={t("workspace.scripts.studio.editor.primitive.shaderName")}
            value={step.shader}
            defaultValue={defaultShader}
            required={step.action === "create"}
            slotKey="shader"
            expectedType="string"
            context={context}
            onChange={(shader) => onChange({ ...step, shader })}
            onClear={() => onChange(omitStepKey(step, "shader"))}
            clearDisabled={step.action === "update" && updateFieldCount <= 1}
          />

          <OptionalPrimitiveExpressionSlot
            label={t("workspace.scripts.studio.editor.primitive.targetLine")}
            value={step.line}
            defaultValue={0}
            required={false}
            slotKey="line"
            variable="line"
            targetCandidates={lineCandidates}
            context={context}
            onChange={(line) => onChange({ ...step, line })}
            onClear={() => onChange(omitStepKey(step, "line"))}
            clearDisabled={step.action === "update" && updateFieldCount <= 1}
          />

          <OptionalPrimitiveExpressionSlot
            label={t("workspace.scripts.studio.editor.startTime")}
            value={step.startTime}
            defaultValue={[0, 0, 1]}
            required={step.action === "create"}
            slotKey="startTime"
            expectedType="beat"
            context={context}
            onChange={(startTime) => onChange({ ...step, startTime })}
            onClear={() => onChange(omitStepKey(step, "startTime"))}
            clearDisabled={step.action === "update" && updateFieldCount <= 1}
          />

          <OptionalPrimitiveExpressionSlot
            label={t("workspace.scripts.studio.editor.endTime")}
            value={step.endTime}
            defaultValue={[4, 0, 1]}
            required={step.action === "create"}
            slotKey="endTime"
            expectedType="beat"
            context={context}
            onChange={(endTime) => onChange({ ...step, endTime })}
            onClear={() => onChange(omitStepKey(step, "endTime"))}
            clearDisabled={step.action === "update" && updateFieldCount <= 1}
          />

          <PrimitiveFxField
            label={t("workspace.scripts.studio.editor.primitive.globalScope")}
            value={step.global ?? false}
            fallbackValue={false}
            isStatic={globalIsStatic}
            slotKey="global"
            variable="line"
            expectedType="boolean"
            targetCandidates={lineCandidates}
            context={context}
            onChange={(global) => onChange({ ...step, global })}
            renderStatic={() => (
              <Select
                value={step.global === undefined ? "" : step.global ? "true" : "false"}
                disabled={context.readOnly}
                aria-label={t("workspace.scripts.studio.editor.primitive.globalScope")}
                onChange={(event) => {
                  const raw = event.currentTarget.value;
                  onChange(
                    raw === "" ? omitStepKey(step, "global") : { ...step, global: raw === "true" },
                  );
                }}
              >
                <option value="">
                  {fallbackLabel(t("workspace.scripts.studio.editor.primitive.unspecified"))}
                </option>
                <option value="true">{t("workspace.scripts.studio.editor.booleanTrue")}</option>
                <option value="false">{t("workspace.scripts.studio.editor.booleanFalse")}</option>
              </Select>
            )}
          />

          <OptionalPrimitiveExpressionSlot
            label={t("workspace.scripts.studio.editor.primitive.renderOrder")}
            value={step.order}
            defaultValue={0}
            required={false}
            slotKey="order"
            expectedType="number"
            context={context}
            onChange={(order) => onChange({ ...step, order })}
            onClear={() => onChange(omitStepKey(step, "order"))}
            clearDisabled={step.action === "update" && updateFieldCount <= 1}
          />
        </>
      )}

      {step.action === "create" && (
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
