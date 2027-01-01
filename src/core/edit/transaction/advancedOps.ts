/* eslint-disable max-lines -- owns root shader, effect, block-area limits/validation/id guards, marker, and curve-note ops. */
/**
 * Applies advanced chart transaction operations: root shader events, effects,
 * noise block areas, timeline markers, and curve-note generation.
 *
 * Separating these collections from `apply.ts` keeps the core note/event/line
 * kernel concise while preserving copy-on-write isolation and preview safety.
 */
import { isBezierPoints } from "../../global/chart/chartValidation.ts";
import {
  markChartObjectCollectionNormalized,
  markChartObjectIdNormalized,
  type Chart,
} from "../../global/chart/chart.ts";
import { isChartObjectId, type ChartObjectId } from "../../global/chart/identity.ts";
import {
  BLOCK_AREA_EVENT_TRACKS,
  type BlockArea,
  type BlockAreaEvent,
  type BlockAreaEventTrackName,
} from "../../global/chart/noise/blockArea.ts";
import {
  mediaElementValidationIssues,
  syncMediaAssetAliases,
  type MediaElement,
} from "../../global/chart/media/mediaElement.ts";
import { blockAreaColor } from "../../global/chart/noise/blockAreaColor.ts";
import { normalizeReadyFlashSeconds } from "../../global/chart/noise/readyFlash.ts";
import { compareBeats, isBeat } from "../../global/chart/timing/beat.ts";
import { isRecord } from "../../utils/guards.ts";
import type {
  TransactionBlockAreaOperations,
  TransactionEffectOperations,
  TransactionIssue,
  TransactionLineTarget,
  TransactionMediaElementOperations,
  TransactionShaderEventOperations,
} from "./contract.ts";
import type { LocatedLine } from "./locations.ts";
import { issue, type MutableTransactionState } from "./mutable.ts";

export { applyCurveNotes, applyMarkers } from "./markerCurveOps.ts";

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
  readonly assertNoteTarget: (
    line: import("../../global/chart/chart.ts").JudgeLine | undefined,
    path: string,
    state: MutableTransactionState,
  ) => boolean;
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
const FORBIDDEN_OWN_KEYS = ["__proto__", "constructor", "prototype"] as const;
const FORBIDDEN_OWN_KEY_SET = new Set<string>(FORBIDDEN_OWN_KEYS);
const BLOCK_AREA_EVENT_TRACK_SET: ReadonlySet<string> = new Set(BLOCK_AREA_EVENT_TRACKS);

/** Hard resource ceilings enforced on `blockAreas` transactions. */
export const BLOCK_AREA_RESOURCE_LIMITS = Object.freeze({
  maxAreas: 512,
  maxIntervalsPerArea: 4_096,
  maxTotalIntervals: 32_768,
  maxEventsPerTrack: 8_192,
  maxEventsPerArea: 16_384,
  maxTotalEvents: 65_536,
  maxInsertsPerTransaction: 256,
  maxOperationsPerTransaction: 20_000,
});

/** Record `blockArea.field.forbidden` for any own prototype-pollution key on `target`. */
function checkForbiddenObjectKeys(
  target: Record<string, unknown>,
  path: string,
  state: MutableTransactionState,
  objectId?: ChartObjectId,
): boolean {
  let found = false;
  for (const key of FORBIDDEN_OWN_KEYS) {
    if (Object.hasOwn(target, key)) {
      state.issues.push(issue("blockArea.field.forbidden", `${path}.${key}`, objectId));
      found = true;
    }
  }
  return found;
}

/** Check own prototype-pollution keys across an area's intervals and five event tracks. */
function checkNestedForbiddenKeys(
  area: Record<string, unknown>,
  path: string,
  state: MutableTransactionState,
  objectId?: ChartObjectId,
): boolean {
  let found = false;
  if (Array.isArray(area.activeIntervals)) {
    for (const [intervalIndex, item] of area.activeIntervals.entries()) {
      if (isRecord(item)) {
        if (
          checkForbiddenObjectKeys(
            item,
            `${path}.activeIntervals[${intervalIndex}]`,
            state,
            objectId,
          )
        ) {
          found = true;
        }
      }
    }
  }
  for (const track of BLOCK_AREA_EVENT_TRACKS) {
    const events = area[track];
    if (!Array.isArray(events)) {
      continue;
    }
    for (const [eventIndex, event] of events.entries()) {
      if (isRecord(event)) {
        if (checkForbiddenObjectKeys(event, `${path}.${track}[${eventIndex}]`, state, objectId)) {
          found = true;
        }
      }
    }
  }
  return found;
}

