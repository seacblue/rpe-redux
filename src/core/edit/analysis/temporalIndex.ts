/** Owns the revision-scoped temporal index used by asynchronous chart analysis. */
import { EVENT_TYPES, MAX_BASE_EVENT_LAYERS } from "../../global/chart/chartVocabulary.ts";
import type { Chart, JudgeLine, JudgeLineEvent, JudgeLineNote } from "../../global/chart/chart.ts";
import type { ChartObjectId } from "../../global/chart/identity.ts";
import { beatValue, fromNumber, isBeat, normalizeBeat } from "../../global/chart/timing/beat.ts";
import { EventTrack } from "../../global/chart/timing/events.ts";
import { TempoMap } from "../../global/chart/timing/tempo.ts";
import { eventListAt, NOISE_ACTIVE_EVENTS, QUERYABLE_EVENT_TRACKS } from "../events/eventTracks.ts";
import type {
  HitTestAtRequest,
  HitTestAtResult,
  HitTestAtOrdering,
  HitTestEventLayer,
  HitTestKind,
  HitTestTime,
  HitTestValue,
} from "../hitTest/api.ts";
import type { HitTestQueryResult } from "../hitTest/query.ts";
import type { ChartEventReadRef, ChartNoteReadRef } from "../chart/api.ts";
import {
  matchesBeatWindow,
  matchesLineFilter,
  type NormalizedChartReadFilter,
} from "../chart/readFilter.ts";

interface TemporalEntry<T> {
  readonly value: T;
  readonly sourceIndex: number;
  readonly startBeat: number;
  readonly endBeat: number;
}

interface TemporalRangeIndex<T> {
  readonly entries: readonly TemporalEntry<T>[];
  readonly starts: Float64Array;
  readonly prefixMaxEnd: Float64Array;
}

interface TemporalEventTrack {
  readonly type: string;
  readonly layer: number;
  readonly entries: TemporalRangeIndex<JudgeLineEvent>;
}

interface TemporalLineIndex {
  readonly line: JudgeLine;
  readonly lineIndex: number;
  readonly lineId: string;
  readonly notes: TemporalRangeIndex<JudgeLineNote>;
  readonly events: ReadonlyMap<string, TemporalEventTrack>;
}

/** Optional work counters populated by indexed temporal queries for deterministic diagnostics. */
export interface TemporalQueryStats {
  binarySearchSteps: number;
  scannedEntries: number;
}

/** Immutable chart index shared by all queries at one chart generation. */
export interface TemporalChartIndex {
  readonly chart: Chart;
  readonly tempo: TempoMap;
  readonly lines: readonly TemporalLineIndex[];
}

/** Build a sorted interval index once for one chart revision. */
export function createTemporalChartIndex(chart: Chart): TemporalChartIndex {
  const tempo = new TempoMap(
    chart.BPMList?.length ? chart.BPMList : [{ bpm: 120, startTime: [0, 0, 1] }],
  ) as TempoMap;
  const lines = (chart.judgeLineList ?? []).map((line, lineIndex) => {
    const events = new Map<string, TemporalEventTrack>();
    const baseLayerCount = Math.min(
      MAX_BASE_EVENT_LAYERS,
      Math.max(line.eventLayers?.length ?? 0, 1),
    );
    for (const type of QUERYABLE_EVENT_TRACKS) {
      const isBaseTrack = (EVENT_TYPES as readonly string[]).includes(type);
      const layers = isBaseTrack
        ? Array.from({ length: baseLayerCount }, (_unused, index) => index)
        : [0];
      for (const layer of layers) {
        const source = eventListAt({ chart, lineIndex, eventLayer: layer }, lineIndex, type, layer);
        events.set(`${type}:${layer}`, {
          type,
          layer,
          entries: createRangeIndex(source, tempo),
        });
      }
    }
    return {
      line,
      lineIndex,
      lineId: line.id ?? `line:${lineIndex}`,
      notes: createRangeIndex(line.notes ?? [], tempo),
      events,
    };
  });
  return { chart, tempo, lines };
}

