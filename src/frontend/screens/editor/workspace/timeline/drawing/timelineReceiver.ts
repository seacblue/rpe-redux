/**
 * Structural seam shared by the Timeline class and its drawing/interaction
 * satellite modules; the runtime supplies these fields to every method.
 */
import type { EditorSession } from "../../../../../../core/edit/session/session.ts";
import type { JudgeLineEvent, JudgeLineNote } from "../../../../../../core/global/chart/chart.ts";
import type { TimelineAppearance } from "./timelineAppearance.ts";
import type { TimelineCache } from "./timelineCache.ts";
import type { TimelineGestures } from "../interaction/timelineGestures.ts";
import type { TimelineViewport } from "../viewport/timelineViewport.ts";
import type { TimelineMethodSurface } from "./timelineMethods.ts";
import type { TimelineEventBatch } from "../events/timelineEventBatch.ts";
import type { NoteBatch } from "../../../canvas/noteBatch.ts";
import type { TimelineLineBatch } from "../../../canvas/timelineLineBatch.ts";
import type { TimelineSolidBatch } from "../../../canvas/timelineSolidBatch.ts";
import type { TimelineOverlayBatch } from "../../../canvas/timelineOverlayBatch.ts";
import type { TimelineGridRenderDevice } from "../../../canvas/timelineGridRenderDevice.ts";
import type { WorkspaceSelectionManager } from "../../selection/workspaceSelectionManager.ts";

/**
 * Structural seam shared by the Timeline class and its independently
 * importable drawing/interaction modules.
 *
 * The drawing and interaction methods arrive through `TimelineMethodSurface`,
 * which derives them from the satellite implementations themselves. Restating
 * them here would be a second copy of that surface, free to drift.
 */
export interface TimelineRuntimeSurface extends TimelineMethodSurface {
  readonly viewport: TimelineViewport;
  readonly gestures: TimelineGestures;
  readonly workspaceSelection: WorkspaceSelectionManager;
  readonly appearance: TimelineAppearance;
  readonly cache: TimelineCache;
  notesBackdrop: HTMLCanvasElement;
  notesGridBatch: TimelineLineBatch;
  notesGridDevice: TimelineGridRenderDevice;
  notesPlayhead: HTMLCanvasElement;
  notesPlayheadBatch: TimelineLineBatch;
  notesPlayheadDevice: TimelineGridRenderDevice;
  notesCanvas: HTMLCanvasElement;
  notesCue: HTMLCanvasElement;
  beatRuler: HTMLCanvasElement;
  noteBatch: NoteBatch;
  noteSolidBatch: TimelineSolidBatch;
  eventsBackdrop: HTMLCanvasElement;
  eventsGridBatch: TimelineLineBatch;
  eventsGridDevice: TimelineGridRenderDevice;
  eventsPlayhead: HTMLCanvasElement;
  eventsPlayheadBatch: TimelineLineBatch;
  eventsPlayheadDevice: TimelineGridRenderDevice;
  eventsCanvas: HTMLCanvasElement;
  eventBatch: TimelineEventBatch;
  eventOverlayBatch: TimelineOverlayBatch;
  getSession: () => EditorSession;
  getPreviewSession(): EditorSession | null;
  getPreviewChart(): EditorSession["chart"] | null;
  setPreviewChart(previewChart: EditorSession["chart"] | null): void;
  /** Events an active editor preview removes; the event layer skips them visually. */
  hiddenEvents?: ReadonlySet<JudgeLineEvent>;
  /** Notes an active editor preview replaces; the note layer skips them visually. */
  hiddenNotes?: ReadonlySet<JudgeLineNote>;
  /** Note ids another room member selected, drawn with the collaboration tint. */
  readonly remoteSelectedNoteIds: ReadonlySet<string>;
  /** Event ids another room member selected, drawn with the collaboration tint. */
  readonly remoteSelectedEventIds: ReadonlySet<string>;
  changed: () => void;
  eventTypes: string[];
}

