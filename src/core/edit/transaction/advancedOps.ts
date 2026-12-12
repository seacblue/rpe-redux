/**
 * Applies advanced chart transaction operations: root shader events, effects,
 * noise block areas, timeline markers, curve-note generation, and validated
 * workspace shader pass mutations.
 *
 * Separating these collections from `apply.ts` keeps the core note/event/line
 * kernel concise while preserving copy-on-write isolation and preview safety:
 * chart mutations write only to the detached working chart, and workspace
 * shader registry changes are validated during planning and applied only on
 * commit.
 */
import { markChartObjectIdNormalized, type Chart } from "../../global/chart/chart.ts";
import { isChartObjectId, type ChartObjectId } from "../../global/chart/identity.ts";
import type { BlockArea } from "../../global/chart/noise/blockArea.ts";
import { compareBeats, isBeat } from "../../global/chart/timing/beat.ts";
import { isRecord } from "../../utils/guards.ts";
import type {
  TransactionBlockAreaOperations,
  TransactionEffectOperations,
  TransactionIssue,
  TransactionLineTarget,
  TransactionShaderEventOperations,
} from "./contract.ts";
import type { LocatedLine } from "./locations.ts";
import { issue, type MutableTransactionState } from "./mutable.ts";

export {
  applyCurveNotes,
  applyMarkers,
  commitWorkspaceShaderOperations,
  createWorkspaceShaderSideEffect,
  hasWorkspaceShaderOperations,
  stageWorkspaceShaders,
  validateWorkspaceShaderCommit,
  type WorkspaceShaderCommitResult,
  type WorkspaceShaderPassDelta,
} from "./workspaceOps.ts";

/** Callbacks shared from `apply.ts` so advanced operations obey identical rules. */
export interface AdvancedTransactionHelpers {
  readonly readArray: (
    value: unknown,
    path: string,
    state: MutableTransactionState,
  ) => readonly unknown[];
  readonly nextId: (
    state: MutableTransactionState,
    value: unknown,
    path: string,
  ) => ChartObjectId | null;
  readonly addAffected: (state: MutableTransactionState, id: unknown) => void;
  readonly findLine: (
    chart: Chart,
    target: TransactionLineTarget,
    path: string,
    state: MutableTransactionState,
  ) => LocatedLine | null;
  readonly applyPatch: (
    target: Record<string, unknown>,
    patch: unknown,
    blocked: ReadonlySet<string>,
    path: string,
    issues: TransactionIssue[],
  ) => void;
  readonly markNoteChange: (
    state: MutableTransactionState,
    lineIndex: number,
    noteIndex: number,
    kind: "visual" | "timing" | "structure",
    overlapChanged: boolean,
  ) => void;
}

const ID_BLOCKLIST = new Set(["id"]);

/** Validate an optional beat endpoint and record `beat.negative` when below zero. */
function checkNonNegativeBeat(
  state: MutableTransactionState,
  value: unknown,
  path: string,
  objectId?: ChartObjectId,
): void {
  if (isBeat(value) && compareBeats(value, [0, 0, 1]) < 0) {
    state.issues.push(issue("beat.negative", path, objectId));
  }
}

/** Validate a 2D RPE coordinate point. */
function isValidPoint(value: unknown): value is { x: number; y: number } {
  return (
    isRecord(value) &&
    typeof value.x === "number" &&
    Number.isFinite(value.x) &&
    typeof value.y === "number" &&
    Number.isFinite(value.y)
  );
}

