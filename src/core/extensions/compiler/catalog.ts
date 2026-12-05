/**
 * The built-in symbol catalog: what `selection`, `chart`, and each chart object
 * expose, plus every method the runtime can call.
 *
 * The catalog is pure data. `symbols.ts` turns an entry into a type; `infer.ts`
 * looks entries up here and never branches on a property name itself. A
 * property that is not listed here does not exist, which is what makes an
 * unknown-property diagnostic possible instead of silently typing it `value`.
 */

import {
  arrayOf,
  BEAT,
  BOOLEAN,
  COLOR,
  entityId,
  NUMBER,
  objectType,
  STRING,
  type Type,
} from "./types.ts";

/** One named property of a built-in object type. */
export interface PropertyEntry {
  readonly name: string;
  readonly type: Type;
  /** The type a written value must satisfy. Absent means the property cannot be written. */
  readonly writeType?: Type;
  /** Extra accepted spellings of the written type, for host-side coercions. */
  readonly writeAccepts?: readonly Type[];
}

/** One method overload: parameter types and the result type. */
export interface MethodOverload {
  readonly params: readonly Type[];
  readonly returns: Type;
}

/** One callable method and every receiver key it accepts. */
export interface MethodEntry {
  readonly name: string;
  readonly receivers: ReadonlyMap<string, readonly MethodOverload[]>;
}

const readOnly = (name: string, type: Type): PropertyEntry => Object.freeze({ name, type });

const writable = (
  name: string,
  read: Type,
  write: Type,
  accepts?: readonly Type[],
): PropertyEntry =>
  Object.freeze({
    name,
    type: read,
    writeType: write,
    ...(accepts ? { writeAccepts: Object.freeze([...accepts]) } : {}),
  });

/** Properties of the host-provided `selection` object. */
export const SELECTION_PROPERTIES: readonly PropertyEntry[] = Object.freeze([
  readOnly("lines", arrayOf(entityId("line"))),
  readOnly("notes", arrayOf(entityId("note"))),
  readOnly("events", arrayOf(entityId("event"))),
]);

/** Properties of the host-provided `chart` object. */
export const CHART_PROPERTIES: readonly PropertyEntry[] = Object.freeze([
  readOnly("lines", arrayOf(entityId("line"))),
  readOnly("notes", arrayOf(entityId("note"))),
  readOnly("events", arrayOf(entityId("event"))),
]);

/**
 * Fields of a note.
 *
 * Every note field is readable. Writing accepts the field's own primitive type plus
 * a numeric source, because the host coerces numeric writes into the field's
 * representation; the write type here is the declared field type, not `value`.
 */
export const NOTE_PROPERTIES: readonly PropertyEntry[] = Object.freeze([
  readOnly("id", entityId("note")),
  writable("positionX", NUMBER, NUMBER),
  writable("above", NUMBER, NUMBER),
  writable("type", NUMBER, NUMBER),
  writable("isFake", NUMBER, NUMBER),
  writable("speed", NUMBER, NUMBER),
  writable("size", NUMBER, NUMBER),
  writable("yOffset", NUMBER, NUMBER),
  writable("visibleTime", NUMBER, NUMBER),
  writable("alpha", NUMBER, NUMBER),
  writable("color", COLOR, COLOR, [STRING]),
  writable("startTime", BEAT, BEAT, [NUMBER]),
  writable("endTime", BEAT, BEAT, [NUMBER]),
]);

/** Fields of an event. */
export const EVENT_PROPERTIES: readonly PropertyEntry[] = Object.freeze([
  readOnly("id", entityId("event")),
  writable("start", BEAT, BEAT, [NUMBER]),
  writable("end", BEAT, BEAT, [NUMBER]),
  writable("startTime", BEAT, BEAT, [NUMBER]),
  writable("endTime", BEAT, BEAT, [NUMBER]),
  writable("easingType", NUMBER, NUMBER),
  writable("easingLeft", NUMBER, NUMBER),
  writable("easingRight", NUMBER, NUMBER),
  writable("bezier", STRING, STRING),
  writable("bezierPoints", STRING, STRING),
  writable("linkgroup", NUMBER, NUMBER),
]);

/** Fields of a judge line that are safe single-value script write targets. */
export const LINE_PROPERTIES: readonly PropertyEntry[] = Object.freeze([
  readOnly("id", entityId("line")),
  readOnly("name", STRING),
  readOnly("bpmFactor", NUMBER),
  readOnly("width", NUMBER),
  readOnly("height", NUMBER),
  readOnly("alpha", NUMBER),
  readOnly("angle", NUMBER),
  readOnly("speed", NUMBER),
  writable("Name", STRING, STRING),
  writable("Group", NUMBER, NUMBER, [STRING]),
  writable("Texture", STRING, STRING),
  writable("bpmfactor", NUMBER, NUMBER),
  writable("father", NUMBER, NUMBER, [STRING]),
  writable("rotateWithFather", BOOLEAN, BOOLEAN),
  writable("isCover", NUMBER, NUMBER),
  writable("zOrder", NUMBER, NUMBER),
  writable("isGif", BOOLEAN, BOOLEAN),
  writable("attachUI", STRING, STRING),
  writable("anchor", arrayOf(NUMBER), arrayOf(NUMBER)),
]);

/**
 * Fields of the chart metadata record.
 *
 * Metadata is a single record rather than a list, so it has no `id` and cannot
 * be created or deleted; a script reads and writes its fields like any other
 * member. Only the keys the format defines are listed, because a misspelt
 * metadata key is a mistake worth reporting rather than a field to invent.
 */
