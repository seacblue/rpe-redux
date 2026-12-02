/* eslint-disable max-lines -- timeline cache owns the shared note/event derived data. */
/**
 * Caches the timeline's derived note and event queries, overlap chains, palette,
 * and reusable canvas layers so drawing and hit testing avoid rebuilding chart
 * indexes every frame.
 *
 * Invalidation is explicit; the chart rules themselves stay in
 * `core/edit/timeline`.
 */
import { IntervalIndex } from "../../../../../../core/utils/intervalIndex.ts";
import type { IntervalEntry } from "../../../../../../core/utils/intervalIndex.ts";
import { beatValue } from "../../../../../../core/global/chart/timing/beat.ts";
import type {
  Chart,
  JudgeLineEvent,
  JudgeLine,
  JudgeLineNote,
} from "../../../../../../core/global/chart/chart.ts";
import type { TempoSource } from "../../../../../../core/global/chart/timing/events.ts";
import type { NoteChangeHint } from "../../../../../../core/global/chart/runtime/noteChangeHints.ts";
import {
  eventChains,
  overlappingEventIndexes,
  type EventChain,
} from "../../../../../../core/edit/timeline/eventChains.ts";
import { shaderEventLanes } from "../../../../../../core/global/chart/shader/shaderEvents.ts";
import {
  overlappingNoteRanks,
  type NoteOverlapRanks,
} from "../../../../../../core/edit/timeline/noteOverlap.ts";
import {
  checkedNotes,
  isTimelineNoteRenderable,
  timelineRenderRange,
} from "../../../../../../core/edit/timeline/model.ts";
import { refreshNoteIndex } from "../../../../../../core/edit/timeline/noteIndex.ts";
import type {
  NoteIndex,
  TimelineNote,
  TimelineNoteEntry,
  TimelineEventEntry,
  TimelineEventLayer,
} from "../../../../../../core/edit/timeline/types.ts";
import type { TimelinePalette } from "./canvas.ts";
import {
  colorSettingOverride,
  EVENT_HOOKED_COLOR_KEY,
  readCanvasPalette,
  selectionColor,
} from "../../../canvas/palette.ts";
import { sizeCanvasBackingStore } from "../../../canvas/canvas2d.ts";
import { notePaintLayer } from "../../../canvas/noteSpriteGroups.ts";

interface TimelineCacheTimingSample {
  readonly lineIndex: number;
  readonly noteCount: number;
  readonly mode: "build" | "same" | "visual" | "incremental" | "rebuilt";
  readonly durationMs: number;
}

/** Report optional browser-only note-index timings without coupling the cache to the harness. */
function reportTimelineCacheTiming(sample: TimelineCacheTimingSample): void {
  const probe = (
    globalThis as typeof globalThis & {
      __reduxTimelineCacheTimingProbe?: (value: TimelineCacheTimingSample) => void;
    }
  ).__reduxTimelineCacheTimingProbe;
  probe?.(sample);
}

export interface TimelineEventDisplay {
  readonly length: number;
  readonly index: IntervalIndex<JudgeLineEvent>;
  readonly groups: EventChain<JudgeLineEvent>[];
  readonly ranges: Map<number, EventChain<JudgeLineEvent>>;
  readonly overlaps: Set<number>;
  renderRanges?: CachedEventRenderRanges;
}

/** Beat and second bounds prepared once for one note render configuration. */
export interface TimelineNoteRenderData {
  readonly start: number;
  readonly end: number;
  readonly startSeconds: number;
  readonly endSeconds: number;
  readonly invalid: boolean;
}

const INVALID_NOTE_RENDER_DATA: TimelineNoteRenderData = Object.freeze({
  start: 0,
  end: 0,
  startSeconds: 0,
  endSeconds: 0,
  invalid: true,
});

/** Stable source for a missing event track, so its cache identity never churns. */
const NO_EVENTS: readonly JudgeLineEvent[] = [];

/** Stable source for a line with no note array, so its cache identity never churns. */
const NO_NOTES: JudgeLineNote[] = [];

interface CachedEventQuery {
  readonly start: number;
  readonly end: number;
  readonly gridCount: number;
  readonly entries: TimelineEventEntry[];
}

interface CachedEventRenderRanges {
  readonly gridCount: number;
  readonly values: Array<ReturnType<typeof timelineRenderRange> | undefined>;
}

