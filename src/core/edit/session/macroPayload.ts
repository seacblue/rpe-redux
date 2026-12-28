/* eslint-disable max-lines -- macro payload schema, transaction extraction, chart-diff inference, and v1/v2 codec share one contract. */
/**
 * Serializable macro action payloads, chart-diff inference, and v1/v2 JSON codec.
 *
 * Every payload is plain JSON data with no closures, DOM handles, or live chart
 * references so recorded steps can persist across sessions and replay
 * deterministically in one transaction.
 */
import {
  EVENT_TRACKS,
  EVENT_TYPES,
  EXTENDED_TYPES,
  isNoteType,
  type Chart,
  type JudgeLine,
  type JudgeLineEvent,
  type JudgeLineNote,
  type LineEventLayer,
} from "../../global/chart/chart.ts";
import { MAX_BASE_EVENT_LAYERS } from "../../global/chart/chartVocabulary.ts";
import {
  compareBeats,
  isBeat,
  normalizeBeat,
  subtractBeats,
  toBeat,
} from "../../global/chart/timing/beat.ts";
import { isRecord } from "../../utils/guards.ts";
import { isChartObjectId, type ChartObjectId } from "../../global/chart/identity.ts";
import type { ChartTransactionRequest } from "../transaction/contract.ts";
import { extendFields } from "../../global/chart/extendFields.ts";
import type { HistoryEntryMetadata, HistoryEntryOrigin } from "./history.ts";
import type { SelectionState } from "./selectionHistory.ts";
import type { BatchEditRecipe, CloneParameters } from "../multiEdit/parameters.ts";

/** Canonical reduced beat triple stored in macro payloads. */
export type MacroBeat = readonly [number, number, number];

/** Serializable event value copied into a macro payload. */
export type MacroEventValue = number | readonly number[] | string | null;

/** Serializable note snapshot without ephemeral runtime object ids. */
export interface MacroNoteSnapshot {
  readonly [field: string]: unknown;
  readonly type: number;
  readonly startTime: MacroBeat;
  readonly endTime: MacroBeat;
  readonly positionX: number;
  readonly above?: number;
  readonly isFake?: number;
  readonly speed?: number;
  readonly size?: number;
  readonly yOffset?: number;
  readonly visibleTime?: number;
  readonly alpha?: number;
  readonly color?: readonly number[];
  readonly hitSound?: string;
}

/** Structural note matcher used for explicit delete/update replay. */
export interface MacroNoteMatcher {
  readonly index?: number;
  readonly type?: number;
  readonly startTime?: MacroBeat;
  readonly endTime?: MacroBeat;
  readonly positionX?: number;
}

/** Serializable subset of editable note fields. */
export interface MacroNotePatch {
  readonly [field: string]: unknown;
  readonly type?: number;
  readonly startTime?: MacroBeat;
  readonly endTime?: MacroBeat;
  readonly positionX?: number;
  readonly above?: number;
  readonly isFake?: number;
  readonly speed?: number;
  readonly size?: number;
  readonly yOffset?: number;
  readonly visibleTime?: number;
  readonly alpha?: number;
  readonly color?: readonly number[];
  readonly hitSound?: string;
}

/** Serializable event snapshot without ephemeral runtime object ids. */
export interface MacroEventSnapshot {
  readonly [field: string]: unknown;
  readonly startTime: MacroBeat;
  readonly endTime: MacroBeat;
  readonly start: MacroEventValue;
  readonly end: MacroEventValue;
  readonly easingType?: number;
  readonly easingLeft?: number;
  readonly easingRight?: number;
  readonly bezier?: number | boolean;
  readonly bezierPoints?: readonly number[];
  readonly linkgroup?: number;
  readonly inst?: number;
  readonly font?: string;
}

/** Structural event matcher used for explicit delete/update replay. */
export interface MacroEventMatcher {
  readonly index?: number;
  readonly startTime?: MacroBeat;
  readonly endTime?: MacroBeat;
}

/** Serializable subset of editable event fields. */
export interface MacroEventPatch {
  readonly [field: string]: unknown;
  readonly startTime?: MacroBeat;
  readonly endTime?: MacroBeat;
  readonly start?: MacroEventValue;
  readonly end?: MacroEventValue;
  readonly easingType?: number;
  readonly easingLeft?: number;
  readonly easingRight?: number;
  readonly bezier?: number | boolean;
  readonly bezierPoints?: readonly number[];
  readonly linkgroup?: number;
  readonly inst?: number;
  readonly font?: string;
}

/** Supported note-level transform kinds captured by the macro recorder. */
export type MacroNoteTransformKind =
  "mirrorX" | "flipAbove" | "changeType" | "setSpeed" | "setFake";

/** Structured, JSON-serializable action recorded for deterministic macro replay. */
export type MacroActionPayload =
  | {
      readonly kind: "notes.create";
      readonly lineIndex: number;
      readonly notes: readonly MacroNoteSnapshot[];
    }
  | {
      readonly kind: "notes.delete";
      readonly lineIndex: number;
      readonly targets: readonly MacroNoteMatcher[];
      readonly scope?: "selection" | "explicit";
    }
  | {
      readonly kind: "notes.update";
      readonly lineIndex: number;
      readonly patch: MacroNotePatch;
      readonly targets?: readonly MacroNoteMatcher[];
      readonly scope?: "selection" | "explicit";
    }
  | {
      readonly kind: "notes.move";
      readonly lineIndex: number;
      readonly deltaBeat: MacroBeat;
      readonly deltaX: number;
      readonly targetLineDelta?: number;
      readonly targets?: readonly MacroNoteMatcher[];
      readonly scope?: "selection" | "explicit";
    }
  | {
      readonly kind: "notes.transform";
      readonly transform: MacroNoteTransformKind;
      readonly value?: number;
      readonly lineIndex?: number;
      readonly targets?: readonly MacroNoteMatcher[];
      readonly scope?: "selection" | "explicit";
    }
  | {
      readonly kind: "events.create";
      readonly lineIndex: number;
      readonly layerIndex: number;
      readonly eventType: string;
      readonly events: readonly MacroEventSnapshot[];
    }
  | {
      readonly kind: "events.delete";
      readonly lineIndex: number;
      readonly layerIndex: number;
      readonly eventType: string;
      readonly targets: readonly MacroEventMatcher[];
      readonly scope?: "selection" | "explicit";
    }
  | {
      readonly kind: "events.update";
      readonly lineIndex: number;
      readonly layerIndex: number;
      readonly eventType: string;
      readonly patch: MacroEventPatch;
      readonly targets?: readonly MacroEventMatcher[];
      readonly scope?: "selection" | "explicit";
    }
  | {
      readonly kind: "lines.create";
      readonly name: string;
      readonly props?: Record<string, unknown>;
    }
  | {
      readonly kind: "lines.delete";
      readonly lineIndex: number;
    }
  | {
      readonly kind: "lines.update";
      readonly lineIndex: number;
      readonly patch: Record<string, unknown>;
    }
  | {
      readonly kind: "batch.edit";
      readonly object: "notes" | "events";
      readonly values: BatchEditRecipe;
    }
  | {
      readonly kind: "batch.clone";
      readonly values: CloneParameters;
      readonly division: number;
    }
  | {
      readonly kind: "transaction.batch";
      readonly actions: readonly MacroActionPayload[];
    };

/** Serialized step shape carried by macro JSON exports and imports. */
export interface MacroDocumentStep {
  readonly historyId: number;
  readonly label: string;
  readonly affectedCount: number;
  readonly at: number;
  readonly origin?: HistoryEntryOrigin;
  readonly replayable: boolean;
  readonly payload?: MacroActionPayload;
}

/** Result returned when parsing an imported macro JSON document. */
export type MacroDocumentParseResult =
  | { readonly ok: true; readonly version: 1 | 2; readonly steps: readonly MacroDocumentStep[] }
  | { readonly ok: false; readonly reason: string };

/** Maximum number of steps accepted in one recorded or imported macro document. */
export const MAX_MACRO_STEPS = 500;
/** Maximum serialized byte length accepted when parsing an imported macro document. */
export const MAX_MACRO_DOCUMENT_BYTES = 4 * 1024 * 1024;
/** Maximum elements inside one macro action array (`notes`, `events`, `targets`, `actions`). */
export const MAX_MACRO_ITEMS_PER_ACTION = 5_000;

