/**
 * Assembles the timeline editing engine from its viewport, gestures, cache,
 * appearance, canvas batches, and the method surface installed from satellite
 * modules.
 *
 * It owns wiring and the public seams; drawing, hit testing, selection, and chart
 * rules stay in their own modules.
 */
import { TimelineViewport } from "../viewport/timelineViewport.ts";
import { TimelineGestures } from "../interaction/timelineGestures.ts";
import { TimelineAppearance } from "../drawing/timelineAppearance.ts";
import { TimelineCache } from "../drawing/timelineCache.ts";
import { setTimelineDragPreview } from "../../../../../../core/edit/timeline/dragPreviewState.ts";
import type { EditorSession } from "../../../../../../core/edit/session/session.ts";
import type { JudgeLineEvent, JudgeLineNote } from "../../../../../../core/global/chart/chart.ts";
import type { TempoMap } from "../../../../../../core/global/chart/timing/tempo.ts";
import { EventInteraction } from "../events/eventInteraction.ts";
import { TimelineEventBatch } from "../events/timelineEventBatch.ts";
import { NoteBatch } from "../../../canvas/noteBatch.ts";
import { TimelineLineBatch } from "../../../canvas/timelineLineBatch.ts";
import { TimelineSolidBatch } from "../../../canvas/timelineSolidBatch.ts";
import { TimelineOverlayBatch } from "../../../canvas/timelineOverlayBatch.ts";
import { TimelineGridRenderDevice } from "../../../canvas/timelineGridRenderDevice.ts";

import { eventColumnsForLine, visibleEventTypesForLine } from "../events/eventColumns.ts";

import {
  type TimelineBindingsState,
  type TimelineCanvasBindingSnapshot,
} from "./timelineBindings.ts";
import type { MultiLineScrollState } from "../multiLine/multiLineScrollBinding.ts";
import type { WorkspaceSelectionManager } from "../../selection/workspaceSelectionManager.ts";

import { timelineMethods } from "../drawing/timelineMethods.ts";
import type { TimelineRuntimeSurface } from "../drawing/timelineReceiver.ts";

/**
 * Timeline's public editing and drawing methods are supplied by the
 * independently testable satellite modules in `timelineMethods.ts`.
 */
export class Timeline {
  readonly viewport: TimelineViewport;
  readonly gestures: TimelineGestures;
  readonly appearance = new TimelineAppearance();
  readonly cache = new TimelineCache();
  /** The layer that draws the beat grid, playhead and lane separators. */
  notesBackdrop: HTMLCanvasElement;
  readonly notesGridBatch: TimelineLineBatch;
  readonly notesGridDevice: TimelineGridRenderDevice;
  notesPlayhead: HTMLCanvasElement;
  readonly notesPlayheadBatch: TimelineLineBatch;
  readonly notesPlayheadDevice: TimelineGridRenderDevice;
  notesCanvas: HTMLCanvasElement;
  readonly noteBatch: NoteBatch;
  readonly noteSolidBatch: TimelineSolidBatch;
  notesCue: HTMLCanvasElement;
  /** External left gutter that paints beat numbers outside the editing fields. */
  beatRuler: HTMLCanvasElement;
  /** The event field's own backdrop layer; see `notesBackdrop`. */
  eventsBackdrop: HTMLCanvasElement;
  readonly eventsGridBatch: TimelineLineBatch;
  readonly eventsGridDevice: TimelineGridRenderDevice;
  eventsPlayhead: HTMLCanvasElement;
  readonly eventsPlayheadBatch: TimelineLineBatch;
  readonly eventsPlayheadDevice: TimelineGridRenderDevice;
  eventsCanvas: HTMLCanvasElement;
  readonly eventBatch: TimelineEventBatch;
  readonly eventOverlayBatch: TimelineOverlayBatch;
  /**
   * The document to draw and hit-test: the live session, or — while a bulk drag is in
   * progress — the proposal that drag would commit. Every drawing function, hit test and
   * overlay reads this, so there is one answer to "which chart is on screen" while a drag is
   * previewing. The proposal is published through `setPreview`; nothing mutates the live
   * session to fake one.
   */
  getSession: () => EditorSession;
  /**
   * Events an active editor preview removes from its result. The event layer
   * skips them visually while the preview is on; the chart itself is untouched.
   */
  hiddenEvents?: ReadonlySet<JudgeLineEvent>;
  /** Notes an active editor preview replaces; the note layer skips them visually. */
  hiddenNotes?: ReadonlySet<JudgeLineNote>;

