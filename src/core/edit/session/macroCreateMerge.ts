/** Folds edits of newly created notes/events into their create step while recording. */
import { addBeats } from "../../global/chart/timing/beat.ts";
import type {
  MacroActionPayload,
  MacroEventMatcher,
  MacroEventPatch,
  MacroEventSnapshot,
  MacroNoteMatcher,
  MacroNotePatch,
  MacroNoteSnapshot,
} from "./macroPayload.ts";

export interface MergeableMacroStep {
  readonly affectedCount: number;
  readonly payload?: MacroActionPayload;
}

function beatKey(value: readonly number[] | undefined): string {
  return value ? value.join("/") : "";
}

function noteMatches(snapshot: MacroNoteSnapshot, matcher: MacroNoteMatcher): boolean {
  if (matcher.type !== undefined && snapshot.type !== matcher.type) {
    return false;
  }
  if (
    matcher.startTime !== undefined &&
    beatKey(snapshot.startTime) !== beatKey(matcher.startTime)
  ) {
    return false;
  }
  if (matcher.endTime !== undefined && beatKey(snapshot.endTime) !== beatKey(matcher.endTime)) {
    return false;
  }
  if (matcher.positionX !== undefined && snapshot.positionX !== matcher.positionX) {
    return false;
  }
  return true;
}

function eventMatches(snapshot: MacroEventSnapshot, matcher: MacroEventMatcher): boolean {
  if (
    matcher.startTime !== undefined &&
    beatKey(snapshot.startTime) !== beatKey(matcher.startTime)
  ) {
    return false;
  }
  if (matcher.endTime !== undefined && beatKey(snapshot.endTime) !== beatKey(matcher.endTime)) {
    return false;
  }
  return true;
}

function withNotes<T extends MergeableMacroStep>(
  step: T,
  notes: readonly MacroNoteSnapshot[],
  lineIndex?: number,
): T {
  const payload = step.payload as Extract<MacroActionPayload, { kind: "notes.create" }>;
  return {
    ...step,
    affectedCount: notes.length,
    payload: {
      ...payload,
      ...(lineIndex === undefined ? {} : { lineIndex }),
      notes,
    },
  };
}

function withEvents<T extends MergeableMacroStep>(
  step: T,
  events: readonly MacroEventSnapshot[],
): T {
  const payload = step.payload as Extract<MacroActionPayload, { kind: "events.create" }>;
  return { ...step, affectedCount: events.length, payload: { ...payload, events } };
}

function patchNote(snapshot: MacroNoteSnapshot, patch: MacroNotePatch): MacroNoteSnapshot {
  return {
    ...snapshot,
    ...patch,
    ...(patch.color === undefined ? {} : { color: [...patch.color] }),
  } as MacroNoteSnapshot;
}

function transformNote(
  snapshot: MacroNoteSnapshot,
  transform: Extract<MacroActionPayload, { kind: "notes.transform" }>,
): MacroNoteSnapshot {
  switch (transform.transform) {
    case "mirrorX":
      return { ...snapshot, positionX: -Number(snapshot.positionX ?? 0) };
    case "flipAbove":
      return { ...snapshot, above: Number(snapshot.above ?? 1) === 1 ? 2 : 1 };
    case "changeType":
      return { ...snapshot, type: transform.value ?? snapshot.type };
    case "setSpeed":
      return { ...snapshot, speed: transform.value ?? 1 };
    case "setFake":
      return { ...snapshot, isFake: transform.value ? 1 : 0 };
  }
}

function patchEvent(snapshot: MacroEventSnapshot, patch: MacroEventPatch): MacroEventSnapshot {
  return {
    ...snapshot,
    ...patch,
    ...(patch.bezierPoints ? { bezierPoints: [...patch.bezierPoints] } : {}),
  } as MacroEventSnapshot;
}

