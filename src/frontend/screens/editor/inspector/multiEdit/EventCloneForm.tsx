/**
 * The event clone form: target sequence, time increment, four channel
 * distributions, keep-source, preview, history, and the commit actions.
 *
 * The panel owns planning and validation; this component owns the draft fields
 * and exposes an imperative handle because the inspector creates it outside the
 * React tree.
 */
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { InlineAlert } from "../../../../../design/components/alert/InlineAlert.tsx";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { FieldRows } from "../../../../../design/components/field/FieldRows.tsx";
import { FieldReset } from "../../../../../design/components/field/FieldReset.tsx";
import { EasingField } from "../../../../../design/components/easing/EasingField.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { reportValidationIssues } from "../../../../../design/patterns/validationFeedback.ts";
import { t, type MessageKey } from "../../../../../i18n/index.ts";
import {
  cloneChannelsFor,
  defaultCloneParameters,
  type CloneChannelParameters,
  type CloneChannelType,
  type CloneParameters,
} from "../../../../../core/edit/multiEdit/parameters.ts";
import { loadHistoryIndex } from "./historyNavigation.ts";
import { MultiEditToolDock, type MultiEditToolAction } from "./MultiEditToolDock.tsx";
import { FooterActions, FooterBar } from "../../../../../design/components/footer/FooterBar.tsx";

/** Localized short name for each channel section. */
const CHANNEL_LABEL_KEYS: Readonly<Record<CloneChannelType, MessageKey>> = {
  moveXEvents: "editorPanels.multiEdit.clone.channel.x",
  moveYEvents: "editorPanels.multiEdit.clone.channel.y",
  rotateEvents: "editorPanels.multiEdit.clone.channel.rotation",
  alphaEvents: "editorPanels.multiEdit.clone.channel.opacity",
  speedEvents: "editorPanels.multiEdit.clone.channel.speed",
  scaleXEvents: "editorPanels.multiEdit.clone.channel.scaleX",
  scaleYEvents: "editorPanels.multiEdit.clone.channel.scaleY",
};

/** The imperative surface the multi-edit panel drives. */
export interface EventCloneFormHandle {
  read(): CloneParameters;
  load(value: Partial<CloneParameters>, options?: { preserveCurrent?: boolean }): void;
  setEventTypes(eventTypes: readonly string[]): void;
  selectHistory(value: string): void;
  setResult(message: string, error: boolean): void;
  setReady(ready: boolean): void;
  isPreviewEnabled(): boolean;
}

interface EventCloneFormProps {
  initialValues: CloneParameters;
  defaultTargets: string;
  availableEventTypes: readonly string[];
  history: CloneParameters[];
  onReady(handle: EventCloneFormHandle): void;
  onChange(value: CloneParameters): void;
  onHistory(index: number): void;
  onApply(): string | null;
  onToolAction(action: MultiEditToolAction): void;
}

/** One labelled clone text field. */
function CloneField({
  title,
  value,
  placeholder,
  textAlign = "right",
  inputRef,
  onChange,
}: {
  title: string;
  value: string;
  placeholder?: string;
  textAlign?: "left" | "right";
  inputRef?: RefObject<HTMLInputElement | null>;
  onChange(value: string): void;
}) {
  return (
    <FieldRow
      layout="inline"
      density="compact"
      label={title}
      control={(id) => (
        <Input
          ref={inputRef}
          id={id}
          value={value}
          placeholder={placeholder}
          textAlign={textAlign}
          holdsValue
          onChange={(event) => onChange(event.currentTarget.value)}
        />
      )}
    />
  );
}