/** Validate and strip unsupported/forbidden own keys from a block-area update patch. */
function sanitizeBlockAreaPatch(
  patch: Record<string, unknown>,
  path: string,
  state: MutableTransactionState,
  objectId?: ChartObjectId,
): { readonly sanitized: Record<string, unknown>; readonly blocked: boolean } {
  const unsupported = Object.hasOwn(patch, "isSubtract");
  const notesForbidden = Object.hasOwn(patch, "notes");
  if (notesForbidden) {
    state.issues.push(
      issue(
        "blockArea.notes.forbidden",
        `${path}.notes`,
        objectId,
        "Noise areas do not own notes.",
      ),
    );
  }
  if (unsupported) {
    state.issues.push(issue("blockArea.field.unsupported", `${path}.isSubtract`, objectId));
  }
  const forbiddenTop = checkForbiddenObjectKeys(patch, path, state, objectId);
  const forbiddenNested = checkNestedForbiddenKeys(patch, path, state, objectId);
  if (!unsupported && !notesForbidden && !forbiddenTop && !forbiddenNested) {
    return { sanitized: patch, blocked: false };
  }
  const sanitized: Record<string, unknown> = {};
  for (const key of Object.keys(patch)) {
    if (key === "isSubtract" || key === "notes" || FORBIDDEN_OWN_KEY_SET.has(key)) {
      continue;
    }
    if (forbiddenNested && (key === "activeIntervals" || BLOCK_AREA_EVENT_TRACK_SET.has(key))) {
      continue;
    }
    sanitized[key] = patch[key];
  }
  return { sanitized, blocked: true };
}

/** Count transform events across the five tracks of one block area. */
function countAreaEvents(area: Record<string, unknown>): number {
  let total = 0;
  for (const track of BLOCK_AREA_EVENT_TRACKS) {
    const events = area[track];
    if (Array.isArray(events)) {
      total += events.length;
    }
  }
  return total;
}

/** Enforce single-area interval and event ceilings against a block-area record or patch. */
function checkAreaResourceLimits(
  area: Record<string, unknown>,
  path: string,
  state: MutableTransactionState,
  objectId?: ChartObjectId,
): boolean {
  let exceeded = false;
  if (
    Array.isArray(area.activeIntervals) &&
    area.activeIntervals.length > BLOCK_AREA_RESOURCE_LIMITS.maxIntervalsPerArea
  ) {
    state.issues.push(
      issue(
        "blockArea.limit.exceeded",
        `${path}.activeIntervals`,
        objectId,
        `Active intervals per block area cannot exceed ${BLOCK_AREA_RESOURCE_LIMITS.maxIntervalsPerArea}.`,
      ),
    );
    exceeded = true;
  }
  let areaEvents = 0;
  for (const track of BLOCK_AREA_EVENT_TRACKS) {
    const events = area[track];
    if (!Array.isArray(events)) {
      continue;
    }
    areaEvents += events.length;
    if (events.length > BLOCK_AREA_RESOURCE_LIMITS.maxEventsPerTrack) {
      state.issues.push(
        issue(
          "blockArea.limit.exceeded",
          `${path}.${track}`,
          objectId,
          `Events per block area track cannot exceed ${BLOCK_AREA_RESOURCE_LIMITS.maxEventsPerTrack}.`,
        ),
      );
      exceeded = true;
    }
  }
  if (areaEvents > BLOCK_AREA_RESOURCE_LIMITS.maxEventsPerArea) {
    state.issues.push(
      issue(
        "blockArea.limit.exceeded",
        path,
        objectId,
        `Events per block area cannot exceed ${BLOCK_AREA_RESOURCE_LIMITS.maxEventsPerArea}.`,
      ),
    );
    exceeded = true;
  }
  return exceeded;
}