const EPSILON = 1e-6;
const ZERO_BEAT: MacroBeat = Object.freeze([0, 0, 1]);
const FORBIDDEN_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const LINE_EDITABLE_FIELDS = [
  "Name",
  "Group",
  "Texture",
  "bpmfactor",
  "father",
  "rotateWithFather",
  "isCover",
  "zOrder",
  "anchor",
  "isGif",
  "attachUI",
  "alphaControl",
  "posControl",
  "sizeControl",
  "skewControl",
  "yControl",
] as const;
const LINE_EDITABLE_FIELD_SET = new Set<string>(LINE_EDITABLE_FIELDS);
const LINE_STRUCTURAL_FIELDS = new Set(["id", "notes", "eventLayers", "extended", "numOfNotes"]);
const NOTE_PATCH_KEYS = [
  "type",
  "startTime",
  "endTime",
  "positionX",
  "above",
  "isFake",
  "speed",
  "size",
  "yOffset",
  "visibleTime",
  "alpha",
  "color",
  "hitSound",
] as const;
const NOTE_PATCH_KEY_SET = new Set<string>(NOTE_PATCH_KEYS);
const NOTE_MATCHER_KEY_SET = new Set<string>([
  "index",
  "type",
  "startTime",
  "endTime",
  "positionX",
]);
const EVENT_PATCH_KEYS = [
  "startTime",
  "endTime",
  "start",
  "end",
  "easingType",
  "easingLeft",
  "easingRight",
  "bezier",
  "bezierPoints",
  "linkgroup",
  "inst",
  "font",
] as const;
const EVENT_PATCH_KEY_SET = new Set<string>(EVENT_PATCH_KEYS);
const EVENT_MATCHER_KEY_SET = new Set<string>(["index", "startTime", "endTime"]);
const EVENT_TYPE_SET = new Set<string>(EVENT_TYPES);
const EXTENDED_TYPE_SET = new Set<string>(EXTENDED_TYPES);
const TRANSFORM_KINDS = new Set<string>([
  "mirrorX",
  "flipAbove",
  "changeType",
  "setSpeed",
  "setFake",
]);
const ORIGIN_KEY_SET = new Set<string>(["kind", "clientId", "requestId", "undoOf", "compensated"]);

/** Deep structural equality for plain JSON-like values. */
function sameJsonValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (typeof left === "number" && typeof right === "number") {
    return Math.abs(left - right) <= EPSILON;
  }
  if (Array.isArray(left)) {
    if (!Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    return left.every((entry, index) => sameJsonValue(entry, right[index]));
  }
  if (!isRecord(left) || !isRecord(right)) {
    return false;
  }
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) {
    return false;
  }
  return keys.every((key) => Object.hasOwn(right, key) && sameJsonValue(left[key], right[key]));
}

/** Strips non-JSON values from a record while preserving primitives and arrays. */
function sanitizeJsonValue(value: unknown): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeJsonValue(item)).filter((item) => item !== undefined);
  }
  if (isRecord(value)) {
    const clean: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      const sanitized = sanitizeJsonValue(entry);
      if (sanitized !== undefined) {
        clean[key] = sanitized;
      }
    }
    return clean;
  }
  return undefined;
}

/** Extracts plain serializable judge-line fields, omitting structural containers. */
function sanitizeLinePatch(
  raw: Record<string, unknown>,
  omitName = false,
): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (LINE_STRUCTURAL_FIELDS.has(key) || (omitName && key === "Name")) {
      continue;
    }
    const sanitized = sanitizeJsonValue(value);
    if (sanitized !== undefined) {
      clean[key] = sanitized;
    }
  }
  return clean;
}

/** Normalizes a beat input into a frozen canonical beat triple. */
function cleanBeat(value: unknown, fallback: MacroBeat = ZERO_BEAT): MacroBeat {
  if (isBeat(value)) {
    return normalizeBeat(value);
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return toBeat(value);
  }
  return [...fallback];
}

/** Converts a live note into a JSON-serializable snapshot without its runtime id. */
export function snapshotMacroNote(note: Partial<JudgeLineNote>): MacroNoteSnapshot {
  const startTime = cleanBeat(note.startTime);
  const endTime = cleanBeat(note.endTime, startTime);
  const snapshot: Record<string, unknown> = {
    type: typeof note.type === "number" && Number.isFinite(note.type) ? note.type : 1,
    startTime,
    endTime,
    positionX:
      typeof note.positionX === "number" && Number.isFinite(note.positionX) ? note.positionX : 0,
  };
  if (note.above !== undefined && note.above !== null) {
    const above = Number(note.above);
    if (Number.isFinite(above)) {
      snapshot.above = above;
    }
  }
  if (note.isFake !== undefined) {
    snapshot.isFake = Number(note.isFake) ? 1 : 0;
  }
  for (const field of ["speed", "size", "yOffset", "visibleTime", "alpha"] as const) {
    const value = note[field];
    if (typeof value === "number" && Number.isFinite(value)) {
      snapshot[field] = value;
    }
  }
  if (Array.isArray(note.color) && note.color.every((channel) => typeof channel === "number")) {
    snapshot.color = [...note.color];
  }
  if (typeof note.hitSound === "string" && note.hitSound.length > 0) {
    snapshot.hitSound = note.hitSound;
  }
  copyExtendFields(snapshot, note as Record<string, unknown>, "note");
  return snapshot as unknown as MacroNoteSnapshot;
}

/** Builds a structural matcher for one note on a judge line. */
export function macroNoteMatcher(note: JudgeLineNote, index?: number): MacroNoteMatcher {
  return {
    ...(index !== undefined ? { index } : {}),
    type: note.type,
    startTime: cleanBeat(note.startTime),
    endTime: cleanBeat(note.endTime, cleanBeat(note.startTime)),
    positionX: Number(note.positionX ?? 0),
  };
}

const SCRIPT_EXTEND_FIELD = /^[A-Za-z_][A-Za-z0-9_]*$/u;

/** Copies live `extendFields` registrations from a chart record into a macro snapshot. */
function copyExtendFields(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
  objectKind: "note" | "event" | "judgeLine",
): void {
  for (const definition of extendFields.list()) {
    if (definition.objectKind !== objectKind || !SCRIPT_EXTEND_FIELD.test(definition.field)) {
      continue;
    }
    const value = source[definition.field];
    if (definition.kind === "number") {
      if (typeof value === "number" && Number.isFinite(value)) {
        target[definition.field] = value;
      }
    } else if (typeof value === "string") {
      target[definition.field] = value;
    }
  }
}

/** Appends sanitized custom extend-field entries from a raw patch. */
function appendExtendFieldPatch(
  output: Record<string, unknown>,
  raw: Record<string, unknown>,
  objectKind: "note" | "event" | "judgeLine",
): void {
  for (const [key, value] of Object.entries(raw)) {
    const definition = extendFields.findByField(key, objectKind);
    if (!definition || !SCRIPT_EXTEND_FIELD.test(key) || value === undefined) {
      continue;
    }
    if (definition.kind === "number") {
      if (typeof value === "number" && Number.isFinite(value)) {
        output[key] = value;
      }
    } else if (typeof value === "string") {
      output[key] = value;
    }
  }
}

/** Sanitizes an arbitrary note patch into a serializable `MacroNotePatch`. */
function sanitizeNotePatch(raw: Record<string, unknown>): MacroNotePatch {
  const patch: Record<string, unknown> = {};
  for (const key of NOTE_PATCH_KEYS) {
    if (!Object.hasOwn(raw, key) || raw[key] === undefined) {
      continue;
    }
    const value = raw[key];
    if (key === "startTime" || key === "endTime") {
      if (isBeat(value) || (typeof value === "number" && Number.isFinite(value))) {
        patch[key] = cleanBeat(value);
      }
      continue;
    }
    if (key === "color") {
      if (Array.isArray(value) && value.every((entry) => typeof entry === "number")) {
        patch.color = [...value];
      }
      continue;
    }
    if (key === "hitSound") {
      if (typeof value === "string") {
        patch.hitSound = value;
      }
      continue;
    }
    if (key === "isFake") {
      patch.isFake = Number(value) ? 1 : 0;
      continue;
    }
    const numeric = Number(value);
    if (Number.isFinite(numeric)) {
      patch[key] = numeric;
    }
  }
  appendExtendFieldPatch(patch, raw, "note");
  return patch as MacroNotePatch;
}

