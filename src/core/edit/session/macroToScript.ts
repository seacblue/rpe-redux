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

const ZERO_BEAT: Beat = [0, 0, 1];
const EPSILON = 1e-6;
const SAFE_EVENT_ASSIGN_FIELDS = [
  "startTime",
  "endTime",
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
]);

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
  return fields;
}

function lineFieldValue(key: string, value: unknown): StepAssignmentValue | undefined {
  if (!WRITABLE_LINE_SCRIPT_FIELDS.has(key)) {
    return undefined;
  }
  if (key === "anchor") {
    return Array.isArray(value) && value.every((entry) => typeof entry === "number")
      ? ([...value] as number[])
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
          if (
            payload.eventType === "colorEvents" &&
            Array.isArray(event.start) &&
            Array.isArray(event.end)
          ) {
            fields.push({ field: "startValue", value: channelsToHex(event.start) });
            fields.push({ field: "endValue", value: channelsToHex(event.end) });
          } else if (typeof event.start === "number" && typeof event.end === "number") {
            fields.push(
              { field: "startValue", value: event.start },
              { field: "endValue", value: event.end },
            );
          } else {
            skipped.push({
              historyId: step.historyId,
              label: step.label,
              reason: `Event track "${payload.eventType}" values are not supported`,
            });
            continue;
          }
          for (const field of ["easingType", "easingLeft", "easingRight", "linkgroup"] as const) {
            if (event[field] !== undefined) {
              fields.push({ field, value: event[field] as number });
            }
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
        for (const field of SAFE_EVENT_ASSIGN_FIELDS) {
          const value = payload.patch[field];
          if (value !== undefined) {
            assigns.push({
              op: "assign",
              target: { kind: "member", receiver: eventRef, name: field },
              value:
                field === "startTime" || field === "endTime"
                  ? scriptBeat(value as MacroBeat, beatOffset)
                  : (value as number),
            });
          }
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
          op: "forEach",
          source: selectionCollectionExpr("lines"),
          binding: "line",
          steps: [{ op: "delete", object: "lines", id: objectIdExpr("line") }],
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
      case "bpm.replace":
        skipped.push({
          historyId: step.historyId,
          label: step.label,
          reason: "BPM list replacement is not a declarative script node",
        });
        return false;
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
