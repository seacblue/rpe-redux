/**
 * Rectangle (marquee) selection for the note and event fields: resolves the active
 * drag, projects its corners, updates the rectangle, and commits the selection.
 *
 * It owns the timeline-facing wrapper; coordinate and selection rules live in core.
 */
import * as coreGeometry from "../../../../../../core/edit/timeline/timelineCoordinates.ts";
import { beatValue } from "../../../../../../core/global/chart/timing/beat.ts";
import {
  selectEventsInRectangle,
  selectNotesInRectangle,
  selectEventsAlongSegment,
  selectNotesAlongSegment,
  shouldSuppressTimelineContextMenu,
  timelineSweepMoved,
  type EventSelectionGeometry,
  type SelectionGestureResult,
  type SelectionSweep,
} from "../../../../../../core/edit/timeline/selection.ts";
import { eventList, eventListAt } from "../../../../../../core/edit/events/eventTracks.ts";
import type {
  TimelineArea,
  TimelinePoint,
  RectangleDrag,
  SweepDrag,
} from "../../../../../../core/edit/timeline/types.ts";
import type { TimelineSelectionReceiver } from "../drawing/timelineReceiver.ts";
import { noteOverlapRotation } from "../notes/noteRotation.ts";
import { clearEventSelectionAnchor } from "../../../../../../core/edit/selection/eventSelectionAnchor.ts";
import { isShiftLeftPointer } from "./selectionGestureCompletion.ts";

/** Returns whether the requested timeline area still contains a selection. */
function hasAreaSelection(
  session: ReturnType<TimelineSelectionReceiver["getSession"]>,
  area: TimelineArea,
): boolean {
  return area === "notes"
    ? Boolean(
        session.selection.size ||
        [...session.multiLineSelection.values()].some((selection) => selection.size),
      )
    : Boolean(
        session.eventSelection.size ||
        [...session.multiEventSelection.values()].some((selection) => selection.size),
      );
}

/**
 * The selection a Shift/Ctrl marquee must preserve. Captured once when the
 * gesture starts; the live rectangle is always combined with this baseline, so
 * an object that leaves the rectangle is deselected again.
 */
export function captureNoteBaseline(
  session: ReturnType<TimelineSelectionReceiver["getSession"]>,
  append: boolean,
): Pick<RectangleDrag, "baselineNotes"> {
  if (!append) {
    return {};
  }
  const multi = session.multiLineActive && session.multiLineMode === "notes";
  return {
    baselineNotes: multi
      ? new Map(
          [...session.multiLineSelection]
            .filter(([, indices]) => indices.size > 0)
            .map(([line, indices]) => [line, new Set(indices)]),
        )
      : new Map([[session.lineIndex, new Set(session.selection)]]),
  };
}

/** Selection to preserve for an appending event marquee; empty when not appending. */
export function captureEventBaseline(
  session: ReturnType<TimelineSelectionReceiver["getSession"]>,
  append: boolean,
): Pick<RectangleDrag, "baselineEvents"> {
  if (!append) {
    return {};
  }
  const multi = session.multiLineActive && session.multiLineMode === "events";
  return {
    baselineEvents: multi
      ? new Map(
          [...session.multiEventSelection]
            .filter(([, keys]) => keys.size > 0)
            .map(([line, keys]) => [line, new Set(keys)]),
        )
      : new Map([[session.lineIndex, new Set(session.eventSelection)]]),
  };
}

/** The active notes or events marquee and the canvas it belongs to. */
export function rectangleSelection(this: TimelineSelectionReceiver): {
  drag: RectangleDrag;
  canvas: HTMLCanvasElement;
  area: TimelineArea;
} | null {
  return this.workspaceSelection.rectangle();
}