/** Sanitizes one polymorphic event value. */
function sanitizeEventValue(value: unknown): MacroEventValue | undefined {
  if (value === null || typeof value === "string") {
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (
    Array.isArray(value) &&
    value.every((item) => typeof item === "number" && Number.isFinite(item))
  ) {
    return [...value];
  }
  return undefined;
}

/** Converts a live event into a JSON-serializable snapshot without its runtime id. */
export function snapshotMacroEvent(event: Partial<JudgeLineEvent>): MacroEventSnapshot {
  const startTime = cleanBeat(event.startTime);
  const endTime = cleanBeat(event.endTime, startTime);
  const snapshot: Record<string, unknown> = {
    startTime,
    endTime,
    start: sanitizeEventValue(event.start) ?? 0,
    end: sanitizeEventValue(event.end) ?? 0,
  };
  for (const field of ["easingType", "easingLeft", "easingRight", "linkgroup"] as const) {
    const value = event[field];
    if (typeof value === "number" && Number.isFinite(value)) {
      snapshot[field] = value;
    }
  }
  if (typeof event.bezier === "number" || typeof event.bezier === "boolean") {
    snapshot.bezier = event.bezier;
  }
  if (
    Array.isArray(event.bezierPoints) &&
    event.bezierPoints.every((point) => typeof point === "number" && Number.isFinite(point))
  ) {
    snapshot.bezierPoints = [...event.bezierPoints];
  }
  if (event.inst !== undefined) {
    snapshot.inst = Number(event.inst) ? 1 : 0;
  }
  if (typeof event.font === "string") {
    snapshot.font = event.font;
  }
  copyExtendFields(snapshot, event as Record<string, unknown>, "event");
  return snapshot as unknown as MacroEventSnapshot;
}

/** Builds a structural matcher for one event on a track. */
export function macroEventMatcher(event: JudgeLineEvent, index?: number): MacroEventMatcher {
  return {
    ...(index !== undefined ? { index } : {}),
    startTime: cleanBeat(event.startTime),
    endTime: cleanBeat(event.endTime, cleanBeat(event.startTime)),
  };
}

/** Sanitizes an event patch into a serializable `MacroEventPatch`. */
function sanitizeEventPatch(raw: Record<string, unknown>): MacroEventPatch {
  const patch: Record<string, unknown> = {};
  for (const key of EVENT_PATCH_KEYS) {
    if (!Object.hasOwn(raw, key) || raw[key] === undefined) {
      continue;
    }
    const value = raw[key];
    if (key === "startTime" || key === "endTime") {
      if (isBeat(value) || (typeof value === "number" && Number.isFinite(value))) {
        patch[key] = cleanBeat(value);
      }
      continue;
    }
    if (key === "start" || key === "end") {
      const sanitized = sanitizeEventValue(value);
      if (sanitized !== undefined) {
        patch[key] = sanitized;
      }
      continue;
    }
    if (key === "bezier") {
      if (typeof value === "number" || typeof value === "boolean") {
        patch.bezier = value;
      }
      continue;
    }
    if (key === "bezierPoints") {
      if (Array.isArray(value) && value.every((item) => typeof item === "number")) {
        patch.bezierPoints = [...value];
      }
      continue;
    }
    if (key === "font") {
      if (typeof value === "string") {
        patch.font = value;
      }
      continue;
    }
    if (key === "inst") {
      patch.inst = Number(value) ? 1 : 0;
      continue;
    }
    const numeric = Number(value);
    if (Number.isFinite(numeric)) {
      patch[key] = numeric;
    }
  }
  appendExtendFieldPatch(patch, raw, "event");
  return patch as MacroEventPatch;
}

/** Collapses an action list into `undefined`, one payload, or a batch payload. */
export function combineMacroPayloads(
  actions: readonly MacroActionPayload[],
): MacroActionPayload | undefined {
  if (actions.length === 0) {
    return undefined;
  }
  if (actions.length === 1) {
    return actions[0];
  }
  return { kind: "transaction.batch", actions };
}

/** Converts MultiEdit/Clone history metadata into one encapsulated batch recipe payload. */
export function macroPayloadFromRecipe(recipe: {
  readonly id: string;
  readonly params: unknown;
}): MacroActionPayload | undefined {
  if (!isRecord(recipe.params)) {
    return undefined;
  }
  const { division, seed: unusedSeed, ...params } = recipe.params;
  void unusedSeed;
  if (recipe.id === "builtin.multi-edit.clone") {
    return {
      kind: "batch.clone",
      values: sanitizeJsonValue(params) as CloneParameters,
      division: typeof division === "number" && Number.isFinite(division) ? division : 4,
    };
  }
  if (recipe.id === "builtin.multi-edit.notes" || recipe.id === "builtin.multi-edit.events") {
    const object = recipe.id.endsWith(".events") ? "events" : "notes";
    return {
      kind: "batch.edit",
      object,
      values: sanitizeJsonValue(params) as BatchEditRecipe,
    };
  }
  return undefined;
}

/** Resolves the stored macro layer index (-1 for extended tracks). */
function macroLayerIndex(eventType: string, eventLayer: number): number {
  return (EXTENDED_TYPES as readonly string[]).includes(eventType) ? -1 : eventLayer;
}

/** Builds history metadata and macro payload for one or more newly inserted events. */
export function eventInsertMetadata(
  lineIndex: number,
  eventLayer: number,
  inserted: readonly { readonly eventType: string; readonly event: JudgeLineEvent }[],
): HistoryEntryMetadata {
  const affectedObjectIds = inserted
    .map((entry) => entry.event.id)
    .filter((id): id is ChartObjectId => isChartObjectId(id));
  const macro = combineMacroPayloads(
    inserted.map((entry) => ({
      kind: "events.create",
      lineIndex,
      layerIndex: macroLayerIndex(entry.eventType, eventLayer),
      eventType: entry.eventType,
      events: [snapshotMacroEvent(entry.event)],
    })),
  );
  return { affectedObjectIds, ...(macro ? { macro } : {}) };
}

/** Builds history metadata and macro payload for deleted events across tracks on one line. */
export function eventDeleteMetadata(
  lineIndex: number,
  eventLayer: number,
  tracks: readonly {
    readonly eventType: string;
    readonly list: readonly JudgeLineEvent[];
    readonly indices: ReadonlySet<number>;
  }[],
  scope: "selection" | "explicit",
): HistoryEntryMetadata {
  const affectedObjectIds: ChartObjectId[] = [];
  const actions: MacroActionPayload[] = [];
  for (const track of tracks) {
    const targets = [...track.indices]
      .sort((left, right) => left - right)
      .flatMap((index) => {
        const candidate = track.list[index];
        if (!candidate) {
          return [];
        }
        if (isChartObjectId(candidate.id)) {
          affectedObjectIds.push(candidate.id);
        }
        return [macroEventMatcher(candidate, index)];
      });
    if (targets.length > 0) {
      actions.push({
        kind: "events.delete",
        lineIndex,
        layerIndex: macroLayerIndex(track.eventType, eventLayer),
        eventType: track.eventType,
        targets,
        scope,
      });
    }
  }
  const macro = combineMacroPayloads(actions);
  return { affectedObjectIds, ...(macro ? { macro } : {}) };
}

/** Builds history metadata and macro payload for updated events on one track. */
export function eventUpdateMetadata(
  lineIndex: number,
  eventLayer: number,
  eventType: string,
  list: readonly JudgeLineEvent[],
  indices: readonly number[],
  rawPatch: Record<string, unknown>,
): HistoryEntryMetadata {
  const affectedObjectIds = indices
    .map((index) => list[index]?.id)
    .filter((id): id is ChartObjectId => isChartObjectId(id));
  const targets = indices.flatMap((index) => {
    const candidate = list[index];
    return candidate ? [macroEventMatcher(candidate, index)] : [];
  });
  const normalizedPatch: Record<string, unknown> = {
    ...rawPatch,
    ...(rawPatch.nextStartBeat !== undefined ? { startTime: rawPatch.nextStartBeat } : {}),
    ...(rawPatch.nextEndBeat !== undefined ? { endTime: rawPatch.nextEndBeat } : {}),
  };
  const patch = sanitizeEventPatch(normalizedPatch);
  return {
    affectedObjectIds,
    ...(Object.keys(patch).length > 0
      ? {
          macro: {
            kind: "events.update",
            lineIndex,
            layerIndex: macroLayerIndex(eventType, eventLayer),
            eventType,
            patch,
            targets,
            scope: "explicit",
          },
        }
      : {}),
  };
}

/** Estimates the number of chart objects touched by one macro payload. */
export function countMacroPayloadAffected(payload: MacroActionPayload): number {
  switch (payload.kind) {
    case "notes.create":
      return payload.notes.length;
    case "notes.delete":
      return payload.targets.length;
    case "notes.update":
    case "notes.move":
    case "notes.transform":
      return Math.max(1, payload.targets?.length ?? 1);
    case "events.create":
      return payload.events.length;
    case "events.delete":
      return payload.targets.length;
    case "events.update":
      return Math.max(1, payload.targets?.length ?? 1);
    case "lines.create":
    case "lines.delete":
    case "lines.update":
      return 1;
    case "batch.edit":
    case "batch.clone":
      return 1;
    case "transaction.batch":
      return payload.actions.reduce((sum, entry) => sum + countMacroPayloadAffected(entry), 0);
  }
}

/** Finds a line index in `chart` by stable id. */
function findLineIndexById(chart: Chart, lineId: string | undefined): number {
  if (!lineId) {
    return -1;
  }
  return (chart.judgeLineList ?? []).findIndex((line) => line.id === lineId);
}

/** Finds a note by id across all judge lines in `chart`. */
function findNoteById(
  chart: Chart,
  noteId: string,
): { lineIndex: number; noteIndex: number; note: JudgeLineNote } | null {
  const lines = chart.judgeLineList ?? [];
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const notes = lines[lineIndex]?.notes ?? [];
    for (let noteIndex = 0; noteIndex < notes.length; noteIndex += 1) {
      if (notes[noteIndex]?.id === noteId) {
        return { lineIndex, noteIndex, note: notes[noteIndex] };
      }
    }
  }
  return null;
}

/** Iterates every event track present on a judge line, returning its layer index (-1 = extended). */
function lineEventTracks(
  line: JudgeLine | undefined,
): { layerIndex: number; eventType: string; events: readonly JudgeLineEvent[] }[] {
  if (!line) {
    return [];
  }
  const results: { layerIndex: number; eventType: string; events: readonly JudgeLineEvent[] }[] =
    [];
  const layers = line.eventLayers ?? [];
  for (let layerIndex = 0; layerIndex < layers.length; layerIndex += 1) {
    const layer = layers[layerIndex];
    if (!layer) {
      continue;
    }
    for (const [eventType, value] of Object.entries(layer)) {
      if (Array.isArray(value)) {
        results.push({ layerIndex, eventType, events: value });
      }
    }
  }
  if (line.extended) {
    for (const [eventType, value] of Object.entries(line.extended)) {
      if (Array.isArray(value)) {
        results.push({ layerIndex: -1, eventType, events: value });
      }
    }
  }
  return results;
}

