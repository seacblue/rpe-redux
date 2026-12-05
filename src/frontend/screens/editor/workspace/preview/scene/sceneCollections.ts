/**
 * Synchronizes preview-derived scene collections (simultaneous notes,
 * completion times, and depth-sorted render passes) against budgeted scene
 * compiles without DOM or canvas dependencies.
 *
 * Simultaneous connectors follow the target chart while completion times and
 * render passes stay aligned with the scene's compiled line snapshot so
 * deferred slices never poison or outrun cached state.
 */
import {
  isPlayableNoteRange,
  type Chart,
  type JudgeLine,
  type JudgeLineNote,
} from "../../../../../../core/global/chart/chart.ts";
import { SimultaneousNotesCache } from "../../../../../../core/global/chart/line/simultaneousNotes.ts";
import { isNoiseLine } from "../../../../../../core/global/chart/noise/noiseLineSettings.ts";
import type { NoteChangeHint } from "../../../../../../core/global/chart/runtime/noteChangeHints.ts";
import { compareBeats } from "../../../../../../core/global/chart/timing/beat.ts";
import type { TempoSource } from "../../../../../../core/global/chart/timing/events.ts";
import { linePasses, type RenderPass } from "../drawing/previewLines.ts";
import { CompletionTimesCache, type CompletionTimesLineRuntime } from "./completionTimes.ts";

/** Minimal compiled-scene snapshot consumed by `PreviewSceneCollections`. */
export interface PreviewSceneCollectionSource {
  readonly lines: readonly (CompletionTimesLineRuntime | undefined)[];
  readonly order: readonly number[];
  readonly orderLines: readonly JudgeLine[];
}

/** Derived preview collections returned by one collection sync pass. */
export interface PreviewSceneCollectionSnapshot {
  readonly simultaneous: Set<JudgeLineNote> | null;
  readonly completionTimes: number[];
  readonly passes: RenderPass[];
}

/** True when two numeric arrays have the same length and element sequence. */
function sameNumberArray(left: readonly number[], right: readonly number[]): boolean {
  if (left.length !== right.length) {
    return false;
  }
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) {
      return false;
    }
  }
  return true;
}

/** True when every order entry resolves to a defined line slot in `lines`. */
function orderWithinLines(lines: readonly JudgeLine[], order: readonly number[]): boolean {
  for (const index of order) {
    if (!Number.isInteger(index) || index < 0 || index >= lines.length || !lines[index]) {
      return false;
    }
  }
  return true;
}

/** Collect sorted line indexes whose snapshot identity changed or carried an edit hint. */
function collectChangedIndexes(
  current: readonly JudgeLine[],
  previous: readonly JudgeLine[],
  changedLineIndexes?: readonly number[],
  noteChangeHints?: readonly NoteChangeHint[],
): number[] {
  const changed = new Set<number>();
  for (let index = 0; index < current.length; index += 1) {
    if (current[index] !== previous[index]) {
      changed.add(index);
    }
  }
  for (const index of changedLineIndexes ?? []) {
    if (Number.isInteger(index) && index >= 0 && index < current.length) {
      changed.add(index);
    }
  }
  for (const hint of noteChangeHints ?? []) {
    if (
      hint &&
      Number.isInteger(hint.lineIndex) &&
      hint.lineIndex >= 0 &&
      hint.lineIndex < current.length
    ) {
      changed.add(hint.lineIndex);
    }
  }
  return [...changed].sort((left, right) => left - right);
}

/** True when `value` is a dense beat tuple with no sparse array holes. */
function isDenseBeat(value: unknown): value is readonly [number, number, number] {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    Number.isSafeInteger(value[0]) &&
    Number.isSafeInteger(value[1]) &&
    Number.isSafeInteger(value[2]) &&
    value[2] > 0
  );
}

/** True when two beat fields match by reference or represent the same valid rational beat. */
function sameBeatTuple(left: unknown, right: unknown): boolean {
  if (left === right) {
    return true;
  }
  if (!isDenseBeat(left) || !isDenseBeat(right)) {
    return false;
  }
  return (
    (left[0] === right[0] && left[1] === right[1] && left[2] === right[2]) ||
    compareBeats(left, right) === 0
  );
}

