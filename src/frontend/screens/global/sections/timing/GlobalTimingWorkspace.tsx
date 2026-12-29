/**
 * Timing workspace: the timing-point rows, the chart offset, and add/delete.
 *
 * Rows follow osu!'s timing screen: selecting one shows its attributes in the
 * inspector beside the list. The inspector also owns the BPM auto-detect entry.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "../../../../../i18n/react.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { InlineAlert } from "../../../../../design/components/alert/InlineAlert.tsx";
import { EmptyState } from "../../../../../design/components/empty-state/EmptyState.tsx";
import { ListRow } from "../../../../../design/components/list/ListRow.tsx";
import { useListbox } from "../../../../../design/patterns/list/useListbox.ts";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import {
  compareBeats,
  formatBeat,
  normalizeBeat,
  type Beat,
} from "../../../../../core/global/chart/timing/beat.ts";
import { snapTime } from "../../../../../core/global/chart/editing/editGrid.ts";
import type { Chart } from "../../../../../core/global/chart/chart.ts";
import { useEditorRuntime } from "../../../editor/workspace/runtime/composition/EditorRuntime.tsx";
import { useGlobalChartRevision } from "../../useGlobalChart.ts";
import {
  clampTimingSelection,
  timingInspectorTarget,
  timingPointSelection,
  type TimingInspectorTarget,
} from "./timingSelection.ts";
import { selectTimingPoint } from "./timingActions.ts";
import { errorMessage } from "../../../../../core/utils/errors.ts";
import { FooterActions, FooterBar } from "../../../../../design/components/footer/FooterBar.tsx";

/** The list a chart without timing points renders; shared to keep the memo stable. */
const EMPTY_TIMING_POINTS: Chart["BPMList"] = [];

