/* eslint-disable max-lines -- preview lifecycle, sampling, painting, and hit geometry are one runtime. */
/**
 * The preview's imperative runtime: scene sampling, viewport fitting, painting,
 * shaders, and hit geometry for one frame. Core chart modules own evaluation.
 */
import { SceneRuntime } from "../../../../../../core/global/chart/runtime/scene.ts";
import type { NoteChangeHint } from "../../../../../../core/global/chart/runtime/noteChangeHints.ts";
import { ShaderRuntime } from "../../../../../../core/global/chart/shader/shader.ts";
import {
  runtimeShaders,
  type RuntimeShaderMaskBinding,
} from "../../../../../../core/edit/preview/runtimeShaders.ts";
import {
  DEFAULT_PREVIEW_ASPECT_RATIO,
  previewViewport,
  previewViewportBounds,
} from "./viewport.ts";
import type { PreviewViewport } from "./viewport.ts";
import { PreviewCameraTracker, previewCameraView, type PreviewCamera } from "./previewCamera.ts";
import { lineBatchable as chartLineBatchable, type RenderPass } from "../drawing/previewLines.ts";
import { PHIRA_NOTE_SCALE_DEFAULT, PREVIEW_LOGICAL_SIZE } from "./constants.ts";
import { lineGuides, type LineGuide } from "../drawing/guides.ts";
import { readShaderSource } from "../../../../../platform/shaderSource.ts";
import {
  canvasPixelRatio,
  fallbackCanvasPixelRatio,
  measureCanvas,
  prepareCanvas,
} from "../../../canvas/canvas2d.ts";
import { drawComposite } from "./previewComposite.ts";
import type { GuideDrawStats } from "../drawing/previewGuides.ts";
import { drawHitEffects } from "../drawing/previewHitEffects.ts";

import { drawLinePasses } from "../drawing/previewLines.ts";
import { readCanvasPalette } from "../../../canvas/palette.ts";
import {
  ShaderPipeline,
  type ShaderProgramSource,
  type ShaderRuntimeFrame,
} from "../render/shaderPipeline.ts";
import { ShaderCompositeRenderDevice } from "../render/shaderCompositeRenderDevice.ts";
import { PreviewGuideBatch } from "../render/previewGuideBatch.ts";
import { NoteBatch } from "../../../canvas/noteBatch.ts";
import type { NoteTextureTable } from "../../../canvas/noteBatch.ts";
import { PreviewBackground, type TextureImage } from "../render/background.ts";
import { NoiseAreaRenderer } from "../render/noiseAreaRenderer.ts";
import { detailedNoiseRendering } from "../../../../../../core/edit/state/noiseRendering.ts";
import { createPreviewDisplay, type PreviewDisplayAdapter } from "../surface/previewDisplay.ts";
import type { Chart } from "../../../../../../core/global/chart/chart.ts";
import type { NoteEntry } from "../../../../../../core/global/chart/runtime/scene.ts";
import type { SampledLineState } from "../../../../../../core/global/chart/runtime/scene.ts";
import type { TempoSource } from "../../../../../../core/global/chart/timing/events.ts";
import { yieldToHost } from "../../../../../../core/utils/yieldToHost.ts";
import {
  eventTrackSamplingStats,
  resetEventTrackSamplingStats,
  setEventTrackSamplingStatsEnabled,
} from "../../../../../../core/global/chart/timing/events.ts";
import type {
  HitTestPreviewGeometry,
  HitTestPoint,
} from "../../../../../../core/edit/hitTest/api.ts";
import { PreviewGeometryCache, type PreviewGeometryKey } from "./previewGeometry.ts";
import {
  canReusePreviewFrame,
  sameLineSelection,
  type PreviewFrameRequest,
} from "./previewFrameRequest.ts";
import { PreviewSceneCollections } from "./sceneCollections.ts";
import { reportPreviewTiming } from "./previewTiming.ts";
import { renderDetailedProfileEnabled } from "../../../../../../core/diagnostics/renderMetrics.ts";
import type {
  PreviewCanvasLayers,
  PreviewColorSettings,
  PreviewFrame,
  PreviewHitArea,
  PreviewImages,
  PreviewLineFrame,
  PreviewSkin,
  PreviewNoteSelection,
  PreviewOverlapHighlight,
  PreviewShaderEffect,
} from "./previewTypes.ts";

/** A shared empty texture table, used when the batch cannot paint. */
const EMPTY_TEXTURES: NoteTextureTable = Object.freeze([]);
/** Changed lines one live frame compiles before yielding to the next frame. */
const SCENE_PATCH_MAX_LINES = 12;
/** Notes plus events one live frame compiles before yielding to the next frame. */
const SCENE_PATCH_MAX_OBJECTS = 6_000;

interface RetainedLineBatchKey {
  readonly chart: Chart;
  readonly scene: SceneRuntime;
  readonly states: readonly SampledLineState[];
  readonly order: readonly number[];
  readonly width: number;
  readonly height: number;
  readonly viewport: PreviewViewport;
  readonly centerX: number;
  readonly centerY: number;
  readonly scale: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly lineScale: number;
  readonly selectedLineSet: ReadonlySet<number>;
  readonly selectedLineColor: readonly number[];
  readonly multiSelectLineColor: readonly number[];
  readonly defaultLineColor: readonly number[];
  readonly skin: PreviewSkin | null | undefined;
  readonly skinRevision: number | undefined;
}

/** Compare the immutable inputs that affect a retained static judge-line layer. */
function sameRetainedLineBatchKey(
  previous: RetainedLineBatchKey | null,
  next: RetainedLineBatchKey,
): boolean {
  return (
    previous !== null &&
    previous.chart === next.chart &&
    previous.scene === next.scene &&
    previous.states === next.states &&
    previous.order === next.order &&
    previous.width === next.width &&
    previous.height === next.height &&
    previous.viewport.left === next.viewport.left &&
    previous.viewport.top === next.viewport.top &&
    previous.viewport.width === next.viewport.width &&
    previous.viewport.height === next.viewport.height &&
    previous.viewport.scale === next.viewport.scale &&
    previous.viewport.scaleX === next.viewport.scaleX &&
    previous.viewport.scaleY === next.viewport.scaleY &&
    previous.centerX === next.centerX &&
    previous.centerY === next.centerY &&
    previous.scale === next.scale &&
    previous.scaleX === next.scaleX &&
    previous.scaleY === next.scaleY &&
    previous.lineScale === next.lineScale &&
    previous.selectedLineSet === next.selectedLineSet &&
    previous.selectedLineColor === next.selectedLineColor &&
    previous.multiSelectLineColor === next.multiSelectLineColor &&
    previous.defaultLineColor === next.defaultLineColor &&
    previous.skin === next.skin &&
    previous.skinRevision === next.skinRevision
  );
}

/** One deferred paint with the chart-affecting options it was requested with. */
interface PendingPreviewFrame extends PreviewFrameRequest {
  readonly selectedLines?: readonly number[];
  readonly documentRevision?: number;
  readonly changedLineIndexes?: readonly number[];
  readonly noteChangeHints?: readonly NoteChangeHint[];
  readonly hintsInvalidated?: boolean;
}

/** Per-call switches for one preview paint. */
export interface PreviewDrawOptions {
  /** Build hit-test geometry only for an interaction or an explicit query. */
  readonly collectGeometry?: boolean;
  /** Let a large chart edit repaint after the interaction frame. */
  readonly deferHeavyFrame?: boolean;
  /** All judge lines in the current selection; falls back to selectedLine. */
  readonly selectedLines?: readonly number[];
  /** Line slots changed by the last session commit; used for incremental rebuilds. */
  readonly changedLineIndexes?: readonly number[];
  /** Exact note deltas used to preserve line-local derived collections. */
  readonly noteChangeHints?: readonly NoteChangeHint[];
  /**
   * Content revision for a chart whose object identity stays stable across
   * edits, such as a paged document facade. A change forces a scene recompile.
   */
  readonly documentRevision?: number;
  /** Wall-clock seconds used by hit effects; chart time remains pauseable. */
  readonly effectTime?: number;
  /** Whether playback is advancing while this frame is painted. */
  readonly playing?: boolean;
  readonly playbackRate?: number;
}

/**
 * Real-time preview shared by the workspace and timeline thumbnail. It owns
 * lifecycle and per-frame orchestration; each drawing module paints from the
 * fields this instance exposes.
 */
