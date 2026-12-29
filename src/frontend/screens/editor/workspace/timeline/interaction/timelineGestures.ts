/**
 * Mutable gesture state for the timeline: active tool, cursor and hover
 * positions, drags, pending placement, clipboard targeting, event rectangles, and the
 * transient drag-preview session.
 *
 * It owns no behavior; the interaction modules read and advance these fields.
 * The active event layer and extended mode are derived from the live session, so
 * there is one layer authority and no second value to synchronize.
 */
import type { EditorSession } from "../../../../../../core/edit/session/session.ts";
import type { SelectionState } from "../../../../../../core/edit/session/selectionHistory.ts";
import { setTimelineDragPreview } from "../../../../../../core/edit/timeline/dragPreviewState.ts";
import type { OverlapPress } from "../../../../../../core/edit/timeline/overlapPress.ts";
import { EXTENDED_EVENT_LAYER } from "../drawing/tracks.ts";
import type {
  TimelinePoint,
  TimelineArea,
  TimelineDrag,
  TimelineNote,
  TimelineEventRect,
  PendingHold,
} from "../../../../../../core/edit/timeline/types.ts";
import type { EventInteractionHandle } from "../drawing/canvas.ts";
import type { Beat } from "../../../../../../core/global/chart/timing/beat.ts";

const EMPTY_EVENT_RECTS: readonly TimelineEventRect[] = [];
const SWEEP_BUCKET_WIDTH = 128;

/** The note or event row under the pointer in an open overlap picker. */
export interface TimelineOverlapHover {
  kind: "notes" | "events";
  lineIndex: number;
  index: number;
  /** Event track key; absent for notes. */
  eventType?: string;
}

/** Current editing mode and transient gestures; reset together when a document changes. */
export class TimelineGestures {
  readonly eventInteraction: EventInteractionHandle;
  tool = 0;
  cursor: TimelinePoint | null = null;
  eventCursor: TimelinePoint | null = null;
  drag: TimelineDrag | null = null;
  /** The pending plain press that may open an overlap menu on release. */
  overlapPress: OverlapPress | null = null;
  pendingHold: PendingHold | null = null;
  /**
   * The document a bulk drag is proposing, or null when no drag is previewing.
   *
   * A real `EditorSession` over the chart the drag would commit; its truthiness
   * means "a drag is previewing".
   */
  preview: EditorSession | null = null;
  /** A chart-only proposal used by a direct single-note drag preview. */
  previewChart: EditorSession["chart"] | null = null;
  clipboardPointer: TimelinePoint | null = null;
  hoverArea?: TimelineArea;
  cursorLineIndex?: number;
  previewMarquee: { start: TimelinePoint; current: TimelinePoint } | null = null;
  /** Apply the latest preview marquee sample at the workspace frame boundary. */
  previewRefresh?: () => void;
  /** Rebuild the chart-only note/event proposal after a frame-driven drag scroll. */
  dragPreviewRefresh?: () => void;
  /** Transient selection-colour highlight for the overlap picker's hovered row. */
  overlapHover: TimelineOverlapHover | null = null;
  /** True while the overlap picker is open; selection paint is suppressed. */
  overlapMenuOpen = false;
  eventRects: TimelineEventRect[] = [];
  eventPlacementType?: string;
  clipboardMode: { mirror?: boolean; keepTime?: boolean } = {};
  scaleAxis: number | null = null;
  scaleAxisLine: number | null = null;
  curvePick: ((note: TimelineNote, index: number, lineIndex: number) => unknown) | null = null;
  curvePickPoint?: ((beat: number | Beat, positionX: number) => unknown) | null;
  curveQuickPick: ((note: TimelineNote, index: number, lineIndex: number) => boolean) | null = null;
  curveGhost?: () => TimelineNote[];
  /**
   * Consume one press as a chart-offset alignment target.
   *
   * Receives the pointer's vertical position in notes-canvas pixels so the
   * handler can require a press on a grid line. Returning true means the press
   * was taken: selection, placement, note hit testing, and drag are all skipped.
   * `lineIndex` is null outside any judge-line panel.
   */
  offsetPick: ((vertical: number, lineIndex: number | null) => boolean) | null = null;
  /** Drop an armed offset pick; wired by the editor that owns the pick state. */
  offsetPickCancel?: () => void;
  previewPick?: (event: PointerEvent) => unknown;
  previewCancel?: () => void;
  onDragScroll?: (seconds: number) => void;
  onWheel: (event: WheelEvent) => boolean = () => false;
  onEvent: (type: string, index: number, beat?: number) => void = () => {};
  onContextMenu: (event: MouseEvent, canvas: HTMLCanvasElement) => void = () => {};
  notify?: (message: string, level?: string) => void;
  private suppressContextMenu = false;

  private readonly getSession: () => EditorSession;
  private selectionHistoryBaseline: SelectionState | null = null;
  private selectionHistorySession: EditorSession | null = null;
  private selectionHistoryChart: EditorSession["chart"] | null = null;
  private eventRectIndexSource: TimelineEventRect[] | null = null;
  private readonly eventRectIndex = new Map<number, TimelineEventRect[]>();
  private eventRectSweepIndexSource: TimelineEventRect[] | null = null;
  private readonly eventRectSweepIndex = new Map<number, TimelineEventRect[]>();
  private eventRectCursor = 0;

