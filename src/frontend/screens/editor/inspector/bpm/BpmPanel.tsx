/**
 * The BPM pane: the selected timing point's attributes, the chart offset, a
 * playback-following metronome, and the BPM auto-detect entry, all reading the
 * shared BPM form request.
 *
 * The timing-point list lives on the global timing workspace; this pane only
 * edits the row selected there. The metronome is not a separate transport: it
 * swings and clicks from the live playback clock at the chart's current BPM.
 * The detector entry pins to the bottom of the pane in both modes. Offset mode
 * places its alignment action beside the detector entry in that same footer.
 */
import type { ReactNode } from "react";
import {
  chartWithBpmDraft,
  chartWithOffsetDraft,
} from "../../../../../core/global/chart/editing/drafts.ts";
import { formatBeat, type Beat } from "../../../../../core/global/chart/timing/beat.ts";
import { audioMixer } from "../../../../../core/media/audioMixer.ts";
import { t } from "../../../../../i18n/index.ts";
import { InlineAlert } from "../../../../../design/components/alert/InlineAlert.tsx";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { FieldRows } from "../../../../../design/components/field/FieldRows.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { InspectorEmpty } from "../InspectorEmpty.tsx";
import { BeatField } from "../beat/BeatField.tsx";
import type { BpmForm } from "./model.ts";
import metronomeBase from "./assets/metronome-base.png?inline";
import metronomeBridge from "./assets/metronome-bridge.png?inline";
import metronomeFace from "./assets/metronome-face.png?inline";
import metronomePivot from "./assets/metronome-pivot.png?inline";
import metronomePulse from "./assets/metronome-pulse.png?inline";
import metronomeRod from "./assets/metronome-rod.png?inline";
import metronomeShell from "./assets/metronome-shell.png?inline";
import metronomeWeight from "./assets/metronome-weight.png?inline";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "../../../../../i18n/react.ts";
import {
  useEditorRuntime,
  useEditorRuntimeValue,
} from "../../workspace/runtime/composition/EditorRuntime.tsx";
import { documents } from "../../workspace/document/lifecycle/service.ts";
import {
  getTimingDetectionPending,
  openTimingDetection,
  subscribeTimingDetectionPending,
} from "../../workspace/timingDetection/timingDetectionState.ts";
import type { Chart } from "../../../../../core/global/chart/chart.ts";
import {
  clampTimingSelection,
  timingPointSelection,
} from "../../../global/sections/timing/timingSelection.ts";
import { armOffsetAlign } from "./offsetAlign.ts";
import { errorMessage } from "../../../../../core/utils/errors.ts";
import { bpmAtBeat, readMetronomeBeat, sortedMetronomeEntries } from "./metronomeTiming.ts";

/** Renders the selected timing point, or the chart offset when `mode` says so. */
export function BpmPanel({
  showTitle = true,
  showAttributesTitle = true,
  mode = "point",
}: {
  showTitle?: boolean;
  showAttributesTitle?: boolean;
  mode?: "point" | "offset";
} = {}) {
  const bpm = useEditorRuntimeValue((runtime) => runtime.ui.bpmForm, null);
  const { t } = useTranslation();
  const empty = <InspectorEmpty>{t("chrome.inspector.timing.empty")}</InspectorEmpty>;
  let content: ReactNode;
  if (mode === "offset") {
    content = bpm ? <BpmOffset session={bpm.session} chart={bpm.chart} /> : empty;
  } else {
    content = (
      <>
        {showTitle && <div className="panel-title">{t("chrome.pane.bpm")}</div>}
        {bpm && bpm.chart.BPMList.length ? (
          <>
            <BpmAttributes
              session={bpm.session}
              chart={bpm.chart}
              showTitle={showAttributesTitle}
            />
          </>
        ) : (
          empty
        )}
      </>
    );
  }
  return (
    <div className="bpm-panel">
      <div className="bpm-panel-content">{content}</div>
      <TimingDetectFooter disabled={!bpm?.chart} showOffsetAlign={mode === "offset"} />
    </div>
  );
}

/**
 * The auto-detect entry for the chart this pane edits.
 *
 * It starts the detector in manual mode and, while a new chart waits for its
 * first audio track, explains how to supply that track. `disabled` keeps the
 * entry inert when no chart is open; the pending hint still shows if a stale
 * request outlives the chart.
 */
