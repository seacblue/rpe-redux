/* eslint-disable max-lines -- note and event marquee selection share one fast path. */
/**
 * Timeline selection gestures: rectangle selection, event shifting and the
 * commit that follows a note drag.
 *
 * Selection is computed from chart coordinates and the caller's note index, so
 * the same rectangle selects the same objects at any zoom or scroll, and
 * multi-line modes contribute their own line indices. A live marquee always
 * recombines its start-time baseline with the current rectangle; objects that
 * leave the rectangle therefore leave the selection again.
 */
import {
  addBeats,
  beatValue,
  compareBeats,
  fromNumber,
  normalizeBeat,
  type Beat,
} from "../../global/chart/timing/beat.ts";
import type { JudgeLineEvent, JudgeLineNote } from "../../global/chart/chart.ts";
import { shaderEventLanes } from "../../global/chart/shader/shaderEvents.ts";
import type { EditorSession } from "../session/session.ts";
import { captureSelection } from "../selection/snapshot.ts";
import { commitSelectionEdit, editCapturedSelection } from "../selection/edits.ts";
import { eventKey, eventList, eventListAt } from "../events/eventTracks.ts";
import { selectedEvents, transformEvents } from "../events/eventEdits.ts";
import {
  clearEventSelectionAnchor,
  reconcileEventSelectionAnchor,
  rememberEventSelection,
} from "../selection/eventSelectionAnchor.ts";
import { checkedNotes, hasNonPositiveRange, isTimelineNoteRenderable } from "./model.ts";
import type { NoteIndex, TimelineEventRect, TimelineNote } from "./types.ts";
import type { IntervalEntry } from "../../utils/intervalIndex.ts";

export interface SelectionRectangle {
  left: number;
  right: number;
  bottom: number;
  top: number;
  append?: boolean;
  remove?: boolean;
  /** Notes selected before a Shift/Ctrl marquee started. */
  baseNotes?: ReadonlyMap<number, ReadonlySet<number>>;
  /** Events selected before a Shift/Ctrl event marquee started. */
  baseEvents?: ReadonlyMap<number, ReadonlySet<string>>;
  /** Visible multi-line panels; omitted callers retain the full target set. */
  lineIndices?: readonly number[];
  /** Horizontal direction of the drag, used to identify its final event. */
  selectionDirection?: "forward" | "reverse";
}

/** One screen-space segment used by the timeline's freehand selection gesture. */
export interface SelectionSweep {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  /** Extra hit padding in screen pixels. */
  padding?: number;
  remove?: boolean;
}

/** Reports whether a marquee touched an object and whether it changed selection. */
export interface SelectionGestureResult {
  changed: boolean;
  matched: boolean;
}

/** Return whether a right-button sweep moved far enough to replace the context menu. */
export function shouldSuppressTimelineContextMenu(input: {
  button: number;
  moved: boolean;
}): boolean {
  return input.button === 2 && input.moved;
}

/**
 * Return whether an empty primary-button press pans the multi-line viewport.
 *
 * A multi-panel timeline reserves that press for panning, so it must not also
 * start a sweep, place an object, or clear the selection it is navigating.
 */
export function timelineEmptyPanPress(input: {
  multiLineActive: boolean;
  panelCount: number;
  button: number;
  hit: boolean;
  tool: boolean;
  pending: boolean;
}): boolean {
  return (
    input.multiLineActive &&
    input.panelCount > 1 &&
    input.button === 0 &&
    !input.hit &&
    !input.tool &&
    !input.pending
  );
}

/**
 * Return whether the timeline may start any freehand sweep.
 *
 * A split multi-line timeline reserves pointer drags for panning and marquee
 * selection, so both the additive and the subtractive sweep are unavailable
 * there; the sweep is not reintroduced through another button or modifier.
 */
export function timelineSweepEnabled(input: {
  multiLineActive: boolean;
  panelCount: number;
}): boolean {
  return !input.multiLineActive || input.panelCount <= 1;
}

/** Return whether a pointer path exceeds the timeline's click tolerance. */
export function timelineSweepMoved(
  start: { x: number; y: number },
  current: { x: number; y: number },
): boolean {
  return Math.hypot(current.x - start.x, current.y - start.y) > 3;
}

/** Apply the replace or toggle meaning of a direct pointer target. */
export function applyPointerSelection<T>(
  selection: Set<T>,
  value: T,
  mode: "replace" | "toggle",
): void {
  if (mode === "toggle") {
    if (selection.has(value)) {
      selection.delete(value);
    } else {
      selection.add(value);
    }
  } else {
    selection.clear();
    selection.add(value);
  }
}