/** Build a stable start-sorted interval table with prefix end maxima. */
function createRangeIndex<T extends { startTime: readonly number[]; endTime: readonly number[] }>(
  values: readonly T[],
  _tempo: Pick<TempoMap, "seconds">,
): TemporalRangeIndex<T> {
  const entries = values
    .map((value, sourceIndex) => ({
      value,
      sourceIndex,
      startBeat: beatValue(value.startTime),
      endBeat: beatValue(value.endTime),
    }))
    .filter((entry) => Number.isFinite(entry.startBeat) && Number.isFinite(entry.endBeat))
    .sort(
      (left, right) => left.startBeat - right.startBeat || left.sourceIndex - right.sourceIndex,
    );
  const starts = Float64Array.from(entries, (entry) => entry.startBeat);
  const prefixMaxEnd = new Float64Array(entries.length);
  let maximum = Number.NEGATIVE_INFINITY;
  for (let index = 0; index < entries.length; index += 1) {
    maximum = Math.max(maximum, entries[index].endBeat);
    prefixMaxEnd[index] = maximum;
  }
  return { entries, starts, prefixMaxEnd };
}

/** Return entries whose inclusive interval contains one beat. */
function activeEntries<T>(
  index: TemporalRangeIndex<T>,
  beat: number,
  stats?: TemporalQueryStats,
): readonly TemporalEntry<T>[] {
  let high = index.starts.length;
  let low = 0;
  while (low < high) {
    if (stats) {
      stats.binarySearchSteps += 1;
    }
    const middle = (low + high) >>> 1;
    if (index.starts[middle] <= beat) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  const active: TemporalEntry<T>[] = [];
  for (let cursor = low - 1; cursor >= 0; cursor -= 1) {
    if (stats) {
      stats.scannedEntries += 1;
    }
    if (index.prefixMaxEnd[cursor] < beat) {
      break;
    }
    const entry = index.entries[cursor];
    if (entry.endBeat >= beat) {
      active.push(entry);
    }
  }
  return active.sort((left, right) => left.sourceIndex - right.sourceIndex);
}

/** Return only intervals that overlap an inclusive bounded window. */
function windowEntries<T>(
  index: TemporalRangeIndex<T>,
  fromBeat: number | undefined,
  toBeat: number | undefined,
  stats?: TemporalQueryStats,
): readonly TemporalEntry<T>[] {
  if (fromBeat === undefined && toBeat === undefined) {
    if (stats) {
      stats.scannedEntries += index.entries.length;
    }
    return index.entries;
  }
  const start = fromBeat ?? Number.NEGATIVE_INFINITY;
  const end = toBeat ?? Number.POSITIVE_INFINITY;
  const selected = new Map<number, TemporalEntry<T>>();
  if (Number.isFinite(start)) {
    for (const entry of activeEntries(index, start, stats)) {
      selected.set(entry.sourceIndex, entry);
    }
  }
  let lower = 0;
  let upper = index.starts.length;
  while (lower < upper) {
    if (stats) {
      stats.binarySearchSteps += 1;
    }
    const middle = (lower + upper) >>> 1;
    if (index.starts[middle] < start) {
      lower = middle + 1;
    } else {
      upper = middle;
    }
  }
  let cursor = lower;
  while (cursor < index.entries.length && index.starts[cursor] <= end) {
    if (stats) {
      stats.scannedEntries += 1;
    }
    const entry = index.entries[cursor];
    if (entry.endBeat >= start) {
      selected.set(entry.sourceIndex, entry);
    }
    cursor += 1;
  }
  return [...selected.values()].sort((left, right) => left.sourceIndex - right.sourceIndex);
}

/** Resolve the public seconds-or-beat selector against the indexed tempo map. */
function resolveTime(
  input: HitTestAtRequest["time"],
  tempo: Pick<TempoMap, "beat" | "seconds">,
): HitTestTime {
  const hasSeconds = input.seconds !== undefined;
  const hasBeat = input.beat !== undefined;
  if (hasSeconds === hasBeat) {
    throw new RangeError("Hit-test time must contain exactly one of seconds or beat");
  }
  if (hasSeconds) {
    if (!Number.isFinite(input.seconds)) {
      throw new RangeError("Hit-test seconds must be finite");
    }
    return { seconds: input.seconds, beat: fromNumber(tempo.beat(input.seconds)) };
  }
  const beat =
    typeof input.beat === "number"
      ? fromNumber(input.beat)
      : Array.isArray(input.beat) && isBeat(input.beat)
        ? normalizeBeat(input.beat)
        : null;
  if (!beat) {
    throw new RangeError("Hit-test beat must be a finite number or a valid beat triple");
  }
  return { seconds: tempo.seconds(beat), beat };
}

/** Select the requested result kinds, defaulting to all temporal objects. */
function includedKinds(request: HitTestAtRequest): Set<HitTestKind> {
  return new Set(request.include ?? ["note", "judgeLine", "event"]);
}

/** Normalize the bounded temporal result size. */
function queryLimit(request: HitTestAtRequest): number {
  return Math.min(request.limit ?? 100, 1000);
}

/** Resolve the public layer name for an event track. */
function eventLayerFor(type: string, layer: number): HitTestEventLayer {
  return type === NOISE_ACTIVE_EVENTS || (EVENT_TYPES as readonly string[]).includes(type)
    ? layer
    : "extended";
}

/** Copy a beat to a detached public tuple. */
function copiedBeat(value: readonly number[]): readonly [number, number, number] {
  return [value[0], value[1], value[2]];
}

/** Copy a scalar, vector, string, or null event value. */
function copiedValue(value: HitTestValue): HitTestValue {
  return Array.isArray(value) ? [...value] : value;
}

/** Sample one surviving event without compiling unrelated tracks. */
function eventValueAt(
  event: JudgeLineEvent,
  seconds: number,
  tempo: Pick<TempoMap, "seconds">,
  factor: number,
): HitTestValue {
  const start = tempo.seconds(event.startTime);
  const end = tempo.seconds(event.endTime);
  return copiedValue(new EventTrack([event], tempo, factor).sample({ event, start, end }, seconds));
}

/** Return the requested judge-line positions from the indexed line table. */
function lineIndexes(index: TemporalChartIndex, request: HitTestAtRequest): readonly number[] {
  if (request.lineId !== undefined) {
    const matches = index.lines
      .filter((line) => line.lineId === request.lineId)
      .map((line) => line.lineIndex);
    return request.lineIndex === undefined
      ? matches
      : matches.includes(request.lineIndex)
        ? [request.lineIndex]
        : [];
  }
  return request.lineIndex === undefined
    ? index.lines.map((line) => line.lineIndex)
    : [request.lineIndex];
}

/**
 * Query the index without scanning unrelated notes or event tracks.
 *
 * @param stats Optional mutable diagnostic counters. When supplied, this
 * object is incremented in place and is not reset by the query.
 */
export function queryIndexedChartAtTime(
  index: TemporalChartIndex,
  request: HitTestAtRequest,
  stats?: TemporalQueryStats,
): HitTestQueryResult {
  const time = resolveTime(request.time, index.tempo);
  const include = includedKinds(request);
  const eventTypes = request.eventTypes ? new Set(request.eventTypes) : null;
  const results: HitTestAtResult[] = [];
  const limit = queryLimit(request);
  let totalHits = 0;
  const addHit = (hit: HitTestAtResult): void => {
    totalHits += 1;
    if (results.length < limit) {
      results.push(hit);
    }
  };

  for (const lineIndex of lineIndexes(index, request)) {
    const line = index.lines[lineIndex];
    if (!line) {
      continue;
    }
    if (include.has("note")) {
      for (const entry of activeEntries(line.notes, beatValue(time.beat), stats)) {
        const note = entry.value;
        addHit({
          kind: "note",
          objectId: note.id ?? `line:${lineIndex}:note:${entry.sourceIndex}`,
          lineId: line.lineId,
          lineIndex,
          coordinateSpace: request.coordinateSpace ?? "chart-time",
          time,
          noteType: note.type,
          noteIndex: entry.sourceIndex,
          startTime: copiedBeat(note.startTime),
          endTime: copiedBeat(note.endTime),
        });
      }
    }
    if (include.has("judgeLine")) {
      addHit({
        kind: "judgeLine",
        objectId: line.line.id ?? `line:${lineIndex}`,
        lineId: line.lineId,
        lineIndex,
        coordinateSpace: request.coordinateSpace ?? "chart-time",
        time,
      });
    }
    if (include.has("event")) {
      const baseLayerCount = Math.min(
        MAX_BASE_EVENT_LAYERS,
        Math.max(line.line.eventLayers?.length ?? 0, 1),
      );
      for (const type of QUERYABLE_EVENT_TRACKS) {
        if (eventTypes && !eventTypes.has(type)) {
          continue;
        }
        const isBaseTrack = (EVENT_TYPES as readonly string[]).includes(type);
        const layers =
          request.eventLayer !== undefined
            ? [request.eventLayer]
            : isBaseTrack
              ? Array.from({ length: baseLayerCount }, (_unused, layer) => layer)
              : [0];
        for (const layer of layers) {
          const track = line.events.get(`${type}:${layer}`);
          if (!track) {
            continue;
          }
          for (const entry of activeEntries(track.entries, beatValue(time.beat), stats)) {
            const event = entry.value;
            const resolvedLayer = eventLayerFor(type, layer);
            addHit({
              kind: "event",
              objectId:
                event.id ?? `line:${lineIndex}:event:${type}:${resolvedLayer}:${entry.sourceIndex}`,
              lineId: line.lineId,
              lineIndex,
              coordinateSpace: request.coordinateSpace ?? "chart-time",
              time,
              eventLayer: resolvedLayer,
              eventType: type,
              eventIndex: entry.sourceIndex,
              eventValue: eventValueAt(event, time.seconds, index.tempo, line.line.bpmfactor ?? 1),
              eventStart: copiedValue(event.start),
              eventEnd: copiedValue(event.end),
              easingType: event.easingType ?? 1,
              easingLeft: event.easingLeft ?? 0,
              easingRight: event.easingRight ?? 1,
              startTime: copiedBeat(event.startTime),
              endTime: copiedBeat(event.endTime),
            });
          }
        }
      }
    }
  }
  return {
    hits: results,
    totalHits,
    truncated: totalHits > results.length,
    ordering: "lineIndex,notes,judgeLine,eventTrack,eventIndex" satisfies HitTestAtOrdering,
  };
}

/** Return bounded detached note/event rows overlapping one authored window. */
export interface TemporalWindowResult {
  readonly items: readonly (ChartNoteReadRef | ChartEventReadRef)[];
  readonly total: number;
  readonly truncated: boolean;
}

/**
 * Return bounded detached note/event rows overlapping one authored window.
 *
 * @param stats Optional mutable diagnostic counters. When supplied, this
 * object is incremented in place and is not reset by the query.
 */
export function readIndexedWindow(
  index: TemporalChartIndex,
  collection: "notes" | "events",
  filter: NormalizedChartReadFilter | null,
  limit: number,
  stats?: TemporalQueryStats,
): TemporalWindowResult {
  const rows: Array<{
    readonly startBeat: number;
    readonly order: number;
    readonly value: ChartNoteReadRef | ChartEventReadRef;
  }> = [];
  let order = 0;
  for (const line of index.lines) {
    if (!matchesLineFilter(line.line, line.lineIndex, filter)) {
      continue;
    }
    if (collection === "notes") {
      for (const entry of windowEntries(line.notes, filter?.fromBeat, filter?.toBeat, stats)) {
        const note = entry.value;
        if (!note.id || (filter && !matchesBeatWindow(note.startTime, note.endTime, filter))) {
          continue;
        }
        if (filter?.noteType !== undefined && note.type !== filter.noteType) {
          continue;
        }
        rows.push({
          startBeat: entry.startBeat,
          order: order++,
          value: {
            id: note.id as ChartObjectId,
            lineId: line.lineId as ChartObjectId,
            lineIndex: line.lineIndex,
            index: entry.sourceIndex,
            note: structuredClone(note),
          },
        });
      }
      continue;
    }
    for (const track of line.events.values()) {
      if (filter?.eventType !== undefined && filter.eventType !== track.type) {
        continue;
      }
      const trackLayer: number | "extended" = (EVENT_TYPES as readonly string[]).includes(
        track.type,
      )
        ? track.layer
        : "extended";
      if (filter?.layer !== undefined && filter.layer !== trackLayer) {
        continue;
      }
      for (const entry of windowEntries(track.entries, filter?.fromBeat, filter?.toBeat, stats)) {
        const event = entry.value;
        if (!event.id || (filter && !matchesBeatWindow(event.startTime, event.endTime, filter))) {
          continue;
        }
        rows.push({
          startBeat: entry.startBeat,
          order: order++,
          value: {
            id: event.id as ChartObjectId,
            lineId: line.lineId as ChartObjectId,
            lineIndex: line.lineIndex,
            eventType: track.type,
            layer: trackLayer,
            index: entry.sourceIndex,
            event: structuredClone(event),
          },
        });
      }
    }
  }
  rows.sort((left, right) => left.startBeat - right.startBeat || left.order - right.order);
  return {
    items: rows.slice(0, limit).map((row) => row.value),
    total: rows.length,
    truncated: rows.length > limit,
  };
}