export class Preview {
  lineFrames: PreviewLineFrame[] = [];
  lastFrame: {
    seconds: number;
    width: number;
    height: number;
    scale: number;
    scaleX: number;
    scaleY: number;
  } | null = null;
  private drawRevision = 0;
  private invalidationVersion = 0;
  private lastDrawRequest: PreviewFrameRequest | null = null;
  /** Document content revision the current scene was compiled from. */
  private lastDocumentRevision: number | null = null;
  /** True when `lastDocumentRevision` maps unambiguously to the current compiled scene. */
  private revisionStepEligible = false;
  private pendingFrame: PendingPreviewFrame | null = null;
  private pendingFrameScheduled = false;
  private pendingFrameTimer: ReturnType<typeof setTimeout> | null = null;
  private prewarmIdleId: number | null = null;
  private prewarmTimer: ReturnType<typeof setTimeout> | null = null;
  /** Monotonic generation invalidating in-flight `prepareScene` loops on supersede/clear/dispose. */
  private prepareGeneration = 0;
  /** True after `dispose()` releases owned GPU and surface resources. */
  private disposed = false;
  /** True while `getCollisionGeometry()` repaints `lastDrawRequest` for hit-testing only. */
  private collectingCachedGeometry = false;
  private lastVisibleNoteCount = 0;
  /** Bumps whenever a paint can change the primary canvas pixels. */
  private shaderSourceRevision = 0;
  private lastCanvasClearRect: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  } | null = null;
  private readonly geometryCache = new PreviewGeometryCache();
  private readonly sceneCollections = new PreviewSceneCollections();
  private readonly geometryObservers = new Set<(geometry: HitTestPreviewGeometry | null) => void>();
  private drawCollectGeometry = false;
  // `declare` fields are assigned by the constructor or methods; this adds types only.
  declare canvas: HTMLCanvasElement;
  /** Force the next draw to refresh scene-derived collections after an open. */
  private sceneRefreshPending = false;
  declare scene: SceneRuntime;
  declare shaderRuntime: ShaderRuntime;
  declare shaderPipeline: ShaderPipeline;
  declare shaderCompositeDevice: ShaderCompositeRenderDevice;
  declare noteBatch: NoteBatch;
  guideBatch: PreviewGuideBatch | null = null;
  /** Note heads by `type * 2 + highlight`, refreshed at the start of each paint. */
  noteTextures: NoteTextureTable = EMPTY_TEXTURES;
  private readonly noteBatchCanvas: HTMLCanvasElement;
  readonly sharedNoteBatch: boolean;
  private readonly noiseAreas: NoiseAreaRenderer;
  /** Host notification for an unavailable detailed noise renderer. */
  noiseError?: () => void;
  /** Host notification for a dense preview that cannot use GPU batching. */
  batchWarning?: () => void;
  private batchWarningShown = false;
  noiseComposited = false;
  declare display: PreviewDisplayAdapter;
  declare backgroundFrame: PreviewBackground;
  declare overlayCanvas: HTMLCanvasElement | null;
  declare shaderCanvas: HTMLCanvasElement | null;
  declare shaderMaskCanvas: HTMLCanvasElement | null;
  declare shaderNoteFieldMaskCanvas: HTMLCanvasElement | null;
  shaderMaskContext: CanvasRenderingContext2D | null = null;
  shaderNoteFieldMaskContext: CanvasRenderingContext2D | null = null;
  /** Runtime note-field mask selectors for the current paint. */
  runtimeNoteFieldBindings: readonly RuntimeShaderMaskBinding[] = [];
  declare noteOpacity: number;
  declare visible: boolean;
  declare noteSize: number;
  hitEffectScale = 1;
  declare lineScale: number;
  declare defaultLineColor: number[];
  declare defaultParticleColor: number[];
  declare backgroundEnabled: boolean;
  declare backgroundAlpha: number;
  declare backgroundBlur: number;
  declare backgroundBrightness: number;
  declare effectsSince: number;
  declare applyShaders: boolean;
  declare opacity: number;
  /** Free camera is the only region on screen, so the underlay must be opaque. */
  declare forceOpaque: boolean;
  declare showHitEffects: boolean;
  declare showHitParticles: boolean;
  /** Generation for a real seek; active effects survive across generations. */
  hitEffectEpoch = 0;
  /** Reset token used when a document is replaced. */
  hitEffectReset = 0;
  private hitEffectsActive = false;
  /** Whether an authoring timeline is currently painted over this preview. */
  authoringRegionVisible = false;
  declare noteHitAreas: PreviewHitArea[];
  declare chart: Chart | null;
  simultaneous: Set<unknown> | null = null;
  completionTimes: number[] = [];
  passes: RenderPass[] = [];
  /** Whether every painted judge line shares the batched default line texture. */
  lineBatchable = false;
  /** Surface flag consumed by drawLinePasses for a retained static line layer. */
  skipStaticLinePass = false;
  /** Surface flag that routes world-static lines into the retained GPU layer. */
  retainStaticLineBatch = false;
  private lineBatchChart: Chart | null = null;
  private lineBatchSkin: PreviewSkin | null | undefined;
  private lineBatchRevision: number | undefined;
  private lineBatchContentRevision: number | null = null;
  private retainedLineBatchKey: RetainedLineBatchKey | null = null;
  declare guides: LineGuide[] | null;
  declare viewport: PreviewViewport | null;
  /** Chart-content camera; only notes, lines, guides, and hit effects follow it. */
  camera: PreviewCamera = { active: false, zoom: 1, panX: 0, panY: 0 };
  private readonly cameraTracker = new PreviewCameraTracker();
  declare selectedLine: number;
  /** Every line in the current multi-line selection, if any. */
  declare selectedLines: readonly number[];
  /** O(1) membership lookup for the current multi-line selection. */
  selectedLineSet: ReadonlySet<number> = new Set();
  /** The colour used to tint selected judge lines. */
  declare selectedLineColor: readonly number[];
  /** The colour used when more than one judge line is selected. */
  declare multiSelectLineColor: readonly number[];
  declare invalidate?: (() => void) | null;
  declare images?: PreviewImages | null;
  declare skin?: PreviewSkin | null;
  declare aspectRatio?: number;
  declare viewDivisor?: number;
  declare duration?: number | null;
  /**
   * Fixed shader render-target size in device pixels, or null to size the
   * target from the canvas's CSS measurement (the live-preview cost policy).
   * Offscreen renders set this so shader passes run at the output resolution.
   */
  shaderTextureLimit: { width: number; height: number } | null = null;
  declare highlight?: boolean;
  declare showGameUI?: boolean;
  declare gameUiCornerCompression?: boolean;
  /** Override the workspace noise switch for a dedicated rendering surface. */
  detailedNoise?: boolean;
  /** Disallow 2D noise fallback when an offscreen caller requires detailed GPU noise. */
  strictDetailedNoise = false;
  /**
   * Fixed CSS-pixel frame size for a detached renderer, or null to follow the
   * canvas layout. Offscreen captures set this because a detached canvas has no
   * layout rectangle.
   */
  frameMeasurement: { width: number; height: number } | null = null;
  /** Fixed pixel ratio paired with `frameMeasurement`, or null to read the window ratio. */
  framePixelRatio: number | null = null;
  declare pickPreviewLines?: boolean;
  declare lineNumbers?: boolean;
  declare lineArrows?: boolean;
  declare mergeLineNumbers?: boolean;
  /**
   * Draw only this judge line and the notes and holds attached to it; a render
   * filter that never touches the chart or its selection.
   */
  declare soloLine: number | null;
  /**
   * Draw only these native `blockAreaList` indices; bypasses the `soloLine`
   * noise suppression so curve authoring can isolate target noise areas.
   */
  declare soloNoiseIndices: ReadonlySet<number> | null;
  /** Draw this line in `focusLineColor`; the curve preview paints the edited line red. */
  declare focusLine: number | null;
  declare focusLineColor: readonly number[];
  /** Stable script target projected to the currently displayed line index. */
  scriptFocusLine: number | null = null;
  /**
   * Workspace sampler focus: only this line takes the selected-line colour.
   * Other selected lines keep their normal paint while sampling.
   */
  samplingFocus: { lineIndex: number; color: readonly number[] } | null = null;
  /** Temporary opacity for the line under the alpha sampler. */
  samplingAlpha: { lineIndex: number; alpha: number } | null = null;
  declare selectedNotes: PreviewNoteSelection;
  /** Transient selection-colour highlight for the overlap picker's hovered row. */
  overlapHighlight: PreviewOverlapHighlight | null = null;
  /** True while the overlap picker is open; selection paint is suppressed. */
  overlapMenuOpen = false;
  private readonly visibleNoteBuckets: NoteEntry[][] = [];
  private readonly visibleHoldBuckets: NoteEntry[][] = [];
  private readonly sampledStates: SampledLineState[] = [];
  /** Chart and source revision already handed to the shader precompiler. */
  private shaderPrewarmChart: Chart | null = null;
  private shaderPrewarmRevision = -1;
  private shaderPrewarmContentRevision: number | undefined;
  private shaderPrewarmRuntimeRevision = -1;
  private readonly unsubscribeRuntimeShaders: () => void;
  private readonly guideBuffer: NonNullable<Preview["guides"]> = [];
  /**
   * Monotonic identity for guide geometry changes consumed by the overlay cache.
   * It never resets while this instance lives: the guide caches are keyed by it,
   * and a reopened document must not collide with a cached overlay key.
   */
  guideRevision = 0;
  private staticGuideProjection: {
    chart: Chart;
    order: readonly number[];
    centerX: number;
    centerY: number;
    scaleX: number;
    scaleY: number;
  } | null = null;
  readonly hitStateCache = new Map<number, (index: number) => SampledLineState>();

  /**
   * Resets all cached chart, frame, and geometry state for a closed document.
   *
   * Pass `releaseShader = false` only from `dispose(options)` immediately before
   * `shaderCompositeDevice.dispose(options)` so a single disposal path owns the
   * `releaseContext` decision.
   */
  clearDocument(releaseShader = true): void {
    this.prepareGeneration += 1;
    this.cancelPendingFrame();
    this.noiseAreas.clear();
    this.noiseComposited = false;
    this.lineFrames.length = 0;
    this.lastFrame = null;
    this.staticGuideProjection = null;
    this.lastDocumentRevision = null;
    this.revisionStepEligible = false;
    this.sceneRefreshPending = false;
    this.scene.clear();
    this.chart = null;
    this.samplingFocus = null;
    this.samplingAlpha = null;
    this.simultaneous = null;
    this.completionTimes = [];
    this.passes = [];
    this.sceneCollections.clear();
    this.lineBatchable = false;
    this.skipStaticLinePass = false;
    this.retainStaticLineBatch = false;
    this.retainedLineBatchKey = null;
    this.lineBatchChart = null;
    this.lineBatchSkin = undefined;
    this.lineBatchRevision = undefined;
    this.lineBatchContentRevision = null;
    this.shaderPrewarmRuntimeRevision = -1;
    this.noteHitAreas.length = 0;
    this.selectedNotes = new Map();
    this.overlapHighlight = null;
    this.overlapMenuOpen = false;
    this.visibleNoteBuckets.length = 0;
    this.visibleHoldBuckets.length = 0;
    this.sampledStates.length = 0;
    this.guideBuffer.length = 0;
    this.lastVisibleNoteCount = 0;
    this.hitStateCache.clear();
    this.hitEffectReset += 1;
    this.hitEffectsActive = false;
    this.cameraTracker.reset();
    this.invalidateFrame();
    this.geometryCache.clear();
    if (releaseShader) {
      if (this.sharedNoteBatch) {
        this.shaderPipeline.resetChartResources();
      } else {
        this.shaderCompositeDevice.dispose();
      }
    }
    this.shaderPrewarmChart = null;
    this.shaderPrewarmRevision = -1;
    this.shaderPrewarmContentRevision = undefined;
    this.noteBatch.clear();
    this.shaderRuntime.clear();
    this.backgroundFrame.clear();
    this.notifyGeometry(null);
  }

  /** Suppress selection paint while the overlap picker is open. */
  setOverlapMenuOpen(open: boolean): void {
    if (this.overlapMenuOpen === open) {
      return;
    }
    this.overlapMenuOpen = open;
    this.invalidateFrame();
    this.invalidate?.();
  }

  /** Paint one overlap-picker row in the selection colour until it leaves. */
  setOverlapHighlight(highlight: PreviewOverlapHighlight | null): void {
    if (
      this.overlapHighlight?.line === highlight?.line &&
      this.overlapHighlight?.note?.lineIndex === highlight?.note?.lineIndex &&
      this.overlapHighlight?.note?.noteIndex === highlight?.note?.noteIndex
    ) {
      return;
    }
    this.overlapHighlight = highlight;
    this.invalidateFrame();
    this.invalidate?.();
  }

  /** Point the workspace sampler at one line and repaint its focus tint. */
  setSamplingFocus(focus: Preview["samplingFocus"]): void {
    this.samplingFocus = focus;
    this.invalidateFrame();
    this.invalidate?.();
  }

  /** Highlight the workbench action's target without changing chart selection. */
  setScriptFocusLine(lineIndex: number | null): void {
    if (this.scriptFocusLine === lineIndex) {
      return;
    }
    this.scriptFocusLine = lineIndex;
    this.invalidateFrame();
    this.invalidate?.();
  }

  /** Preview one sampled opacity without changing the chart, then repaint. */
  setSamplingAlpha(alpha: Preview["samplingAlpha"]): void {
    this.samplingAlpha = alpha;
    this.invalidateFrame();
    this.invalidate?.();
  }

  /** Drop the cached frame identity when an external display setting changes. */
  invalidateFrame(): void {
    this.lastDrawRequest = null;
    this.invalidationVersion += 1;
  }

  /** Changes whenever an external resource or document invalidates the preview. */
  get invalidationRevision(): number {
    return this.invalidationVersion;
  }

  /** Whether a previously spawned hit effect still needs animation frames. */
  hasActiveHitEffects(): boolean {
    return this.visible && this.hitEffectsActive;
  }

  /** Starts a new future-hit generation without interrupting active effects. */
  beginHitEffectSeek(): void {
    this.hitEffectEpoch += 1;
  }

  /** Upload skin textures and pre-tint hit frames while the editor is idle. */
  prewarm(): void {
    const skin = this.skin;
    if (this.disposed || !skin) {
      return;
    }
    this.cancelPrewarm();
    /** Uploads the skin textures and pre-tints effect frames. */
    const run = (): void => {
      this.prewarmIdleId = null;
      this.prewarmTimer = null;
      if (this.disposed) {
        return;
      }
      this.noteBatch.prewarm(skin);
      skin.prewarmHitEffects?.(this.defaultParticleColor);
    };
    // Defer the upload until the editor is idle, with a bounded fallback delay.
    if (typeof requestIdleCallback === "function") {
      this.prewarmIdleId = requestIdleCallback(run, { timeout: 2000 });
    } else {
      this.prewarmTimer = setTimeout(run, 50);
    }
  }

  /**
   * Compile every loaded shader in the chart away from the paint path.
   *
   * The source set follows the chart identity and `ShaderRuntime.sourceRevision`,
   * so new charts and reloaded files start a pass while an unchanged frame does
   * no work. Programs outside the current set are released at the same time;
   * GPU programs are not JavaScript objects and would otherwise accumulate for
   * the lifetime of the editor.
   */
  private prewarmShaderPrograms(): void {
    const chart = this.chart;
    const revision = this.shaderRuntime.sourceRevision;
    const runtimeRevision = runtimeShaders.getRevision();
    if (!this.applyShaders || !chart || !this.shaderCanvas) {
      if (this.shaderPipeline.programs.size || this.shaderPrewarmChart !== null) {
        this.shaderPipeline.retainSources([]);
        this.shaderPrewarmChart = null;
        this.shaderPrewarmRevision = -1;
        this.shaderPrewarmContentRevision = undefined;
        this.shaderPrewarmRuntimeRevision = -1;
      }
      return;
    }
    if (
      this.shaderPrewarmChart === chart &&
      this.shaderPrewarmRevision === revision &&
      this.shaderPrewarmContentRevision === (this.lastDocumentRevision ?? undefined) &&
      this.shaderPrewarmRuntimeRevision === runtimeRevision
    ) {
      return;
    }
    this.shaderPrewarmChart = chart;
    this.shaderPrewarmRevision = revision;
    this.shaderPrewarmContentRevision = this.lastDocumentRevision ?? undefined;
    this.shaderPrewarmRuntimeRevision = runtimeRevision;
    const entries: ShaderProgramSource[] = [];
    const seen = new Set<string>();
    for (const effect of this.shaderRuntime.effects) {
      const source = this.shaderRuntime.source(effect.shader, effect.sourceName);
      if (!source || seen.has(source)) {
        continue;
      }
      seen.add(source);
      entries.push({ name: effect.shader, source });
    }
    for (const pass of runtimeShaders.active()) {
      const source = runtimeShaders.source(pass.runtimePassId);
      if (!source || seen.has(source)) {
        continue;
      }
      seen.add(source);
      entries.push({ name: pass.shader, source });
    }
    this.shaderPipeline.retainSources(seen);
    if (
      !entries.length ||
      entries.every((entry) => this.shaderPipeline.isSettled(entry.source)) ||
      !this.shaderPipeline.ensure(this.shaderCanvas)
    ) {
      return;
    }
    void this.shaderPipeline.precompile(entries).then(() => {
      if (this.disposed || this.chart !== chart) {
        return;
      }
      // A pass skipped while its program was pending can now draw, so request
      // the frame that makes the compiled shader visible.
      this.invalidateFrame();
      this.invalidate?.();
    });
  }

  /** Prepare noise resources before a caller samples frames without a live clock. */
  prepareNoise(): Promise<boolean> {
    return this.noiseAreas.prepare();
  }

  /** Apply fallback colours without making the renderer know about settings storage. */
  setDefaultColors(colors: PreviewColorSettings): void {
    this.defaultLineColor = [...colors.defaultLineColor];
    this.defaultParticleColor = [...colors.defaultParticleColor];
    this.selectedLineColor = [...colors.selectedLineColor];
    this.multiSelectLineColor = [...colors.multiSelectLineColor];
    this.invalidate?.();
  }

  /**
   * Observes each painted frame's geometry, or null when the document clears.
   * A subscription keeps collection enabled, so callbacks read the frame just
   * drawn; the returned disposer is idempotent.
   */
  observeGeometry(listener: (geometry: HitTestPreviewGeometry | null) => void): () => void {
    this.geometryObservers.add(listener);
    return () => {
      this.geometryObservers.delete(listener);
    };
  }

  /** Returns the current detailed geometry, rendering one extra frame only when necessary. */
  getCollisionGeometry(): HitTestPreviewGeometry | null {
    if (
      !this.lastFrame ||
      !this.viewport ||
      !this.lastDrawRequest ||
      !this.visible ||
      this.disposed
    ) {
      return null;
    }
    const key = this.geometryKey();
    const cached = this.geometryCache.get(key);
    if (cached) {
      return cached;
    }
    this.collectingCachedGeometry = true;
    try {
      this.draw(
        this.lastDrawRequest.chart,
        this.lastDrawRequest.tempo,
        this.lastDrawRequest.seconds,
        this.lastDrawRequest.selectedLine,
        this.lastDrawRequest.selectedNotes,
        { collectGeometry: true, selectedLines: this.selectedLines },
      );
    } finally {
      this.collectingCachedGeometry = false;
    }
    return this.geometryCache.get(this.geometryKey());
  }

  /** Builds the identity of the geometry the last painted frame produced. */
  private geometryKey(): PreviewGeometryKey {
    if (!this.lastFrame || !this.viewport || !this.chart) {
      throw new Error("Preview geometry is not available before the first frame");
    }
    return {
      chart: this.chart,
      revision: this.drawRevision,
      seconds: this.lastFrame.seconds,
      width: this.lastFrame.width,
      height: this.lastFrame.height,
      scale: this.lastFrame.scale,
      scaleX: this.lastFrame.scaleX,
      scaleY: this.lastFrame.scaleY,
      devicePixelRatio: globalThis.devicePixelRatio || 1,
      viewport: this.viewport,
    };
  }

  /** Delivers a geometry snapshot to every observer, isolating listener failures. */
  private notifyGeometry(geometry: HitTestPreviewGeometry | null): void {
    if (!this.geometryObservers.size) {
      return;
    }
    // Copy the set so an observer can unsubscribe from inside the loop.
    for (const listener of [...this.geometryObservers]) {
      try {
        listener(geometry);
      } catch (error) {
        console.error("Preview geometry observer failed", error);
      }
    }
  }

  /** Converts the last frame's hit areas and line frames into the hit-test contract. */
  private buildCollisionGeometry(): HitTestPreviewGeometry {
    if (!this.lastFrame || !this.viewport) {
      throw new Error("Preview geometry is not available before the first frame");
    }
    const point = (x: number, y: number): HitTestPoint => ({ x, y });
    return {
      surface: "preview",
      revision: this.drawRevision,
      seconds: this.lastFrame.seconds,
      width: this.lastFrame.width,
      height: this.lastFrame.height,
      scale: this.lastFrame.scale,
      scaleX: this.lastFrame.scaleX,
      scaleY: this.lastFrame.scaleY,
      devicePixelRatio: globalThis.devicePixelRatio || 1,
      viewport: previewViewportBounds(this.viewport),
      notes: this.noteHitAreas.map((area) => ({
        lineIndex: area.lineIndex,
        noteIndex: area.noteIndex ?? -1,
        kind: area.kind ?? "note",
        head: point(area.x1, area.y1),
        tail: point(area.x2, area.y2),
        radius: area.radius,
        width: area.width ?? area.radius * 2,
        height: area.height,
        headLength: area.headLength,
        tailLength: area.tailLength,
        showHead: area.showHead,
        rotation: area.rotation ?? 0,
      })),
      lines: this.lineFrames.map((line) => ({
        lineIndex: line.lineIndex,
        center: point(line.x, line.y),
        rotation: line.rotation,
        scaleX: line.scaleX,
        scaleY: line.scaleY,
        width: line.width,
        height: line.height,
        corners: line.corners.map((corner) => point(corner.x, corner.y)),
        texture: line.texture,
      })),
    };
  }

  /** Whether the current paint is collecting hit-test geometry. */
  get collectGeometry(): boolean {
    return this.drawCollectGeometry;
  }

  /** Reload custom GLSL sources changed by an external editor. */
  reloadShaderSources(names: readonly string[]): void {
    for (const name of names) {
      this.shaderRuntime.invalidateSource(name);
    }
    if (names.length) {
      this.shaderSourceRevision += 1;
      this.invalidateFrame();
      this.invalidate?.();
    }
  }

  /** Set the chart path used when resolving relative shader assets. */
  setShaderChartName(chartName: string): void {
    this.shaderRuntime.setChartName(chartName);
    this.shaderSourceRevision += 1;
    this.invalidateFrame();
    this.invalidate?.();
  }
  /**
   * Releases GPU, canvas, and noise resources owned by the preview.
   *
   * `releaseContext` asks owned WebGL surfaces to return their context slots;
   * callers use it only when the preview's dedicated canvases are discarded.
   */
  dispose(options?: { readonly releaseContext?: boolean }): void {
    this.disposed = true;
    this.unsubscribeRuntimeShaders();
    this.cancelPrewarm();
    this.clearDocument(false);
    this.geometryObservers.clear();
    this.guideBatch?.dispose();
    this.shaderCompositeDevice.dispose(options);
    this.noiseAreas.dispose();
    this.noteBatch.dispose(options);
    this.display.dispose();
  }

  /** Creates the preview for `canvas`, optionally reusing caller-provided layers. */
  constructor(
    canvas: HTMLCanvasElement,
    layers:
      (Omit<PreviewCanvasLayers, "shader"> & { shader?: HTMLCanvasElement | null }) | null = null,
  ) {
    this.canvas = canvas;
    this.shaderCanvas = layers?.shader ?? null;
    this.shaderMaskCanvas = layers?.mask ?? null;
    this.shaderNoteFieldMaskCanvas = layers?.noteFieldMask ?? null;
    this.scene = new SceneRuntime();
    this.shaderRuntime = new ShaderRuntime(() => {
      if (!this.disposed) {
        this.invalidate?.();
      }
    }, readShaderSource);
    this.shaderPipeline = new ShaderPipeline(() => {
      if (!this.disposed) {
        this.invalidate?.();
      }
    }, this.shaderCanvas);
    this.shaderCompositeDevice = new ShaderCompositeRenderDevice(this.shaderPipeline);
    const sharedBackend = this.shaderPipeline.sharedBackend();
    // The shader framebuffer is not a reliable note surface on every host.
    // Keep the dedicated note canvas so note and judge-line rendering cannot be
    // lost behind an empty shader layer.
    this.sharedNoteBatch = false;
    this.noteBatchCanvas =
      this.sharedNoteBatch && this.shaderCanvas
        ? this.shaderCanvas
        : (layers?.noteBatch ?? document.createElement("canvas"));
    this.noteBatch = new NoteBatch(
      this.noteBatchCanvas,
      "preview",
      this.sharedNoteBatch ? sharedBackend : null,
    );
    if (this.sharedNoteBatch && this.shaderCanvas && sharedBackend) {
      try {
        this.guideBatch = new PreviewGuideBatch(this.shaderCanvas, sharedBackend);
      } catch {
        this.guideBatch = null;
      }
    }
    this.noiseAreas = new NoiseAreaRenderer(
      () => {
        if (!this.disposed) {
          this.invalidateFrame();
          this.invalidate?.();
        }
      },
      () => {
        if (!this.disposed) {
          this.noiseError?.();
        }
      },
    );
    this.backgroundFrame = new PreviewBackground();
    this.display =
      layers?.display ??
      createPreviewDisplay(
        {
          primary: () => this.canvas,
          noteBatch: () => layers?.noteBatch ?? null,
          shader: () => layers?.shader ?? null,
          overlay: () => layers?.overlay ?? null,
        },
        "dedicated",
      );
    this.noteOpacity = 180 / 255;
    this.visible = false;
    this.noteSize = PHIRA_NOTE_SCALE_DEFAULT;
    this.lineScale = 1;
    this.defaultLineColor = [237, 236, 176];
    this.defaultParticleColor = [237, 236, 176];
    this.selectedLineColor = [];
    this.multiSelectLineColor = [];
    this.selectedLines = [];
    this.backgroundEnabled = true;
    this.backgroundAlpha = 0.35;
    this.backgroundBlur = 10.5;
    this.backgroundBrightness = 1;
    this.effectsSince = Infinity;
    this.applyShaders = true;
    this.opacity = 1;
    this.forceOpaque = false;
    this.showHitEffects = true;
    this.showHitParticles = true;
    this.noteHitAreas = [];
    this.selectedNotes = new Map();
    this.soloLine = null;
    this.soloNoiseIndices = null;
    this.focusLine = null;
    this.focusLineColor = [255, 64, 64];
    this.samplingFocus = null;
    this.samplingAlpha = null;
    this.overlayCanvas = layers?.overlay ?? null;
    this.unsubscribeRuntimeShaders = runtimeShaders.subscribe(() => {
      if (this.disposed) {
        return;
      }
      this.invalidateFrame();
      this.invalidate?.();
    });
  }

  /** Drops any queued deferred paint and cancels its scheduled task timer. */
  private cancelPendingFrame(): void {
    this.pendingFrame = null;
    if (this.pendingFrameTimer !== null) {
      clearTimeout(this.pendingFrameTimer);
      this.pendingFrameTimer = null;
    }
    this.pendingFrameScheduled = false;
  }

  /** Cancels any idle or fallback skin-prewarm callback queued for this preview. */
  private cancelPrewarm(): void {
    if (this.prewarmIdleId !== null && typeof cancelIdleCallback === "function") {
      cancelIdleCallback(this.prewarmIdleId);
    }
    this.prewarmIdleId = null;
    if (this.prewarmTimer !== null) {
      clearTimeout(this.prewarmTimer);
      this.prewarmTimer = null;
    }
  }

  /** Queues one deferred paint for the next task turn. */
  private schedulePendingFrame(): void {
    if (this.pendingFrameScheduled || this.disposed) {
      return;
    }
    this.pendingFrameScheduled = true;
    /** Paints the deferred request if one is still pending. */
    const run = (): void => {
      this.pendingFrameTimer = null;
      this.pendingFrameScheduled = false;
      if (this.disposed) {
        this.pendingFrame = null;
        return;
      }
      const pending = this.pendingFrame;
      if (!pending) {
        return;
      }
      if (!this.visible) {
        return;
      }
      this.pendingFrame = null;
      this.draw(
        pending.chart,
        pending.tempo,
        pending.seconds,
        pending.selectedLine,
        pending.selectedNotes,
        {
          selectedLines: pending.selectedLines,
          changedLineIndexes: pending.changedLineIndexes,
          noteChangeHints: pending.noteChangeHints,
          documentRevision: pending.documentRevision,
        },
      );
    };
    // Run the deferred paint in the task queue after the edit frame.
    this.pendingFrameTimer = setTimeout(run, 0);
  }

  /** Whether the last painted frame can serve this request without repainting. */
  private frameReusable(
    chart: Chart,
    tempo: TempoSource,
    seconds: number,
    selectedLine: number,
    selectedNotes: PreviewNoteSelection,
    selectedLines: readonly number[],
    state: {
      chartChanged: boolean;
      lineColorChanged: boolean;
      selectionChanged: boolean;
      collectGeometry: boolean;
    },
    measurement: { readonly width: number; readonly height: number },
  ): boolean {
    if (
      this.lastFrame === null ||
      state.collectGeometry ||
      state.chartChanged ||
      state.lineColorChanged ||
      state.selectionChanged ||
      !this.cameraTracker.matches(this.camera) ||
      !canReusePreviewFrame(
        this.lastDrawRequest,
        chart,
        tempo,
        seconds,
        selectedLine,
        selectedNotes,
        this.hitEffectsActive,
      )
    ) {
      return false;
    }
    return (
      Math.abs(measurement.width - this.lastFrame.width) < 0.5 &&
      Math.abs(measurement.height - this.lastFrame.height) < 0.5
    );
  }

  /** Rebuilds note-derived caches only when notes, tempo, or z-order changed. */
  private updateSceneCollections(
    chart: Chart,
    tempo: TempoSource,
    changedLineIndexes?: readonly number[],
    noteChangeHints?: readonly NoteChangeHint[],
  ): void {
    this.hitStateCache.clear();
    const collections = this.sceneCollections.update(
      chart,
      this.scene,
      tempo,
      changedLineIndexes,
      noteChangeHints,
    );
    this.simultaneous = collections.simultaneous;
    this.completionTimes = collections.completionTimes;
    this.passes = collections.passes;
  }

  /**
   * Cache whether every painted line can share the default line texture batch.
   *
   * Custom textures keep the Canvas path so their relative paint order is
   * unchanged. The answer only changes with the chart or skin bitmap.
   */
  private updateLineBatch(chart: Chart, contentRevision: number | null): void {
    const skin = this.skin ?? null;
    const revision = skin?.textureRevision;
    if (
      this.lineBatchChart === chart &&
      this.lineBatchSkin === skin &&
      this.lineBatchRevision === revision &&
      this.lineBatchContentRevision === contentRevision
    ) {
      return;
    }
    const lineTexture = skin?.lineTexture?.() ?? null;
    if (!lineTexture) {
      // The base skin can finish decoding after the first frame; retry instead
      // of caching a missing texture as a permanent Canvas fallback.
      this.lineBatchable = false;
      this.lineBatchChart = null;
      this.lineBatchSkin = undefined;
      this.lineBatchRevision = undefined;
      this.lineBatchContentRevision = null;
      return;
    }
    this.lineBatchChart = chart;
    this.lineBatchSkin = skin;
    this.lineBatchRevision = revision;
    this.lineBatchContentRevision = contentRevision;
    this.lineBatchable = chartLineBatchable(chart.judgeLineList ?? []);
  }

  /** Resolve the pixel ratio used for the current primary and noise surfaces. */
  private resolvedPixelRatio(canvasFallback: boolean): number {
    if (this.frameMeasurement !== null) {
      return this.framePixelRatio !== null
        ? canvasPixelRatio(this.framePixelRatio)
        : canvasPixelRatio();
    }
    return canvasFallback ? fallbackCanvasPixelRatio() : canvasPixelRatio();
  }

  /** Prepare the clipped preview canvas and paint its chart background. */
  private prepareCanvasFrame(
    measurement: { width: number; height: number },
    drawStarted: number,
  ): {
    context: CanvasRenderingContext2D;
    width: number;
    height: number;
    viewport: PreviewViewport;
    divisor: number;
    contentFrame: ReturnType<typeof previewCameraView>;
    setupMs: number;
  } {
    const offscreen = this.frameMeasurement !== null;
    const canvasFallback = !this.shaderPipeline.webgl2;
    const pixelRatio = this.resolvedPixelRatio(canvasFallback);
    const { context, width, height } = prepareCanvas(
      this.canvas,
      offscreen || !canvasFallback,
      measurement,
      pixelRatio,
    );
    const viewport = previewViewport(
      width,
      height,
      this.aspectRatio ?? DEFAULT_PREVIEW_ASPECT_RATIO,
    );
    const divisor = Math.max(0.01, Number(this.viewDivisor) || 1);
    const contentFrame = previewCameraView(viewport, this.camera, divisor);
    // The clip is screen-fixed; the camera moves the content and the white frame
    // together inside it, so objects beyond the chart frame stay visible.
    this.display.setViewportClip(viewport, divisor, contentFrame);
    if (canvasFallback && !offscreen) {
      const previous = this.lastCanvasClearRect;
      if (previous) {
        context.clearRect(previous.left, previous.top, previous.width, previous.height);
      }
      context.clearRect(viewport.left, viewport.top, viewport.width, viewport.height);
      this.lastCanvasClearRect = viewport;
    } else {
      this.lastCanvasClearRect = null;
    }
    const { scale } = contentFrame;
    context.save();
    context.beginPath();
    context.rect(viewport.left, viewport.top, viewport.width, viewport.height);
    context.clip();
    if (this.applyShaders) {
      context.fillStyle = readCanvasPalette().background;
      context.fillRect(viewport.left, viewport.top, viewport.width, viewport.height);
    }
    const images = this.images;
    let background: TextureImage | null = this.backgroundEnabled
      ? (images?.background ?? null)
      : null;
    if (background && images?.texture) {
      background =
        images.texture(
          images.backgroundName ?? "",
          Math.max(
            PREVIEW_LOGICAL_SIZE.width / (background.naturalWidth ?? 0),
            PREVIEW_LOGICAL_SIZE.height / (background.naturalHeight ?? 0),
          ) *
            scale *
            pixelRatio,
        ) ?? background;
    }
    if (background) {
      context.globalAlpha = this.backgroundAlpha;
      this.backgroundFrame.draw(
        context,
        background,
        contentFrame.width,
        contentFrame.height,
        // Background blur is user-visible; cached static images keep it cheap.
        this.backgroundBlur,
        this.backgroundBrightness,
        pixelRatio,
        images?.backgroundAnimated,
        contentFrame.left,
        contentFrame.top,
        viewport,
      );
      context.globalAlpha = 1;
    } else {
      this.backgroundFrame.clear();
    }
    return {
      context,
      width,
      height,
      viewport,
      divisor,
      contentFrame,
      setupMs: performance.now() - drawStarted,
    };
  }

  /** Fill the reusable visible-note and Hold buckets for one sampled frame. */
  private collectVisibleNotes(
    seconds: number,
    states: SampledLineState[],
    order: readonly number[],
    divisor: number,
  ): {
    visibleNoteCount: number;
    visibleHoldCount: number;
    visibilityMs: number;
    visibilityIndexMs: number;
    visibilityCandidateCount: number;
  } {
    const visibilityStarted = performance.now();
    const lines = this.scene.lines;
    const visibleNotes = this.visibleNoteBuckets;
    const visibleHolds = this.visibleHoldBuckets;
    visibleNotes.length = lines.length;
    visibleHolds.length = lines.length;
    let visibleNoteCount = 0;
    let visibleHoldCount = 0;
    let visibilityIndexMs = 0;
    let visibilityCandidateCount = 0;
    const measureVisibilityIndex = renderDetailedProfileEnabled();
    for (const index of order) {
      const state = states[index];
      const runtime = lines[index];
      const bucket = visibleNotes[index] ?? (visibleNotes[index] = []);
      const holdBucket = visibleHolds[index] ?? (visibleHolds[index] = []);
      // Empty lines cannot contribute visible notes. Avoid entering the per-line
      // directory and timer path for the many structural lines in large charts.
      if (!runtime || runtime.notes.length === 0 || !state) {
        bucket.length = 0;
        holdBucket.length = 0;
        continue;
      }
      runtime.visibleNotes(
        seconds,
        state,
        1600 * divisor + Math.hypot(state.x, state.y),
        bucket,
        holdBucket,
        measureVisibilityIndex,
      );
      visibilityIndexMs += runtime.lastVisibilityStats.indexMs;
      visibilityCandidateCount += runtime.lastVisibilityStats.candidateCount;
      visibleNoteCount += bucket.length;
      visibleHoldCount += holdBucket.length;
    }
    return {
      visibleNoteCount,
      visibleHoldCount,
      visibilityMs: performance.now() - visibilityStarted,
      visibilityIndexMs,
      visibilityCandidateCount,
    };
  }

  /** Build the retained-line key when the current frame can reuse static GPU lines. */
  private retainedLineKey(frame: PreviewFrame): RetainedLineBatchKey | null {
    if (
      !this.lineBatchable ||
      this.drawCollectGeometry ||
      this.soloLine !== null ||
      this.soloNoiseIndices !== null ||
      this.focusLine !== null ||
      this.scriptFocusLine !== null ||
      this.samplingFocus !== null ||
      this.samplingAlpha !== null ||
      this.overlapMenuOpen
    ) {
      return null;
    }
    return {
      chart: frame.chart,
      scene: frame.scene,
      states: frame.states,
      order: frame.order,
      width: frame.width,
      height: frame.height,
      viewport: frame.viewport,
      centerX: frame.centerX,
      centerY: frame.centerY,
      scale: frame.scale,
      scaleX: frame.scaleX,
      scaleY: frame.scaleY,
      lineScale: this.lineScale,
      selectedLineSet: this.selectedLineSet,
      selectedLineColor: this.selectedLineColor,
      multiSelectLineColor: this.multiSelectLineColor,
      defaultLineColor: this.defaultLineColor,
      skin: this.skin,
      skinRevision: this.lineBatchRevision,
    };
  }

  /** Draw note batches, hit effects, noise, shaders, and composited overlays. */
  private drawFrameLayers(
    frame: PreviewFrame,
    options: PreviewDrawOptions,
  ): {
    drawStats: ReturnType<typeof drawLinePasses>;
    notesMs: number;
    effectsMs: number;
    compositeMs: number;
    guide: GuideDrawStats | null;
    shaderSourceUploadMs: number;
    shaderOverlayUploadMs: number;
  } {
    this.noteHitAreas.length = 0;
    this.lineFrames.length = 0;
    const notesStarted = performance.now();
    const hasShaderEffects = frame.shaderEffects.length > 0 || runtimeShaders.hasEnabled();
    if (this.sharedNoteBatch && this.applyShaders && hasShaderEffects) {
      this.shaderPipeline.prepareTarget(
        this.shaderCanvas,
        frame.width,
        frame.height,
        this.shaderTextureLimit ?? null,
      );
    }
    const nextRetainedLineKey = this.retainedLineKey(frame);
    const retainStaticLines =
      nextRetainedLineKey !== null &&
      sameRetainedLineBatchKey(this.retainedLineBatchKey, nextRetainedLineKey);
    const retainedLines = this.noteBatch.begin(
      frame.width,
      frame.height,
      this.skin ?? null,
      frame.viewport,
      1,
      retainStaticLines,
    );
    this.skipStaticLinePass = retainedLines;
    this.retainStaticLineBatch = nextRetainedLineKey !== null;
    // Resolve every note texture once for this pass; the per-note path then reads a slot
    // instead of calling the skin. `null` means the batch is inactive, so no note is
    // submitted and an empty table is never read.
    this.noteTextures = this.noteBatch.prepareNoteTextures(this.skin ?? null) ?? EMPTY_TEXTURES;
    this.runtimeNoteFieldBindings = runtimeShaders.activeNoteFieldMaskBindings();
    this.shaderMaskContext = this.prepareShaderMask(frame);
    this.shaderNoteFieldMaskContext = this.prepareShaderNoteFieldMask(frame);
    const drawStats = drawLinePasses(this, frame);
    this.shaderMaskContext = null;
    this.shaderNoteFieldMaskContext = null;
    this.runtimeNoteFieldBindings = [];
    if (nextRetainedLineKey !== null && !retainedLines && this.noteBatch.isActive()) {
      this.noteBatch.retainLineBatch();
      this.retainedLineBatchKey = this.noteBatch.isActive() ? nextRetainedLineKey : null;
    } else if (nextRetainedLineKey === null || !retainedLines) {
      this.retainedLineBatchKey = null;
    }
    this.skipStaticLinePass = false;
    this.retainStaticLineBatch = false;
    const drawnNotes = drawStats.notes + drawStats.holds;
    if (
      !this.batchWarningShown &&
      this.skin &&
      drawnNotes >= 512 &&
      !(this.noteBatch.isActive() && drawStats.batchFallbacks * 2 < drawnNotes)
    ) {
      this.batchWarningShown = true;
      this.batchWarning?.();
    }
    const notesMs = performance.now() - notesStarted;
    const effectsStarted = performance.now();
    this.hitEffectsActive = this.showHitEffects ? drawHitEffects(this, frame) : false;
    const effectsMs = performance.now() - effectsStarted;
    const compositeStarted = performance.now();
    const shaderInputEligible = this.sharedNoteBatch && this.applyShaders && hasShaderEffects;
    if (!shaderInputEligible) {
      // The ordinary path owns the note canvas and needs one final submission.
      // When shaders are active, defer this submission to finishToFramebuffer so
      // notes enter the same WebGL texture as the shader source.
      this.noteBatch.finish();
    }
    this.noiseComposited =
      (this.soloLine === null || this.soloNoiseIndices !== null) &&
      this.noiseAreas.draw(
        frame,
        this.canvas,
        shaderInputEligible ? null : this.noteBatch.isActive() ? this.noteBatchCanvas : null,
        this.detailedNoise ?? detailedNoiseRendering.get(),
        shaderInputEligible
          ? () => {
              this.noteBatch.finish();
              return this.noteBatchCanvas;
            }
          : undefined,
        {
          allowFallback: !this.strictDetailedNoise,
          pixelRatio: this.resolvedPixelRatio(!this.shaderPipeline.webgl2),
          soloNoiseIndices: this.soloNoiseIndices,
        },
      );
    const shaderInput =
      !this.noiseComposited && shaderInputEligible && this.noteBatch.isActive()
        ? this.noteBatch
        : null;
    const shaderOverlay =
      !this.noiseComposited &&
      !this.sharedNoteBatch &&
      this.applyShaders &&
      hasShaderEffects &&
      this.noteBatch.isActive()
        ? this.noteBatchCanvas
        : null;
    const guide = drawComposite(this, frame, shaderOverlay, shaderInput);
    this.images?.trim?.();
    return {
      drawStats,
      notesMs,
      effectsMs,
      compositeMs: performance.now() - compositeStarted,
      guide,
      shaderSourceUploadMs: this.shaderPipeline.lastFrameMetrics.sourceUploadMs,
      shaderOverlayUploadMs: this.shaderPipeline.lastFrameMetrics.overlayUploadMs,
    };
  }

  /** Clear and prepare the semantic RGBA mask atlas for one frame. */
  private prepareShaderMask(frame: PreviewFrame): CanvasRenderingContext2D | null {
    if (!this.applyShaders || !runtimeShaders.hasLayerMask()) {
      return null;
    }
    let canvas = this.shaderMaskCanvas;
    if (!canvas) {
      canvas = document.createElement("canvas");
      this.shaderMaskCanvas = canvas;
    }
    const width = Math.max(1, Math.round(frame.width));
    const height = Math.max(1, Math.round(frame.height));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const context = canvas.getContext("2d");
    if (!context) {
      return null;
    }
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    return context;
  }

  /** Clear and prepare the note-field mask atlas for one frame. */
  private prepareShaderNoteFieldMask(frame: PreviewFrame): CanvasRenderingContext2D | null {
    if (!this.applyShaders || !runtimeShaders.hasNoteFieldMask()) {
      return null;
    }
    let canvas = this.shaderNoteFieldMaskCanvas;
    if (!canvas) {
      canvas = document.createElement("canvas");
      this.shaderNoteFieldMaskCanvas = canvas;
    }
    const width = Math.max(1, Math.round(frame.width));
    const height = Math.max(1, Math.round(frame.height));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const context = canvas.getContext("2d");
    if (!context) {
      return null;
    }
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    return context;
  }

  /**
   * Build a complete scene before the first visible frame.
   *
   * Each call compiles one bounded slice and yields, so the loading surface can
   * paint and report progress. The prepared scene is published only when every
   * line is compiled; a half-built scene is never sampled.
   */
  async prepareScene(
    chart: Chart,
    tempo: TempoSource,
    onProgress?: (completed: number, total: number) => void,
  ): Promise<void> {
    const generation = ++this.prepareGeneration;
    this.cancelPendingFrame();
    if (this.disposed) {
      return;
    }
    const scene = new SceneRuntime();
    for (;;) {
      if (generation !== this.prepareGeneration || this.disposed) {
        return;
      }
      const result = scene.compileSlice(chart, tempo, this.defaultLineColor, {
        maxObjects: SCENE_PATCH_MAX_OBJECTS,
        maxLines: SCENE_PATCH_MAX_LINES,
      });
      onProgress?.(result.completedLines, result.totalLines);
      if (generation !== this.prepareGeneration || this.disposed) {
        return;
      }
      if (result.done) {
        break;
      }
      await yieldToHost();
    }
    if (generation !== this.prepareGeneration || this.disposed) {
      return;
    }
    // Publish the complete scene immediately. Waiting for the next draw to
    // swap it left the live surface sampling the previous empty runtime when
    // the first frame landed before the preview became visible.
    this.scene = scene;
    // Old sample slots belong to the previous runtime and may hold the frozen
    // empty state; a fresh scene must start from a clean reusable target.
    this.sampledStates.length = 0;
    this.hitStateCache.clear();
    this.sceneCollections.clear();
    this.simultaneous = null;
    this.completionTimes = [];
    this.passes = [];
    this.lastDocumentRevision = null;
    this.revisionStepEligible = false;
    this.sceneRefreshPending = true;
    this.cancelPendingFrame();
    this.lastFrame = null;
    this.invalidateFrame();
    this.invalidate?.();
  }

  /**
   * Paints one preview frame, or returns early when the last frame matches.
   * `collectGeometry` forces hit geometry and `deferHeavyFrame` postpones
   * expensive repaints past the interaction frame.
   */
  draw(
    chart: Chart,
    tempo: TempoSource,
    seconds: number,
    selectedLine: number,
    selectedNotes: PreviewNoteSelection = new Map(),
    options: PreviewDrawOptions = {},
  ): void {
    if (!this.visible || this.disposed) {
      return;
    }
    const preservePendingFrame = this.collectingCachedGeometry;
    this.collectingCachedGeometry = false;
    const drawStarted = performance.now();
    const refreshScene = this.sceneRefreshPending;
    const previousSceneChart = this.scene.chart;
    const previousTempo = this.scene.tempo;
    const revisionChanged =
      options.documentRevision !== undefined &&
      this.lastDocumentRevision !== options.documentRevision;
    const pendingSceneCompile = this.scene.hasDeferredCompile;
    const chartChanged =
      refreshScene ||
      this.scene.chart !== chart ||
      previousTempo !== tempo ||
      revisionChanged ||
      pendingSceneCompile;
    const lineColorChanged =
      this.scene.defaultLineColor.length !== this.defaultLineColor.length ||
      this.scene.defaultLineColor.some(
        (channel, index) => channel !== this.defaultLineColor[index],
      );
    const liveGeometry = this.geometryObservers.size > 0;
    const collectGeometry = options.collectGeometry === true || liveGeometry;
    const selectedLines =
      options.selectedLines && options.selectedLines.length
        ? options.selectedLines
        : [selectedLine];
    const selectionChanged = !sameLineSelection(this.selectedLines, selectedLines);
    // One cached layout read feeds both the reuse check and canvas preparation.
    const measurement =
      this.frameMeasurement ??
      (this.display.kind === "workspace-underlay"
        ? { width: this.canvas.clientWidth, height: this.canvas.clientHeight }
        : measureCanvas(this.canvas));
    if (
      this.frameReusable(
        chart,
        tempo,
        seconds,
        selectedLine,
        selectedNotes,
        selectedLines,
        {
          chartChanged,
          lineColorChanged,
          selectionChanged,
          collectGeometry,
        },
        measurement,
      )
    ) {
      this.cancelPendingFrame();
      return;
    }
    const previousPending = this.pendingFrame;
    const coalescedEdit =
      previousPending !== null &&
      (previousPending.hintsInvalidated === true ||
        previousPending.chart !== chart ||
        previousPending.documentRevision !== options.documentRevision);
    const singleStepRevision =
      options.documentRevision === undefined
        ? !coalescedEdit
        : this.revisionStepEligible &&
          this.lastDocumentRevision !== null &&
          options.documentRevision === this.lastDocumentRevision + 1;
    const hintsValid =
      !refreshScene && !pendingSceneCompile && !coalescedEdit && singleStepRevision;
    const effectiveChangedLineIndexes = hintsValid ? options.changedLineIndexes : undefined;
    const effectiveNoteChangeHints = hintsValid ? options.noteChangeHints : undefined;
    const heavyFrame = chartChanged || this.lastVisibleNoteCount > 400;
    if (options.deferHeavyFrame && heavyFrame && !collectGeometry && this.lastFrame) {
      // Leave `lastDrawRequest` untouched so the scheduled paint is not skipped as reusable.
      this.pendingFrame = {
        chart,
        tempo,
        seconds,
        selectedLine,
        selectedNotes,
        selectedLines,
        documentRevision: options.documentRevision,
        changedLineIndexes: effectiveChangedLineIndexes,
        noteChangeHints: effectiveNoteChangeHints,
        hintsInvalidated: !hintsValid,
      };
      this.schedulePendingFrame();
      return;
    }
    // A geometry-only repaint redraws the same pixels; keep the shader texture.
    const pixelsUnchanged =
      collectGeometry &&
      this.frameReusable(
        chart,
        tempo,
        seconds,
        selectedLine,
        selectedNotes,
        selectedLines,
        {
          chartChanged,
          lineColorChanged,
          selectionChanged,
          collectGeometry: false,
        },
        measurement,
      );
    if (!pixelsUnchanged) {
      this.shaderSourceRevision += 1;
    }
    this.sceneRefreshPending = false;
    if (selectionChanged) {
      this.selectedLineSet = new Set(selectedLines);
    }
    this.selectedLines = selectedLines;
    if (!preservePendingFrame) {
      this.cancelPendingFrame();
    }
    this.drawCollectGeometry = collectGeometry;
    this.lastDrawRequest = { chart, tempo, seconds, selectedLine, selectedNotes };
    if (options.documentRevision !== undefined) {
      const previousRevision = this.lastDocumentRevision;
      const collidingRevision =
        previousRevision === options.documentRevision &&
        previousSceneChart !== null &&
        previousSceneChart !== chart;
      const revisionDecreased =
        previousRevision !== null && options.documentRevision < previousRevision;
      const foreignRefresh =
        refreshScene && previousSceneChart !== null && previousSceneChart !== chart;
      const revisionIncreased =
        previousRevision === null || options.documentRevision > previousRevision;
      this.lastDocumentRevision = options.documentRevision;
      if (
        collidingRevision ||
        revisionDecreased ||
        foreignRefresh ||
        options.documentRevision <= 0
      ) {
        this.revisionStepEligible = false;
      } else if (revisionIncreased) {
        this.revisionStepEligible = true;
      }
    } else if (previousSceneChart !== chart || previousTempo !== tempo || refreshScene) {
      this.lastDocumentRevision = null;
      this.revisionStepEligible = false;
    }
    this.chart = chart;
    this.updateLineBatch(chart, options.documentRevision ?? null);
    let sceneCompileMs = 0;
    let sceneCollectionsMs = 0;
    let shaderCompileMs = 0;
    if (chartChanged || lineColorChanged) {
      const started = performance.now();
      this.scene.compile(
        chart,
        tempo,
        this.defaultLineColor,
        chartChanged ? effectiveChangedLineIndexes : undefined,
        chartChanged ? effectiveNoteChangeHints : undefined,
        this.invalidate
          ? { maxObjects: SCENE_PATCH_MAX_OBJECTS, maxLines: SCENE_PATCH_MAX_LINES }
          : undefined,
      );
      sceneCompileMs = performance.now() - started;
      if (this.scene.hasDeferredCompile) {
        // A paged batch is larger than one frame's compile budget. Painting the
        // slice now keeps the surface responsive; bump the invalidation revision
        // without dropping `lastDrawRequest` so the next frame bypasses heavy-frame
        // deferral and cadence throttling while hit-test geometry stays available.
        this.invalidationVersion += 1;
        this.invalidate?.();
      }
    }
    if (chartChanged) {
      const started = performance.now();
      this.updateSceneCollections(
        chart,
        tempo,
        effectiveChangedLineIndexes,
        effectiveNoteChangeHints,
      );
      sceneCollectionsMs = performance.now() - started;
    }
    // Start source loading and idle compilation before the composite pass can
    // request a program. A pending source is skipped for this frame instead of
    // linking synchronously while the transport is playing.
    if (this.applyShaders) {
      const started = performance.now();
      this.shaderRuntime.compile(chart, tempo, options.documentRevision);
      shaderCompileMs = performance.now() - started;
    }
    const prewarmStarted = performance.now();
    this.prewarmShaderPrograms();
    const shaderPrewarmMs = performance.now() - prewarmStarted;
    const shaderEffects: readonly PreviewShaderEffect[] = this.applyShaders
      ? this.shaderRuntime.activeInto(seconds)
      : [];
    const canvasPrepareStarted = performance.now();
    const prepared = this.prepareCanvasFrame(measurement, drawStarted);
    const canvasPrepareMs = performance.now() - canvasPrepareStarted;
    const { context, width, height, viewport, divisor, contentFrame, setupMs } = prepared;
    const { scale, scaleX, scaleY, centerX, centerY } = contentFrame;
    // Each frame samples into a fresh state array.
    // Preview only needs floor distance on lines that own notes; structural lines still
    // need their transform and alpha, but integrating their speed layers is wasted work.
    const sampleStarted = performance.now();
    setEventTrackSamplingStatsEnabled(renderDetailedProfileEnabled());
    resetEventTrackSamplingStats();
    const states = this.scene.sampleInto(seconds, this.sampledStates, false);
    const sampleMs = performance.now() - sampleStarted;
    const eventCursorStats = eventTrackSamplingStats();
    const order = this.scene.order;
    const noteOrder = this.scene.noteOrder;
    this.viewport = viewport;
    this.selectedLine = selectedLine;
    this.selectedNotes = selectedNotes;
    const staticGuide = this.staticGuideProjection;
    const reuseStaticGuides =
      this.scene.allStatesStatic &&
      staticGuide !== null &&
      staticGuide.chart === chart &&
      staticGuide.order === order &&
      staticGuide.centerX === centerX &&
      staticGuide.centerY === centerY &&
      staticGuide.scaleX === scaleX &&
      staticGuide.scaleY === scaleY;
    if (!reuseStaticGuides) {
      this.guides = lineGuides(
        states,
        chart.judgeLineList ?? [],
        order,
        centerX,
        centerY,
        scaleX,
        scaleY,
        this.guideBuffer,
      );
      this.guideRevision += 1;
      this.staticGuideProjection = this.scene.allStatesStatic
        ? { chart, order, centerX, centerY, scaleX, scaleY }
        : null;
    }
    const {
      visibleNoteCount,
      visibleHoldCount,
      visibilityMs,
      visibilityIndexMs,
      visibilityCandidateCount,
    } = this.collectVisibleNotes(seconds, states, noteOrder, divisor);
    const lines = this.scene.lines;
    const visibleNotes = this.visibleNoteBuckets;
    const visibleHolds = this.visibleHoldBuckets;
    let runtimeShaderFrame: ShaderRuntimeFrame | null = null;
    if (this.applyShaders && runtimeShaders.hasEnabled()) {
      const beat = typeof tempo.beat === "function" ? tempo.beat(seconds) : 0;
      runtimeShaderFrame = {
        beat,
        playing: options.playing === true,
        rate: options.playbackRate ?? 1,
      };
    }
    const frame: PreviewFrame = {
      context,
      chart,
      tempo,
      scene: this.scene,
      states,
      order,
      visibleNotes,
      visibleHolds,
      seconds,
      selectedLine,
      width,
      height,
      centerX,
      centerY,
      scale,
      scaleX,
      scaleY,
      effectTime: options.effectTime ?? performance.now() / 1000,
      viewport,
      shaderEffects,
      shaderSourceRevision: this.shaderSourceRevision,
      runtimeShaderFrame,
    };
    const {
      drawStats,
      notesMs,
      effectsMs,
      compositeMs,
      guide,
      shaderSourceUploadMs,
      shaderOverlayUploadMs,
    } = this.drawFrameLayers(frame, options);
    this.lastFrame = {
      seconds,
      width,
      height,
      scale,
      scaleX,
      scaleY,
    };
    this.cameraTracker.remember(this.camera);
    this.drawRevision += 1;
    if (this.drawCollectGeometry) {
      const geometry = this.buildCollisionGeometry();
      this.geometryCache.set(this.geometryKey(), geometry);
      this.drawCollectGeometry = false;
      this.notifyGeometry(geometry);
    } else {
      this.geometryCache.clear();
      this.drawCollectGeometry = false;
    }
    this.lastVisibleNoteCount = visibleNoteCount + visibleHoldCount;
    reportPreviewTiming({
      seconds,
      totalMs: performance.now() - drawStarted,
      sceneCompileMs,
      sceneCollectionsMs,
      shaderCompileMs,
      shaderPrewarmMs,
      canvasPrepareMs,
      setupMs,
      sampleMs,
      visibilityMs,
      visibilityIndexMs,
      visibilityCandidateCount,
      notesMs,
      effectsMs,
      compositeMs,
      shaderSourceUploadMs,
      shaderOverlayUploadMs,
      guideDrawMs: guide?.durationMs ?? 0,
      guideGroupCount: guide?.groupCount ?? 0,
      guideVisibleGroupCount: guide?.visibleGroupCount ?? 0,
      guideTextCacheHits: guide?.textCacheHits ?? 0,
      guideTextCacheMisses: guide?.textCacheMisses ?? 0,
      guideDrawCalls: guide?.drawCalls ?? 0,
      guideRenderPath: guide?.renderPath ?? "canvas_fallback",
      visibleNoteCount,
      visibleHoldCount,
      lineCount: lines.length,
      drawnLineCount: drawStats.lines,
      drawnNoteCount: drawStats.notes,
      drawnHoldCount: drawStats.holds,
      batchFallbackCount: drawStats.batchFallbacks,
      fallbackReasons: drawStats.fallbackReasons,
      lineDrawMs: drawStats.lineMs,
      noteDrawMs: drawStats.noteMs,
      collectGeometry,
      noteBatchActive: this.noteBatch.isActive(),
      sampledLineCount: this.scene.lastSampleStats.sampledLineCount,
      staticLineCacheHits: this.scene.lastSampleStats.staticLineCacheHits,
      continuousLineCount: this.scene.lastSampleStats.continuousLineCount,
      parentComposeCount: this.scene.lastSampleStats.parentComposeCount,
      stateCopyCount: this.scene.lastSampleStats.stateCopyCount,
      eventCursorHits: eventCursorStats.cursorHits,
      eventCursorMisses: eventCursorStats.cursorMisses,
      renderPath: this.noteBatch.isActive()
        ? drawStats.batchFallbacks > 0
          ? "mixed"
          : "webgl_batch"
        : "canvas_fallback",
    });
  }
}
