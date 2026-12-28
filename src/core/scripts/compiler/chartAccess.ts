/** Core script compiler module.
 * Chart access for the script runtime: turning a script value into the chart
 * records it denotes, locating events across all layers, and sampling any track.
 *
 * Every read goes through this module or `ChartEntityIndex`, so `selection.notes`,
 * `chart.read`, and event loops all agree on which records exist across layers
 * 0..N and extended tracks, which order they come in, and which id each carries.
 */

import type {
  Chart,
  JudgeLineEvent,
  LineEventLayer,
  LineEventValue,
} from "../../global/chart/chart.ts";
import { EVENT_TYPES, EXTENDED_TYPES } from "../../global/chart/chart.ts";
import { isChartObjectId, type ChartObjectId } from "../../global/chart/identity.ts";
import { eventListAt } from "../../edit/events/eventTracks.ts";
import { isRecord } from "../../utils/guards.ts";
import { EventTrack } from "../../global/chart/timing/events.ts";
import { TempoMap } from "../../global/chart/timing/tempo.ts";
import { DEFAULT_LINE_COLOR } from "../../global/chart/runtime/scene.ts";
import { isBeat } from "../../global/chart/timing/beat.ts";
import { expressionRegistry, type ExpressionValueType } from "../expressionRegistry.ts";
import { extendFields } from "../../global/chart/extendFields.ts";
import { isUnsafePropertyKey } from "./astGuards.ts";
import type { DeclarationSnapshot, MethodDeclaration, PropertyDeclaration } from "./registry.ts";
import {
  arrayOf,
  BEAT,
  BOOLEAN,
  COLOR,
  entityId,
  NUMBER,
  objectType,
  STRING,
  unknown,
  type ChartObjectName,
  type Type,
} from "./types.ts";

/** One resolved chart record and where it lives. */
export interface LocatedRecord {
  readonly object: ChartObjectName;
  readonly record: Record<string, unknown>;
  readonly id: ChartObjectId | undefined;
}

/** One event location: the record, its id, owning line, layer, and track slot. */
export interface LocatedEvent {
  readonly record: JudgeLineEvent;
  readonly id: ChartObjectId;
  readonly type: string;
  readonly index: number;
  readonly lineIndex: number;
  readonly lineId?: ChartObjectId;
  /** Normal layer index (`0..N`), or `-1` for `line.extended`. */
  readonly layer?: number;
}

const ALL_EVENT_TYPES: readonly string[] = Object.freeze([...EVENT_TYPES, ...EXTENDED_TYPES]);
const EXTENDED_TYPE_SET: ReadonlySet<string> = new Set(EXTENDED_TYPES);

