/**
 * Projects timeline coordinates into the visible note/event viewport.
 *
 * It combines scale, scroll, grid, and multi-line layout inputs for canvas
 * drawing and gestures. It owns no chart mutation or DOM lookup; the timeline
 * assembly supplies the session and receives invalidation through its receiver.
 */
import type { TempoMap } from "../../../../../../core/global/chart/timing/tempo.ts";
import { tempoForBpmFactor } from "../../../../../../core/global/chart/timing/tempo.ts";
import type { EditorSession } from "../../../../../../core/edit/session/session.ts";
import type {
  TimelinePanelLayout,
  TimelineScale,
} from "../../../../../../core/edit/timeline/timelineCoordinates.ts";
import {
  clampMultiLineWindowWidth,
  MULTI_LINE_WINDOW_WIDTH_DEFAULT,
  multiLineWidthRatio,
  normalizeNoteTimelineCameraX,
  TIMELINE_NOTE_BASE_SCALE,
} from "../../../../../../core/edit/timeline/timelineCoordinates.ts";
import {
  clampTimelineScale,
  TIMELINE_SCALE_DEFAULT,
} from "../../../../../../core/edit/timeline/timelineScale.ts";
import type {
  MultiLineScroll,
  MultiLineZoom,
  TimelineArea,
} from "../../../../../../core/edit/timeline/types.ts";
import type { TimelineAppearance } from "../drawing/timelineAppearance.ts";
import type { readEditorDisplaySettings } from "../../../../settings/editorDisplaySettings.ts";
import * as timelineGeometry from "./timelineGeometry.ts";
import type { TimelineViewportReceiver } from "./timelineViewportReceiver.ts";
import type { MultiLineScrollState } from "../multiLine/multiLineScrollBinding.ts";
import { syncMultiLineChrome as publishMultiLineChrome } from "../multiLine/multiLineChrome.ts";
import { multiLinePanelScale, multiLineScale } from "../multiLine/multiLinePresentation.ts";
import { LAYOUT_REFERENCE_WIDTH } from "../../../../../../core/shell/layoutProportions.ts";

type ViewportSettings = Pick<
  ReturnType<typeof readEditorDisplaySettings>["timeline"],
  | "cameraX"
  | "exclusiveRatio"
  | "gridCount"
  | "scale"
  | "division"
  | "snapX"
  | "snapY"
  | "multiLineWindowWidth"
  | "scrollSpeed"
  | "judgementOffset"
>;

type TimelineCanvasBounds = Pick<HTMLCanvasElement, "clientWidth"> & {
  getBoundingClientRect?: () => { left: number; right: number; width: number };
};

/** Return the visible union width of the note and event timeline canvases. */
export function timelineSurfaceWidth(
  notesCanvas: TimelineCanvasBounds,
  eventsCanvas: TimelineCanvasBounds,
): number {
  const canvases = [notesCanvas, eventsCanvas];
  const rectangles = canvases
    .map((canvas) => canvas.getBoundingClientRect?.())
    .filter(
      (rectangle): rectangle is { left: number; right: number; width: number } =>
        rectangle !== undefined &&
        Number.isFinite(rectangle.left) &&
        Number.isFinite(rectangle.right),
    );
  if (rectangles.length > 0) {
    const left = Math.min(...rectangles.map((rectangle) => rectangle.left));
    const right = Math.max(...rectangles.map((rectangle) => rectangle.right));
    if (right > left) {
      return right - left;
    }
  }
  return canvases.reduce((width, canvas) => width + Math.max(0, canvas.clientWidth), 0);
}

/** Return the local beat delta represented by one pixel at a timeline origin. */
export function beatsPerPixelAtOrigin(
  tempo: Pick<TempoMap, "beat" | "seconds">,
  origin: number,
  scale: number,
  factor = 1,
): number {
  if (!Number.isFinite(scale) || scale <= 0 || !Number.isFinite(origin)) {
    return Number.POSITIVE_INFINITY;
  }
  const localTempo = tempoForBpmFactor(tempo, factor);
  const originSeconds = localTempo.seconds(origin);
  const nextBeat = localTempo.beat(originSeconds + 1 / scale);
  const delta = nextBeat - origin;
  return Number.isFinite(delta) && delta > 0 ? delta : Number.POSITIVE_INFINITY;
}

