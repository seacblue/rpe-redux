/**
 * Chart access for the script runtime: turning a script value into the chart
 * records it denotes, and locating the events one layer holds.
 *
 * The runtime never walks the chart itself. Every read goes through this module,
 * so `selection.notes`, `chart.events`, and an event loop all agree on which
 * records exist, which order they come in, and which id each one carries. That
 * matters because a write addresses a record by id, not by array position: an id
 * has to survive the chart being edited between one statement and the next.
 */

import type { Chart, JudgeLineEvent, LineEventValue } from "../../global/chart/chart.ts";
import { EVENT_TYPES, EXTENDED_TYPES } from "../../global/chart/chart.ts";
import { isChartObjectId, type ChartObjectId } from "../../global/chart/identity.ts";
import { eventListAt } from "../../edit/events/eventTracks.ts";
import { isRecord } from "../../utils/guards.ts";
import { EventTrack } from "../../global/chart/timing/events.ts";
import { TempoMap } from "../../global/chart/timing/tempo.ts";
import { DEFAULT_LINE_COLOR } from "../../global/chart/runtime/scene.ts";
import { isBeat } from "../../global/chart/timing/beat.ts";
import { expressionRegistry } from "../expressionRegistry.ts";
import type { ChartObjectName } from "./types.ts";

/** One resolved chart record and where it lives. */
export interface LocatedRecord {
  readonly object: ChartObjectName;
  readonly record: Record<string, unknown>;
  readonly id: ChartObjectId | undefined;
}

/** One event location: the record, its id, and the track slot it occupies. */
export interface LocatedEvent {
  readonly record: JudgeLineEvent;
  readonly id: ChartObjectId;
  readonly type: string;
  readonly index: number;
  readonly lineIndex: number;
}

/** Every record of one chart family, in chart order, with the id each carries. */
export function recordsOf(chart: Chart, object: ChartObjectName): LocatedRecord[] {
  if (object === "lines") {
    return (chart.judgeLineList ?? []).map((line) => ({
      object: "lines",
      record: line as unknown as Record<string, unknown>,
      id: isChartObjectId(line.id) ? line.id : undefined,
    }));
  }
  if (object === "notes") {
    return (chart.judgeLineList ?? []).flatMap((line) =>
      (line.notes ?? []).map((note) => ({
        object: "notes" as const,
        record: note as unknown as Record<string, unknown>,
        id: isChartObjectId(note.id) ? note.id : undefined,
      })),
    );
  }
  const ids = collectIds(chart);
  return locateEvents(chart, ids, 0).map(({ record, id }) => ({
    object: "events" as const,
    record,
    id,
  }));
}

/** Locate the selected events of one layer in chart order. */
export function eventsAtLayer(
  chart: Chart,
  ids: ReadonlySet<ChartObjectId>,
  eventLayer: number,
): LocatedEvent[] {
  return locateEvents(chart, ids, eventLayer);
}

/** Sample a track from the detached chart, including events created earlier in the same run. */
export function sampleEventStart(
  chart: Chart,
  lineId: string,
  type: string,
  layer: number | undefined,
  beat: unknown,
): LineEventValue | undefined {
  const line = chart.judgeLineList?.find((entry) => entry.id === lineId);
  if (!line || !isBeat(beat)) {
    return undefined;
  }
  const tempo = new TempoMap(chart.BPMList);
  const seconds = tempo.seconds(beat);
  if (type === "colorEvents") {
    return new EventTrack(line.extended?.colorEvents, tempo, [...DEFAULT_LINE_COLOR]).value(
      seconds,
    );
  }
  if (type === "moveXEvents" || type === "moveYEvents" || type === "alphaEvents") {
    return new EventTrack(
      line.eventLayers?.[layer ?? 0]?.[type],
      tempo,
      type === "alphaEvents" ? 255 : 0,
    ).sampleNumeric(seconds);
  }
  return undefined;
}