/** Renders the timing-point list and the add/delete controls. */
export function GlobalTimingWorkspace({
  onOpenDetail,
  playing = false,
}: {
  /** Opens the secondary face after a timing point or the Offset row is selected. */
  onOpenDetail?: (target: TimingInspectorTarget) => void;
  /** Keeps the selected row scroll animation in step with transport playback. */
  playing?: boolean;
} = {}) {
  const { t } = useTranslation();
  const { chart, revision } = useGlobalChartRevision();
  const runtime = useEditorRuntime();
  const [error, setError] = useState("");
  const selected = useSyncExternalStore(
    timingPointSelection.subscribe,
    timingPointSelection.get,
    timingPointSelection.get,
  );
  const target = useSyncExternalStore(
    timingInspectorTarget.subscribe,
    timingInspectorTarget.get,
    timingInspectorTarget.get,
  );
  // A paged chart keeps one facade object across edits, so subscribing to the
  // chart alone would keep serving the rows from before the edit. The revision
  // is the session's commit counter; keying the memo on it rebuilds the rows
  // whenever a point is added, deleted, or retimed.
  const entries = useMemo(
    () => chart?.BPMList ?? EMPTY_TIMING_POINTS,
    // `revision` is the invalidation key; `chart` alone is stable across edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chart, revision],
  );
  const listRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef(new Map<number, HTMLElement>());

  useEffect(() => {
    clampTimingSelection(entries.length);
  }, [entries.length]);

  // Keep the selected timing point vertically centred. Playback changes the
  // selection at each tempo boundary; a click changes it directly.
  useEffect(() => {
    const list = listRef.current;
    if (!list) {
      return;
    }
    const row = rowRefs.current.get(selected);
    if (!row) {
      return;
    }
    const listRect = list.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    const top =
      list.scrollTop + rowRect.top - listRect.top - (list.clientHeight - rowRect.height) / 2;
    list.scrollTo({ top: Math.max(0, top), behavior: playing ? "smooth" : "auto" });
  }, [selected, playing, entries.length]);

  /** Selects a timing point and moves the playhead to its chart time. */
  const selectPoint = (index: number): void => {
    selectTimingPoint(index, entries, chart, runtime);
    onOpenDetail?.("point");
  };
  const listbox = useListbox({
    count: entries.length,
    selected,
    onSelect: selectPoint,
    idPrefix: "global-timing-option",
  });

  /** Commits a changed timing list and keeps the selection on the requested row. */
  const commit = (next: Chart, label: string, index?: number): void => {
    const session = runtime?.getSession();
    if (!session || next === chart) {
      return;
    }
    if (index !== undefined) {
      timingPointSelection.set(Math.max(0, index));
    }
    session.commitChart(label, next, session.selectionState(), undefined, { normalized: true });
    setError("");
  };

  /** Adds a timing point at the grid-snapped playhead, including when one already sits there. */
  const addAtPlayhead = (): void => {
    if (!chart || !runtime) {
      return;
    }
    const playback = runtime.providers.playback;
    const tempo = runtime.providers.session.tempo.get();
    const division = runtime.timeline.viewport.division;
    const gridDivision = Math.max(1, Math.trunc(division || 1));
    const snappedBeat = snapTime(playback.chartSeconds(), gridDivision, tempo);
    let previous = entries[0];
    let previousBeat: Beat | null = null;
    for (const entry of entries) {
      const start = normalizeBeat(entry.startTime);
      if (
        compareBeats(start, snappedBeat) <= 0 &&
        (!previousBeat || compareBeats(start, previousBeat) >= 0)
      ) {
        previousBeat = start;
        previous = entry;
      }
    }
    const entry = { bpm: previous?.bpm ?? 120, startTime: snappedBeat };
    const next = [...entries, entry].sort((left, right) =>
      compareBeats(left.startTime, right.startTime),
    );
    try {
      commit(
        { ...chart, BPMList: next },
        t("editorPanels.inspector.form.bpm.add"),
        next.indexOf(entry),
      );
      timingInspectorTarget.set("point");
      onOpenDetail?.("point");
    } catch (failure) {
      setError(errorMessage(failure));
    }
  };

  /** Deletes the selected timing point; the chart always keeps at least one. */
  const removeSelected = (): void => {
    if (!chart || entries.length <= 1) {
      return;
    }
    const index = Math.max(0, Math.min(selected, entries.length - 1));
    const next = entries.filter((unused, current) => current !== index);
    try {
      commit(
        { ...chart, BPMList: next },
        t("editorPanels.inspector.form.bpm.delete"),
        Math.min(index, next.length - 1),
      );
      timingInspectorTarget.set("point");
    } catch (failure) {
      setError(errorMessage(failure));
    }
  };

  return (
    <div className="global-timing-workspace">
      <div className="global-timing-body">
        <div className="global-timing-list-shell">
          <div ref={listRef} className="global-timing-list">
            <TimingOffsetRow
              chart={chart}
              selected={target === "offset"}
              onOpenDetail={onOpenDetail}
            />
            {entries.length ? (
              <div
                className="global-timing-bpm-list"
                role="listbox"
                aria-label={t("editorPanels.inspector.form.bpm.title")}
                data-inline-shortcut-surface
                {...listbox.listProps}
              >
                {entries.map((entry, index) => {
                  return (
                    <ListRow
                      key={`${index}:${entry.startTime.join(":")}:${entry.bpm}`}
                      ref={(row) => {
                        if (row) {
                          rowRefs.current.set(index, row);
                        } else {
                          rowRefs.current.delete(index);
                        }
                      }}
                      selected={selected === index}
                      className="global-timing-row"
                      data-bpm-index={index}
                      {...listbox.optionProps(index)}
                    >
                      <span className="global-timing-row-time">{formatBeat(entry.startTime)}</span>
                      <span className="global-timing-row-bpm">
                        {entry.bpm.toFixed(3).replace(/\.?0+$/u, "")}
                        <small>BPM</small>
                      </span>
                    </ListRow>
                  );
                })}
              </div>
            ) : (
              <EmptyState
                icon="bpm"
                title={t("chrome.global.timing.emptyTitle")}
                description={t("chrome.global.timing.empty")}
              />
            )}
          </div>
        </div>
      </div>
      {error && <InlineAlert className="global-timing-error">{error}</InlineAlert>}
      <FooterBar variant="compact" className="global-timing-footer">
        <Button
          type="button"
          variant="solid"
          block
          disabled={!chart || !runtime}
          onClick={addAtPlayhead}
        >
          <Icon name="plus" size={14} />
          <span className="redux-button-label">{t("editorPanels.inspector.form.bpm.add")}</span>
        </Button>
        <FooterActions>
          <Button
            type="button"
            variant="danger"
            disabled={!chart || entries.length <= 1}
            data-tip-title={t("editorPanels.inspector.form.bpm.delete")}
            onClick={removeSelected}
          >
            <Icon name="trash" size={14} />
            <span className="redux-button-label">
              {t("editorPanels.inspector.form.bpm.delete")}
            </span>
          </Button>
        </FooterActions>
      </FooterBar>
    </div>
  );
}

/**
 * The first timing-list row represents the chart-wide offset with the same row
 * primitive and value layout as a BPM entry. Clicking it opens the offset detail
 * face; editing stays there so the list remains a uniform read-only surface.
 */
function TimingOffsetRow({
  chart,
  selected,
  onOpenDetail,
}: {
  chart: Chart | null;
  selected: boolean;
  onOpenDetail?: (target: TimingInspectorTarget) => void;
}) {
  const { t } = useTranslation();
  const offset = Number(chart?.META.offset ?? 0);
  const value = Number.isFinite(offset) ? offset : 0;

  return (
    <ListRow
      as="button"
      type="button"
      selected={selected}
      className="global-timing-row"
      data-timing-offset
      onClick={() => {
        timingInspectorTarget.set("offset");
        onOpenDetail?.("offset");
      }}
    >
      <span className="global-timing-row-time">{t("editorPanels.inspector.form.bpm.offset")}</span>
      <span className="global-timing-row-bpm">
        {value}
        <small>{t("editorPanels.inspector.form.bpm.milliseconds")}</small>
      </span>
    </ListRow>
  );
}