/** Renders the clone draft and exposes its imperative handle. */
export function EventCloneForm({
  initialValues,
  defaultTargets,
  availableEventTypes,
  history,
  onReady,
  onChange,
  onHistory,
  onApply,
  onToolAction,
}: EventCloneFormProps) {
  const [values, setValues] = useState<CloneParameters>(() => structuredClone(initialValues));
  const [selectedTypes, setSelectedTypes] = useState<string[]>(() => [...availableEventTypes]);
  const [historySelection, setHistorySelection] = useState("");
  const [previewEnabled, setPreviewEnabled] = useState(false);
  const [resultMessage, setResultMessage] = useState("");
  const [resultError, setResultError] = useState(false);
  const [ready, setReady] = useState(false);
  const currentValues = useRef(values);
  const targetsInput = useRef<HTMLInputElement | null>(null);
  const incrementInput = useRef<HTMLInputElement | null>(null);

  /** Merge one clone draft change, persist it, and clear the history marker. */
  const update = (next: Partial<CloneParameters>) => {
    const value: CloneParameters = {
      ...values,
      ...next,
      mode: "clone",
      channels: { ...values.channels, ...(next.channels ?? {}) },
    };
    setValues(value);
    currentValues.current = value;
    setHistorySelection("");
    onChange(value);
  };

  /** Merge one channel's compact fields without replacing its siblings. */
  const updateChannel = (type: CloneChannelType, next: Partial<CloneChannelParameters>) => {
    update({
      channels: {
        ...values.channels,
        [type]: { ...values.channels[type], ...next },
      },
    });
  };

  const handle = useMemo<EventCloneFormHandle>(
    () => ({
      read: () => values,
      load: (next, options) => {
        const value: CloneParameters = {
          ...values,
          ...next,
          mode: "clone",
          channels: { ...values.channels, ...(next.channels ?? {}) },
        };
        setValues(value);
        if (!options?.preserveCurrent) {
          currentValues.current = value;
        }
      },
      setEventTypes: (types) => setSelectedTypes([...new Set(types)]),
      selectHistory: setHistorySelection,
      setResult: (message, error) => {
        setResultMessage(message);
        setResultError(error);
      },
      setReady: (next) => setReady(next),
      isPreviewEnabled: () => previewEnabled,
    }),
    [values, previewEnabled],
  );
  useLayoutEffect(() => onReady(handle), [handle, onReady]);
  const visibleChannels = cloneChannelsFor(selectedTypes);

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
  /** Reset the draft fields while keeping the remembered keep-source choice. */
  const reset = () => {
    const next = defaultCloneParameters(defaultTargets);
    next.retainSource = values.retainSource;
    update(next);
  };
  const applyDisabled = !ready && !resultError;

  return (
    <div className="multi-edit-form batch-clone-form">
      <FieldRows gap="compact">
        <CloneField
          title={t("editorPanels.multiEdit.clone.targets")}
          value={values.targets}
          inputRef={targetsInput}
          placeholder={t("editorPanels.multiEdit.clone.targetsPlaceholder")}
          onChange={(targets) => update({ targets })}
        />
        <CloneField
          title={t("editorPanels.multiEdit.clone.increment")}
          value={values.increment}
          inputRef={incrementInput}
          placeholder="0"
          textAlign="right"
          onChange={(increment) => update({ increment })}
        />
      </FieldRows>
      {visibleChannels.map((type) => (
        <section className="batch-channel" key={type}>
          <h3 className="line-panel-section-title">{t(CHANNEL_LABEL_KEYS[type])}</h3>
          <FieldRows gap="compact">
            <CloneField
              title={t("editorPanels.multiEdit.distribution.lower")}
              value={values.channels[type].lower}
              placeholder="0"
              onChange={(lower) => updateChannel(type, { lower })}
            />
            <CloneField
              title={t("editorPanels.multiEdit.distribution.upper")}
              value={values.channels[type].upper}
              placeholder="0"
              onChange={(upper) => updateChannel(type, { upper })}
            />
            <EasingField
              label={t("editorPanels.multiEdit.distribution.easingType")}
              value={values.channels[type].easingType}
              onChange={(easingType) => updateChannel(type, { easingType })}
            />
            <CloneField
              title={t("editorPanels.multiEdit.distribution.disturbance")}
              value={values.channels[type].disturbance}
              placeholder="0"
              onChange={(disturbance) => updateChannel(type, { disturbance })}
            />
            <CloneField
              title={t("editorPanels.multiEdit.distribution.cycle")}
              value={values.channels[type].cycle}
              placeholder="1,-1,1"
              onChange={(cycle) => updateChannel(type, { cycle })}
            />
          </FieldRows>
        </section>
      ))}
      <FieldRows gap="compact">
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
                // The panel reads this state through its handle during refresh;
                // commit it first so the same click also repaints the timeline.
                flushSync(() => setPreviewEnabled(checked));
                onChange(values);
              }}
            />
          )}
        />
      </FieldRows>
      <FieldRows gap="compact">
        <FieldRow
          layout="inline"
          density="compact"
          label={t("editorPanels.multiEdit.clone.retainSource")}
          control={(id) => (
            <Input
              id={id}
              type="checkbox"
              checked={values.retainSource}
              onChange={(event) => update({ retainSource: event.currentTarget.checked })}
            />
          )}
        />
      </FieldRows>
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
              <Button type="button" variant="ghost" onClick={reset}>
                {t("editorPanels.multiEdit.clone.reset")}
              </Button>
              <Button
                type="button"
                variant="solid"
                disabled={applyDisabled}
                data-validation-state={resultError ? "incomplete" : undefined}
                onClick={(event) => {
                  if (resultError) {
                    const control =
                      resultMessage === t("editor.commands.multiEdit.clone.error.targets")
                        ? targetsInput.current
                        : resultMessage === t("editor.commands.multiEdit.clone.error.increment")
                          ? incrementInput.current
                          : null;
                    reportValidationIssues(event.currentTarget, [
                      {
                        control,
                        message: resultMessage,
                      },
                    ]);
                    return;
                  }
                  const error = onApply();
                  if (!error) {
                    return;
                  }
                  const control =
                    error === t("editor.commands.multiEdit.clone.error.targets")
                      ? targetsInput.current
                      : error === t("editor.commands.multiEdit.clone.error.increment")
                        ? incrementInput.current
                        : null;
                  reportValidationIssues(event.currentTarget, [{ control, message: error }]);
                }}
              >
                {t("editorPanels.multiEdit.clone.apply")}
              </Button>
            </FooterActions>
          </FooterBar>
        </div>
      </div>
    </div>
  );
}