/** Collapse a no-movement note press to the pressed note across timeline modes. */
export function collapseNotePointerSelection(
  session: EditorSession,
  target: { lineIndex: number; index: number },
): void {
  session.multiLineSelection.clear();
  session.selection = new Set([target.index]);
  if (session.multiLineActive && session.multiLineMode === "notes") {
    session.multiLineSelection.set(target.lineIndex, new Set([target.index]));
  }
  session.selectionMode = "single";
  session.multiSelectionIntent = null;
}

/** Return whether a segment touches an axis-aligned rectangle. */
function segmentTouchesRectangle(
  sweep: SelectionSweep,
  rectangle: { left: number; top: number; right: number; bottom: number },
): boolean {
  const padding = sweep.padding ?? 0;
  const left = rectangle.left - padding;
  const right = rectangle.right + padding;
  const top = rectangle.top - padding;
  const bottom = rectangle.bottom + padding;
  const dx = sweep.endX - sweep.startX;
  const dy = sweep.endY - sweep.startY;
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number): boolean => {
    if (p === 0) {
      return q >= 0;
    }
    const ratio = q / p;
    if (p < 0) {
      if (ratio > t1) {
        return false;
      }
      if (ratio > t0) {
        t0 = ratio;
      }
    } else {
      if (ratio < t0) {
        return false;
      }
      if (ratio < t1) {
        t1 = ratio;
      }
    }
    return true;
  };
  return (
    clip(-dx, sweep.startX - left) &&
    clip(dx, right - sweep.startX) &&
    clip(-dy, sweep.startY - top) &&
    clip(dy, bottom - sweep.startY)
  );
}

/** Restore the note selection a marquee began with; returns whether it changed. */
function restoreNoteBaseline(
  session: EditorSession,
  base: ReadonlyMap<number, ReadonlySet<number>> | undefined,
  append: boolean,
): boolean {
  if (!base) {
    if (!append) {
      const dirty = session.selection.size > 0 || session.multiLineSelection.size > 0;
      session.selection.clear();
      session.multiLineSelection.clear();
      return dirty;
    }
    return false;
  }
  const multi = session.multiLineActive && session.multiLineMode === "notes";
  if (sameNoteSelection(session, base, multi)) {
    return false;
  }
  session.selection.clear();
  session.multiLineSelection.clear();
  if (multi) {
    for (const [lineIndex, indices] of base) {
      session.multiLineSelection.set(lineIndex, new Set(indices));
    }
  }
  session.selection = new Set(base.get(session.lineIndex) ?? []);
  return true;
}

/** True when the session already holds exactly the baseline note selection. */
function sameNoteSelection(
  session: EditorSession,
  base: ReadonlyMap<number, ReadonlySet<number>>,
  multi: boolean,
): boolean {
  if (!multi) {
    const expected = base.get(session.lineIndex);
    if (!expected || expected.size !== session.selection.size) {
      return expected === undefined && session.selection.size === 0;
    }
    for (const index of expected) {
      if (!session.selection.has(index)) {
        return false;
      }
    }
    return true;
  }
  if (session.multiLineSelection.size !== base.size) {
    return false;
  }
  for (const [lineIndex, indices] of base) {
    const current = session.multiLineSelection.get(lineIndex);
    if (!current || current.size !== indices.size) {
      return false;
    }
    for (const index of indices) {
      if (!current.has(index)) {
        return false;
      }
    }
  }
  return true;
}

/** Compare two note-index sets without allocating a sorted selection snapshot. */
export function sameIndexSet(
  left: ReadonlySet<number> | undefined,
  right: ReadonlySet<number>,
): boolean {
  if (!left || left.size !== right.size) {
    return false;
  }
  for (const value of left) {
    if (!right.has(value)) {
      return false;
    }
  }
  return true;
}

/** Compare event identity keys without allocating a sorted selection snapshot. */
function sameStringSet(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left.size !== right.size) {
    return false;
  }
  for (const value of left) {
    if (!right.has(value)) {
      return false;
    }
  }
  return true;
}

/** Restore the event selection a marquee began with; returns whether it changed. */
function restoreEventBaseline(
  session: EditorSession,
  base: ReadonlyMap<number, ReadonlySet<string>> | undefined,
  append: boolean,
): boolean {
  if (!base) {
    if (!append) {
      const dirty = session.eventSelection.size > 0 || session.multiEventSelection.size > 0;
      session.eventSelection.clear();
      session.multiEventSelection.clear();
      return dirty;
    }
    return false;
  }
  const multi = session.multiLineActive && session.multiLineMode === "events";
  if (sameEventSelection(session, base, multi)) {
    return false;
  }
  session.eventSelection.clear();
  session.multiEventSelection.clear();
  if (multi) {
    for (const [lineIndex, keys] of base) {
      session.multiEventSelection.set(lineIndex, new Set(keys));
    }
  }
  session.eventSelection = new Set(base.get(session.lineIndex) ?? []);
  return true;
}