/** Precheck transaction-wide and per-payload ceilings before cloning or scanning payloads. */
function precheckBlockAreaLimits(
  inserts: readonly unknown[],
  updates: readonly unknown[],
  deletes: readonly unknown[],
  state: MutableTransactionState,
): boolean {
  let exceeded = false;
  if (inserts.length > BLOCK_AREA_RESOURCE_LIMITS.maxInsertsPerTransaction) {
    state.issues.push(
      issue(
        "blockArea.limit.exceeded",
        "blockAreas.insert",
        undefined,
        `Block area inserts per transaction cannot exceed ${BLOCK_AREA_RESOURCE_LIMITS.maxInsertsPerTransaction}.`,
      ),
    );
    exceeded = true;
  }
  let operationCount = inserts.length + updates.length + deletes.length;
  for (const [index, entry] of inserts.entries()) {
    if (!isRecord(entry) || !isRecord(entry.area)) {
      continue;
    }
    const area = entry.area as Record<string, unknown>;
    const path = `blockAreas.insert[${index}].area`;
    if (Array.isArray(area.activeIntervals)) {
      operationCount += area.activeIntervals.length;
    }
    operationCount += countAreaEvents(area);
    if (checkAreaResourceLimits(area, path, state)) {
      exceeded = true;
    }
  }
  for (const [index, update] of updates.entries()) {
    if (!isRecord(update) || !isRecord(update.patch)) {
      continue;
    }
    const patch = update.patch as Record<string, unknown>;
    const path = `blockAreas.update[${index}].patch`;
    if (Array.isArray(patch.activeIntervals)) {
      operationCount += patch.activeIntervals.length;
    }
    operationCount += countAreaEvents(patch);
    const objectId = isChartObjectId(update.id) ? update.id : undefined;
    if (checkAreaResourceLimits(patch, path, state, objectId)) {
      exceeded = true;
    }
  }
  if (operationCount > BLOCK_AREA_RESOURCE_LIMITS.maxOperationsPerTransaction) {
    state.issues.push(
      issue(
        "blockArea.limit.exceeded",
        "blockAreas",
        undefined,
        `Block area operations per transaction cannot exceed ${BLOCK_AREA_RESOURCE_LIMITS.maxOperationsPerTransaction}.`,
      ),
    );
    exceeded = true;
  }
  return exceeded;
}

/** Enforce post-commit area, total-interval, and total-event ceilings across the chart. */
function checkTotalBlockAreaLimits(
  areas: readonly BlockArea[],
  state: MutableTransactionState,
): boolean {
  let exceeded = false;
  if (areas.length > BLOCK_AREA_RESOURCE_LIMITS.maxAreas) {
    state.issues.push(
      issue(
        "blockArea.limit.exceeded",
        "blockAreas",
        undefined,
        `Total block areas cannot exceed ${BLOCK_AREA_RESOURCE_LIMITS.maxAreas}.`,
      ),
    );
    exceeded = true;
  }
  let totalIntervals = 0;
  let totalEvents = 0;
  for (const area of areas) {
    if (!isRecord(area)) {
      continue;
    }
    if (Array.isArray(area.activeIntervals)) {
      totalIntervals += area.activeIntervals.length;
    }
    totalEvents += countAreaEvents(area as unknown as Record<string, unknown>);
  }
  if (totalIntervals > BLOCK_AREA_RESOURCE_LIMITS.maxTotalIntervals) {
    state.issues.push(
      issue(
        "blockArea.limit.exceeded",
        "blockAreas",
        undefined,
        `Total block area active intervals cannot exceed ${BLOCK_AREA_RESOURCE_LIMITS.maxTotalIntervals}.`,
      ),
    );
    exceeded = true;
  }
  if (totalEvents > BLOCK_AREA_RESOURCE_LIMITS.maxTotalEvents) {
    state.issues.push(
      issue(
        "blockArea.limit.exceeded",
        "blockAreas",
        undefined,
        `Total block area events cannot exceed ${BLOCK_AREA_RESOURCE_LIMITS.maxTotalEvents}.`,
      ),
    );
    exceeded = true;
  }
  return exceeded;
}

/** Normalize ready-flash lead durations in a cloned `activeIntervals` list. */
function normalizeActiveIntervalsInPlace(intervals: unknown): BlockArea["activeIntervals"] {
  if (!Array.isArray(intervals)) {
    return [];
  }
  for (const item of intervals) {
    if (isRecord(item) && typeof item.readyFlash === "number") {
      item.readyFlash = normalizeReadyFlashSeconds(item.readyFlash);
    }
  }
  return intervals as BlockArea["activeIntervals"];
}

/** Detach and normalize an updated area's `activeIntervals` without mutating inputs. */
function cloneAndNormalizeUpdatedIntervals(
  current: unknown,
  rawPatchIntervals: unknown,
): BlockArea["activeIntervals"] {
  if (!Array.isArray(current)) {
    return [];
  }
  const cloned =
    current === rawPatchIntervals
      ? current.map((item) => (isRecord(item) ? structuredClone(item) : item))
      : current;
  return normalizeActiveIntervalsInPlace(cloned);
}

