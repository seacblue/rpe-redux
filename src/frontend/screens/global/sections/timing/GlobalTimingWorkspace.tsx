/**
 * Timing workspace: the BPM overview, one unified timing list, and add/delete.
 *
 * The chart-wide offset and every BPM point share one listbox, so exactly one
 * timing target can be active at a time. Selecting a target delegates to
 * `TimingPageLayout`, which switches to the focused editor face.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "../../../../../i18n/react.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { InlineAlert } from "../../../../../design/components/alert/InlineAlert.tsx";
import { EmptyState } from "../../../../../design/components/empty-state/EmptyState.tsx";
import { ListRow } from "../../../../../design/components/list/ListRow.tsx";
import { useListbox } from "../../../../../design/patterns/list/useListbox.ts";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import type { ListboxOptionProps } from "../../../../../design/patterns/list/useListbox.ts";
import {
  compareBeats,
  beatValue,
  formatBeat,
  normalizeBeat,
  type Beat,
} from "../../../../../core/global/chart/timing/beat.ts";
import { chartContentRange } from "../../../../../core/global/chart/chartRange.ts";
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
import { FooterBar } from "../../../../../design/components/footer/FooterBar.tsx";

/** The list a chart without timing points renders; shared to keep the memo stable. */
const EMPTY_TIMING_POINTS: Chart["BPMList"] = [];