export function TimingDetectFooter({
  disabled,
  showOffsetAlign = false,
}: {
  disabled: boolean;
  showOffsetAlign?: boolean;
}) {
  const { t } = useTranslation();
  const runtime = useEditorRuntime();
  const pending = useSyncExternalStore(
    subscribeTimingDetectionPending,
    getTimingDetectionPending,
    getTimingDetectionPending,
  );
  const awaitingAudio = Boolean(
    pending && runtime && pending === runtime.getSession() && !runtime.audio.buffer,
  );
  return (
    <div className={`bpm-detect${showOffsetAlign ? " bpm-detect-with-align" : ""}`}>
      <div className="bpm-detect-actions">
        {showOffsetAlign && (
          <Button
            type="button"
            variant="outlined"
            block
            disabled={disabled || !runtime}
            onClick={() => armOffsetAlign(runtime)}
          >
            <Icon name="magnet" size={16} />
            <span className="redux-button-label">{t("editorPanels.inspector.form.bpm.align")}</span>
          </Button>
        )}
        <Button
          type="button"
          variant="solid"
          block
          className="bpm-detect-action"
          disabled={disabled || !runtime}
          onClick={() => openTimingDetection("manual")}
        >
          <Icon name="bpm" size={16} />
          <span className="redux-button-label">{t("editorPanels.timingDetection.button")}</span>
        </Button>
      </div>
      {awaitingAudio && (
        <InlineAlert
          tone="info"
          className="bpm-detect-pending"
          action={
            <Button type="button" variant="outlined" onClick={() => documents.pickMusic()}>
              {t("editorPanels.timingDetection.pendingPick")}
            </Button>
          }
        >
          {t("editorPanels.timingDetection.pendingHint")}
        </InlineAlert>
      )}
    </div>
  );
}

/** Formats a BPM readout without trailing zeroes. */
function metronomeLabel(bpm: number): string {
  return bpm.toFixed(2).replace(/\.?0+$/u, "");
}

/**
 * A real metronome: the pendulum follows the playback beat and the click is
 * generated only while audio is playing. The interactive view toggles the
 * shared editor transport instead of creating a second clock.
 */
