/**
 * Notes that share a judge time.
 *
 * Two notes are simultaneous when their start maps to the same microsecond of
 * chart time across every judge line. Notes on different lines share one global
 * BPM grid; `bpmfactor` only changes a Hold's hit-effect pulse rate, so it never
 * separates notes judged at the same instant. Both the timeline (which marks
 * them) and the preview (which draws their connector) read this fact.
 *
 * `SimultaneousNotesCache` is the incremental form: it keeps per-line times and
 * a multi-set of counts, so a redraw after one line's notes were replaced only
 * revisits that line.
 */
import { isPlayableNoteRange, type JudgeLineNote } from "../chart.ts";
import { isNoiseLine } from "../noise/noiseLineSettings.ts";
import type { TempoSource } from "../timing/events.ts";
import { tempoForBpmFactor } from "../timing/tempo.ts";

/** Structural shape of one judge line accepted by simultaneous-note queries. */
export interface SimultaneousLineInput<T extends JudgeLineNote = JudgeLineNote> {
  readonly id?: string;
  readonly notes?: readonly T[];
  readonly bpmfactor?: number;
  readonly _reduxNoiseLine?: unknown;
}

/** Structural shape of a chart accepted by simultaneous-note queries. */
export interface SimultaneousChartInput<T extends JudgeLineNote = JudgeLineNote> {
  readonly judgeLineList?: readonly (SimultaneousLineInput<T> | null | undefined)[];
}

/** Resolve a playable note's start time in chart microseconds, or null when excluded. */
function noteTimeMicros(note: JudgeLineNote | undefined, tempo: TempoSource): number | null {
  if (!note || !isPlayableNoteRange(note)) {
    return null;
  }
  const seconds = tempo.seconds(note.startTime);
  if (!Number.isFinite(seconds)) {
    return null;
  }
  const micros = Math.round(seconds * 1000000);
  return Number.isFinite(micros) ? micros : null;
}

/**
 * Return every note whose start shares a chart time with another note.
 *
 * Times are compared at microsecond resolution across all non-noise judge lines;
 * unplayable note ranges (such as reversed Holds) are excluded while fake notes
 * remain eligible.
 */
export function simultaneousNotes<T extends JudgeLineNote>(
  chart: SimultaneousChartInput<T>,
  tempo: TempoSource,
): Set<T> {
  const counts = new Map<number, number>();
  const times = new Map<T, number>();
  const lines = Array.isArray(chart.judgeLineList) ? chart.judgeLineList : [];
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    if (!Object.hasOwn(lines, lineIndex)) {
      continue;
    }
    const line = lines[lineIndex];
    if (typeof line !== "object" || line === null || isNoiseLine(line)) {
      continue;
    }
    const notes = Array.isArray(line.notes) ? line.notes : null;
    if (!notes) {
      continue;
    }
    const lineTempo = tempoForBpmFactor(tempo, line.bpmfactor ?? 1);
    for (let noteIndex = 0; noteIndex < notes.length; noteIndex += 1) {
      if (!Object.hasOwn(notes, noteIndex)) {
        continue;
      }
      const note = notes[noteIndex];
      const time = noteTimeMicros(note, lineTempo);
      if (time === null) {
        continue;
      }
      times.set(note, time);
      counts.set(time, (counts.get(time) ?? 0) + 1);
    }
  }
  return new Set(
    [...times].filter(([, time]) => (counts.get(time) ?? 0) > 1).map(([note]) => note),
  );
}

/** A line's cached note times and the note array snapshot they were computed from. */
interface CachedLineTimes<T extends JudgeLineNote> {
  notes: readonly T[] | undefined;
  length: number;
  factor: number;
  entries: Array<[T, number]>;
}

/** True when `next` keeps every previous raw slot by identity as its prefix. */
function appendsTo<T extends JudgeLineNote>(
  previous: readonly T[] | undefined,
  previousLength: number,
  next: readonly T[] | undefined,
): boolean {
  if (!previous || !next || previous === next || next.length < previousLength) {
    return false;
  }
  if (previous.length !== previousLength) {
    return false;
  }
  for (let index = 0; index < previousLength; index += 1) {
    const prevOwn = Object.hasOwn(previous, index);
    const nextOwn = Object.hasOwn(next, index);
    if (prevOwn !== nextOwn || (prevOwn && previous[index] !== next[index])) {
      return false;
    }
  }
  return true;
}

/** Incremental per-line cache for simultaneous-note detection. */
export class SimultaneousNotesCache<T extends JudgeLineNote = JudgeLineNote> {
  private tempo: TempoSource | null = null;
  /** Stable line id when present, bucketed so duplicate ids or line refs never collide. */
  private readonly lines = new Map<object | string, CachedLineTimes<T>[]>();
  private readonly groups = new Map<number, Map<T, number>>();
  private readonly counts = new Map<number, number>();
  private readonly simultaneous = new Set<T>();

