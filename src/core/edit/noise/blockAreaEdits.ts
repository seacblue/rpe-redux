/**
 * Atomic, single-undo editing helpers for native `chart.blockAreaList` noise areas.
 *
 * Every mutation clones only the touched chart path, validates inputs before
 * committing through `session.commitChart`, preserves unknown extension fields
 * and transform metadata (`anchor`, `transform*`, `color`, `isInvert`,
 * `readyFlash`, and interval extras), and never mutates the previous chart.
 */
import {
  type BlockArea,
  type BlockAreaEvent,
  type BlockAreaInterval,
  type BlockAreaPoint,
} from "../../global/chart/noise/blockArea.ts";
import { blockAreaColor } from "../../global/chart/noise/blockAreaColor.ts";
import {
  createDefaultBlockArea,
  duplicateBlockArea as duplicateBlockAreaValue,
} from "../../global/chart/noise/blockAreaFactory.ts";
import { compareBeats, isDenseBeat, type Beat } from "../../global/chart/timing/beat.ts";
import { isRecord } from "../../utils/guards.ts";
import type { EditorSession } from "../session/session.ts";
import {
  blockAreaSelectionKey,
  resolveBlockAreaIndex,
  selectBlockArea,
  selectedBlockAreaId,
} from "./blockAreaSelection.ts";
import {
  areaHistoryMetadata,
  commitAreaReplacement,
  failBlockAreaMutation,
  locateBlockArea,
  parseNonNegativeBeat,
  validateAndCloneInterval,
  type BlockAreaEditLabelOptions,
  type BlockAreaMutationResult,
  type BlockAreaTarget,
} from "./blockAreaIntervalEdits.ts";

export {
  addActiveInterval,
  duplicateActiveInterval,
  removeActiveInterval,
  repeatActiveInterval,
  updateActiveInterval,
  type ActiveIntervalPatch,
  type AddActiveIntervalOptions,
  type BlockAreaEditLabelOptions,
  type BlockAreaMutationResult,
  type BlockAreaTarget,
  type DuplicateActiveIntervalOptions,
  type RepeatActiveIntervalInput,
} from "./blockAreaIntervalEdits.ts";

/** Options accepted by {@link createBlockArea}. */
export interface CreateBlockAreaOptions {
  readonly name?: string;
  readonly color?: unknown;
  readonly isInvert?: boolean;
  readonly appearTime?: Beat;
  readonly disappearTime?: Beat;
  readonly bottomLeft?: BlockAreaPoint;
  readonly topRight?: BlockAreaPoint;
  readonly activeIntervals?: readonly BlockAreaInterval[];
  readonly label?: string;
  readonly select?: boolean;
  /** Redux-owned folder index for the created area. */
  readonly group?: number;
}

/** Editable top-level properties patched by {@link updateBlockAreaProps}. */
export interface BlockAreaPropsPatch {
  readonly Name?: string;
  readonly color?: unknown;
  readonly isInvert?: boolean;
  readonly appearTime?: Beat;
  readonly disappearTime?: Beat;
  readonly bottomLeft?: BlockAreaPoint;
  readonly topRight?: BlockAreaPoint;
}

/** Options accepted by {@link duplicateBlockArea}. */
export interface DuplicateBlockAreaOptions {
  readonly label?: string;
  readonly select?: boolean;
}

/** True when `value` is a finite 2D point object. */
function isValidPoint(value: unknown): value is BlockAreaPoint {
  return (
    isRecord(value) &&
    typeof value.x === "number" &&
    Number.isFinite(value.x) &&
    typeof value.y === "number" &&
    Number.isFinite(value.y)
  );
}

/** True when `value` represents an explicit request to clear custom area colour. */
function isColorClearValue(value: unknown): boolean {
  return value === null || value === undefined || value === "";
}

/**
 * Append a new default native noise area to `chart.blockAreaList` in one undo step.
 *
 * Selects the created area unless `options.select` is explicitly `false`.
 */