interface CachedNoteQuery {
  readonly notes: TimelineNote[];
  readonly bottom: number;
  readonly top: number;
  readonly entries: TimelineNoteEntry[];
  readonly paintEntries: TimelineNoteEntry[];
}

interface NoteLineRangeEntry {
  readonly lineIndex: number;
  readonly start: number;
  readonly end: number;
}

interface NoteLineRangeIndex {
  readonly chart: Chart;
  readonly lines: readonly JudgeLine[];
  readonly sources: readonly (readonly JudgeLineNote[])[];
  readonly entries: readonly (NoteLineRangeEntry | undefined)[];
  readonly index: IntervalIndex<NoteLineRangeEntry>;
  /** Document content revision the bounds were derived from, when the caller supplied one. */
  readonly contentRevision?: number;
}

interface NoteLineRangeQuery {
  readonly marks: Uint32Array;
  readonly generation: number;
  /** Line indices with note bounds intersecting the current merged window. */
  readonly indices: readonly number[];
}

interface NoteBeatBounds {
  readonly start: number;
  readonly end: number;
}

interface CanvasLayerState {
  readonly key: string;
  readonly width: number;
  readonly height: number;
}

export interface CachedCanvasLayer {
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
  readonly repaint: boolean;
}

/** Owns derived data and its invalidation. Callers never replace raw cache keys. */
export class TimelineCache {
  private readonly noteIndexes = new Map<number, NoteIndex>();
  /** One visible-range result per line; pointer hit tests and painting share it. */
  private readonly noteQueries = new Map<number, CachedNoteQuery>();
  /** Reusable interval-entry buffers keep playback queries out of the GC path. */
  private readonly noteQueryBuffers = new Map<number, IntervalEntry<TimelineNote>[]>();
  /** Reusable interval-entry buffers for live rectangle selection queries. */
  private readonly noteSelectionQueryBuffers = new Map<number, IntervalEntry<TimelineNote>[]>();
  private validatedNoteArrays = new WeakSet<JudgeLineNote[]>();
  private noteOverlaps = new WeakMap<
    readonly TimelineNote[],
    { threshold: number; ranks: NoteOverlapRanks }
  >();
  /** Aliases visual-only copy-on-write arrays to their unchanged timing data. */
  private noteOverlapAliases = new WeakMap<readonly TimelineNote[], readonly TimelineNote[]>();
  /** Conservative beat bounds let merged multi-line painting skip off-screen lines. */
  private noteBeatBoundsCache = new WeakMap<readonly TimelineNote[], NoteBeatBounds>();
  private noteBeatBoundsAliases = new WeakMap<readonly TimelineNote[], readonly TimelineNote[]>();
  /** Whether each immutable note array can use the linear paint partition. */
  private notePaintOrderFastPaths = new WeakMap<readonly TimelineNote[], boolean>();
  private notePaintOrderAliases = new WeakMap<readonly TimelineNote[], readonly TimelineNote[]>();
  /** Cross-line beat bounds used by merged multi-line note painting. */
  private noteLineRangeIndex: NoteLineRangeIndex | undefined;
  private noteLineRangeBuffer: IntervalEntry<NoteLineRangeEntry>[] = [];
  private noteLineRangeIndices: number[] = [];
  private noteLineRangeMarks = new Uint32Array();
  private noteLineRangeGeneration = 0;

  private eventDisplays = new WeakMap<readonly JudgeLineEvent[], TimelineEventDisplay>();
  private eventQueries = new WeakMap<readonly JudgeLineEvent[], CachedEventQuery>();
  /** Reusable interval-entry storage keeps playback queries out of the GC path. */
  private eventQueryBuffers = new WeakMap<
    readonly JudgeLineEvent[],
    IntervalEntry<JudgeLineEvent>[]
  >();
  private canvasLayers = new WeakMap<
    HTMLCanvasElement,
    Map<
      string,
      { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D; state?: CanvasLayerState }
    >
  >();
  private tempoSecondsCache = new WeakMap<object, Map<number, Map<number, number>>>();
  private noteRenderDataCache = new WeakMap<
    object,
    WeakMap<readonly TimelineNote[], Map<string, readonly TimelineNoteRenderData[]>>
  >();
  private noteRenderDataAliases = new WeakMap<readonly TimelineNote[], readonly TimelineNote[]>();
  private noteChangeHints: readonly NoteChangeHint[] = [];
  private eventData?: {
    chart: Chart;
    key: string;
    /** Event arrays the derived indexes were built from. */
    sources: readonly (readonly JudgeLineEvent[])[];
    indexes: IntervalIndex<JudgeLineEvent>[];
    ranges: Map<number, EventChain<JudgeLineEvent>>[];
    overlaps: Set<number>[];
    lanes: Map<number, { lane: number; count: number }>;
  };
  private theme?: string;
  private colors?: TimelinePalette;

