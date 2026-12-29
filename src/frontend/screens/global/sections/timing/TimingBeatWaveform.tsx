/** Shows the next four or eight tempo-aligned audio beats for timing edits. */
import { useEffect, useMemo, useState } from "react";
import { Button } from "../../../../../design/components/button/Button.tsx";
import {
  shapeWaveform,
  type AudioAnalysisData,
  type WaveformChannel,
} from "../../../../../core/media/audioAnalysis.ts";
import { beatValue } from "../../../../../core/global/chart/timing/beat.ts";
import type { Chart } from "../../../../../core/global/chart/chart.ts";
import { t } from "../../../../../i18n/index.ts";
import { useEditorRuntime } from "../../../editor/workspace/runtime/composition/EditorRuntime.tsx";

const VIEWBOX_WIDTH = 1000;
const VIEWBOX_HEIGHT = 220;
const WAVEFORM_CENTER = 112;
const WAVEFORM_HEIGHT = 76;
const SAMPLE_COUNT = 72;

type BeatCount = 4 | 8;

interface BeatSlot {
  index: number;
  startBeat: number;
  startSeconds: number;
  endSeconds: number;
}

interface WaveformPoint {
  x: number;
  min: number;
  max: number;
}

/** Clamp a sample to the normalized waveform domain. */
function normalizedSample(value: number, curve: number): number {
  return Math.max(-1, Math.min(1, shapeWaveform(value, curve)));
}

/** Read one local min/max envelope from the cached full-track waveform. */
function sampleChannel(
  channel: WaveformChannel,
  duration: number,
  fromSeconds: number,
  toSeconds: number,
): { min: number; max: number } {
  const length = Math.min(channel.min.length, channel.max.length);
  if (length === 0 || duration <= 0) {
    return { min: 0, max: 0 };
  }
  const lowSeconds = Math.min(fromSeconds, toSeconds);
  const highSeconds = Math.max(fromSeconds, toSeconds);
  if (highSeconds < 0 || lowSeconds > duration) {
    return { min: 0, max: 0 };
  }
  const low = Math.max(0, Math.min(1, lowSeconds / duration)) * (length - 1);
  const high = Math.max(0, Math.min(1, highSeconds / duration)) * (length - 1);
  const start = Math.floor(low);
  const end = Math.max(start, Math.min(length - 1, Math.ceil(high)));
  let minimum = Number.POSITIVE_INFINITY;
  let maximum = Number.NEGATIVE_INFINITY;
  for (let index = start; index <= end; index += 1) {
    minimum = Math.min(minimum, channel.min[index] ?? 0);
    maximum = Math.max(maximum, channel.max[index] ?? 0);
  }
  if (!Number.isFinite(minimum) || !Number.isFinite(maximum)) {
    return { min: 0, max: 0 };
  }
  return { min: minimum, max: maximum };
}

/** Build one filled SVG path from a future beat's cached waveform slice. */
function waveformPath(
  channels: readonly WaveformChannel[],
  data: AudioAnalysisData,
  slot: BeatSlot,
  left: number,
  right: number,
): string {
  const points: WaveformPoint[] = [];
  const span = slot.endSeconds - slot.startSeconds;
  for (let index = 0; index <= SAMPLE_COUNT; index += 1) {
    const fraction = index / SAMPLE_COUNT;
    const from = slot.startSeconds + span * fraction;
    const to = slot.startSeconds + span * ((index + 1) / SAMPLE_COUNT);
    const leftSample = sampleChannel(channels[0], data.duration, from, to);
    const rightSample = channels[1]
      ? sampleChannel(channels[1], data.duration, from, to)
      : leftSample;
    points.push({
      x: left + (right - left) * fraction,
      min: normalizedSample(Math.min(leftSample.min, rightSample.min), 1),
      max: normalizedSample(Math.max(leftSample.max, rightSample.max), 1),
    });
  }
  const upper = points.map(
    (point) =>
      `${point.x.toFixed(2)} ${(WAVEFORM_CENTER - point.max * WAVEFORM_HEIGHT).toFixed(2)}`,
  );
  const lower = [...points]
    .reverse()
    .map(
      (point) =>
        `${point.x.toFixed(2)} ${(WAVEFORM_CENTER - point.min * WAVEFORM_HEIGHT).toFixed(2)}`,
    );
  return `M ${upper.join(" L ")} L ${lower.join(" L ")} Z`;
}