/** Apply insert, update, and delete operations to `chart.shaderEvents` or `chart.effects`. */
function applyRootShaderCollection(
  state: MutableTransactionState,
  raw: unknown,
  chartKey: "shaderEvents" | "effects",
  entryField: "event" | "effect",
  issuePrefix: "shaderEvent" | "effect",
  helpers: AdvancedTransactionHelpers,
): void {
  if (!isRecord(raw)) {
    state.issues.push(issue(`${issuePrefix}s.object.required`, chartKey));
    return;
  }
  const inserts = helpers.readArray(raw.insert, `${chartKey}.insert`, state);
  const updates = helpers.readArray(raw.update, `${chartKey}.update`, state);
  const deletes = helpers.readArray(raw.delete, `${chartKey}.delete`, state);
  if (!inserts.length && !updates.length && !deletes.length) {
    return;
  }

  let list: Record<string, unknown>[] | null = null;
  const mutableList = (): Record<string, unknown>[] => {
    if (!list) {
      const current = state.chart[chartKey];
      list = Array.isArray(current) ? [...(current as Record<string, unknown>[])] : [];
      state.chart[chartKey] = list;
    }
    return list;
  };

  for (const [index, entry] of inserts.entries()) {
    const path = `${chartKey}.insert[${index}]`;
    if (!isRecord(entry) || !isRecord(entry[entryField])) {
      state.issues.push(issue(`${issuePrefix}.insert.object.required`, path));
      continue;
    }
    let locatedLine: LocatedLine | null = null;
    if (entry.lineId !== undefined || entry.lineIndex !== undefined) {
      locatedLine = helpers.findLine(state.chart, entry as TransactionLineTarget, path, state);
      if (!locatedLine) {
        continue;
      }
    }
    const payload = structuredClone(entry[entryField] as Record<string, unknown>);
    const id = helpers.nextId(state, payload.id, `${path}.${entryField}.id`);
    if (!id) {
      continue;
    }
    payload.id = id;
    if (locatedLine && payload.line === undefined) {
      payload.line = locatedLine.index;
    }
    checkNonNegativeBeat(state, payload.startTime ?? payload.start, `${path}.startTime`, id);
    checkNonNegativeBeat(state, payload.endTime ?? payload.end, `${path}.endTime`, id);
    if ((entry[entryField] as Record<string, unknown>).id === undefined) {
      markChartObjectIdNormalized(payload);
    }
    mutableList().push(payload);
    helpers.addAffected(state, id);
    if (locatedLine?.line.id) {
      helpers.addAffected(state, locatedLine.line.id);
    }
  }

  const touched = new Set<ChartObjectId>();
  let metaEffects: Record<string, unknown>[] | null = null;
  const locateInRoots = (
    id: ChartObjectId,
  ): { list: Record<string, unknown>[]; index: number } | null => {
    const primary =
      list ??
      (Array.isArray(state.chart[chartKey])
        ? (state.chart[chartKey] as Record<string, unknown>[])
        : []);
    const primaryIndex = primary.findIndex((item) => isRecord(item) && item.id === id);
    if (primaryIndex >= 0) {
      return { list: mutableList(), index: primaryIndex };
    }
    if (chartKey === "effects") {
      const secondary =
        metaEffects ??
        (Array.isArray(state.chart.META.effects)
          ? (state.chart.META.effects as Record<string, unknown>[])
          : []);
      const secondaryIndex = secondary.findIndex((item) => isRecord(item) && item.id === id);
      if (secondaryIndex >= 0) {
        if (!metaEffects) {
          metaEffects = [...secondary];
          state.chart.META.effects = metaEffects;
        }
        return { list: metaEffects, index: secondaryIndex };
      }
    }
    return null;
  };

  for (const [index, update] of updates.entries()) {
    const path = `${chartKey}.update[${index}]`;
    if (!isRecord(update)) {
      state.issues.push(issue(`${issuePrefix}.update.object.required`, path));
      continue;
    }
    if (!isChartObjectId(update.id)) {
      state.issues.push(issue("object.id.invalid", `${path}.id`));
      continue;
    }
    const id = update.id;
    if (touched.has(id)) {
      state.issues.push(issue("object.operation.conflict", `${path}.id`, id));
      continue;
    }
    touched.add(id);
    const located = locateInRoots(id);
    if (!located) {
      state.issues.push(issue(`${issuePrefix}.id.notFound`, `${path}.id`, id));
      continue;
    }
    const nextItem = { ...located.list[located.index] };
    located.list[located.index] = nextItem;
    helpers.applyPatch(nextItem, update.patch, ID_BLOCKLIST, `${path}.patch`, state.issues);
    checkNonNegativeBeat(
      state,
      nextItem.startTime ?? nextItem.start,
      `${path}.patch.startTime`,
      id,
    );
    checkNonNegativeBeat(state, nextItem.endTime ?? nextItem.end, `${path}.patch.endTime`, id);
    helpers.addAffected(state, id);
  }

  for (const [index, value] of deletes.entries()) {
    const path = `${chartKey}.delete[${index}]`;
    if (!isChartObjectId(value)) {
      state.issues.push(issue("object.id.invalid", path));
      continue;
    }
    const id = value;
    if (touched.has(id)) {
      state.issues.push(issue("object.operation.conflict", path, id));
      continue;
    }
    touched.add(id);
    const located = locateInRoots(id);
    if (!located) {
      state.issues.push(issue(`${issuePrefix}.id.notFound`, path, id));
      continue;
    }
    located.list.splice(located.index, 1);
    helpers.addAffected(state, id);
  }
}