  /**
   * Note ids selected by other room members, rendered with the collaboration tint.
   *
   * Presence owns the set; the timeline only reads it while drawing so remote
   * selection never enters document history.
   */
  remoteSelectedNoteIds: ReadonlySet<string> = new Set();

  /** Event ids selected by other room members, rendered with the collaboration tint. */
  remoteSelectedEventIds: ReadonlySet<string> = new Set();

  /** Replace the remote note-selection set and repaint when it changed. */
  setRemoteSelectedNoteIds(ids: ReadonlySet<string>): void {
    if (this.disposed) {
      this.remoteSelectedNoteIds = new Set();
      return;
    }
    const previous = this.remoteSelectedNoteIds;
    if (previous.size === ids.size && [...ids].every((id) => previous.has(id))) {
      return;
    }
    this.remoteSelectedNoteIds = new Set(ids);
    this.changed();
  }

  /** Replace the remote event-selection set and repaint when it changed. */
  setRemoteSelectedEventIds(ids: ReadonlySet<string>): void {
    if (this.disposed) {
      this.remoteSelectedEventIds = new Set();
      return;
    }
    const previous = this.remoteSelectedEventIds;
    if (previous.size === ids.size && [...ids].every((id) => previous.has(id))) {
      return;
    }
    this.remoteSelectedEventIds = new Set(ids);
    this.changed();
  }

  changed: () => void;
  /** Revision for the retained selection overlay, independent of content. */
  selectionOverlayRevision = 0;

  /** The injected live session, kept apart so the preview cannot replace it. */
  private readonly liveSession: () => EditorSession;

  private readonly canvasBindings: TimelineCanvasBindingSnapshot;
  private readonly bindingState: TimelineBindingsState;
  private disposed = false;
  renderRevision = 0;
  readonly workspaceSelection: WorkspaceSelectionManager;