  /** Forget every cached line, time and result. */
  clear(): void {
    this.tempo = null;
    this.lines.clear();
    this.groups.clear();
    this.counts.clear();
    this.simultaneous.clear();
  }

  /**
   * Refresh the cache for `chart` and return the simultaneous-note set.
   *
   * Only lines whose note array or noise-line state changed are recomputed;
   * changing the tempo source clears the cache.
   */
  update(chart: SimultaneousChartInput<T>, tempo: TempoSource): Set<T> {
    if (this.tempo !== tempo) {
      this.clear();
      this.tempo = tempo;
    }
    const seenCounts = new Map<object | string, number>();
    const judgeLines = Array.isArray(chart.judgeLineList) ? chart.judgeLineList : [];
    for (let lineIndex = 0; lineIndex < judgeLines.length; lineIndex += 1) {
      if (!Object.hasOwn(judgeLines, lineIndex)) {
        continue;
      }
      const line = judgeLines[lineIndex];
      if (typeof line !== "object" || line === null || isNoiseLine(line)) {
        continue;
      }
      const key = typeof line.id === "string" && line.id.length > 0 ? line.id : line;
      const slot = seenCounts.get(key) ?? 0;
      seenCounts.set(key, slot + 1);
      const bucket = this.lines.get(key);
      const cached = bucket && slot < bucket.length ? bucket[slot] : undefined;
      const notes = Array.isArray(line.notes) ? line.notes : undefined;
      const notesLength = notes?.length ?? 0;
      const factor =
        Number.isFinite(Number(line.bpmfactor)) && Number(line.bpmfactor) > 0
          ? Number(line.bpmfactor)
          : 1;
      if (
        cached &&
        cached.notes === notes &&
        cached.length === notesLength &&
        cached.factor === factor
      ) {
        continue;
      }
      if (cached && notes && appendsTo(cached.notes, cached.length, notes)) {
        // Placement appends to the same line. The cached note times are still
        // valid and only the new notes need a tempo lookup and a group update.
        const entries = cached.entries;
        for (let index = cached.length; index < notesLength; index += 1) {
          if (!Object.hasOwn(notes, index)) {
            continue;
          }
          const note = notes[index];
          const time = noteTimeMicros(note, tempoForBpmFactor(tempo, factor));
          if (time === null) {
            continue;
          }
          entries.push([note, time]);
          this.add(note, time);
        }
        bucket![slot] = { notes, length: notesLength, factor, entries };
        continue;
      }
      if (cached) {
        this.remove(cached.entries);
      }
      const entries: Array<[T, number]> = [];
      if (notes) {
        for (let index = 0; index < notesLength; index += 1) {
          if (!Object.hasOwn(notes, index)) {
            continue;
          }
          const note = notes[index];
          const time = noteTimeMicros(note, tempoForBpmFactor(tempo, factor));
          if (time === null) {
            continue;
          }
          entries.push([note, time]);
          this.add(note, time);
        }
      }
      if (bucket) {
        bucket[slot] = { notes, length: notesLength, factor, entries };
      } else {
        this.lines.set(key, [{ notes, length: notesLength, factor, entries }]);
      }
    }
    for (const [key, bucket] of this.lines) {
      const kept = seenCounts.get(key) ?? 0;
      if (kept === 0) {
        for (const cached of bucket) {
          this.remove(cached.entries);
        }
        this.lines.delete(key);
      } else if (kept < bucket.length) {
        for (let index = kept; index < bucket.length; index += 1) {
          this.remove(bucket[index].entries);
        }
        bucket.length = kept;
      }
    }
    return this.simultaneous;
  }

  /** Register one note occurrence and mark its time group as simultaneous. */
  private add(note: T, time: number): void {
    let group = this.groups.get(time);
    if (!group) {
      group = new Map();
      this.groups.set(time, group);
    }
    const total = this.counts.get(time) ?? 0;
    group.set(note, (group.get(note) ?? 0) + 1);
    this.counts.set(time, total + 1);
    if (total === 1) {
      for (const member of group.keys()) {
        this.simultaneous.add(member);
      }
    } else if (total > 1) {
      this.simultaneous.add(note);
    }
  }

  /** Remove cached occurrences, keeping members simultaneous only while their group stays shared. */
  private remove(entries: Array<[T, number]>): void {
    for (const [note, time] of entries) {
      const group = this.groups.get(time);
      if (!group) {
        continue;
      }
      const occurrences = group.get(note) ?? 0;
      const total = this.counts.get(time) ?? 0;
      if (occurrences <= 1) {
        group.delete(note);
        this.simultaneous.delete(note);
      } else {
        group.set(note, occurrences - 1);
      }
      const nextTotal = Math.max(0, total - 1);
      if (nextTotal <= 1) {
        for (const member of group.keys()) {
          this.simultaneous.delete(member);
        }
      }
      if (nextTotal) {
        this.counts.set(time, nextTotal);
      } else {
        this.counts.delete(time);
        this.groups.delete(time);
      }
    }
  }
}