/** Assign and validate ids across the five event tracks of a newly inserted area. */
function normalizeInsertedBlockArea(
  cloned: Record<string, unknown>,
  id: ChartObjectId,
  candidateId: unknown,
  path: string,
  state: MutableTransactionState,
  helpers: AdvancedTransactionHelpers,
): (BlockArea & { id: ChartObjectId }) | null {
  const beforeIssues = state.issues.length;
  const activeIntervals = normalizeActiveIntervalsInPlace(cloned.activeIntervals);
  const normalizedTracks: Record<BlockAreaEventTrackName, BlockAreaEvent[]> = {
    moveXEvents: [],
    moveYEvents: [],
    rotateEvents: [],
    scaleXEvents: [],
    scaleYEvents: [],
  };
  for (const track of BLOCK_AREA_EVENT_TRACKS) {
    const rawTrack = cloned[track];
    const trackEvents = Array.isArray(rawTrack) ? (rawTrack as BlockAreaEvent[]) : [];
    let trackValid = true;
    for (const [eventIndex, event] of trackEvents.entries()) {
      if (!isRecord(event)) {
        trackValid = false;
        continue;
      }
      const hadId = event.id !== undefined;
      const eventId = helpers.nextId(state, event.id, `${path}.${track}[${eventIndex}].id`);
      if (!eventId) {
        trackValid = false;
        continue;
      }
      event.id = eventId;
      if (!hadId) {
        markChartObjectIdNormalized(event);
      }
    }
    if (trackValid) {
      markChartObjectCollectionNormalized(trackEvents);
    }
    normalizedTracks[track] = trackEvents;
  }
  if (state.issues.length > beforeIssues) {
    return null;
  }
  const area: BlockArea & { id: ChartObjectId } = {
    ...(cloned as unknown as BlockArea),
    activeIntervals,
    ...normalizedTracks,
    id,
  };
  if (candidateId === undefined) {
    markChartObjectIdNormalized(area);
  }
  return area;
}

/** Collect valid chart object ids carried across one area's five event tracks. */
function collectAreaEventIds(
  area: Record<string, unknown>,
  tracks: readonly BlockAreaEventTrackName[],
): Set<ChartObjectId> {
  const ids = new Set<ChartObjectId>();
  for (const track of tracks) {
    const events = area[track];
    if (!Array.isArray(events)) {
      continue;
    }
    for (const event of events) {
      if (isRecord(event) && isChartObjectId(event.id)) {
        ids.add(event.id);
      }
    }
  }
  return ids;
}

/** Clone patched event tracks and validate/assign unique event ids for one updated area. */
function normalizeUpdatedBlockAreaTracks(
  currentArea: Record<string, unknown>,
  nextArea: Record<string, unknown>,
  patch: Record<string, unknown>,
  path: string,
  state: MutableTransactionState,
  helpers: AdvancedTransactionHelpers,
  objectId?: ChartObjectId,
): boolean {
  const patchedTracks = BLOCK_AREA_EVENT_TRACKS.filter((track) => Object.hasOwn(patch, track));
  if (patchedTracks.length === 0) {
    return true;
  }
  const unpatchedTracks = BLOCK_AREA_EVENT_TRACKS.filter((track) => !Object.hasOwn(patch, track));
  const currentOwnedIds = collectAreaEventIds(currentArea, BLOCK_AREA_EVENT_TRACKS);
  const retainedUnpatchedIds = collectAreaEventIds(nextArea, unpatchedTracks);
  const seenInPatchedTracks = new Set<ChartObjectId>();
  const beforeIssues = state.issues.length;

  for (const track of patchedTracks) {
    const currentTrack = nextArea[track];
    if (!Array.isArray(currentTrack)) {
      continue;
    }
    const rawPatchTrack = patch[track];
    const trackEvents =
      currentTrack === rawPatchTrack
        ? currentTrack.map((event) => (isRecord(event) ? structuredClone(event) : event))
        : currentTrack;
    let trackValid = true;
    for (const [eventIndex, event] of trackEvents.entries()) {
      if (!isRecord(event)) {
        trackValid = false;
        continue;
      }
      const eventPath = `${path}.${track}[${eventIndex}].id`;
      const rawId = event.id;
      if (rawId === undefined) {
        const generated = helpers.nextId(state, undefined, eventPath);
        if (!generated) {
          trackValid = false;
          continue;
        }
        event.id = generated;
        seenInPatchedTracks.add(generated);
        markChartObjectIdNormalized(event);
        continue;
      }
      if (!isChartObjectId(rawId)) {
        helpers.nextId(state, rawId, eventPath);
        trackValid = false;
        continue;
      }
      if (seenInPatchedTracks.has(rawId) || retainedUnpatchedIds.has(rawId)) {
        state.issues.push(issue("object.id.duplicate", eventPath, rawId));
        trackValid = false;
        continue;
      }
      if (rawId === objectId) {
        state.issues.push(issue("object.id.duplicate", eventPath, rawId));
        trackValid = false;
        continue;
      }
      if (currentOwnedIds.has(rawId)) {
        seenInPatchedTracks.add(rawId);
        continue;
      }
      const accepted = helpers.nextId(state, rawId, eventPath);
      if (!accepted) {
        trackValid = false;
        continue;
      }
      event.id = accepted;
      seenInPatchedTracks.add(accepted);
    }
    if (trackValid) {
      markChartObjectCollectionNormalized(trackEvents);
    }
    nextArea[track] = trackEvents;
  }
  return state.issues.length === beforeIssues;
}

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