/** Finds an event by id across all lines and event layers in `chart`. */
function findEventById(
  chart: Chart,
  eventId: string,
): {
  lineIndex: number;
  layerIndex: number;
  eventType: string;
  eventIndex: number;
  event: JudgeLineEvent;
} | null {
  const lines = chart.judgeLineList ?? [];
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    for (const track of lineEventTracks(lines[lineIndex])) {
      for (let eventIndex = 0; eventIndex < track.events.length; eventIndex += 1) {
        if (track.events[eventIndex]?.id === eventId) {
          return {
            lineIndex,
            layerIndex: track.layerIndex,
            eventType: track.eventType,
            eventIndex,
            event: track.events[eventIndex],
          };
        }
      }
    }
  }
  return null;
}

/** Converts one committed chart transaction request into a replayable macro payload. */
export function macroPayloadFromTransaction(
  request: ChartTransactionRequest,
  beforeChart: Chart,
  afterChart: Chart,
): MacroActionPayload | undefined {
  const actions: MacroActionPayload[] = [];

  if (request.lines) {
    const deletedIndexes = (request.lines.delete ?? [])
      .map((id) => findLineIndexById(beforeChart, id))
      .filter((index) => index >= 0)
      .sort((left, right) => right - left);
    for (const lineIndex of deletedIndexes) {
      actions.push({ kind: "lines.delete", lineIndex });
    }
    for (const entry of request.lines.insert ?? []) {
      const name = typeof entry.line.Name === "string" ? entry.line.Name : "Untitled";
      const props = sanitizeLinePatch(entry.line as Record<string, unknown>, true);
      actions.push({
        kind: "lines.create",
        name,
        ...(Object.keys(props).length > 0 ? { props } : {}),
      });
    }
    for (const entry of request.lines.update ?? []) {
      const lineIndex =
        findLineIndexById(afterChart, entry.id) >= 0
          ? findLineIndexById(afterChart, entry.id)
          : findLineIndexById(beforeChart, entry.id);
      if (lineIndex < 0) {
        continue;
      }
      const patch = sanitizeLinePatch(entry.patch as Record<string, unknown>);
      if (Object.keys(patch).length > 0) {
        actions.push({ kind: "lines.update", lineIndex, patch });
      }
    }
  }

  if (request.notes) {
    const createdByLine = new Map<number, MacroNoteSnapshot[]>();
    for (const entry of request.notes.insert ?? []) {
      const lineIndex =
        entry.lineIndex ??
        (findLineIndexById(afterChart, entry.lineId) >= 0
          ? findLineIndexById(afterChart, entry.lineId)
          : findLineIndexById(beforeChart, entry.lineId));
      if (lineIndex < 0) {
        continue;
      }
      const bucket = createdByLine.get(lineIndex) ?? [];
      bucket.push(snapshotMacroNote(entry.note));
      createdByLine.set(lineIndex, bucket);
    }
    for (const [lineIndex, notes] of createdByLine) {
      actions.push({ kind: "notes.create", lineIndex, notes });
    }

    const updatedGroups = new Map<
      string,
      { lineIndex: number; patch: MacroNotePatch; targets: MacroNoteMatcher[] }
    >();
    for (const entry of request.notes.update ?? []) {
      const located = findNoteById(beforeChart, entry.id);
      if (!located) {
        continue;
      }
      const patch = sanitizeNotePatch(entry.patch as Record<string, unknown>);
      if (Object.keys(patch).length === 0) {
        continue;
      }
      const key = `${located.lineIndex}:${JSON.stringify(patch)}`;
      const group = updatedGroups.get(key) ?? { lineIndex: located.lineIndex, patch, targets: [] };
      group.targets.push(macroNoteMatcher(located.note, located.noteIndex));
      updatedGroups.set(key, group);
    }
    for (const group of updatedGroups.values()) {
      actions.push({
        kind: "notes.update",
        lineIndex: group.lineIndex,
        patch: group.patch,
        targets: group.targets,
        scope: "explicit",
      });
    }

    const deletedByLine = new Map<number, MacroNoteMatcher[]>();
    for (const id of request.notes.delete ?? []) {
      const located = findNoteById(beforeChart, id);
      if (!located) {
        continue;
      }
      const bucket = deletedByLine.get(located.lineIndex) ?? [];
      bucket.push(macroNoteMatcher(located.note, located.noteIndex));
      deletedByLine.set(located.lineIndex, bucket);
    }
    for (const [lineIndex, targets] of deletedByLine) {
      actions.push({ kind: "notes.delete", lineIndex, targets, scope: "explicit" });
    }
  }

  if (request.events) {
    const createdByTrack = new Map<
      string,
      { lineIndex: number; layerIndex: number; eventType: string; events: MacroEventSnapshot[] }
    >();
    for (const entry of request.events.insert ?? []) {
      const lineIndex =
        entry.lineIndex ??
        (findLineIndexById(afterChart, entry.lineId) >= 0
          ? findLineIndexById(afterChart, entry.lineId)
          : findLineIndexById(beforeChart, entry.lineId));
      if (lineIndex < 0) {
        continue;
      }
      const isExtended =
        entry.layer === "extended" ||
        (entry.layer === undefined &&
          (EXTENDED_TYPES as readonly string[]).includes(entry.eventType));
      const layerIndex = isExtended ? -1 : typeof entry.layer === "number" ? entry.layer : 0;
      const key = `${lineIndex}:${layerIndex}:${entry.eventType}`;
      const group = createdByTrack.get(key) ?? {
        lineIndex,
        layerIndex,
        eventType: entry.eventType,
        events: [],
      };
      group.events.push(snapshotMacroEvent(entry.event));
      createdByTrack.set(key, group);
    }
    for (const group of createdByTrack.values()) {
      actions.push({ kind: "events.create", ...group });
    }

    const updatedByTrack = new Map<
      string,
      {
        lineIndex: number;
        layerIndex: number;
        eventType: string;
        patch: MacroEventPatch;
        targets: MacroEventMatcher[];
      }
    >();
    for (const entry of request.events.update ?? []) {
      const located = findEventById(beforeChart, entry.id);
      if (!located) {
        continue;
      }
      const patch = sanitizeEventPatch(entry.patch as Record<string, unknown>);
      if (Object.keys(patch).length === 0) {
        continue;
      }
      const key = `${located.lineIndex}:${located.layerIndex}:${located.eventType}:${JSON.stringify(patch)}`;
      const group = updatedByTrack.get(key) ?? {
        lineIndex: located.lineIndex,
        layerIndex: located.layerIndex,
        eventType: located.eventType,
        patch,
        targets: [],
      };
      group.targets.push(macroEventMatcher(located.event, located.eventIndex));
      updatedByTrack.set(key, group);
    }
    for (const group of updatedByTrack.values()) {
      actions.push({ kind: "events.update", ...group, scope: "explicit" });
    }

    const deletedByTrack = new Map<
      string,
      { lineIndex: number; layerIndex: number; eventType: string; targets: MacroEventMatcher[] }
    >();
    for (const id of request.events.delete ?? []) {
      const located = findEventById(beforeChart, id);
      if (!located) {
        continue;
      }
      const key = `${located.lineIndex}:${located.layerIndex}:${located.eventType}`;
      const group = deletedByTrack.get(key) ?? {
        lineIndex: located.lineIndex,
        layerIndex: located.layerIndex,
        eventType: located.eventType,
        targets: [],
      };
      group.targets.push(macroEventMatcher(located.event, located.eventIndex));
      deletedByTrack.set(key, group);
    }
    for (const group of deletedByTrack.values()) {
      actions.push({ kind: "events.delete", ...group, scope: "explicit" });
    }
  }

  return combineMacroPayloads(actions);
}

/** Checks whether the changed note indices on a line match the pre-edit note selection. */
function matchesNoteSelection(
  beforeSelection: SelectionState | undefined,
  lineIndex: number,
  indices: readonly number[],
): boolean {
  if (!beforeSelection || indices.length === 0) {
    return false;
  }
  const multi = beforeSelection.multiLineSelection.find(([line]) => line === lineIndex)?.[1];
  const selected =
    beforeSelection.multiLineEnabled && beforeSelection.multiLineMode === "notes"
      ? (multi ?? [])
      : beforeSelection.lineIndex === lineIndex
        ? beforeSelection.selection
        : [];
  if (selected.length !== indices.length) {
    return false;
  }
  const selectedSet = new Set(selected);
  return indices.every((index) => selectedSet.has(index));
}

/** Checks whether changed event indices on a track match the pre-edit event selection. */
function matchesEventSelection(
  beforeSelection: SelectionState | undefined,
  lineIndex: number,
  layerIndex: number,
  eventType: string,
  indices: readonly number[],
): boolean {
  if (!beforeSelection || indices.length === 0) {
    return false;
  }
  if (layerIndex >= 0 && beforeSelection.eventLayer !== layerIndex) {
    return false;
  }
  const keys =
    beforeSelection.multiLineEnabled && beforeSelection.multiLineMode === "events"
      ? (beforeSelection.multiEventSelection.find(([line]) => line === lineIndex)?.[1] ?? [])
      : beforeSelection.lineIndex === lineIndex
        ? beforeSelection.eventSelection
        : [];
  const expected = indices.map((index) => `${eventType}:${index}`);
  if (keys.length !== expected.length) {
    return false;
  }
  const keySet = new Set(keys);
  return expected.every((key) => keySet.has(key));
}