  /** The active event layer; the live session is its only owner. */
  get layer(): number {
    return this.getSession().eventLayer;
  }
  set layer(value: number) {
    const session = this.getSession();
    if (session.eventLayer !== value) {
      session.eventLayer = value;
    }
  }

  /** True when the session layer selects the synthetic extended event map. */
  get extended(): boolean {
    return this.layer === EXTENDED_EVENT_LAYER;
  }

  /** Whether one note is the row the open overlap picker is hovering. */
  isNoteOverlapHovered(lineIndex: number, index: number): boolean {
    return (
      this.overlapHover?.kind === "notes" &&
      this.overlapHover.lineIndex === lineIndex &&
      this.overlapHover.index === index
    );
  }

  /** Whether one event is the row the open overlap picker is hovering. */
  isEventOverlapHovered(lineIndex: number, type: string, index: number): boolean {
    return (
      this.overlapHover?.kind === "events" &&
      this.overlapHover.lineIndex === lineIndex &&
      this.overlapHover.eventType === type &&
      this.overlapHover.index === index
    );
  }

  /** Return only the event rectangles in the panel under the pointer. */
  eventRectsForLine(lineIndex: number, multiLine: boolean): readonly TimelineEventRect[] {
    if (this.eventRectIndexSource !== this.eventRects) {
      this.eventRectIndexSource = this.eventRects;
      this.eventRectIndex.clear();
      for (const rectangle of this.eventRects) {
        const key = rectangle.lineIndex ?? -1;
        const bucket = this.eventRectIndex.get(key);
        if (bucket) {
          bucket.push(rectangle);
        } else {
          this.eventRectIndex.set(key, [rectangle]);
        }
      }
    }
    return this.eventRectIndex.get(multiLine ? lineIndex : -1) ?? EMPTY_EVENT_RECTS;
  }

  /** Return event rectangles in the horizontal buckets crossed by a sweep. */
  eventRectsForSweep(
    sweep: { startX: number; endX: number },
    scroll: number,
  ): readonly TimelineEventRect[] {
    if (this.eventRectSweepIndexSource !== this.eventRects) {
      this.eventRectSweepIndexSource = this.eventRects;
      this.eventRectSweepIndex.clear();
      for (const rectangle of this.eventRects) {
        const first = Math.floor(rectangle.x / SWEEP_BUCKET_WIDTH);
        const last = Math.floor((rectangle.x + rectangle.width) / SWEEP_BUCKET_WIDTH);
        for (let bucket = first; bucket <= last; bucket += 1) {
          const bucketRects = this.eventRectSweepIndex.get(bucket);
          if (bucketRects) {
            bucketRects.push(rectangle);
          } else {
            this.eventRectSweepIndex.set(bucket, [rectangle]);
          }
        }
      }
    }
    const left = Math.min(sweep.startX, sweep.endX) - scroll;
    const right = Math.max(sweep.startX, sweep.endX) - scroll;
    const first = Math.floor(left / SWEEP_BUCKET_WIDTH);
    const last = Math.floor(right / SWEEP_BUCKET_WIDTH);
    const candidates: TimelineEventRect[] = [];
    const seen = new Set<TimelineEventRect>();
    for (let bucket = first; bucket <= last; bucket += 1) {
      for (const rectangle of this.eventRectSweepIndex.get(bucket) ?? EMPTY_EVENT_RECTS) {
        if (seen.has(rectangle)) {
          continue;
        }
        seen.add(rectangle);
        candidates.push(rectangle);
      }
    }
    return candidates;
  }

  /** Start a paint pass that reuses the previous frame's event rectangles. */
  beginEventRectFrame(): void {
    this.eventRectCursor = 0;
    this.eventRectIndexSource = null;
    this.eventRectIndex.clear();
    this.eventRectSweepIndexSource = null;
    this.eventRectSweepIndex.clear();
  }

  /** Store one projected event rectangle without allocating when its slot exists. */
  recordEventRect(
    x: number,
    y: number,
    width: number,
    height: number,
    eventIndex: number,
    type: string,
    lineIndex?: number,
  ): TimelineEventRect {
    const slot = this.eventRectCursor++;
    const previous = this.eventRects[slot];
    if (previous) {
      previous.x = x;
      previous.y = y;
      previous.width = width;
      previous.height = height;
      previous.index = eventIndex;
      previous.type = type;
      previous.lineIndex = lineIndex;
      return previous;
    }
    const rectangle = { x, y, width, height, index: eventIndex, type, lineIndex };
    this.eventRects[slot] = rectangle;
    return rectangle;
  }

  /** Finish a paint pass and discard stale rectangles from the prior frame. */
  finishEventRectFrame(): void {
    this.eventRects.length = this.eventRectCursor;
    this.eventRectIndexSource = null;
    this.eventRectIndex.clear();
    this.eventRectSweepIndexSource = null;
    this.eventRectSweepIndex.clear();
  }