/**
 * Verify in O(k) that every hinted visual note edit preserves simultaneous-note
 * inputs (timing, type, and playability) against the previous line snapshot.
 */
function validVisualSimultaneousHint(
  previous: readonly JudgeLineNote[],
  source: readonly JudgeLineNote[],
  noteIndexes: readonly number[],
): boolean {
  if (noteIndexes.length === 0) {
    return false;
  }
  for (const noteIndex of noteIndexes) {
    if (!Number.isInteger(noteIndex) || noteIndex < 0 || noteIndex >= source.length) {
      return false;
    }
    const before = previous[noteIndex];
    const after = source[noteIndex];
    if (!before || !after) {
      return false;
    }
    if (
      before.type !== after.type ||
      !sameBeatTuple(before.startTime, after.startTime) ||
      (Number(before.type) === 2 && !sameBeatTuple(before.endTime, after.endTime)) ||
      isPlayableNoteRange(before) !== isPlayableNoteRange(after)
    ) {
      return false;
    }
  }
  return true;
}

/** Owns incremental simultaneous-note, completion-time, and render-pass caches for Preview. */
export class PreviewSceneCollections {
  private readonly simultaneousCache = new SimultaneousNotesCache<JudgeLineNote>();
  private readonly completionTimesCache = new CompletionTimesCache();
  private tempo: TempoSource | null = null;
  private simultaneous: Set<JudgeLineNote> | null = null;
  private completionTimes: number[] = [];
  private passes: RenderPass[] = [];
  private lastPassOrder: number[] | null = null;
  private targetLineSources: JudgeLine[] = [];
  private targetNoteSources: Array<readonly JudgeLineNote[] | undefined> = [];
  private targetNoiseFlags: boolean[] = [];
  private compiledLineSources: JudgeLine[] = [];
  private compiledNoteSources: Array<readonly JudgeLineNote[] | undefined> = [];
  private compiledZOrder: number[] = [];

