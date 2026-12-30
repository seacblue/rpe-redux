/**
 * Active-interval editor for a selected native noise area (`blockAreaList`).
 *
 * Manages adding, batch-repeating, and editing the start/end beats and
 * ready-flash duration of each `BlockAreaInterval`. Every
 * mutation flows through `core/edit/noise/blockAreaEdits.ts` as an atomic undo
 * step, leaving unrelated area fields and extra interval properties intact.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { TempoGrid } from "../../../../../core/global/chart/editing/editGrid.ts";
import type {
  BlockArea,
  BlockAreaInterval,
} from "../../../../../core/global/chart/noise/blockArea.ts";
import { DEFAULT_NOISE_READY_FLASH } from "../../../../../core/global/chart/noise/blockAreaFactory.ts";
import { resolveReadyFlashSeconds } from "../../../../../core/global/chart/noise/readyFlash.ts";
import { compareBeats, type Beat } from "../../../../../core/global/chart/timing/beat.ts";
import { TempoMap } from "../../../../../core/global/chart/timing/tempo.ts";
import type { EditorSession } from "../../../../../core/edit/session/session.ts";
import {
  addActiveInterval,
  repeatActiveInterval,
  updateActiveInterval,
} from "../../../../../core/edit/noise/blockAreaEdits.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { FieldRows } from "../../../../../design/components/field/FieldRows.tsx";
import { EmptyState } from "../../../../../design/components/empty-state/EmptyState.tsx";
import { BeatField } from "../../../editor/inspector/beat/BeatField.tsx";
import {
  NoiseReadyFlashCardToggle,
  NoiseReadyFlashControl,
} from "../../../editor/inspector/events/NoiseReadyFlashControl.tsx";
import { useEditorRuntime } from "../../../editor/workspace/runtime/composition/EditorRuntime.tsx";
import { t } from "../../../../../i18n/index.ts";

const DEFAULT_REPEAT_COUNT = "4";
const DEFAULT_REPEAT_STEP = "4";
const MAX_REPEAT_COUNT = 200;

/** Props supplied by the noise-area inspector panel. */
export interface NoiseIntervalsEditorProps {
  session: EditorSession;
  area: BlockArea;
  areaKey: string;
  notify(message: string, kind?: string): void;
}

/**
 * Renders the editable active-interval list and repeat generator for one noise area.
 *
 * Clicking an interval index badge designates it as the base for repeat generation;
 * when no valid interval is selected, the last interval is used.
 */
