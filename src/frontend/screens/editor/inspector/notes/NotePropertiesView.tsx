/**
 * Renders the note property controls and owns only their drafts.
 *
 * Typing stays local, and leaving a field or submitting the form commits through
 * the descriptor's own apply callback; the view never derives a chart edit.
 */
import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent, type Ref } from "react";
import { numericWheel } from "../../../../../design/controls/numericWheel.ts";
import { InspectorEmpty } from "../InspectorEmpty.tsx";
import { ExtensionFieldLabel } from "../ExtensionFieldLabel.tsx";
import { BeatField } from "../beat/BeatField.tsx";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { FieldRows } from "../../../../../design/components/field/FieldRows.tsx";
import { ColorField } from "../../../../../design/components/input/ColorField.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { useEditorRuntimeValue } from "../../workspace/runtime/composition/EditorRuntime.tsx";
import { useEditingFeature } from "../../../settings/editingCapabilities.ts";
import { useSetting } from "../../../settings/useSetting.ts";
import { values } from "../../../../../core/state/values.ts";
import { formatFixedNumber } from "../../../../../core/utils/numbers.ts";
import {
  NOTE_POSITION_X_OUTER_STEP_SETTING,
  NOTE_POSITION_X_STEP_SETTING,
} from "../../../../../core/settings/stepperSettings.ts";
import type { NotePropertyField } from "./model.ts";

interface ControlProps {
  field: NotePropertyField;
  liveValue: string | null;
}

/** Format a note position for display without changing its stored precision. */
function displayPositionValue(value: string): string {
  const number = Number(value);
  return value.trim() && Number.isFinite(number) ? formatFixedNumber(number) : value;
}

/** Copy a complete note position using the same rounded text shown by the field. */
function copyRoundedPosition(event: ClipboardEvent<HTMLInputElement>): void {
  const number = Number(event.currentTarget.value);
  if (!Number.isFinite(number)) {
    return;
  }
  event.preventDefault();
  event.clipboardData.setData("text/plain", formatFixedNumber(number));
}

