/** Core script compiler module.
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
  unknown,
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
  readOnly("bpmList", arrayOf(objectType("bpm"))),
  readOnly("lineGroups", arrayOf(STRING)),
  readOnly("markers", arrayOf(objectType("marker"))),
  readOnly("effects", arrayOf(objectType("shaderEffect"))),
  readOnly("shaderEvents", arrayOf(objectType("shaderEffect"))),
  readOnly("blockAreas", arrayOf(objectType("blockArea"))),
  readOnly("division", NUMBER),
]);

/** Fields of one tempo-map BPM entry. */
export const BPM_PROPERTIES: readonly PropertyEntry[] = Object.freeze([
  readOnly("startTime", BEAT),
  readOnly("bpm", NUMBER),
]);

/** Fields of one judge-line note-control curve point. */
export const CONTROL_POINT_PROPERTIES: readonly PropertyEntry[] = Object.freeze([
  readOnly("x", NUMBER),
  readOnly("alpha", NUMBER),
  readOnly("pos", NUMBER),
  readOnly("size", NUMBER),
  readOnly("skew", NUMBER),
  readOnly("y", NUMBER),
  readOnly("easing", NUMBER),
]);

/** Fields of one timeline marker entry on the chart root. */
export const MARKER_PROPERTIES: readonly PropertyEntry[] = Object.freeze([
  readOnly("id", STRING),
  readOnly("beat", NUMBER),
  readOnly("name", STRING),
  readOnly("color", STRING),
]);

/** Fields of one root shader event or effect entry. */
export const SHADER_EFFECT_PROPERTIES: readonly PropertyEntry[] = Object.freeze([
  readOnly("id", STRING),
  readOnly("shader", STRING),
  readOnly("line", NUMBER),
  readOnly("startTime", BEAT),
  readOnly("endTime", BEAT),
  readOnly("global", BOOLEAN),
  readOnly("order", NUMBER),
]);

/** Read-only projection of one native noise area (`chart.blockAreaList`). */
export const BLOCK_AREA_PROPERTIES: readonly PropertyEntry[] = Object.freeze([
  readOnly("id", STRING),
  readOnly("index", NUMBER),
  readOnly("Name", STRING),
  readOnly("name", STRING),
  readOnly("color", STRING),
  readOnly("isInvert", BOOLEAN),
  readOnly("appearTime", BEAT),
  readOnly("disappearTime", BEAT),
  readOnly("left", NUMBER),
  readOnly("right", NUMBER),
  readOnly("bottom", NUMBER),
  readOnly("top", NUMBER),
  readOnly("centerX", NUMBER),
  readOnly("centerY", NUMBER),
  readOnly("width", NUMBER),
  readOnly("height", NUMBER),
  readOnly("isUnitSize", BOOLEAN),
  readOnly("intervalCount", NUMBER),
  readOnly("eventCount", NUMBER),
]);

/**
 * Fields of a note.
 *
 * Every note field is readable. Writing `lineId` or `lineIndex` emits a
 * UUID-preserving move operation onto the target judge line.
 */
export const NOTE_PROPERTIES: readonly PropertyEntry[] = Object.freeze([
  readOnly("id", entityId("note")),
  writable("lineId", entityId("line"), entityId("line"), [STRING, NUMBER]),
  writable("lineIndex", NUMBER, NUMBER),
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
  writable("hitSound", STRING, STRING),
  writable("startTime", BEAT, BEAT, [NUMBER]),
  writable("endTime", BEAT, BEAT, [NUMBER]),
]);

/** Fields of an event. Ownership fields emit UUID-preserving move operations on write. */
export const EVENT_PROPERTIES: readonly PropertyEntry[] = Object.freeze([
  readOnly("id", entityId("event")),
  writable("lineId", entityId("line"), entityId("line"), [STRING, NUMBER]),
  writable("lineIndex", NUMBER, NUMBER),
  writable("eventType", STRING, STRING),
  writable("layer", NUMBER, NUMBER, [STRING]),
  writable("start", NUMBER, NUMBER, [STRING, COLOR, arrayOf(NUMBER)]),
  writable("end", NUMBER, NUMBER, [STRING, COLOR, arrayOf(NUMBER)]),
  writable("startTime", BEAT, BEAT, [NUMBER]),
  writable("endTime", BEAT, BEAT, [NUMBER]),
  writable("easingType", NUMBER, NUMBER),
  writable("easingLeft", NUMBER, NUMBER),
  writable("easingRight", NUMBER, NUMBER),
  writable("bezier", NUMBER, NUMBER, [BOOLEAN]),
  writable("bezierPoints", arrayOf(NUMBER), arrayOf(NUMBER)),
  writable("linkgroup", NUMBER, NUMBER),
  writable("inst", NUMBER, NUMBER),
  writable("font", STRING, STRING),
]);

