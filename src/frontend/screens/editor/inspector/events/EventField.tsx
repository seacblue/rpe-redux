/** Owns one editable event field: its draft value, its commit, and its value formatting. */
import {
  useCallback,
  useEffect,
  useRef,
  type ClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { BeatField } from "../beat/BeatField.tsx";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import {
  formatBeat,
  compareBeats,
  type Beat,
} from "../../../../../core/global/chart/timing/beat.ts";
import {
  eventFieldBounds,
  eventFieldNativeStep,
  normalizeEventNumber,
  parseEventArray,
  steppedEventValue,
  type FieldKey,
  type ValueKind,
} from "./eventFieldModel.ts";
import {
  transformEvents,
  assertMultiEventSelectionStructure,
} from "../../../../../core/edit/events/eventEdits.ts";
import {
  captureSelection,
  type EventCaptureEntry,
  type SelectionSnapshot,
} from "../../../../../core/edit/selection/snapshot.ts";
import { eventListAt } from "../../../../../core/edit/events/eventTracks.ts";
import {
  commitSelectionEdit,
  editCapturedSelection,
} from "../../../../../core/edit/selection/edits.ts";
import type { JudgeLineEvent } from "../../../../../core/global/chart/chart.ts";
import type { EditorSession } from "../../../../../core/edit/session/session.ts";
import { numericWheel } from "../../../../../design/controls/numericWheel.ts";
import { writeInputValue } from "../../../../../design/controls/nativeValue.ts";
import { EVENT_WHEEL_STEPS } from "../../../../../core/global/chart/editing/noteEditing.ts";
import { judgeLineTraits } from "../../../../../core/global/chart/line/lineTraits.ts";
import { t } from "../../../../../i18n/index.ts";
import { formatFixedNumber } from "../../../../../core/utils/numbers.ts";
import { useSetting } from "../../../settings/useSetting.ts";
import { values } from "../../../../../core/state/values.ts";
import {
  eventOuterStepSettingKey,
  eventStepSettingKey,
} from "../../../../../core/settings/stepperSettings.ts";

const draftSelections = new WeakMap<EditorSession, SelectionSnapshot>();

/** Remember the event objects targeted by an event Inspector draft. */
function captureEventDraftSelection(session: EditorSession): void {
  const snapshot = captureSelection(session);
  if (snapshot.events.length) {
    draftSelections.set(session, snapshot);
  }
}

/** Drop the event draft target after its final scoped commit has run. */
export function clearEventDraftSelection(session: EditorSession): void {
  draftSelections.delete(session);
}

/** Rebase a saved event draft target onto the session's latest chart. */
function currentDraftSelection(session: EditorSession): SelectionSnapshot | null {
  const saved = draftSelections.get(session);
  if (!saved) {
    return null;
  }
  const events = saved.events
    .map((entry) => {
      const event = eventListAt(session, entry.lineIndex, entry.type)[entry.index];
      return event ? { ...entry, event } : null;
    })
    .filter((entry): entry is EventCaptureEntry => Boolean(entry));
  return events.length ? { ...saved, chart: session.chart, events } : null;
}

interface EventFieldProps {
  session: EditorSession;
  eventType: string;
  event: JudgeLineEvent;
  field: FieldKey;
  title: string;
  kind: ValueKind;
  reportError: (error: unknown) => void;
  refresh: () => void;
  setLiveEventEdit: (active: boolean) => void;
  /** Exact move by one grid division; `null` when the move was refused. */
  onNudge: (value: Beat, direction: number) => Beat | null;
  disabled?: boolean;
}

/** Formats one event field for its input. */
export function displayValue(event: JudgeLineEvent, key: FieldKey): string {
  if (key === "startTime" || key === "endTime") {
    return formatBeat(event[key]);
  }
  const raw = event[key];
  if (Array.isArray(raw)) {
    return raw.join(", ");
  }
  if ((key === "start" || key === "end") && typeof raw === "number") {
    return formatFixedNumber(raw);
  }
  return String(raw ?? (key === "easingRight" ? 1 : 0));
}

/** Copy a complete numeric event value using the same rounded text shown by the field. */
function copyRoundedEventValue(event: ClipboardEvent<HTMLInputElement>): void {
  const number = Number(event.currentTarget.value);
  if (!Number.isFinite(number)) {
    return;
  }
  event.preventDefault();
  event.clipboardData.setData("text/plain", formatFixedNumber(number));
}

/** Applies one transform through the multi-line or single-line edit path. */
export function applyEventTransform(
  session: EditorSession,
  label: string,
  transform: (event: JudgeLineEvent, type: string) => JudgeLineEvent,
  draftSelection?: SelectionSnapshot | null,
): void {
  if (draftSelection) {
    const result = editCapturedSelection(draftSelection, { event: transform });
    if (result.chart !== session.chart) {
      // Keep the user's current selection state. The timeline may have cleared
      // it before the Inspector close lifecycle gets a chance to flush.
      session.commitChart(label, result.chart, session.selectionState(), {}, { normalized: true });
    }
    return;
  }
  if (session.multiLineActive && session.multiLineMode === "events") {
    const result = editCapturedSelection(captureSelection(session), { event: transform });
    assertMultiEventSelectionStructure(result.chart, result.eventLayer, result.multiEventSelection);
    commitSelectionEdit(session, result, label, {}, { skipValidation: true });
  } else {
    transformEvents(session, label, transform);
  }
}

/** Edits one selected-event field and commits it through the session. */
export function EventField({
  session,
  eventType,
  event,
  field,
  title,
  kind,
  reportError,
  refresh,
  setLiveEventEdit,
  onNudge,
  disabled = false,
}: EventFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const focusValue = useRef<string | null>(null);
  const noiseSize =
    judgeLineTraits(session.line).isNoise &&
    (eventType === "scaleXEvents" || eventType === "scaleYEvents");
  const fallbackStep =
    field === "easingLeft" || field === "easingRight"
      ? 0.05
      : field === "linkgroup"
        ? 1
        : (session.eventWheelSteps?.[eventType] ??
          (noiseSize ? 5 : (EVENT_WHEEL_STEPS[eventType] ?? 1)));
  const stepSettingKey = field === "linkgroup" ? undefined : eventStepSettingKey(eventType);
  const outerStepSettingKey =
    field === "linkgroup" ? undefined : eventOuterStepSettingKey(eventType);
  const configuredStepText = useSetting<string>(stepSettingKey ?? "", String(fallbackStep));
  const configuredStep = Number(configuredStepText);
  const step =
    Number.isFinite(configuredStep) && configuredStep > 0 ? configuredStep : fallbackStep;
  const configuredOuterStepText = useSetting<string>(outerStepSettingKey ?? "", String(step * 10));
  const configuredOuterStep = Number(configuredOuterStepText);
  const outerStep =
    Number.isFinite(configuredOuterStep) && configuredOuterStep > 0
      ? configuredOuterStep
      : step * 10;
  const usesStepper = kind === "number" && field !== "linkgroup";

  /** Parses the input by field kind and writes it through the event transform. */
  const update = useCallback(
    (inputValue: string, quiet: boolean) => {
      try {
        let value: number | number[] | string;
        if (kind === "array") {
          const values = parseEventArray(inputValue);
          if (!values) {
            throw new Error(t("editorPanels.inspector.event.colorInvalid"));
          }
          value = values;
        } else if (kind === "number") {
          const parsed = Number(inputValue);
          if (!inputValue.trim() || !Number.isFinite(parsed)) {
            return;
          }
          value = normalizeEventNumber(field, parsed);
        } else {
          value = inputValue;
        }
        applyEventTransform(
          session,
          t("editorPanels.inspector.event.modify", { field: title }),
          (current) => ({
            ...current,
            [field]: value,
            ...(current.inst && (field === "start" || field === "end")
              ? { start: value, end: structuredClone(value) }
              : {}),
          }),
        );
      } catch (error) {
        if (!quiet) {
          reportError(error);
        }
      }
    },
    [field, kind, reportError, session, title],
  );
  const updateRef = useRef(update);

  useEffect(() => {
    updateRef.current = update;
  }, [update]);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) {
      return;
    }
    if (kind === "number") {
      return numericWheel(input, step, undefined, () => updateRef.current(input.value, false));
    }
  }, [kind, step]);

  // The field stays mounted while the inspector republishes, so an external
  // change (another field, undo, or a curve edit) has to reach the DOM here.
  // A focused box keeps its draft: the author is still typing into it.
  useEffect(() => {
    const input = inputRef.current;
    if (!input || document.activeElement === input) {
      return;
    }
    const next = displayValue(event, field);
    if (input.value !== next) {
      writeInputValue(input, next);
    }
  }, [event, field]);

  // `EventInspectorView` only asks for a beat field on the two anchors, so the
  // stored triple can be read off the field itself.
  const beatValue: Beat = field === "startTime" ? event.startTime : event.endTime;

  const commitBeat = (beat: Beat): boolean => {
    if (compareBeats(beat, beatValue) === 0) {
      return true;
    }
    try {
      applyEventTransform(
        session,
        t("editorPanels.inspector.event.modify", { field: title }),
        (current) => ({ ...current, [field]: beat }),
        currentDraftSelection(session),
      );
      return true;
    } catch (error) {
      reportError(error);
      return false;
    }
  };

  // A refused nudge reports the failure and leaves the beat where it was.
  const nudgeBeat = (beat: Beat, direction: number): Beat => onNudge(beat, direction) ?? beat;

  const onBeatFocusChange = (focused: boolean) => {
    if (focused) {
      setLiveEventEdit(true);
      captureEventDraftSelection(session);
      return;
    }
    setLiveEventEdit(false);
    queueMicrotask(() => {
      if (!session.liveEventEdit) {
        refresh();
      }
    });
  };

  const bounds = eventFieldBounds(field);
  // Free event values use `step="any"` so the native control never reports a
  // step mismatch for a value the author typed. The arrow keys below keep the
  // same stepping the native control would have provided.
  const nativeStep = kind === "number" ? eventFieldNativeStep(field, step) : "any";

  /**
   * Key handling for a numeric field.
   *
   * Typed text is a draft until Enter or blur; arrow keys and the step buttons
   * are deliberate gestures, so they commit on the same tick as the wheel.
   */
  const onNumericKeyDown = (keyEvent: ReactKeyboardEvent<HTMLInputElement>) => {
    if (kind !== "number") {
      return;
    }
    const input = keyEvent.currentTarget;
    if (keyEvent.key === "Enter") {
      keyEvent.preventDefault();
      update(input.value, false);
      focusValue.current = input.value;
      return;
    }
    if (keyEvent.key === "Escape") {
      keyEvent.preventDefault();
      writeInputValue(input, displayValue(event, field));
      focusValue.current = input.value;
      return;
    }
    if (keyEvent.key !== "ArrowUp" && keyEvent.key !== "ArrowDown") {
      return;
    }
    keyEvent.preventDefault();
    const value = Number(input.value);
    if (!Number.isFinite(value)) {
      return;
    }
    const multiplier = keyEvent.shiftKey ? 10 : keyEvent.ctrlKey ? 5 : 1;
    const direction = keyEvent.key === "ArrowUp" ? 1 : -1;
    const minimum = bounds.min ?? -Infinity;
    const maximum = bounds.max ?? Infinity;
    const next = Math.max(
      minimum,
      Math.min(maximum, steppedEventValue(value, step, direction, multiplier)),
    );
    writeInputValue(input, String(next));
    update(input.value, false);
  };

  const input = (
    <Input
      ref={inputRef}
      id={`event-field-${field}`}
      type={kind === "number" ? "number" : "text"}
      data-redux-wheel={kind === "number" ? "custom" : undefined}
      step={nativeStep}
      stepper={
        usesStepper
          ? {
              decrease: step,
              increase: step,
              decreaseOuter: outerStep,
              increaseOuter: outerStep,
              min: 0.01,
              max: 1000,
              onStepChange: (_direction, slot, next) => {
                const settingKey = slot === "outer" ? outerStepSettingKey : stepSettingKey;
                if (settingKey) {
                  values.byId.set(settingKey, String(next));
                }
              },
            }
          : undefined
      }
      min={bounds.min}
      max={bounds.max}
      data-inspector-field={field}
      disabled={disabled}
      defaultValue={displayValue(event, field)}
      onCopy={
        kind === "number" && (field === "start" || field === "end")
          ? copyRoundedEventValue
          : undefined
      }
      onKeyDown={onNumericKeyDown}
      onFocus={(focusEvent) => {
        focusValue.current = focusEvent.currentTarget.value;
        setLiveEventEdit(true);
      }}
      onInput={(inputEvent) => {
        // A numeric field keeps the typed text as a draft until Enter or blur.
        // Text and colour fields keep their live draft because they render as
        // they are typed and have no step gesture of their own.
        if (kind !== "number") {
          update(inputEvent.currentTarget.value, true);
        }
      }}
      onNumericWheel={kind === "number" ? (next) => update(next, false) : undefined}
      onBlur={() => {
        const value = inputRef.current?.value ?? "";
        if (value !== focusValue.current) {
          update(value, false);
        }
        focusValue.current = null;
        setLiveEventEdit(false);
        queueMicrotask(() => {
          if (!session.liveEventEdit) {
            refresh();
          }
        });
      }}
    />
  );

  return (
    <FieldRow
      layout="inline"
      density="compact"
      htmlFor={`event-field-${field}`}
      label={title}
      control={(id) =>
        kind === "beat" ? (
          <BeatField
            id={id}
            value={beatValue}
            onCommit={commitBeat}
            onNudge={nudgeBeat}
            preservePartsOnBlur
            commitOnEnter={false}
            commitScope="events"
            onFocusChange={onBeatFocusChange}
            disabled={disabled}
            dataField={field}
          />
        ) : (
          input
        )
      }
    />
  );
}