  /**
   * Return a reusable render layer, flagging `repaint` when its key or size changed.
   *
   * The target is only an owner for the offscreen surface. `slot` lets several
   * independent reusable layers share one owner without sharing invalidation.
   * Callers must include every visual input in `key`; the returned layer is a
   * snapshot and is never allowed to stand in for a dynamic pass.
   */
  canvasLayer(
    target: HTMLCanvasElement,
    key: string,
    width: number,
    height: number,
    slot = "default",
  ): CachedCanvasLayer | undefined {
    if (typeof document === "undefined") {
      return undefined;
    }
    let layers = this.canvasLayers.get(target);
    if (!layers) {
      layers = new Map();
      this.canvasLayers.set(target, layers);
    }
    let cached = layers.get(slot);
    if (!cached) {
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      if (!context) {
        return undefined;
      }
      cached = { canvas, context };
      layers.set(slot, cached);
    }
    const canvas = cached.canvas;
    const previousWidth = canvas.width;
    const previousHeight = canvas.height;
    const size = sizeCanvasBackingStore(canvas, { width, height });
    const repaint =
      cached.state?.key !== key ||
      cached.state?.width !== width ||
      cached.state?.height !== height ||
      previousWidth !== size.width ||
      previousHeight !== size.height;
    if (repaint) {
      cached.state = { key, width, height };
    }
    const context = cached.context;
    context.setTransform(size.ratio, 0, 0, size.ratio, 0, 0);
    if (repaint) {
      context.clearRect(0, 0, width, height);
    }
    return {
      canvas,
      context,
      repaint,
    };
  }

  /**
   * Validate one line's notes once per immutable array, then index them.
   *
   * Validation is memoized here because drawing and hit testing both refresh
   * the same line on every frame.
   */
  /** Set the note deltas for the current chart publication before drawing or hit testing. */
  setNoteChangeHints(hints: readonly NoteChangeHint[]): void {
    this.noteChangeHints = hints;
  }

  refreshNotes(
    lineIndex: number,
    source: JudgeLineNote[],
    hint = this.noteChangeHints.find((entry) => entry.lineIndex === lineIndex),
  ): NoteIndex | undefined {
    const timingProbe = (
      globalThis as typeof globalThis & {
        __reduxTimelineCacheTimingProbe?: unknown;
      }
    ).__reduxTimelineCacheTimingProbe;
    const started = timingProbe ? performance.now() : 0;
    const previous = this.noteIndexes.get(lineIndex);
    if (previous?.notes === source && this.validatedNoteArrays.has(source)) {
      // Playback revisits the same immutable note array every frame. The
      // interval index already owns this identity, so avoid repeating the
      // validation and map lookup on the hot paint path.
      if (timingProbe) {
        reportTimelineCacheTiming({
          lineIndex,
          noteCount: source.length,
          mode: "same",
          durationMs: performance.now() - started,
        });
      }
      return previous;
    }
    let notes: TimelineNote[];
    if (this.validatedNoteArrays.has(source)) {
      notes = source as TimelineNote[];
    } else {
      notes = checkedNotes(source);
      this.validatedNoteArrays.add(source);
    }
    if (
      previous &&
      previous.notes !== notes &&
      hint?.kind === "visual" &&
      previous.notes.length === notes.length
    ) {
      this.noteRenderDataAliases.set(notes, previous.notes);
      this.noteBeatBoundsAliases.set(notes, previous.notes);
      this.notePaintOrderAliases.set(notes, previous.notes);
      if (!hint.overlapChanged) {
        this.noteOverlapAliases.set(notes, previous.notes);
      }
      previous.index.replaceItemsPreservingRanges(notes);
      previous.notes = notes;
      this.noteQueries.delete(lineIndex);
      if (timingProbe) {
        reportTimelineCacheTiming({
          lineIndex,
          noteCount: notes.length,
          mode: "visual",
          durationMs: performance.now() - started,
        });
      }
      return previous;
    }
    const previousRebuilds = previous?.index.rebuildCount ?? 0;
    const previousIncrementalUpdates = previous?.index.incrementalUpdateCount ?? 0;
    refreshNoteIndex(this.noteIndexes, lineIndex, notes);
    if (previous?.notes !== notes) {
      this.noteQueries.delete(lineIndex);
    }
    const current = this.noteIndexes.get(lineIndex);
    if (timingProbe) {
      const mode =
        previous === undefined
          ? "build"
          : current?.index.rebuildCount !== previousRebuilds
            ? "rebuilt"
            : current?.index.incrementalUpdateCount !== previousIncrementalUpdates
              ? "incremental"
              : "same";
      reportTimelineCacheTiming({
        lineIndex,
        noteCount: notes.length,
        mode,
        durationMs: performance.now() - started,
      });
    }
    return current;
  }