/** True when a value is a finite JavaScript number. */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Validate a 2D RPE coordinate point. */
function isValidPoint(value: unknown): value is { x: number; y: number } {
  return isRecord(value) && isFiniteNumber(value.x) && isFiniteNumber(value.y);
}

/** Validate a beat pair and record invalid, negative, or reversed endpoints without stopping early. */
function validateBeatSpan(
  startTime: unknown,
  endTime: unknown,
  startPath: string,
  endPath: string,
  rangePath: string,
  beatIssueCode: string,
  rangeIssueCode: string,
  state: MutableTransactionState,
  objectId?: ChartObjectId,
): void {
  const startValid = isBeat(startTime);
  if (!startValid) {
    state.issues.push(issue(beatIssueCode, startPath, objectId));
  } else if (compareBeats(startTime, [0, 0, 1]) < 0) {
    state.issues.push(issue("beat.negative", startPath, objectId));
  }
  const endValid = isBeat(endTime);
  if (!endValid) {
    state.issues.push(issue(beatIssueCode, endPath, objectId));
  } else if (compareBeats(endTime, [0, 0, 1]) < 0) {
    state.issues.push(issue("beat.negative", endPath, objectId));
  }
  if (startValid && endValid && compareBeats(endTime, startTime) < 0) {
    state.issues.push(issue(rangeIssueCode, rangePath, objectId));
  }
}