/** Every chart object id the chart holds, in one walk. */
function collectIds(chart: Chart): Set<ChartObjectId> {
  const ids = new Set<ChartObjectId>();
  const add = (value: unknown): void => {
    if (isChartObjectId(value)) {
      ids.add(value);
    }
  };
  for (const line of chart.judgeLineList ?? []) {
    add(line.id);
    for (const note of line.notes ?? []) {
      add(note.id);
    }
    for (const layer of [...(line.eventLayers ?? []), line.extended]) {
      if (!layer) {
        continue;
      }
      for (const type of [...EVENT_TYPES, ...EXTENDED_TYPES]) {
        for (const event of (layer as Record<string, JudgeLineEvent[]>)[type] ?? []) {
          add(event.id);
        }
      }
    }
  }
  return ids;
}

/** Locate the events with one of `ids` in one layer, in chart order. */
function locateEvents(
  chart: Chart,
  ids: ReadonlySet<ChartObjectId>,
  eventLayer: number,
): LocatedEvent[] {
  const found: LocatedEvent[] = [];
  const types = [...EVENT_TYPES, ...EXTENDED_TYPES];
  for (const lineIndex of (chart.judgeLineList ?? []).keys()) {
    for (const type of types) {
      const events = eventListAt({ chart, lineIndex, eventLayer }, lineIndex, type, eventLayer);
      for (const [index, event] of events.entries()) {
        if (isChartObjectId(event.id) && ids.has(event.id)) {
          found.push({ record: event, id: event.id, type, index, lineIndex });
        }
      }
    }
  }
  return found;
}

/**
 * The Extension field registration for one object type and script name.
 *
 * A field reads the chart property of the same name, so the registration only
 * decides whether the script may see it at all; the value comes from the record.
 */
export function fieldRegistration(object: string, name: string): boolean {
  const snapshot = expressionRegistry.snapshot();
  return snapshot.fields.some((field) => field.name === name && field.object === object);
}

/** The context marker one `selection`, `chart`, or `metadata` value carries before it is read. */
export function contextOf(value: unknown): "selection" | "chart" | "metadata" | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  return value.__scriptContext === "selection" ||
    value.__scriptContext === "chart" ||
    value.__scriptContext === "metadata"
    ? value.__scriptContext
    : undefined;
}

/** Read one field of one record. */
export function fieldOf(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined;
}

/** Project one field onto the elements of a value that may be an array of records. */
export function projectField(value: unknown, key: string): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => (isRecord(entry) ? entry[key] : undefined));
  }
  return isRecord(value) ? value[key] : undefined;
}

/** One chart object family, when a name denotes one. */
export function chartObjectNameOf(name: string): ChartObjectName | undefined {
  return name === "lines" || name === "notes" || name === "events" ? name : undefined;
}

/** Return every stable UUID in one chart entity family, in chart order. */
export function idsOf(chart: Chart, object: ChartObjectName): ChartObjectId[] {
  return recordsOf(chart, object).flatMap((entry) => (entry.id ? [entry.id] : []));
}

/** Resolve one UUID to its current detached chart record. */
export function recordOfId(
  chart: Chart,
  object: ChartObjectName,
  id: ChartObjectId,
): Record<string, unknown> | undefined {
  return recordsOf(chart, object).find((entry) => entry.id === id)?.record;
}

/** Project one schema field from UUID-valued entities. */
export function projectFieldFromIds(
  chart: Chart,
  ids: readonly unknown[],
  object: ChartObjectName,
  key: string,
): unknown[] {
  return ids.flatMap((value) => {
    if (!isChartObjectId(value)) {
      return [undefined];
    }
    return [recordOfId(chart, object, value)?.[key]];
  });
}

/** The records of one family that a set of ids selects, in chart order. */
export function selectedRecords(
  chart: Chart,
  object: ChartObjectName,
  ids: ReadonlySet<ChartObjectId>,
): Record<string, unknown>[] {
  return recordsOf(chart, object)
    .filter((entry) => entry.id !== undefined && ids.has(entry.id))
    .map((entry) => entry.record);
}

/** The records an array of chart objects denotes, resolved back to their ids first. */
export function elementsOfArray(
  chart: Chart,
  records: readonly unknown[],
  object: ChartObjectName,
  eventLayer: number,
): unknown[] {
  const ids = new Set(records.filter(isChartObjectId));
  if (object !== "events") {
    return records.filter(isChartObjectId);
  }
  return locateEvents(chart, ids, eventLayer).map((entry) => entry.id);
}
