/**
 * The timing page: a list face that opens a focused timing editor.
 *
 * List/detail navigation lives here so selecting a timing target replaces the
 * list face without interrupting the 120 ms playback-follow loop.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useTranslation } from "../../../../../i18n/react.ts";
import { InspectorPage } from "../../../../chrome/inspectorPage/InspectorPage.tsx";
import { beatValue } from "../../../../../core/global/chart/timing/beat.ts";
import type { Chart } from "../../../../../core/global/chart/chart.ts";
import { useEditorRuntime } from "../../../editor/workspace/runtime/composition/EditorRuntime.tsx";
import { useGlobalChartRevision } from "../../useGlobalChart.ts";
import { GlobalTimingInspector } from "./GlobalTimingInspector.tsx";
import { GlobalTimingWorkspace } from "./GlobalTimingWorkspace.tsx";
import { TimingBeatWaveform } from "./TimingBeatWaveform.tsx";
import { Metronome } from "../../../editor/inspector/bpm/BpmPanel.tsx";
import {
  timingInspectorTarget,
  timingPageView,
  timingPointSelection,
  type TimingInspectorTarget,
} from "./timingSelection.ts";

/** The list a chart without timing points renders; shared to keep the memo stable. */
const EMPTY_TIMING_POINTS: Chart["BPMList"] = [];

/** Follow the active BPM row while list/detail navigation changes the visible face. */
function useTimingPlaybackSelection(
  entries: Chart["BPMList"],
  runtime: ReturnType<typeof useEditorRuntime>,
): boolean {
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const playback = runtime?.providers.playback;
    const tempo = runtime?.providers.session.tempo;
    if (!playback || !tempo || entries.length === 0) {
      return undefined;
    }
    const timer = window.setInterval(() => {
      const active = playback.playback.audio.playing;
      setPlaying((current) => (current === active ? current : active));
      if (!active) {
        return;
      }
      const beat = tempo.get().beat(playback.chartSeconds());
      let index = 0;
      let best = Number.NEGATIVE_INFINITY;
      for (let current = 0; current < entries.length; current += 1) {
        const start = beatValue(entries[current].startTime);
        if (start <= beat + 1e-6 && start >= best) {
          best = start;
          index = current;
        }
      }
      if (timingPointSelection.get() !== index) {
        timingPointSelection.set(index);
      }
    }, 120);
    return () => window.clearInterval(timer);
  }, [entries, runtime]);

  return playing;
}

/** Places the timing list and focused editor behind one page-level navigation state. */
export function TimingPageLayout() {
  const { chart, revision } = useGlobalChartRevision();
  const runtime = useEditorRuntime();
  const { t } = useTranslation();
  const pageView = useSyncExternalStore(
    timingPageView.subscribe,
    timingPageView.get,
    timingPageView.get,
  );
  const entries = useMemo(
    () => chart?.BPMList ?? EMPTY_TIMING_POINTS,
    // `revision` invalidates the memo when a paged chart keeps its facade object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chart, revision],
  );
  const playing = useTimingPlaybackSelection(entries, runtime);

  const openDetail = (target: TimingInspectorTarget): void => {
    timingInspectorTarget.set(target);
    timingPageView.set("detail");
  };

  return (
    <div className="global-timing-page" data-view={pageView}>
      <InspectorPage key={pageView}>
        <div className="global-timing-split">
          {pageView === "list" ? (
            <div className="global-timing-top">
              <TimingBeatWaveform chart={chart} revision={revision} showHeader={false} />
              <section
                className="global-timing-metronome-pane"
                aria-label={t("editorPanels.inspector.metronome.title")}
              >
                {chart && chart.BPMList.length > 0 && runtime ? (
                  <Metronome chart={chart} enabled interactive />
                ) : (
                  <span className="global-timing-metronome-empty">
                    {t("chrome.inspector.timing.empty")}
                  </span>
                )}
              </section>
            </div>
          ) : null}
          <div className="global-timing-main">
            {pageView === "detail" ? (
              <GlobalTimingInspector onBack={() => timingPageView.set("list")} />
            ) : (
              <GlobalTimingWorkspace onOpenDetail={openDetail} playing={playing} />
            )}
          </div>
        </div>
      </InspectorPage>
    </div>
  );
}