/** True when the session already holds exactly the baseline event selection. */
function sameEventSelection(
  session: EditorSession,
  base: ReadonlyMap<number, ReadonlySet<string>>,
  multi: boolean,
): boolean {
  if (!multi) {
    const expected = base.get(session.lineIndex);
    if (!expected || expected.size !== session.eventSelection.size) {
      return expected === undefined && session.eventSelection.size === 0;
    }
    for (const key of expected) {
      if (!session.eventSelection.has(key)) {
        return false;
      }
    }
    return true;
  }
  if (session.multiEventSelection.size !== base.size) {
    return false;
  }
  for (const [lineIndex, keys] of base) {
    const current = session.multiEventSelection.get(lineIndex);
    if (!current || current.size !== keys.size) {
      return false;
    }
    for (const key of keys) {
      if (!current.has(key)) {
        return false;
      }
    }
  }
  return true;
}

/** True when an event-selection key still resolves on the given line. */
function validEventKey(session: EditorSession, lineIndex: number, key: string): boolean {
  const separator = key.lastIndexOf(":");
  if (separator <= 0) {
    return false;
  }
  const type = key.slice(0, separator);
  const index = Number(key.slice(separator + 1));
  return Number.isInteger(index) && eventListAt(session, lineIndex, type)[index] !== undefined;
}

/** Drop indices an undo removed from a line that is still present. */
function pruneNoteBaseline(session: EditorSession): boolean {
  let dirty = false;
  const lineCount = session.chart.judgeLineList?.length ?? 0;
  for (const [lineIndex, indices] of session.multiLineSelection) {
    if (lineIndex < 0 || lineIndex >= lineCount) {
      session.multiLineSelection.delete(lineIndex);
      dirty = true;
      continue;
    }
    const notes = session.chart.judgeLineList?.[lineIndex]?.notes?.length ?? 0;
    for (const index of indices) {
      if (!Number.isInteger(index) || index < 0 || index >= notes) {
        indices.delete(index);
        dirty = true;
      }
    }
    if (!indices.size && lineIndex !== session.lineIndex) {
      session.multiLineSelection.delete(lineIndex);
      dirty = true;
    }
  }
  const currentNotes = session.chart.judgeLineList?.[session.lineIndex]?.notes?.length ?? 0;
  for (const index of session.selection) {
    if (!Number.isInteger(index) || index < 0 || index >= currentNotes) {
      session.selection.delete(index);
      dirty = true;
    }
  }
  return dirty;
}