  /** Assemble the timeline engine over its canvases, session accessors, and bindings. */
  constructor(
    notesCanvas: HTMLCanvasElement,
    noteBatchCanvas: HTMLCanvasElement,
    eventsCanvas: HTMLCanvasElement,
    eventBatchCanvas: HTMLCanvasElement,
    getSession: () => EditorSession,
    getTempo: () => TempoMap,
    onEvent: (type: string, index: number, beat?: number) => void,
    changed: () => void,
    bindingState: TimelineBindingsState,
    multiLineScrollState: MultiLineScrollState,
    reportError: (error: unknown) => void = console.error,
    onContextMenu: (event: MouseEvent, canvas: HTMLCanvasElement) => void = () => {},
    notesBackdropCanvas: HTMLCanvasElement,
    eventsBackdropCanvas: HTMLCanvasElement,
    notesPlayheadCanvas: HTMLCanvasElement,
    eventsPlayheadCanvas: HTMLCanvasElement,
    notesGridBatchCanvas: HTMLCanvasElement,
    notesPlayheadBatchCanvas: HTMLCanvasElement,
    eventsGridBatchCanvas: HTMLCanvasElement,
    eventsPlayheadBatchCanvas: HTMLCanvasElement,
    noteSolidBatchCanvas: HTMLCanvasElement,
    notesCueCanvas: HTMLCanvasElement,
    beatRulerCanvas: HTMLCanvasElement,
    eventOverlayBatchCanvas: HTMLCanvasElement,
    workspaceSelection: WorkspaceSelectionManager,
  ) {
    this.workspaceSelection = workspaceSelection;
    this.notesCanvas = notesCanvas;
    this.notesBackdrop = notesBackdropCanvas;
    this.notesPlayhead = notesPlayheadCanvas;
    this.notesGridBatch = new TimelineLineBatch(notesGridBatchCanvas);
    this.notesGridDevice = new TimelineGridRenderDevice(this.notesGridBatch);
    this.notesPlayheadBatch = new TimelineLineBatch(notesPlayheadBatchCanvas);
    this.notesPlayheadDevice = new TimelineGridRenderDevice(this.notesPlayheadBatch);
    this.noteBatch = new NoteBatch(noteBatchCanvas, "timeline");
    this.noteSolidBatch = new TimelineSolidBatch(noteSolidBatchCanvas);
    this.notesCue = notesCueCanvas;
    this.beatRuler = beatRulerCanvas;
    this.eventsCanvas = eventsCanvas;
    this.eventsBackdrop = eventsBackdropCanvas;
    this.eventsPlayhead = eventsPlayheadCanvas;
    this.eventsGridBatch = new TimelineLineBatch(eventsGridBatchCanvas);
    this.eventsGridDevice = new TimelineGridRenderDevice(this.eventsGridBatch);
    this.eventsPlayheadBatch = new TimelineLineBatch(eventsPlayheadBatchCanvas);
    this.eventsPlayheadDevice = new TimelineGridRenderDevice(this.eventsPlayheadBatch);
    this.eventBatch = new TimelineEventBatch(eventBatchCanvas);
    this.eventOverlayBatch = new TimelineOverlayBatch(eventOverlayBatchCanvas);
    this.liveSession = getSession;
    this.getSession = () => this.getPreviewSession() ?? this.liveSession();
    this.viewport = new TimelineViewport(
      notesCanvas,
      eventsCanvas,
      this.getSession,
      getTempo,
      (lineIndex) => {
        const session = this.getSession();
        return eventColumnsForLine(session, lineIndex ?? session.lineIndex, this.gestures.extended);
      },
      this.appearance,
      multiLineScrollState,
    );
    this.gestures = new TimelineGestures(new EventInteraction(this, reportError), () =>
      this.liveSession(),
    );
    this.gestures.dragPreviewRefresh = () => this.refreshDragPreview();
    this.gestures.onEvent = onEvent;
    this.changed = () => {
      this.renderRevision += 1;
      changed();
    };
    this.gestures.onContextMenu = onContextMenu;
    this.bindingState = bindingState;

    const canvasBindings = (canvas: HTMLCanvasElement) => ({
      wheel: (event: WheelEvent) => {
        if (this.disposed) {
          return false;
        }
        event.preventDefault();
        // A wheel can arrive before a coalesced pointermove. Keep the guide
        // pointer in sync with the actual wheel target so the final seek frame
        // does not lose its nearby-only reveal state.
        const rectangle = canvas.getBoundingClientRect();
        const pointer = {
          x: event.clientX - rectangle.left,
          y: event.clientY - rectangle.top,
        };
        // Synthetic/programmatic wheel events may report (0, 0), which is
        // outside a canvas mounted below the toolbar. Do not replace a valid
        // hover point with that sentinel or the whole guide field fades out.
        if (
          pointer.x >= 0 &&
          pointer.x <= canvas.clientWidth &&
          pointer.y >= 0 &&
          pointer.y <= canvas.clientHeight
        ) {
          if (canvas === notesCanvas) {
            this.gestures.cursor = pointer;
            this.gestures.hoverArea = "notes";
          } else {
            this.gestures.eventCursor = pointer;
            this.gestures.hoverArea = "events";
          }
        }
        const changed = this.gestures.onWheel(event);
        // The guide pointer is visual state even when a small trackpad delta
        // has not accumulated into a seek notch yet.
        this.changed();
        return changed;
      },
      contextMenu: (event: MouseEvent) => {
        if (this.disposed) {
          return;
        }
        event.preventDefault();
        if (this.gestures.consumeContextMenuSuppression()) {
          return;
        }
        this.gestures.onContextMenu(event, canvas);
      },
    });
    const eventCanvasBindings = canvasBindings(eventsCanvas);
    this.canvasBindings = {
      notes: {
        ...canvasBindings(notesCanvas),
        pointerMove: (event) => {
          if (!this.disposed) {
            this.move(event);
          }
        },
        pointerLeave: () => {
          if (this.disposed) {
            return;
          }
          if (!this.gestures.drag) {
            this.gestures.cursor = null;
          }
          if (this.gestures.hoverArea === "notes") {
            this.gestures.hoverArea = undefined;
          }
          this.changed();
        },
        pointerDown: (event) => {
          if (!this.disposed) {
            this.gestures.clearContextMenuSuppression();
            this.gestures.beginSelectionHistory(this.getSession());
            this.down(event);
          }
        },
        pointerUp: (event) => {
          if (!this.disposed) {
            this.up(event);
            this.gestures.finishSelectionHistory(this.getSession());
          }
        },
        pointerCancel: () => {
          if (this.disposed) {
            return;
          }
          this.gestures.drag = null;
          this.gestures.previewChart = null;
          if (setTimelineDragPreview(null)) {
            this.getSession().notify("selection");
          }
          this.gestures.finishSelectionHistory(this.getSession());
          this.changed();
        },
      },
      events: {
        ...eventCanvasBindings,
        pointerDown: (event) => {
          if (!this.disposed) {
            this.gestures.clearContextMenuSuppression();
            this.gestures.beginSelectionHistory(this.getSession());
            this.gestures.eventInteraction.down(event);
          }
        },
        pointerMove: (event) => {
          if (!this.disposed) {
            this.gestures.eventInteraction.move(event);
          }
        },
        pointerUp: (event) => {
          if (!this.disposed) {
            this.gestures.eventInteraction.up(event);
            this.gestures.finishSelectionHistory(this.getSession());
          }
        },
        pointerCancel: () => {
          if (this.disposed) {
            return;
          }
          this.gestures.eventInteraction.drag = null;
          this.gestures.previewChart = null;
          if (setTimelineDragPreview(null)) {
            this.getSession().notify("selection");
          }
          this.gestures.finishSelectionHistory(this.getSession());
          this.changed();
        },
        pointerLeave: () => {
          if (!this.disposed && !this.gestures.eventInteraction.drag) {
            this.gestures.eventCursor = null;
            if (this.gestures.hoverArea === "events") {
              this.gestures.hoverArea = undefined;
            }
            this.changed();
          }
        },
      },
    };
    bindingState.canvas.set(this.canvasBindings);
  }

