/**
 * Applies timeline marker, curve-note generation, and workspace shader pass
 * mutations for chart transactions.
 *
 * Split from `advancedOps.ts` to keep transaction operation modules concise:
 * markers and curve notes mutate only the detached working chart, while
 * workspace shader passes are validated during planning and committed only
 * after the transaction succeeds.
 */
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
  CHART_RENDER_LAYER_IDS,
  isMaskableChartRenderLayer,
} from "../../global/chart/shader/renderLayers.ts";
import {
  workspaceShaderPasses,
  type WorkspaceShaderPassDefinition,
  type WorkspaceShaderPassSnapshot,
} from "../../global/chart/shader/workspacePasses.ts";
import type { HistorySideEffect } from "../session/history.ts";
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
  TransactionIssue,
  TransactionLineTarget,
  TransactionMarkerOperations,
  TransactionWorkspaceShaderOperations,
} from "./contract.ts";
import { appendObjectIdView, registerNoteInIndex } from "./locations.ts";
import { issue, mutableLine, mutableNotes, type MutableTransactionState } from "./mutable.ts";
import type { AdvancedTransactionHelpers } from "./advancedOps.ts";

const ID_BLOCKLIST = new Set(["id"]);
const WORKSPACE_PASS_ID = /^[a-z][a-z0-9._-]{1,127}$/u;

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
      state.issues.push(
        issue(
          "curveNotes.invalid",
          path,
          undefined,
          error instanceof Error ? error.message : String(error),
        ),
      );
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

/** Validate one workspace shader pass definition without mutating the registry. */
function validateWorkspacePassDefinition(
  definition: unknown,
  path: string,
  issues: TransactionIssue[],
): WorkspaceShaderPassDefinition | null {
  if (!isRecord(definition)) {
    issues.push(issue("workspaceShader.definition.required", path));
    return null;
  }
  const id = typeof definition.id === "string" ? definition.id.trim() : "";
  if (!WORKSPACE_PASS_ID.test(id)) {
    issues.push(issue("workspaceShader.id.invalid", `${path}.id`));
    return null;
  }
  if (typeof definition.label !== "string" || !definition.label.trim()) {
    issues.push(issue("workspaceShader.label.required", `${path}.label`));
    return null;
  }
  if (typeof definition.source !== "string" || !definition.source.trim()) {
    issues.push(issue("workspaceShader.source.required", `${path}.source`));
    return null;
  }
  if (
    definition.order !== undefined &&
    (typeof definition.order !== "number" || !Number.isFinite(definition.order))
  ) {
    issues.push(issue("workspaceShader.order.invalid", `${path}.order`));
    return null;
  }
  if (definition.values !== undefined) {
    if (!isRecord(definition.values)) {
      issues.push(issue("workspaceShader.values.invalid", `${path}.values`));
      return null;
    }
    for (const [name, value] of Object.entries(definition.values)) {
      const valid =
        (typeof value === "number" && Number.isFinite(value)) ||
        (Array.isArray(value) &&
          value.every((entry) => typeof entry === "number" && Number.isFinite(entry)));
      if (!valid || !name.trim()) {
        issues.push(issue("workspaceShader.uniform.invalid", `${path}.values.${name}`));
        return null;
      }
    }
  }
  if (definition.mask !== undefined) {
    if (!isRecord(definition.mask)) {
      issues.push(issue("workspaceShader.mask.invalid", `${path}.mask`));
      return null;
    }
    if (definition.mask.kind === "note-field") {
      if (typeof definition.mask.field !== "string" || !definition.mask.field.trim()) {
        issues.push(issue("workspaceShader.mask.invalid", `${path}.mask.field`));
        return null;
      }
      if (!["string", "number", "boolean"].includes(typeof definition.mask.value)) {
        issues.push(issue("workspaceShader.mask.invalid", `${path}.mask.value`));
        return null;
      }
    } else {
      const layers = definition.mask.layers;
      if (
        !Array.isArray(layers) ||
        !layers.length ||
        layers.some(
          (layer) =>
            typeof layer !== "string" ||
            !CHART_RENDER_LAYER_IDS.includes(layer as (typeof CHART_RENDER_LAYER_IDS)[number]) ||
            !isMaskableChartRenderLayer(layer as (typeof CHART_RENDER_LAYER_IDS)[number]),
        )
      ) {
        issues.push(issue("workspaceShader.mask.invalid", `${path}.mask.layers`));
        return null;
      }
    }
  }
  if (definition.portable !== undefined) {
    if (
      !isRecord(definition.portable) ||
      typeof definition.portable.source !== "string" ||
      !definition.portable.source.trim()
    ) {
      issues.push(issue("workspaceShader.portable.invalid", `${path}.portable`));
      return null;
    }
  }
  return structuredClone({ ...definition, id }) as unknown as WorkspaceShaderPassDefinition;
}

