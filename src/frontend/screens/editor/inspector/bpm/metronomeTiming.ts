/** Pure timing helpers used by the BPM metronome's live playback loop. */
import type { Chart } from "../../../../../core/global/chart/chart.ts";
import { beatValue } from "../../../../../core/global/chart/timing/beat.ts";
import type { TempoMap } from "../../../../../core/global/chart/timing/tempo.ts";

/** The stable tempo source retained by playback-facing consumers. */
export interface MetronomeTempoSource {
  get(): TempoMap;
}

/** Return BPM entries in chart order without retaining the chart's mutable array. */
export function sortedMetronomeEntries(entries: Chart["BPMList"]): Chart["BPMList"] {
  return [...entries].sort((left, right) => beatValue(left.startTime) - beatValue(right.startTime));
}

/** Read the current chart beat from the source at the moment of the sample. */
export function readMetronomeBeat(source: MetronomeTempoSource, seconds: number): number {
  return source.get().beat(seconds);
}

/** The BPM entry in force at a chart beat. */
export function bpmAtBeat(entries: Chart["BPMList"], beat: number): number {
  let current = entries[0]?.bpm ?? 120;
  for (const entry of entries) {
    if (beatValue(entry.startTime) <= beat + 1e-9) {
      current = entry.bpm;
    } else {
      break;
    }
  }
  return current;
}
