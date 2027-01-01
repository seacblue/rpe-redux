/** Multi-line mode controls and the fields that follow the shared target list. */
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { FieldRows } from "../../../../../design/components/field/FieldRows.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Segmented } from "../../../../../design/components/segmented/Segmented.tsx";
import { SliderField } from "../../../../../design/components/slider/SliderField.tsx";
import type { EditorSession } from "../../../../../core/edit/session/session.ts";
import { clearBlockAreaSelection } from "../../../../../core/edit/noise/blockAreaSelection.ts";
import {
  MULTI_LINE_WINDOW_WIDTH_MAX,
  MULTI_LINE_WINDOW_WIDTH_MIN,
} from "../../../../../core/edit/timeline/timelineCoordinates.ts";
import { t } from "../../../../../i18n/index.ts";
import { displayValues } from "../../../settings/editorDisplaySettings.ts";
import { MultiLineEventTracks } from "./MultiLineEventTracks.tsx";
import type { MultiLineTimeline } from "./MultiLinePanelRuntime.ts";

export interface MultiLineEditingControlsProps {
  session: EditorSession;
  timeline: MultiLineTimeline | null;
  renderSession: () => void;
  multiLineMergeNotes: boolean;
  multiLineNoteLineNumbers: boolean;
  windowWidthValue: number;
  onWindowWidthChange: (raw: number) => void;
}

/** Renders the mode switch, event-track visibility, and note/timeline fields. */
export function MultiLineEditingControls({
  session,
  timeline,
  renderSession,
  multiLineMergeNotes,
  multiLineNoteLineNumbers,
  windowWidthValue,
  onWindowWidthChange,
}: MultiLineEditingControlsProps) {
  return (
    <>
      <Segmented
        className="multi-line-mode-field"
        label={t("editorPanels.multiLine.mode")}
        value={session.multiLineMode === "noise" ? "events" : session.multiLineMode}
        options={[
          { value: "notes", label: t("editorPanels.multiLine.notes") },
          { value: "events", label: t("editorPanels.multiLine.events") },
        ]}
        onChange={(mode) => {
          if (session.multiLineIndices.length < 2) {
            clearBlockAreaSelection();
          }
          session.setMultiLineMode(mode);
          timeline?.cancelPlacement();
          timeline?.changed();
          renderSession();
        }}
      />
      <MultiLineEventTracks session={session} timeline={timeline} renderSession={renderSession} />
      {session.multiLineMode === "notes" || (timeline && session.multiLineActive) ? (
        <FieldRows>
          {session.multiLineMode === "notes" ? (
            <>
              <FieldRow
                layout="inline"
                density="compact"
                label={t("editorPanels.multiLine.mergeNotes")}
                control={(id) => (
                  <Input
                    id={id}
                    type="checkbox"
                    checked={multiLineMergeNotes}
                    onChange={(event) => {
                      const enabled = event.currentTarget.checked;
                      displayValues.multiLineMergeNotes.set(enabled);
                      session.setMultiLineMerge(enabled);
                      renderSession();
                    }}
                  />
                )}
              />
              <FieldRow
                layout="inline"
                density="compact"
                label={t("settings.field.multi-line-note-line-numbers.label")}
                control={(id) => (
                  <Input
                    id={id}
                    type="checkbox"
                    checked={multiLineNoteLineNumbers}
                    disabled={!multiLineMergeNotes}
                    onChange={(event) => {
                      displayValues.multiLineNoteLineNumbers.set(event.currentTarget.checked);
                      renderSession();
                    }}
                  />
                )}
              />
            </>
          ) : null}
          {timeline && session.multiLineActive ? (
            <FieldRow
              layout="inline"
              density="compact"
              label={t("settings.field.multi-line-window-width.label")}
              control={(id) => (
                <SliderField
                  id={id}
                  min={MULTI_LINE_WINDOW_WIDTH_MIN}
                  max={MULTI_LINE_WINDOW_WIDTH_MAX}
                  step={0.01}
                  value={windowWidthValue}
                  disabled={session.multiLineMode === "notes" && multiLineMergeNotes}
                  aria-label={t("settings.field.multi-line-window-width.label")}
                  onChange={(event) => onWindowWidthChange(Number(event.currentTarget.value))}
                />
              )}
            />
          ) : null}
        </FieldRows>
      ) : null}
    </>
  );
}