/** Computes a field-by-field diff patch between two notes. */
function diffNotePatch(before: JudgeLineNote, after: JudgeLineNote): MacroNotePatch {
  const beforeSnap = snapshotMacroNote(before) as unknown as Record<string, unknown>;
  const afterSnap = snapshotMacroNote(after) as unknown as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(beforeSnap), ...Object.keys(afterSnap)])) {
    if (!sameJsonValue(beforeSnap[key], afterSnap[key]) && afterSnap[key] !== undefined) {
      patch[key] = afterSnap[key];
    }
  }
  return patch as MacroNotePatch;
}

/** Computes a field-by-field diff patch between two events. */
function diffEventPatch(before: JudgeLineEvent, after: JudgeLineEvent): MacroEventPatch {
  const beforeSnap = snapshotMacroEvent(before) as unknown as Record<string, unknown>;
  const afterSnap = snapshotMacroEvent(after) as unknown as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(beforeSnap), ...Object.keys(afterSnap)])) {
    if (!sameJsonValue(beforeSnap[key], afterSnap[key]) && afterSnap[key] !== undefined) {
      patch[key] = afterSnap[key];
    }
  }
  return patch as MacroEventPatch;
}

interface ChangedNotePair {
  readonly beforeLineIndex: number;
  readonly afterLineIndex: number;
  readonly beforeNoteIndex: number;
  readonly before: JudgeLineNote;
  readonly after: JudgeLineNote;
  readonly patch: MacroNotePatch;
}

/** Classifies a line's modified notes into a transform, move, or patch payload. */
function classifyNoteChanges(
  beforeLineIndex: number,
  pairs: readonly ChangedNotePair[],
  beforeSelection: SelectionState | undefined,
): MacroActionPayload[] {
  const scope: "selection" | "explicit" = matchesNoteSelection(
    beforeSelection,
    beforeLineIndex,
    pairs.map((pair) => pair.beforeNoteIndex),
  )
    ? "selection"
    : "explicit";
  const targets = pairs.map((pair) => macroNoteMatcher(pair.before, pair.beforeNoteIndex));
  const lineDeltas = new Set(pairs.map((pair) => pair.afterLineIndex - pair.beforeLineIndex));
  const targetLineDelta = lineDeltas.size === 1 ? [...lineDeltas][0] : undefined;

  if (targetLineDelta === 0) {
    const keysList = pairs.map((pair) => Object.keys(pair.patch));
    if (
      keysList.every((keys) => keys.length === 1 && keys[0] === "positionX") &&
      pairs.every(
        (pair) =>
          Math.abs(Number(pair.after.positionX ?? 0) + Number(pair.before.positionX ?? 0)) <=
          EPSILON,
      )
    ) {
      return [
        {
          kind: "notes.transform",
          transform: "mirrorX",
          lineIndex: beforeLineIndex,
          targets,
          scope,
        },
      ];
    }
    if (
      keysList.every((keys) => keys.length === 1 && keys[0] === "above") &&
      pairs.every(
        (pair) => Number(pair.after.above ?? 1) === (Number(pair.before.above ?? 1) === 1 ? 2 : 1),
      )
    ) {
      return [
        {
          kind: "notes.transform",
          transform: "flipAbove",
          lineIndex: beforeLineIndex,
          targets,
          scope,
        },
      ];
    }
    if (
      keysList.every((keys) => keys.every((key) => key === "type" || key === "endTime")) &&
      pairs.every((pair) => pair.patch.type !== undefined) &&
      new Set(pairs.map((pair) => pair.after.type)).size === 1
    ) {
      return [
        {
          kind: "notes.transform",
          transform: "changeType",
          value: pairs[0].after.type,
          lineIndex: beforeLineIndex,
          targets,
          scope,
        },
      ];
    }
    if (
      keysList.every((keys) => keys.length === 1 && keys[0] === "speed") &&
      new Set(pairs.map((pair) => pair.after.speed)).size === 1
    ) {
      return [
        {
          kind: "notes.transform",
          transform: "setSpeed",
          value: Number(pairs[0].after.speed ?? 1),
          lineIndex: beforeLineIndex,
          targets,
          scope,
        },
      ];
    }
    if (
      keysList.every((keys) => keys.length === 1 && keys[0] === "isFake") &&
      new Set(pairs.map((pair) => (Number(pair.after.isFake) ? 1 : 0))).size === 1
    ) {
      return [
        {
          kind: "notes.transform",
          transform: "setFake",
          value: Number(pairs[0].after.isFake) ? 1 : 0,
          lineIndex: beforeLineIndex,
          targets,
          scope,
        },
      ];
    }
  }

  if (
    targetLineDelta !== undefined &&
    pairs.every((pair) =>
      Object.keys(pair.patch).every(
        (key) => key === "startTime" || key === "endTime" || key === "positionX",
      ),
    )
  ) {
    const first = pairs[0];
    const deltaBeat = subtractBeats(
      cleanBeat(first.after.startTime),
      cleanBeat(first.before.startTime),
    );
    const deltaX = Number(first.after.positionX ?? 0) - Number(first.before.positionX ?? 0);
    const uniformMove = pairs.every((pair) => {
      const startDelta = subtractBeats(
        cleanBeat(pair.after.startTime),
        cleanBeat(pair.before.startTime),
      );
      const endDelta = subtractBeats(cleanBeat(pair.after.endTime), cleanBeat(pair.before.endTime));
      const pairDeltaX = Number(pair.after.positionX ?? 0) - Number(pair.before.positionX ?? 0);
      return (
        compareBeats(startDelta, deltaBeat) === 0 &&
        compareBeats(endDelta, deltaBeat) === 0 &&
        Math.abs(pairDeltaX - deltaX) <= EPSILON
      );
    });
    const moved =
      compareBeats(deltaBeat, ZERO_BEAT) !== 0 ||
      Math.abs(deltaX) > EPSILON ||
      targetLineDelta !== 0;
    if (uniformMove && moved) {
      return [
        {
          kind: "notes.move",
          lineIndex: beforeLineIndex,
          deltaBeat,
          deltaX,
          ...(targetLineDelta !== 0 ? { targetLineDelta } : {}),
          targets,
          scope,
        },
      ];
    }
  }

  const byPatch = new Map<string, { patch: MacroNotePatch; targets: MacroNoteMatcher[] }>();
  for (const pair of pairs) {
    if (Object.keys(pair.patch).length === 0) {
      continue;
    }
    const key = JSON.stringify(pair.patch);
    const group = byPatch.get(key) ?? { patch: pair.patch, targets: [] };
    group.targets.push(macroNoteMatcher(pair.before, pair.beforeNoteIndex));
    byPatch.set(key, group);
  }
  return [...byPatch.values()].map((group) => ({
    kind: "notes.update",
    lineIndex: beforeLineIndex,
    patch: group.patch,
    targets: group.targets,
    scope: byPatch.size === 1 ? scope : "explicit",
  }));
}

/**
 * Infers a replayable macro payload by diffing two committed chart snapshots.
 *
 * Called lazily only while macro recording is active when an edit did not carry
 * explicit macro metadata, so normal editing pays zero diff cost.
 */