/** One before/after workspace shader snapshot pair recorded for undo/redo compensation. */
export interface WorkspaceShaderPassDelta {
  readonly id: string;
  readonly before: WorkspaceShaderPassSnapshot | null;
  readonly after: WorkspaceShaderPassSnapshot | null;
}

/** Result of applying staged workspace shader mutations atomically. */
export interface WorkspaceShaderCommitResult {
  readonly changed: boolean;
  readonly deltas: readonly WorkspaceShaderPassDelta[];
  readonly sideEffect?: HistorySideEffect;
}

/** Whether two captured workspace shader pass snapshots are functionally identical. */
function samePassSnapshot(
  before: WorkspaceShaderPassSnapshot | null,
  after: WorkspaceShaderPassSnapshot | null,
): boolean {
  if (before === after) {
    return true;
  }
  if (!before || !after) {
    return false;
  }
  return (
    before.id === after.id &&
    before.owner === after.owner &&
    before.enabled === after.enabled &&
    before.sequence === after.sequence &&
    JSON.stringify(before.definition) === JSON.stringify(after.definition)
  );
}

/** Build a reversible history side effect from a non-empty list of shader pass deltas. */
export function createWorkspaceShaderSideEffect(
  deltas: readonly WorkspaceShaderPassDelta[],
): HistorySideEffect {
  const frozen = Object.freeze([...deltas]);
  return {
    undo() {
      for (let index = frozen.length - 1; index >= 0; index -= 1) {
        const delta = frozen[index];
        workspaceShaderPasses.restore(delta.id, delta.before);
      }
    },
    redo() {
      for (const delta of frozen) {
        workspaceShaderPasses.restore(delta.id, delta.after);
      }
    },
  };
}