/** Renders one note property control by descriptor kind. */
function PropertyControlView({ field, liveValue }: ControlProps) {
  const input = useRef<HTMLInputElement | HTMLSelectElement>(null);
  const focusValue = useRef<string | null>(null);
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(field.value);
  const configuredPositionStep = useSetting<string>(NOTE_POSITION_X_STEP_SETTING, "5");
  const parsedPositionStep = Number(configuredPositionStep);
  const positionStep =
    Number.isFinite(parsedPositionStep) && parsedPositionStep > 0
      ? parsedPositionStep
      : (field.step ?? 1);
  const configuredPositionOuterStep = useSetting<string>(NOTE_POSITION_X_OUTER_STEP_SETTING, "100");
  const parsedPositionOuterStep = Number(configuredPositionOuterStep);
  const positionOuterStep =
    Number.isFinite(parsedPositionOuterStep) && parsedPositionOuterStep > 0
      ? parsedPositionOuterStep
      : positionStep * 10;
  const preservesDraft = field.preservesDraft;
  useEffect(() => {
    const element = input.current;
    if (!element || element instanceof HTMLSelectElement || field.kind === "select") {
      return;
    }
    if (field.kind === "number") {
      numericWheel(element, field.step ?? 1, undefined, () => field.apply?.(element));
    } else if (field.kind === "duration") {
      numericWheel(element, 1, (direction) => {
        const next = field.wheel?.(direction);
        if (next !== null && next !== undefined) {
          setDraft(next);
        }
      });
    }
  }, [field]);

  // A beat is three parts, not text: the control commits the exact triple the
  // owner accepts, and moving it is exact in that triple.
  if (field.kind === "beat" && field.beat && field.applyBeat) {
    return (
      <FieldRow
        layout="inline"
        density="compact"
        htmlFor={`note-field-${field.key}`}
        label={<ExtensionFieldLabel label={field.label} owner={field.sourceOwner} />}
        control={
          <BeatField
            id={`note-field-${field.key}`}
            value={field.beat}
            onCommit={(beat) => field.applyBeat?.(beat)}
            onNudge={field.nudge}
            accepts={field.accepts}
            preservePartsOnBlur
            commitOnEnter={false}
            commitScope="notes"
            disabled={field.disabled}
            dataField={field.key}
            onFocusChange={
              preservesDraft
                ? (isFocused) => (isFocused ? field.focus?.() : field.blur?.())
                : undefined
            }
          />
        }
      />
    );
  }

  if (field.kind === "color") {
    return (
      <FieldRow
        layout="inline"
        density="compact"
        htmlFor={`note-field-${field.key}`}
        idPrefix={`note-field-${field.key}`}
        label={<ExtensionFieldLabel label={field.label} owner={field.sourceOwner} />}
        description={field.tipDescription}
        control={
          <ColorField
            id={`note-field-${field.key}`}
            value={field.value || "#ffffff"}
            disabled={field.disabled}
            describedBy={field.tipDescription ? `note-field-${field.key}-description` : undefined}
            onChange={(value) => field.apply?.({ value })}
          />
        }
      />
    );
  }

  if (field.kind === "boolean") {
    return (
      <FieldRow
        layout="inline"
        density="compact"
        htmlFor={`note-field-${field.key}`}
        label={<ExtensionFieldLabel label={field.label} owner={field.sourceOwner} />}
        control={
          <Input
            id={`note-field-${field.key}`}
            type="checkbox"
            checked={field.value === "1"}
            disabled={field.disabled}
            data-inspector-field={field.key}
            onChange={(event) => field.apply?.({ value: event.currentTarget.checked ? "1" : "0" })}
          />
        }
      />
    );
  }

  const positionField = field.key === "positionX";
  const step = positionField ? positionStep : (field.step ?? 1);
  const appliesOnInput = positionField;
  const controlledValue = positionField || field.kind === "duration";
  const inputProps = {
    ref: input as Ref<HTMLInputElement>,
    id: `note-field-${field.key}`,
    ...(positionField
      ? { value: focused ? draft : displayPositionValue(liveValue ?? field.value) }
      : controlledValue
        ? { value: draft }
        : { defaultValue: field.value }),
    min: field.min,
    max: field.max,
    disabled: field.disabled,
    "aria-describedby": field.tipDescription ? `note-field-${field.key}-description` : undefined,
    placeholder: field.placeholder,
    "data-inspector-field": field.key,
    "data-redux-wheel": "custom" as const,
    onInput: (event: FormEvent<HTMLInputElement>) => {
      if (controlledValue) {
        setDraft(event.currentTarget.value);
      }
      if (appliesOnInput && event.currentTarget.value.trim()) {
        field.apply?.(event.currentTarget);
      }
    },
    onCopy: positionField ? copyRoundedPosition : undefined,
    onFocus: () => {
      focusValue.current = input.current?.value ?? null;
      setFocused(true);
      if (preservesDraft) {
        field.focus?.();
      }
    },
    onBlur: () => {
      const control = input.current;
      if (control instanceof HTMLInputElement && control.value !== focusValue.current) {
        field.apply?.(control);
        if (field.kind === "duration") {
          setDraft(control.value);
        }
      }
      focusValue.current = null;
      setFocused(false);
      if (preservesDraft) {
        field.blur?.();
      }
    },
  };

  return (
    <FieldRow
      layout="inline"
      density="compact"
      htmlFor={`note-field-${field.key}`}
      idPrefix={`note-field-${field.key}`}
      label={<ExtensionFieldLabel label={field.label} owner={field.sourceOwner} />}
      description={field.tipDescription}
      control={
        field.kind === "select" ? (
          <Select
            ref={input as Ref<HTMLSelectElement>}
            id={`note-field-${field.key}`}
            data-inspector-field={field.key}
            data-select-tone={field.selectTone}
            defaultValue={field.value}
            onChange={(event) => field.apply?.(event.currentTarget)}
            onFocus={preservesDraft ? field.focus : undefined}
            onBlur={preservesDraft ? field.blur : undefined}
          >
            {field.options?.map(([value, label]) => (
              <option
                value={value}
                key={value}
                data-select-tone={value === field.value ? field.selectTone : undefined}
              >
                {label}
              </option>
            ))}
          </Select>
        ) : (
          <Input
            {...inputProps}
            ref={input as Ref<HTMLInputElement>}
            type={field.kind === "text" ? "text" : "number"}
            step={field.kind === "number" ? step : undefined}
            stepper={
              positionField
                ? {
                    decrease: step,
                    increase: step,
                    decreaseOuter: positionOuterStep,
                    increaseOuter: positionOuterStep,
                    min: 0.01,
                    max: 1000,
                    onStepChange: (_direction, slot, next) => {
                      values.byId.set(
                        slot === "outer"
                          ? NOTE_POSITION_X_OUTER_STEP_SETTING
                          : NOTE_POSITION_X_STEP_SETTING,
                        String(next),
                      );
                    },
                  }
                : undefined
            }
          />
        )
      }
    />
  );
}

/** Renders the visible note property fields or the empty hint. */
export function NotePropertiesView({
  fields,
  empty,
  emptyHint,
}: {
  fields: NotePropertyField[];
  empty: boolean;
  emptyHint: string;
}) {
  const livePosition = useEditorRuntimeValue((runtime) => runtime.ui.notes.livePosition, null);
  const fakeNotesEnabled = useEditingFeature("fakeNotes");
  const noteSpeedEnabled = useEditingFeature("noteSpeed");
  const noteSizeEnabled = useEditingFeature("noteSize");
  const noteAlphaEnabled = useEditingFeature("noteAlpha");
  const noteYOffsetEnabled = useEditingFeature("noteYOffset");
  const noteVisibleTimeEnabled = useEditingFeature("noteVisibleTime");
  const noteColorEnabled = useEditingFeature("noteColor");
  const noteHitSoundEnabled = useEditingFeature("noteHitSound");
  const optionalFields: Record<string, boolean> = {
    speed: noteSpeedEnabled,
    size: noteSizeEnabled,
    alpha: noteAlphaEnabled,
    yOffset: noteYOffsetEnabled,
    visibleTime: noteVisibleTimeEnabled,
    color: noteColorEnabled,
    hitSound: noteHitSoundEnabled,
  };
  // Hiding the capability must not trap a chart that already authors the value:
  // a non-default value is the reason its control is still rendered.
  const visibleFields = fields.filter((field) => {
    if (field.key === "isFake") {
      return fakeNotesEnabled || field.present === true || field.value === "1";
    }
    const enabled = optionalFields[field.key];
    return enabled === undefined || enabled || field.present === true;
  });
  return empty ? (
    <InspectorEmpty>{emptyHint}</InspectorEmpty>
  ) : (
    <FieldRows>
      {visibleFields.map((field) => (
        <PropertyControlView
          field={field}
          key={field.key}
          liveValue={field.key === "positionX" ? livePosition : null}
        />
      ))}
    </FieldRows>
  );
}