export function inferMacroPayloadFromChartDiff(
  beforeChart: Chart,
  afterChart: Chart,
  beforeSelection?: SelectionState,
): MacroActionPayload | undefined {
  if (beforeChart === afterChart) {
    return undefined;
  }
  const actions: MacroActionPayload[] = [];

  const beforeLines = beforeChart.judgeLineList ?? [];
  const afterLines = afterChart.judgeLineList ?? [];
  const beforeLineMap = new Map<string, { index: number; line: JudgeLine }>();
  const afterLineMap = new Map<string, { index: number; line: JudgeLine }>();
  beforeLines.forEach((line, index) => {
    beforeLineMap.set(line.id ?? `idx:${index}`, { index, line });
  });
  afterLines.forEach((line, index) => {
    afterLineMap.set(line.id ?? `idx:${index}`, { index, line });
  });

  const deletedLineIndexes: number[] = [];
  for (const [key, entry] of beforeLineMap) {
    if (!afterLineMap.has(key)) {
      deletedLineIndexes.push(entry.index);
    }
  }
  deletedLineIndexes.sort((left, right) => right - left);
  for (const lineIndex of deletedLineIndexes) {
    actions.push({ kind: "lines.delete", lineIndex });
  }

  for (const [key, entry] of afterLineMap) {
    if (beforeLineMap.has(key)) {
      continue;
    }
    const props = sanitizeLinePatch(entry.line as Record<string, unknown>, true);
    actions.push({
      kind: "lines.create",
      name: typeof entry.line.Name === "string" ? entry.line.Name : "Untitled",
      ...(Object.keys(props).length > 0 ? { props } : {}),
    });
  }

  const matchedLines: {
    beforeIndex: number;
    afterIndex: number;
    beforeLine: JudgeLine;
    afterLine: JudgeLine;
  }[] = [];
  for (const [key, beforeEntry] of beforeLineMap) {
    const afterEntry = afterLineMap.get(key);
    if (!afterEntry) {
      continue;
    }
    matchedLines.push({
      beforeIndex: beforeEntry.index,
      afterIndex: afterEntry.index,
      beforeLine: beforeEntry.line,
      afterLine: afterEntry.line,
    });
    if (beforeEntry.line === afterEntry.line) {
      continue;
    }
    const linePatch: Record<string, unknown> = {};
    const lineFieldNames = new Set<string>(LINE_EDITABLE_FIELDS);
    for (const definition of extendFields.list()) {
      if (definition.objectKind === "judgeLine" && SCRIPT_EXTEND_FIELD.test(definition.field)) {
        lineFieldNames.add(definition.field);
      }
    }
    for (const field of lineFieldNames) {
      const beforeVal = beforeEntry.line[field];
      const afterVal = afterEntry.line[field];
      if (!sameJsonValue(beforeVal, afterVal)) {
        const sanitized = sanitizeJsonValue(afterVal);
        if (sanitized !== undefined) {
          linePatch[field] = sanitized;
        }
      }
    }
    if (Object.keys(linePatch).length > 0) {
      actions.push({ kind: "lines.update", lineIndex: afterEntry.index, patch: linePatch });
    }
  }

  // Diff notes globally across matched lines so cross-line moves keep identity.
  const beforeNotes = new Map<
    string,
    { lineIndex: number; noteIndex: number; note: JudgeLineNote }
  >();
  const afterNotes = new Map<
    string,
    { lineIndex: number; noteIndex: number; note: JudgeLineNote }
  >();
  for (const pair of matchedLines) {
    if (pair.beforeLine.notes === pair.afterLine.notes && pair.beforeIndex === pair.afterIndex) {
      continue;
    }
    (pair.beforeLine.notes ?? []).forEach((note, noteIndex) => {
      beforeNotes.set(note.id ?? `${pair.beforeIndex}:${noteIndex}`, {
        lineIndex: pair.beforeIndex,
        noteIndex,
        note,
      });
    });
    (pair.afterLine.notes ?? []).forEach((note, noteIndex) => {
      afterNotes.set(note.id ?? `${pair.afterIndex}:${noteIndex}`, {
        lineIndex: pair.afterIndex,
        noteIndex,
        note,
      });
    });
  }

  const addedNotesByLine = new Map<number, MacroNoteSnapshot[]>();
  for (const [id, afterEntry] of afterNotes) {
    if (beforeNotes.has(id)) {
      continue;
    }
    const bucket = addedNotesByLine.get(afterEntry.lineIndex) ?? [];
    bucket.push(snapshotMacroNote(afterEntry.note));
    addedNotesByLine.set(afterEntry.lineIndex, bucket);
  }
  for (const [lineIndex, notes] of addedNotesByLine) {
    actions.push({ kind: "notes.create", lineIndex, notes });
  }

  const removedNotesByLine = new Map<number, { indices: number[]; targets: MacroNoteMatcher[] }>();
  for (const [id, beforeEntry] of beforeNotes) {
    if (afterNotes.has(id)) {
      continue;
    }
    const bucket = removedNotesByLine.get(beforeEntry.lineIndex) ?? { indices: [], targets: [] };
    bucket.indices.push(beforeEntry.noteIndex);
    bucket.targets.push(macroNoteMatcher(beforeEntry.note, beforeEntry.noteIndex));
    removedNotesByLine.set(beforeEntry.lineIndex, bucket);
  }
  for (const [lineIndex, removed] of removedNotesByLine) {
    actions.push({
      kind: "notes.delete",
      lineIndex,
      targets: removed.targets,
      scope: matchesNoteSelection(beforeSelection, lineIndex, removed.indices)
        ? "selection"
        : "explicit",
    });
  }

  const changedNotesByLine = new Map<number, ChangedNotePair[]>();
  for (const [id, beforeEntry] of beforeNotes) {
    const afterEntry = afterNotes.get(id);
    if (!afterEntry) {
      continue;
    }
    if (beforeEntry.note === afterEntry.note && beforeEntry.lineIndex === afterEntry.lineIndex) {
      continue;
    }
    const patch = diffNotePatch(beforeEntry.note, afterEntry.note);
    if (Object.keys(patch).length === 0 && beforeEntry.lineIndex === afterEntry.lineIndex) {
      continue;
    }
    const bucket = changedNotesByLine.get(beforeEntry.lineIndex) ?? [];
    bucket.push({
      beforeLineIndex: beforeEntry.lineIndex,
      afterLineIndex: afterEntry.lineIndex,
      beforeNoteIndex: beforeEntry.noteIndex,
      before: beforeEntry.note,
      after: afterEntry.note,
      patch,
    });
    changedNotesByLine.set(beforeEntry.lineIndex, bucket);
  }
  for (const [lineIndex, pairs] of changedNotesByLine) {
    actions.push(...classifyNoteChanges(lineIndex, pairs, beforeSelection));
  }

  // Diff events layer-by-layer on lines whose event containers changed.
  for (const pair of matchedLines) {
    if (
      pair.beforeLine.eventLayers === pair.afterLine.eventLayers &&
      pair.beforeLine.extended === pair.afterLine.extended
    ) {
      continue;
    }
    const maxLayers = Math.max(
      pair.beforeLine.eventLayers?.length ?? 0,
      pair.afterLine.eventLayers?.length ?? 0,
    );
    const layerIndices = Array.from({ length: maxLayers }, (_, index) => index);
    layerIndices.push(-1);
    for (const layerIndex of layerIndices) {
      const beforeLayer: LineEventLayer | null | undefined =
        layerIndex === -1 ? pair.beforeLine.extended : pair.beforeLine.eventLayers?.[layerIndex];
      const afterLayer: LineEventLayer | null | undefined =
        layerIndex === -1 ? pair.afterLine.extended : pair.afterLine.eventLayers?.[layerIndex];
      if (beforeLayer === afterLayer) {
        continue;
      }
      const trackNames = new Set<string>([
        ...EVENT_TRACKS,
        ...Object.keys(beforeLayer ?? {}),
        ...Object.keys(afterLayer ?? {}),
      ]);
      for (const eventType of trackNames) {
        const beforeList = ((beforeLayer as Record<string, unknown> | undefined)?.[eventType] ??
          []) as readonly JudgeLineEvent[];
        const afterList = ((afterLayer as Record<string, unknown> | undefined)?.[eventType] ??
          []) as readonly JudgeLineEvent[];
        if (!Array.isArray(beforeList) || !Array.isArray(afterList) || beforeList === afterList) {
          continue;
        }
        const beforeMap = new Map<string, { index: number; event: JudgeLineEvent }>();
        const afterMap = new Map<string, { index: number; event: JudgeLineEvent }>();
        beforeList.forEach((event, index) => {
          beforeMap.set(event.id ?? `idx:${index}`, { index, event });
        });
        afterList.forEach((event, index) => {
          afterMap.set(event.id ?? `idx:${index}`, { index, event });
        });

        const added: MacroEventSnapshot[] = [];
        for (const [id, entry] of afterMap) {
          if (!beforeMap.has(id)) {
            added.push(snapshotMacroEvent(entry.event));
          }
        }
        if (added.length > 0) {
          actions.push({
            kind: "events.create",
            lineIndex: pair.afterIndex,
            layerIndex,
            eventType,
            events: added,
          });
        }

        const removedIndices: number[] = [];
        const removedTargets: MacroEventMatcher[] = [];
        for (const [id, entry] of beforeMap) {
          if (!afterMap.has(id)) {
            removedIndices.push(entry.index);
            removedTargets.push(macroEventMatcher(entry.event, entry.index));
          }
        }
        if (removedTargets.length > 0) {
          actions.push({
            kind: "events.delete",
            lineIndex: pair.beforeIndex,
            layerIndex,
            eventType,
            targets: removedTargets,
            scope: matchesEventSelection(
              beforeSelection,
              pair.beforeIndex,
              layerIndex,
              eventType,
              removedIndices,
            )
              ? "selection"
              : "explicit",
          });
        }

        const updatedGroups = new Map<
          string,
          { patch: MacroEventPatch; indices: number[]; targets: MacroEventMatcher[] }
        >();
        for (const [id, beforeEntry] of beforeMap) {
          const afterEntry = afterMap.get(id);
          if (!afterEntry || beforeEntry.event === afterEntry.event) {
            continue;
          }
          const patch = diffEventPatch(beforeEntry.event, afterEntry.event);
          if (Object.keys(patch).length === 0) {
            continue;
          }
          const key = JSON.stringify(patch);
          const group = updatedGroups.get(key) ?? { patch, indices: [], targets: [] };
          group.indices.push(beforeEntry.index);
          group.targets.push(macroEventMatcher(beforeEntry.event, beforeEntry.index));
          updatedGroups.set(key, group);
        }
        for (const group of updatedGroups.values()) {
          actions.push({
            kind: "events.update",
            lineIndex: pair.afterIndex,
            layerIndex,
            eventType,
            patch: group.patch,
            targets: group.targets,
            scope:
              updatedGroups.size === 1 &&
              matchesEventSelection(
                beforeSelection,
                pair.beforeIndex,
                layerIndex,
                eventType,
                group.indices,
              )
                ? "selection"
                : "explicit",
          });
        }
      }
    }
  }

  return combineMacroPayloads(actions);
}