/** Validate workspace shader mutations during planning and stage them for commit. */
export function stageWorkspaceShaders(
  state: MutableTransactionState,
  raw: TransactionWorkspaceShaderOperations,
  helpers: AdvancedTransactionHelpers,
  owner?: string,
): void {
  if (!isRecord(raw)) {
    state.issues.push(issue("workspaceShaders.object.required", "workspaceShaders"));
    return;
  }
  const registerRaw = helpers.readArray(raw.register, "workspaceShaders.register", state);
  const enableRaw = helpers.readArray(raw.enable, "workspaceShaders.enable", state);
  const disableRaw = helpers.readArray(raw.disable, "workspaceShaders.disable", state);
  const unregisterRaw = helpers.readArray(raw.unregister, "workspaceShaders.unregister", state);
  if (!registerRaw.length && !enableRaw.length && !disableRaw.length && !unregisterRaw.length) {
    return;
  }

  const registered: WorkspaceShaderPassDefinition[] = [];
  const registeringIds = new Set<string>();
  const checkOwner = (id: string, path: string): boolean => {
    if (workspaceShaderPasses.has(id) && workspaceShaderPasses.ownerOf(id) !== owner) {
      state.issues.push(
        issue(
          "workspaceShader.owner.conflict",
          path,
          undefined,
          `Workspace shader pass is owned by another Extension: ${id}`,
        ),
      );
      return false;
    }
    return true;
  };

  for (const [index, entry] of registerRaw.entries()) {
    const path = `workspaceShaders.register[${index}]`;
    const validated = validateWorkspacePassDefinition(entry, path, state.issues);
    if (!validated) {
      continue;
    }
    if (registeringIds.has(validated.id)) {
      state.issues.push(issue("object.operation.conflict", `${path}.id`));
      continue;
    }
    if (!checkOwner(validated.id, `${path}.id`)) {
      continue;
    }
    registeringIds.add(validated.id);
    registered.push(validated);
  }

  const enable: string[] = [];
  const disable: string[] = [];
  const unregister: string[] = [];
  const readId = (value: unknown, path: string): string | null => {
    const id = typeof value === "string" ? value.trim() : "";
    if (!id) {
      state.issues.push(issue("workspaceShader.id.invalid", path));
      return null;
    }
    return id;
  };
  const toggleSeen = new Set<string>();
  for (const [index, value] of enableRaw.entries()) {
    const path = `workspaceShaders.enable[${index}]`;
    const id = readId(value, path);
    if (!id) {
      continue;
    }
    if (!workspaceShaderPasses.has(id) && !registeringIds.has(id)) {
      state.issues.push(issue("workspaceShader.id.notFound", path));
      continue;
    }
    if (!checkOwner(id, path)) {
      continue;
    }
    toggleSeen.add(id);
    enable.push(id);
  }
  for (const [index, value] of disableRaw.entries()) {
    const path = `workspaceShaders.disable[${index}]`;
    const id = readId(value, path);
    if (!id) {
      continue;
    }
    if (toggleSeen.has(id)) {
      state.issues.push(issue("object.operation.conflict", path));
      continue;
    }
    if (!workspaceShaderPasses.has(id) && !registeringIds.has(id)) {
      state.issues.push(issue("workspaceShader.id.notFound", path));
      continue;
    }
    if (!checkOwner(id, path)) {
      continue;
    }
    toggleSeen.add(id);
    disable.push(id);
  }
  const unregisterSeen = new Set<string>();
  for (const [index, value] of unregisterRaw.entries()) {
    const path = `workspaceShaders.unregister[${index}]`;
    const id = readId(value, path);
    if (!id) {
      continue;
    }
    if (registeringIds.has(id) || toggleSeen.has(id) || unregisterSeen.has(id)) {
      state.issues.push(issue("object.operation.conflict", path));
      continue;
    }
    if (!checkOwner(id, path)) {
      continue;
    }
    unregisterSeen.add(id);
    unregister.push(id);
  }

  state.workspaceShaders = Object.freeze({
    ...(registered.length ? { register: Object.freeze(registered) } : {}),
    ...(enable.length ? { enable: Object.freeze(enable) } : {}),
    ...(disable.length ? { disable: Object.freeze(disable) } : {}),
    ...(unregister.length ? { unregister: Object.freeze(unregister) } : {}),
  });
}

/** True when a staged workspace-shader payload contains at least one operation. */
export function hasWorkspaceShaderOperations(
  ops: TransactionWorkspaceShaderOperations | undefined,
): boolean {
  return Boolean(
    ops &&
    ((ops.register?.length ?? 0) > 0 ||
      (ops.enable?.length ?? 0) > 0 ||
      (ops.disable?.length ?? 0) > 0 ||
      (ops.unregister?.length ?? 0) > 0),
  );
}

/**
 * Re-validate ownership and target presence immediately before committing so a
 * concurrent registry change between preview and apply rejects cleanly instead
 * of throwing mid-commit.
 */