  /** The reader: whatever `refreshNotes` built last, untouched. */
  noteIndex(lineIndex: number): NoteIndex | undefined {
    return this.noteIndexes.get(lineIndex);
  }

  /** Return conservative beat bounds for one immutable note array. */
  noteBeatBounds(notes: readonly TimelineNote[]): NoteBeatBounds {
    const cached = this.noteBeatBoundsCache.get(notes);
    if (cached) {
      return cached;
    }
    const alias = this.noteBeatBoundsAliases.get(notes);
    const aliased = alias ? this.noteBeatBoundsCache.get(alias) : undefined;
    if (aliased) {
      this.noteBeatBoundsCache.set(notes, aliased);
      return aliased;
    }
    let start = Number.POSITIVE_INFINITY;
    let end = Number.NEGATIVE_INFINITY;
    for (const note of notes) {
      const noteStart = beatValue(note.startTime);
      const noteEnd = beatValue(note.endTime);
      if (!Number.isFinite(noteStart) || !Number.isFinite(noteEnd)) {
        const unbounded = { start: Number.NEGATIVE_INFINITY, end: Number.POSITIVE_INFINITY };
        this.noteBeatBoundsCache.set(notes, unbounded);
        return unbounded;
      }
      start = Math.min(start, noteStart, noteEnd);
      end = Math.max(end, noteStart, noteEnd);
    }
    const bounds = notes.length ? { start, end } : { start: 0, end: 0 };
    this.noteBeatBoundsCache.set(notes, bounds);
    return bounds;
  }

  /** Report whether one line can contribute a note to the visible beat range. */
  hasNotesInBeatRange(lineIndex: number, bottom: number, top: number): boolean {
    const notes = this.noteIndexes.get(lineIndex)?.notes;
    if (!notes?.length) {
      return false;
    }
    const bounds = this.noteBeatBounds(notes);
    return bounds.end >= bottom && bounds.start <= top;
  }