/** Renders the timing-point list and the add/delete controls. */
export function GlobalTimingWorkspace({
  onOpenDetail,
  playing = false,
}: {
  /** Opens the focused editor after a timing target is selected. */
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
  const pointSelection = Math.max(0, Math.min(selected, Math.max(0, entries.length - 1)));
  const activeListIndex = entries.length === 0 ? 0 : target === "offset" ? 0 : pointSelection + 1;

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
    if (target === "offset") {
      return;
    }
    const row = rowRefs.current.get(pointSelection);
    if (!row) {
      return;
    }
    const listRect = list.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    const top =
      list.scrollTop + rowRect.top - listRect.top - (list.clientHeight - rowRect.height) / 2;
    list.scrollTo({ top: Math.max(0, top), behavior: playing ? "smooth" : "auto" });
  }, [pointSelection, target, playing, entries.length]);

  /** Selects a timing point and moves the playhead to its chart time. */
  const selectPoint = (index: number): void => {
    selectTimingPoint(index, entries, chart, runtime);
    onOpenDetail?.("point");
  };
  const listbox = useListbox({
    count: entries.length + 1,
    selected: activeListIndex,
    onSelect: (index) => {
      if (index === 0) {
        timingInspectorTarget.set("offset");
        onOpenDetail?.("offset");
        return;
      }
      selectPoint(index - 1);
    },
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
    const index = pointSelection;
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
      <TimingBpmOverview chart={chart} entries={entries} revision={revision} />
      <div className="global-timing-body">
        <div className="global-timing-list-shell">
          <div ref={listRef} className="global-timing-list">
            <div className="global-timing-list-heading">
              <strong>{t("editorPanels.inspector.form.bpm.title")}</strong>
            </div>
            <div
              className="global-timing-bpm-list"
              role="listbox"
              aria-label={t("editorPanels.inspector.form.bpm.listLabel")}
              data-inline-shortcut-surface
              {...listbox.listProps}
            >
              <TimingOffsetRow
                chart={chart}
                selected={activeListIndex === 0}
                optionProps={listbox.optionProps(0)}
              />
              {entries.length ? (
                entries.map((entry, index) => (
                  <ListRow
                    key={`${index}:${entry.startTime.join(":")}:${entry.bpm}`}
                    ref={(row) => {
                      if (row) {
                        rowRefs.current.set(index, row);
                      } else {
                        rowRefs.current.delete(index);
                      }
                    }}
                    selected={activeListIndex === index + 1}
                    className="global-timing-row"
                    data-bpm-index={index}
                    {...listbox.optionProps(index + 1)}
                  >
                    <span className="global-timing-row-time">{formatBeat(entry.startTime)}</span>
                    <span className="global-timing-row-bpm">
                      {entry.bpm.toFixed(3).replace(/\.?0+$/u, "")}
                      <small>BPM</small>
                    </span>
                  </ListRow>
                ))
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
      </div>
      {error && <InlineAlert className="global-timing-error">{error}</InlineAlert>}
      <FooterBar className="global-timing-footer">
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
        <Button
          type="button"
          variant="danger"
          disabled={!chart || target !== "point" || entries.length <= 1}
          data-tip-title={t("editorPanels.inspector.form.bpm.delete")}
          onClick={removeSelected}
        >
          <Icon name="trash" size={14} />
          <span className="redux-button-label">{t("editorPanels.inspector.form.bpm.delete")}</span>
        </Button>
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
  optionProps,
}: {
  chart: Chart | null;
  selected: boolean;
  optionProps: ListboxOptionProps;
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
      {...optionProps}
    >
      <span className="global-timing-row-time">{t("editorPanels.inspector.form.bpm.offset")}</span>
      <span className="global-timing-row-bpm">
        {value}
        <small>{t("editorPanels.inspector.form.bpm.milliseconds")}</small>
      </span>
    </ListRow>
  );
}

/** Draws a compact step chart of the chart-wide BPM changes. */
function TimingBpmOverview({
  chart,
  entries,
  revision,
}: {
  chart: Chart | null;
  entries: Chart["BPMList"];
  revision: number;
}) {
  const { t } = useTranslation();
  const points = useMemo(
    () =>
      entries
        .map((entry) => ({ beat: beatValue(entry.startTime), bpm: entry.bpm }))
        .filter((entry) => Number.isFinite(entry.beat) && Number.isFinite(entry.bpm)),
    [entries],
  );
  const contentEnd = useMemo(() => chartContentRange(chart).endBeat, [chart, revision]);
  if (!points.length) {
    return null;
  }
  const firstBeat = points[0].beat;
  const lastBeat = points[points.length - 1].beat;
  const endBeat = Math.max(contentEnd ?? 0, lastBeat + Math.max(4, lastBeat - firstBeat));
  const minBpm = Math.min(...points.map((point) => point.bpm));
  const maxBpm = Math.max(...points.map((point) => point.bpm));
  const bpmPadding = Math.max(1, (maxBpm - minBpm) * 0.15);
  const minScale = Math.max(1, minBpm - bpmPadding);
  const maxScale = maxBpm + bpmPadding;
  const width = 320;
  const height = 112;
  const left = 10;
  const right = width - 10;
  const top = 10;
  const bottom = height - 12;
  const plotWidth = right - left;
  const plotHeight = bottom - top;
  const span = Math.max(1, endBeat - firstBeat);
  const xAt = (beat: number) => left + ((beat - firstBeat) / span) * plotWidth;
  const yAt = (bpm: number) => bottom - ((bpm - minScale) / (maxScale - minScale)) * plotHeight;
  let linePath = `M ${left} ${yAt(points[0].bpm)}`;
  for (const point of points.slice(1)) {
    linePath += ` H ${xAt(point.beat)} V ${yAt(point.bpm)}`;
  }
  linePath += ` H ${right}`;
  const fillPath = `${linePath} V ${bottom} H ${left} Z`;
  const formatBpm = (value: number) => value.toFixed(2).replace(/\.?0+$/u, "");
  return (
    <section
      className="global-timing-overview"
      aria-label={t("editorPanels.inspector.form.bpm.overview")}
    >
      <div className="global-timing-overview-plot">
        <span className="global-timing-overview-scale is-high">{formatBpm(maxBpm)}</span>
        <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-hidden="true">
          <line className="global-timing-overview-grid" x1={left} x2={right} y1={top} y2={top} />
          <line
            className="global-timing-overview-grid"
            x1={left}
            x2={right}
            y1={top + plotHeight / 2}
            y2={top + plotHeight / 2}
          />
          <line
            className="global-timing-overview-grid"
            x1={left}
            x2={right}
            y1={bottom}
            y2={bottom}
          />
          <path className="global-timing-overview-fill" d={fillPath} />
          <path className="global-timing-overview-line" d={linePath} />
          {points.map((point) => (
            <circle
              key={`${point.beat}:${point.bpm}`}
              className="global-timing-overview-point"
              cx={xAt(point.beat)}
              cy={yAt(point.bpm)}
              r="3"
            />
          ))}
        </svg>
        <span className="global-timing-overview-scale is-low">{formatBpm(minBpm)}</span>
      </div>
    </section>
  );
}