/** Fields of a judge line that are safe script read/write targets. */
export const LINE_PROPERTIES: readonly PropertyEntry[] = Object.freeze([
  readOnly("id", entityId("line")),
  readOnly("index", NUMBER),
  readOnly("notes", arrayOf(entityId("note"))),
  readOnly("events", arrayOf(entityId("event"))),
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
  writable("parentId", entityId("line"), entityId("line"), [STRING, NUMBER]),
  writable("father", NUMBER, NUMBER, [STRING, entityId("line")]),
  writable("rotateWithFather", BOOLEAN, BOOLEAN),
  writable("isCover", NUMBER, NUMBER),
  writable("zOrder", NUMBER, NUMBER),
  writable("isGif", BOOLEAN, BOOLEAN),
  writable("attachUI", STRING, STRING),
  writable("anchor", arrayOf(NUMBER), arrayOf(NUMBER)),
  writable(
    "alphaControl",
    arrayOf(objectType("controlPoint")),
    arrayOf(objectType("controlPoint")),
    [arrayOf(NUMBER), arrayOf(arrayOf(NUMBER)), STRING],
  ),
  writable("posControl", arrayOf(objectType("controlPoint")), arrayOf(objectType("controlPoint")), [
    arrayOf(NUMBER),
    arrayOf(arrayOf(NUMBER)),
    STRING,
  ]),
  writable(
    "sizeControl",
    arrayOf(objectType("controlPoint")),
    arrayOf(objectType("controlPoint")),
    [arrayOf(NUMBER), arrayOf(arrayOf(NUMBER)), STRING],
  ),
  writable(
    "skewControl",
    arrayOf(objectType("controlPoint")),
    arrayOf(objectType("controlPoint")),
    [arrayOf(NUMBER), arrayOf(arrayOf(NUMBER)), STRING],
  ),
  writable("yControl", arrayOf(objectType("controlPoint")), arrayOf(objectType("controlPoint")), [
    arrayOf(NUMBER),
    arrayOf(arrayOf(NUMBER)),
    STRING,
  ]),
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
  ["bpm", BPM_PROPERTIES],
  ["controlPoint", CONTROL_POINT_PROPERTIES],
  ["marker", MARKER_PROPERTIES],
  ["shaderEffect", SHADER_EFFECT_PROPERTIES],
  ["blockArea", BLOCK_AREA_PROPERTIES],
]);

/** Object names whose properties are closed; a missing name is an error. */
export const CLOSED_OBJECT_NAMES: ReadonlySet<string> = new Set([
  "selection",
  "chart",
  "notes",
  "events",
  "lines",
  "metadata",
  "bpm",
  "controlPoint",
  "marker",
  "shaderEffect",
  "blockArea",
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
    "isNumber",
    new Map(
      [
        "selection",
        "chart",
        "lines",
        "notes",
        "events",
        "metadata",
        "bpm",
        "controlPoint",
        "marker",
        "shaderEffect",
        "blockArea",
        "array",
        "string",
        "number",
        "boolean",
        "beat",
        "color",
      ].map((receiver) => [receiver, Object.freeze([overload([], BOOLEAN)])]),
    ),
  ],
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
  ["sin", new Map([["number", Object.freeze([overload([], NUMBER)])]])],
  ["cos", new Map([["number", Object.freeze([overload([], NUMBER)])]])],
  ["tan", new Map([["number", Object.freeze([overload([], NUMBER)])]])],
  ["abs", new Map([["number", Object.freeze([overload([], NUMBER)])]])],
  ["floor", new Map([["number", Object.freeze([overload([], NUMBER)])]])],
  ["ceil", new Map([["number", Object.freeze([overload([], NUMBER)])]])],
  ["round", new Map([["number", Object.freeze([overload([], NUMBER)])]])],
  ["sqrt", new Map([["number", Object.freeze([overload([], NUMBER)])]])],
  ["pow", new Map([["number", Object.freeze([overload([NUMBER], NUMBER)])]])],
  ["mod", new Map([["number", Object.freeze([overload([NUMBER], NUMBER)])]])],
  [
    "random",
    new Map([
      [
        "number",
        Object.freeze([
          overload([], NUMBER),
          overload([NUMBER], NUMBER),
          overload([NUMBER, NUMBER], NUMBER),
        ]),
      ],
      [
        "string",
        Object.freeze([
          overload([], NUMBER),
          overload([NUMBER], NUMBER),
          overload([NUMBER, NUMBER], NUMBER),
        ]),
      ],
      [
        "chart",
        Object.freeze([
          overload([STRING], NUMBER),
          overload([NUMBER], NUMBER),
          overload([STRING, NUMBER, NUMBER], NUMBER),
          overload([NUMBER, NUMBER, NUMBER], NUMBER),
        ]),
      ],
    ]),
  ],
  [
    "filter",
    new Map([
      [
        "array",
        Object.freeze([
          overload(
            [STRING, unknown("filter comparison value")],
            arrayOf(unknown("filtered element")),
          ),
          overload(
            [STRING, STRING, unknown("filter comparison value")],
            arrayOf(unknown("filtered element")),
          ),
        ]),
      ],
    ]),
  ],
  [
    "map",
    new Map([["array", Object.freeze([overload([STRING], arrayOf(unknown("mapped element")))])]]),
  ],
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
  | "bpm"
  | "controlPoint"
  | "marker"
  | "shaderEffect"
  | "blockArea"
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
  if (type.kind === "entityId") {
    return type.entity === "line" ? "lines" : type.entity === "note" ? "notes" : "events";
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
