/** Applies timeline marker and generated curve-note mutations for chart transactions. */
import {
  countScoringNotes,
  markChartObjectIdNormalized,
  noteScoringWeight,
  type JudgeLine,
  type JudgeLineNote,
} from "../../global/chart/chart.ts";
import type { ChartObjectId } from "../../global/chart/identity.ts";
import { generateCurveNotes, planCurveNotes } from "../../global/chart/editing/curveNotes.ts";
import {
  addTimelineMarker,
  createTimelineMarkerId,
  normalizeMarkerColor,
  readTimelineMarkers,
  removeTimelineMarker,
  updateTimelineMarker,
  type TimelineMarker,
  type TimelineMarkerPatch,
} from "../../global/chart/timelineMarkers.ts";
import { isBeat, type Beat } from "../../global/chart/timing/beat.ts";
import { markValueContentFingerprintDirty } from "../../global/chart/chartContentHash.ts";
import { isRecord } from "../../utils/guards.ts";
import type {
  TransactionCurveNotesInsert,
  TransactionLineTarget,
  TransactionMarkerOperations,
} from "./contract.ts";
import { appendObjectIdView, registerNoteInIndex } from "./locations.ts";
import { issue, mutableLine, mutableNotes, type MutableTransactionState } from "./mutable.ts";
import type { AdvancedTransactionHelpers } from "./advancedOps.ts";
import { errorMessage } from "../../utils/errors.ts";

const ID_BLOCKLIST = new Set(["id"]);

/** Adjust a line's scoring note count after curve-note insertions. */
function adjustLineNoteCount(line: JudgeLine, delta: number): void {
  if (!delta) {
    return;
  }
  line.numOfNotes =
    typeof line.numOfNotes === "number"
      ? Math.max(0, line.numOfNotes + delta)
      : countScoringNotes(line.notes);
}

/** Apply insert, update, and delete operations to `chart.markers` via `timelineMarkers.ts`. */
export function applyMarkers(
  state: MutableTransactionState,
  raw: TransactionMarkerOperations,
  helpers: AdvancedTransactionHelpers,
): void {
  if (!isRecord(raw)) {
    state.issues.push(issue("markers.object.required", "markers"));
    return;
  }
  const inserts = helpers.readArray(raw.insert, "markers.insert", state);
  const updates = helpers.readArray(raw.update, "markers.update", state);
  const deletes = helpers.readArray(raw.delete, "markers.delete", state);
  if (!inserts.length && !updates.length && !deletes.length) {
    return;
  }

  let markers: TimelineMarker[] = readTimelineMarkers(state.chart);
  const existingIds = new Set(
    markers.map((marker) => marker.id).filter((id): id is string => typeof id === "string"),
  );

  for (const [index, entry] of inserts.entries()) {
    const path = `markers.insert[${index}]`;
    if (!isRecord(entry) || !isRecord(entry.marker)) {
      state.issues.push(issue("marker.insert.object.required", path));
      continue;
    }
    const candidate = entry.marker;
    const beat = Number(candidate.beat);
    if (!Number.isFinite(beat) || beat < 0) {
      state.issues.push(issue("marker.beat.invalid", `${path}.marker.beat`));
      continue;
    }
    const name = typeof candidate.name === "string" ? candidate.name.trim() : "";
    if (!name) {
      state.issues.push(issue("marker.name.required", `${path}.marker.name`));
      continue;
    }
    let color: string | undefined;
    if (candidate.color !== undefined && candidate.color !== "") {
      color = normalizeMarkerColor(candidate.color);
      if (!color) {
        state.issues.push(issue("marker.color.invalid", `${path}.marker.color`));
        continue;
      }
    }
    let id: string;
    if (candidate.id !== undefined) {
      if (typeof candidate.id !== "string" || !candidate.id.trim()) {
        state.issues.push(issue("object.id.invalid", `${path}.marker.id`));
        continue;
      }
      id = candidate.id.trim();
      if (existingIds.has(id)) {
        state.issues.push(issue("object.id.duplicate", `${path}.marker.id`, id as ChartObjectId));
        continue;
      }
    } else {
      id = createTimelineMarkerId();
      while (existingIds.has(id)) {
        id = createTimelineMarkerId();
      }
    }
    existingIds.add(id);
    const cloned = structuredClone(candidate) as TimelineMarker;
    markers = addTimelineMarker(markers, {
      ...cloned,
      id,
      beat,
      name,
      ...(color ? { color } : { color: undefined }),
    });
    helpers.addAffected(state, id);
  }

  const touched = new Set<string>();
  for (const [index, update] of updates.entries()) {
    const path = `markers.update[${index}]`;
    if (!isRecord(update)) {
      state.issues.push(issue("marker.update.object.required", path));
      continue;
    }
    const id = typeof update.id === "string" ? update.id.trim() : "";
    if (!id) {
      state.issues.push(issue("object.id.invalid", `${path}.id`));
      continue;
    }
    if (touched.has(id)) {
      state.issues.push(issue("object.operation.conflict", `${path}.id`, id as ChartObjectId));
      continue;
    }
    touched.add(id);
    if (!markers.some((marker) => marker.id === id)) {
      state.issues.push(issue("marker.id.notFound", `${path}.id`, id as ChartObjectId));
      continue;
    }
    if (!isRecord(update.patch)) {
      state.issues.push(issue("patch.object.required", `${path}.patch`));
      continue;
    }
    const patch: TimelineMarkerPatch = {};
    if (Object.hasOwn(update.patch, "beat")) {
      const beat = Number(update.patch.beat);
      if (!Number.isFinite(beat) || beat < 0) {
        state.issues.push(issue("marker.beat.invalid", `${path}.patch.beat`));
        continue;
      }
      patch.beat = beat;
    }
    if (Object.hasOwn(update.patch, "name")) {
      const name = typeof update.patch.name === "string" ? update.patch.name.trim() : "";
      if (!name) {
        state.issues.push(issue("marker.name.required", `${path}.patch.name`));
        continue;
      }
      patch.name = name;
    }
    if (Object.hasOwn(update.patch, "color")) {
      if (
        update.patch.color === "" ||
        update.patch.color === undefined ||
        update.patch.color === null
      ) {
        patch.color = "";
      } else {
        const color = normalizeMarkerColor(update.patch.color);
        if (!color) {
          state.issues.push(issue("marker.color.invalid", `${path}.patch.color`));
          continue;
        }
        patch.color = color;
      }
    }
    markers = updateTimelineMarker(markers, id, patch);
    helpers.addAffected(state, id);
  }

  for (const [index, value] of deletes.entries()) {
    const path = `markers.delete[${index}]`;
    const id = typeof value === "string" ? value.trim() : "";
    if (!id) {
      state.issues.push(issue("object.id.invalid", path));
      continue;
    }
    if (touched.has(id)) {
      state.issues.push(issue("object.operation.conflict", path, id as ChartObjectId));
      continue;
    }
    touched.add(id);
    if (!markers.some((marker) => marker.id === id)) {
      state.issues.push(issue("marker.id.notFound", path, id as ChartObjectId));
      continue;
    }
    markers = removeTimelineMarker(markers, id);
    helpers.addAffected(state, id);
  }

  (state.chart as { markers?: TimelineMarker[] }).markers = markers;
}