/** The shared state needed by pointer-driven timeline gestures. */
export type TimelineGestureReceiver = Pick<
  TimelineRuntimeSurface,
  "gestures" | "viewport" | "changed"
>;

/** The drawing contract for the shared grid and multi-line grid labels. */
export type TimelineGridReceiver = Pick<
  TimelineRuntimeSurface,
  | "appearance"
  | "cache"
  | "eventsGridBatch"
  | "eventsGridDevice"
  | "eventsPlayheadBatch"
  | "eventsPlayheadDevice"
  | "getSession"
  | "gridForLine"
  | "gestures"
  | "notesGridBatch"
  | "notesGridDevice"
  | "notesBackdrop"
  | "eventsBackdrop"
  | "notesPlayheadBatch"
  | "notesPlayheadDevice"
  | "viewport"
>;

/** The drawing contract for the external left beat ruler. */
export type TimelineBeatRulerReceiver = Pick<
  TimelineRuntimeSurface,
  "beatRuler" | "cache" | "eventsCanvas" | "getSession" | "notesCanvas" | "viewport"
>;

/** The contract used while resolving a rectangle selection. */
export type TimelineSelectionReceiver = Pick<
  TimelineRuntimeSurface,
  | "workspaceSelection"
  | "appearance"
  | "changed"
  | "cache"
  | "eventTypes"
  | "eventsCanvas"
  | "finishRectangle"
  | "beginRectangleSelection"
  | "getSession"
  | "hit"
  | "gestures"
  | "notesCanvas"
  | "refreshIndex"
  | "rectangleSelection"
  | "sweepSelection"
  | "updateSweep"
  | "up"
  | "viewport"
>;

/** The note hit-test contract; it cannot see event drawing or placement commands. */
export type TimelineNoteHitTestReceiver = Pick<
  TimelineRuntimeSurface,
  "appearance" | "cache" | "getSession" | "notesCanvas" | "refreshIndex" | "visible" | "viewport"
>;

/** The note insertion contract used by keyboard/menu placement. */
export type TimelineNoteInsertionReceiver = Pick<
  TimelineRuntimeSurface,
  "changed" | "gestures" | "getSession" | "notesCanvas" | "viewport"
>;

/** The event pointer interaction contract: hit testing, placement, and edge drags. */
export type TimelineEventInteractionReceiver = Pick<
  TimelineRuntimeSurface,
  | "appearance"
  | "cache"
  | "eventBatch"
  | "eventsCanvas"
  | "getSession"
  | "eventTypes"
  | "setPreviewChart"
  | "changed"
  | "finishRectangle"
  | "rectangleSelection"
  | "sweepSelection"
  | "rectangleTimes"
  | "updateSweep"
> & {
  gestures: Pick<
    TimelineRuntimeSurface["gestures"],
    | "eventRects"
    | "eventRectsForLine"
    | "eventCursor"
    | "cursorLineIndex"
    | "layer"
    | "notify"
    | "hoverArea"
    | "clipboardPointer"
    | "tool"
    | "previewPick"
    | "overlapHover"
    | "overlapMenuOpen"
    | "isEventOverlapHovered"
    | "suppressNextContextMenu"
  >;
  viewport: Pick<
    TimelineRuntimeSurface["viewport"],
    | "eventTypesForLine"
    | "eventBarWidth"
    | "factorForLine"
    | "lineIndexAt"
    | "panelWidth"
    | "panelIndex"
    | "panelStride"
    | "multiLineViewportOffset"
    | "panMultiLine"
    | "eventBeatAt"
    | "eventBeatAtTriple"
    | "gridCount"
    | "point"
    | "panelCount"
    | "timeAt"
    | "tempo"
    | "snapY"
    | "origin"
    | "viewHeight"
    | "judgementOffset"
    | "scale"
    | "scaleForArea"
    | "multiLineScroll"
    | "eventColumnBounds"
    | "eventInset"
    | "verticalForLine"
    | "eventVertical"
    | "division"
    | "visiblePanelRange"
  >;
};