/** Begin a rectangle at the workspace owner before a child canvas can capture it. */
export function beginRectangleSelection(
  this: TimelineSelectionReceiver,
  event: PointerEvent,
  area: TimelineArea,
  remove: boolean,
): boolean {
  const session = this.getSession();
  const canvas = area === "events" ? this.eventsCanvas : this.notesCanvas;
  const point = this.viewport.point(event, canvas);
  const lineIndex = this.viewport.lineIndexAt(point.x, canvas.clientWidth, area);
  const multiMode = session.multiLineActive && session.multiLineMode === area;
  const startWorldX = multiMode
    ? point.x + this.viewport.multiLineViewportOffset(canvas.clientWidth, area)
    : undefined;
  const startFactor =
    area === "events"
      ? this.viewport.factorForLine(lineIndex)
      : this.viewport.noteFactorForLine(lineIndex);
  const startSeconds =
    this.viewport.tempo.seconds(this.viewport.origin) +
    (this.viewport.viewHeight() - this.viewport.judgementOffset - point.y) /
      this.viewport.scaleForArea(area);
  const baseline =
    area === "events" ? captureEventBaseline(session, true) : captureNoteBaseline(session, true);
  const drag: RectangleDrag = {
    kind: "rectangle",
    area,
    pointerId: event.pointerId,
    start: point,
    startWorldX,
    startFactor,
    startSeconds,
    current: point,
    currentWorldX: startWorldX,
    append: true,
    remove,
    historyKey: marqueeHistoryKey(session),
    ...baseline,
  };
  session.focus = area;
  session.selectionRevision += 1;
  this.gestures.beginSelectionHistory(session);
  this.workspaceSelection.begin({ drag, canvas, area });
  return true;
}

/** The active freehand selection and its canvas, if any. */
export function sweepSelection(this: TimelineSelectionReceiver): {
  drag: SweepDrag;
  canvas: HTMLCanvasElement;
  area: TimelineArea;
} | null {
  return this.workspaceSelection.sweep();
}

/** Start corner in the canvas's current scrolled coordinates. */
export function rectangleStart(
  this: TimelineSelectionReceiver,
  drag: RectangleDrag,
): TimelinePoint {
  const scroll =
    drag.startWorldX === undefined
      ? 0
      : this.viewport.multiLineViewportOffset(
          (drag.area === "events" ? this.eventsCanvas : this.notesCanvas).clientWidth,
          drag.area ?? "notes",
        );
  const height = (drag.area === "events" ? this.eventsCanvas : this.notesCanvas).clientHeight;
  const factor = drag.startFactor ?? this.viewport.factor;
  return coreGeometry.rectangleStartPoint(
    drag.start.x,
    drag.start.y,
    drag.startWorldX,
    drag.startSeconds,
    scroll,
    height,
    {
      ...this.viewport.scaleConfig(factor),
      scale: this.viewport.scaleForArea(drag.area ?? "notes"),
    },
    this.viewport.tempo,
  );
}

/** Publish the multi-edit intent after a marquee or sweep changes its target. */
export function publishAreaSelectionMode(
  session: ReturnType<TimelineSelectionReceiver["getSession"]>,
  area: TimelineArea,
): boolean {
  const nextMode = hasAreaSelection(session, area) ? "multi" : "none";
  if (session.selectionMode === nextMode) {
    return false;
  }
  session.selectionMode = nextMode;
  session.notifySelection();
  return true;
}

/** The marquee's beat range as `[bottom, top]`. */
export function rectangleTimes(
  this: TimelineSelectionReceiver,
  drag: RectangleDrag,
): [number, number] {
  return coreGeometry.rectangleBeatRange(
    drag.startSeconds,
    drag.currentSeconds,
    drag.start.y,
    drag.current.y,
    this.viewport.viewHeight(),
    {
      ...this.viewport.scaleConfig(drag.startFactor ?? this.viewport.factor),
      scale: this.viewport.scaleForArea(drag.area ?? "notes"),
    },
    this.viewport.tempo,
  );
}

/** Return the judge lines represented by the visible multi-line marquee area. */
export function visibleSelectionLines(
  receiver: Pick<EventMarqueeSurface, "getSession" | "viewport">,
  area: TimelineArea,
  width: number,
): readonly number[] | undefined {
  const session = receiver.getSession();
  if (!session.multiLineActive) {
    return undefined;
  }
  if (area === "notes" && session.notesMode === "multi_merged") {
    return session.targetLineIndices;
  }
  const [firstPanel, lastPanel] = receiver.viewport.visiblePanelRange(width, area);
  return session.targetLineIndices.slice(firstPanel, lastPanel + 1);
}

