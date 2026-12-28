/** Core script compiler module.
 * The record schema an `create` or `update` statement fills.
 *
 * Writing a field on a selected object and creating a whole object are not the
 * same surface. A note or event insert has to say which judge line the object
 * belongs to and, for an event, which track; those spellings address the object
 * rather than patch it. A line insert starts from the host's default line and
 * only needs optional editable fields. Inserts also cannot omit the fields the
 * transaction kernel requires. This module is the one place that records those
 * differences, so the analyzer, lowering step, and editor palette share a table.
 */

import type { MutableObjectName } from "./ast.ts";
import { extendFields } from "../../global/chart/extendFields.ts";
import {
  EVENT_PROPERTIES,
  LINE_PROPERTIES,
  NOTE_PROPERTIES,
  type PropertyEntry,
} from "./catalog.ts";
import { arrayOf, BOOLEAN, COLOR, NUMBER, STRING, entityId, type Type } from "./types.ts";

/** A slot that says which object an insert belongs to or moves to instead of patching it. */
export type AddressSlot = "line" | "lineIndex" | "eventType" | "layer";

/** One field an insert or a patch may fill. */
export interface SchemaField {
  /** The spelling a script writes. */
  readonly name: string;
  /** The chart property this field writes; absent for a field that addresses the object. */
  readonly hostKey: string | undefined;
  /** The addressing slot this field fills; absent for a field that patches the record. */
  readonly address: AddressSlot | undefined;
  /** The type a written value must have. */
  readonly type: Type;
  /** Extra accepted spellings of the written type. */
  readonly accepts: readonly Type[];
  /** Whether an insert must fill the field. */
  readonly requiredOnCreate: boolean;
  /** Whether a patch may fill the field. An addressing field may not be patched. */
  readonly patchable: boolean;
}

const address = (
  name: string,
  slot: AddressSlot,
  type: Type,
  requiredOnCreate: boolean,
  accepts: readonly Type[] = [],
  patchable = true,
): SchemaField =>
  Object.freeze({
    name,
    hostKey: undefined,
    address: slot,
    type,
    accepts: Object.freeze([...accepts]) as readonly Type[],
    requiredOnCreate,
    patchable,
  });

const patch = (entry: PropertyEntry, requiredOnCreate: boolean): SchemaField =>
  Object.freeze({
    name: entry.name,
    hostKey: entry.name,
    address: undefined,
    type: entry.writeType ?? entry.type,
    accepts: entry.writeAccepts ?? (Object.freeze([]) as readonly Type[]),
    requiredOnCreate,
    patchable: true,
  });

/** The patch fields one note insert must fill, per the transaction contract. */
const REQUIRED_NOTE_FIELDS: ReadonlySet<string> = new Set([
  "type",
  "startTime",
  "endTime",
  "positionX",
]);

/** The patch fields one event insert must fill, per the transaction contract. */
const REQUIRED_EVENT_FIELDS: ReadonlySet<string> = new Set(["startTime", "endTime"]);

// Event values support both `start`/`end` and the explicit `startValue`/`endValue`
// aliases on create and update for numeric, colour, and text event tracks.
const eventValueFields: readonly SchemaField[] = ["start", "end"].map((key) =>
  Object.freeze({
    ...patch(
      {
        name: `${key}Value`,
        type: NUMBER,
        writeType: NUMBER,
        writeAccepts: [STRING, COLOR, arrayOf(NUMBER)],
      },
      false,
    ),
    hostKey: key,
    patchable: true,
  }),
);

const eventValueOptions = ["startFromTrack", "endValueIsOffset"].map((name) =>
  Object.freeze({ ...patch({ name, type: BOOLEAN, writeType: BOOLEAN }, false), patchable: false }),
);

const NOTE_ADDRESS_FIELDS = new Set(["lineId", "lineIndex"]);
const EVENT_ADDRESS_FIELDS = new Set(["lineId", "lineIndex", "eventType", "layer"]);