/** Apply root `chart.shaderEvents` mutations. */
export function applyShaderEvents(
  state: MutableTransactionState,
  operations: TransactionShaderEventOperations,
  helpers: AdvancedTransactionHelpers,
): void {
  applyRootShaderCollection(state, operations, "shaderEvents", "event", "shaderEvent", helpers);
}

/** Apply root `chart.effects` mutations. */
export function applyEffects(
  state: MutableTransactionState,
  operations: TransactionEffectOperations,
  helpers: AdvancedTransactionHelpers,
): void {
  applyRootShaderCollection(state, operations, "effects", "effect", "effect", helpers);
}

/** Resolve one block area index by stable id or explicit array index. */
function locateBlockAreaIndex(
  areas: readonly BlockArea[],
  id: unknown,
  index: unknown,
  path: string,
  state: MutableTransactionState,
): number | null {
  const hasId = id !== undefined;
  const hasIndex = index !== undefined;
  if (!hasId && !hasIndex) {
    state.issues.push(issue("blockArea.target.required", path));
    return null;
  }
  let byId = -1;
  if (hasId) {
    if (!isChartObjectId(id)) {
      state.issues.push(issue("object.id.invalid", `${path}.id`));
      return null;
    }
    byId = areas.findIndex(
      (entry) => isRecord(entry) && (entry as unknown as Record<string, unknown>).id === id,
    );
    if (byId < 0) {
      state.issues.push(issue("blockArea.id.notFound", `${path}.id`, id));
      return null;
    }
  }
  let byIndex = -1;
  if (hasIndex) {
    if (typeof index !== "number" || !Number.isSafeInteger(index) || index < 0) {
      state.issues.push(issue("blockArea.index.invalid", `${path}.index`));
      return null;
    }
    if (index >= areas.length) {
      state.issues.push(issue("blockArea.index.notFound", `${path}.index`));
      return null;
    }
    byIndex = index;
  }
  if (byId >= 0 && byIndex >= 0 && byId !== byIndex) {
    state.issues.push(issue("blockArea.target.mismatch", path));
    return null;
  }
  return byId >= 0 ? byId : byIndex;
}