/** Generate curve notes via `generateCurveNotes` / `planCurveNotes` and insert them. */
export function applyCurveNotes(
  state: MutableTransactionState,
  raw: readonly TransactionCurveNotesInsert[],
  helpers: AdvancedTransactionHelpers,
): void {
  const entries = helpers.readArray(raw, "curveNotes", state);
  for (const [index, entry] of entries.entries()) {
    const path = `curveNotes[${index}]`;
    if (!isRecord(entry)) {
      state.issues.push(issue("curveNotes.object.required", path));
      continue;
    }
    const located = helpers.findLine(state.chart, entry as TransactionLineTarget, path, state);
    if (!located) {
      continue;
    }
    if (!helpers.assertNoteTarget(located.line, path, state)) {
      continue;
    }
    if (!isBeat(entry.startTime)) {
      state.issues.push(issue("curveNotes.beat.invalid", `${path}.startTime`));
      continue;
    }
    if (!isBeat(entry.endTime)) {
      state.issues.push(issue("curveNotes.beat.invalid", `${path}.endTime`));
      continue;
    }
    const line = mutableLine(state, located);
    let generated: JudgeLineNote[];
    try {
      const options = {
        startTime: entry.startTime as Beat,
        endTime: entry.endTime as Beat,
        startX: Number(entry.startX),
        endX: Number(entry.endX),
        ...(entry.type === undefined ? {} : { type: Number(entry.type) }),
        ...(entry.division === undefined ? {} : { division: Number(entry.division) }),
        ...(entry.density === undefined ? {} : { density: Number(entry.density) }),
        ...(entry.easingType === undefined ? {} : { easingType: Number(entry.easingType) }),
      };
      generated =
        entry.includeAnchors === true
          ? planCurveNotes({ ...options, existing: line.notes ?? [] }).notes
          : generateCurveNotes(options);
    } catch (error) {
      state.issues.push(issue("curveNotes.invalid", path, undefined, errorMessage(error)));
      continue;
    }
    const notes = mutableNotes(state, line, located.index);
    let addedWeight = 0;
    for (const [noteOffset, rawNote] of generated.entries()) {
      const note = structuredClone(rawNote);
      if (entry.note !== undefined) {
        helpers.applyPatch(
          note as unknown as Record<string, unknown>,
          entry.note,
          ID_BLOCKLIST,
          `${path}.note`,
          state.issues,
        );
      }
      const id = helpers.nextId(state, undefined, `${path}.notes[${noteOffset}].id`);
      if (!id) {
        continue;
      }
      note.id = id;
      markChartObjectIdNormalized(note);
      notes.push(note);
      const insertedIndex = notes.length - 1;
      markValueContentFingerprintDirty(notes, insertedIndex);
      appendObjectIdView(notes, id);
      (state.changedNotes ??= new Set()).add({
        note,
        lineIndex: located.index,
        noteIndex: insertedIndex,
      });
      helpers.markNoteChange(state, located.index, insertedIndex, "structure", true);
      registerNoteInIndex(state.chart, located.index, id, insertedIndex);
      addedWeight += noteScoringWeight(note);
      helpers.addAffected(state, id);
    }
    adjustLineNoteCount(line, addedWeight);
    if (generated.length > 0 && line.id) {
      helpers.addAffected(state, line.id);
    }
  }
}
