/**
 * Performs the drawing work of one editor frame and reports timing to the
 * optional frame probe. The render scheduler decides what is stale; timeline,
 * preview, and inspector owners perform their own painting.
 */
import type { AudioTransport } from "../../../../../../core/media/audio.ts";

import type { EditorSession } from "../../../../../../core/edit/session/session.ts";
import type { TempoMap } from "../../../../../../core/global/chart/timing/tempo.ts";
import type { Timeline } from "../../timeline/surface/timeline.ts";
import type { TimelineOverview } from "../../timeline/overview/timelineOverview.ts";
import type { SelectionOverlay } from "../../timeline/selection/selectionOverlay.ts";
import type { MultiEditPanel } from "../../../inspector/multiEdit/multiEdit.ts";
import type { TrajectoryPanel } from "../../../inspector/trajectory/trajectoryPanel.ts";
import type { AudioAnalysis } from "../../timeline/audioAnalysis/audioAnalysis.ts";
import type { Preview } from "../../preview/scene/preview.ts";
import { previewSelectionForFrame } from "../../preview/interaction/previewSelectionMap.ts";
import { EditorRenderScheduler, type RenderTiming } from "./renderScheduler.ts";
import { freeCameraState } from "../../stage/freeCamera/freeCamera.ts";
import { isPerformanceHudVisible } from "../../../../../overlays/performance/performanceHud.ts";
import { recordPerformanceFrameTiming } from "../../../../../overlays/performance/performanceFrameTiming.ts";
import { updatePlaybackViewportOrigin } from "./playbackOrigin.ts";

interface FrameTimingProbe {
  (sample: {
    now: number;
    timeline: boolean;
    preview: boolean;
    playhead: boolean;
    timelineMs: number;
    timelineDrawMs: number;
    multiEditTimelineMs: number;
    audioAnalysisMs: number;
    previewMs: number;
    selectionMs: number;
    totalMs: number;
    previewChartChanged: boolean;
    previewSessionChanged: boolean;
    previewSelectionChanged: boolean;
    previewSecondsChanged: boolean;
    timelineLineCount: number;
    timelineTargetLineCount: number;
    timelinePanelCount: number;
    timelineVisiblePanelRange: readonly [number, number];
  }): void;
}

/** Forwards one frame timing sample to the optional global probe. */
function reportFrameTiming(sample: Parameters<FrameTimingProbe>[0]): void {
  const probe = (globalThis as typeof globalThis & { __reduxFrameTimingProbe?: FrameTimingProbe })
    .__reduxFrameTimingProbe;
  probe?.(sample);
  if (isPerformanceHudVisible()) {
    recordPerformanceFrameTiming({
      timelineMs: sample.timelineMs,
      previewMs: sample.previewMs,
      selectionMs: sample.selectionMs,
      totalMs: sample.totalMs,
    });
  }
}

type FrameTimeline = Pick<
  Timeline,
  "draw" | "getSession" | "getPreviewSession" | "getPreviewChart" | "notesCanvas"
> & {
  renderRevision: number;
  selectionOverlayRevision: number;
  rectangleSelection?: Timeline["rectangleSelection"];
  sweepSelection?: Timeline["sweepSelection"];
  drawPlayhead(playBeat: number): void;
  gestures: Pick<
    Timeline["gestures"],
    "drag" | "eventInteraction" | "previewMarquee" | "previewRefresh" | "dragPreviewRefresh"
  >;
  viewport: Pick<
    Timeline["viewport"],
    | "origin"
    | "setOrigin"
    | "setPlaybackActive"
    | "beatsPerPixel"
    | "panelCount"
    | "visiblePanelRange"
  >;
};

/** Return whether a timeline gesture requires a continuous editor frame loop. */
export function timelineInteractionActive(
  timeline: Pick<FrameTimeline, "rectangleSelection" | "sweepSelection" | "gestures">,
): boolean {
  const rectangle = timeline.rectangleSelection?.();
  return Boolean(
    timeline.gestures.drag ||
    timeline.gestures.eventInteraction.drag ||
    (rectangle && !rectangle.drag.awaitingEndpoint) ||
    timeline.sweepSelection?.() ||
    timeline.gestures.previewMarquee,
  );
}