  /**
   * Mark chart lines whose note bounds overlap one merged timeline window.
   *
   * A paged document mutates its facade in place, so the chart object and its
   * line array keep their identity across an edit. `contentRevision` is the
   * cheap signal that the derived bounds may be stale; only a changed revision
   * pays for the per-line note-array comparison that proves it either way.
   */
  noteLinesInBeatRange(
    chart: Chart,
    bottom: number,
    top: number,
    contentRevision?: number,
  ): NoteLineRangeQuery {
    const sourceLines = chart.judgeLineList ?? [];
    const cached = this.noteLineRangeIndex;
    const revisionChanged =
      contentRevision === undefined || cached?.contentRevision !== contentRevision;
    const cachedSources = cached?.sources;
    const sourcesChanged =
      cachedSources === undefined ||
      cachedSources.length !== sourceLines.length ||
      (revisionChanged &&
        sourceLines.some((line, index) => cachedSources[index] !== (line?.notes ?? NO_NOTES)));
    if (cached?.chart !== chart || cached.lines !== sourceLines || sourcesChanged) {
      const sources = new Array<readonly JudgeLineNote[]>(sourceLines.length);
      const entries = new Array<NoteLineRangeEntry | undefined>(sourceLines.length);
      let rangeChanged =
        cached === undefined ||
        cachedSources === undefined ||
        cachedSources.length !== sourceLines.length;
      for (let lineIndex = 0; lineIndex < sourceLines.length; lineIndex += 1) {
        const source = sourceLines[lineIndex]?.notes ?? NO_NOTES;
        sources[lineIndex] = source;
        if (cachedSources?.[lineIndex] === source) {
          entries[lineIndex] = cached?.entries[lineIndex];
          continue;
        }
        const hint = this.noteChangeHints.find((entry) => entry.lineIndex === lineIndex);
        if (
          hint?.kind === "visual" &&
          cached?.entries[lineIndex] !== undefined &&
          cachedSources?.[lineIndex]?.length === source.length
        ) {
          // X-only note changes preserve beat bounds, so the cross-line interval index
          // remains valid even though the chart carries a fresh note array.
          entries[lineIndex] = cached.entries[lineIndex];
          continue;
        }
        rangeChanged = true;
        const noteIndex = this.refreshNotes(lineIndex, source);
        const notes = noteIndex?.notes;
        if (notes?.length) {
          const bounds = this.noteBeatBounds(notes);
          entries[lineIndex] = { lineIndex, start: bounds.start, end: bounds.end };
        }
      }
      const rangeIndex =
        cached && !rangeChanged
          ? cached.index
          : new IntervalIndex(
              entries.filter((entry): entry is NoteLineRangeEntry => entry !== undefined),
              (entry) => entry.start,
              (entry) => entry.end,
            );
      this.noteLineRangeIndex = {
        chart,
        lines: sourceLines,
        sources,
        entries,
        index: rangeIndex,
        contentRevision,
      };
      this.noteLineRangeMarks = new Uint32Array(sourceLines.length);
      this.noteLineRangeGeneration = 0;
    }
    let generation = this.noteLineRangeGeneration + 1;
    if (generation > 0xffffffff) {
      this.noteLineRangeMarks.fill(0);
      generation = 1;
    }
    this.noteLineRangeGeneration = generation;
    const currentGeneration = this.noteLineRangeGeneration;
    const entries = this.noteLineRangeIndex!.index.queryInto(bottom, top, this.noteLineRangeBuffer);
    const indices = this.noteLineRangeIndices;
    indices.length = 0;
    for (const entry of entries) {
      this.noteLineRangeMarks[entry.item.lineIndex] = currentGeneration;
      indices.push(entry.item.lineIndex);
    }
    indices.sort((left, right) => left - right);
    return { marks: this.noteLineRangeMarks, generation: currentGeneration, indices };
  }

  /** Query one line's notes into a stable per-line buffer for marquee selection. */
  noteEntriesInRange(
    lineIndex: number,
    bottom: number,
    top: number,
  ): readonly IntervalEntry<TimelineNote>[] {
    const noteIndex = this.noteIndexes.get(lineIndex);
    if (!noteIndex) {
      return [];
    }
    const entries = this.noteSelectionQueryBuffers.get(lineIndex) ?? [];
    this.noteSelectionQueryBuffers.set(lineIndex, entries);
    return noteIndex.index.queryInto(bottom, top, entries);
  }

  /**
   * Same-beat overlap ranks for one immutable note array.
   *
   * The sweep is O(n log n); painting runs at the frame cadence and a dense
   * line can hold tens of thousands of notes, so the result is cached until the
   * array or the threshold changes.
   */
  noteOverlapRanks(notes: readonly TimelineNote[], threshold: number): NoteOverlapRanks {
    const cached = this.noteOverlaps.get(notes);
    if (cached?.threshold === threshold) {
      return cached.ranks;
    }
    const alias = this.noteOverlapAliases.get(notes);
    const aliased = alias ? this.noteOverlaps.get(alias) : undefined;
    if (aliased?.threshold === threshold) {
      this.noteOverlaps.set(notes, aliased);
      return aliased.ranks;
    }
    const ranks = overlappingNoteRanks(notes, threshold);
    this.noteOverlaps.set(notes, { threshold, ranks });
    return ranks;
  }

  /** Check once whether interval-directory order preserves source note order. */
  private canPartitionPaintOrder(notes: readonly TimelineNote[]): boolean {
    const cached = this.notePaintOrderFastPaths.get(notes);
    if (cached !== undefined) {
      return cached;
    }
    const alias = this.notePaintOrderAliases.get(notes);
    const aliased = alias ? this.notePaintOrderFastPaths.get(alias) : undefined;
    if (aliased !== undefined) {
      this.notePaintOrderFastPaths.set(notes, aliased);
      return aliased;
    }
    let previousStart = Number.NEGATIVE_INFINITY;
    let ordered = true;
    for (const note of notes) {
      const start = beatValue(note.startTime);
      if (start < previousStart) {
        ordered = false;
        break;
      }
      previousStart = start;
    }
    this.notePaintOrderFastPaths.set(notes, ordered);
    return ordered;
  }

