/** Owns the batch-edit vocabulary: the fields and operations the panel offers. */
import type { MessageKey } from "../../../i18n/index.ts";
import type { Beat } from "../../global/chart/timing/beat.ts";
import type { LineEventValue } from "../../global/chart/chart.ts";
import type { BatchParameters, MultiEditKind } from "./parameters.ts";
import type { SelectionEditResult } from "../selection/edits.ts";
import { extendFields } from "../../global/chart/extendFields.ts";
import {
  formatBezierPoints,
  IDENTITY_BEZIER_POINTS,
  parseBezierPointText,
} from "../../utils/bezierPointText.ts";

/** An editor input supplied by a batch field value. */
export type BatchFieldInput = "bezier";

/**
 * Field-local behavior for the value a batch field edits.
 *
 * `parse` owns input sanity and normalization. `apply` owns the chart write, so
 * the planner does not need to recognize a field's storage shape.
 */
export interface BatchFieldValue {
  input?: BatchFieldInput;
  operations?: readonly string[];
  parse?: (value: unknown) => unknown;
  format?: (value: unknown) => string;
  apply?: (item: BatchItem, value: unknown) => void;
}

/** The shared declaration shape for note and event batch fields. */
export interface BatchFieldDefinition {
  key: string;
  label: string;
  value: BatchFieldValue;
}

const EMPTY_BATCH_FIELD_VALUE: BatchFieldValue = Object.freeze({});

/** Create one field declaration with the shared value contract. */
function defineBatchField(
  key: string,
  label: MessageKey | string,
  value: BatchFieldValue = EMPTY_BATCH_FIELD_VALUE,
): BatchFieldDefinition {
  return { key, label, value };
}

/** Parse one curve value into the chart-safe control-point array. */
function parseBezierBatchValue(value: unknown): number[] {
  const parsed = typeof value === "string" ? parseBezierPointText(value) : null;
  return parsed?.valid ? parsed.points : [...IDENTITY_BEZIER_POINTS];
}

/** Format one editor value through the field's shared text contract. */
function formatBezierBatchValue(value: unknown): string {
  return formatBezierPoints(Array.isArray(value) ? (value as number[]) : []);
}

/** Apply one parsed curve value to an event without exposing its storage shape. */
function applyBezierBatchValue(item: BatchItem, value: unknown): void {
  const points = Array.isArray(value) ? value : IDENTITY_BEZIER_POINTS;
  item.bezier = 1;
  item.bezierPoints = [...points];
}

/** Return the event field entry that owns one field's optional strategy. */
export function eventBatchField(field: string): BatchFieldDefinition | null {
  return EVENT_BATCH_FIELDS.find((entry) => entry.key === field) ?? null;
}

/** Return the extend field entry that owns one field's value contract. */
export function noteBatchField(field: string): BatchFieldDefinition | null {
  return noteBatchFields().find((entry) => entry.key === field) ?? null;
}

/** Resolve one field through the shared note/event batch vocabulary. */
export function batchFieldDefinition(
  kind: MultiEditKind,
  field: string,
): BatchFieldDefinition | null {
  return kind === "events" ? eventBatchField(field) : noteBatchField(field);
}

/**
 * The batch field keys whose bounds are typed as chart beats instead of plain
 * numbers, so a value reads as `bar:beat/divisor` in the form.
 */
const BEAT_FIELD_KEYS: Readonly<Record<MultiEditKind, readonly string[]>> = Object.freeze({
  notes: Object.freeze(["startTime", "endTime"]),
  events: Object.freeze(["t1", "t2"]),
});

/** Whether one batch field's bounds are entered as chart beats. */
export function batchFieldUsesBeat(kind: MultiEditKind, field: string): boolean {
  return BEAT_FIELD_KEYS[kind].includes(field);
}

/**
 * Extend field keys the panel and stored drafts used before the vocabulary adopted
 * the chart's own note property names. A draft, history entry, or scripted
 * recipe that still carries one keeps working.
 */
const LEGACY_NOTE_FIELDS: Readonly<Record<string, string>> = Object.freeze({
  x: "positionX",
  t1: "startTime",
  t2: "endTime",
});

