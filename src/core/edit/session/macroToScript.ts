/**
 * Converts recorded chart edits into the declarative steps used by the script
 * flow editor. Each replayable chart action becomes one or more real script
 * nodes; audit-only history remains reported as skipped.
 */
import { EXTENDED_TYPES } from "../../global/chart/chart.ts";
import {
  addBeats,
  compareBeats,
  fromNumber,
  normalizeBeat,
  type Beat,
} from "../../global/chart/timing/beat.ts";
import type {
  ExtensionScriptStep,
  StepAssignmentValue,
  StepSchemaField,
} from "../../scripts/steps.ts";
import type { MacroRecorderStep } from "./macroRecorder.ts";
import type { MacroActionPayload, MacroBeat, MacroNoteSnapshot } from "./macroPayload.ts";
import { extendFields } from "../../global/chart/extendFields.ts";

const ZERO_BEAT: Beat = [0, 0, 1];
const EPSILON = 1e-6;
const EVENT_NUMERIC_ASSIGN_FIELDS = [
  "easingType",
  "easingLeft",
  "easingRight",
  "linkgroup",
] as const;
const WRITABLE_LINE_SCRIPT_FIELDS = new Set([
  "Name",
  "Group",
  "Texture",
  "bpmfactor",
  "father",
  "rotateWithFather",
  "isCover",
  "zOrder",
  "isGif",
  "attachUI",
  "anchor",
  "alphaControl",
  "posControl",
  "sizeControl",
  "skewControl",
  "yControl",
]);
const SCRIPT_EXTEND_FIELD = /^[A-Za-z_][A-Za-z0-9_]*$/u;

/** Options applied while translating a recording into script nodes. */
export interface MacroToScriptOptions {
  readonly beatOffset?: number | MacroBeat;
  readonly targetLineIndex?: number;
}

/** One recorded history entry that could not become a declarative node. */
export interface MacroToScriptSkipped {
  readonly historyId: number;
  readonly label: string;
  readonly reason: string;
}

/** The generated node list and conversion diagnostics. */
export interface MacroToScriptResult {
  readonly steps: readonly ExtensionScriptStep[];
  readonly convertedCount: number;
  readonly skipped: readonly MacroToScriptSkipped[];
}

function resolveBeatOffset(offset: number | MacroBeat | undefined): Beat {
  if (offset === undefined) {
    return ZERO_BEAT;
  }
  if (typeof offset === "number") {
    return Number.isFinite(offset) ? fromNumber(offset) : ZERO_BEAT;
  }
  return normalizeBeat(offset);
}

function channelsToHex(channels: readonly number[], includeAlpha = false): string {
  const count = includeAlpha && channels.length >= 4 ? 4 : 3;
  const parts = channels.slice(0, count).map((channel) =>
    Math.max(0, Math.min(255, Math.round(channel)))
      .toString(16)
      .padStart(2, "0"),
  );
  return `#${parts.join("")}`;
}