export function createBlockArea(
  session: EditorSession,
  options: CreateBlockAreaOptions = {},
): BlockAreaMutationResult {
  if (Object.hasOwn(options, "notes")) {
    return failBlockAreaMutation("notes_forbidden");
  }
  let color: unknown = undefined;
  if (Object.hasOwn(options, "color") && !isColorClearValue(options.color)) {
    if (blockAreaColor(options.color) === null) {
      return failBlockAreaMutation("invalid_color");
    }
    color = options.color;
  }
  if (options.bottomLeft !== undefined && !isValidPoint(options.bottomLeft)) {
    return failBlockAreaMutation("invalid_point");
  }
  if (options.topRight !== undefined && !isValidPoint(options.topRight)) {
    return failBlockAreaMutation("invalid_point");
  }

  let appearTime: Beat | undefined;
  if (options.appearTime !== undefined) {
    const parsed = parseNonNegativeBeat(options.appearTime);
    if (!parsed) {
      return failBlockAreaMutation("invalid_beat");
    }
    appearTime = parsed;
  }

  let disappearTime: Beat | undefined;
  if (options.disappearTime !== undefined) {
    const parsed = parseNonNegativeBeat(options.disappearTime);
    if (!parsed) {
      return failBlockAreaMutation("invalid_beat");
    }
    disappearTime = parsed;
  }
  if (appearTime && disappearTime && compareBeats(disappearTime, appearTime) < 0) {
    return failBlockAreaMutation("invalid_time_range");
  }

  let activeIntervals: BlockAreaInterval[] | undefined;
  if (options.activeIntervals !== undefined) {
    if (!Array.isArray(options.activeIntervals)) {
      return failBlockAreaMutation("invalid_interval");
    }
    activeIntervals = [];
    for (const entry of options.activeIntervals) {
      const checked = validateAndCloneInterval(entry);
      if (!checked.ok) {
        return failBlockAreaMutation(checked.error);
      }
      activeIntervals.push(checked.interval);
    }
  }

  const area = createDefaultBlockArea({
    name: options.name,
    color,
    isInvert: options.isInvert,
    appearTime,
    disappearTime,
    bottomLeft: options.bottomLeft
      ? { x: options.bottomLeft.x, y: options.bottomLeft.y }
      : undefined,
    topRight: options.topRight ? { x: options.topRight.x, y: options.topRight.y } : undefined,
    activeIntervals,
  });
  if (Number.isInteger(options.group) && (options.group as number) >= 0) {
    area.Group = options.group;
  }

  const existing = session.chart.blockAreaList ?? [];
  const nextIndex = existing.length;
  const committed = session.commitChart(
    options.label ?? "Create noise area",
    { ...session.chart, blockAreaList: [...existing, area] },
    session.selectionState(),
    areaHistoryMetadata(area),
  );
  if (!committed) {
    return failBlockAreaMutation("commit_rejected");
  }
  if (options.select !== false) {
    selectBlockArea(blockAreaSelectionKey(area, nextIndex));
  }
  return { ok: true, index: nextIndex, id: area.id ?? null, area };
}

/**
 * Deep-clone the targeted noise area immediately after itself in one undo step.
 *
 * Preserves unknown fields and all five transform event tracks while assigning
 * fresh object IDs to the area and its events. Selects the duplicate unless
 * `options.select` is explicitly `false`.
 */
export function duplicateBlockArea(
  session: EditorSession,
  target: BlockAreaTarget,
  options: DuplicateBlockAreaOptions = {},
): BlockAreaMutationResult {
  const located = locateBlockArea(session, target);
  if (!located) {
    return failBlockAreaMutation("not_found");
  }
  const copy = duplicateBlockAreaValue(located.area);
  const nextIndex = located.index + 1;
  const nextAreas = [...located.areas.slice(0, nextIndex), copy, ...located.areas.slice(nextIndex)];
  const committed = session.commitChart(
    options.label ?? "Duplicate noise area",
    { ...session.chart, blockAreaList: nextAreas },
    session.selectionState(),
    areaHistoryMetadata(copy),
  );
  if (!committed) {
    return failBlockAreaMutation("commit_rejected", located.index, located.area.id ?? null);
  }
  if (options.select !== false) {
    selectBlockArea(blockAreaSelectionKey(copy, nextIndex));
  }
  return { ok: true, index: nextIndex, id: copy.id ?? null, area: copy };
}