/** Validate all known `BlockArea` fields, collecting every issue for insert and update paths. */
function validateBlockAreaFields(
  area: Record<string, unknown>,
  path: string,
  state: MutableTransactionState,
  objectId?: ChartObjectId,
  options?: { readonly skipTopUnsupportedCheck?: boolean; readonly skipForbiddenCheck?: boolean },
): boolean {
  const beforeIssues = state.issues.length;
  if (!options?.skipTopUnsupportedCheck && Object.hasOwn(area, "isSubtract")) {
    state.issues.push(issue("blockArea.field.unsupported", `${path}.isSubtract`, objectId));
  }
  if (Object.hasOwn(area, "notes")) {
    state.issues.push(
      issue(
        "blockArea.notes.forbidden",
        `${path}.notes`,
        objectId,
        "Noise areas do not own notes.",
      ),
    );
  }
  if (!options?.skipForbiddenCheck) {
    checkForbiddenObjectKeys(area, path, state, objectId);
  }
  if (!isValidPoint(area.bottomLeft)) {
    state.issues.push(issue("blockArea.point.invalid", `${path}.bottomLeft`, objectId));
  }
  if (!isValidPoint(area.topRight)) {
    state.issues.push(issue("blockArea.point.invalid", `${path}.topRight`, objectId));
  }
  validateBeatSpan(
    area.appearTime,
    area.disappearTime,
    `${path}.appearTime`,
    `${path}.disappearTime`,
    path,
    "blockArea.beat.invalid",
    "blockArea.range.invalid",
    state,
    objectId,
  );
  if (area.Name !== undefined && typeof area.Name !== "string") {
    state.issues.push(issue("blockArea.name.invalid", `${path}.Name`, objectId));
  }
  if (area.isInvert !== undefined && typeof area.isInvert !== "boolean") {
    state.issues.push(issue("blockArea.isInvert.invalid", `${path}.isInvert`, objectId));
  }
  if (area.color !== undefined && area.color !== null && blockAreaColor(area.color) === null) {
    state.issues.push(issue("blockArea.color.invalid", `${path}.color`, objectId));
  }
  if (area.activeIntervals !== undefined) {
    const intervalsPath = `${path}.activeIntervals`;
    if (!Array.isArray(area.activeIntervals)) {
      state.issues.push(issue("blockArea.intervals.invalid", intervalsPath, objectId));
    } else {
      for (const [intervalIndex, item] of area.activeIntervals.entries()) {
        const intervalPath = `${intervalsPath}[${intervalIndex}]`;
        if (!isRecord(item)) {
          state.issues.push(issue("blockArea.intervals.invalid", intervalPath, objectId));
          continue;
        }
        if (!options?.skipForbiddenCheck) {
          checkForbiddenObjectKeys(item, intervalPath, state, objectId);
        }
        validateBeatSpan(
          item.startTime,
          item.endTime,
          `${intervalPath}.startTime`,
          `${intervalPath}.endTime`,
          intervalPath,
          "blockArea.interval.beat.invalid",
          "blockArea.interval.range.invalid",
          state,
          objectId,
        );
        if (
          item.readyFlash !== undefined &&
          typeof item.readyFlash !== "boolean" &&
          (!isFiniteNumber(item.readyFlash) || item.readyFlash < 0)
        ) {
          state.issues.push(
            issue("blockArea.interval.readyFlash.invalid", `${intervalPath}.readyFlash`, objectId),
          );
        }
      }
    }
  }
  for (const track of BLOCK_AREA_EVENT_TRACKS) {
    const trackValue = area[track];
    if (trackValue === undefined) {
      continue;
    }
    const trackPath = `${path}.${track}`;
    if (!Array.isArray(trackValue)) {
      state.issues.push(issue("blockArea.track.invalid", trackPath, objectId));
      continue;
    }
    for (const [eventIndex, event] of trackValue.entries()) {
      const eventPath = `${trackPath}[${eventIndex}]`;
      if (!isRecord(event)) {
        state.issues.push(issue("blockArea.track.invalid", eventPath, objectId));
        continue;
      }
      if (!options?.skipForbiddenCheck) {
        checkForbiddenObjectKeys(event, eventPath, state, objectId);
      }
      validateBeatSpan(
        event.startTime,
        event.endTime,
        `${eventPath}.startTime`,
        `${eventPath}.endTime`,
        eventPath,
        "blockArea.event.beat.invalid",
        "blockArea.event.range.invalid",
        state,
        objectId,
      );
      if (!isFiniteNumber(event.start)) {
        state.issues.push(issue("blockArea.event.value.invalid", `${eventPath}.start`, objectId));
      }
      if (!isFiniteNumber(event.end)) {
        state.issues.push(issue("blockArea.event.value.invalid", `${eventPath}.end`, objectId));
      }
      if (event.easingType !== undefined && !Number.isInteger(event.easingType)) {
        state.issues.push(
          issue("blockArea.event.easing.invalid", `${eventPath}.easingType`, objectId),
        );
      }
      if (event.easingLeft !== undefined && !isFiniteNumber(event.easingLeft)) {
        state.issues.push(
          issue("blockArea.event.easing.invalid", `${eventPath}.easingLeft`, objectId),
        );
      }
      if (event.easingRight !== undefined && !isFiniteNumber(event.easingRight)) {
        state.issues.push(
          issue("blockArea.event.easing.invalid", `${eventPath}.easingRight`, objectId),
        );
      }
      if (event.bezierPoints !== undefined && !isBezierPoints(event.bezierPoints)) {
        state.issues.push(
          issue("blockArea.event.bezier.invalid", `${eventPath}.bezierPoints`, objectId),
        );
      }
      if (event.anchor !== undefined && !isValidPoint(event.anchor)) {
        state.issues.push(issue("blockArea.event.anchor.invalid", `${eventPath}.anchor`, objectId));
      }
      if (event.transformStart !== undefined && !isFiniteNumber(event.transformStart)) {
        state.issues.push(
          issue("blockArea.event.transform.invalid", `${eventPath}.transformStart`, objectId),
        );
      }
      if (event.transformEnd !== undefined && !isFiniteNumber(event.transformEnd)) {
        state.issues.push(
          issue("blockArea.event.transform.invalid", `${eventPath}.transformEnd`, objectId),
        );
      }
      if (event.transformStep !== undefined && typeof event.transformStep !== "boolean") {
        state.issues.push(
          issue("blockArea.event.transformStep.invalid", `${eventPath}.transformStep`, objectId),
        );
      }
    }
  }
  return state.issues.length === beforeIssues;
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

/** Record all structural failures returned by the pure media-element validator. */
function validateMediaElement(
  value: unknown,
  path: string,
  state: MutableTransactionState,
  objectId?: ChartObjectId,
): boolean {
  const failures = mediaElementValidationIssues(value, path);
  for (const failure of failures) {
    state.issues.push(issue(failure.code, failure.path, objectId, failure.message));
  }
  return failures.length === 0;
}

/** Resolve one media element by stable id, or report a deterministic issue. */
function locateMediaElementIndex(
  elements: readonly MediaElement[],
  id: unknown,
  path: string,
  state: MutableTransactionState,
): number | null {
  if (!isChartObjectId(id)) {
    state.issues.push(issue("object.id.invalid", `${path}.id`));
    return null;
  }
  const index = elements.findIndex((element) => isRecord(element) && element.id === id);
  if (index < 0) {
    state.issues.push(issue("mediaElement.id.notFound", `${path}.id`, id));
    return null;
  }
  return index;
}

/** Apply insert, update, and delete operations to `chart.mediaElementList`. */
export function applyMediaElements(
  state: MutableTransactionState,
  raw: TransactionMediaElementOperations,
  helpers: AdvancedTransactionHelpers,
): void {
  if (!isRecord(raw)) {
    state.issues.push(issue("mediaElements.object.required", "mediaElements"));
    return;
  }
  const inserts = helpers.readArray(raw.insert, "mediaElements.insert", state);
  const updates = helpers.readArray(raw.update, "mediaElements.update", state);
  const deletes = helpers.readArray(raw.delete, "mediaElements.delete", state);
  if (!inserts.length && !updates.length && !deletes.length) {
    return;
  }

  let elements: MediaElement[] | null = null;
  const readElements = (): readonly MediaElement[] =>
    elements ?? state.chart.mediaElementList ?? [];
  const mutableElements = (): MediaElement[] => {
    if (!elements) {
      elements = [...(state.chart.mediaElementList ?? [])];
      state.chart.mediaElementList = elements;
    }
    return elements;
  };

  for (const [index, entry] of inserts.entries()) {
    const path = `mediaElements.insert[${index}]`;
    if (!isRecord(entry) || !isRecord(entry.mediaElement)) {
      state.issues.push(issue("mediaElement.insert.object.required", path));
      continue;
    }
    let candidate: Record<string, unknown>;
    try {
      candidate = structuredClone(entry.mediaElement) as Record<string, unknown>;
    } catch (error) {
      state.issues.push(issue("mediaElement.insert.uncloneable", path, undefined, String(error)));
      continue;
    }
    const id = helpers.nextId(state, candidate.id, `${path}.mediaElement.id`);
    if (!id) {
      continue;
    }
    candidate.id = id;
    if (!validateMediaElement(candidate, `${path}.mediaElement`, state, id)) {
      continue;
    }
    if (entry.mediaElement.id === undefined) {
      markChartObjectIdNormalized(candidate);
    }
    mutableElements().push(candidate as MediaElement);
    markChartObjectCollectionNormalized(mutableElements());
    helpers.addAffected(state, id);
  }

  const touched = new Set<ChartObjectId>();
  for (const [index, update] of updates.entries()) {
    const path = `mediaElements.update[${index}]`;
    if (!isRecord(update)) {
      state.issues.push(issue("mediaElement.update.object.required", path));
      continue;
    }
    const id = update.id;
    if (!isChartObjectId(id)) {
      state.issues.push(issue("object.id.invalid", `${path}.id`));
      continue;
    }
    if (touched.has(id)) {
      state.issues.push(issue("object.operation.conflict", `${path}.id`, id));
      continue;
    }
    touched.add(id);
    const targetIndex = locateMediaElementIndex(readElements(), id, path, state);
    if (targetIndex === null) {
      continue;
    }
    if (!isRecord(update.patch)) {
      state.issues.push(issue("patch.object.required", `${path}.patch`, id));
      continue;
    }
    if (Object.hasOwn(update.patch, "notes")) {
      state.issues.push(issue("mediaElement.notes.forbidden", `${path}.patch.notes`, id));
      continue;
    }
    const current = readElements()[targetIndex];
    const next = structuredClone(current) as Record<string, unknown>;
    const beforeIssues = state.issues.length;
    helpers.applyPatch(
      next,
      syncMediaAssetAliases(current, update.patch),
      ID_BLOCKLIST,
      `${path}.patch`,
      state.issues,
    );
    if (
      state.issues.length !== beforeIssues ||
      !validateMediaElement(next, `${path}.patch`, state, id)
    ) {
      continue;
    }
    mutableElements()[targetIndex] = next as MediaElement;
    helpers.addAffected(state, id);
  }

  for (const [index, target] of deletes.entries()) {
    const path = `mediaElements.delete[${index}]`;
    const targetIndex = locateMediaElementIndex(readElements(), target, path, state);
    if (targetIndex === null) {
      continue;
    }
    const id = readElements()[targetIndex]?.id;
    if (!isChartObjectId(id)) {
      state.issues.push(issue("mediaElement.id.invalid", path));
      continue;
    }
    if (touched.has(id)) {
      state.issues.push(issue("object.operation.conflict", path, id));
      continue;
    }
    touched.add(id);
    mutableElements().splice(targetIndex, 1);
    helpers.addAffected(state, id);
  }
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
  if (precheckBlockAreaLimits(inserts, updates, deletes, state)) {
    return;
  }
  const hadBlockAreaList = Object.hasOwn(state.chart, "blockAreaList");
  const originalAreas = state.chart.blockAreaList;
  const originalAffectedLength = state.affected.length;
  const restoreBlockAreaList = (): void => {
    if (hadBlockAreaList) {
      state.chart.blockAreaList = originalAreas;
    } else {
      delete state.chart.blockAreaList;
    }
    if (state.affectedSet) {
      for (let index = originalAffectedLength; index < state.affected.length; index += 1) {
        state.affectedSet.delete(state.affected[index]);
      }
    }
    state.affected.length = originalAffectedLength;
  };
  let areas: BlockArea[] | null = null;
  const readAreas = (): readonly BlockArea[] => areas ?? state.chart.blockAreaList ?? [];
  const mutableAreas = (): BlockArea[] => {
    if (!areas) {
      areas = [...(state.chart.blockAreaList ?? [])];
      state.chart.blockAreaList = areas;
    }
    return areas;
  };

  for (const [index, entry] of inserts.entries()) {
    const path = `blockAreas.insert[${index}]`;
    if (!isRecord(entry) || !isRecord(entry.area)) {
      state.issues.push(issue("blockArea.insert.object.required", path));
      continue;
    }
    const candidate = entry.area as Record<string, unknown>;
    if (!validateBlockAreaFields(candidate, `${path}.area`, state)) {
      continue;
    }
    const cloned = structuredClone(candidate);
    const id = helpers.nextId(state, cloned.id, `${path}.area.id`);
    if (!id) {
      continue;
    }
    const area = normalizeInsertedBlockArea(
      cloned,
      id,
      candidate.id,
      `${path}.area`,
      state,
      helpers,
    );
    if (!area) {
      continue;
    }
    mutableAreas().push(area);
    helpers.addAffected(state, id);
  }

  const touched = new Set<number>();
  for (const [index, update] of updates.entries()) {
    const path = `blockAreas.update[${index}]`;
    if (!isRecord(update)) {
      state.issues.push(issue("blockArea.update.object.required", path));
      continue;
    }
    const currentAreas = readAreas();
    const targetIndex = locateBlockAreaIndex(currentAreas, update.id, update.index, path, state);
    if (targetIndex === null) {
      continue;
    }
    if (touched.has(targetIndex)) {
      state.issues.push(issue("object.operation.conflict", path));
      continue;
    }
    touched.add(targetIndex);
    const currentArea = currentAreas[targetIndex] as unknown as Record<string, unknown>;
    const nextArea = { ...currentArea };
    const objectId = isChartObjectId(nextArea.id) ? nextArea.id : undefined;
    const beforePatchIssues = state.issues.length;
    let patchForApply: unknown = update.patch;
    let patchRecord: Record<string, unknown> | null = null;
    if (isRecord(update.patch)) {
      patchRecord = update.patch;
      patchForApply = sanitizeBlockAreaPatch(
        update.patch,
        `${path}.patch`,
        state,
        objectId,
      ).sanitized;
    }
    helpers.applyPatch(nextArea, patchForApply, ID_BLOCKLIST, `${path}.patch`, state.issues);
    const fieldsValid = validateBlockAreaFields(nextArea, `${path}.patch`, state, objectId, {
      skipTopUnsupportedCheck: true,
      skipForbiddenCheck: true,
    });
    const limitsExceeded = checkAreaResourceLimits(nextArea, `${path}.patch`, state, objectId);
    if (!fieldsValid || limitsExceeded || state.issues.length > beforePatchIssues) {
      continue;
    }
    if (patchRecord && Object.hasOwn(patchRecord, "activeIntervals")) {
      nextArea.activeIntervals = cloneAndNormalizeUpdatedIntervals(
        nextArea.activeIntervals,
        patchRecord.activeIntervals,
      );
    }
    if (
      patchRecord &&
      !normalizeUpdatedBlockAreaTracks(
        currentArea,
        nextArea,
        patchRecord,
        `${path}.patch`,
        state,
        helpers,
        objectId,
      )
    ) {
      continue;
    }
    mutableAreas()[targetIndex] = nextArea as unknown as BlockArea;
    if (objectId) {
      helpers.addAffected(state, objectId);
    }
  }

  const deleteIndices: number[] = [];
  for (const [index, target] of deletes.entries()) {
    const path = `blockAreas.delete[${index}]`;
    const currentAreas = readAreas();
    const targetIndex =
      typeof target === "number"
        ? locateBlockAreaIndex(currentAreas, undefined, target, path, state)
        : locateBlockAreaIndex(currentAreas, target, undefined, path, state);
    if (targetIndex === null) {
      continue;
    }
    if (touched.has(targetIndex)) {
      state.issues.push(issue("object.operation.conflict", path));
      continue;
    }
    touched.add(targetIndex);
    deleteIndices.push(targetIndex);
    const id = (currentAreas[targetIndex] as unknown as Record<string, unknown>).id;
    if (isChartObjectId(id)) {
      helpers.addAffected(state, id);
    }
  }
  if (deleteIndices.length > 0) {
    const targetAreas = mutableAreas();
    for (const targetIndex of deleteIndices.sort((left, right) => right - left)) {
      targetAreas.splice(targetIndex, 1);
    }
  }
  if (checkTotalBlockAreaLimits(readAreas(), state)) {
    restoreBlockAreaList();
  }
}
