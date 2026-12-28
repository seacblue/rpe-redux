/**
 * Completion-time cache for the preview score/combo readout.
 *
 * A line's sorted completion times only depend on that line's note entries and
 * the tempo source. Edits usually replace one line, so caching per line avoids
 * filtering, mapping, and sorting every note in the chart on each commit.
 */
import type { JudgeLine, JudgeLineNote } from "../../../../../../core/global/chart/chart.ts";
import { isNoiseLine } from "../../../../../../core/global/chart/noise/noiseLineSettings.ts";
import { noteIsFake } from "../../../../../../core/global/chart/optionalFeatures.ts";
import type { NoteEntry } from "../../../../../../core/global/chart/runtime/scene.ts";
import type { TempoSource } from "../../../../../../core/global/chart/timing/events.ts";

/** Sorted score-completion times for one line's compiled note entries. */
export function completionTimesForEntries(entries: readonly NoteEntry[]): number[] {
  const times: number[] = [];
  for (const entry of entries) {
    if (noteIsFake(entry.note)) {
      continue;
    }
    times.push(Number(entry.note.type) === 2 ? entry.end : entry.start);
  }
  return times.sort((left, right) => left - right);
}

/** Merge already-sorted completion-time arrays into one sorted array. */
export function mergeCompletionTimes(parts: readonly (readonly number[])[]): number[] {
  if (parts.length === 0) {
    return [];
  }
  if (parts.length === 1) {
    return [...parts[0]];
  }
  let total = 0;
  for (const part of parts) {
    total += part.length;
  }
  const merged = new Array<number>(total);
  const heapParts: number[] = [];
  const heapIndices: number[] = [];
  const heapValues: number[] = [];
  const less = (left: number, right: number): boolean =>
    heapValues[left] < heapValues[right] ||
    (heapValues[left] === heapValues[right] && heapParts[left] < heapParts[right]);
  const swap = (left: number, right: number): void => {
    [heapParts[left], heapParts[right]] = [heapParts[right], heapParts[left]];
    [heapIndices[left], heapIndices[right]] = [heapIndices[right], heapIndices[left]];
    [heapValues[left], heapValues[right]] = [heapValues[right], heapValues[left]];
  };
  const push = (part: number, index: number): void => {
    let slot = heapParts.length;
    heapParts.push(part);
    heapIndices.push(index);
    heapValues.push(parts[part][index]);
    while (slot > 0) {
      const parent = (slot - 1) >>> 1;
      if (less(parent, slot)) {
        break;
      }
      swap(parent, slot);
      slot = parent;
    }
  };
  const replaceRoot = (part: number, index: number): void => {
    heapParts[0] = part;
    heapIndices[0] = index;
    heapValues[0] = parts[part][index];
    let slot = 0;
    while (true) {
      const left = slot * 2 + 1;
      if (left >= heapParts.length) {
        return;
      }
      const right = left + 1;
      const child = right < heapParts.length && less(right, left) ? right : left;
      if (less(slot, child)) {
        return;
      }
      swap(slot, child);
      slot = child;
    }
  };
  for (let part = 0; part < parts.length; part += 1) {
    if (parts[part].length) {
      push(part, 0);
    }
  }
  for (let output = 0; output < total; output += 1) {
    const part = heapParts[0];
    const index = heapIndices[0];
    merged[output] = heapValues[0];
    const next = index + 1;
    if (next < parts[part].length) {
      replaceRoot(part, next);
    } else {
      const last = heapParts.length - 1;
      if (last === 0) {
        heapParts.pop();
        heapIndices.pop();
        heapValues.pop();
      } else {
        const lastPart = heapParts[last];
        const lastIndex = heapIndices[last];
        heapParts.pop();
        heapIndices.pop();
        heapValues.pop();
        replaceRoot(lastPart, lastIndex);
      }
    }
  }
  return merged;
}

/** Minimal compiled-line view consumed by `CompletionTimesCache`. */
export interface CompletionTimesLineRuntime {
  readonly notes: readonly NoteEntry[];
  readonly notesRevision?: number;
  readonly line?: JudgeLine;
}

/** Per-line completion-time cache, rebuilt only for lines whose compiled notes changed. */
export class CompletionTimesCache {
  private tempo: TempoSource | null = null;
  /** Cache-owned snapshots so in-place mutations on caller arrays never alias history. */
  private sources: Array<readonly JudgeLineNote[] | undefined> = [];
  private hasRuntime: boolean[] = [];
  private noteRevisions: Array<number | undefined> = [];
  private noiseFlags: boolean[] = [];
  private lineTimes: number[][] = [];
  private merged: number[] = [];
  private hasMerged = false;

  /** Recompute changed lines and merge their sorted completion times. */
  update(
    lines: readonly (CompletionTimesLineRuntime | undefined)[],
    sources: readonly (readonly JudgeLineNote[] | undefined)[],
    tempo: TempoSource,
  ): number[] {
    const tempoChanged = !this.hasMerged || this.tempo !== tempo;
    if (tempoChanged) {
      this.sources.length = 0;
      this.hasRuntime.length = 0;
      this.noteRevisions.length = 0;
      this.noiseFlags.length = 0;
      this.lineTimes.length = 0;
      this.merged = [];
      this.hasMerged = false;
      this.tempo = tempo;
    }
    const previousLength = this.lineTimes.length;
    const nextLength = lines.length;
    let changed = tempoChanged || previousLength !== nextLength;
    if (previousLength !== nextLength) {
      this.sources.length = nextLength;
      this.hasRuntime.length = nextLength;
      this.noteRevisions.length = nextLength;
      this.noiseFlags.length = nextLength;
      this.lineTimes.length = nextLength;
    }
    for (let index = 0; index < nextLength; index += 1) {
      const runtime = lines[index];
      const source = sources[index];
      const nextHasRuntime = Boolean(runtime);
      const prevHasRuntime = this.hasRuntime[index] === true;
      const nextRevision = runtime?.notesRevision;
      const prevRevision = this.noteRevisions[index];
      const hasRevision = nextRevision !== undefined || prevRevision !== undefined;
      const nextNoise = runtime?.line !== undefined ? isNoiseLine(runtime.line) : false;
      const prevNoise = this.noiseFlags[index] === true;
      // Track compiled-line revisions when present (catching runtime swaps and
      // in-place `extendNotes`), falling back to note-array identity for minimal
      // runtimes without a revision so unchanged lines are never walked again.
      const slotChanged =
        tempoChanged ||
        index >= previousLength ||
        !this.lineTimes[index] ||
        prevHasRuntime !== nextHasRuntime ||
        prevNoise !== nextNoise ||
        (nextHasRuntime &&
          !nextNoise &&
          (hasRevision ? prevRevision !== nextRevision : this.sources[index] !== source));
      if (slotChanged) {
        this.lineTimes[index] =
          runtime && !nextNoise ? completionTimesForEntries(runtime.notes) : [];
        changed = true;
      }
      this.sources[index] = source;
      this.hasRuntime[index] = nextHasRuntime;
      this.noteRevisions[index] = nextRevision;
      this.noiseFlags[index] = nextNoise;
    }
    if (!changed && this.hasMerged) {
      return this.merged;
    }
    this.merged = mergeCompletionTimes(this.lineTimes);
    this.hasMerged = true;
    return this.merged;
  }

  /** Drop every line result when the document closes. */
  clear(): void {
    this.tempo = null;
    this.sources = [];
    this.hasRuntime = [];
    this.noteRevisions = [];
    this.noiseFlags = [];
    this.lineTimes = [];
    this.merged = [];
    this.hasMerged = false;
  }
}