/** Return the origin that places beat zero at the top of a timeline viewport. */
export function minimumTimelineBeatAtTop(
  tempo: Pick<TempoMap, "beat" | "seconds">,
  height: number,
  scale: number,
  judgementOffset: number,
  factor = 1,
): number {
  const safeScale = Number.isFinite(scale)
    ? Math.max(Number.EPSILON, scale)
    : TIMELINE_SCALE_DEFAULT;
  const span = Math.max(0, height - judgementOffset) / safeScale;
  const localTempo = tempoForBpmFactor(tempo, factor);
  return localTempo.beat(localTempo.seconds(0) - span);
}

/** Identifies the owner that is allowed to update the timeline origin. */
export type TimelineOriginSource =
  "playback" | "seek" | "zoom" | "session" | "overview" | "settings";

/**
 * Owns the viewport, snapping grid, and all pixel/time/line conversions.
 *
 * Geometry methods are supplied by the independently testable geometry module.
 */
export class TimelineViewport {
  private originValue = 0;
  private playbackOwnsOrigin = false;
  scale = TIMELINE_SCALE_DEFAULT;
  division = 4;
  snapX = true;
  snapY = true;
  gridCount = 11;
  originalPanelWidth = 0;
  exclusiveRatio = 0.75;
  multiLineWindowWidth = MULTI_LINE_WINDOW_WIDTH_DEFAULT;
  multiLineZoom: MultiLineZoom = { notes: 1, events: 1 };
  multiLineScroll: number | MultiLineScroll = { notes: 0, events: 0 };
  scrollSpeed = 1;
  judgementOffset = 56;
  cameraX = 0;
  columnGap?: number;
  /** The editor runtime's canonical tempo map. */
  readonly getTempo: () => TempoMap;
  readonly multiLineScrollState: MultiLineScrollState;
  readonly notesCanvas: HTMLCanvasElement;
  readonly eventsCanvas: HTMLCanvasElement;
  readonly getSession: () => EditorSession;
  private readonly types: (lineIndex?: number) => string[];
  private readonly appearance: TimelineAppearance;
  /** Factors visible in the current multi-line viewport, deduplicated for playback math. */
  private beatsPerPixelFactors: {
    chart: unknown;
    targets: readonly number[];
    mode: TimelineArea | "single";
    values: readonly number[];
  } | null = null;
  /** Bind the viewport to its canvases, session, tempo, and scroll state. */
  constructor(
    notesCanvas: HTMLCanvasElement,
    eventsCanvas: HTMLCanvasElement,
    getSession: () => EditorSession,
    getTempo: () => TempoMap,
    types: (lineIndex?: number) => string[],
    appearance: TimelineAppearance,
    multiLineScrollState: MultiLineScrollState,
  ) {
    this.notesCanvas = notesCanvas;
    this.eventsCanvas = eventsCanvas;
    this.getSession = getSession;
    this.getTempo = getTempo;
    this.types = types;
    this.appearance = appearance;
    this.multiLineScrollState = multiLineScrollState;
  }
  /** Current tempo map used for all beat and second conversions. */
  get tempo(): TempoMap {
    return this.getTempo();
  }
  /** Current timeline origin in beats. */
  get origin(): number {
    return this.originValue;
  }
  /**
   * Publish whether playback owns the origin.
   *
   * The lock includes the playback start transition so a pending audio start
   * cannot be interleaved with a zoom or session publication.
   */
  setPlaybackActive(active: boolean): void {
    this.playbackOwnsOrigin = active;
  }
  /** Write the origin only when the named owner is allowed to do so. */
  setOrigin(value: number, source: TimelineOriginSource): boolean {
    if (!Number.isFinite(value)) {
      return false;
    }
    if (this.playbackOwnsOrigin && source !== "playback" && source !== "settings") {
      return false;
    }
    this.originValue = value;
    return true;
  }
  /** Track types for the active line. */
  get eventTypes(): string[] {
    return this.types();
  }
  /** Track types for one line. */
  eventTypesForLine(lineIndex: number): string[] {
    return this.types(lineIndex);
  }
  /** Base note scale from appearance settings. */
  get noteScale(): number {
    return this.appearance.noteScale;
  }
  /** Configured event bar width ratio. */
  get eventBarWidth(): number | undefined {
    return this.appearance.eventBarWidth;
  }
  /** Return the timeline to beat zero. */
  reset(): void {
    this.originValue = 0;
    this.playbackOwnsOrigin = false;
  }

  /**
   * Drop geometry that belongs to the previous timeline presentation mode.
   *
   * The per-area horizontal position survives: it is the user's view state, so
   * closing multi-line editing or switching the visible field and returning
   * must resume the same panels. Only the scrollbar's frame projection is
   * cleared here; the next paint republishes it from the stored position.
   */
  resetModeState(): void {
    this.originalPanelWidth = 0;
    this.columnGap = undefined;
    this.multiLineScrollState.snapshot.set({ visible: false, max: "0", value: "0" });
  }