  /** Query one line's visible notes once per range shared by hit testing and painting. */
  visibleNotes(lineIndex: number, bottom: number, top: number): TimelineNoteEntry[] {
    const noteIndex = this.noteIndexes.get(lineIndex);
    if (!noteIndex) {
      return [];
    }
    const cached = this.noteQueries.get(lineIndex);
    if (cached?.notes === noteIndex.notes && cached.bottom === bottom && cached.top === top) {
      return cached.entries;
    }
    const rawEntries = this.noteQueryBuffers.get(lineIndex) ?? [];
    this.noteQueryBuffers.set(lineIndex, rawEntries);
    noteIndex.index.queryInto(bottom, top, rawEntries);
    const entries = cached?.entries ?? [];
    const paintEntries = cached?.paintEntries ?? [];
    let count = 0;
    for (const entry of rawEntries) {
      if (!isTimelineNoteRenderable(entry.item)) {
        continue;
      }
      const visibleEntry = entries[count] ?? {
        item: entry.item,
        index: entry.index,
        start: entry.start,
        end: entry.end,
        lineIndex,
      };
      visibleEntry.item = entry.item;
      visibleEntry.index = entry.index;
      visibleEntry.start = entry.start;
      visibleEntry.end = entry.end;
      visibleEntry.lineIndex = lineIndex;
      entries[count] = visibleEntry;
      count++;
    }
    entries.length = count;
    if (this.canPartitionPaintOrder(noteIndex.notes)) {
      let holdCount = 0;
      for (const entry of entries) {
        if (notePaintLayer(entry.item.type) === 0) {
          holdCount += 1;
        }
      }
      paintEntries.length = entries.length;
      let holdPosition = 0;
      let headPosition = holdCount;
      for (const entry of entries) {
        if (notePaintLayer(entry.item.type) === 0) {
          paintEntries[holdPosition] = entry;
          holdPosition += 1;
        } else {
          paintEntries[headPosition] = entry;
          headPosition += 1;
        }
      }
    } else {
      paintEntries.length = 0;
      paintEntries.push(...entries);
      paintEntries.sort(
        (left, right) =>
          notePaintLayer(left.item.type) - notePaintLayer(right.item.type) ||
          left.index - right.index,
      );
    }
    this.noteQueries.set(lineIndex, {
      notes: noteIndex.notes,
      bottom,
      top,
      entries,
      paintEntries,
    });
    return entries;
  }

  /** Return the visible notes in stable hold-before-head paint order. */
  paintOrderedNotes(lineIndex: number, bottom: number, top: number): TimelineNoteEntry[] {
    const cached = this.noteQueries.get(lineIndex);
    if (cached?.bottom === bottom && cached.top === top) {
      return cached.paintEntries;
    }
    this.visibleNotes(lineIndex, bottom, top);
    return this.noteQueries.get(lineIndex)?.paintEntries ?? [];
  }

  /** Return the cached beat/second bounds for one note render configuration. */
  noteRenderDataSet(
    notes: readonly TimelineNote[],
    tempo: TempoSource,
    factor: number,
    gridCount: number,
  ): readonly TimelineNoteRenderData[] {
    let byNotes = this.noteRenderDataCache.get(tempo as object);
    if (!byNotes) {
      byNotes = new WeakMap();
      this.noteRenderDataCache.set(tempo as object, byNotes);
    }
    let byConfiguration = byNotes.get(notes);
    if (!byConfiguration) {
      byConfiguration = new Map();
      byNotes.set(notes, byConfiguration);
    }
    const normalizedFactor = Number.isFinite(factor) && Math.abs(factor) >= 0.001 ? factor : 1;
    const key = `${normalizedFactor}:${Math.max(1, Math.round(gridCount))}`;
    let values = byConfiguration.get(key);
    if (!values) {
      const alias = this.noteRenderDataAliases.get(notes);
      const aliased = alias
        ? this.noteRenderDataCache
            .get(tempo as object)
            ?.get(alias)
            ?.get(key)
        : undefined;
      if (aliased?.length === notes.length) {
        values = aliased;
        byConfiguration.set(key, values);
      }
    }
    if (!values || values.length !== notes.length) {
      const next = new Array<TimelineNoteRenderData>(notes.length);
      for (let noteIndex = 0; noteIndex < notes.length; noteIndex++) {
        const note = notes[noteIndex];
        const range = timelineRenderRange(note.startTime, note.endTime, gridCount);
        next[noteIndex] = {
          ...range,
          startSeconds: this.tempoSeconds(tempo, range.start, normalizedFactor),
          endSeconds: this.tempoSeconds(tempo, range.end, normalizedFactor),
        };
      }
      values = next;
      byConfiguration.set(key, values);
    }
    return values;
  }