/** Maps a recorded polymorphic event value to a script literal for its track type. */
function eventValueLiteral(eventType: string, value: unknown): StepAssignmentValue | undefined {
  if (eventType === "colorEvents") {
    if (Array.isArray(value) && value.length >= 3) {
      return channelsToHex(value as number[], value.length >= 4);
    }
    return typeof value === "string" ? value : undefined;
  }
  if (eventType === "textEvents") {
    return typeof value === "string"
      ? value
      : typeof value === "number" && Number.isFinite(value)
        ? String(value)
        : undefined;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const parsed = Number(value);
    return value.trim() !== "" && Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function chartLineIdExpr(lineIndex: number): StepAssignmentValue {
  return {
    kind: "index",
    receiver: { kind: "member", receiver: { kind: "chart" }, name: "lines" },
    index: lineIndex,
  };
}

function selectionCollectionExpr(family: "lines" | "notes" | "events"): StepAssignmentValue {
  return { kind: "member", receiver: { kind: "selection" }, name: family };
}

function scriptBeat(beat: MacroBeat, beatOffset: Beat): [number, number, number] {
  const shifted =
    compareBeats(beatOffset, ZERO_BEAT) === 0 ? normalizeBeat(beat) : addBeats(beat, beatOffset);
  return compareBeats(shifted, ZERO_BEAT) < 0 ? [0, 0, 1] : shifted;
}

function noteCreateFields(
  lineIndex: number,
  note: MacroNoteSnapshot,
  beatOffset: Beat,
): StepSchemaField[] {
  const fields: StepSchemaField[] = [
    { field: "lineId", value: chartLineIdExpr(lineIndex) },
    { field: "type", value: note.type },
    { field: "startTime", value: scriptBeat(note.startTime, beatOffset) },
    {
      field: "endTime",
      value: scriptBeat(note.type === 2 ? note.endTime : note.startTime, beatOffset),
    },
    { field: "positionX", value: note.positionX },
  ];
  if (note.above !== undefined) {
    fields.push({ field: "above", value: note.above });
  }
  if (note.isFake !== undefined) {
    fields.push({ field: "isFake", value: note.isFake ? 1 : 0 });
  }
  for (const field of ["speed", "size", "yOffset", "visibleTime", "alpha"] as const) {
    if (note[field] !== undefined) {
      fields.push({ field, value: note[field] as number });
    }
  }
  if (note.color && note.color.length >= 3) {
    fields.push({ field: "color", value: channelsToHex(note.color, note.color.length >= 4) });
  }
  if (note.hitSound !== undefined) {
    fields.push({ field: "hitSound", value: note.hitSound });
  }
  for (const definition of extendFields.list()) {
    if (
      definition.objectKind !== "note" ||
      !SCRIPT_EXTEND_FIELD.test(definition.field) ||
      note[definition.field] === undefined
    ) {
      continue;
    }
    fields.push({
      field: definition.field,
      value: note[definition.field] as StepAssignmentValue,
    });
  }
  return fields;
}

function lineFieldValue(key: string, value: unknown): StepAssignmentValue | undefined {
  const extendDefinition = SCRIPT_EXTEND_FIELD.test(key)
    ? extendFields.findByField(key, "judgeLine")
    : null;
  if (!WRITABLE_LINE_SCRIPT_FIELDS.has(key) && !extendDefinition) {
    return undefined;
  }
  if (extendDefinition?.kind === "number") {
    return typeof value === "number" && Number.isFinite(value) ? value : undefined;
  }
  if (extendDefinition?.kind === "text" || extendDefinition?.kind === "select") {
    return typeof value === "string" ? value : undefined;
  }
  if (key === "anchor") {
    return Array.isArray(value) && value.every((entry) => typeof entry === "number")
      ? ([...value] as number[])
      : undefined;
  }
  if (
    key === "alphaControl" ||
    key === "posControl" ||
    key === "sizeControl" ||
    key === "skewControl" ||
    key === "yControl"
  ) {
    return typeof value === "string" || Array.isArray(value)
      ? (value as StepAssignmentValue)
      : undefined;
  }
  if (key === "rotateWithFather" || key === "isGif") {
    return typeof value === "boolean" ? value : Boolean(value);
  }
  if (key === "Name" || key === "Texture" || key === "attachUI") {
    return typeof value === "string" ? value : undefined;
  }
  if (key === "Group" || key === "father") {
    return typeof value === "number" || typeof value === "string" ? value : undefined;
  }
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function objectIdExpr(binding: string): StepAssignmentValue {
  return { kind: "member", receiver: { kind: "identifier", name: binding }, name: "id" };
}

/** Convert captured operations into executable declarative script nodes. */
export function macroStepsToDeclarativeScript(
  steps: readonly MacroRecorderStep[],
  options: MacroToScriptOptions = {},
): MacroToScriptResult {
  const beatOffset = resolveBeatOffset(options.beatOffset);
  const output: ExtensionScriptStep[] = [];
  const skipped: MacroToScriptSkipped[] = [];
  let convertedCount = 0;
  let bindingCounter = 1;
  const nextBinding = (prefix: string): string => `${prefix}${bindingCounter++}`;
  const resolveLine = (index: number): number => options.targetLineIndex ?? index;

  const convertPayload = (step: MacroRecorderStep, payload: MacroActionPayload): boolean => {
    switch (payload.kind) {
      case "notes.create":
        for (const note of payload.notes) {
          output.push({
            op: "create",
            object: "notes",
            binding: nextBinding("macroNote"),
            fields: noteCreateFields(resolveLine(payload.lineIndex), note, beatOffset),
          });
        }
        return payload.notes.length > 0;
      case "notes.delete":
        output.push({
          op: "forEach",
          source: selectionCollectionExpr("notes"),
          binding: "note",
          steps: [{ op: "delete", object: "notes", id: objectIdExpr("note") }],
        });
        return true;
      case "notes.update": {
        const noteRef: StepAssignmentValue = { kind: "identifier", name: "note" };
        const assigns: ExtensionScriptStep[] = [];
        for (const field of [
          "positionX",
          "above",
          "type",
          "isFake",
          "speed",
          "size",
          "yOffset",
          "visibleTime",
          "alpha",
        ] as const) {
          const value = payload.patch[field];
          if (value !== undefined) {
            assigns.push({
              op: "assign",
              target: { kind: "member", receiver: noteRef, name: field },
              value: field === "isFake" ? (value ? 1 : 0) : value,
            });
          }
        }
        if (payload.patch.color && payload.patch.color.length >= 3) {
          assigns.push({
            op: "assign",
            target: { kind: "member", receiver: noteRef, name: "color" },
            value: channelsToHex(payload.patch.color, payload.patch.color.length >= 4),
          });
        }
        if (payload.patch.hitSound !== undefined) {
          assigns.push({
            op: "assign",
            target: { kind: "member", receiver: noteRef, name: "hitSound" },
            value: payload.patch.hitSound,
          });
        }
        for (const definition of extendFields.list()) {
          if (
            definition.objectKind !== "note" ||
            !SCRIPT_EXTEND_FIELD.test(definition.field) ||
            payload.patch[definition.field] === undefined
          ) {
            continue;
          }
          assigns.push({
            op: "assign",
            target: { kind: "member", receiver: noteRef, name: definition.field },
            value: payload.patch[definition.field] as StepAssignmentValue,
          });
        }
        for (const field of ["startTime", "endTime"] as const) {
          if (payload.patch[field]) {
            assigns.push({
              op: "assign",
              target: { kind: "member", receiver: noteRef, name: field },
              value: scriptBeat(payload.patch[field] as MacroBeat, beatOffset),
            });
          }
        }
        if (assigns.length === 0) {
          skipped.push({
            historyId: step.historyId,
            label: step.label,
            reason: "No script-assignable note fields",
          });
          return false;
        }
        output.push({
          op: "forEach",
          source: selectionCollectionExpr("notes"),
          binding: "note",
          steps: assigns,
        });
        return true;
      }
      case "notes.move": {
        const noteRef: StepAssignmentValue = { kind: "identifier", name: "note" };
        const assigns: ExtensionScriptStep[] = [];
        if (Math.abs(payload.deltaX) > EPSILON) {
          assigns.push({
            op: "assign",
            target: { kind: "member", receiver: noteRef, name: "positionX" },
            value: {
              kind: "binary",
              operator: "add",
              left: { kind: "member", receiver: noteRef, name: "positionX" },
              right: payload.deltaX,
            },
          });
        }
        if (compareBeats(payload.deltaBeat, ZERO_BEAT) !== 0) {
          const timeFields =
            compareBeats(payload.deltaBeat, ZERO_BEAT) > 0
              ? (["endTime", "startTime"] as const)
              : (["startTime", "endTime"] as const);
          for (const field of timeFields) {
            assigns.push({
              op: "assign",
              target: { kind: "member", receiver: noteRef, name: field },
              value: {
                kind: "binary",
                operator: "add",
                left: { kind: "member", receiver: noteRef, name: field },
                right: normalizeBeat(payload.deltaBeat),
              },
            });
          }
        }
        if (payload.targetLineDelta) {
          assigns.push({
            op: "assign",
            target: { kind: "member", receiver: noteRef, name: "lineIndex" },
            value: {
              kind: "binary",
              operator: "add",
              left: { kind: "member", receiver: noteRef, name: "lineIndex" },
              right: payload.targetLineDelta,
            },
          });
        }
        if (assigns.length === 0) {
          skipped.push({
            historyId: step.historyId,
            label: step.label,
            reason: "Note move has no scriptable delta",
          });
          return false;
        }
        output.push({
          op: "forEach",
          source: selectionCollectionExpr("notes"),
          binding: "note",
          steps: assigns,
        });
        return true;
      }
      case "notes.transform": {
        const noteRef: StepAssignmentValue = { kind: "identifier", name: "note" };
        let bodyStep: ExtensionScriptStep;
        switch (payload.transform) {
          case "mirrorX":
            bodyStep = {
              op: "assign",
              target: { kind: "member", receiver: noteRef, name: "positionX" },
              value: {
                kind: "unary",
                operator: "negate",
                value: { kind: "member", receiver: noteRef, name: "positionX" },
              },
            };
            break;
          case "flipAbove":
            bodyStep = {
              op: "assign",
              target: { kind: "member", receiver: noteRef, name: "above" },
              value: {
                kind: "conditional",
                condition: {
                  kind: "binary",
                  operator: "equal",
                  left: { kind: "member", receiver: noteRef, name: "above" },
                  right: 1,
                },
                whenTrue: 2,
                whenFalse: 1,
              },
            };
            break;
          case "changeType":
            bodyStep = {
              op: "assign",
              target: { kind: "member", receiver: noteRef, name: "type" },
              value: payload.value ?? 1,
            };
            break;
          case "setSpeed":
            bodyStep = {
              op: "assign",
              target: { kind: "member", receiver: noteRef, name: "speed" },
              value: payload.value ?? 1,
            };
            break;
          case "setFake":
            bodyStep = {
              op: "assign",
              target: { kind: "member", receiver: noteRef, name: "isFake" },
              value: payload.value ? 1 : 0,
            };
            break;
        }
        output.push({
          op: "forEach",
          source: selectionCollectionExpr("notes"),
          binding: "note",
          steps: [bodyStep],
        });
        return true;
      }
      case "events.create": {
        const lineIndex = resolveLine(payload.lineIndex);
        const isExtended =
          payload.layerIndex < 0 ||
          (EXTENDED_TYPES as readonly string[]).includes(payload.eventType);
        let created = false;
        for (const event of payload.events) {
          const fields: StepSchemaField[] = [
            { field: "lineId", value: chartLineIdExpr(lineIndex) },
            { field: "eventType", value: payload.eventType },
            ...(!isExtended ? [{ field: "layer", value: payload.layerIndex }] : []),
            { field: "startTime", value: scriptBeat(event.startTime, beatOffset) },
            { field: "endTime", value: scriptBeat(event.endTime, beatOffset) },
          ];
          const startValue = eventValueLiteral(payload.eventType, event.start);
          const endValue = eventValueLiteral(payload.eventType, event.end);
          if (startValue === undefined || endValue === undefined) {
            skipped.push({
              historyId: step.historyId,
              label: step.label,
              reason: `Event track "${payload.eventType}" values are not supported`,
            });
            continue;
          }
          fields.push({ field: "startValue", value: startValue });
          fields.push({ field: "endValue", value: endValue });
          for (const field of EVENT_NUMERIC_ASSIGN_FIELDS) {
            if (event[field] !== undefined) {
              fields.push({ field, value: event[field] as number });
            }
          }
          if (event.bezier !== undefined) {
            fields.push({ field: "bezier", value: event.bezier });
          }
          if (event.bezierPoints !== undefined) {
            fields.push({ field: "bezierPoints", value: [...event.bezierPoints] });
          }
          if (event.inst !== undefined) {
            fields.push({ field: "inst", value: event.inst });
          }
          if (event.font !== undefined) {
            fields.push({ field: "font", value: event.font });
          }
          for (const definition of extendFields.list()) {
            if (
              definition.objectKind !== "event" ||
              !SCRIPT_EXTEND_FIELD.test(definition.field) ||
              event[definition.field] === undefined
            ) {
              continue;
            }
            fields.push({
              field: definition.field,
              value: event[definition.field] as StepAssignmentValue,
            });
          }
          output.push({
            op: "create",
            object: "events",
            binding: nextBinding("macroEvent"),
            fields,
          });
          created = true;
        }
        return created;
      }
      case "events.delete":
        output.push({
          op: "forEach",
          source: selectionCollectionExpr("events"),
          binding: "event",
          steps: [{ op: "delete", object: "events", id: objectIdExpr("event") }],
        });
        return true;
      case "events.update": {
        const eventRef: StepAssignmentValue = { kind: "identifier", name: "event" };
        const assigns: ExtensionScriptStep[] = [];
        for (const field of ["startTime", "endTime"] as const) {
          if (payload.patch[field] !== undefined) {
            assigns.push({
              op: "assign",
              target: { kind: "member", receiver: eventRef, name: field },
              value: scriptBeat(payload.patch[field] as MacroBeat, beatOffset),
            });
          }
        }
        for (const field of ["start", "end"] as const) {
          const value = payload.patch[field];
          if (value === undefined) {
            continue;
          }
          const literal = eventValueLiteral(payload.eventType, value);
          if (literal !== undefined) {
            assigns.push({
              op: "assign",
              target: { kind: "member", receiver: eventRef, name: field },
              value: literal,
            });
          }
        }
        for (const field of EVENT_NUMERIC_ASSIGN_FIELDS) {
          const value = payload.patch[field];
          if (value !== undefined) {
            assigns.push({
              op: "assign",
              target: { kind: "member", receiver: eventRef, name: field },
              value: value as number,
            });
          }
        }
        if (payload.patch.bezier !== undefined) {
          assigns.push({
            op: "assign",
            target: { kind: "member", receiver: eventRef, name: "bezier" },
            value: payload.patch.bezier,
          });
        }
        if (payload.patch.bezierPoints !== undefined) {
          assigns.push({
            op: "assign",
            target: { kind: "member", receiver: eventRef, name: "bezierPoints" },
            value: [...payload.patch.bezierPoints],
          });
        }
        if (payload.patch.inst !== undefined) {
          assigns.push({
            op: "assign",
            target: { kind: "member", receiver: eventRef, name: "inst" },
            value: payload.patch.inst,
          });
        }
        if (payload.patch.font !== undefined) {
          assigns.push({
            op: "assign",
            target: { kind: "member", receiver: eventRef, name: "font" },
            value: payload.patch.font,
          });
        }
        for (const definition of extendFields.list()) {
          if (
            definition.objectKind !== "event" ||
            !SCRIPT_EXTEND_FIELD.test(definition.field) ||
            payload.patch[definition.field] === undefined
          ) {
            continue;
          }
          assigns.push({
            op: "assign",
            target: { kind: "member", receiver: eventRef, name: definition.field },
            value: payload.patch[definition.field] as StepAssignmentValue,
          });
        }
        if (assigns.length === 0) {
          skipped.push({
            historyId: step.historyId,
            label: step.label,
            reason: "No script-assignable event fields",
          });
          return false;
        }
        output.push({
          op: "forEach",
          source: selectionCollectionExpr("events"),
          binding: "event",
          steps: assigns,
        });
        return true;
      }
      case "lines.create": {
        const fields: StepSchemaField[] = [{ field: "Name", value: payload.name }];
        for (const [key, value] of Object.entries(payload.props ?? {})) {
          const converted = lineFieldValue(key, value);
          if (converted !== undefined) {
            fields.push({ field: key, value: converted });
          }
        }
        output.push({ op: "create", object: "lines", binding: nextBinding("macroLine"), fields });
        return true;
      }
      case "lines.delete":
        output.push({
          op: "delete",
          object: "lines",
          id: chartLineIdExpr(resolveLine(payload.lineIndex)),
        });
        return true;
      case "lines.update": {
        const lineRef = chartLineIdExpr(resolveLine(payload.lineIndex));
        let emitted = false;
        for (const [key, value] of Object.entries(payload.patch)) {
          const converted = lineFieldValue(key, value);
          if (converted !== undefined) {
            output.push({
              op: "assign",
              target: { kind: "member", receiver: lineRef, name: key },
              value: converted,
            });
            emitted = true;
          }
        }
        if (!emitted) {
          skipped.push({
            historyId: step.historyId,
            label: step.label,
            reason: "No script-assignable judge-line fields",
          });
          return false;
        }
        return true;
      }
      case "batch.edit":
        output.push({
          op: "batchEdit",
          target: {
            kind: "member",
            receiver: { kind: "selection" },
            name: payload.object,
          },
          recipe: payload.values,
        });
        return true;
      case "batch.clone":
        output.push({
          op: "cloneEvents",
          target: {
            kind: "member",
            receiver: { kind: "selection" },
            name: "events",
          },
          recipe: { ...payload.values, division: payload.division },
        });
        return true;
      case "transaction.batch": {
        let converted = false;
        for (const action of payload.actions) {
          converted = convertPayload(step, action) || converted;
        }
        return converted;
      }
    }
  };

  for (const step of steps) {
    if (!step.replayable || !step.payload) {
      skipped.push({
        historyId: step.historyId,
        label: step.label,
        reason: "Step is audit-only and has no replayable payload",
      });
      continue;
    }
    if (convertPayload(step, step.payload)) {
      convertedCount += 1;
    }
  }
  return Object.freeze({
    steps: Object.freeze(output),
    convertedCount,
    skipped: Object.freeze(skipped),
  });
}