/** Adds or removes notes whose lanes intersect the selection rectangle. */
export function selectNotesInRectangle(
  session: EditorSession,
  rectangle: SelectionRectangle,
  indexForLine: (lineIndex: number) => NoteIndex | undefined,
  horizontal: (note: TimelineNote, lineIndex: number) => number,
  queryForLine?: (
    lineIndex: number,
    bottom: number,
    top: number,
  ) => readonly IntervalEntry<TimelineNote>[],
): SelectionGestureResult {
  // The common replace marquee used to clear and rebuild the live selection on
  // every pointer sample. That made an unchanged rectangle look like a chart
  // change to every session subscriber. Compute the candidate set first and
  // publish only when its membership actually differs.
  if (!rectangle.append && !rectangle.remove && !rectangle.baseNotes) {
    const multi = session.multiLineActive && session.multiLineMode === "notes";
    const lines =
      multi && rectangle.lineIndices
        ? rectangle.lineIndices
        : multi
          ? session.targetLineIndices
          : [session.lineIndex];
    const next = new Map<number, Set<number>>();
    let matched = false;
    for (const lineIndex of lines) {
      const lineIndexData = indexForLine(lineIndex);
      const selected = new Set<number>();
      if (lineIndexData) {
        const entries = queryForLine
          ? queryForLine(lineIndex, rectangle.bottom, rectangle.top)
          : lineIndexData.index.query(rectangle.bottom, rectangle.top);
        for (const entry of entries) {
          if (!isTimelineNoteRenderable(entry.item)) {
            continue;
          }
          const x = horizontal(entry.item, lineIndex);
          if (x >= rectangle.left && x <= rectangle.right) {
            selected.add(entry.index);
            matched = true;
          }
        }
      }
      next.set(lineIndex, selected);
    }
    let changed = false;
    if (multi) {
      if (session.multiLineSelection.size !== next.size) {
        changed = true;
      } else {
        for (const [lineIndex, selected] of next) {
          if (!sameIndexSet(session.multiLineSelection.get(lineIndex) ?? new Set(), selected)) {
            changed = true;
            break;
          }
        }
      }
      if (changed) {
        session.multiLineSelection.clear();
        for (const [lineIndex, selected] of next) {
          if (selected.size) {
            session.multiLineSelection.set(lineIndex, selected);
          }
        }
        session.selection = new Set(next.get(session.lineIndex) ?? []);
        session.notifySelection();
      }
    } else {
      const selected = next.get(session.lineIndex) ?? new Set<number>();
      changed = !sameIndexSet(session.selection, selected);
      if (changed) {
        session.selection.clear();
        for (const index of selected) {
          session.selection.add(index);
        }
        session.notifySelection();
      }
    }
    return { changed, matched };
  }
  let dirty = restoreNoteBaseline(session, rectangle.baseNotes, rectangle.append ?? false);
  let matched = false;
  dirty = pruneNoteBaseline(session) || dirty;
  const multi = session.multiLineActive && session.multiLineMode === "notes";
  const lines =
    multi && rectangle.lineIndices
      ? rectangle.lineIndices
      : multi
        ? session.targetLineIndices
        : [session.lineIndex];
  for (const lineIndex of lines) {
    const lineIndexData = indexForLine(lineIndex);
    const index = lineIndexData?.index;
    if (!index) {
      continue;
    }
    const noteCount = lineIndexData.notes.length;
    const selected = multi
      ? new Set(session.multiLineSelection?.get(lineIndex) ?? [])
      : session.selection;
    for (const value of selected) {
      if (!Number.isInteger(value) || value < 0 || value >= noteCount) {
        selected.delete(value);
        dirty = true;
      }
    }
    const entries = queryForLine
      ? queryForLine(lineIndex, rectangle.bottom, rectangle.top)
      : index.query(rectangle.bottom, rectangle.top);
    for (const entry of entries) {
      if (!isTimelineNoteRenderable(entry.item)) {
        continue;
      }
      const x = horizontal(entry.item, lineIndex);
      if (x >= rectangle.left && x <= rectangle.right) {
        matched = true;
        const changed = rectangle.remove
          ? selected.delete(entry.index)
          : !selected.has(entry.index);
        if (changed) {
          dirty = true;
          if (!rectangle.remove) {
            selected.add(entry.index);
          }
        }
      }
    }
    if (multi) {
      session.multiLineSelection?.set(lineIndex, selected);
    }
  }
  if (multi) {
    session.selection = new Set(session.multiLineSelection?.get(session.lineIndex) ?? []);
  }
  if (dirty) {
    session.notifySelection();
  }
  return { changed: dirty, matched };
}

/** Geometry needed to test a note against one swept pointer segment. */
export interface NoteSweepGeometry {
  indexForLine: (lineIndex: number) => NoteIndex | undefined;
  bounds: (
    note: TimelineNote,
    lineIndex: number,
    index: number,
  ) => { left: number; top: number; right: number; bottom: number };
}

/** Adds or removes notes touched by a freehand timeline segment. */
export function selectNotesAlongSegment(
  session: EditorSession,
  sweep: SelectionSweep,
  geometry: NoteSweepGeometry,
): SelectionGestureResult {
  let dirty = false;
  let matched = false;
  const multi = session.multiLineActive && session.multiLineMode === "notes";
  const lines = multi ? session.targetLineIndices : [session.lineIndex];
  for (const lineIndex of lines) {
    const lineIndexData = geometry.indexForLine(lineIndex);
    if (!lineIndexData) {
      continue;
    }
    const selected = multi
      ? new Set(session.multiLineSelection.get(lineIndex) ?? [])
      : session.selection;
    for (const entry of lineIndexData.index
      .query(-Infinity, Infinity)
      .filter((candidate) => isTimelineNoteRenderable(candidate.item))) {
      const bounds = geometry.bounds(entry.item, lineIndex, entry.index);
      if (
        !segmentTouchesRectangle(sweep, {
          left: bounds.left,
          top: bounds.top,
          right: bounds.right,
          bottom: bounds.bottom,
        })
      ) {
        continue;
      }
      matched = true;
      const changed = sweep.remove ? selected.delete(entry.index) : !selected.has(entry.index);
      if (!changed) {
        continue;
      }
      dirty = true;
      if (!sweep.remove) {
        selected.add(entry.index);
      }
    }
    if (multi) {
      session.multiLineSelection.set(lineIndex, selected);
    }
  }
  if (multi) {
    session.selection = new Set(session.multiLineSelection.get(session.lineIndex) ?? []);
  }
  if (dirty) {
    session.notifySelection();
  }
  return { changed: dirty, matched };
}