/**
 * The timeline pieces an event marquee queries.
 *
 * It is narrower than the selection receiver so the event pointer interaction,
 * which owns no marquee driver, can describe the same panels.
 */
export interface EventMarqueeSurface {
  getSession(): ReturnType<TimelineSelectionReceiver["getSession"]>;
  readonly eventTypes: readonly string[];
  readonly cache: Pick<TimelineSelectionReceiver["cache"], "eventEntries">;
  readonly gestures: Pick<TimelineSelectionReceiver["gestures"], "eventRects">;
  readonly viewport: Pick<
    TimelineSelectionReceiver["viewport"],
    | "eventBarWidth"
    | "eventColumnBounds"
    | "eventInset"
    | "eventTypesForLine"
    | "gridCount"
    | "multiLineViewportOffset"
    | "panelIndex"
    | "panelStride"
    | "panelWidth"
    | "visiblePanelRange"
  >;
}

/**
 * The event geometry one marquee queries.
 *
 * Multi-line panels are described one by one so the marquee asks each panel's
 * own interval index for the whole beat range. The painted rectangles only
 * cover the last frame, so a drag that reaches past the viewport would lose the
 * events outside it.
 */
export function eventSelectionGeometry(
  receiver: EventMarqueeSurface,
  width: number,
): EventSelectionGeometry {
  const session = receiver.getSession();
  const scroll = receiver.viewport.multiLineViewportOffset(width, "events");
  const multi = session.multiLineActive && session.multiLineMode === "events";
  const lines = multi
    ? (visibleSelectionLines(receiver, "events", width) ?? []).map((lineIndex) => {
        const eventTypes = receiver.viewport.eventTypesForLine(lineIndex);
        const panelWidth = receiver.viewport.panelWidth(width, "events");
        const inset = receiver.viewport.eventInset(panelWidth);
        const contentWidth = Math.max(1, panelWidth - inset * 2);
        const origin =
          receiver.viewport.panelIndex(lineIndex, "events") *
            receiver.viewport.panelStride(width, "events") -
          scroll +
          inset;
        const channelWidth = eventTypes.length ? contentWidth / eventTypes.length : 0;
        const barWidth =
          channelWidth * Math.max(0.35, Math.min(1, receiver.viewport.eventBarWidth ?? 0.82));
        return {
          lineIndex,
          eventTypes,
          columnBounds: (channel: number) => ({
            x: origin + channel * channelWidth,
            width: barWidth,
          }),
          eventsInRange: (type: string, start: number, end: number) =>
            receiver.cache.eventEntries(
              session.chart,
              eventListAt(session, lineIndex, type),
              start,
              end,
              receiver.viewport.gridCount,
            ),
        };
      })
    : undefined;
  return {
    rectangles: receiver.gestures.eventRects,
    scroll,
    eventTypes: receiver.eventTypes,
    columnBounds: (channel) => receiver.viewport.eventColumnBounds(channel, width),
    eventsInRange: (type, start, end) =>
      receiver.cache.eventEntries(
        session.chart,
        eventList(session, type),
        start,
        end,
        receiver.viewport.gridCount,
      ),
    ...(lines ? { lines } : {}),
  };
}

/** Advance the active marquee to the pointer and redraw. */
export function updateRectangle(this: TimelineSelectionReceiver, event: PointerEvent): void {
  const selection = this.rectangleSelection();
  if (!selection) {
    return;
  }
  if (selection.drag.pointerId !== undefined && selection.drag.pointerId !== event.pointerId) {
    return;
  }
  const current = this.viewport.point(event, selection.canvas);
  const currentWorldX =
    current.x + this.viewport.multiLineViewportOffset(selection.canvas.clientWidth, selection.area);
  if (
    current.x === selection.drag.current.x &&
    current.y === selection.drag.current.y &&
    currentWorldX === selection.drag.currentWorldX
  ) {
    return;
  }
  selection.drag.current = current;
  selection.drag.currentWorldX = currentWorldX;
  if (selection.drag.awaitingEndpoint && event.type !== "pointerdown") {
    this.changed();
    return;
  }
  if (selection.drag.startFactor !== undefined) {
    updateRectangleSeconds(this, selection.drag);
  }
  this.changed();
}

