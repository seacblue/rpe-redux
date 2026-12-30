/** Shows the current beat with three previous and four following audio beats. */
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
const LABEL_WIDTH = 120;
const ROW_HEIGHT = 22;
const WAVEFORM_HEIGHT = 7;
const SAMPLE_COUNT = 72;

type BeatCount = 4 | 8;

interface BeatSlot {
  index: number;
  startBeat: number;
  startSeconds: number;
  endSeconds: number;
}

interface TimingSubdivisionLine {
  slotIndex: number;
  fraction: number;
}

interface TimingPlayhead {
  slotIndex: number;
  fraction: number;
}

interface WaveformPoint {
  x: number;
  min: number;
  max: number;
}

interface BeatSlotModel {
  slots: BeatSlot[];
  subdivisionLines: TimingSubdivisionLine[];
  playhead: TimingPlayhead | null;
  currentBpm: number;
  hasTempo: boolean;
}

const BEAT_EPSILON = 1e-7;
const SUBDIVISION_LINE_INSET = 5;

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

/** Build one filled SVG path from one beat's cached waveform slice. */
function waveformPath(
  channels: readonly WaveformChannel[],
  data: AudioAnalysisData,
  slot: BeatSlot,
  left: number,
  right: number,
  center: number,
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
    (point) => `${point.x.toFixed(2)} ${(center - point.max * WAVEFORM_HEIGHT).toFixed(2)}`,
  );
  const lower = [...points]
    .reverse()
    .map((point) => `${point.x.toFixed(2)} ${(center - point.min * WAVEFORM_HEIGHT).toFixed(2)}`);
  return `M ${upper.join(" L ")} L ${lower.join(" L ")} Z`;
}

/**
 * Find fractional timing boundaries that fall inside the visible integer-beat rows.
 *
 * A BPM entry controls the half-open range from its start beat to the next entry.
 * The fractional part of that start beat is repeated once per integer beat in the
 * range as a visual guide; no beat is authored or inserted into the chart.
 */
function timingSubdivisionLines(
  entries: Chart["BPMList"],
  slots: readonly BeatSlot[],
): TimingSubdivisionLine[] {
  const sorted = [...entries]
    .map((entry) => beatValue(entry.startTime))
    .filter(Number.isFinite)
    .sort((left, right) => left - right);
  const segments = sorted.flatMap((startBeat, index) => {
    const endBeat = sorted[index + 1] ?? Number.POSITIVE_INFINITY;
    const fraction = startBeat - Math.floor(startBeat);
    if (
      !Number.isFinite(startBeat) ||
      endBeat <= startBeat + BEAT_EPSILON ||
      fraction <= BEAT_EPSILON ||
      fraction >= 1 - BEAT_EPSILON
    ) {
      return [];
    }
    return [{ startBeat, endBeat, fraction }];
  });
  const lines: TimingSubdivisionLine[] = [];
  for (const slot of slots) {
    for (const segment of segments) {
      const lineBeat = slot.startBeat + segment.fraction;
      if (
        lineBeat + BEAT_EPSILON >= segment.startBeat &&
        lineBeat < segment.endBeat - BEAT_EPSILON
      ) {
        lines.push({ slotIndex: slot.index, fraction: segment.fraction });
      }
    }
  }
  return lines;
}

/** Build beat boundaries in chart time and map them into the audio domain. */
function beatSlots(
  chart: Chart | null,
  runtime: ReturnType<typeof useEditorRuntime>,
  count: BeatCount,
): BeatSlotModel {
  if (!chart || !runtime || chart.BPMList.length === 0) {
    return { slots: [], subdivisionLines: [], playhead: null, currentBpm: 0, hasTempo: false };
  }
  const tempo = runtime.providers.session.tempo.get();
  const currentBeat = tempo.beat(runtime.providers.playback.chartSeconds());
  const leadBeats = count === 8 ? 3 : 0;
  const firstBeat = Math.max(0, Math.floor(currentBeat) - leadBeats);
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
  const playheadOffset = currentBeat - firstBeat;
  const playheadSlot = Math.floor(playheadOffset);
  const playhead =
    Number.isFinite(currentBeat) && playheadOffset >= 0 && playheadSlot < slots.length
      ? { slotIndex: playheadSlot, fraction: playheadOffset - playheadSlot }
      : null;
  let currentBpm = chart.BPMList[0]?.bpm ?? 0;
  for (const entry of chart.BPMList) {
    if (beatValue(entry.startTime) <= currentBeat + 1e-7) {
      currentBpm = entry.bpm;
    }
  }
  return {
    slots,
    subdivisionLines: timingSubdivisionLines(chart.BPMList, slots),
    playhead,
    currentBpm,
    hasTempo: slots.length > 0,
  };
}