export function Metronome({
  chart,
  enabled,
  interactive = false,
}: {
  chart: Chart;
  enabled: boolean;
  /** Makes the pendulum surface toggle the shared editor transport. */
  interactive?: boolean;
}) {
  const { t } = useTranslation();
  const runtime = useEditorRuntime();
  const pendulum = useRef<HTMLDivElement>(null);
  const pulse = useRef<HTMLDivElement>(null);
  const audio = useRef<AudioContext | null>(null);
  const lastBeat = useRef<number | null>(null);
  const bpmEntries = chart.BPMList;
  const entries = useMemo(() => sortedMetronomeEntries(bpmEntries), [bpmEntries]);
  const [bpm, setBpm] = useState(chart.BPMList[0]?.bpm ?? 120);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    const playback = runtime?.providers.playback;
    const tempoSource = runtime?.providers.session.tempo;
    if (!playback || !tempoSource) {
      return;
    }
    let frame = 0;
    let disposed = false;

    const click = (beatIndex: number) => {
      try {
        const externalVolume = audioMixer.snapshot().values.external;
        if (externalVolume <= 0) {
          beatPulse(pulse.current);
          return;
        }
        // Playback already owns a running context after the user starts the
        // transport, so the click is audible without a second autoplay unlock.
        // A chart without a track falls back to a metronome-owned context.
        const transportContext = runtime?.providers.preview.audio.context ?? null;
        const context = transportContext ?? audio.current ?? new AudioContext();
        if (!transportContext) {
          audio.current = context;
        }
        if (context.state === "suspended") {
          void context.resume().catch(() => {});
        }
        const now = context.currentTime;
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.frequency.value = beatIndex % 4 === 0 ? 1320 : 880;
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(0.16 * externalVolume, now + 0.002);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start(now);
        oscillator.stop(now + 0.08);
        beatPulse(pulse.current);
      } catch {
        // Audio may be unavailable or blocked; the pendulum still follows the beat.
      }
    };

    const tick = () => {
      if (disposed) {
        return;
      }
      const playing = playback.playback.audio.playing;
      setPlaying((previous) => (previous === playing ? previous : playing));
      const beat = (() => {
        try {
          // The source is stable, but its TempoMap is swapped after a commit.
          // Read it per frame instead of capturing one map for the whole loop.
          return readMetronomeBeat(tempoSource, playback.chartSeconds());
        } catch {
          return 0;
        }
      })();
      const currentBpm = bpmAtBeat(entries, beat);
      setBpm((previous) => (Math.abs(previous - currentBpm) > 0.005 ? currentBpm : previous));

      if (pendulum.current) {
        pendulum.current.style.transition = playing ? "none" : "transform 240ms ease";
        const angle = playing ? Math.sin((beat + 0.5) * Math.PI) * 13 : 0;
        pendulum.current.style.transform = `rotate(${angle}deg)`;
      }

      if (playing) {
        const index = Math.floor(beat + 1e-9);
        // A seek or tempo edit can move the beat by more than one step; resync
        // silently, so playback never fires a burst of late clicks.
        if (lastBeat.current === null || index < lastBeat.current || index > lastBeat.current + 1) {
          lastBeat.current = index;
        } else if (index > lastBeat.current) {
          click(index);
          lastBeat.current = index;
        }
      } else {
        lastBeat.current = null;
      }
      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      // The transport owns its context; only close the fallback this pane made.
      void audio.current?.close();
      audio.current = null;
      lastBeat.current = null;
    };
  }, [enabled, entries, runtime]);

  const togglePlayback = () => {
    if (!interactive || !runtime) {
      return;
    }
    void runtime.providers.playback.togglePlayback();
  };

  const stage = (
    <div
      className="bpm-metronome-stage"
      role="img"
      aria-label={t("editorPanels.inspector.metronome.title")}
    >
      <img className="bpm-metronome-layer" src={metronomeShell} alt="" aria-hidden="true" />
      <img className="bpm-metronome-layer" src={metronomeFace} alt="" aria-hidden="true" />
      <img className="bpm-metronome-layer" src={metronomeBase} alt="" aria-hidden="true" />
      <img className="bpm-metronome-layer" src={metronomeBridge} alt="" aria-hidden="true" />
      <div ref={pendulum} className="bpm-metronome-pendulum-layer" aria-hidden="true">
        <img className="bpm-metronome-layer" src={metronomeRod} alt="" />
        <img className="bpm-metronome-layer" src={metronomeWeight} alt="" />
      </div>
      <img className="bpm-metronome-layer" src={metronomePivot} alt="" aria-hidden="true" />
      <div ref={pulse} className="bpm-metronome-pulse-layer" aria-hidden="true">
        <img className="bpm-metronome-layer" src={metronomePulse} alt="" />
      </div>
    </div>
  );

  return (
    <div className="bpm-metronome">
      {interactive ? (
        <Button
          type="button"
          variant="plain"
          className="bpm-metronome-toggle"
          aria-label={
            playing
              ? t("editorPanels.inspector.metronome.pause")
              : t("editorPanels.inspector.metronome.resume")
          }
          aria-pressed={playing}
          onClick={togglePlayback}
        >
          {stage}
        </Button>
      ) : (
        stage
      )}
      <div className="bpm-metronome-readout">
        <span>{t("editorPanels.inspector.metronome.hint")}</span>
        <strong>{metronomeLabel(bpm)}</strong>
      </div>
    </div>
  );
}

/** A quick ring from the metronome pivot; the pendulum already carries the beat. */
function beatPulse(node: HTMLDivElement | null): void {
  if (!node || typeof node.animate !== "function") {
    return;
  }
  node.animate(
    [
      { opacity: 0.85, transform: "scale(1)" },
      { opacity: 0, transform: "scale(2.4)" },
    ],
    { duration: 280, easing: "ease-out" },
  );
}

/**
 * Attributes for the timing point selected in the workspace.
 *
 * The list lives on the left; this panel only edits the current row, which is
 * the same split an osu! timing screen uses. Both fields commit on blur.
 */