/** Advance the active freehand gesture and apply only the newly swept segment. */
export function updateSweep(this: TimelineSelectionReceiver, event: PointerEvent): void {
  const selection = this.sweepSelection();
  if (!selection) {
    return;
  }
  if (selection.drag.pointerId !== undefined && selection.drag.pointerId !== event.pointerId) {
    return;
  }
  const current = this.viewport.point(event, selection.canvas);
  const currentWorldX =
    current.x + this.viewport.multiLineViewportOffset(selection.canvas.clientWidth, selection.area);
  const previous = selection.drag.lastSweepPoint ?? selection.drag.start;
  const previousWorldX = selection.drag.lastSweepWorldX ?? selection.drag.startWorldX ?? previous.x;
  if (current.x === previous.x && current.y === previous.y && currentWorldX === previousWorldX) {
    return;
  }
  selection.drag.current = current;
  selection.drag.currentWorldX = currentWorldX;
  selection.drag.sweepPoints ??= [selection.drag.start];
  selection.drag.sweepPoints.push(current);
  const moved = timelineSweepMoved(selection.drag.start, current);
  if (selection.drag.button === 2 && !moved) {
    this.changed();
    return;
  }
  if (!selection.drag.sweepMoved) {
    selection.drag.sweepMoved = moved;
    if (shouldSuppressTimelineContextMenu({ button: selection.drag.button ?? -1, moved })) {
      this.gestures.suppressNextContextMenu();
    }
  }
  const sweep: SelectionSweep = {
    startX: previousWorldX,
    startY: previous.y,
    endX: currentWorldX,
    endY: current.y,
    padding: 4,
    remove: selection.drag.remove,
  };
  const session = this.getSession();
  session.beginSelectionNotificationBatch();
  let result: SelectionGestureResult;
  if (selection.area === "notes") {
    result = selectNotesAlongSegment(session, sweep, {
      indexForLine: (lineIndex) => {
        this.refreshIndex(lineIndex);
        return this.cache.noteIndex(lineIndex);
      },
      bounds: (note, lineIndex, index) => {
        const x =
          this.viewport.noteHorizontal(note.positionX, lineIndex) +
          this.viewport.multiLineViewportOffset(this.notesCanvas.clientWidth, "notes");
        const start = this.viewport.noteVerticalForLine(
          beatValue(note.startTime),
          lineIndex,
          this.notesCanvas.clientHeight,
          "notes",
        );
        const end = this.viewport.noteVerticalForLine(
          beatValue(note.endTime),
          lineIndex,
          this.notesCanvas.clientHeight,
          "notes",
        );
        if (note.type === 2) {
          const halfWidth = this.viewport.noteWidth(note) / 2;
          return {
            left: x - halfWidth,
            right: x + halfWidth,
            top: Math.min(start, end) - 4,
            bottom: Math.max(start, end) + 4,
          };
        }
        const notes = this.cache.noteIndex(lineIndex)?.notes;
        const rotation = noteOverlapRotation(
          notes
            ? this.cache.noteOverlapRanks(notes, this.appearance.overlapThreshold).get(index)
            : undefined,
        );
        const halfWidth = this.viewport.noteWidth(note) / 2;
        const halfHeight = 4;
        const cosine = Math.abs(Math.cos(rotation));
        const sine = Math.abs(Math.sin(rotation));
        const extentX = halfWidth * cosine + halfHeight * sine;
        const extentY = halfWidth * sine + halfHeight * cosine;
        return {
          left: x - extentX,
          right: x + extentX,
          top: start - extentY,
          bottom: start + extentY,
        };
      },
    });
  } else {
    result = selectEventsAlongSegment(session, sweep, {
      rectangles: this.gestures.eventRects,
      scroll: this.viewport.multiLineViewportOffset(this.eventsCanvas.clientWidth, "events"),
      rectanglesForSweep: (segment, scroll) => this.gestures.eventRectsForSweep(segment, scroll),
    });
  }
  if (result.changed || result.matched) {
    publishAreaSelectionMode(session, selection.area);
  }
  session.endSelectionNotificationBatch();
  selection.drag.lastSweepPoint = current;
  selection.drag.lastSweepWorldX = currentWorldX;
  this.changed();
}