  /**
   * Drop the multi-line horizontal position for a different document.
   *
   * The position belongs to one chart's editing session: switching the visible
   * field keeps it, while a newly installed document starts at the left edge.
   */
  resetMultiLineScroll(): void {
    this.multiLineScroll = { notes: 0, events: 0 };
    this.multiLineScrollState.snapshot.set({ visible: false, max: "0", value: "0" });
  }

  /** Set and clamp the horizontal zoom for one area. */
  setMultiLineZoom(area: TimelineArea, zoom: number): void {
    this.multiLineZoom[area] = Math.max(0.35, Math.min(6, Number(zoom) || 1));
  }
  /** Current horizontal zoom for one area. */
  getMultiLineZoom(area: TimelineArea): number {
    return this.multiLineZoom[area];
  }
  /** Vertical scale for one area; horizontal panel count never changes it. */
  scaleForArea(area: TimelineArea): number {
    const session = this.getSession();
    const active =
      area === "notes" ? session.notesMode !== "single" : session.eventsMode === "multi";
    return multiLineScale(this.scale, this.getMultiLineZoom(area), active);
  }
  /** Copy display settings into this viewport. */
  apply(config: ViewportSettings): void {
    const {
      cameraX,
      exclusiveRatio,
      gridCount,
      scale,
      division,
      snapX,
      snapY,
      multiLineWindowWidth,
      scrollSpeed,
      judgementOffset,
    } = config;
    Object.assign(this, {
      cameraX: normalizeNoteTimelineCameraX(cameraX),
      exclusiveRatio,
      gridCount,
      scale: clampTimelineScale(scale),
      division,
      snapX,
      snapY,
      multiLineWindowWidth: clampMultiLineWindowWidth(multiLineWindowWidth),
      scrollSpeed,
      judgementOffset,
    });
  }
  /**
   * The single horizontal layout for one multi-line area.
   *
   * Window width, gap, stride, visible range, viewport offset, hit testing, and
   * panning all read this object so they stay in lockstep. One configured scale
   * sizes every panel through `multiLineWidthRatio`, so the default shows three
   * and a half windows and the count on screen follows from that width instead
   * of a separate cap; merged note mode reports a single panel.
   */
  panelLayout(area: TimelineArea): TimelinePanelLayout {
    const session = this.getSession();
    const count = this.panelCount(area);
    // Note and event windows share one surface gap so their panel widths stay
    // identical when the same multi-line selection is shown in either mode.
    const gapRatio = 0.04;
    return {
      active: session.multiLineActive,
      count,
      widthRatio: multiLineWidthRatio(
        clampMultiLineWindowWidth(this.multiLineWindowWidth),
        gapRatio,
      ),
      gapRatio,
      // The configured scale keeps gaps proportional; a floor would break the
      // window count the scale promises at narrow widths.
      gapMinimum: 0,
    };
  }

  /** Scale inputs for one line's local BPM axis. */
  scaleConfig(factor = this.factor): TimelineScale {
    const safeFactor = Number.isFinite(factor) && factor > 0 ? factor : 1;
    return {
      origin: this.origin,
      factor: safeFactor,
      scale: this.scale,
      judgementOffset: this.judgementOffset,
    };
  }

  /**
   * Beats covered by one device pixel on the vertical axis.
   *
   * The note field is drawn from `origin`, so playback only changes its pixels
   * once the origin moves by at least this much. Returns Infinity for a
   * degenerate scale, which callers treat as "never sub-pixel".
   */
  beatsPerPixel(): number {
    const session = this.getSession();
    const area = session.multiLineActive ? session.multiLineMode : null;
    const factors: readonly number[] = (() => {
      if (!session.multiLineActive) {
        return [1];
      }
      const targets = session.targetLineIndices;
      const mode = session.multiLineMode;
      const canvas = mode === "notes" ? this.notesCanvas : this.eventsCanvas;
      // Split multi-line mode paints only the panels inside the current viewport.
      // Off-screen lines share the same global grid, so the visible cadence is 1.
      if (this.panelCount(mode) > 1 && canvas.clientWidth > 0) {
        return [1];
      }
      const cached = this.beatsPerPixelFactors;
      if (
        cached &&
        cached.chart === session.chart &&
        cached.targets === targets &&
        cached.mode === mode
      ) {
        return cached.values;
      }
      const values = [1];
      this.beatsPerPixelFactors = { chart: session.chart, targets, mode, values };
      return values;
    })();
    let minimum = Number.POSITIVE_INFINITY;
    const visit = (currentArea: "notes" | "events", factor: number): void => {
      const canvas = currentArea === "notes" ? this.notesCanvas : this.eventsCanvas;
      if (canvas.clientWidth <= 0 || canvas.clientHeight <= 0) {
        return;
      }
      const scale = this.scaleForArea(currentArea);
      minimum = Math.min(minimum, beatsPerPixelAtOrigin(this.tempo, this.origin, scale, factor));
    };
    if (area) {
      for (const factor of factors) {
        visit(area, factor);
      }
    } else {
      visit("notes", factors[0] ?? 1);
      visit("events", factors[0] ?? 1);
    }
    return Number.isFinite(minimum)
      ? minimum
      : beatsPerPixelAtOrigin(this.tempo, this.origin, this.scale, this.factor);
  }