export function validateWorkspaceShaderCommit(
  ops: TransactionWorkspaceShaderOperations | undefined,
  owner?: string,
): TransactionIssue[] {
  if (!hasWorkspaceShaderOperations(ops) || !ops) {
    return [];
  }
  const issues: TransactionIssue[] = [];
  const registeringIds = new Set<string>();
  const checkOwner = (id: string, path: string): void => {
    if (workspaceShaderPasses.has(id) && workspaceShaderPasses.ownerOf(id) !== owner) {
      issues.push(
        issue(
          "workspaceShader.owner.conflict",
          path,
          undefined,
          `Workspace shader pass is owned by another Extension: ${id}`,
        ),
      );
    }
  };
  for (const [index, definition] of (ops.register ?? []).entries()) {
    registeringIds.add(definition.id);
    checkOwner(definition.id, `workspaceShaders.register[${index}].id`);
  }
  for (const [index, id] of (ops.enable ?? []).entries()) {
    const path = `workspaceShaders.enable[${index}]`;
    if (!workspaceShaderPasses.has(id) && !registeringIds.has(id)) {
      issues.push(issue("workspaceShader.id.notFound", path));
      continue;
    }
    checkOwner(id, path);
  }
  for (const [index, id] of (ops.disable ?? []).entries()) {
    const path = `workspaceShaders.disable[${index}]`;
    if (!workspaceShaderPasses.has(id) && !registeringIds.has(id)) {
      issues.push(issue("workspaceShader.id.notFound", path));
      continue;
    }
    checkOwner(id, path);
  }
  for (const [index, id] of (ops.unregister ?? []).entries()) {
    checkOwner(id, `workspaceShaders.unregister[${index}]`);
  }
  return issues;
}

/** Commit previously validated workspace shader pass mutations atomically under `owner`. */
export function commitWorkspaceShaderOperations(
  ops: TransactionWorkspaceShaderOperations | undefined,
  owner?: string,
): WorkspaceShaderCommitResult {
  if (!hasWorkspaceShaderOperations(ops) || !ops) {
    return { changed: false, deltas: Object.freeze([]) };
  }
  const orderedIds: string[] = [];
  const seen = new Set<string>();
  const track = (id: string): void => {
    if (!seen.has(id)) {
      seen.add(id);
      orderedIds.push(id);
    }
  };
  for (const definition of ops.register ?? []) {
    track(definition.id);
  }
  for (const id of ops.enable ?? []) {
    track(id);
  }
  for (const id of ops.disable ?? []) {
    track(id);
  }
  for (const id of ops.unregister ?? []) {
    track(id);
  }
  const beforeSnapshots = new Map<string, WorkspaceShaderPassSnapshot | null>();
  for (const id of orderedIds) {
    beforeSnapshots.set(id, workspaceShaderPasses.snapshot(id));
  }
  try {
    for (const definition of ops.register ?? []) {
      workspaceShaderPasses.register(definition, owner);
    }
    for (const id of ops.enable ?? []) {
      workspaceShaderPasses.setEnabled(id, true, owner);
    }
    for (const id of ops.disable ?? []) {
      workspaceShaderPasses.setEnabled(id, false, owner);
    }
    for (const id of ops.unregister ?? []) {
      workspaceShaderPasses.unregister(id, owner);
    }
  } catch (error) {
    for (let index = orderedIds.length - 1; index >= 0; index -= 1) {
      const id = orderedIds[index];
      workspaceShaderPasses.restore(id, beforeSnapshots.get(id) ?? null);
    }
    throw error;
  }
  const deltas: WorkspaceShaderPassDelta[] = [];
  for (const id of orderedIds) {
    const before = beforeSnapshots.get(id) ?? null;
    const after = workspaceShaderPasses.snapshot(id);
    if (!samePassSnapshot(before, after)) {
      deltas.push(Object.freeze({ id, before, after }));
    }
  }
  if (!deltas.length) {
    return { changed: false, deltas: Object.freeze([]) };
  }
  const frozenDeltas = Object.freeze(deltas);
  return {
    changed: true,
    deltas: frozenDeltas,
    sideEffect: createWorkspaceShaderSideEffect(frozenDeltas),
  };
}