/** Recompute the drag's current chart time from its pointer sample. */
function updateRectangleSeconds(receiver: TimelineSelectionReceiver, drag: RectangleDrag): void {
  if (drag.startFactor === undefined) {
    return;
  }
  drag.currentSeconds =
    receiver.viewport.tempo.seconds(receiver.viewport.origin) +
    (receiver.viewport.viewHeight() - receiver.viewport.judgementOffset - drag.current.y) /
      receiver.viewport.scaleForArea(drag.area ?? "notes");
}

/** Re-evaluate a live marquee even when the pointer itself has not moved. */
export function refreshRectangleSelection(this: TimelineSelectionReceiver): void {
  const selection = this.rectangleSelection();
  if (!selection) {
    return;
  }
  updateRectangleSeconds(this, selection.drag);
  const width = selection.canvas.clientWidth;
  const left = Math.min(
    selection.drag.startWorldX ?? selection.drag.start.x,
    selection.drag.currentWorldX ?? selection.drag.current.x,
  );
  const right = Math.max(
    selection.drag.startWorldX ?? selection.drag.start.x,
    selection.drag.currentWorldX ?? selection.drag.current.x,
  );
  const [bottom, top] = coreGeometry.rectangleBeatRange(
    selection.drag.startSeconds,
    selection.drag.currentSeconds,
    selection.drag.start.y,
    selection.drag.current.y,
    this.viewport.viewHeight(),
    {
      ...this.viewport.scaleConfig(selection.drag.startFactor ?? this.viewport.factor),
      scale: this.viewport.scaleForArea(selection.area),
    },
    this.viewport.tempo,
  );
  const history = marqueeHistoryKey(this.getSession());
  if (selection.drag.historyKey !== history) {
    // A chart/undo change invalidates the selection captured when the marquee
    // began. Re-evaluate from the rectangle alone so stale indices cannot stay
    // selected while the pointer is still down.
    selection.drag.historyKey = history;
    selection.drag.baselineNotes = undefined;
    selection.drag.baselineEvents = undefined;
    selection.drag.append = false;
    selection.drag.remove = false;
  }
  // The drag stores world-space X and chart-time bounds. Playback changes the
  // viewport origin every frame, but it does not change which chart objects
  // belong to this rectangle. Excluding origin prevents a full multi-line
  // selection query from running once per playback frame while the pointer is
  // stationary.
  const key = `${selection.area}|${left.toFixed(5)}|${right.toFixed(5)}|${bottom.toFixed(5)}|${top.toFixed(5)}|${history}`;
  if (selection.drag.lastSelectionKey === key) {
    return;
  }
  selection.drag.lastSelectionKey = key;
  const session = this.getSession();
  const intentChanged = session.marqueeSelection !== selection.area;
  let modeChanged = false;
  session.beginSelectionNotificationBatch();
  session.marqueeSelection = selection.area;
  if (intentChanged) {
    session.selectionRevision += 1;
  }
  let result: SelectionGestureResult;
  if (selection.area === "notes") {
    result = selectNotesInRectangle(
      this.getSession(),
      {
        left,
        right,
        bottom,
        top,
        lineIndices: visibleSelectionLines(this, selection.area, width),
        append: selection.drag.append,
        remove: selection.drag.remove,
        baseNotes: selection.drag.baselineNotes,
        baseEvents: selection.drag.baselineEvents,
      },
      (lineIndex) => {
        this.refreshIndex(lineIndex);
        return this.cache.noteIndex(lineIndex);
      },
      (note, lineIndex) =>
        this.viewport.noteHorizontal(note.positionX, lineIndex) +
        this.viewport.multiLineViewportOffset(width, "notes"),
      (lineIndex, rangeBottom, rangeTop) =>
        this.cache.noteEntriesInRange(lineIndex, rangeBottom, rangeTop),
    );
  } else {
    result = selectEventsInRectangle(
      this.getSession(),
      {
        left,
        right,
        bottom,
        top,
        selectionDirection:
          (selection.drag.currentWorldX ?? selection.drag.current.x) >=
          (selection.drag.startWorldX ?? selection.drag.start.x)
            ? "forward"
            : "reverse",
        lineIndices: visibleSelectionLines(this, selection.area, width),
        append: selection.drag.append,
        remove: selection.drag.remove,
        baseNotes: selection.drag.baselineNotes,
        baseEvents: selection.drag.baselineEvents,
      },
      eventSelectionGeometry(this, width),
    );
  }
  if (result.changed || result.matched) {
    modeChanged = publishAreaSelectionMode(session, selection.area);
  }
  if (intentChanged && !modeChanged) {
    session.notifySelection();
  }
  session.endSelectionNotificationBatch();
}