  /** Create gestures around the active event-interaction handle and live session. */
  constructor(eventInteraction: EventInteractionHandle, getSession: () => EditorSession) {
    this.eventInteraction = eventInteraction;
    this.getSession = getSession;
  }

  /** Clear a previous drag's one-shot context-menu suppression before a new press. */
  clearContextMenuSuppression(): void {
    this.suppressContextMenu = false;
  }

  /** Suppress the context menu generated by the right-button sweep that just moved. */
  suppressNextContextMenu(): void {
    this.suppressContextMenu = true;
  }

  /** Consume and return the one-shot suppression state for the current context-menu event. */
  consumeContextMenuSuppression(): boolean {
    const suppressed = this.suppressContextMenu;
    this.suppressContextMenu = false;
    return suppressed;
  }

  /** Capture the selection baseline a drag will restore on commit. */
  beginSelectionHistory(session: EditorSession): void {
    session.beginSelectionNotificationBatch();
    this.selectionHistoryBaseline = session.selectionState();
    this.selectionHistorySession = session;
    this.selectionHistoryChart = session.chart;
  }

  /** Record one selection-history entry when the session and chart are unchanged. */
  finishSelectionHistory(session: EditorSession): void {
    const baseline = this.selectionHistoryBaseline;
    const trackedSession = this.selectionHistorySession;
    const trackedChart = this.selectionHistoryChart;
    this.selectionHistoryBaseline = null;
    this.selectionHistorySession = null;
    this.selectionHistoryChart = null;
    if (baseline && trackedSession === session && trackedChart === session.chart) {
      session.recordSelection(undefined, baseline);
    }
    (trackedSession ?? session).endSelectionNotificationBatch();
  }

  /**
   * Cancel only a pending selection gesture while preserving placement state.
   *
   * A Shift/Ctrl click without movement intentionally survives pointerup as the
   * first corner of a two-click marquee. An outside click must be able to drop
   * that corner without also cancelling a pending Hold or event placement.
   */
  cancelSelectionGesture(): boolean {
    const noteDrag = this.drag;
    const eventDrag = this.eventInteraction.drag;
    const hasSelectionGesture =
      noteDrag?.kind === "rectangle" ||
      noteDrag?.kind === "sweep" ||
      eventDrag?.kind === "rectangle" ||
      eventDrag?.kind === "sweep";
    if (!hasSelectionGesture) {
      return false;
    }
    if (noteDrag?.kind === "rectangle" || noteDrag?.kind === "sweep") {
      this.drag = null;
    }
    if (eventDrag?.kind === "rectangle" || eventDrag?.kind === "sweep") {
      this.eventInteraction.drag = null;
    }
    const trackedSession = this.selectionHistorySession;
    this.selectionHistoryBaseline = null;
    this.selectionHistorySession = null;
    this.selectionHistoryChart = null;
    trackedSession?.endSelectionNotificationBatch();
    this.suppressContextMenu = false;
    return true;
  }

  /** Drop pending placement, drags, and preview state. */
  cancelPlacement(): void {
    const trackedSession = this.selectionHistorySession;
    this.pendingHold = null;
    this.eventInteraction.pending = null;
    this.drag = null;
    this.overlapPress = null;
    this.eventInteraction.drag = null;
    this.previewChart = null;
    if (setTimelineDragPreview(null)) {
      trackedSession?.notify("selection");
    }
    this.previewCancel?.();
    this.previewMarquee = null;
    this.selectionHistoryBaseline = null;
    this.selectionHistorySession = null;
    this.selectionHistoryChart = null;
    trackedSession?.endSelectionNotificationBatch();
    this.suppressContextMenu = false;
    // An armed offset pick is a pointer mode of its own, so every cancel path
    // that ends placement or a drag must end it too.
    this.offsetPickCancel?.();
  }

  /** Clear pointer routing state without resetting the selected document. */
  resetModeState(): void {
    this.cancelPlacement();
    this.cursor = null;
    this.eventCursor = null;
    this.clipboardPointer = null;
    this.hoverArea = undefined;
    this.cursorLineIndex = undefined;
    this.eventRects.length = 0;
    this.eventRectCursor = 0;
    this.eventRectIndexSource = null;
    this.eventRectIndex.clear();
  }

  /** Reset every gesture field that belongs to the previous document. */
  resetDocument(): void {
    this.cancelPlacement();
    this.getSession().eventLayer = 0;
    this.cursor = null;
    this.eventCursor = null;
    this.clipboardPointer = null;
    this.cursorLineIndex = undefined;
    this.eventRects.length = 0;
    this.eventRectCursor = 0;
    this.eventRectIndexSource = null;
    this.eventRectIndex.clear();
    this.preview = null;
    this.previewChart = null;
    this.previewMarquee = null;
    this.previewCancel?.();
    this.previewCancel = undefined;
    this.scaleAxis = null;
    this.scaleAxisLine = null;
    this.clipboardMode = {};
    this.overlapHover = null;
    this.overlapMenuOpen = false;
  }
}
