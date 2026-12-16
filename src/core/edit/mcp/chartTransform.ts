/**
 * Builds high-level chart transform transactions (mirror, quantize, shift,
 * repeat) from the current detached chart read API for AI-facing MCP tools.
 * The returned request is a normal transaction request and goes through the
 * same validation, AI policy, preview, and human review pipeline as manual AI
 * proposals.
 */
import type { ChartApi } from "../chart/api.ts";
import { addBeats, beatValue, fromNumber, toBeat } from "../../global/chart/timing/beat.ts";

/** High-level transform actions exposed to external AI clients. */
export type ChartTransformAction = "mirror" | "quantize" | "shift" | "repeat";

/** Validated-friendly input accepted by the transform builder. */
export interface ChartTransformInput {
  readonly action: ChartTransformAction;
  readonly fromBeat: number | readonly number[];
  readonly toBeat: number | readonly number[];
  readonly grid?: number | readonly number[];
  readonly deltaBeat?: number | readonly number[];
  readonly count?: number;
  readonly lineIndices?: readonly number[];
  readonly label?: string;
}

/** Result of building one transform transaction. */
export type ChartTransformResult =
  | {
      readonly ok: true;
      readonly request: Record<string, unknown>;
      readonly changedCount: number;
      readonly summary: string;
    }
  | { readonly ok: false; readonly message: string };

const BEAT = (value: number | readonly number[]): number => beatValue(toBeat(value));

/** True when a note/event start beat is inside the inclusive source range. */
function inRange(start: unknown, from: number, to: number): boolean {
  try {
    const value = Array.isArray(start) ? beatValue(start as readonly number[]) : Number(start);
    return Number.isFinite(value) && value >= from && value <= to;
  } catch {
    return false;
  }
}

/** Round one beat position to the nearest multiple of `grid`. */
function snap(value: number, grid: number): number {
  return Math.round(value / grid) * grid;
}