/** Every record of one chart family, in chart order, across all event layers. */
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
  return locateAllEvents(chart).map(({ record, id }) => ({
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

/** Locate events across every normal layer (`0..N`) and `line.extended`, optionally filtered by id set. */
export function locateAllEvents(chart: Chart, ids?: ReadonlySet<ChartObjectId>): LocatedEvent[] {
  const found: LocatedEvent[] = [];
  const lines = chart.judgeLineList ?? [];
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    const lineId = isChartObjectId(line.id) ? line.id : undefined;
    const layers = line.eventLayers ?? [];
    for (let layerIndex = 0; layerIndex < layers.length; layerIndex += 1) {
      const layer = layers[layerIndex];
      if (!layer) {
        continue;
      }
      collectLayerEvents(layer, lineIndex, lineId, layerIndex, ids, found);
    }
    if (line.extended) {
      collectLayerEvents(line.extended, lineIndex, lineId, -1, ids, found);
    }
  }
  return found;
}

/** Append matching events from one normal or extended layer in track order. */
function collectLayerEvents(
  layerObject: LineEventLayer,
  lineIndex: number,
  lineId: ChartObjectId | undefined,
  layer: number,
  ids: ReadonlySet<ChartObjectId> | undefined,
  output: LocatedEvent[],
): void {
  const tracks = layerObject as Record<string, JudgeLineEvent[] | undefined>;
  for (const type of ALL_EVENT_TYPES) {
    const events = tracks[type];
    if (!Array.isArray(events)) {
      continue;
    }
    for (let index = 0; index < events.length; index += 1) {
      const event = events[index];
      if (!isChartObjectId(event.id)) {
        continue;
      }
      if (ids && !ids.has(event.id)) {
        continue;
      }
      output.push({ record: event, id: event.id, type, index, lineIndex, lineId, layer });
    }
  }
}

/** Default track fallback values matching RPE/Phigros track semantics. */
const NUMERIC_TRACK_DEFAULTS: Readonly<Record<string, number>> = Object.freeze({
  moveXEvents: 0,
  moveYEvents: 0,
  rotateEvents: 0,
  alphaEvents: 255,
  speedEvents: 10,
  scaleXEvents: 1,
  scaleYEvents: 1,
  inclineEvents: 0,
  paintEvents: -1,
  gifEvents: 0,
});

/** Sample any normal or extended track from the detached chart at `beat`. */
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
  if (type === "textEvents") {
    return new EventTrack(line.extended?.textEvents, tempo, "").value(seconds);
  }
  const fallback = NUMERIC_TRACK_DEFAULTS[type];
  if (fallback === undefined) {
    return undefined;
  }
  const source = EXTENDED_TYPE_SET.has(type)
    ? (line.extended as Record<string, JudgeLineEvent[] | undefined> | undefined)?.[type]
    : (
        line.eventLayers?.[layer ?? 0] as Record<string, JudgeLineEvent[] | undefined> | undefined
      )?.[type];
  return new EventTrack(source, tempo, fallback).sampleNumeric(seconds);
}

/** Locate the events with one of `ids` in one layer, in chart order. */
function locateEvents(
  chart: Chart,
  ids: ReadonlySet<ChartObjectId>,
  eventLayer: number,
): LocatedEvent[] {
  const found: LocatedEvent[] = [];
  const lines = chart.judgeLineList ?? [];
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    const lineId = isChartObjectId(line.id) ? line.id : undefined;
    for (const type of ALL_EVENT_TYPES) {
      const events = eventListAt({ chart, lineIndex, eventLayer }, lineIndex, type, eventLayer);
      for (const [index, event] of events.entries()) {
        if (isChartObjectId(event.id) && ids.has(event.id)) {
          found.push({
            record: event,
            id: event.id,
            type,
            index,
            lineIndex,
            lineId,
            layer: EXTENDED_TYPE_SET.has(type) ? -1 : eventLayer,
          });
        }
      }
    }
  }
  return found;
}

/** Map an `expressionRegistry` value type onto the compiler's type algebra. */
function compilerTypeForExpression(
  valueType: ExpressionValueType,
  collectionObject?: ChartObjectName,
): Type {
  switch (valueType) {
    case "number":
      return NUMBER;
    case "string":
    case "enum":
      return STRING;
    case "boolean":
      return BOOLEAN;
    case "beat":
      return BEAT;
    case "color":
      return COLOR;
    case "array":
    case "collection": {
      const entity =
        collectionObject === "lines" ? "line" : collectionObject === "events" ? "event" : "note";
      return arrayOf(collectionObject ? entityId(entity) : unknown("extension collection"));
    }
    default:
      return unknown("extension expression value");
  }
}