export const METADATA_PROPERTIES: readonly PropertyEntry[] = Object.freeze([
  writable("name", STRING, STRING),
  writable("composer", STRING, STRING),
  writable("charter", STRING, STRING),
  writable("illustration", STRING, STRING),
  writable("level", STRING, STRING),
  writable("song", STRING, STRING),
  writable("background", STRING, STRING),
  writable("id", STRING, STRING),
  writable("ReduxVersion", STRING, STRING),
  writable("offset", NUMBER, NUMBER),
  writable("RPEVersion", NUMBER, NUMBER),
  readOnly("numOfNotes", NUMBER),
]);

/** Every built-in object type's property table. */
export const OBJECT_PROPERTIES: ReadonlyMap<string, readonly PropertyEntry[]> = new Map([
  ["selection", SELECTION_PROPERTIES],
  ["chart", CHART_PROPERTIES],
  ["notes", NOTE_PROPERTIES],
  ["events", EVENT_PROPERTIES],
  ["lines", LINE_PROPERTIES],
  ["metadata", METADATA_PROPERTIES],
]);

/** Object names whose properties are closed; a missing name is an error. */
export const CLOSED_OBJECT_NAMES: ReadonlySet<string> = new Set([
  "selection",
  "chart",
  "notes",
  "events",
  "lines",
  "metadata",
]);

const overload = (params: readonly Type[], returns: Type): MethodOverload =>
  Object.freeze({ params: Object.freeze([...params]), returns });

const ARRAY_METHODS: readonly MethodOverload[] = Object.freeze([
  overload([], NUMBER),
  overload([STRING], NUMBER),
]);

/**
 * The method table, keyed by method name.
 *
 * Each entry lists the receiver keys it accepts; a receiver key is an object
 * name, `array`, or `string`. `count` applies to arrays; the aggregation family
 * accepts an optional field name for object arrays and no argument for numbers.
 */
export const METHOD_TABLE: ReadonlyMap<
  string,
  ReadonlyMap<string, readonly MethodOverload[]>
> = new Map([
  [
    "count",
    new Map([
      ["array", Object.freeze([overload([], NUMBER)])],
      ["string", Object.freeze([overload([], NUMBER)])],
    ]),
  ],
  [
    "min",
    new Map([
      ["array", ARRAY_METHODS],
      ["number", Object.freeze([overload([], NUMBER), overload([NUMBER], NUMBER)])],
    ]),
  ],
  [
    "max",
    new Map([
      ["array", ARRAY_METHODS],
      ["number", Object.freeze([overload([], NUMBER), overload([NUMBER], NUMBER)])],
    ]),
  ],
  [
    "sum",
    new Map([
      ["array", ARRAY_METHODS],
      ["number", Object.freeze([overload([], NUMBER)])],
    ]),
  ],
  ["concat", new Map([["string", Object.freeze([overload([STRING], STRING)])]])],
  ["clamp", new Map([["number", Object.freeze([overload([NUMBER, NUMBER], NUMBER)])]])],
  ["lerp", new Map([["number", Object.freeze([overload([NUMBER, NUMBER], NUMBER)])]])],
  ["toUpperCase", new Map([["string", Object.freeze([overload([], STRING)])]])],
  ["toLowerCase", new Map([["string", Object.freeze([overload([], STRING)])]])],
  ["trim", new Map([["string", Object.freeze([overload([], STRING)])]])],
  ["includes", new Map([["string", Object.freeze([overload([STRING], BOOLEAN)])]])],
  ["startsWith", new Map([["string", Object.freeze([overload([STRING], BOOLEAN)])]])],
  ["endsWith", new Map([["string", Object.freeze([overload([STRING], BOOLEAN)])]])],
  [
    "slice",
    new Map([
      ["string", Object.freeze([overload([NUMBER, NUMBER], STRING), overload([NUMBER], STRING)])],
    ]),
  ],
  ["replace", new Map([["string", Object.freeze([overload([STRING, STRING], STRING)])]])],
]);

/** The receiver key used when looking a method up for a type. */
export type ReceiverKey =
  | "selection"
  | "chart"
  | "lines"
  | "notes"
  | "events"
  | "metadata"
  | "array"
  | "string"
  | "number"
  | "boolean"
  | "beat"
  | "color";

/** Return the receiver key for a receiver type, or undefined when no method can apply. */
export function receiverKeyOf(type: Type): ReceiverKey | undefined {
  if (type.kind === "object") {
    return type.name;
  }
  if (type.kind === "array") {
    return "array";
  }
  if (type.kind === "primitive") {
    return type.name;
  }
  return undefined;
}

/** Return the overloads a method offers for a receiver key, or undefined when it offers none. */
export function methodOverloads(
  name: string,
): ReadonlyMap<string, readonly MethodOverload[]> | undefined {
  return METHOD_TABLE.get(name);
}

/** Well-known constant names looked up before lexical scopes. */
export const CONSTANT_NAMES: ReadonlySet<string> = new Set(["selection", "chart", "metadata"]);

/** Return the type of a built-in constant name. */
export function constantType(name: string): Type | undefined {
  if (name === "selection") {
    return objectType("selection");
  }
  if (name === "chart") {
    return objectType("chart");
  }
  if (name === "metadata") {
    return objectType("metadata");
  }
  return undefined;
}