/** Detect prototype-pollution keys (`__proto__`, `constructor`, `prototype`) anywhere in an imported value. */
function hasForbiddenObjectKey(value: unknown, depth = 0): boolean {
  if (depth > 16 || value === null || typeof value !== "object") {
    return false;
  }
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenObjectKey(item, depth + 1));
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (FORBIDDEN_OBJECT_KEYS.has(key)) {
      return true;
    }
    if (hasForbiddenObjectKey((value as Record<string, unknown>)[key], depth + 1)) {
      return true;
    }
  }
  return false;
}

/** Validate finite numeric scalar. */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Validate non-negative safe integer. */
function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Validate `(layerIndex, eventType)` against the chart vocabulary and `0..3` base-layer cap. */
function isValidEventTrackLayer(layerIndex: unknown, eventType: unknown): boolean {
  if (
    typeof layerIndex !== "number" ||
    !Number.isInteger(layerIndex) ||
    typeof eventType !== "string"
  ) {
    return false;
  }
  if (layerIndex === -1) {
    return EXTENDED_TYPE_SET.has(eventType);
  }
  return layerIndex >= 0 && layerIndex < MAX_BASE_EVENT_LAYERS && EVENT_TYPE_SET.has(eventType);
}

/** Validate one polymorphic serializable event endpoint value. */
function isValidEventValue(value: unknown): value is MacroEventValue {
  if (value === null || typeof value === "string") {
    return true;
  }
  if (isFiniteNumber(value)) {
    return true;
  }
  return (
    Array.isArray(value) && value.length <= 16 && value.every((entry) => isFiniteNumber(entry))
  );
}

/** Validate one note field value against its whitelisted schema type. */
function isValidNoteFieldValue(key: string, value: unknown): boolean {
  switch (key) {
    case "type":
      return isNoteType(value);
    case "startTime":
    case "endTime":
      return isBeat(value);
    case "positionX":
    case "speed":
    case "size":
    case "yOffset":
    case "visibleTime":
    case "alpha":
      return isFiniteNumber(value);
    case "above":
      return value === 1 || value === 2;
    case "isFake":
      return value === 0 || value === 1;
    case "color":
      return (
        Array.isArray(value) &&
        (value.length === 3 || value.length === 4) &&
        value.every((channel) => isFiniteNumber(channel))
      );
    case "hitSound":
      return typeof value === "string";
    default:
      return false;
  }
}

/** Validate one live extendFields registration value for a macro payload object kind. */
function isValidExtendFieldValue(
  objectKind: "note" | "event" | "judgeLine",
  key: string,
  value: unknown,
): boolean {
  const definition = extendFields.findByField(key, objectKind);
  if (!definition || !SCRIPT_EXTEND_FIELD.test(key)) {
    return false;
  }
  return definition.kind === "number"
    ? typeof value === "number" && Number.isFinite(value)
    : typeof value === "string";
}

/** Validate one imported `MacroNoteSnapshot` strictly against the field whitelist. */
function isValidNoteSnapshot(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  if (
    !isNoteType(value.type) ||
    !isBeat(value.startTime) ||
    !isBeat(value.endTime) ||
    !isFiniteNumber(value.positionX)
  ) {
    return false;
  }
  for (const [key, entry] of Object.entries(value)) {
    if (!NOTE_PATCH_KEY_SET.has(key) && !isValidExtendFieldValue("note", key, entry)) {
      return false;
    }
    if (NOTE_PATCH_KEY_SET.has(key) && entry !== undefined && !isValidNoteFieldValue(key, entry)) {
      return false;
    }
  }
  return true;
}

/** Validate one imported `MacroNotePatch` strictly against the field whitelist. */
function isValidNotePatch(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  for (const [key, entry] of Object.entries(value)) {
    if (!NOTE_PATCH_KEY_SET.has(key) && !isValidExtendFieldValue("note", key, entry)) {
      return false;
    }
    if (NOTE_PATCH_KEY_SET.has(key) && entry !== undefined && !isValidNoteFieldValue(key, entry)) {
      return false;
    }
  }
  return true;
}

/** Validate one imported `MacroNoteMatcher` strictly. */
function isValidNoteMatcher(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  for (const [key, entry] of Object.entries(value)) {
    if (!NOTE_MATCHER_KEY_SET.has(key)) {
      return false;
    }
    if (entry === undefined) {
      continue;
    }
    if (key === "index" && !isNonNegativeInt(entry)) {
      return false;
    }
    if (key === "type" && !isNoteType(entry)) {
      return false;
    }
    if ((key === "startTime" || key === "endTime") && !isBeat(entry)) {
      return false;
    }
    if (key === "positionX" && !isFiniteNumber(entry)) {
      return false;
    }
  }
  return true;
}

/** Validate one event field value against its whitelisted schema type. */
function isValidEventFieldValue(key: string, value: unknown): boolean {
  switch (key) {
    case "startTime":
    case "endTime":
      return isBeat(value);
    case "start":
    case "end":
      return isValidEventValue(value);
    case "easingType":
    case "easingLeft":
    case "easingRight":
    case "linkgroup":
    case "inst":
      return isFiniteNumber(value);
    case "bezier":
      return typeof value === "boolean" || isFiniteNumber(value);
    case "bezierPoints":
      return (
        Array.isArray(value) && value.length === 4 && value.every((point) => isFiniteNumber(point))
      );
    case "font":
      return typeof value === "string";
    default:
      return false;
  }
}

/** Validate one imported `MacroEventSnapshot` strictly against the field whitelist. */
function isValidEventSnapshot(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  if (
    !isBeat(value.startTime) ||
    !isBeat(value.endTime) ||
    !isValidEventValue(value.start) ||
    !isValidEventValue(value.end)
  ) {
    return false;
  }
  for (const [key, entry] of Object.entries(value)) {
    if (!EVENT_PATCH_KEY_SET.has(key) && !isValidExtendFieldValue("event", key, entry)) {
      return false;
    }
    if (
      EVENT_PATCH_KEY_SET.has(key) &&
      entry !== undefined &&
      !isValidEventFieldValue(key, entry)
    ) {
      return false;
    }
  }
  return true;
}

/** Validate one imported `MacroEventPatch` strictly against the field whitelist. */
function isValidEventPatch(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  for (const [key, entry] of Object.entries(value)) {
    if (!EVENT_PATCH_KEY_SET.has(key) && !isValidExtendFieldValue("event", key, entry)) {
      return false;
    }
    if (
      EVENT_PATCH_KEY_SET.has(key) &&
      entry !== undefined &&
      !isValidEventFieldValue(key, entry)
    ) {
      return false;
    }
  }
  return true;
}

/** Validate one imported `MacroEventMatcher` strictly. */
function isValidEventMatcher(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  for (const [key, entry] of Object.entries(value)) {
    if (!EVENT_MATCHER_KEY_SET.has(key)) {
      return false;
    }
    if (entry === undefined) {
      continue;
    }
    if (key === "index" && !isNonNegativeInt(entry)) {
      return false;
    }
    if ((key === "startTime" || key === "endTime") && !isBeat(entry)) {
      return false;
    }
  }
  return true;
}

/** Validate one judge-line property patch/props map against `LINE_EDITABLE_FIELDS`. */
function isValidLineProps(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined) {
      return false;
    }
    if (!LINE_EDITABLE_FIELD_SET.has(key)) {
      if (isValidExtendFieldValue("judgeLine", key, entry)) {
        continue;
      }
      return false;
    }
    switch (key) {
      case "Name":
      case "Texture":
      case "attachUI":
        if (typeof entry !== "string") {
          return false;
        }
        break;
      case "Group":
      case "father":
        if (
          typeof entry !== "string" &&
          !(typeof entry === "number" && Number.isSafeInteger(entry))
        ) {
          return false;
        }
        break;
      case "bpmfactor":
      case "isCover":
      case "zOrder":
        if (!isFiniteNumber(entry)) {
          return false;
        }
        break;
      case "rotateWithFather":
      case "isGif":
        if (typeof entry !== "boolean" && !isFiniteNumber(entry)) {
          return false;
        }
        break;
      case "anchor":
        if (
          !Array.isArray(entry) ||
          entry.length !== 2 ||
          !entry.every((item) => isFiniteNumber(item))
        ) {
          return false;
        }
        break;
      case "alphaControl":
      case "posControl":
      case "sizeControl":
      case "skewControl":
      case "yControl":
        if (
          typeof entry !== "string" &&
          !(
            Array.isArray(entry) &&
            entry.every(
              (item) =>
                typeof item === "number" ||
                (Array.isArray(item) && item.every((value) => typeof value === "number")),
            )
          )
        ) {
          return false;
        }
        break;
      default:
        return false;
    }
  }
  return true;
}