/**
 * Remove the targeted noise area from `chart.blockAreaList` in one undo step.
 *
 * If the removed area was selected, selection moves to an adjacent remaining
 * area or clears to `null` when the list becomes empty.
 */
export function deleteBlockArea(
  session: EditorSession,
  target: BlockAreaTarget,
  options: BlockAreaEditLabelOptions = {},
): boolean {
  const located = locateBlockArea(session, target);
  if (!located) {
    return false;
  }
  const currentKey = selectedBlockAreaId.get();
  const removedKey = blockAreaSelectionKey(located.area, located.index);
  const previousSelectedIndex =
    currentKey !== null ? resolveBlockAreaIndex(session.chart, currentKey) : -1;
  const wasSelected =
    currentKey !== null && (currentKey === removedKey || previousSelectedIndex === located.index);

  const nextAreas = located.areas.filter((_, idx) => idx !== located.index);
  const committed = session.commitChart(
    options.label ?? "Delete noise area",
    { ...session.chart, blockAreaList: nextAreas },
    session.selectionState(),
    areaHistoryMetadata(located.area),
  );
  if (!committed) {
    return false;
  }
  if (wasSelected) {
    if (nextAreas.length === 0) {
      selectBlockArea(null);
    } else {
      const fallbackIndex = Math.min(located.index, nextAreas.length - 1);
      selectBlockArea(blockAreaSelectionKey(nextAreas[fallbackIndex], fallbackIndex));
    }
  } else if (previousSelectedIndex > located.index) {
    const shiftedIndex = previousSelectedIndex - 1;
    if (shiftedIndex >= 0 && shiftedIndex < nextAreas.length) {
      selectBlockArea(blockAreaSelectionKey(nextAreas[shiftedIndex], shiftedIndex));
    }
  }
  return true;
}

/**
 * Patch top-level properties of one noise area in a single undo step.
 *
 * Passing `color: null`, `color: undefined`, or `color: ""` deletes the custom
 * colour field so preview falls back to the default tint. Unknown top-level
 * fields, transform event tracks (including `anchor` and `transform*`), and
 * `activeIntervals` are preserved verbatim.
 */
export function updateBlockAreaProps(
  session: EditorSession,
  target: BlockAreaTarget,
  patch: BlockAreaPropsPatch,
  options: BlockAreaEditLabelOptions = {},
): BlockAreaMutationResult {
  const located = locateBlockArea(session, target);
  if (!located) {
    return failBlockAreaMutation("not_found");
  }
  const areaId = located.area.id ?? null;
  if (Object.hasOwn(patch, "notes")) {
    return failBlockAreaMutation("notes_forbidden", located.index, areaId);
  }
  const next: BlockArea = { ...located.area };

  if (Object.hasOwn(patch, "Name") && patch.Name !== undefined) {
    if (typeof patch.Name !== "string") {
      return failBlockAreaMutation("invalid_name", located.index, areaId);
    }
    next.Name = patch.Name;
  }
  if (Object.hasOwn(patch, "isInvert") && patch.isInvert !== undefined) {
    next.isInvert = Boolean(patch.isInvert);
    delete next.isSubtract;
  }
  if (Object.hasOwn(patch, "bottomLeft") && patch.bottomLeft !== undefined) {
    if (!isValidPoint(patch.bottomLeft)) {
      return failBlockAreaMutation("invalid_point", located.index, areaId);
    }
    next.bottomLeft = { x: patch.bottomLeft.x, y: patch.bottomLeft.y };
  }
  if (Object.hasOwn(patch, "topRight") && patch.topRight !== undefined) {
    if (!isValidPoint(patch.topRight)) {
      return failBlockAreaMutation("invalid_point", located.index, areaId);
    }
    next.topRight = { x: patch.topRight.x, y: patch.topRight.y };
  }
  if (Object.hasOwn(patch, "color")) {
    if (isColorClearValue(patch.color)) {
      delete next.color;
    } else if (blockAreaColor(patch.color) === null) {
      return failBlockAreaMutation("invalid_color", located.index, areaId);
    } else {
      next.color = structuredClone(patch.color);
    }
  }
  if (Object.hasOwn(patch, "appearTime") && patch.appearTime !== undefined) {
    const parsed = parseNonNegativeBeat(patch.appearTime);
    if (!parsed) {
      return failBlockAreaMutation("invalid_beat", located.index, areaId);
    }
    next.appearTime = parsed;
  }
  if (Object.hasOwn(patch, "disappearTime") && patch.disappearTime !== undefined) {
    const parsed = parseNonNegativeBeat(patch.disappearTime);
    if (!parsed) {
      return failBlockAreaMutation("invalid_beat", located.index, areaId);
    }
    next.disappearTime = parsed;
  }
  if (
    !isDenseBeat(next.appearTime) ||
    !isDenseBeat(next.disappearTime) ||
    compareBeats(next.disappearTime, next.appearTime) < 0
  ) {
    return failBlockAreaMutation("invalid_time_range", located.index, areaId);
  }
  return commitAreaReplacement(session, located, next, options.label ?? "Update noise area");
}