/** Resolve a stored or scripted field key to the key the current vocabulary uses. */
export function normalizeBatchField(kind: MultiEditKind, field: string): string {
  return kind === "notes" ? (LEGACY_NOTE_FIELDS[field] ?? field) : field;
}

/**
 * Whether an event batch field is one destination rather than a per-object
 * distribution. Such a field reads the lower bound only and offers `To`.
 */
export function batchFieldIsSingle(field: string): boolean {
  return field === "layer";
}

/**
 * The note channels in panel order: position first, then the two beat bounds
 * directly above the line target so timing sits next to where it is applied.
 */
export const NOTE_BATCH_FIELDS: readonly BatchFieldDefinition[] = [
  defineBatchField("positionX", "editor.commands.multiEdit.channel.positionX"),
  defineBatchField("speed", "editor.commands.multiEdit.channel.speed"),
  defineBatchField("size", "editor.commands.multiEdit.channel.size"),
  defineBatchField("yOffset", "editor.commands.multiEdit.channel.yOffset"),
  defineBatchField("visibleTime", "editor.commands.multiEdit.channel.visibleTime"),
  defineBatchField("alpha", "editor.commands.multiEdit.channel.alpha"),
  defineBatchField("startTime", "editor.commands.multiEdit.channel.startTime"),
  defineBatchField("endTime", "editor.commands.multiEdit.channel.endTime"),
  defineBatchField("line", "editor.commands.multiEdit.channel.line"),
  defineBatchField("hitSound", "editor.commands.multiEdit.channel.hitSound", {
    operations: ["To"],
  }),
  defineBatchField("judgeArea", "editor.commands.multiEdit.channel.judgeArea"),
  defineBatchField("red", "editor.commands.multiEdit.channel.red"),
  defineBatchField("green", "editor.commands.multiEdit.channel.green"),
  defineBatchField("blue", "editor.commands.multiEdit.channel.blue"),
];

/** Return built-in and currently registered Extension note channels. */
export function noteBatchFields(): readonly BatchFieldDefinition[] {
  return Object.freeze([
    ...NOTE_BATCH_FIELDS,
    ...extendFields
      .list()
      .filter((field) => field.batch !== false)
      .map((field) =>
        defineBatchField(
          field.field,
          field.label,
          field.kind === "select" ? { operations: ["To"] } : undefined,
        ),
      ),
  ]);
}

/**
 * The note channels a surface offers, given the editing switches that gate them.
 *
 * A channel without a switch is always offered: position, start and end time,
 * line, judge area, and every contributed Extension field. Only a channel whose
 * own switch is off disappears, so a property the user turned off cannot hide an
 * unrelated one.
 */
export function noteBatchFieldsFor(
  switches: Readonly<Record<string, boolean | undefined>>,
): readonly BatchFieldDefinition[] {
  return noteBatchFields().filter((entry) => switches[entry.key] ?? true);
}

export const EVENT_BATCH_FIELDS: readonly BatchFieldDefinition[] = [
  defineBatchField("both", "editor.commands.multiEdit.eventField.both"),
  defineBatchField("start", "editor.commands.multiEdit.eventField.start"),
  defineBatchField("end", "editor.commands.multiEdit.eventField.end"),
  defineBatchField("red", "editor.commands.multiEdit.eventField.red"),
  defineBatchField("green", "editor.commands.multiEdit.eventField.green"),
  defineBatchField("blue", "editor.commands.multiEdit.eventField.blue"),
  defineBatchField("easing", "editor.commands.multiEdit.eventField.easing"),
  defineBatchField("bezier", "editor.commands.multiEdit.eventField.bezier", {
    input: "bezier",
    operations: ["To"],
    parse: parseBezierBatchValue,
    format: formatBezierBatchValue,
    apply: applyBezierBatchValue,
  }),
  defineBatchField("t1", "editor.commands.multiEdit.eventField.t1"),
  defineBatchField("t2", "editor.commands.multiEdit.eventField.t2"),
  defineBatchField("line", "editor.commands.multiEdit.eventField.line"),
  defineBatchField("layer", "editor.commands.multiEdit.eventField.layer", {
    operations: ["To"],
  }),
  defineBatchField("linkgroup", "editor.commands.multiEdit.eventField.linkgroup"),
];