/** One multi-line panel a marquee can reach, with its own tracks and columns. */
export interface EventSelectionLine {
  lineIndex: number;
  eventTypes: readonly string[];
  /** Canvas x and bar width of one column, already offset into its panel. */
  columnBounds(channel: number): { x: number; width: number };
  /** Beat-range query for one track of this panel. */
  eventsInRange(
    type: string,
    start: number,
    end: number,
  ): readonly { index: number; item: JudgeLineEvent }[];
}

export interface EventSelectionGeometry {
  rectangles: readonly TimelineEventRect[];
  scroll: number;
  eventTypes: readonly string[];
  columnBounds(channel: number): { x: number; width: number };
  /** Beat-range query for one event type, backed by the timeline's interval index. */
  eventsInRange(
    type: string,
    start: number,
    end: number,
  ): readonly { index: number; item: JudgeLineEvent }[];
  /**
   * The visible multi-line panels.
   *
   * When present, a multi-line marquee queries each panel's own interval index,
   * so a range that reaches past the viewport still selects the events outside
   * it. Painted rectangles remain the fallback for callers that do not describe
   * their panels, because they only cover what the last frame drew.
   */
  lines?: readonly EventSelectionLine[];
}

/** One event the marquee covers, with the canvas x of its bar. */
interface EventRectangleHit {
  lineIndex: number;
  type: string;
  index: number;
  item: JudgeLineEvent;
  x: number;
}

/** True when one event's span intersects a marquee's beat range. */
function eventWithinRectangle(event: JudgeLineEvent, bottom: number, top: number): boolean {
  const start = beatValue(event.startTime);
  if (hasNonPositiveRange(event.startTime, event.endTime)) {
    return start <= top && start >= bottom;
  }
  return start <= top && beatValue(event.endTime) >= bottom;
}

/**
 * Every event a multi-line marquee covers, in panel then column order.
 *
 * The beat range comes from the drag, which can extend past the canvas while the
 * pointer is captured, so the candidate set must not come from the painted
 * rectangles: those describe one frame and would silently drop the events the
 * user dragged towards.
 */
function multiLineEventHits(
  session: EditorSession,
  geometry: EventSelectionGeometry,
  rectangle: { left: number; right: number; bottom: number; top: number },
): EventRectangleHit[] {
  const { left, right, bottom, top } = rectangle;
  const scroll = geometry.scroll;
  const hits: EventRectangleHit[] = [];
  const lines = geometry.lines;
  if (!lines) {
    for (const hit of geometry.rectangles) {
      const lineIndex = hit.lineIndex ?? session.lineIndex;
      if (!session.targetLineIndices.includes(lineIndex)) {
        continue;
      }
      const item = eventListAt(session, lineIndex, hit.type)[hit.index];
      if (!item || !eventWithinRectangle(item, bottom, top)) {
        continue;
      }
      if (hit.x + scroll >= right || hit.x + hit.width + scroll <= left) {
        continue;
      }
      hits.push({
        lineIndex,
        type: hit.type,
        index: hit.index,
        item,
        x: hit.x + scroll,
      });
    }
    return hits;
  }
  for (const line of lines) {
    if (!session.targetLineIndices.includes(line.lineIndex)) {
      continue;
    }
    line.eventTypes.forEach((type, channel) => {
      const bounds = line.columnBounds(channel);
      if (bounds.x + scroll >= right || bounds.x + bounds.width + scroll <= left) {
        return;
      }
      const items = eventListAt(session, line.lineIndex, type);
      const lanes = type === "paintEvents" ? lanesFor(items) : null;
      for (const entry of line.eventsInRange(type, bottom, top)) {
        if (!eventWithinRectangle(entry.item, bottom, top)) {
          continue;
        }
        let x = bounds.x;
        if (lanes) {
          const lane = lanes.get(entry.index);
          if (!lane) {
            continue;
          }
          const width = bounds.width / lane.count;
          x = bounds.x + lane.lane * width;
          if (
            x + scroll >= right ||
            x + Math.max(2, width - (lane.count > 1 ? 2 : 0)) + scroll <= left
          ) {
            continue;
          }
        }
        hits.push({
          lineIndex: line.lineIndex,
          type,
          index: entry.index,
          item: entry.item,
          x: x + scroll,
        });
      }
    });
  }
  return hits;
}