/** Shift one move channel's numeric endpoint values by a world-space delta. */
function shiftMoveTrack(
  events: readonly BlockAreaEvent[] | undefined,
  delta: number,
): BlockAreaEvent[] | undefined {
  if (!Array.isArray(events)) {
    return undefined;
  }
  return events.map((event) => {
    const next = { ...event };
    if (typeof next.start === "number") {
      next.start += delta;
    }
    if (typeof next.end === "number") {
      next.end += delta;
    }
    return next;
  });
}

/** Shift explicit transform anchors with the base rectangle. */
function shiftTransformAnchors(
  events: readonly BlockAreaEvent[] | undefined,
  deltaX: number,
  deltaY: number,
): BlockAreaEvent[] | undefined {
  if (!Array.isArray(events)) {
    return undefined;
  }
  return events.map((event) =>
    isValidPoint(event.anchor)
      ? {
          ...event,
          anchor: {
            x: event.anchor.x + deltaX,
            y: event.anchor.y + deltaY,
          },
        }
      : { ...event },
  );
}

/**
 * Translate a native noise area's base rectangle, move tracks, and explicit
 * transform anchors by the same chart-space delta in one undo step.
 *
 * This keeps the Inspector's position fields effective when move events exist,
 * while preserving relative motion, easing, and anchored scale/rotate pivots.
 */
export function translateBlockArea(
  session: EditorSession,
  target: BlockAreaTarget,
  deltaX: number,
  deltaY: number,
  options: BlockAreaEditLabelOptions = {},
): BlockAreaMutationResult {
  const located = locateBlockArea(session, target);
  if (!located) {
    return failBlockAreaMutation("not_found");
  }
  const areaId = located.area.id ?? null;
  if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY)) {
    return failBlockAreaMutation("invalid_translation", located.index, areaId);
  }
  if (deltaX === 0 && deltaY === 0) {
    return { ok: true, index: located.index, id: areaId, area: located.area };
  }
  if (!isValidPoint(located.area.bottomLeft) || !isValidPoint(located.area.topRight)) {
    return failBlockAreaMutation("invalid_point", located.index, areaId);
  }
  const next: BlockArea = {
    ...located.area,
    bottomLeft: {
      x: located.area.bottomLeft.x + deltaX,
      y: located.area.bottomLeft.y + deltaY,
    },
    topRight: {
      x: located.area.topRight.x + deltaX,
      y: located.area.topRight.y + deltaY,
    },
  };
  const moveX = shiftMoveTrack(located.area.moveXEvents, deltaX);
  const moveY = shiftMoveTrack(located.area.moveYEvents, deltaY);
  if (moveX) {
    next.moveXEvents = moveX;
  }
  if (moveY) {
    next.moveYEvents = moveY;
  }
  for (const track of ["rotateEvents", "scaleXEvents", "scaleYEvents"] as const) {
    const shifted = shiftTransformAnchors(located.area[track], deltaX, deltaY);
    if (shifted) {
      next[track] = shifted;
    }
  }
  return commitAreaReplacement(session, located, next, options.label ?? "Move noise area");
}
