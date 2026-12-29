/**
 * Hosts the multi-edit mode switch and the two mode-specific forms.
 *
 * Both forms stay mounted so switching modes keeps each draft's local field
 * state; the switch only changes which face is visible and which handle the
 * panel reads. The panel still owns planning, history, and commit.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Segmented } from "../../../../../design/components/segmented/Segmented.tsx";
import { t } from "../../../../../i18n/index.ts";
import {
  defaultBatchParameters,
  type BatchParameters,
  type CloneParameters,
  type MultiEditKind,
} from "../../../../../core/edit/multiEdit/parameters.ts";
import {
  MultiEditForm,
  type MultiEditFormHandle,
  type MultiEditFormValues,
} from "./MultiEditForm.tsx";
import { EventCloneForm, type EventCloneFormHandle } from "./EventCloneForm.tsx";
import type { MultiEditToolAction } from "./MultiEditToolDock.tsx";

/** The two faces of the event multi-edit pane. */
export type MultiEditMode = "edit" | "clone";

/** The unified handle the panel drives regardless of the active mode. */
export interface MultiEditPaneHandle {
  read(): MultiEditFormValues | CloneParameters;
  load(
    value: MultiEditFormValues | Partial<CloneParameters>,
    options?: { preserveCurrent?: boolean },
  ): void;
  setAvailableEventTypes(eventTypes: readonly string[]): void;
  selectHistory(value: string): void;
  setResult(message: string, error: boolean): void;
  setReady(ready: boolean): void;
  isPreviewEnabled(): boolean;
}

interface MultiEditPaneProps {
  kind: MultiEditKind;
  multiEventEdit: boolean;
  noiseActivation: boolean;
  availableEventTypes: readonly string[];
  editHistory: BatchParameters[];
  cloneHistory: CloneParameters[];
  cloneValues: CloneParameters;
  defaultCloneTargets: string;
  onReady(handle: MultiEditPaneHandle): void;
  onChange(value: MultiEditFormValues | CloneParameters): void;
  onHistory(index: number, mode: MultiEditMode): void;
  onApply(): string | null;
  onToolAction(action: MultiEditToolAction): void;
  onModeChange(mode: MultiEditMode): void;
}

/** Renders the mode switch and keeps both form drafts alive. */
export function MultiEditPane({
  kind,
  multiEventEdit,
  noiseActivation,
  availableEventTypes,
  editHistory,
  cloneHistory,
  cloneValues,
  defaultCloneTargets,
  onReady,
  onChange,
  onHistory,
  onApply,
  onToolAction,
  onModeChange,
}: MultiEditPaneProps) {
  const [mode, setMode] = useState<MultiEditMode>("edit");
  const editHandle = useRef<MultiEditFormHandle | null>(null);
  const cloneHandle = useRef<EventCloneFormHandle | null>(null);
  const announcedMode = useRef<MultiEditMode>("edit");
  const fallbackEditValues = useMemo<MultiEditFormValues>(
    () => ({
      mode: "edit",
      ...defaultBatchParameters(kind),
      ...(noiseActivation ? { field: "t1" } : {}),
      eventApplicationMode: "per-line",
      eventTypes: [...availableEventTypes].slice(0, 1),
    }),
    [kind, noiseActivation, availableEventTypes],
  );

  const handle = useMemo<MultiEditPaneHandle>(
    () => ({
      read: () => {
        if (mode === "clone") {
          return cloneHandle.current?.read() ?? cloneValues;
        }
        return editHandle.current?.read() ?? fallbackEditValues;
      },
      load: (value, options) => {
        if ((value as Partial<CloneParameters>).mode === "clone") {
          if (mode !== "clone") {
            setMode("clone");
          }
          cloneHandle.current?.load(value as Partial<CloneParameters>, options);
          return;
        }
        if (mode !== "edit") {
          setMode("edit");
        }
        editHandle.current?.load(value as Partial<MultiEditFormValues>, options);
      },
      setAvailableEventTypes: (types) => {
        editHandle.current?.setAvailableEventTypes(types);
        cloneHandle.current?.setEventTypes(types);
      },
      selectHistory: (value) => {
        if (mode === "clone") {
          cloneHandle.current?.selectHistory(value);
        } else {
          editHandle.current?.selectHistory(value);
        }
      },
      setResult: (message, error) => {
        if (mode === "clone") {
          cloneHandle.current?.setResult(message, error);
        } else {
          editHandle.current?.setResult(message, error);
        }
      },
      setReady: (ready) => cloneHandle.current?.setReady(ready),
      isPreviewEnabled: () =>
        mode === "clone"
          ? (cloneHandle.current?.isPreviewEnabled() ?? false)
          : (editHandle.current?.isPreviewEnabled() ?? false),
    }),
    [mode, cloneValues, fallbackEditValues],
  );
  useLayoutEffect(() => onReady(handle), [handle, onReady]);
  useEffect(() => {
    if (announcedMode.current === mode) {
      return;
    }
    announcedMode.current = mode;
    onModeChange(mode);
  }, [mode, onModeChange]);

  return (
    <div className="multi-edit-pane">
      {kind === "events" && (
        <Segmented
          className="multi-edit-mode"
          ariaLabel={t("editorPanels.multiEdit.mode")}
          value={mode}
          selectionIndicator="underline"
          options={[
            { value: "edit", label: t("editorPanels.multiEdit.mode.edit") },
            { value: "clone", label: t("editorPanels.multiEdit.mode.clone") },
          ]}
          onChange={(next) => setMode(next)}
        />
      )}
      <div className="multi-edit-face" hidden={mode !== "edit"}>
        <MultiEditForm
          kind={kind}
          noiseActivation={noiseActivation}
          availableEventTypes={availableEventTypes}
          multiEventEdit={multiEventEdit}
          history={editHistory}
          onReady={(next) => {
            editHandle.current = next;
          }}
          onChange={(value) => onChange(value)}
          onHistory={(index) => onHistory(index, "edit")}
          onApply={onApply}
          onToolAction={onToolAction}
        />
      </div>
      {kind === "events" && (
        <div className="multi-edit-face" hidden={mode !== "clone"}>
          <EventCloneForm
            initialValues={cloneValues}
            defaultTargets={defaultCloneTargets}
            availableEventTypes={availableEventTypes}
            history={cloneHistory}
            onReady={(next) => {
              cloneHandle.current = next;
            }}
            onChange={(value) => onChange(value)}
            onHistory={(index) => onHistory(index, "clone")}
            onApply={onApply}
            onToolAction={onToolAction}
          />
        </div>
      )}
    </div>
  );
}