/** Build beat boundaries in chart time and map them into the audio domain. */
function beatSlots(
  chart: Chart | null,
  runtime: ReturnType<typeof useEditorRuntime>,
  count: BeatCount,
): { slots: BeatSlot[]; currentBpm: number; hasTempo: boolean } {
  if (!chart || !runtime || chart.BPMList.length === 0) {
    return { slots: [], currentBpm: 0, hasTempo: false };
  }
  const tempo = runtime.providers.session.tempo.get();
  const currentBeat = tempo.beat(runtime.providers.playback.chartSeconds());
  const firstBeat = Math.max(0, Math.ceil(currentBeat - 1e-7));
  const offset = runtime.audioOffsetSeconds();
  const slots: BeatSlot[] = [];
  for (let index = 0; index < count; index += 1) {
    const startBeat = firstBeat + index;
    const startChartSeconds = tempo.seconds(startBeat);
    const endChartSeconds = tempo.seconds(startBeat + 1);
    if (!Number.isFinite(startChartSeconds) || !Number.isFinite(endChartSeconds)) {
      continue;
    }
    slots.push({
      index,
      startBeat,
      startSeconds: startChartSeconds + offset,
      endSeconds: endChartSeconds + offset,
    });
  }
  let currentBpm = chart.BPMList[0]?.bpm ?? 0;
  for (const entry of chart.BPMList) {
    if (beatValue(entry.startTime) <= firstBeat + 1e-7) {
      currentBpm = entry.bpm;
    }
  }
  return { slots, currentBpm, hasTempo: slots.length > 0 };
}

/** Renders the osu!-style future beat strip and its four/eight beat selector. */
export function TimingBeatWaveform({ chart, revision }: { chart: Chart | null; revision: number }) {
  const runtime = useEditorRuntime();
  const [beatCount, setBeatCount] = useState<BeatCount>(4);
  const [analysis, setAnalysis] = useState<AudioAnalysisData | null>(
    () => runtime?.providers.timeline.audioAnalysis.data ?? null,
  );
  const [, setClockTick] = useState(0);

  useEffect(() => {
    const controller = runtime?.providers.timeline.audioAnalysis;
    if (!controller) {
      return undefined;
    }
    let disposed = false;
    let previous = controller.data;
    const poll = () => {
      if (disposed) {
        return;
      }
      if (!controller.data) {
        if (previous) {
          previous = null;
          setAnalysis(null);
        }
        void controller.ensureData().catch(() => undefined);
      }
      if (controller.data && controller.data !== previous) {
        previous = controller.data;
        setAnalysis(controller.data);
      }
      setClockTick((value) => value + 1);
    };
    poll();
    const timer = window.setInterval(poll, 120);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [runtime, revision]);

  const model = beatSlots(chart, runtime, beatCount);
  const pathData = useMemo(() => {
    if (!analysis) {
      return [];
    }
    return model.slots.map((slot) => ({
      slot,
      path: waveformPath(
        analysis.channels > 1 ? [analysis.left, analysis.right] : [analysis.left],
        analysis,
        slot,
        (slot.index / beatCount) * VIEWBOX_WIDTH + 12,
        ((slot.index + 1) / beatCount) * VIEWBOX_WIDTH - 12,
      ),
    }));
  }, [analysis, beatCount, model.slots]);

  return (
    <section className="timing-beat-waveform" aria-label={t("editorPanels.timingAlignment.title")}>
      <header className="timing-beat-waveform-header">
        <div>
          <h2>{t("editorPanels.timingAlignment.title")}</h2>
          <span>
            {model.currentBpm > 0
              ? `${model.currentBpm.toFixed(2).replace(/\.?0+$/u, "")} BPM`
              : t("editorPanels.timingAlignment.waiting")}
          </span>
        </div>
        <div
          className="timing-beat-waveform-controls"
          aria-label={t("editorPanels.timingAlignment.range")}
        >
          {[4, 8].map((value) => {
            const next = value as BeatCount;
            return (
              <Button
                key={next}
                type="button"
                size="sm"
                variant={beatCount === next ? "solid" : "ghost"}
                aria-pressed={beatCount === next}
                onClick={() => setBeatCount(next)}
              >
                {t(
                  next === 4
                    ? "editorPanels.timingAlignment.beats4"
                    : "editorPanels.timingAlignment.beats8",
                )}
              </Button>
            );
          })}
        </div>
      </header>
      <div className="timing-beat-waveform-stage">
        <svg
          viewBox={`0 0 ${VIEWBOX_WIDTH} ${VIEWBOX_HEIGHT}`}
          role="img"
          aria-label={t("editorPanels.timingAlignment.waveform")}
          preserveAspectRatio="none"
        >
          <line
            className="timing-beat-waveform-center"
            x1="0"
            x2={VIEWBOX_WIDTH}
            y1={WAVEFORM_CENTER}
            y2={WAVEFORM_CENTER}
          />
          {Array.from({ length: beatCount + 1 }, (_, index) => {
            const x = (index / beatCount) * VIEWBOX_WIDTH;
            return (
              <g key={index}>
                <line
                  className={
                    index === 0
                      ? "timing-beat-waveform-boundary is-current"
                      : "timing-beat-waveform-boundary"
                  }
                  x1={x}
                  x2={x}
                  y1="12"
                  y2="208"
                />
                {index < beatCount && (
                  <text className="timing-beat-waveform-label" x={x + 12} y="28">
                    {index + 1}
                  </text>
                )}
              </g>
            );
          })}
          {pathData.map(({ slot, path }) => (
            <path key={slot.index} className="timing-beat-waveform-path" d={path} />
          ))}
        </svg>
        {!analysis && (
          <span className="timing-beat-waveform-empty">
            {model.hasTempo
              ? t("editorPanels.timingAlignment.waiting")
              : t("editorPanels.timingAlignment.empty")}
          </span>
        )}
      </div>
    </section>
  );
}