/** Cheap identity for a chart/undo change while a live marquee is open. */
export function marqueeHistoryKey(
  session: ReturnType<TimelineSelectionReceiver["getSession"]>,
): string {
  const entries = session.history.entries();
  return `${entries.undo.length}:${entries.redo.length}:${session.chart.judgeLineList?.length ?? 0}`;
}

/** Commit the marquee when the event ends it; false keeps the press live. */
export function finishRectangle(this: TimelineSelectionReceiver, event: PointerEvent): boolean {
  const selection = this.rectangleSelection();
  const sweep = this.sweepSelection();
  if (sweep) {
    if (
      (sweep.drag.pointerId !== undefined && sweep.drag.pointerId !== event.pointerId) ||
      (event.type !== "pointercancel" && ![0, 1, 2].includes(event.button))
    ) {
      return false;
    }
    if (event.type === "pointerdown" && !isShiftLeftPointer(event)) {
      return false;
    }
    this.updateSweep(event);
    const moved = timelineSweepMoved(sweep.drag.start, sweep.drag.current);
    if (!moved && event.type === "pointerup" && !sweep.drag.remove) {
      const session = this.getSession();
      if (sweep.area === "notes") {
        session.selection.clear();
        session.multiLineSelection.clear();
      } else {
        session.eventSelection.clear();
        session.multiEventSelection.clear();
        clearEventSelectionAnchor(session);
      }
      session.selectionMode = "none";
      session.notifySelection();
    }
    sweep.drag.finished = true;
    if (sweep.area === "notes") {
      this.up(event);
    } else {
      this.gestures.eventInteraction.up(event);
    }
    this.workspaceSelection.clear();
    this.changed();
    return true;
  }
  if (
    !selection ||
    (selection.drag.pointerId !== undefined && selection.drag.pointerId !== event.pointerId) ||
    (event.type !== "pointercancel" && ![0, 1, 2].includes(event.button))
  ) {
    return false;
  }
  if (event.type === "pointerdown" && !isShiftLeftPointer(event)) {
    return false;
  }
  if (selection.drag.awaitingEndpoint) {
    selection.drag.awaitingEndpoint = false;
  }
  if (event.type === "pointerdown") {
    // The second Shift click is the endpoint itself; no pointermove is
    // guaranteed between the two clicks, so sample its coordinates directly.
    updateRectangle.call(this, event);
  }
  if (event.type === "pointerup") {
    // A marquee is a two-Shift-click gesture: releasing the first press only
    // freezes its current corner. The next Shift+left pointerdown commits it.
    selection.drag.awaitingEndpoint = true;
    return false;
  }
  refreshRectangleSelection.call(this);
  selection.drag.selectionApplied = true;
  selection.drag.finished = true;
  this.workspaceSelection.clear();
  this.changed();
  return true;
}