/** Apply one update/delete/move/transform to matching snapshots in prior create steps. */
function applyToCreateSteps<T extends MergeableMacroStep>(
  steps: readonly T[],
  payload: MacroActionPayload,
): readonly T[] | null {
  switch (payload.kind) {
    case "notes.update":
    case "notes.delete":
    case "notes.move":
    case "notes.transform": {
      if (payload.kind !== "notes.transform" && payload.lineIndex === undefined) {
        return null;
      }
      const targets = payload.targets;
      if (!targets || targets.length === 0) {
        return null;
      }
      const matchedTargets = new Array<boolean>(targets.length).fill(false);
      let matchedCount = 0;
      let partialCrossLineMove = false;
      const updated = steps.map((step) => {
        const create = step.payload;
        if (create?.kind !== "notes.create") {
          return step;
        }
        if (payload.kind !== "notes.transform" && create.lineIndex !== payload.lineIndex) {
          return step;
        }
        let changed = false;
        let matchedHere = 0;
        const nextNotes: MacroNoteSnapshot[] = [];
        for (const snapshot of create.notes) {
          const targetIndex = targets.findIndex(
            (target, index) => !matchedTargets[index] && noteMatches(snapshot, target),
          );
          if (targetIndex < 0) {
            nextNotes.push(snapshot);
            continue;
          }
          matchedTargets[targetIndex] = true;
          matchedCount += 1;
          matchedHere += 1;
          changed = true;
          switch (payload.kind) {
            case "notes.update":
              nextNotes.push(patchNote(snapshot, payload.patch));
              break;
            case "notes.delete":
              break;
            case "notes.move":
              nextNotes.push({
                ...snapshot,
                startTime: addBeats(snapshot.startTime, payload.deltaBeat),
                endTime: addBeats(snapshot.endTime, payload.deltaBeat),
                positionX: Number(snapshot.positionX ?? 0) + payload.deltaX,
              });
              break;
            case "notes.transform":
              nextNotes.push(transformNote(snapshot, payload));
              break;
          }
        }
        if (!changed) {
          return step;
        }
        if (payload.kind === "notes.move" && (payload.targetLineDelta ?? 0) !== 0) {
          if (matchedHere > 0 && matchedHere !== create.notes.length) {
            partialCrossLineMove = true;
          }
        }
        return withNotes(
          step,
          nextNotes,
          payload.kind === "notes.move" && payload.targetLineDelta
            ? create.lineIndex + payload.targetLineDelta
            : create.lineIndex,
        );
      });
      if (
        partialCrossLineMove ||
        matchedCount !== targets.length ||
        !updated.some((step, index) => step !== steps[index])
      ) {
        return null;
      }
      return updated.filter((step) => {
        const after = step.payload;
        return after?.kind !== "notes.create" || after.notes.length > 0;
      });
    }
    case "events.update":
    case "events.delete": {
      const targets = payload.targets;
      if (!targets || targets.length === 0) {
        return null;
      }
      const matchedTargets = new Array<boolean>(targets.length).fill(false);
      let matchedCount = 0;
      const updated = steps.map((step) => {
        const create = step.payload;
        if (
          create?.kind !== "events.create" ||
          create.lineIndex !== payload.lineIndex ||
          create.layerIndex !== payload.layerIndex ||
          create.eventType !== payload.eventType
        ) {
          return step;
        }
        let changed = false;
        const nextEvents: MacroEventSnapshot[] = [];
        for (const snapshot of create.events) {
          const targetIndex = targets.findIndex(
            (target, index) => !matchedTargets[index] && eventMatches(snapshot, target),
          );
          if (targetIndex < 0) {
            nextEvents.push(snapshot);
            continue;
          }
          matchedTargets[targetIndex] = true;
          matchedCount += 1;
          changed = true;
          if (payload.kind === "events.update") {
            nextEvents.push(patchEvent(snapshot, payload.patch));
          }
        }
        return changed ? withEvents(step, nextEvents) : step;
      });
      if (
        matchedCount !== targets.length ||
        !updated.some((step, index) => step !== steps[index])
      ) {
        return null;
      }
      return updated.filter((step) => {
        const after = step.payload;
        return after?.kind !== "events.create" || after.events.length > 0;
      });
    }
    case "transaction.batch": {
      let working: readonly T[] = steps;
      let changed = false;
      for (const action of payload.actions) {
        const next = applyToCreateSteps(working, action);
        if (!next) {
          return null;
        }
        working = next;
        changed = true;
      }
      return changed ? working : null;
    }
    default:
      return null;
  }
}

/** Merge later edits of recorded-created notes/events into the original create step. */
export function mergeCreatedObjectEdits<T extends MergeableMacroStep>(
  steps: readonly T[],
): readonly T[] {
  let result: T[] = [];
  for (const step of steps) {
    if (!step.payload) {
      result.push(step);
      continue;
    }
    const merged = applyToCreateSteps(result, step.payload);
    if (merged) {
      result = [...merged];
    } else {
      result.push(step);
    }
  }
  return result;
}