export function NoiseIntervalsEditor({
  session,
  area,
  areaKey,
  notify,
}: NoiseIntervalsEditorProps): React.JSX.Element {
  const runtime = useEditorRuntime();
  const intervals = useMemo(() => area.activeIntervals ?? [], [area.activeIntervals]);
  const [selection, setSelection] = useState<{ areaKey: string; index: number } | null>(null);
  const [repeatCountText, setRepeatCountText] = useState<string>(DEFAULT_REPEAT_COUNT);
  const [repeatStepText, setRepeatStepText] = useState<string>(DEFAULT_REPEAT_STEP);
  const lastPositiveFlashRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    for (let index = 0; index < intervals.length; index += 1) {
      const flashSeconds = resolveReadyFlashSeconds(intervals[index]?.readyFlash);
      if (flashSeconds > 0) {
        lastPositiveFlashRef.current.set(`${areaKey}:${index}`, flashSeconds);
      }
    }
  }, [areaKey, intervals]);

  const fallbackTempo = useMemo<TempoGrid | null>(() => {
    try {
      return new TempoMap(session.chart.BPMList);
    } catch {
      return null;
    }
  }, [session.chart.BPMList]);
  const tempo = runtime?.providers.session.tempo.get() ?? fallbackTempo;

  const selectedIndex = selection && selection.areaKey === areaKey ? selection.index : null;
  const activeBaseIndex =
    intervals.length === 0
      ? -1
      : selectedIndex !== null && selectedIndex >= 0 && selectedIndex < intervals.length
        ? selectedIndex
        : intervals.length - 1;

  const handleAdd = (): void => {
    const playback = runtime?.providers.playback;
    const tempo = runtime?.providers.session.tempo;
    const currentBeat =
      playback && tempo
        ? Math.max(0, Math.floor(tempo.get().beat(playback.chartSeconds())))
        : undefined;
    const result = addActiveInterval(session, areaKey, undefined, {
      label: t("editorPanels.noiseArea.undo.intervals"),
      currentBeat,
    });
    if (!result.ok && result.error) {
      notify(result.error, "warning");
    }
  };

  const handleRepeat = (): void => {
    if (intervals.length === 0) {
      notify(t("editorPanels.noiseArea.intervals.repeatNeedBase"), "warning");
      return;
    }
    const trimmedCount = repeatCountText.trim();
    const trimmedStep = repeatStepText.trim();
    const count = Number(trimmedCount);
    const step = Number(trimmedStep);
    if (
      trimmedCount === "" ||
      !Number.isSafeInteger(count) ||
      count < 1 ||
      count > MAX_REPEAT_COUNT ||
      trimmedStep === "" ||
      !Number.isFinite(step) ||
      step <= 0
    ) {
      notify(t("editorPanels.noiseArea.intervals.repeatInvalid"), "warning");
      return;
    }
    const baseIndex = activeBaseIndex >= 0 ? activeBaseIndex : intervals.length - 1;
    const result = repeatActiveInterval(session, areaKey, {
      intervalIndex: baseIndex,
      count,
      stepBeats: step,
      includeBase: false,
      label: t("editorPanels.noiseArea.undo.repeatIntervals"),
    });
    if (!result.ok) {
      notify(result.error ?? t("editorPanels.noiseArea.intervals.repeatInvalid"), "warning");
      return;
    }
    notify(
      t("editorPanels.noiseArea.intervals.repeatDone", {
        count: result.addedCount ?? count,
      }),
      "info",
    );
  };

  const handleStartCommit = (index: number, next: Beat, interval: BlockAreaInterval): boolean => {
    if (compareBeats(next, interval.endTime) > 0) {
      notify(t("editorPanels.noiseArea.intervals.invalidRange"), "warning");
      return false;
    }
    const result = updateActiveInterval(
      session,
      areaKey,
      index,
      { startTime: next },
      { label: t("editorPanels.noiseArea.undo.intervals") },
    );
    if (!result.ok) {
      if (result.error) {
        notify(result.error, "warning");
      }
      return false;
    }
    return true;
  };

  const handleEndCommit = (index: number, next: Beat, interval: BlockAreaInterval): boolean => {
    if (compareBeats(next, interval.startTime) < 0) {
      notify(t("editorPanels.noiseArea.intervals.invalidRange"), "warning");
      return false;
    }
    const result = updateActiveInterval(
      session,
      areaKey,
      index,
      { endTime: next },
      { label: t("editorPanels.noiseArea.undo.intervals") },
    );
    if (!result.ok) {
      if (result.error) {
        notify(result.error, "warning");
      }
      return false;
    }
    return true;
  };

  const handleReadyFlashCommit = (index: number, next: number | boolean): boolean => {
    if (typeof next === "number" && next > 0) {
      lastPositiveFlashRef.current.set(`${areaKey}:${index}`, next);
    }
    const result = updateActiveInterval(
      session,
      areaKey,
      index,
      { readyFlash: next },
      { label: t("editorPanels.noiseArea.undo.intervals") },
    );
    if (!result.ok) {
      if (result.error) {
        notify(result.error, "warning");
      }
      return false;
    }
    return true;
  };

  return (
    <section className="noise-intervals-section">
      <div className="noise-intervals-header">
        <h3 className="line-panel-section-title">{t("editorPanels.noiseArea.intervals.title")}</h3>
        <span className="noise-intervals-count">
          {t("editorPanels.noiseArea.intervals.count", { count: intervals.length })}
        </span>
        <Button type="button" variant="outlined" size="sm" onClick={handleAdd}>
          <Icon name="plus" size={14} />
          {t("editorPanels.noiseArea.intervals.add")}
        </Button>
      </div>

      <div className="noise-intervals-repeat">
        <span className="noise-intervals-repeat-label">
          {t("editorPanels.noiseArea.intervals.repeatTitle")}
        </span>
        <Input
          type="number"
          min={1}
          max={MAX_REPEAT_COUNT}
          step={1}
          className="noise-repeat-input"
          aria-label={t("editorPanels.noiseArea.intervals.repeatCount")}
          placeholder={t("editorPanels.noiseArea.intervals.repeatCount")}
          value={repeatCountText}
          onChange={(event) => setRepeatCountText(event.currentTarget.value)}
        />
        <Input
          type="number"
          min={0.01}
          step={0.5}
          className="noise-repeat-input"
          aria-label={t("editorPanels.noiseArea.intervals.repeatStep")}
          placeholder={t("editorPanels.noiseArea.intervals.repeatStep")}
          value={repeatStepText}
          onChange={(event) => setRepeatStepText(event.currentTarget.value)}
        />
        <Button
          type="button"
          variant="outlined"
          size="sm"
          className="noise-repeat-generate"
          onClick={handleRepeat}
        >
          {t("editorPanels.noiseArea.intervals.repeatGenerate")}
        </Button>
      </div>

      <div className="noise-intervals-list">
        {intervals.length === 0 ? (
          <EmptyState variant="inline" title={t("editorPanels.noiseArea.intervals.empty")} />
        ) : (
          intervals.map((interval, index) => {
            const flashSeconds = resolveReadyFlashSeconds(interval.readyFlash);
            const flashEnabled = flashSeconds > 0;
            const cardKey = `${areaKey}:${index}`;
            return (
              <div
                key={index}
                className="noise-interval-card"
                data-selected={index === activeBaseIndex ? "true" : undefined}
              >
                <div className="noise-interval-card-head">
                  <Button
                    type="button"
                    variant="plain"
                    size="sm"
                    className="noise-interval-index"
                    aria-pressed={index === activeBaseIndex}
                    onClick={() => setSelection({ areaKey, index })}
                  >
                    {t("editorPanels.noiseArea.intervals.index", { index: index + 1 })}
                  </Button>
                  <NoiseReadyFlashCardToggle
                    id={`noise-interval-${index}-readyFlashEnabled`}
                    enabled={flashEnabled}
                    onToggle={(enable) => {
                      const remembered =
                        lastPositiveFlashRef.current.get(cardKey) ?? DEFAULT_NOISE_READY_FLASH;
                      handleReadyFlashCommit(
                        index,
                        enable ? (remembered > 0 ? remembered : DEFAULT_NOISE_READY_FLASH) : false,
                      );
                    }}
                  />
                </div>
                <FieldRows className="noise-interval-fields">
                  <FieldRow
                    layout="inline"
                    density="compact"
                    label={t("editorPanels.noiseArea.intervals.startTime")}
                    control={(id) => (
                      <BeatField
                        id={id}
                        value={interval.startTime}
                        onCommit={(next) => handleStartCommit(index, next, interval)}
                      />
                    )}
                  />
                  <FieldRow
                    layout="inline"
                    density="compact"
                    label={t("editorPanels.noiseArea.intervals.endTime")}
                    control={(id) => (
                      <BeatField
                        id={id}
                        value={interval.endTime}
                        onCommit={(next) => handleEndCommit(index, next, interval)}
                      />
                    )}
                  />
                  <NoiseReadyFlashControl
                    layout="duration-only"
                    idPrefix={`noise-interval-${index}`}
                    entries={[interval]}
                    tempo={tempo}
                    division={session.division}
                    onCommitSeconds={(next) => handleReadyFlashCommit(index, next)}
                    onCommitBeat={(_leadBeat, secondsPerEntry) =>
                      handleReadyFlashCommit(index, secondsPerEntry[0] ?? 0)
                    }
                    onError={(message) => notify(message, "warning")}
                  />
                </FieldRows>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