/** Services one editor frame paints through. */
export interface FrameDrawingOptions {
  audio: Pick<AudioTransport, "playing" | "duration" | "rate">;
  /** True while a play request is still settling before audio reports playing. */
  playbackPending(): boolean;
  timeline: FrameTimeline;
  batchControls: { active: unknown; sync(): void; follow(): void };
  lineSwitcher: { active: boolean };
  multiEdit: Pick<MultiEditPanel, "drawTimeline">;
  selectionOverlay: Pick<SelectionOverlay, "draw">;
  timelineOverview: Pick<TimelineOverview, "draw">;
  /** Repositions transport markers and the timeline's bookmark rail after drawing. */
  renderTimelineMarkers(): void;
  trajectoryPanel: Pick<TrajectoryPanel, "active" | "tick">;
  audioAnalysis: Pick<AudioAnalysis, "draw">;
  realtimePreview: Pick<
    Preview,
    | "duration"
    | "visible"
    | "draw"
    | "invalidationRevision"
    | "authoringRegionVisible"
    | "hasActiveHitEffects"
  > &
    Parameters<TrajectoryPanel["tick"]>[3];
  offsetSeconds(): number;
  /** Authored chart-to-audio offset used to place the visible waveform. */
  waveformOffsetSeconds?: () => number;
  updateLineInfo(): void;
  completeFirstRender(): void;
  /** Whether any authoring region currently shares the stage with the preview. */
  authoringRegionVisible(): boolean;
}
/** Keep canvas layer order and preview selection inside one drawing owner. */
export function createFrameDrawing(runtime: FrameDrawingOptions) {
  const renderScheduler = new EditorRenderScheduler();
  let densityChart: unknown = null;
  let previewHighDensity = false;
  let previousPreviewChart: unknown;
  let previousPreviewSession: unknown;
  let previousPreviewSelection: unknown;
  let previousPreviewSeconds = Number.NaN;
  return {
    /** Whether a panel owns the frame even without a drag. */
    active: () => Boolean(runtime.trajectoryPanel.active),
    /** Whether a gesture or panel currently needs continuous frames. */
    interacting: () => {
      return Boolean(
        timelineInteractionActive(runtime.timeline) ||
        runtime.batchControls.active ||
        runtime.trajectoryPanel.active ||
        runtime.lineSwitcher.active,
      );
    },
    /**
     * Paints the frame at `frameSeconds` and returns the playhead beat.
     *
     * Layer order and preview selection are fixed here; callers cannot reorder
     * them.
     */
    draw(
      timestamp: number,
      frameSeconds: number,
      session: EditorSession,
      tempo: TempoMap,
      refreshHud: boolean,
      force: boolean = false,
      contentRefreshRate = 144,
    ): number {
      if (refreshHud) {
        runtime.batchControls.sync();
      }
      // The timeline and red playhead share the frame's visible projection. The
      // exact chart clock remains available to progress/readout/navigation code.
      const playheadSeconds = frameSeconds;
      const playheadBeat = tempo.beat(playheadSeconds);
      // The line-info overlay is a frame readout: its delta is defined by the
      // previous rendered frame, so it must refresh on every painted frame.
      runtime.updateLineInfo();
      updatePlaybackViewportOrigin(
        runtime.timeline.viewport,
        playheadBeat,
        runtime.audio.playing,
        runtime.playbackPending(),
      );
      // The dock is anchored to chart time, so it has to be projected against the
      // origin this frame publishes. Running it after the write above and outside
      // the HUD cadence is what keeps them moving with the playhead instead of
      // stair-stepping behind it.
      runtime.batchControls.follow();
      const selectionStarted = performance.now();
      runtime.timeline.gestures.previewRefresh?.();
      // Edge drags follow the beat under the pointer in the live viewport;
      // playback moves that row every frame even while the mouse stays still.
      const activeDrag =
        runtime.timeline.gestures.drag ?? runtime.timeline.gestures.eventInteraction.drag;
      if (activeDrag && (activeDrag.kind === "startTime" || activeDrag.kind === "endTime")) {
        runtime.timeline.gestures.dragPreviewRefresh?.();
      }
      const selectionMs = performance.now() - selectionStarted;
      const selectionOverlayActive = Boolean(
        runtime.timeline.rectangleSelection?.() ||
        runtime.timeline.sweepSelection?.() ||
        runtime.timeline.gestures.previewMarquee,
      );
      runtime.realtimePreview.duration = runtime.audio.duration;
      const viewSession = runtime.timeline.getSession();
      const trajectoryView = runtime.trajectoryPanel.tick(
        timestamp,
        frameSeconds,
        runtime.audio.playing,
        runtime.realtimePreview,
      );
      const cameraPreview = freeCameraState.get().active;
      // Batch multi-edit ghosts stay on the timeline; direct note drags publish a
      // chart-only proposal so the realtime preview can follow without replacing
      // the live session.
      const viewChart =
        trajectoryView?.chart ?? runtime.timeline.getPreviewChart() ?? viewSession.chart;
      const viewSeconds = trajectoryView?.seconds ?? frameSeconds;
      const previewChartChanged = viewChart !== previousPreviewChart;
      const previewSession = runtime.timeline.getPreviewSession();
      const previewSelection = previewSelectionForFrame(viewSession);
      const previewSessionChanged = previewSession !== previousPreviewSession;
      const previewSelectionChanged = previewSelection !== previousPreviewSelection;
      const previewSecondsChanged = viewSeconds !== previousPreviewSeconds;
      const previewAnimationActive = runtime.realtimePreview.hasActiveHitEffects();
      previousPreviewChart = viewChart;
      previousPreviewSession = previewSession;
      previousPreviewSelection = previewSelection;
      previousPreviewSeconds = viewSeconds;
      if (densityChart !== viewChart) {
        const noteCount = (viewChart.judgeLineList ?? []).reduce(
          (total, line) => total + (line.notes?.length ?? 0),
          0,
        );
        densityChart = viewChart;
        previewHighDensity = noteCount > 5000;
      }
      const outcome = renderScheduler.tick(
        {
          now: timestamp,
          seconds: viewSeconds,
          playing: runtime.audio.playing,
          previewVisible:
            runtime.realtimePreview.visible || Boolean(trajectoryView) || cameraPreview,
          contentRefreshRate,
          previewMarqueeActive: Boolean(runtime.timeline.gestures.previewMarquee),
          previewSelectionActive: selectionOverlayActive,
          previewChart: viewChart,
          previewRevision: runtime.realtimePreview.invalidationRevision,
          previewContentRevision:
            viewChart === viewSession.chart ? viewSession.contentRevision : undefined,
          // Resource-backed timeline layers (skins and overview density) can
          // change without changing the chart revision. The HUD cadence is a
          // bounded refresh path for those asynchronous visual changes.
          force: force || refreshHud,
          timelineRevision: runtime.timeline.renderRevision,
          selectionOverlayRevision: runtime.timeline.selectionOverlayRevision,
          selectionOverlayActive,
          viewportOrigin: runtime.timeline.viewport.origin,
          beatsPerPixel: runtime.timeline.viewport.beatsPerPixel(),
          previewSession,
          previewSelection,
          previewAnimationActive,
          authoringRegionVisible: runtime.authoringRegionVisible(),
        },
        {
          paint: (request, work) => {
            const paintStarted = performance.now();
            let timelineMs: number | undefined;
            let timelineDrawMs = 0;
            let multiEditTimelineMs = 0;
            let audioAnalysisMs = 0;
            let previewMs: number | undefined;
            if (work.timeline) {
              const started = performance.now();
              runtime.timeline.draw(playheadBeat);
              // The viewport may have scrolled or zoomed for this frame; keep
              // the bookmark rail aligned with the field that was just painted.
              runtime.renderTimelineMarkers();
              timelineDrawMs = performance.now() - started;
              // A batch drag owns the timeline proposal, so the inspector's
              // independent ghost layer is omitted while that preview is live.
              if (!runtime.timeline.getPreviewSession()) {
                const multiEditStarted = performance.now();
                runtime.multiEdit.drawTimeline();
                multiEditTimelineMs = performance.now() - multiEditStarted;
              }
              const audioAnalysisStarted = performance.now();
              runtime.audioAnalysis.draw({
                audioOffsetSeconds: runtime.waveformOffsetSeconds?.() ?? runtime.offsetSeconds(),
              });
              audioAnalysisMs = performance.now() - audioAnalysisStarted;
              timelineMs = performance.now() - started;
            }
            // Keep the retained marquee canvas above the timeline content. It
            // is independent from Timeline content and must not be submitted
            // on every playback frame.
            if (work.selectionOverlay) {
              runtime.selectionOverlay.draw();
            }
            if (work.playhead) {
              runtime.timeline.drawPlayhead(playheadBeat);
              runtime.timelineOverview.draw(playheadSeconds);
            }
            if (
              work.preview &&
              (runtime.realtimePreview.visible || trajectoryView || cameraPreview)
            ) {
              const started = performance.now();
              const visible = runtime.realtimePreview.visible;
              if (trajectoryView || cameraPreview) {
                runtime.realtimePreview.visible = true;
              }
              runtime.realtimePreview.authoringRegionVisible = runtime.authoringRegionVisible();
              runtime.realtimePreview.draw(
                viewChart,
                tempo,
                viewSeconds,
                viewSession.lineIndex,
                previewSelection,
                {
                  deferHeavyFrame:
                    !runtime.audio.playing && previewHighDensity && !work.previewInvalidated,
                  selectedLines: viewSession.targetLineIndices,
                  changedLineIndexes:
                    viewChart === viewSession.chart
                      ? viewSession.lastChangedLineIndexes
                      : undefined,
                  noteChangeHints:
                    viewChart === viewSession.chart ? viewSession.lastNoteChangeHints : undefined,
                  // A paged document keeps the same facade chart object across
                  // edits, so the preview needs the content revision to repaint.
                  documentRevision:
                    viewChart === viewSession.chart ? viewSession.contentRevision : undefined,
                  effectTime: request.now / 1000,
                  playing: runtime.audio.playing,
                  playbackRate: runtime.audio.rate,
                },
              );
              runtime.realtimePreview.visible = visible;
              previewMs = performance.now() - started;
            }
            reportFrameTiming({
              now: request.now,
              timeline: work.timeline,
              preview: work.preview,
              playhead: work.playhead,
              timelineMs: timelineMs ?? 0,
              timelineDrawMs,
              multiEditTimelineMs,
              audioAnalysisMs,
              previewMs: previewMs ?? 0,
              selectionMs,
              totalMs: performance.now() - paintStarted,
              previewChartChanged,
              previewSessionChanged,
              previewSelectionChanged,
              previewSecondsChanged,
              timelineLineCount: session.chart.judgeLineList?.length ?? 0,
              timelineTargetLineCount: session.targetLineIndices.length,
              timelinePanelCount: runtime.timeline.viewport.panelCount("notes"),
              timelineVisiblePanelRange: runtime.timeline.viewport.visiblePanelRange(
                runtime.timeline.notesCanvas.clientWidth,
                "notes",
              ),
            });
            return { timelineMs, previewMs } satisfies RenderTiming;
          },
        },
      );
      if (outcome.status === "failed") {
        renderScheduler.reset();
      }
      runtime.completeFirstRender();

      return playheadBeat;
    },
  };
}
