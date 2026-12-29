/**
 * The batch-edit form: operation, target fields, and their parameters.
 *
 * It exposes an imperative handle that the panel model drives, because the same
 * element is created outside this component's tree. Field state and validation
 * messages stay local to the form.
 */
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { MultiSelect } from "../../../../../design/components/select/MultiSelect.tsx";
import { InlineAlert } from "../../../../../design/components/alert/InlineAlert.tsx";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { FieldRows } from "../../../../../design/components/field/FieldRows.tsx";
import { FieldReset } from "../../../../../design/components/field/FieldReset.tsx";
import { SchemaControl } from "../../../../../design/components/field/SchemaControl.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { EasingField } from "../../../../../design/components/easing/EasingField.tsx";
import { BezierEditor } from "../../../../../design/components/easing/BezierEditor.tsx";
import { reportValidationIssues } from "../../../../../design/patterns/validationFeedback.ts";
import { fallbackLabel } from "../../../../../design/patterns/fallbackLabel.ts";
import { t, type MessageKey } from "../../../../../i18n/index.ts";
import { formatBeat, parseBeat, type Beat } from "../../../../../core/global/chart/timing/beat.ts";
import {
  BATCH_OPERATIONS,
  batchFieldDefinition,
  batchFieldIsSingle,
  batchFieldUsesBeat,
  batchFieldsWithSelected,
  eventBatchFieldsFor,
  noteBatchFieldsFor,
  normalizeBatchField,
} from "../../../../../core/edit/multiEdit/planVocabulary.ts";
import { extendFields } from "../../../../../core/global/chart/extendFields.ts";
import { MAX_BASE_EVENT_LAYERS } from "../../../../../core/global/chart/chartVocabulary.ts";
import {
  defaultBatchParameters,
  type BatchEditRecipe,
  type BatchParameters,
  type MultiEditKind,
} from "../../../../../core/edit/multiEdit/parameters.ts";
import {
  canSelectEventType,
  defaultEventFieldForFamily,
  eventFamilyForTypes,
  eventTypesForSelection,
  isEventFieldAllowed,
  supportsEventLayer,
} from "../../../../../core/edit/multiEdit/eventTargets.ts";
import { useEditingFeature } from "../../../settings/editingCapabilities.ts";
import { BeatField } from "../beat/BeatField.tsx";
import { eventTypeLabel } from "../events/eventTypeLabel.ts";
import { ExtensionFieldLabel } from "../ExtensionFieldLabel.tsx";
import { loadHistoryIndex } from "./historyNavigation.ts";
import { MultiEditToolDock, type MultiEditToolAction } from "./MultiEditToolDock.tsx";
import { FooterActions, FooterBar } from "../../../../../design/components/footer/FooterBar.tsx";

type Option = readonly [string | number, string];

export type MultiEditFormValues = BatchEditRecipe;

export interface MultiEditFormHandle {
  read(): MultiEditFormValues;
  load(value: Partial<MultiEditFormValues>, options?: { preserveCurrent?: boolean }): void;
  setAvailableEventTypes(eventTypes: readonly string[]): void;
  selectHistory(value: string): void;
  setResult(message: string, error: boolean): void;
  isPreviewEnabled(): boolean;
}

interface MultiEditFormProps {
  kind: MultiEditKind;
  multiEventEdit: boolean;
  noiseActivation: boolean;
  availableEventTypes: readonly string[];
  history: BatchParameters[];
  onReady(handle: MultiEditFormHandle): void;
  onChange(value: MultiEditFormValues): void;
  onHistory(index: number): void;
  onApply(): string | null;
  onToolAction(action: MultiEditToolAction): void;
}

/**
 * Vocabulary labels combine a symbol with its localized meaning; the inspector
 * only has room for the symbol.
 */
function shortLabel(label: string): string {
  return label.split(/[·,，、]/u)[0]?.trim() || label;
}

/** Converts a persisted batch bound to a BeatField value, falling back to zero. */
function batchBeat(value: string | number): Beat {
  try {
    return parseBeat(value);
  } catch {
    return [0, 0, 1];
  }
}

