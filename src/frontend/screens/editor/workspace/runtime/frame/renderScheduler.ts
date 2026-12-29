/** The current editor state that can make a complete frame stale. */
import { FrameCadence } from "./frameCadence.ts";

/** Everything one scheduling decision is based on. */
export interface RenderRequest {
  readonly now: number;
  readonly seconds: number;
  readonly playing: boolean;
  readonly previewVisible: boolean;
  readonly contentRefreshRate: number;
  /** A live preview marquee needs geometry from every workspace frame. */
  readonly previewMarqueeActive?: boolean;
  /** A timeline selection gesture needs its changing selection in every preview frame. */
  readonly previewSelectionActive?: boolean;
  /** Revision of the retained timeline selection overlay. */
  readonly selectionOverlayRevision?: number;
  /** Whether the retained selection overlay currently has geometry to paint. */
  readonly selectionOverlayActive?: boolean;
  readonly force?: boolean;
  readonly timelineRevision: number;
  readonly viewportOrigin: number;
  /**
   * Beat range that one device pixel covers, or undefined when unknown.
   *
   * Playback advances the origin continuously while the note field only changes
   * when a scroll moves it by a visible pixel. When the caller knows the pixel
   * scale, an origin move smaller than that cannot change the painted frame and
   * the timeline content does not need a repaint.
   */
  readonly beatsPerPixel?: number;
  /** Identity of the chart actually sampled by the preview surface. */
  readonly previewChart: unknown;
  /** Revision of external preview resources and explicit frame invalidations. */
  readonly previewRevision: number;
  /**
   * Content revision of the previewed document.
   *
   * A paged document keeps one facade chart object while editing, so chart
   * identity alone cannot make a content edit pending.
   */
  readonly previewContentRevision?: number;
  readonly previewSession: unknown;
  readonly previewSelection: unknown;
  /** A paused preview still has hit effects that must finish animating. */
  readonly previewAnimationActive?: boolean;
  /**
   * Whether an authoring region shares the stage with the preview.
   *
   * The preview's underlay opacity depends on it, so a change in editor-region
   * visibility must repaint the preview even when the chart and time are unchanged.
   */
  readonly authoringRegionVisible: boolean;
}

/** Work selected by the scheduler; the caller does not decide the ordering. */
export interface RenderWork {
  readonly timeline: boolean;
  readonly selectionOverlay: boolean;
  readonly playhead: boolean;
  readonly preview: boolean;
  /** Explicit invalidation needs an immediate preview, even for dense charts. */
  readonly previewInvalidated: boolean;
}

/** Outcome of one scheduling call. */
export interface RenderOutcome {
  readonly status: "committed" | "reused" | "hidden" | "failed";
  readonly work: RenderWork;
  readonly frameId: number;
  readonly renderMs: number;
  readonly renderedSeconds: number | null;
  readonly staleMs: number | null;
}

/** Per-layer paint times reported by the adapter. */
export interface RenderTiming {
  readonly timelineMs?: number;
  readonly timelineDrawMs?: number;
  readonly multiEditTimelineMs?: number;
  readonly audioAnalysisMs?: number;
  readonly previewMs?: number;
}

/** Paints the work the scheduler selects. */
export interface RenderAdapter {
  /** Paints one complete transaction synchronously. Throwing aborts the commit. */
  paint(request: RenderRequest, work: RenderWork): void | RenderTiming;
}

interface CommittedState {
  timelineRevision: number;
  viewportOrigin: number;
  timelinePreviewSession: unknown;
  previewChart: unknown;
  previewRevision: number;
  previewContentRevision: number | undefined;
  previewSession: unknown;
  previewSelection: unknown;
  authoringRegionVisible: boolean;
  seconds: number;
  playheadSeconds: number;
  playheadOrigin: number;
  preview: boolean;
  selectionOverlayRevision: number;
  selectionOverlayActive: boolean;
}

/**
 * Owns cross-surface render policy while keeping Canvas/WebGL details behind an
 * adapter. A successful `paint` is the only point at which a revision becomes
 * committed. This prevents a failed or stale transaction from suppressing the
 * next retry.
 */