/** Validate an optional imported history origin object strictly. */
function parseSafeOrigin(raw: unknown): HistoryEntryOrigin | undefined | null {
  if (raw === undefined) {
    return undefined;
  }
  if (!isRecord(raw) || typeof raw.kind !== "string" || hasForbiddenObjectKey(raw)) {
    return null;
  }
  for (const [key, entry] of Object.entries(raw)) {
    if (!ORIGIN_KEY_SET.has(key)) {
      return null;
    }
    if (entry === undefined) {
      continue;
    }
    if (key === "compensated") {
      if (typeof entry !== "boolean") {
        return null;
      }
    } else if (typeof entry !== "string") {
      return null;
    }
  }
  return Object.freeze({ ...(raw as unknown as HistoryEntryOrigin) });
}

/** Validates whether an unknown JSON value strictly conforms to `MacroActionPayload`. */
export function isMacroActionPayload(value: unknown, depth = 0): value is MacroActionPayload {
  if (depth > 8 || !isRecord(value) || typeof value.kind !== "string") {
    return false;
  }
  if (depth === 0 && hasForbiddenObjectKey(value)) {
    return false;
  }
  const validScope = (candidate: unknown): boolean =>
    candidate === undefined || candidate === "selection" || candidate === "explicit";
  const validOptionalNoteTargets = (candidate: unknown): boolean =>
    candidate === undefined ||
    (Array.isArray(candidate) &&
      candidate.length <= MAX_MACRO_ITEMS_PER_ACTION &&
      candidate.every(isValidNoteMatcher));
  const validOptionalEventTargets = (candidate: unknown): boolean =>
    candidate === undefined ||
    (Array.isArray(candidate) &&
      candidate.length <= MAX_MACRO_ITEMS_PER_ACTION &&
      candidate.every(isValidEventMatcher));

  switch (value.kind) {
    case "notes.create":
      return (
        isNonNegativeInt(value.lineIndex) &&
        Array.isArray(value.notes) &&
        value.notes.length <= MAX_MACRO_ITEMS_PER_ACTION &&
        value.notes.every(isValidNoteSnapshot)
      );
    case "notes.delete":
      return (
        isNonNegativeInt(value.lineIndex) &&
        Array.isArray(value.targets) &&
        value.targets.length <= MAX_MACRO_ITEMS_PER_ACTION &&
        value.targets.every(isValidNoteMatcher) &&
        validScope(value.scope)
      );
    case "notes.update":
      return (
        isNonNegativeInt(value.lineIndex) &&
        isValidNotePatch(value.patch) &&
        validOptionalNoteTargets(value.targets) &&
        validScope(value.scope)
      );
    case "notes.move":
      return (
        isNonNegativeInt(value.lineIndex) &&
        isBeat(value.deltaBeat) &&
        isFiniteNumber(value.deltaX) &&
        (value.targetLineDelta === undefined ||
          (typeof value.targetLineDelta === "number" &&
            Number.isSafeInteger(value.targetLineDelta))) &&
        validOptionalNoteTargets(value.targets) &&
        validScope(value.scope)
      );
    case "notes.transform":
      return (
        typeof value.transform === "string" &&
        TRANSFORM_KINDS.has(value.transform) &&
        (value.value === undefined || isFiniteNumber(value.value)) &&
        (value.lineIndex === undefined || isNonNegativeInt(value.lineIndex)) &&
        validOptionalNoteTargets(value.targets) &&
        validScope(value.scope)
      );
    case "events.create":
      return (
        isNonNegativeInt(value.lineIndex) &&
        isValidEventTrackLayer(value.layerIndex, value.eventType) &&
        Array.isArray(value.events) &&
        value.events.length <= MAX_MACRO_ITEMS_PER_ACTION &&
        value.events.every(isValidEventSnapshot)
      );
    case "events.delete":
      return (
        isNonNegativeInt(value.lineIndex) &&
        isValidEventTrackLayer(value.layerIndex, value.eventType) &&
        Array.isArray(value.targets) &&
        value.targets.length <= MAX_MACRO_ITEMS_PER_ACTION &&
        value.targets.every(isValidEventMatcher) &&
        validScope(value.scope)
      );
    case "events.update":
      return (
        isNonNegativeInt(value.lineIndex) &&
        isValidEventTrackLayer(value.layerIndex, value.eventType) &&
        isValidEventPatch(value.patch) &&
        validOptionalEventTargets(value.targets) &&
        validScope(value.scope)
      );
    case "lines.create":
      return (
        typeof value.name === "string" &&
        (value.props === undefined || isValidLineProps(value.props))
      );
    case "lines.delete":
      return isNonNegativeInt(value.lineIndex);
    case "lines.update":
      return isNonNegativeInt(value.lineIndex) && isValidLineProps(value.patch);
    case "batch.edit":
      return (
        (value.object === "notes" || value.object === "events") &&
        isRecord(value.values) &&
        value.values.mode === "edit" &&
        typeof value.values.field === "string"
      );
    case "batch.clone":
      return (
        isRecord(value.values) &&
        value.values.mode === "clone" &&
        typeof value.values.targets === "string" &&
        isFiniteNumber(value.division) &&
        value.division > 0
      );
    case "transaction.batch":
      return (
        Array.isArray(value.actions) &&
        value.actions.length > 0 &&
        value.actions.length <= MAX_MACRO_ITEMS_PER_ACTION &&
        value.actions.every((action) => isMacroActionPayload(action, depth + 1))
      );
    default:
      return false;
  }
}

/** Serializes captured macro steps into a version-2 JSON document. */
export function serializeMacroDocument(steps: readonly MacroDocumentStep[]): string {
  return JSON.stringify(
    {
      version: 2,
      kind: "rpe-redux-macro",
      steps: steps.map((step) => ({
        historyId: step.historyId,
        label: step.label,
        affectedCount: step.affectedCount,
        at: step.at,
        ...(step.origin ? { origin: step.origin } : {}),
        replayable: step.replayable && step.payload !== undefined,
        ...(step.payload ? { payload: step.payload } : {}),
      })),
    },
    null,
    2,
  );
}

/** Parses and validates a version-2 macro document or degrades version-1 audit exports. */
export function parseMacroDocument(rawText: string): MacroDocumentParseResult {
  if (typeof rawText !== "string" || rawText.length > MAX_MACRO_DOCUMENT_BYTES) {
    return {
      ok: false,
      reason: `Macro document exceeds maximum size (${MAX_MACRO_DOCUMENT_BYTES} bytes)`,
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, reason: "Invalid JSON text" };
  }
  if (hasForbiddenObjectKey(parsed)) {
    return { ok: false, reason: "Macro document contains forbidden object keys" };
  }
  if (!isRecord(parsed) || parsed.kind !== "rpe-redux-macro") {
    return { ok: false, reason: "Not an RPE Redux macro document" };
  }
  if (parsed.version !== 1 && parsed.version !== 2) {
    return { ok: false, reason: `Unsupported macro document version: ${String(parsed.version)}` };
  }
  if (!Array.isArray(parsed.steps)) {
    return { ok: false, reason: "Macro document is missing a steps array" };
  }
  if (parsed.steps.length > MAX_MACRO_STEPS) {
    return {
      ok: false,
      reason: `Macro document exceeds maximum step count (${MAX_MACRO_STEPS})`,
    };
  }

  const steps: MacroDocumentStep[] = [];
  for (let index = 0; index < parsed.steps.length; index += 1) {
    const raw = parsed.steps[index];
    if (
      !isRecord(raw) ||
      typeof raw.historyId !== "number" ||
      !Number.isInteger(raw.historyId) ||
      typeof raw.label !== "string" ||
      typeof raw.affectedCount !== "number" ||
      !Number.isFinite(raw.affectedCount) ||
      typeof raw.at !== "number" ||
      !Number.isFinite(raw.at)
    ) {
      return { ok: false, reason: `Invalid macro step metadata at index ${index}` };
    }
    const origin = parseSafeOrigin(raw.origin);
    if (origin === null) {
      return { ok: false, reason: `Invalid macro step origin at index ${index}` };
    }

    if (parsed.version === 1) {
      steps.push(
        Object.freeze({
          historyId: raw.historyId,
          label: raw.label,
          affectedCount: raw.affectedCount,
          at: raw.at,
          ...(origin ? { origin } : {}),
          replayable: false,
        }),
      );
      continue;
    }

    if (raw.payload !== undefined) {
      if (!isMacroActionPayload(raw.payload)) {
        return { ok: false, reason: `Invalid macro payload at step index ${index}` };
      }
      steps.push(
        Object.freeze({
          historyId: raw.historyId,
          label: raw.label,
          affectedCount: raw.affectedCount,
          at: raw.at,
          ...(origin ? { origin } : {}),
          replayable: raw.replayable !== false,
          payload: structuredClone(raw.payload),
        }),
      );
    } else {
      steps.push(
        Object.freeze({
          historyId: raw.historyId,
          label: raw.label,
          affectedCount: raw.affectedCount,
          at: raw.at,
          ...(origin ? { origin } : {}),
          replayable: false,
        }),
      );
    }
  }

  return {
    ok: true,
    version: parsed.version,
    steps: Object.freeze(steps),
  };
}

/** Deeply freezes a cloned plain-JSON macro payload once so history snapshots reuse it safely in O(1). */
export function freezeMacroPayload<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    if (Array.isArray(value)) {
      for (const item of value) {
        freezeMacroPayload(item);
      }
    } else {
      for (const entry of Object.values(value as Record<string, unknown>)) {
        freezeMacroPayload(entry);
      }
    }
  }
  return value;
}
