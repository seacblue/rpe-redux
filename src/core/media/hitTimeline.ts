/**
 * Derives the absolute-time hit-sound trigger list from a chart's notes.
 *
 * Note types and custom hitsound names map to tap, drag, flick and custom offsets
 * on the chart's global BPM grid.
 */
import { isPlayableNoteRange, type Chart, type JudgeLine } from "../global/chart/chart.ts";
import type { TempoGrid } from "../global/chart/editing/editGrid.ts";
import { isNoiseLine } from "../global/chart/noise/noiseLineSettings.ts";
import { noteIsFake } from "../global/chart/optionalFeatures.ts";
import { tempoForBpmFactor } from "../global/chart/timing/tempo.ts";

/** A chart-derived sound trigger in absolute seconds. */
export interface HitTimelineEntry {
  time: number;
  sound: string;
}

/** Timing offset per sound kind, in seconds. */
export type HitSoundOffsetMap = Partial<Record<"tap" | "drag" | "flick" | "custom", number>>;

/** The built-in hit sound a note type plays when the note has no custom sound. */
export function defaultHitSound(type: number): "tap" | "drag" | "flick" {
  return type === 3 ? "flick" : type === 4 ? "drag" : "tap";
}

/** The note's authored custom hit sound, or undefined when it uses the type default. */
export function noteHitSound(note: {
  hitsound?: unknown;
  hitSound?: unknown;
  [extra: string]: unknown;
}): string | undefined {
  const value = note.hitsound || note.hitSound;
  return typeof value === "string" && value ? value : undefined;
}

/** True when a sound name already names a built-in note sound of the format. */
export function isBuiltInHitSound(value: unknown): boolean {
  return value === "tap" || value === "drag" || value === "flick" || value === "hold";
}

/** Resolve the offset for a note from either an offset pair or the kind map. */
function offsetFor(offsets: number[] | HitSoundOffsetMap, noteType: number, sound: string): number {
  if (Array.isArray(offsets)) {
    return noteType === 4 ? (offsets[1] ?? 0) : (offsets[0] ?? 0);
  }
  const kind = sound === "tap" || sound === "drag" || sound === "flick" ? sound : "custom";
  return offsets[kind] ?? 0;
}

/**
 * Build the sorted hit-sound triggers for a chart.
 *
 * Pass a `lineIndex` to include only that judge line. Offsets are added after the
 * chart's audio offset; each line maps its authored beats through its BPM factor. Fake notes
 * (`noteIsFake`), unplayable note ranges (`!isPlayableNoteRange`), and valid
 * version-2 noise lines (`isNoiseLine`) are skipped.
 */
export function hitTimeline(
  chart: Chart,
  tempo: TempoGrid,
  offsets: number[] | HitSoundOffsetMap = [0, 0],
  lineIndex: number | null = null,
): HitTimelineEntry[] {
  const entries: HitTimelineEntry[] = [];
  const chartOffsetSeconds = (chart.META?.offset ?? 0) / 1000;
  const judgeLines = Array.isArray(chart.judgeLineList) ? chart.judgeLineList : [];
  const lines: readonly (JudgeLine | null | undefined)[] =
    lineIndex === null || lineIndex === undefined
      ? judgeLines
      : typeof lineIndex === "number" &&
          Number.isInteger(lineIndex) &&
          lineIndex >= 0 &&
          lineIndex < judgeLines.length &&
          Object.hasOwn(judgeLines, lineIndex)
        ? [judgeLines[lineIndex]]
        : [];
  for (let lineSlot = 0; lineSlot < lines.length; lineSlot += 1) {
    if (!Object.hasOwn(lines, lineSlot)) {
      continue;
    }
    const line = lines[lineSlot];
    if (!line || typeof line !== "object" || isNoiseLine(line)) {
      continue;
    }
    const notes = Array.isArray(line.notes) ? line.notes : null;
    if (!notes) {
      continue;
    }
    const lineTempo = tempoForBpmFactor(tempo, line.bpmfactor ?? 1);
    for (let noteSlot = 0; noteSlot < notes.length; noteSlot += 1) {
      if (!Object.hasOwn(notes, noteSlot)) {
        continue;
      }
      const note = notes[noteSlot];
      if (!note || noteIsFake(note) || !isPlayableNoteRange(note)) {
        continue;
      }
      const noteType = Number(note.type);
      const custom = noteHitSound(note);
      const sound = custom ? (custom === "hold" ? "tap" : custom) : defaultHitSound(noteType);
      const time =
        lineTempo.seconds(note.startTime) +
        chartOffsetSeconds +
        offsetFor(offsets, noteType, sound);
      if (!Number.isFinite(time)) {
        continue;
      }
      entries.push({ time, sound });
    }
  }
  return entries.sort((left, right) => left.time - right.time);
}