  /** BPM factor of the currently selected line. */
  get factor(): number {
    const line = this.getSession().chart.judgeLineList?.[this.getSession().lineIndex];
    const factor = Number(line?.bpmfactor ?? 1);
    return Number.isFinite(factor) && factor > 0 ? factor : 1;
  }

  /** Height of the canvas that currently paints the active area. */
  viewHeight(): number {
    const session = this.getSession();
    if (session.multiLineActive && session.multiLineMode === "events") {
      return this.eventsCanvas.clientHeight;
    }
    // In the solo event layout the note canvas is `display:none`, so its
    // `clientHeight` is zero. Falling back to the event canvas keeps the beat
    // range identical to the canvas being painted; otherwise the top half of
    // the event field is clipped away by a zero-height projection.
    return this.notesCanvas.clientHeight > 0
      ? this.notesCanvas.clientHeight
      : this.eventsCanvas.clientHeight;
  }

  /** Earliest chart time that keeps beat zero inside every visible timeline. */
  minimumScrollSeconds(): number {
    const session = this.getSession();
    const areas = session.multiLineActive
      ? [session.multiLineMode]
      : (["notes", "events"] as const);
    let minimum = -Infinity;
    for (const area of areas) {
      const canvas = area === "notes" ? this.notesCanvas : this.eventsCanvas;
      if (canvas.clientHeight <= 0 || canvas.clientWidth <= 0) {
        continue;
      }
      let lines = session.multiLineActive ? session.targetLineIndices : [session.lineIndex];
      if (session.multiLineActive && this.panelCount(area) > 1) {
        const [first, last] = this.visiblePanelRange(canvas.clientWidth, area);
        lines = lines.slice(first, last + 1);
      }
      for (const lineIndex of lines) {
        const factor = this.factorForLine(lineIndex);
        const beat = minimumTimelineBeatAtTop(
          this.tempo,
          canvas.clientHeight,
          this.scaleForArea(area),
          this.judgementOffset,
          factor,
        );
        minimum = Math.max(minimum, this.tempo.seconds(beat));
      }
    }
    return minimum === -Infinity ? 0 : minimum;
  }

  /** Note scale adapted to the actual timeline canvas width and vertical zoom. */
  get renderNoteScale(): number {
    const session = this.getSession();
    const panelScale =
      session.notesMode === "multi"
        ? multiLinePanelScale(
            this.panelWidth(this.notesCanvas.clientWidth, "notes"),
            this.notesCanvas.clientWidth,
            true,
          )
        : 1;
    return (
      this.noteScale *
      (timelineSurfaceWidth(this.notesCanvas, this.eventsCanvas) / LAYOUT_REFERENCE_WIDTH) *
      panelScale *
      TIMELINE_NOTE_BASE_SCALE
    );
  }

  /**
   * True when notes or events alone own the canvas.
   *
   * The exclusive width setting applies only to that presentation.
   */
  isExclusive(): boolean {
    const notesVisible = this.notesCanvas.clientWidth > 0;
    const eventsVisible = this.eventsCanvas.clientWidth > 0;
    return !(notesVisible && eventsVisible);
  }

  /** Publish the scroll range for one area at the given canvas width. */
  syncMultiLineChrome(area: TimelineArea, width: number): void {
    publishMultiLineChrome(this, area, width);
  }
}

/** Geometry methods remain part of the public viewport surface. */
export interface TimelineViewport extends TimelineViewportReceiver {}

Object.assign(TimelineViewport.prototype, timelineGeometry);