/** Geometry needed to test drawn event bars against a freehand segment. */
export interface EventSweepGeometry {
  rectangles: readonly TimelineEventRect[];
  scroll: number;
  /** Optional broad-phase query for rectangles intersecting the sweep's x span. */
  rectanglesForSweep?: (sweep: SelectionSweep, scroll: number) => readonly TimelineEventRect[];
}

/** Adds or removes event bars touched by a freehand timeline segment. */
export function selectEventsAlongSegment(
  session: EditorSession,
  sweep: SelectionSweep,
  geometry: EventSweepGeometry,
): SelectionGestureResult {
  let dirty = false;
  let matched = false;
  const multi = session.multiLineActive && session.multiLineMode === "events";
  const rectangles = geometry.rectanglesForSweep
    ? geometry.rectanglesForSweep(sweep, geometry.scroll)
    : geometry.rectangles;
  for (const hit of rectangles) {
    const lineIndex = hit.lineIndex ?? session.lineIndex;
    if (multi && !session.targetLineIndices.includes(lineIndex)) {
      continue;
    }
    if (
      !segmentTouchesRectangle(sweep, {
        left: hit.x + geometry.scroll,
        top: hit.y,
        right: hit.x + hit.width + geometry.scroll,
        bottom: hit.y + hit.height,
      })
    ) {
      continue;
    }
    matched = true;
    const key = eventKey(hit.type, hit.index);
    const selected =
      multi && lineIndex !== session.lineIndex
        ? (session.multiEventSelection.get(lineIndex) ?? new Set<string>())
        : session.eventSelection;
    const changed = sweep.remove ? selected.delete(key) : !selected.has(key);
    if (!changed) {
      continue;
    }
    dirty = true;
    if (!sweep.remove) {
      selected.add(key);
      rememberEventSelection(session, lineIndex, key);
    }
    if (multi) {
      session.multiEventSelection.set(lineIndex, selected);
    }
  }
  if (multi) {
    session.eventSelection = new Set(session.multiEventSelection.get(session.lineIndex) ?? []);
  }
  if (dirty) {
    if (sweep.remove) {
      reconcileEventSelectionAnchor(session);
    } else if (!session.eventSelection.size && !session.multiEventSelection.size) {
      clearEventSelectionAnchor(session);
    }
  }
  if (dirty) {
    session.notifySelection();
  }
  return { changed: dirty, matched };
}

/** Event arrays are immutable chart revisions; their paint lanes only need one sweep. */
const laneCache = new WeakMap<object, ReturnType<typeof shaderEventLanes>>();

/** Returns cached paint lanes for one immutable event array. */
function lanesFor(items: readonly JudgeLineEvent[]): ReturnType<typeof shaderEventLanes> {
  const cached = laneCache.get(items);
  if (cached) {
    return cached;
  }
  const lanes = shaderEventLanes(items);
  laneCache.set(items, lanes);
  return lanes;
}