/** The note pointer interaction contract. */
export type TimelineNoteInteractionReceiver = Pick<
  TimelineRuntimeSurface,
  | "addAtCursor"
  | "appearance"
  | "cache"
  | "changed"
  | "finishRectangle"
  | "gestures"
  | "getSession"
  | "hit"
  | "movedNote"
  | "notesCanvas"
  | "rectangleTimes"
  | "refreshIndex"
  | "setPreviewChart"
  | "updateSweep"
  | "viewport"
  | "visible"
>;

/** The note canvas drawing contract. */
export type TimelineNoteDrawingReceiver = Pick<
  TimelineRuntimeSurface,
  | "appearance"
  | "cache"
  | "drawBeatRuler"
  | "drawCurveGhost"
  | "drawEvents"
  | "drawMultiLinePanelLabels"
  | "drawMultiLineGrid"
  | "drawMultiLineNotes"
  | "eventTypes"
  | "getPreviewSession"
  | "getSession"
  | "gestures"
  | "grid"
  | "movedNote"
  | "noteBatch"
  | "noteSolidBatch"
  | "notesBackdrop"
  | "notesGridBatch"
  | "notesCanvas"
  | "notesCue"
  | "hiddenNotes"
  | "remoteSelectedNoteIds"
  | "rectangleStart"
  | "viewport"
  | "visible"
>;

/** The minimal contract for rendering curve ghosts above notes. */
export type TimelineCurveGhostReceiver = Pick<
  TimelineRuntimeSurface,
  "appearance" | "cache" | "gestures" | "noteBatch" | "viewport"
>;

/** The lightweight moving overlay shared by notes and events timelines. */
export type TimelinePlayheadDrawingReceiver = Pick<
  TimelineRuntimeSurface,
  | "drawMultiLineGrid"
  | "eventsPlayhead"
  | "eventsPlayheadBatch"
  | "getSession"
  | "grid"
  | "notesPlayhead"
  | "notesPlayheadBatch"
  | "viewport"
>;

/** The event canvas drawing contract. */
export type TimelineEventDrawingReceiver = Pick<
  TimelineRuntimeSurface,
  | "appearance"
  | "cache"
  | "drawMultiLineEvents"
  | "drawMultiLineGrid"
  | "drawShaderEvents"
  | "eventTypes"
  | "eventBatch"
  | "eventOverlayBatch"
  | "eventsBackdrop"
  | "eventsGridBatch"
  | "eventsCanvas"
  | "getPreviewSession"
  | "getSession"
  | "gestures"
  | "grid"
  | "hiddenEvents"
  | "rectangleStart"
  | "remoteSelectedEventIds"
  | "viewport"
>;

/** The event overlay contract, without event-canvas pointer interaction. */
export type TimelineEventOverlayReceiver = Pick<
  TimelineRuntimeSurface,
  | "appearance"
  | "cache"
  | "eventOverlayBatch"
  | "getSession"
  | "gestures"
  | "remoteSelectedEventIds"
  | "viewport"
>;

/** The pending event preview contract: placement geometry plus the shared event-bar resources. */
export type TimelinePendingEventReceiver = Pick<
  TimelineRuntimeSurface,
  "appearance" | "cache" | "eventBatch" | "getSession"
> & {
  readonly gestures: Pick<TimelineGestures, "eventCursor">;
  readonly viewport: Pick<
    TimelineViewport,
    | "eventBarWidth"
    | "eventBeatAt"
    | "eventBeatAtTriple"
    | "eventInset"
    | "eventTypesForLine"
    | "eventVertical"
    | "multiLineViewportOffset"
    | "panelIndex"
    | "panelStride"
    | "panelWidth"
    | "verticalForLine"
    | "viewHeight"
  >;
};

/** The event-layer status contract used by the layer-button surface. */
export type TimelineLayerReceiver = Pick<
  TimelineRuntimeSurface,
  "cache" | "cancelPlacement" | "eventTypes" | "gestures" | "notesCanvas" | "viewport"
>;

/** The viewport-only contract used by the multi-line scroll control. */
export type TimelineScrollReceiver = Pick<TimelineRuntimeSurface, "viewport">;