/** Project live `expressionRegistry` contributions into a compiler `DeclarationSnapshot`. */
export function declarationsFromExpressionRegistry(): DeclarationSnapshot {
  const snapshot = expressionRegistry.snapshot();
  const properties: PropertyDeclaration[] = snapshot.fields.map((field) => {
    const type = compilerTypeForExpression(field.valueType, field.collectionObject);
    return Object.freeze({
      ref: field.ref,
      object: field.object,
      name: field.name,
      readType: type,
      ...(field.writable ? { writeType: type } : {}),
    });
  });
  const methods: MethodDeclaration[] = snapshot.methods.map((method) => {
    const returns = compilerTypeForExpression(method.valueType, method.collectionObject);
    const receivers: Type[] =
      method.receiver === "collection"
        ? [arrayOf(unknown("extension method receiver"))]
        : [
            objectType(method.receiver),
            entityId(
              method.receiver === "lines"
                ? "line"
                : method.receiver === "events"
                  ? "event"
                  : "note",
            ),
          ];
    return Object.freeze({
      ref: method.ref,
      name: method.name,
      receivers: Object.freeze(receivers),
      overloads: Object.freeze([
        Object.freeze({ params: Object.freeze([]), returns }),
        Object.freeze({ params: Object.freeze([unknown("extension argument")]), returns }),
        Object.freeze({
          params: Object.freeze([unknown("extension argument"), unknown("extension argument")]),
          returns,
        }),
      ]),
    });
  });
  const claimed = new Set(properties.map((property) => `${property.object}:${property.name}`));
  const extendProperties: PropertyDeclaration[] = extendFields.list().flatMap((definition) => {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(definition.field)) {
      return [];
    }
    const object =
      definition.objectKind === "note"
        ? "notes"
        : definition.objectKind === "event"
          ? "events"
          : "lines";
    if (claimed.has(`${object}:${definition.field}`)) {
      return [];
    }
    const type = definition.kind === "number" ? NUMBER : STRING;
    return [
      Object.freeze({
        ref: { owner: definition.owner ?? "host", id: definition.id },
        object,
        name: definition.field,
        readType: type,
        writeType: type,
      }),
    ];
  });
  return Object.freeze({
    properties: Object.freeze([...properties, ...extendProperties]),
    methods: Object.freeze(methods),
  });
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
  if (isUnsafePropertyKey(key)) {
    return undefined;
  }
  return isRecord(value) && Object.hasOwn(value, key) ? value[key] : undefined;
}

/** Project one field onto the elements of a value that may be an array of records. */
export function projectField(value: unknown, key: string): unknown {
  if (isUnsafePropertyKey(key)) {
    return Array.isArray(value) ? value.map(() => undefined) : undefined;
  }
  if (Array.isArray(value)) {
    return value.map((entry) =>
      isRecord(entry) && Object.hasOwn(entry, key) ? entry[key] : undefined,
    );
  }
  return isRecord(value) && Object.hasOwn(value, key) ? value[key] : undefined;
}

/** One chart object family, when a name denotes one. */
export function chartObjectNameOf(name: string): ChartObjectName | undefined {
  return name === "lines" || name === "notes" || name === "events" ? name : undefined;
}

/** Return every stable UUID in one chart entity family, in chart order. */
export function idsOf(chart: Chart, object: ChartObjectName): ChartObjectId[] {
  return recordsOf(chart, object).flatMap((entry) => (entry.id ? [entry.id] : []));
}

/** Resolve one UUID to its current detached chart record across all event layers. */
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
  if (isUnsafePropertyKey(key)) {
    return ids.map(() => undefined);
  }
  return ids.flatMap((value) => {
    if (!isChartObjectId(value)) {
      return [undefined];
    }
    const record = recordOfId(chart, object, value);
    return [record && Object.hasOwn(record, key) ? record[key] : undefined];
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

/** The entity ids an array of chart objects denotes, preserving all event layers. */
export function elementsOfArray(
  chart: Chart,
  records: readonly unknown[],
  object: ChartObjectName,
  _eventLayer?: number,
): unknown[] {
  const ids = new Set(records.filter(isChartObjectId));
  if (object !== "events") {
    return records.filter(isChartObjectId);
  }
  return locateAllEvents(chart, ids).map((entry) => entry.id);
}
