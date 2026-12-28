/**
 * Sparse-safe RPE chart inspection shared by the Official and PEC exporters.
 *
 * Both exporters need the same own-line scan, note time span, and content
 * duration before their format-specific sampling starts. These helpers stay
 * format-neutral so an edge case fixed here applies to every interchange
 * writer, while coordinates, grids, and warning text remain with each format.
 */
import type { Chart, JudgeLine, JudgeLineNote } from "../chart.ts";
import { isNoiseLine } from "../noise/noiseLineSettings.ts";
import { isDenseBeat } from "../timing/beat.ts";
import type { TempoSource } from "../timing/tempo.ts";
import { tempoForBpmFactor } from "../timing/tempo.ts";
import { RPE_NOTE_TO_OFFICIAL, RPE_NOTE_TO_PEC } from "./common.ts";

/** One own valid judge line together with its original chart slot index. */
export interface IndexedJudgeLine {
  line: JudgeLine;
  index: number;
  hasInvalidNotes: boolean;
}

/** Neutral judge line used to fill missing slots when compiling sparse charts. */
const EMPTY_COMPILE_LINE: JudgeLine = Object.freeze<JudgeLine>({
  Name: "",
  bpmfactor: 1,
  father: -1,
  zOrder: 0,
  eventLayers: [],
  notes: [],
});

/** Shadow one property on `obj` via prototype delegation without mutating it. */
export function shadowProp<T extends object, K extends string & keyof T>(
  obj: T,
  key: K,
  val: T[K],
): T {
  return Object.create(obj, {
    [key]: { value: val, enumerable: true, configurable: true, writable: true },
  }) as T;
}

/**
 * Collect own valid judge-line objects from `chart.judgeLineList`, skipping
 * sparse holes, nullish/non-object entries, and `Array.prototype` properties.
 *
 * When any slot is missing, invalid, or has non-array `notes`, also returns an
 * index-preserving sanitized line list for `SceneRuntime.compile` without
 * mutating the chart.
 */
export function ownChartLines(chart: Chart): {
  entries: IndexedJudgeLine[];
  compileLines: JudgeLine[] | null;
} {
  const rawLines = chart.judgeLineList;
  if (!Array.isArray(rawLines)) {
    return { entries: [], compileLines: [] };
  }
  const entries: IndexedJudgeLine[] = [];
  let needsSanitized = false;
  for (let index = 0; index < rawLines.length; index += 1) {
    const line = Object.hasOwn(rawLines, index) ? rawLines[index] : null;
    if (!line || typeof line !== "object") {
      needsSanitized = true;
      continue;
    }
    const notes = line.notes;
    const hasInvalidNotes = notes != null && !Array.isArray(notes);
    needsSanitized ||= hasInvalidNotes;
    entries.push({ line, index, hasInvalidNotes });
  }
  if (!needsSanitized) {
    return { entries, compileLines: null };
  }
  if (!entries.length) {
    return { entries, compileLines: [] };
  }
  const compileLines = Array.from({ length: rawLines.length }, () => EMPTY_COMPILE_LINE);
  for (const { line, index, hasInvalidNotes } of entries) {
    compileLines[index] = hasInvalidNotes ? shadowProp(line, "notes", []) : line;
  }
  return { entries, compileLines };
}

const SUPPORTED_RPE_NOTE_TYPES = new Set(
  [...Object.keys(RPE_NOTE_TO_OFFICIAL), ...Object.keys(RPE_NOTE_TO_PEC)]
    .map(Number)
    .filter(
      (type) => Object.hasOwn(RPE_NOTE_TO_OFFICIAL, type) && Object.hasOwn(RPE_NOTE_TO_PEC, type),
    ),
);

/** Resolve an RPE note type into its numeric code, or null for an unknown kind. */
export function resolveRpeNoteType(rawType: unknown): number | null {
  let parsed: number;
  if (typeof rawType === "number") {
    parsed = rawType;
  } else if (typeof rawType === "string") {
    const trimmed = rawType.trim();
    if (trimmed.length === 0) {
      return null;
    }
    parsed = Number(trimmed);
  } else {
    return null;
  }
  return Number.isInteger(parsed) && SUPPORTED_RPE_NOTE_TYPES.has(parsed) ? parsed : null;
}

/**
 * Resolve one note's `[start, end]` seconds without reading `endTime` on non-Holds.
 *
 * Returns null for nullish/non-object entries, unrecognized note types, or notes
 * without a valid finite `startTime`. Holds clamp missing, malformed, or reversed
 * `endTime` values to `start`.
 */
export function noteTimeSpan(
  note: JudgeLineNote | null | undefined,
  tempo: TempoSource,
): { start: number; end: number } | null {
  if (!note || typeof note !== "object") {
    return null;
  }
  const noteType = resolveRpeNoteType(note.type);
  if (noteType === null) {
    return null;
  }
  const startTime = note.startTime;
  if (!isDenseBeat(startTime)) {
    return null;
  }
  const start = tempo.seconds(startTime);
  if (!Number.isFinite(start)) {
    return null;
  }
  if (noteType !== 2) {
    return { start, end: start };
  }
  const endTime = note.endTime;
  if (isDenseBeat(endTime)) {
    const rawEnd = tempo.seconds(endTime);
    if (Number.isFinite(rawEnd) && rawEnd > start) {
      return { start, end: rawEnd };
    }
  }
  return { start, end: start };
}

/** Visit every playable note span on a non-noise line, skipping sparse holes. */
export function forEachNoteSpan(
  line: JudgeLine,
  tempo: TempoSource,
  visit: (span: { start: number; end: number }) => void,
): void {
  if (isNoiseLine(line) || !Array.isArray(line.notes)) {
    return;
  }
  for (let noteIndex = 0; noteIndex < line.notes.length; noteIndex += 1) {
    if (!Object.hasOwn(line.notes, noteIndex)) {
      continue;
    }
    const span = noteTimeSpan(line.notes[noteIndex], tempo);
    if (span) {
      visit(span);
    }
  }
}

/** Maximum chart time in seconds across every event layer and playable note. */
export function chartSeconds(entries: readonly IndexedJudgeLine[], tempo: TempoSource): number {
  let maximum = 0;
  for (const { line } of entries) {
    const lineTempo = tempoForBpmFactor(tempo, line.bpmfactor ?? 1);
    for (const layer of [...(line.eventLayers ?? []), line.extended]) {
      for (const events of Object.values(layer ?? {})) {
        for (const event of events ?? []) {
          maximum = Math.max(maximum, lineTempo.seconds(event.endTime));
        }
      }
    }
    forEachNoteSpan(line, lineTempo, (span) => {
      maximum = Math.max(maximum, span.end);
    });
  }
  return maximum;
}