/** Apply insert, update, and delete operations to `chart.blockAreaList`. */
export function applyBlockAreas(
  state: MutableTransactionState,
  raw: TransactionBlockAreaOperations,
  helpers: AdvancedTransactionHelpers,
): void {
  if (!isRecord(raw)) {
    state.issues.push(issue("blockAreas.object.required", "blockAreas"));
    return;
  }
  const inserts = helpers.readArray(raw.insert, "blockAreas.insert", state);
  const updates = helpers.readArray(raw.update, "blockAreas.update", state);
  const deletes = helpers.readArray(raw.delete, "blockAreas.delete", state);
  if (!inserts.length && !updates.length && !deletes.length) {
    return;
  }
  const areas: BlockArea[] = [...(state.chart.blockAreaList ?? [])];
  state.chart.blockAreaList = areas;

  for (const [index, entry] of inserts.entries()) {
    const path = `blockAreas.insert[${index}]`;
    if (!isRecord(entry) || !isRecord(entry.area)) {
      state.issues.push(issue("blockArea.insert.object.required", path));
      continue;
    }
    const candidate = entry.area as Record<string, unknown>;
    if (!isValidPoint(candidate.bottomLeft)) {
      state.issues.push(issue("blockArea.point.invalid", `${path}.area.bottomLeft`));
      continue;
    }
    if (!isValidPoint(candidate.topRight)) {
      state.issues.push(issue("blockArea.point.invalid", `${path}.area.topRight`));
      continue;
    }
    if (!isBeat(candidate.appearTime)) {
      state.issues.push(issue("blockArea.beat.invalid", `${path}.area.appearTime`));
      continue;
    }
    if (!isBeat(candidate.disappearTime)) {
      state.issues.push(issue("blockArea.beat.invalid", `${path}.area.disappearTime`));
      continue;
    }
    if (
      compareBeats(candidate.appearTime, [0, 0, 1]) < 0 ||
      compareBeats(candidate.disappearTime, [0, 0, 1]) < 0
    ) {
      state.issues.push(issue("beat.negative", `${path}.area`));
      continue;
    }
    if (compareBeats(candidate.disappearTime, candidate.appearTime) < 0) {
      state.issues.push(issue("blockArea.range.invalid", `${path}.area`));
      continue;
    }
    const cloned = structuredClone(candidate);
    const id = helpers.nextId(state, cloned.id, `${path}.area.id`);
    if (!id) {
      continue;
    }
    const area: BlockArea & { id: ChartObjectId } = {
      ...(cloned as unknown as BlockArea),
      activeIntervals: Array.isArray(cloned.activeIntervals)
        ? (cloned.activeIntervals as BlockArea["activeIntervals"])
        : [],
      moveXEvents: Array.isArray(cloned.moveXEvents)
        ? (cloned.moveXEvents as BlockArea["moveXEvents"])
        : [],
      moveYEvents: Array.isArray(cloned.moveYEvents)
        ? (cloned.moveYEvents as BlockArea["moveYEvents"])
        : [],
      rotateEvents: Array.isArray(cloned.rotateEvents)
        ? (cloned.rotateEvents as BlockArea["rotateEvents"])
        : [],
      scaleXEvents: Array.isArray(cloned.scaleXEvents)
        ? (cloned.scaleXEvents as BlockArea["scaleXEvents"])
        : [],
      scaleYEvents: Array.isArray(cloned.scaleYEvents)
        ? (cloned.scaleYEvents as BlockArea["scaleYEvents"])
        : [],
      id,
    };
    areas.push(area);
    helpers.addAffected(state, id);
  }

  const touched = new Set<number>();
  for (const [index, update] of updates.entries()) {
    const path = `blockAreas.update[${index}]`;
    if (!isRecord(update)) {
      state.issues.push(issue("blockArea.update.object.required", path));
      continue;
    }
    const targetIndex = locateBlockAreaIndex(areas, update.id, update.index, path, state);
    if (targetIndex === null) {
      continue;
    }
    if (touched.has(targetIndex)) {
      state.issues.push(issue("object.operation.conflict", path));
      continue;
    }
    touched.add(targetIndex);
    const nextArea = { ...areas[targetIndex] } as unknown as Record<string, unknown>;
    helpers.applyPatch(nextArea, update.patch, ID_BLOCKLIST, `${path}.patch`, state.issues);
    if (!isValidPoint(nextArea.bottomLeft)) {
      state.issues.push(issue("blockArea.point.invalid", `${path}.patch.bottomLeft`));
      continue;
    }
    if (!isValidPoint(nextArea.topRight)) {
      state.issues.push(issue("blockArea.point.invalid", `${path}.patch.topRight`));
      continue;
    }
    if (!isBeat(nextArea.appearTime) || !isBeat(nextArea.disappearTime)) {
      state.issues.push(issue("blockArea.beat.invalid", `${path}.patch`));
      continue;
    }
    if (
      compareBeats(nextArea.appearTime, [0, 0, 1]) < 0 ||
      compareBeats(nextArea.disappearTime, [0, 0, 1]) < 0
    ) {
      state.issues.push(issue("beat.negative", `${path}.patch`));
      continue;
    }
    if (compareBeats(nextArea.disappearTime, nextArea.appearTime) < 0) {
      state.issues.push(issue("blockArea.range.invalid", `${path}.patch`));
      continue;
    }
    areas[targetIndex] = nextArea as unknown as BlockArea;
    if (isChartObjectId(nextArea.id)) {
      helpers.addAffected(state, nextArea.id);
    }
  }

  const deleteIndices: number[] = [];
  for (const [index, target] of deletes.entries()) {
    const path = `blockAreas.delete[${index}]`;
    const targetIndex =
      typeof target === "number"
        ? locateBlockAreaIndex(areas, undefined, target, path, state)
        : locateBlockAreaIndex(areas, target, undefined, path, state);
    if (targetIndex === null) {
      continue;
    }
    if (touched.has(targetIndex)) {
      state.issues.push(issue("object.operation.conflict", path));
      continue;
    }
    touched.add(targetIndex);
    deleteIndices.push(targetIndex);
    const id = (areas[targetIndex] as unknown as Record<string, unknown>).id;
    if (isChartObjectId(id)) {
      helpers.addAffected(state, id);
    }
  }
  for (const targetIndex of deleteIndices.sort((left, right) => right - left)) {
    areas.splice(targetIndex, 1);
  }
}