export class EditorRenderScheduler {
  private readonly contentCadence = new FrameCadence();
  private committed: CommittedState = {
    timelineRevision: -1,
    viewportOrigin: Number.NaN,
    timelinePreviewSession: undefined,
    previewChart: undefined,
    previewRevision: -1,
    previewContentRevision: undefined,
    previewSession: undefined,
    previewSelection: undefined,
    authoringRegionVisible: false,
    seconds: Number.NaN,
    playheadSeconds: Number.NaN,
    playheadOrigin: Number.NaN,
    preview: false,
    selectionOverlayRevision: -1,
    selectionOverlayActive: false,
  };
  private frameId = 0;
  private forcedTimeline = false;
  private forcedPreview = false;

  /** Decides and paints one frame, then commits the revisions it actually painted. */
  tick(request: RenderRequest, adapter: RenderAdapter): RenderOutcome {
    if (!request.previewVisible) {
      this.committed.preview = false;
    }
    if (request.force) {
      this.forcedTimeline = true;
      const previewInputsChanged =
        request.previewChart !== this.committed.previewChart ||
        request.previewRevision !== this.committed.previewRevision ||
        request.previewContentRevision !== this.committed.previewContentRevision ||
        request.previewSession !== this.committed.previewSession ||
        request.previewSelection !== this.committed.previewSelection ||
        request.authoringRegionVisible !== this.committed.authoringRegionVisible ||
        request.seconds !== this.committed.seconds;
      const previewInteractionActive =
        request.previewMarqueeActive === true ||
        request.previewSelectionActive === true ||
        request.previewAnimationActive === true;
      if (request.previewVisible && (previewInputsChanged || previewInteractionActive)) {
        this.forcedPreview = true;
      }
    }
    const work = this.workFor(request);
    if (!request.previewVisible && !work.timeline && !work.selectionOverlay && !work.playhead) {
      return {
        status: "hidden",
        work,
        frameId: this.frameId,
        renderMs: 0,
        renderedSeconds: this.committed.preview ? this.committed.seconds : null,
        staleMs: this.staleMs(request),
      };
    }

    const started = performance.now();
    try {
      adapter.paint(request, work);
    } catch {
      return {
        status: "failed",
        work,
        frameId: this.frameId,
        renderMs: performance.now() - started,
        renderedSeconds: this.committed.preview ? this.committed.seconds : null,
        staleMs: this.staleMs(request),
      };
    }

    if (work.timeline) {
      this.committed.timelineRevision = request.timelineRevision;
      this.committed.viewportOrigin = request.viewportOrigin;
      this.committed.timelinePreviewSession = request.previewSession;
      this.forcedTimeline = false;
    }
    if (work.selectionOverlay) {
      this.committed.selectionOverlayRevision = request.selectionOverlayRevision ?? 0;
      this.committed.selectionOverlayActive = request.selectionOverlayActive ?? false;
    }
    if (work.playhead) {
      this.committed.playheadSeconds = request.seconds;
      this.committed.playheadOrigin = request.viewportOrigin;
    }
    if (work.preview) {
      this.committed.previewChart = request.previewChart;
      this.committed.previewRevision = request.previewRevision;
      this.committed.previewContentRevision = request.previewContentRevision;
      this.committed.previewSession = request.previewSession;
      this.committed.previewSelection = request.previewSelection;
      this.committed.authoringRegionVisible = request.authoringRegionVisible;
      this.committed.seconds = request.seconds;
      this.committed.preview = request.previewVisible;
      this.forcedPreview = false;
    }
    this.frameId += 1;
    const renderMs = performance.now() - started;
    return {
      status: work.timeline || work.selectionOverlay || work.preview ? "committed" : "reused",
      work,
      frameId: this.frameId,
      renderMs,
      renderedSeconds: this.committed.preview ? this.committed.seconds : null,
      staleMs: this.staleMs(request),
    };
  }