/** The schema of one chart family, addressing fields first. */
function schemaOf(object: MutableObjectName): readonly SchemaField[] {
  if (object === "lines") {
    return Object.freeze(
      LINE_PROPERTIES.filter((entry) => entry.writeType !== undefined).map((entry) =>
        patch(entry, false),
      ),
    );
  }
  const line = address("lineId", "line", entityId("line"), true, [STRING, NUMBER], true);
  const lineIndex = address("lineIndex", "lineIndex", NUMBER, false, [], true);
  if (object === "notes") {
    const fields = NOTE_PROPERTIES.filter(
      (entry) => entry.writeType !== undefined && !NOTE_ADDRESS_FIELDS.has(entry.name),
    ).map((entry) => patch(entry, REQUIRED_NOTE_FIELDS.has(entry.name)));
    return Object.freeze([line, lineIndex, ...fields]);
  }
  const track = [
    address("eventType", "eventType", STRING, true, [], true),
    address("layer", "layer", NUMBER, false, [STRING], true),
  ];
  const fields = EVENT_PROPERTIES.filter(
    (entry) => entry.writeType !== undefined && !EVENT_ADDRESS_FIELDS.has(entry.name),
  ).map((entry) => patch(entry, REQUIRED_EVENT_FIELDS.has(entry.name)));
  return Object.freeze([
    line,
    lineIndex,
    ...track,
    ...fields,
    ...eventValueFields,
    ...eventValueOptions,
  ]);
}

const SCHEMAS: ReadonlyMap<MutableObjectName, readonly SchemaField[]> = new Map([
  ["lines", schemaOf("lines")],
  ["notes", schemaOf("notes")],
  ["events", schemaOf("events")],
]);

const SCRIPT_FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/u;

/** Live `extendFields` registrations usable as ordinary member fields on a chart family. */
function extendSchemaFor(object: MutableObjectName): readonly SchemaField[] {
  const objectKind = object === "notes" ? "note" : object === "events" ? "event" : "judgeLine";
  return extendFields
    .list()
    .filter(
      (definition) =>
        definition.objectKind === objectKind && SCRIPT_FIELD_NAME.test(definition.field),
    )
    .map((definition) => {
      const type = definition.kind === "number" ? NUMBER : STRING;
      return Object.freeze({
        name: definition.field,
        hostKey: definition.field,
        address: undefined,
        type,
        accepts: Object.freeze([]) as readonly Type[],
        requiredOnCreate: false,
        patchable: true,
      });
    });
}

/** Every field an insert for `object` may fill, addressing fields included. */
export function createSchema(object: MutableObjectName): readonly SchemaField[] {
  return Object.freeze([...(SCHEMAS.get(object) ?? []), ...extendSchemaFor(object)]);
}

/** Every field a patch for `object` may fill; addressing fields are excluded. */
export function updateSchema(object: MutableObjectName): readonly SchemaField[] {
  return Object.freeze(createSchema(object).filter((field) => field.patchable));
}

/** The insert field `name` denotes, or undefined when the schema has no such field. */
export function createField(object: MutableObjectName, name: string): SchemaField | undefined {
  return createSchema(object).find((field) => field.name === name);
}

/** The patchable field `name` denotes, or undefined when a patch cannot fill it. */
export function updateField(object: MutableObjectName, name: string): SchemaField | undefined {
  return updateSchema(object).find((field) => field.name === name);
}

/** The fields an insert for `object` cannot omit. */
export function requiredCreateFields(object: MutableObjectName): readonly string[] {
  return createSchema(object)
    .filter((field) => field.requiredOnCreate)
    .map((field) => field.name);
}

/** Return whether a name denotes one of the mutable chart families. */
export function isMutableObject(name: unknown): name is MutableObjectName {
  return name === "lines" || name === "notes" || name === "events";
}