/** Build one high-level transaction request from the live chart snapshot. */
export function buildChartTransformRequest(
  chart: ChartApi,
  input: ChartTransformInput,
): ChartTransformResult {
  let from: number;
  let to: number;
  try {
    from = BEAT(input.fromBeat);
    to = BEAT(input.toBeat);
  } catch {
    return { ok: false, message: "fromBeat and toBeat must be valid beat numbers or triples" };
  }
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) {
    return { ok: false, message: "Beat range is invalid or reversed" };
  }
  const lineFilter = input.lineIndices?.length ? new Set(input.lineIndices) : null;
  const includesLine = (lineIndex: number): boolean => !lineFilter || lineFilter.has(lineIndex);
  const notes = chart.notes().filter((ref) => includesLine(ref.lineIndex));
  const events = chart.events().filter((ref) => includesLine(ref.lineIndex));
  const noteUpdates: Record<string, unknown>[] = [];
  const eventUpdates: Record<string, unknown>[] = [];
  const noteInserts: Record<string, unknown>[] = [];
  const eventInserts: Record<string, unknown>[] = [];
  const labelBase = input.label?.trim() || "AI chart transform";

  if (input.action === "mirror") {
    for (const ref of notes) {
      if (!inRange(ref.note.startTime, from, to)) {
        continue;
      }
      const x = Number(ref.note.positionX ?? 0);
      if (!Number.isFinite(x) || Math.abs(x) < 1e-9) {
        continue;
      }
      noteUpdates.push({ id: ref.id, patch: { positionX: -x } });
    }
    if (noteUpdates.length === 0) {
      return { ok: false, message: "No movable notes were found in the selected beat range" };
    }
    return {
      ok: true,
      changedCount: noteUpdates.length,
      summary: `Mirror ${noteUpdates.length} notes horizontally in beats ${from}–${to}`,
      request: {
        label: `${labelBase}: mirror notes`,
        notes: { update: noteUpdates },
      },
    };
  }

  if (input.action === "quantize") {
    const grid = input.grid === undefined ? NaN : BEAT(input.grid);
    if (!Number.isFinite(grid) || grid <= 0) {
      return { ok: false, message: "grid must be a positive beat number or triple" };
    }
    const beat = (value: number) => fromNumber(value);
    for (const ref of notes) {
      if (!inRange(ref.note.startTime, from, to)) {
        continue;
      }
      const start = beatValue(ref.note.startTime);
      const snappedStart = snap(start, grid);
      const end = beatValue(ref.note.endTime);
      const snappedEnd = Math.max(snappedStart, snap(end, grid));
      const patch: Record<string, unknown> = {};
      if (Math.abs(snappedStart - start) > 1e-9) {
        patch.startTime = beat(snappedStart);
      }
      if (Number(ref.note.type) === 2 && Math.abs(snappedEnd - end) > 1e-9) {
        patch.endTime = beat(snappedEnd);
      }
      if (Object.keys(patch).length) {
        noteUpdates.push({ id: ref.id, patch });
      }
    }
    for (const ref of events) {
      if (!inRange(ref.event.startTime, from, to)) {
        continue;
      }
      const start = beatValue(ref.event.startTime);
      const end = beatValue(ref.event.endTime);
      const snappedStart = snap(start, grid);
      const snappedEnd = Math.max(snappedStart, snap(end, grid));
      const patch: Record<string, unknown> = {};
      if (Math.abs(snappedStart - start) > 1e-9) {
        patch.startTime = beat(snappedStart);
      }
      if (Math.abs(snappedEnd - end) > 1e-9) {
        patch.endTime = beat(snappedEnd);
      }
      if (Object.keys(patch).length) {
        eventUpdates.push({ id: ref.id, patch });
      }
    }
    const changedCount = noteUpdates.length + eventUpdates.length;
    if (changedCount === 0) {
      return { ok: false, message: "All notes and events in that range already sit on the grid" };
    }
    return {
      ok: true,
      changedCount,
      summary: `Quantize ${changedCount} objects to grid ${grid} in beats ${from}–${to}`,
      request: {
        label: `${labelBase}: quantize`,
        ...(noteUpdates.length ? { notes: { update: noteUpdates } } : {}),
        ...(eventUpdates.length ? { events: { update: eventUpdates } } : {}),
      },
    };
  }

  if (input.action === "shift" || input.action === "repeat") {
    if (input.deltaBeat === undefined) {
      return { ok: false, message: "deltaBeat must be a non-zero beat number or triple" };
    }
    const deltaBeatInput = input.deltaBeat;
    const delta = BEAT(deltaBeatInput);
    if (!Number.isFinite(delta) || delta === 0) {
      return { ok: false, message: "deltaBeat must be a non-zero beat number or triple" };
    }
    const deltaTriple = toBeat(deltaBeatInput);
    if (input.action === "shift") {
      for (const ref of notes) {
        if (!inRange(ref.note.startTime, from, to)) {
          continue;
        }
        const patch: Record<string, unknown> = {
          startTime: addBeats(ref.note.startTime, deltaTriple),
        };
        if (Number(ref.note.type) === 2) {
          patch.endTime = addBeats(ref.note.endTime, deltaTriple);
        }
        noteUpdates.push({ id: ref.id, patch });
      }
      for (const ref of events) {
        if (!inRange(ref.event.startTime, from, to)) {
          continue;
        }
        eventUpdates.push({
          id: ref.id,
          patch: {
            startTime: addBeats(ref.event.startTime, deltaTriple),
            endTime: addBeats(ref.event.endTime, deltaTriple),
          },
        });
      }
      const changedCount = noteUpdates.length + eventUpdates.length;
      if (changedCount === 0) {
        return { ok: false, message: "No notes or events were found in the selected beat range" };
      }
      return {
        ok: true,
        changedCount,
        summary: `Shift ${changedCount} objects by ${delta} beats`,
        request: {
          label: `${labelBase}: shift`,
          ...(noteUpdates.length ? { notes: { update: noteUpdates } } : {}),
          ...(eventUpdates.length ? { events: { update: eventUpdates } } : {}),
        },
      };
    }
    const count = input.count ?? 1;
    if (!Number.isSafeInteger(count) || count < 1 || count > 64) {
      return { ok: false, message: "repeat count must be an integer from 1 to 64" };
    }
    for (let repetition = 1; repetition <= count; repetition += 1) {
      const shift = fromNumber(delta * repetition);
      for (const ref of notes) {
        if (!inRange(ref.note.startTime, from, to)) {
          continue;
        }
        const { id: _id, ...rest } = ref.note;
        noteInserts.push({
          lineIndex: ref.lineIndex,
          note: {
            ...rest,
            startTime: addBeats(ref.note.startTime, shift),
            endTime: addBeats(ref.note.endTime, shift),
          },
        });
      }
      for (const ref of events) {
        if (!inRange(ref.event.startTime, from, to)) {
          continue;
        }
        const { id: _id, ...rest } = ref.event;
        eventInserts.push({
          lineIndex: ref.lineIndex,
          eventType: ref.eventType,
          layer: ref.layer,
          event: {
            ...rest,
            startTime: addBeats(ref.event.startTime, shift),
            endTime: addBeats(ref.event.endTime, shift),
          },
        });
      }
    }
    const changedCount = noteInserts.length + eventInserts.length;
    if (changedCount === 0) {
      return { ok: false, message: "No notes or events were found in the selected beat range" };
    }
    return {
      ok: true,
      changedCount,
      summary: `Repeat ${changedCount} objects ${count} time(s) by ${deltaTriple.join("/")} beats`,
      request: {
        label: `${labelBase}: repeat`,
        ...(noteInserts.length ? { notes: { insert: noteInserts } } : {}),
        ...(eventInserts.length ? { events: { insert: eventInserts } } : {}),
      },
    };
  }

  return { ok: false, message: "Unsupported chart transform action" };
}