  /** Forgets every committed revision after a failed paint. */
  reset(): void {
    this.committed = {
      timelineRevision: -1,
      viewportOrigin: Number.NaN,
      timelinePreviewSession: undefined,
      previewChart: undefined,
      previewRevision: -1,
      previewContentRevision: undefined,
      previewSession: undefined,
      previewSelection: undefined,
      authoringRegionVisible: false,
      seconds: Number.NaN,
      playheadSeconds: Number.NaN,
      playheadOrigin: Number.NaN,
      preview: false,
      selectionOverlayRevision: -1,
      selectionOverlayActive: false,
    };
    this.frameId = 0;
    this.forcedTimeline = false;
    this.forcedPreview = false;
    this.contentCadence.reset();
  }

  /** Selects the layers stale relative to the last committed frame. */
  private workFor(request: RenderRequest): RenderWork {
    const previewInvalidated = request.previewRevision !== this.committed.previewRevision;
    const selectionOverlayRevision = request.selectionOverlayRevision ?? 0;
    const selectionOverlayActive = request.selectionOverlayActive ?? false;
    const previewSelectionChanged = request.previewSelection !== this.committed.previewSelection;
    // Playback moves the origin every frame, but the note field only changes
    // once that movement crosses a device pixel. Reusing the timeline content
    // for a sub-pixel move is exactly what a scroll would do on its own.
    const originShift = request.viewportOrigin - this.committed.viewportOrigin;
    const subPixelShift =
      request.beatsPerPixel !== undefined &&
      Number.isFinite(originShift) &&
      Math.abs(originShift) < request.beatsPerPixel;
    const timelinePending =
      this.forcedTimeline ||
      request.timelineRevision !== this.committed.timelineRevision ||
      (!request.playing && request.viewportOrigin !== this.committed.viewportOrigin) ||
      (request.playing &&
        request.viewportOrigin !== this.committed.viewportOrigin &&
        !subPixelShift) ||
      request.previewSession !== this.committed.timelinePreviewSession;
    const previewPending =
      request.previewVisible &&
      (request.playing ||
        this.forcedPreview ||
        !this.committed.preview ||
        request.seconds !== this.committed.seconds ||
        request.previewChart !== this.committed.previewChart ||
        request.previewContentRevision !== this.committed.previewContentRevision ||
        previewInvalidated ||
        request.previewSession !== this.committed.previewSession ||
        previewSelectionChanged ||
        request.authoringRegionVisible !== this.committed.authoringRegionVisible ||
        request.previewAnimationActive === true);
    // The playhead canvases are independent layers. They only need a repaint
    // when the frame that owns them changed or the playhead actually moved.
    // Playback alone is not a reason: a stalled clock or a repeated timestamp
    // must not clear and redraw the same line.
    const playheadPending =
      timelinePending ||
      !Number.isFinite(this.committed.playheadSeconds) ||
      request.seconds !== this.committed.playheadSeconds ||
      request.viewportOrigin !== this.committed.playheadOrigin;

    const cadenceDue =
      !request.playing || this.contentCadence.allow(request.now, request.contentRefreshRate);
    const contentDue =
      cadenceDue ||
      previewInvalidated ||
      request.previewChart !== this.committed.previewChart ||
      request.previewSession !== this.committed.previewSession ||
      previewSelectionChanged ||
      request.previewMarqueeActive === true ||
      request.previewSelectionActive === true;

    return {
      // Timeline is the editing surface and must stay at RAF rate. Content
      // cadence applies only to the optional preview layer; a user-configured
      // lower preview rate must never make the timeline feel throttled.
      timeline: timelinePending,
      selectionOverlay:
        selectionOverlayActive ||
        selectionOverlayRevision !== this.committed.selectionOverlayRevision ||
        selectionOverlayActive !== this.committed.selectionOverlayActive,
      playhead: playheadPending,
      preview: previewPending && contentDue,
      previewInvalidated,
    };
  }
  /** Milliseconds between the requested and last painted preview time, if known. */
  private staleMs(request: RenderRequest): number | null {
    if (!this.committed.preview || !Number.isFinite(this.committed.seconds)) {
      return null;
    }
    return Math.max(0, (request.seconds - this.committed.seconds) * 1000);
  }
}