/** Whether one bound text names an event layer the chart can store. */
function isEventLayerText(value: string | number): boolean {
  const layer = Number(value);
  return Number.isInteger(layer) && layer >= 0 && layer < MAX_BASE_EVENT_LAYERS;
}

/**
 * Whether the current event field cannot edit the current event types.
 *
 * A value-family mismatch and a layer destination on a track that has no layer
 * both fall back to a compatible field instead of reaching the planner.
 */
function eventFieldUnavailable(values: Pick<MultiEditFormValues, "eventTypes" | "field">): boolean {
  if (values.eventTypes.length === 0) {
    return false;
  }
  const family = eventFamilyForTypes(values.eventTypes);
  if (!isEventFieldAllowed(values.field, family)) {
    return true;
  }
  return values.field === "layer" && !values.eventTypes.every((type) => supportsEventLayer(type));
}

/** Renders one labeled input or select for a batch parameter. */
function Field({
  title,
  label,
  value,
  options,
  type = "text",
  beat,
  dataControl,
  onChange,
}: {
  title: string;
  label?: ReactNode;
  value: string | number;
  options?: readonly Option[];
  type?: string;
  beat?: Beat;
  dataControl?: string;
  onChange(value: string): void;
}) {
  return (
    <FieldRow
      layout="inline"
      density="compact"
      label={label ?? title}
      data-control={dataControl}
      control={(id) =>
        options ? (
          <SchemaControl
            id={id}
            kind="select"
            value={String(value)}
            options={options.map(([key, label]) => ({
              value: String(key),
              label,
            }))}
            onChange={(next) => onChange(String(next))}
          />
        ) : beat ? (
          <BeatField
            id={id}
            value={beat}
            preservePartsOnBlur
            onCommit={(next) => {
              onChange(formatBeat(next));
              return true;
            }}
            dataField={title}
          />
        ) : (
          <SchemaControl
            id={id}
            kind={type === "number" ? "number" : "text"}
            value={String(value)}
            onChange={(next) => onChange(String(next))}
          />
        )
      }
    />
  );
}