  /** Return precomputed beat/second bounds for one note array and line factor. */
  noteRenderData(
    notes: readonly TimelineNote[],
    tempo: TempoSource,
    factor: number,
    gridCount: number,
    index: number,
  ): TimelineNoteRenderData {
    return (
      this.noteRenderDataSet(notes, tempo, factor, gridCount)[index] ?? INVALID_NOTE_RENDER_DATA
    );
  }

  /** Build and memoize the interval index, chains, and overlaps for one event array. */
  eventDisplay(_chart: Chart, events: readonly JudgeLineEvent[]): TimelineEventDisplay {
    // Event displays depend on the event array, not on the chart object that
    // currently owns it, so a chart replacement with unchanged arrays reuses
    // the previous index.
    let display = this.eventDisplays.get(events);
    if (!display || display.length !== events.length) {
      this.eventQueries.delete(events);
      const groups = eventChains(events);
      const ranges = new Map<number, EventChain<JudgeLineEvent>>();
      for (const group of groups) {
        for (const entry of group.entries) {
          ranges.set(entry.index, group);
        }
      }
      display = {
        length: events.length,
        index: new IntervalIndex(
          events,
          (event) => beatValue(event.startTime),
          (event) => Math.max(beatValue(event.startTime), beatValue(event.endTime)),
        ),
        groups,
        ranges,
        overlaps: overlappingEventIndexes(events),
      };
      this.eventDisplays.set(events, display);
    }
    return display;
  }

  /** Query one event array once per visible beat range during a render burst. */
  eventEntries(
    chart: Chart,
    events: readonly JudgeLineEvent[],
    start: number,
    end: number,
    gridCount: number,
  ): readonly TimelineEventEntry[] {
    const cached = this.eventQueries.get(events);
    if (cached?.start === start && cached.end === end && cached.gridCount === gridCount) {
      return cached.entries;
    }
    const display = this.eventDisplay(chart, events);
    const rawEntries = this.eventQueryBuffers.get(events) ?? [];
    this.eventQueryBuffers.set(events, rawEntries);
    display.index.queryInto(start, end, rawEntries);
    const entries = cached?.entries ?? [];
    let renderRanges = display.renderRanges;
    if (!renderRanges || renderRanges.gridCount !== gridCount) {
      renderRanges = {
        gridCount,
        values: new Array(events.length),
      };
      display.renderRanges = renderRanges;
    }
    let count = 0;
    let previousIndex = -1;
    let alreadyOrdered = true;
    for (const rawEntry of rawEntries) {
      const range =
        renderRanges.values[rawEntry.index] ??
        (renderRanges.values[rawEntry.index] = timelineRenderRange(
          rawEntry.item.startTime,
          rawEntry.item.endTime,
          gridCount,
        ));
      if (rawEntry.index < previousIndex) {
        alreadyOrdered = false;
      }
      previousIndex = rawEntry.index;
      const entry = entries[count] ?? {
        item: rawEntry.item,
        index: rawEntry.index,
        start: range.start,
        end: range.end,
        invalid: range.invalid,
      };
      entry.item = rawEntry.item;
      entry.index = rawEntry.index;
      entry.start = range.start;
      entry.end = range.end;
      entry.invalid = range.invalid;
      entries[count] = entry;
      count += 1;
    }
    entries.length = count;
    if (!alreadyOrdered) {
      entries.sort((left, right) => left.index - right.index);
    }
    this.eventQueries.set(events, { start, end, gridCount, entries });
    return entries;
  }