/** Adds or removes events whose rectangles or columns intersect the marquee. */
export function selectEventsInRectangle(
  session: EditorSession,
  rectangle: SelectionRectangle,
  geometry: EventSelectionGeometry,
): SelectionGestureResult {
  const { left, right, bottom, top, remove } = rectangle;
  const direction = rectangle.selectionDirection ?? "forward";
  const lastEvent = (
    current: { lineIndex: number; key: string; x: number } | null,
    candidate: { lineIndex: number; key: string; x: number },
  ): { lineIndex: number; key: string; x: number } => {
    if (!current) {
      return candidate;
    }
    return direction === "reverse"
      ? candidate.x <= current.x
        ? candidate
        : current
      : candidate.x >= current.x
        ? candidate
        : current;
  };
  // Keep a stationary replace marquee from publishing a new session state on
  // every pointer sample. Event rectangles can be numerous in shader tracks,
  // so the allocation and notification avoidance matters even when the paint
  // itself is retained.
  if (!rectangle.append && !remove && !rectangle.baseEvents) {
    const multi = session.multiLineActive && session.multiLineMode === "events";
    let matched = false;
    if (multi) {
      const next = new Map<number, Set<string>>();
      let lastAdded: { lineIndex: number; key: string; x: number } | null = null;
      for (const hit of multiLineEventHits(session, geometry, {
        left,
        right,
        bottom,
        top,
      })) {
        matched = true;
        const selected = next.get(hit.lineIndex) ?? new Set<string>();
        const key = eventKey(hit.type, hit.index);
        if (!selected.has(key)) {
          selected.add(key);
          lastAdded = lastEvent(lastAdded, {
            lineIndex: hit.lineIndex,
            key,
            x: hit.x,
          });
        }
        next.set(hit.lineIndex, selected);
      }
      let changed = next.size !== session.multiEventSelection.size;
      if (!changed) {
        for (const [lineIndex, selected] of next) {
          if (!sameStringSet(session.multiEventSelection.get(lineIndex) ?? new Set(), selected)) {
            changed = true;
            break;
          }
        }
      }
      if (lastAdded) {
        rememberEventSelection(session, lastAdded.lineIndex, lastAdded.key);
      } else if (!next.size) {
        clearEventSelectionAnchor(session);
      }
      if (changed) {
        session.multiEventSelection.clear();
        for (const [lineIndex, selected] of next) {
          session.multiEventSelection.set(lineIndex, selected);
        }
        session.eventSelection = new Set(next.get(session.lineIndex) ?? []);
        session.notifySelection();
      }
      return { changed, matched };
    }
    const next = new Set<string>();
    let lastAdded: { lineIndex: number; key: string; x: number } | null = null;
    geometry.eventTypes.forEach((type, channel) => {
      const bounds = geometry.columnBounds(channel);
      if (bounds.x >= right || bounds.x + bounds.width <= left) {
        return;
      }
      const items = eventList(session, type);
      const lanes = type === "paintEvents" ? lanesFor(items) : null;
      for (const entry of geometry.eventsInRange(type, bottom, top)) {
        let eventX = bounds.x;
        if (lanes) {
          const lane = lanes.get(entry.index);
          if (!lane) {
            continue;
          }
          const width = bounds.width / lane.count;
          eventX = bounds.x + lane.lane * width;
          if (eventX >= right || eventX + Math.max(2, width - (lane.count > 1 ? 2 : 0)) <= left) {
            continue;
          }
        }
        matched = true;
        const key = eventKey(type, entry.index);
        if (!next.has(key)) {
          next.add(key);
          lastAdded = lastEvent(lastAdded, {
            lineIndex: session.lineIndex,
            key,
            x: eventX,
          });
        }
      }
    });
    const changed = !sameStringSet(session.eventSelection, next);
    const anchor = lastAdded as {
      lineIndex: number;
      key: string;
      x: number;
    } | null;
    if (anchor) {
      rememberEventSelection(session, session.lineIndex, anchor.key);
    } else if (!next.size) {
      clearEventSelectionAnchor(session);
    }
    if (changed) {
      session.eventSelection.clear();
      for (const key of next) {
        session.eventSelection.add(key);
      }
      session.notifySelection();
    }
    return { changed, matched };
  }
  let dirty = restoreEventBaseline(session, rectangle.baseEvents, rectangle.append ?? false);
  let matched = false;
  let lastAdded: { lineIndex: number; key: string; x: number } | null = null;
  dirty = pruneEventBaseline(session) || dirty;
  if (session.multiLineActive && session.multiLineMode === "events") {
    for (const hit of multiLineEventHits(session, geometry, {
      left,
      right,
      bottom,
      top,
    })) {
      const { lineIndex, type, index } = hit;
      const selected =
        lineIndex === session.lineIndex
          ? session.eventSelection
          : (session.multiEventSelection?.get(lineIndex) ?? new Set<string>());
      const key = eventKey(type, index);
      const changed = remove ? selected.delete(key) : !selected.has(key);
      if (changed) {
        dirty = true;
        if (!remove) {
          selected.add(key);
          lastAdded = lastEvent(lastAdded, {
            lineIndex,
            key,
            x: hit.x,
          });
        }
      }
      if (lineIndex === session.lineIndex) {
        session.eventSelection = selected;
      }
      session.multiEventSelection?.set(lineIndex, selected);
    }
  } else {
    geometry.eventTypes.forEach((type, channel) => {
      const bounds = geometry.columnBounds(channel);
      if (bounds.x >= right || bounds.x + bounds.width <= left) {
        return;
      }
      const items = eventList(session, type);
      const lanes = type === "paintEvents" ? lanesFor(items) : null;
      for (const entry of geometry.eventsInRange(type, bottom, top)) {
        const index = entry.index;
        if (lanes) {
          const lane = lanes.get(index);
          if (!lane) {
            continue;
          }
          const width = bounds.width / lane.count;
          const x = bounds.x + lane.lane * width;
          if (x >= right || x + Math.max(2, width - (lane.count > 1 ? 2 : 0)) <= left) {
            continue;
          }
          matched = true;
        }
        const key = eventKey(type, index);
        matched = true;
        const changed = remove
          ? session.eventSelection.delete(key)
          : !session.eventSelection.has(key);
        if (changed) {
          dirty = true;
          if (!remove) {
            session.eventSelection.add(key);
            lastAdded = lastEvent(lastAdded, {
              lineIndex: session.lineIndex,
              key,
              x: bounds.x,
            });
          }
        }
      }
    });
  }
  if (dirty) {
    if (remove) {
      reconcileEventSelectionAnchor(session);
    } else if (lastAdded) {
      rememberEventSelection(session, lastAdded.lineIndex, lastAdded.key);
    }
    session.notifySelection();
  }
  return { changed: dirty, matched };
}