/** Renders the current beat strip and optionally exposes its header controls. */
export function TimingBeatWaveform({
  chart,
  revision,
  showHeader = true,
}: {
  chart: Chart | null;
  revision: number;
  showHeader?: boolean;
}) {
  const runtime = useEditorRuntime();
  const [beatCount, setBeatCount] = useState<BeatCount>(8);
  const [analysis, setAnalysis] = useState<AudioAnalysisData | null>(
    () => runtime?.providers.timeline.audioAnalysis.data ?? null,
  );
  const [, setClockTick] = useState(0);
  const analysisState = runtime?.providers.timeline.audioAnalysis.state ?? "empty";

  useEffect(() => {
    const controller = runtime?.providers.timeline.audioAnalysis;
    if (!controller) {
      return undefined;
    }
    let disposed = false;
    // Start unsynchronised so a document replacement that already cleared the
    // controller cannot leave the previous document's local waveform visible.
    let previous: AudioAnalysisData | null | undefined;
    const poll = () => {
      if (disposed) {
        return;
      }
      if (controller.data !== previous) {
        previous = controller.data;
        setAnalysis(controller.data);
      }
      if (!controller.data) {
        if (controller.source != null) {
          void controller.ensureData().catch(() => undefined);
        }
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
        LABEL_WIDTH + 12,
        VIEWBOX_WIDTH - 12,
        slot.index * ROW_HEIGHT + ROW_HEIGHT / 2,
      ),
    }));
  }, [analysis, beatCount, model.slots]);

  return (
    <section className="timing-beat-waveform" aria-label={t("editorPanels.timingAlignment.title")}>
      {showHeader && (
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
      )}
      <div className="timing-beat-waveform-stage">
        <div className="timing-beat-waveform-labels" aria-hidden="true">
          {Array.from({ length: beatCount }, (_, index) => {
            const slot = model.slots[index];
            const isCurrent = model.playhead?.slotIndex === index;
            return (
              <span
                key={index}
                className={
                  isCurrent ? "timing-beat-waveform-label is-current" : "timing-beat-waveform-label"
                }
              >
                {slot?.startBeat ?? ""}
              </span>
            );
          })}
        </div>
        <svg
          viewBox={`0 0 ${VIEWBOX_WIDTH} ${beatCount * ROW_HEIGHT}`}
          role="img"
          aria-label={t("editorPanels.timingAlignment.waveform")}
          preserveAspectRatio="none"
        >
          {pathData.map(({ slot, path }) => (
            <path key={slot.index} className="timing-beat-waveform-path" d={path} />
          ))}
          {model.subdivisionLines.map((line) => {
            const x = LABEL_WIDTH + 12 + (VIEWBOX_WIDTH - LABEL_WIDTH - 24) * line.fraction;
            const top = line.slotIndex * ROW_HEIGHT;
            return (
              <line
                key={`${line.slotIndex}:${line.fraction}`}
                className="timing-beat-waveform-subdivision"
                x1={x}
                x2={x}
                y1={top + SUBDIVISION_LINE_INSET}
                y2={top + ROW_HEIGHT - SUBDIVISION_LINE_INSET}
              />
            );
          })}
          {model.playhead && (
            <line
              className="timing-beat-waveform-playhead"
              x1={LABEL_WIDTH + 12 + (VIEWBOX_WIDTH - LABEL_WIDTH - 24) * model.playhead.fraction}
              x2={LABEL_WIDTH + 12 + (VIEWBOX_WIDTH - LABEL_WIDTH - 24) * model.playhead.fraction}
              y1={model.playhead.slotIndex * ROW_HEIGHT + 1}
              y2={(model.playhead.slotIndex + 1) * ROW_HEIGHT - 1}
            />
          )}
        </svg>
        {!analysis && (
          <span className="timing-beat-waveform-empty">
            {analysisState === "loading"
              ? t("editorPanels.timingAlignment.waiting")
              : analysisState === "error"
                ? t("editorPanels.timingAlignment.error")
                : t("editorPanels.timingAlignment.empty")}
          </span>
        )}
      </div>
    </section>
  );
}