/** Renders the batch form and exposes its imperative handle to the panel. */
export function MultiEditForm({
  kind,
  multiEventEdit,
  noiseActivation,
  availableEventTypes,
  history,
  onReady,
  onChange,
  onHistory,
  onApply,
  onToolAction,
}: MultiEditFormProps) {
  const noteFieldRevision = useSyncExternalStore(
    extendFields.subscribe.bind(extendFields),
    extendFields.getRevision.bind(extendFields),
    extendFields.getRevision.bind(extendFields),
  );
  const linkgroupEnabled = useEditingFeature("linkgroup");
  const bezierEnabled = useEditingFeature("bezier");
  const eventLayersEnabled = useEditingFeature("eventLayers");
  const noteSpeedEnabled = useEditingFeature("noteSpeed");
  const noteSizeEnabled = useEditingFeature("noteSize");
  const noteAlphaEnabled = useEditingFeature("noteAlpha");
  const noteYOffsetEnabled = useEditingFeature("noteYOffset");
  const noteVisibleTimeEnabled = useEditingFeature("noteVisibleTime");
  const noteColorEnabled = useEditingFeature("noteColor");
  const noteHitSoundEnabled = useEditingFeature("noteHitSound");
  const [values, setValues] = useState<MultiEditFormValues>(() => ({
    mode: "edit",
    ...defaultBatchParameters(kind),
    ...(noiseActivation ? { field: "t1" } : {}),
    eventApplicationMode: "per-line",
    eventTypes: eventTypesForSelection(availableEventTypes).slice(0, 1),
  }));
  const [historySelection, setHistorySelection] = useState("");
  const [previewEnabled, setPreviewEnabled] = useState(false);
  const [resultMessage, setResultMessage] = useState("");
  const [resultError, setResultError] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);
  const currentValues = useRef(values);
  const update = (next: Partial<MultiEditFormValues>) => {
    const value = { ...values, ...next } as MultiEditFormValues;
    if (kind === "events" && eventFieldUnavailable(value)) {
      const family = eventFamilyForTypes(value.eventTypes);
      value.field = defaultEventFieldForFamily(family) ?? "t1";
    }
    setValues(value);
    currentValues.current = value;
    // A field change diverges from the loaded history entry, so its marker clears.
    setHistorySelection("");
    onChange(value);
  };
  const handle = useMemo<MultiEditFormHandle>(
    () => ({
      read: () => values,
      load: (next, options) => {
        const value = {
          mode: "edit" as const,
          ...defaultBatchParameters(kind),
          eventApplicationMode: "per-line",
          ...next,
          eventTypes: Array.isArray((next as Partial<MultiEditFormValues>).eventTypes)
            ? eventTypesForSelection((next as Partial<MultiEditFormValues>).eventTypes ?? [])
            : eventTypesForSelection(availableEventTypes).slice(0, 1),
        } as MultiEditFormValues;
        // A saved draft or history entry may still name an older note channel.
        value.field = normalizeBatchField(kind, String(value.field));
        if (kind === "events" && batchFieldDefinition(kind, value.field) === null) {
          value.field = "both";
        }
        if (kind === "events" && eventFieldUnavailable(value)) {
          const loadedFamily = eventFamilyForTypes(value.eventTypes);
          value.field = defaultEventFieldForFamily(loadedFamily) ?? "t1";
        }
        const loadedExtendField = kind === "notes" ? extendFields.findByField(value.field) : null;
        if (loadedExtendField) {
          if (
            loadedExtendField.kind === "select" &&
            !loadedExtendField.options?.some(([option]) => option === value.lower)
          ) {
            value.lower = "";
          }
        }
        const loadedFieldStrategy = batchFieldDefinition(kind, value.field)?.value;
        if (loadedFieldStrategy?.operations?.length === 1) {
          value.operation = loadedFieldStrategy.operations[0];
        }
        if (noiseActivation && !["t1", "t2"].includes(value.field)) {
          value.field = "t1";
        }
        setValues(value);
        if (!options?.preserveCurrent) {
          currentValues.current = value;
        }
      },
      setAvailableEventTypes: (nextTypes) => {
        const available = eventTypesForSelection(nextTypes);
        const availableSet = new Set(available);
        const retained = values.eventTypes.filter((type) => availableSet.has(type));
        const nextEventTypes = retained.length ? retained : available.slice(0, 1);
        const value = {
          ...values,
          eventTypes: nextEventTypes,
        } as MultiEditFormValues;
        if (kind === "events" && eventFieldUnavailable(value)) {
          const family = eventFamilyForTypes(nextEventTypes);
          value.field = defaultEventFieldForFamily(family) ?? "t1";
        }
        if (
          nextEventTypes.length === values.eventTypes.length &&
          nextEventTypes.every((type, index) => type === values.eventTypes[index]) &&
          value.field === values.field
        ) {
          return;
        }
        setValues(value);
        currentValues.current = value;
        setHistorySelection("");
        onChange(value);
      },
      selectHistory: setHistorySelection,
      setResult: (message, error) => {
        setResultMessage(message);
        setResultError(error);
      },
      isPreviewEnabled: () => previewEnabled,
    }),
    [values, previewEnabled, kind, noiseActivation, availableEventTypes, onChange],
  );
  useLayoutEffect(() => onReady(handle), [handle, onReady]);

  const extendFieldsEnabled: Record<string, boolean> = {
    speed: noteSpeedEnabled,
    size: noteSizeEnabled,
    alpha: noteAlphaEnabled,
    yOffset: noteYOffsetEnabled,
    visibleTime: noteVisibleTimeEnabled,
    red: noteColorEnabled,
    green: noteColorEnabled,
    blue: noteColorEnabled,
    hitSound: noteHitSoundEnabled,
  };
  const contributedFields = useMemo(
    () =>
      noteFieldRevision >= 0
        ? new Set(extendFields.list().map((field) => field.field))
        : new Set<string>(),
    [noteFieldRevision],
  );
  const selectedEventFamily = kind === "events" ? eventFamilyForTypes(values.eventTypes) : null;
  const eventSwitches: Record<string, boolean> = {
    layer: eventLayersEnabled,
    linkgroup: linkgroupEnabled,
    bezier: bezierEnabled,
  };
  const offeredFields =
    kind === "notes"
      ? noteBatchFieldsFor(extendFieldsEnabled)
      : eventBatchFieldsFor(eventSwitches).filter(({ key }) => {
          const familyAllowsField =
            values.eventTypes.length === 0 || isEventFieldAllowed(key, selectedEventFamily);
          const noiseAllowsField = noiseActivation ? ["t1", "t2"].includes(key) : true;
          const layerAllowsField =
            key !== "layer" || values.eventTypes.every((type) => supportsEventLayer(type));
          return familyAllowsField && noiseAllowsField && layerAllowsField;
        });
  // A switch turned off after the value was chosen hides the channel from new
  // picks; the chosen one stays so a history entry cannot lose its field.
  const fields: readonly Option[] = batchFieldsWithSelected(kind, offeredFields, values.field).map(
    ({ key, label }) =>
      [key, shortLabel(contributedFields.has(key) ? label : t(label as MessageKey))] as const,
  );
  const eventFieldInvalid =
    kind === "events" &&
    (eventFieldUnavailable(values) || (!noiseActivation && values.eventTypes.length === 0));
  const selectedExtendField = kind === "notes" ? extendFields.findByField(values.field) : null;
  const selectedFieldStrategy = batchFieldDefinition(kind, values.field)?.value;
  const curveField = selectedFieldStrategy?.input === "bezier";
  const singleValueField = batchFieldIsSingle(values.field);
  const layerField = kind === "events" && values.field === "layer";
  const layerOptions: readonly Option[] = Array.from(
    { length: MAX_BASE_EVENT_LAYERS },
    (unused, layer) => [String(layer), String(layer)] as const,
  );
  const curvePoints = selectedFieldStrategy?.parse?.(values.lower);
  const operations = (
    selectedFieldStrategy?.operations
      ? BATCH_OPERATIONS.filter(([key]) => selectedFieldStrategy.operations?.includes(key))
      : BATCH_OPERATIONS
  ).map(([key, label]) => [key, shortLabel(t(label))] as const);
  const contributedField = selectedExtendField !== null;
  const beatBounds = batchFieldUsesBeat(kind, values.field);
  const suffixInput = (suffix: string) =>
    formRef.current?.querySelector<HTMLElement>(
      `[data-control="${suffix}"] :is(input, select, textarea, button)`,
    ) ?? null;
  const controlForResult = (message: string): HTMLElement | null => {
    if (
      eventFieldInvalid ||
      message === t("editor.commands.multiEdit.error.eventTypesIncompatible")
    ) {
      return formRef.current?.querySelector<HTMLElement>(".redux-multi-select-trigger") ?? null;
    }
    if (
      message === t("editor.commands.multiEdit.error.eventFieldUnsupported") ||
      message === t("editor.commands.multiEdit.error.unsupportedField")
    ) {
      return suffixInput("eventField");
    }
    if (
      message === t("editor.commands.multiEdit.error.eventLayerUnsupported") ||
      message === t("editor.commands.multiEdit.error.eventLayerRange")
    ) {
      return suffixInput("lower");
    }
    if (message === t("editor.commands.multiEdit.error.unknownOperation")) {
      return suffixInput("operation");
    }
    if (
      message === t("editor.commands.multiEdit.error.easingRange") ||
      message === t("editor.commands.multiEdit.error.easingResult")
    ) {
      return formRef.current?.querySelector<HTMLElement>(".easing-field-id") ?? null;
    }
    const lowerMessage = message.toLocaleLowerCase();
    for (const key of ["lower", "upper", "cycle", "disturbance"]) {
      if (lowerMessage.includes(key)) {
        return suffixInput(key);
      }
    }
    const valueErrors = new Set([
      t("editor.commands.multiEdit.error.noteType"),
      t("editor.commands.multiEdit.error.aboveIsFake"),
      t("editor.commands.multiEdit.error.inst"),
      t("editor.commands.multiEdit.error.hitSoundOperation"),
      t("editor.commands.multiEdit.error.noteFieldValue"),
      t("editor.commands.multiEdit.error.valueOnly"),
    ]);
    return valueErrors.has(message) ? suffixInput("lower") : null;
  };
  const reportApplyFailure = (anchor: HTMLElement): boolean => {
    const message = eventFieldInvalid
      ? t("editorPanels.multiEdit.eventTypeRequired")
      : resultError
        ? resultMessage
        : "";
    if (!message) {
      return false;
    }
    return reportValidationIssues(anchor, [
      {
        control: controlForResult(message),
        message,
      },
    ]);
  };
  const historyIndex = Number(historySelection);
  const selectedHistoryIndex =
    Number.isInteger(historyIndex) && historyIndex >= 0 && historyIndex < history.length
      ? historyIndex
      : history.length - 1;
  const currentIndex = history.length;
  const activeIndex = historySelection === "" ? currentIndex : selectedHistoryIndex;
  const historyPosition = activeIndex + 1;
  const canLoadPrevious = activeIndex > 0;
  const canLoadNext = activeIndex < currentIndex;
  const loadHistory = (index: number) =>
    loadHistoryIndex({
      index,
      currentIndex,
      readCurrent: () => currentValues.current,
      applyCurrent: (value) => {
        setValues(value);
        setHistorySelection("");
        onChange(value);
      },
      selectStoredEntry: (entryIndex) => {
        setHistorySelection(String(entryIndex));
        onHistory(entryIndex);
      },
    });
  return (
    <div ref={formRef} className="multi-edit-form">
      {noiseActivation && <p className="hint">{t("editorPanels.linePanel.noiseActiveHint")}</p>}
      <FieldRows>
        {kind === "events" && !noiseActivation && (
          <FieldRow
            layout="inline"
            density="compact"
            label={t("editorPanels.multiEdit.eventType")}
            data-control="eventTypes"
            control={(id) => (
              <MultiSelect
                id={id}
                value={values.eventTypes}
                options={availableEventTypes.map((type) => {
                  const checked = values.eventTypes.includes(type);
                  return {
                    value: type,
                    label: eventTypeLabel(type),
                    disabled: !checked && !canSelectEventType(values.eventTypes, type),
                  };
                })}
                placeholder={fallbackLabel(t("editorPanels.multiEdit.eventType.none"))}
                onChange={(eventTypes) => update({ eventTypes })}
              />
            )}
          />
        )}
        <Field
          title={t("editorPanels.multiEdit.field")}
          value={values.field}
          options={fields}
          dataControl="eventField"
          onChange={(field) => {
            const fieldStrategy = batchFieldDefinition(kind, field)?.value;
            const defaultOperation =
              fieldStrategy?.operations?.length === 1 ? fieldStrategy.operations[0] : undefined;
            // A single-value field (the event layer) cannot reuse a bound typed
            // for another channel, so it starts from a legal destination.
            const keepLower = !batchFieldIsSingle(field) || isEventLayerText(values.lower);
            update({
              field,
              ...(keepLower ? {} : { lower: "0" }),
              ...(defaultOperation ? { operation: defaultOperation } : {}),
            });
          }}
        />
        <Field
          title={t("editorPanels.multiEdit.operation")}
          value={values.operation}
          options={operations}
          dataControl="operation"
          onChange={(operation) => update({ operation })}
        />
        {curveField && (
          <BezierEditor
            points={Array.isArray(curvePoints) ? curvePoints : []}
            commit={(points) => {
              const lower = selectedFieldStrategy?.format?.(points);
              if (lower !== undefined) {
                update({ lower });
              }
            }}
            label={t("editorPanels.inspector.event.bezierPoints")}
          />
        )}
        {!curveField && (
          <Field
            title={
              layerField
                ? t("editorPanels.multiEdit.targetLayer")
                : contributedField
                  ? (selectedExtendField?.label ?? t("editorPanels.multiEdit.distribution.lower"))
                  : t("editorPanels.multiEdit.distribution.lower")
            }
            label={
              contributedField ? (
                <ExtensionFieldLabel
                  label={
                    selectedExtendField?.label ?? t("editorPanels.multiEdit.distribution.lower")
                  }
                  owner={selectedExtendField?.owner}
                />
              ) : undefined
            }
            value={values.lower}
            options={
              layerField
                ? layerOptions
                : selectedExtendField?.kind === "select"
                  ? selectedExtendField.options
                  : undefined
            }
            beat={beatBounds ? batchBeat(values.lower) : undefined}
            dataControl="lower"
            onChange={(lower) => update({ lower })}
          />
        )}
        {!contributedField && !curveField && !singleValueField && (
          <>
            <Field
              title={t("editorPanels.multiEdit.distribution.upper")}
              value={values.upper}
              beat={beatBounds ? batchBeat(values.upper) : undefined}
              dataControl="upper"
              onChange={(upper) => update({ upper })}
            />
            <EasingField
              label={t("editorPanels.multiEdit.distribution.easingType")}
              value={Number(values.easingType) || 1}
              onChange={(easingType) => update({ easingType })}
            />
            <Field
              title={t("editorPanels.multiEdit.distribution.cycle")}
              value={values.cycle}
              dataControl="cycle"
              onChange={(cycle) => update({ cycle })}
            />
            <Field
              title={t("editorPanels.multiEdit.distribution.disturbance")}
              value={values.disturbance}
              dataControl="disturbance"
              onChange={(disturbance) => update({ disturbance })}
            />
          </>
        )}
        {multiEventEdit && !curveField && !singleValueField && (
          <Field
            title={t("editorPanels.multiEdit.applicationMode")}
            value={values.eventApplicationMode ?? "per-line"}
            options={[
              ["per-line", t("editorPanels.multiEdit.applicationMode.perLine")],
              ["global", t("editorPanels.multiEdit.applicationMode.global")],
            ]}
            dataControl="applicationMode"
            onChange={(eventApplicationMode) => update({ eventApplicationMode })}
          />
        )}
        <FieldRow
          layout="inline"
          density="compact"
          label={t("editorPanels.multiEdit.previewToggle")}
          reset={
            <FieldReset
              field="result-ghost"
              label={t("editorPanels.multiEdit.previewToggle")}
              dirty={!previewEnabled}
              onReset={() => {
                flushSync(() => setPreviewEnabled(true));
                onChange(values);
              }}
            />
          }
          control={(id) => (
            <Input
              id={id}
              type="checkbox"
              checked={previewEnabled}
              onChange={(event) => {
                const checked = event.currentTarget.checked;
                // Commit the toggle before the panel reads the imperative handle;
                // the same event must repaint the timeline's hidden sources.
                flushSync(() => setPreviewEnabled(checked));
                onChange(values);
              }}
            />
          )}
        />
      </FieldRows>
      {/* The row mounts only with a message, so no empty hint reserves space. */}
      {resultMessage !== "" && !resultError && (
        <InlineAlert tone="success" role="status" className="batch-error">
          {resultMessage}
        </InlineAlert>
      )}
      <div className="multi-edit-footer">
        <MultiEditToolDock onAction={onToolAction} />
        <div className="batch-dock">
          <div className="batch-history" aria-label={t("editorPanels.multiEdit.history")}>
            <IconButton
              icon="chevronLeft"
              size="small"
              className="batch-history-button"
              label={t("editorPanels.multiEdit.historyPrevious")}
              disabled={!canLoadPrevious}
              onClick={() => loadHistory(activeIndex - 1)}
            />
            <span className="batch-history-position" aria-live="polite">
              {`${historyPosition}/${currentIndex + 1}`}
            </span>
            <IconButton
              icon="chevronRight"
              size="small"
              className="batch-history-button"
              label={t("editorPanels.multiEdit.historyNext")}
              disabled={!canLoadNext}
              onClick={() => loadHistory(activeIndex + 1)}
            />
          </div>
          <FooterBar className="batch-apply">
            <FooterActions>
              <Button
                type="button"
                variant="solid"
                data-validation-state={eventFieldInvalid || resultError ? "incomplete" : undefined}
                onClick={(event) => {
                  if (reportApplyFailure(event.currentTarget)) {
                    return;
                  }
                  const error = onApply();
                  if (error) {
                    reportValidationIssues(event.currentTarget, [
                      {
                        control: controlForResult(error),
                        message: error,
                      },
                    ]);
                  }
                }}
              >
                {t("editorPanels.multiEdit.apply")}
              </Button>
            </FooterActions>
          </FooterBar>
        </div>
      </div>
    </div>
  );
}

/** The explicitly typed module shape returned by the lazy form loader. */
export type MultiEditFormModule = {
  MultiEditForm: typeof MultiEditForm;
};