/** Drops event keys that stopped resolving after an edit or undo. */
function pruneEventBaseline(session: EditorSession): boolean {
  let dirty = false;
  const lineCount = session.chart.judgeLineList?.length ?? 0;
  for (const [lineIndex, keys] of session.multiEventSelection) {
    if (lineIndex < 0 || lineIndex >= lineCount) {
      session.multiEventSelection.delete(lineIndex);
      dirty = true;
      continue;
    }
    for (const key of keys) {
      if (!validEventKey(session, lineIndex, key)) {
        keys.delete(key);
        dirty = true;
      }
    }
    if (!keys.size && lineIndex !== session.lineIndex) {
      session.multiEventSelection.delete(lineIndex);
      dirty = true;
    }
  }
  for (const key of session.eventSelection) {
    if (!validEventKey(session, session.lineIndex, key)) {
      session.eventSelection.delete(key);
      dirty = true;
    }
  }
  return dirty;
}

/** Shifts selected event starts, ends, or both by an exact beat increment. */
export function shiftSelectedEvents(
  session: EditorSession,
  kind: string,
  delta: number | Beat,
  label: string,
): void {
  // A number is a continuous drag measurement; converting it once here is the
  // boundary. Everything after it is exact tuple arithmetic.
  const increment = typeof delta === "number" ? fromNumber(delta) : normalizeBeat(delta);
  const multi = session.multiLineActive && session.multiLineMode === "events";
  if (
    compareBeats(increment, [0, 0, 1]) === 0 ||
    !(multi
      ? [...session.multiEventSelection.values()].some((values) => values.size)
      : selectedEvents(session).length)
  ) {
    return;
  }
  const change = (event: JudgeLineEvent): JudgeLineEvent => {
    const start = kind === "endTime" ? event.startTime : addBeats(event.startTime, increment);
    const end = kind === "startTime" ? event.endTime : addBeats(event.endTime, increment);
    if (kind === "startTime") {
      // A head cannot pass its tail or leave the chart before beat zero.
      const boundedStart =
        compareBeats(start, [0, 0, 1]) < 0
          ? ([0, 0, 1] as Beat)
          : compareBeats(start, end) > 0
            ? normalizeBeat(end)
            : normalizeBeat(start);
      return { ...event, startTime: boundedStart, endTime: event.endTime };
    }
    if (kind === "endTime") {
      // A tail cannot pass its head.
      const boundedEnd =
        compareBeats(end, event.startTime) < 0 ? event.startTime : normalizeBeat(end);
      return { ...event, startTime: event.startTime, endTime: boundedEnd };
    }
    return { ...event, startTime: start, endTime: end };
  };
  if (multi) {
    commitSelectionEdit(
      session,
      editCapturedSelection(captureSelection(session), { event: change }),
      label,
      {},
      { normalized: true },
    );
  } else {
    transformEvents(session, label, change);
  }
}

/** Commits a note drag through the multi-line or single-line path. */
export function commitNoteDrag(
  session: EditorSession,
  move: (note: TimelineNote) => TimelineNote,
  label: string,
  beforeCommit: () => void,
): void {
  if (session.multiLineActive && session.multiLineMode === "notes") {
    const result = editCapturedSelection(captureSelection(session), {
      note: (note) => move(note as TimelineNote),
    });
    beforeCommit();
    commitSelectionEdit(session, result, label, {}, { normalized: true });
  } else {
    const notes = checkedNotes(session.notes);
    const replacements = new Map<JudgeLineNote, JudgeLineNote>(
      [...session.selection].map((index) => [notes[index], move(notes[index])]),
    );
    beforeCommit();
    session.transformSelection(label, (note) => replacements.get(note) ?? note);
  }
}