  /** Per-layer indexes, chains, overlaps, and shader lanes for the current chart and key. */
  events(chart: Chart, key: string, types: string[], layer: TimelineEventLayer) {
    const sources = types.map((type) => layer[type] ?? NO_EVENTS);
    const cached = this.eventData;
    // A paged document keeps one facade chart object across edits, so the chart
    // identity alone cannot tell a replaced track from the compiled one. The
    // source arrays are the authoritative input of the derived ranges.
    const sameSources =
      cached !== undefined &&
      cached.sources.length === sources.length &&
      sources.every((source, index) => cached.sources[index] === source);
    if (cached && cached.chart === chart && cached.key === key && sameSources) {
      return cached;
    }
    const displays = sources.map((source) => this.eventDisplay(chart, source));
    const next = {
      chart,
      key,
      sources,
      indexes: displays.map((display) => display.index),
      ranges: displays.map((display) => display.ranges),
      overlaps: displays.map((display) => display.overlaps),
      lanes: shaderEventLanes(layer.paintEvents ?? []),
    };
    this.eventData = next;
    return next;
  }

  /** Shader lane placement for one paint-event index, when cached. */
  shaderLane(index: number) {
    return this.eventData?.lanes.get(index);
  }

  /** Event chain covering one channel index, when cached. */
  eventRange(channel: number, index: number) {
    return this.eventData?.ranges[channel]?.get(index);
  }

  /** Cache repeated beat-to-second conversions while a dense event layer is painted. */
  tempoSeconds(tempo: TempoSource, beat: number, factor: number): number {
    const normalizedFactor = Number.isFinite(factor) && Math.abs(factor) >= 0.001 ? factor : 1;
    let byFactor = this.tempoSecondsCache.get(tempo);
    if (!byFactor) {
      byFactor = new Map();
      this.tempoSecondsCache.set(tempo, byFactor);
    }
    let byBeat = byFactor.get(normalizedFactor);
    if (!byBeat) {
      byBeat = new Map();
      byFactor.set(normalizedFactor, byBeat);
    }
    const cached = byBeat.get(beat);
    if (cached !== undefined) {
      return cached;
    }
    const seconds = tempo.seconds(beat);
    // Keep pathological charts from turning this cache into an unbounded store.
    if (byBeat.size >= 131072) {
      byBeat.clear();
    }
    byBeat.set(beat, seconds);
    return seconds;
  }

  /** Return the canvas palette, refreshed when the theme, skin, or accent changes. */
  palette(): TimelinePalette | undefined {
    if (typeof document === "undefined" || typeof getComputedStyle !== "function") {
      return this.colors;
    }
    const root = document.documentElement;
    const theme = [
      root.dataset.theme,
      root.dataset.skin,
      root.style?.getPropertyValue?.("--accent") ?? "",
      selectionColor("selected-note-color", "#00C800"),
      selectionColor("selected-event-color", "#00C800"),
      selectionColor("collaboration-selected-note-color", "#FFCC66"),
      selectionColor("collaboration-selected-event-color", "#FFCC66"),
      // The hooked-event colour is a settings row, so a changed value has to
      // invalidate the cached palette the same way a theme switch does.
      colorSettingOverride(EVENT_HOOKED_COLOR_KEY),
    ].join("|");
    if (this.theme !== theme) {
      this.colors = readCanvasPalette();
      this.theme = theme;
    }
    return this.colors;
  }

  /** Drop event, tempo, and layer caches so the next draw rebuilds them. */
  invalidateEvents(): void {
    this.eventData = undefined;
    this.eventDisplays = new WeakMap();
    this.eventQueries = new WeakMap();
    this.eventQueryBuffers = new WeakMap();
    this.tempoSecondsCache = new WeakMap();
    this.noteRenderDataCache = new WeakMap();
    this.noteRenderDataAliases = new WeakMap();
    this.noteOverlapAliases = new WeakMap();
    this.noteBeatBoundsAliases = new WeakMap();
    this.notePaintOrderAliases = new WeakMap();
    this.canvasLayers = new WeakMap();
  }
  /** Drop every cached index, query, and canvas layer. */
  clear(): void {
    this.noteIndexes.clear();
    this.noteQueries.clear();
    this.noteQueryBuffers.clear();
    this.validatedNoteArrays = new WeakSet();
    this.noteOverlaps = new WeakMap();
    this.noteChangeHints = [];
    this.noteBeatBoundsAliases = new WeakMap();
    this.notePaintOrderAliases = new WeakMap();
    this.noteBeatBoundsCache = new WeakMap();
    this.noteLineRangeIndex = undefined;
    this.noteLineRangeBuffer = [];
    this.noteLineRangeMarks = new Uint32Array();
    this.noteLineRangeGeneration = 0;
    this.invalidateEvents();
  }
}