  /** Release batches, caches, and the published canvas bindings. */
  dispose(): void {
    this.disposed = true;
    this.cache.clear();
    this.noteBatch.dispose();
    this.noteSolidBatch.dispose();
    this.notesGridBatch.dispose();
    this.notesPlayheadBatch.dispose();
    this.eventBatch.dispose();
    this.eventOverlayBatch.dispose();
    this.eventsGridBatch.dispose();
    this.eventsPlayheadBatch.dispose();
    this.gestures.resetDocument();
    if (this.bindingState.canvas.get() === this.canvasBindings) {
      this.bindingState.canvas.set(null);
    }
  }

  /** Drop preview, caches, viewport origin, and gestures for a new document. */
  resetDocument(): void {
    this.setPreview(null);
    this.cache.clear();
    this.notesGridBatch.clear();
    this.eventsGridBatch.clear();
    this.viewport.reset();
    this.viewport.resetMultiLineScroll();
    this.gestures.resetDocument();
    this.changed();
  }

  /** Reset transient routing and cached geometry when the visible timeline mode changes. */
  resetModeState(): void {
    this.gestures.resetModeState();
    this.cache.clear();
    this.notesGridBatch.clear();
    this.eventsGridBatch.clear();
    this.viewport.resetModeState();
    this.changed();
  }

  /**
   * Publish (or clear) the proposal a bulk drag is showing.
   *
   * The session is real and self-contained, so callers can compare it by
   * identity. Passing `null` restores the live session as the drawing source.
   */
  setPreview(preview: EditorSession | null): void {
    this.gestures.preview = preview;
    this.gestures.previewChart = null;
  }

  /** Publish or clear a chart-only proposal for a direct note drag. */
  setPreviewChart(previewChart: EditorSession["chart"] | null): void {
    this.gestures.previewChart = previewChart;
  }

  /**
   * Return the session currently proposed by a bulk drag, or null when the
   * timeline is live. Drawing and hit testing should use `getSession()`.
   */
  getPreviewSession(): EditorSession | null {
    return this.gestures.preview;
  }

  /** Return the chart proposed by a direct note drag, without replacing timeline state. */
  getPreviewChart(): EditorSession["chart"] | null {
    return this.gestures.previewChart;
  }

  /** Selectable storage tracks for the active line and layer mode. */
  get eventTypes(): string[] {
    const session = this.getSession();
    return visibleEventTypesForLine(session, session.lineIndex, this.gestures.extended);
  }

  /** Painted display columns for the active line and layer mode. */
  get eventColumns(): string[] {
    const session = this.getSession();
    return eventColumnsForLine(session, session.lineIndex, this.gestures.extended);
  }
}

/** Satellite implementations remain visible on the public Timeline surface. */
export interface Timeline extends TimelineRuntimeSurface {}

Object.assign(Timeline.prototype, timelineMethods);