function BpmAttributes({
  session,
  chart,
  showTitle,
}: Pick<BpmForm, "session" | "chart"> & { showTitle: boolean }) {
  const { t } = useTranslation();
  const selected = useSyncExternalStore(
    timingPointSelection.subscribe,
    timingPointSelection.get,
    timingPointSelection.get,
  );
  const index = Math.max(0, Math.min(selected, Math.max(0, chart.BPMList.length - 1)));
  useEffect(() => {
    clampTimingSelection(chart.BPMList.length);
  }, [chart.BPMList.length]);
  const entry = chart.BPMList[index];
  const [draft, setDraft] = useState(() => ({
    source: entry,
    bpm: entry ? String(entry.bpm) : "",
  }));
  const [error, setError] = useState("");
  const bpm = draft.source === entry ? draft.bpm : entry ? String(entry.bpm) : "";
  if (draft.source !== entry) {
    setDraft({
      source: entry,
      bpm: entry ? String(entry.bpm) : "",
    });
    setError("");
  }
  if (!entry) {
    return <InspectorEmpty>{t("chrome.inspector.timing.empty")}</InspectorEmpty>;
  }
  const bpmRows = (nextBpm: string) =>
    chart.BPMList.map((item, current) => ({
      original: item,
      time: formatBeat(item.startTime),
      bpm: current === index ? nextBpm : String(item.bpm),
    }));
  const commitBpm = (rows: ReturnType<typeof bpmRows>, label: string): void => {
    session.commitChart(
      label,
      chartWithBpmDraft(chart, rows),
      session.selectionState(),
      undefined,
      { normalized: true },
    );
  };
  const applyTime = (beat: Beat): boolean => {
    try {
      commitBpm(
        chart.BPMList.map((item, current) => ({
          original: item,
          time: current === index ? formatBeat(beat) : formatBeat(item.startTime),
          bpm: String(item.bpm),
        })),
        t("editorPanels.inspector.form.bpm.title"),
      );
      setError("");
      return true;
    } catch (failure) {
      setError(errorMessage(failure));
      return false;
    }
  };
  const applyBpm = () => {
    try {
      commitBpm(bpmRows(bpm), t("editorPanels.inspector.form.bpm.title"));
      setError("");
    } catch (failure) {
      setError(errorMessage(failure));
    }
  };
  return (
    <div className="bpm-attributes">
      {showTitle && (
        <div className="bpm-attributes-head">
          <span>{t("editorPanels.inspector.form.bpm.attributes")}</span>
        </div>
      )}
      <FieldRows>
        <FieldRow
          layout="inline"
          label={t("editorPanels.inspector.form.bpm.time")}
          control={(id) => (
            <BeatField
              id={id}
              value={entry.startTime}
              onCommit={applyTime}
              className="bpm-attribute-beat"
              dataField="bpm-time"
            />
          )}
        />
        <FieldRow
          layout="inline"
          density="compact"
          htmlFor="bpm-attribute-value"
          label={t("editorPanels.inspector.form.bpm.value")}
          control={
            <Input
              id="bpm-attribute-value"
              type="number"
              step="any"
              value={bpm}
              onChange={(event) => {
                const value = event.currentTarget.value;
                setDraft({ source: entry, bpm: value });
              }}
              onBlur={applyBpm}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  event.currentTarget.blur();
                }
              }}
            />
          }
        />
      </FieldRows>
      {error && <InlineAlert className="bpm-error">{error}</InlineAlert>}
    </div>
  );
}

/**
 * Timing offset lives above the BPM list because it applies to the whole chart,
 * not to one entry. It commits as soon as the field is left, so the panel has no
 * apply button of its own.
 */
function BpmOffset({ session, chart }: Pick<BpmForm, "session" | "chart">) {
  const editorRuntime = useEditorRuntime();
  const source = chart.META;
  const [draft, setDraft] = useState(() => ({ source, value: String(source.offset ?? 0) }));
  const [error, setError] = useState("");
  const value = draft.source === source ? draft.value : String(source.offset ?? 0);
  if (draft.source !== source) {
    setDraft({ source, value: String(source.offset ?? 0) });
    setError("");
  }
  const apply = (nextValue = value) => {
    if (nextValue === String(source.offset ?? 0)) {
      setError("");
      return;
    }
    try {
      const next = chartWithOffsetDraft(session.chart, nextValue);
      session.commitChart(
        t("editorPanels.inspector.form.bpm.offsetCommit"),
        next,
        session.selectionState(),
        undefined,
        { normalized: true },
      );
      // The offset only remaps chart time onto the audio clock, so committing it
      // slides the chart under an unchanged audio position. Republish the derived
      // clocks instead of seeking: the playhead must stay where it is, and a
      // running transport keeps running.
      editorRuntime?.providers.playback.resync();
      setError("");
    } catch (failure) {
      setError(errorMessage(failure));
    }
  };
  return (
    <div className="bpm-offset-row">
      <FieldRow
        layout="inline"
        density="compact"
        htmlFor="bpm-offset"
        label={t("editorPanels.inspector.form.bpm.offset")}
        control={
          <Input
            id="bpm-offset"
            type="number"
            step="any"
            value={value}
            aria-invalid={Boolean(error)}
            onChange={(event) => setDraft({ source, value: event.currentTarget.value })}
            onBlur={() => apply()}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                event.currentTarget.blur();
              }
            }}
          />
        }
      />
      {error && <InlineAlert className="bpm-offset-error">{error}</InlineAlert>}
    </div>
  );
}