  /**
   * Synchronize simultaneous notes (from target chart lines) and completion
   * times / render passes (from compiled scene snapshots).
   */
  update(
    chart: Chart,
    scene: PreviewSceneCollectionSource,
    tempo: TempoSource,
    changedLineIndexes?: readonly number[],
    noteChangeHints?: readonly NoteChangeHint[],
  ): PreviewSceneCollectionSnapshot {
    const tempoChanged = this.tempo !== tempo;
    const sourceLines = chart.judgeLineList ?? [];
    const sameTargetShape =
      sourceLines.length === this.targetLineSources.length &&
      sourceLines.length === this.targetNoteSources.length &&
      sourceLines.length === this.targetNoiseFlags.length;
    const targetPatchIndexes = sameTargetShape
      ? collectChangedIndexes(
          sourceLines,
          this.targetLineSources,
          changedLineIndexes,
          noteChangeHints,
        )
      : [];
    const nextTargetNoteSources = sameTargetShape
      ? [...this.targetNoteSources]
      : Array.from(sourceLines, (line) => line?.notes);
    const nextTargetNoiseFlags = sameTargetShape
      ? [...this.targetNoiseFlags]
      : Array.from(sourceLines, (line) => isNoiseLine(line));
    for (const index of targetPatchIndexes) {
      const line = sourceLines[index];
      nextTargetNoteSources[index] = line?.notes;
      nextTargetNoiseFlags[index] = isNoiseLine(line);
    }
    const targetNoiseSame =
      sameTargetShape &&
      targetPatchIndexes.every(
        (index) => nextTargetNoiseFlags[index] === this.targetNoiseFlags[index],
      );
    const targetNotesSame =
      !tempoChanged &&
      targetNoiseSame &&
      targetPatchIndexes.every(
        (index) => nextTargetNoteSources[index] === this.targetNoteSources[index],
      );
    const hintsByLine = new Map<number, NoteChangeHint>();
    for (const hint of noteChangeHints ?? []) {
      if (!hint || !Number.isInteger(hint.lineIndex)) {
        continue;
      }
      const existing = hintsByLine.get(hint.lineIndex);
      if (!existing) {
        hintsByLine.set(hint.lineIndex, hint);
      } else if (existing.kind !== "visual") {
        continue;
      } else if (hint.kind !== "visual") {
        hintsByLine.set(hint.lineIndex, hint);
      } else {
        hintsByLine.set(hint.lineIndex, {
          lineIndex: hint.lineIndex,
          kind: "visual",
          noteIndexes: [...new Set([...existing.noteIndexes, ...hint.noteIndexes])],
          overlapChanged: existing.overlapChanged || hint.overlapChanged,
        });
      }
    }
    const visualNoteArraysOnly =
      !tempoChanged &&
      targetNoiseSame &&
      targetPatchIndexes.length > 0 &&
      targetPatchIndexes.every((index) => {
        const previous = this.targetNoteSources[index];
        const source = nextTargetNoteSources[index];
        const hint = hintsByLine.get(index);
        return (
          source === previous ||
          (previous !== undefined &&
            source !== undefined &&
            source.length === previous.length &&
            hint?.kind === "visual" &&
            validVisualSimultaneousHint(previous, source, hint.noteIndexes))
        );
      });
    if (this.simultaneous === null || (!targetNotesSame && !visualNoteArraysOnly)) {
      this.simultaneous = this.simultaneousCache.update(chart, tempo);
    }

    // Completion times and render passes follow `scene.orderLines` so lines
    // waiting on a deferred compile stay paired with `scene.lines` and `scene.order`.
    const compiledLines =
      scene.orderLines.length > 0 || scene.order.length === 0 ? scene.orderLines : sourceLines;
    const sameCompiledShape =
      compiledLines.length === this.compiledLineSources.length &&
      compiledLines.length === this.compiledNoteSources.length &&
      compiledLines.length === this.compiledZOrder.length;
    const compiledPatchIndexes = sameCompiledShape
      ? collectChangedIndexes(
          compiledLines,
          this.compiledLineSources,
          changedLineIndexes,
          noteChangeHints,
        )
      : [];
    const nextCompiledNoteSources = sameCompiledShape
      ? [...this.compiledNoteSources]
      : Array.from(compiledLines, (line) => line?.notes);
    const nextCompiledZOrder = sameCompiledShape
      ? [...this.compiledZOrder]
      : Array.from(compiledLines, (line) => Number(line?.zOrder ?? 0));
    for (const index of compiledPatchIndexes) {
      const line = compiledLines[index];
      nextCompiledNoteSources[index] = line?.notes;
      nextCompiledZOrder[index] = Number(line?.zOrder ?? 0);
    }
    const zOrderSame =
      sameCompiledShape &&
      compiledPatchIndexes.every(
        (index) => nextCompiledZOrder[index] === this.compiledZOrder[index],
      );
    const passOrder = orderWithinLines(compiledLines, scene.order)
      ? scene.order
      : scene.order.filter(
          (index) =>
            Number.isInteger(index) &&
            index >= 0 &&
            index < compiledLines.length &&
            Boolean(compiledLines[index]),
        );
    const passOrderSame =
      this.lastPassOrder !== null && sameNumberArray(this.lastPassOrder, passOrder);
    this.completionTimes = this.completionTimesCache.update(
      scene.lines,
      nextCompiledNoteSources,
      tempo,
    );
    if (!zOrderSame || !passOrderSame) {
      this.passes = linePasses(compiledLines, passOrder);
      this.lastPassOrder = [...passOrder];
    }

    this.tempo = tempo;
    this.targetLineSources = [...sourceLines];
    this.targetNoteSources = nextTargetNoteSources;
    this.targetNoiseFlags = nextTargetNoiseFlags;
    this.compiledLineSources = [...compiledLines];
    this.compiledNoteSources = nextCompiledNoteSources;
    this.compiledZOrder = nextCompiledZOrder;
    return {
      simultaneous: this.simultaneous,
      completionTimes: this.completionTimes,
      passes: this.passes,
    };
  }

  /** Reset every cached derived collection and line snapshot. */
  clear(): void {
    this.simultaneousCache.clear();
    this.completionTimesCache.clear();
    this.tempo = null;
    this.simultaneous = null;
    this.completionTimes = [];
    this.passes = [];
    this.lastPassOrder = null;
    this.targetLineSources = [];
    this.targetNoteSources = [];
    this.targetNoiseFlags = [];
    this.compiledLineSources = [];
    this.compiledNoteSources = [];
    this.compiledZOrder = [];
  }
}
