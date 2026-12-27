/**
 * The timeline's view types: points, notes, event lanes, drag state and cached
 * line indexes.
 *
 * These are the shapes the drawing and interaction modules exchange; chart
 * types are reused where they already fit, and `positionX` is required on a
 * timeline note because the renderer cannot draw one without it.
 */
import type { IntervalIndex, IntervalEntry } from "../../utils/intervalIndex.ts";
import type { JudgeLineEvent, JudgeLineNote, LineEventLayer } from "../../global/chart/chart.ts";
import type { Beat } from "../../global/chart/timing/beat.ts";

export type TimelineArea = "notes" | "events";

export interface TimelinePoint {
  x: number;
  y: number;
}

/** Geometry captured when a pointer drag starts and held until that drag ends. */
export interface TimelineDragGeometry {
  /** The canvas's document-space left edge at drag start. */
  left: number;
  /** The canvas's document-space top edge at drag start. */
  top: number;
  /** The canvas width used for multi-line panel calculations at drag start. */
  width: number;
  /** The note panel width used for horizontal drag deltas at drag start. */
  panelWidth: number;
  /** The time scale used for vertical drag deltas at drag start. */
  scale: number;
  /** The projected timeline height used for edge-time calculations at drag start. */
  viewHeight: number;
}

export type TimelineNote = JudgeLineNote & {
  positionX: number;
  tint?: number[];
  /** The chart already holds this curve anchor; the ghost must not draw it twice. */
  existing?: boolean;
};

/** The note anchor `timeline.curvePick` hands back to the curve editor. */
export interface CurveAnchor {
  startTime: Beat;
  positionX: number;
  type: number;
}

export type TimelineEventLayer = LineEventLayer & Record<string, JudgeLineEvent[] | undefined>;

export interface TimelineEventRect {
  x: number;
  y: number;
  width: number;
  height: number;
  index: number;
  type: string;
  lineIndex?: number;
}

export type TimelineNoteEntry = IntervalEntry<TimelineNote> & { lineIndex: number };

/** Visible event entry with its already-projected invalid-range flag. */
export type TimelineEventEntry = IntervalEntry<JudgeLineEvent> & { invalid: boolean };

export interface NoteIndex {
  notes: TimelineNote[];
  index: IntervalIndex<TimelineNote>;
}

export interface PendingHold {
  /** Exact beat of the first click, so the finished Hold keeps its grid value. */
  beat: Beat;
  positionX: number;
  lineIndex: number;
}

export interface MultiLineScroll {
  notes: number;
  events: number;
}

export interface MultiLineZoom {
  notes: number;
  events: number;
}

interface DragCommon {
  /** Pointer id and button that own this active gesture. */
  pointerId?: number;
  button?: number;
  start: TimelinePoint;
  current: TimelinePoint;
  /** Layout geometry frozen for pointer drags that must survive a relayout. */
  geometry?: TimelineDragGeometry;
  scrolled?: boolean;
  /** Accumulated seconds moved by timeline edge auto-scroll during this drag. */
  scrollSeconds?: number;
  finished?: boolean;
  currentWorldX?: number;
  startWorldX?: number;
  startSeconds?: number;
  currentSeconds?: number;
  lastSelectionKey?: string;
  startFactor?: number;
  lineIndex?: number;
  /** A Z-prekey edge press, which commits even when the pointer never moves. */
  prekey?: boolean;
}

export interface MoveDrag extends DragCommon {
  kind: "move" | "startTime" | "endTime";
  anchor: number;
  /** True until the pressed pointer crosses the drag threshold. */
  armed?: boolean;
  originSeconds?: number;
  /** A selected target to collapse to when the press ends without movement. */
  clickSelection?: { lineIndex: number; index: number };
}

export interface PanDrag extends DragCommon {
  kind: "multi-pan";
  /** Plain press that pans: a release without movement clears the selection. */
  clearOnClick?: boolean;
}

export interface RectangleDrag extends DragCommon {
  kind: "rectangle";
  area?: TimelineArea;
  append?: boolean;
  remove?: boolean;
  /** The first Shift+click ended in place and awaits a second Shift+click. */
  awaitingEndpoint?: boolean;
  /** History signature when the gesture began; a change resets a stale baseline. */
  historyKey?: string;
  /** Selection that existed when a Shift/Ctrl marquee began. */
  baselineNotes?: ReadonlyMap<number, ReadonlySet<number>>;
  /** Event selection that existed when a Shift/Ctrl marquee began. */
  baselineEvents?: ReadonlyMap<number, ReadonlySet<string>>;
  /** True after the endpoint refresh has already applied the final rectangle. */
  selectionApplied?: boolean;
}

/** A pointer path that adds to or removes from one timeline area. */
export interface SweepDrag extends DragCommon {
  kind: "sweep";
  area: TimelineArea;
  /** Pointer button that started the sweep; 2 is the context-menu gesture. */
  button?: number;
  remove?: boolean;
  /** Whether the path crossed the click tolerance. */
  sweepMoved?: boolean;
  /** The last point already applied to the selection model. */
  lastSweepPoint?: TimelinePoint;
  /** The last world-space X already applied to the selection model. */
  lastSweepWorldX?: number;
  /** Screen-space samples used to paint the transient path. */
  sweepPoints?: TimelinePoint[];
}

export type TimelineDrag = MoveDrag | PanDrag | RectangleDrag | SweepDrag;

export interface EventMoveDrag extends DragCommon {
  kind: "move" | "startTime" | "endTime";
  type?: string;
  index?: number;
  anchor?: number[];
  originSeconds?: number;
}

/**
 * The event lanes carry the same drag kinds as the note lanes, except for the
 * move anchor: a selected event anchors on a beat tuple (`number[]`) while a
 * note anchors on a position index (`number`), so only that one variant is
 * declared twice. Everything else is the same shape and the same name.
 */
export type TimelineEventDrag = EventMoveDrag | PanDrag | RectangleDrag | SweepDrag;