/**
 * The event channels a surface offers, given the editing switches that gate
 * them.
 *
 * A channel without a switch is always offered. Only a channel whose own switch
 * is off disappears, so a property the user turned off cannot hide an unrelated
 * one.
 */
export function eventBatchFieldsFor(
  switches: Readonly<Record<string, boolean | undefined>>,
): readonly BatchFieldDefinition[] {
  return EVENT_BATCH_FIELDS.filter((entry) => switches[entry.key] ?? true);
}

/**
 * Offer a gated field list while keeping the field the current draft, history
 * entry, or script recipe selected.
 *
 * A switch turned off after a value was stored must not leave the picker without
 * the field it is showing; the selected field joins the visible ones in
 * vocabulary order so the list still reads the same way.
 */
export function batchFieldsWithSelected(
  kind: MultiEditKind,
  offered: readonly BatchFieldDefinition[],
  field: string,
): readonly BatchFieldDefinition[] {
  if (offered.some((entry) => entry.key === field)) {
    return offered;
  }
  const vocabulary = kind === "notes" ? noteBatchFields() : EVENT_BATCH_FIELDS;
  if (!vocabulary.some((entry) => entry.key === field)) {
    return offered;
  }
  return vocabulary.filter(
    (entry) => entry.key === field || offered.some((visible) => visible.key === entry.key),
  );
}

export const BATCH_OPERATIONS: readonly (readonly [string, MessageKey])[] = [
  ["By", "editor.commands.multiEdit.operation.by"],
  ["To", "editor.commands.multiEdit.operation.to"],
  ["Times", "editor.commands.multiEdit.operation.times"],
  ["Max", "editor.commands.multiEdit.operation.max"],
  ["Min", "editor.commands.multiEdit.operation.min"],
  ["Flip", "editor.commands.multiEdit.operation.flip"],
];

/**
 * A note or an event as a batch edit addresses it: both shapes carry the beat
 * range, and every other field is read and written by name.
 */
export interface BatchItem {
  startTime: Beat;
  endTime: Beat;
  type?: unknown;
  positionX?: unknown;
  start?: LineEventValue;
  end?: LineEventValue;
  shader?: unknown;
  easingType?: number;
  easingLeft?: number;
  easingRight?: number;
  bezier?: number | boolean;
  bezierPoints?: number[];
  [field: string]: unknown;
}

/** A batch parameter set plus the one option the panel keeps outside it. */
export type BatchEditOptions = Partial<BatchParameters> & {
  eventApplicationMode?: string;
  /** Restrict an event batch edit to the selected event tracks. */
  eventTypes?: readonly string[];
  /** Legacy single-track adapter for saved recipes and older callers. */
  eventType?: string;
  /**
   * Master seed for this plan. The panel supplies one seed per preview/apply
   * pair so the committed values match the ghost; omitting it draws fresh
   * randomness, so an undo or a second apply cannot replay the same values.
   */
  seed?: number;
};

/** One planned edit: the object before and after, and where it lands. */
export interface BatchChange {
  kind: MultiEditKind;
  type: string;
  index: number;
  before: BatchItem;
  after: BatchItem;
  /** Target line; the source line when it is absent from `sourceLineIndex`. */
  lineIndex: number;
  /** Line the object is read from when this change moves it to another line. */
  sourceLineIndex?: number;
  /** Event layer the change writes to; absent means the edited layer. */
  eventLayer?: number;
  /** Append the result instead of replacing the source object. */
  copy: boolean;
  priority?: number;
}

/** The chart a batch edit would produce, plus the changes behind it. */
export interface MultiEditResult extends SelectionEditResult {
  changes: BatchChange[];
  /**
   * Objects whose planned result the chart could not store, such as a note moved
   * to a line that no longer exists. The plan leaves them untouched and the
   * commit only writes `changes`, so the editing surface can apply the batch to
   * the objects that accept it and report the rest.
   */
  skipped?: number;
}
