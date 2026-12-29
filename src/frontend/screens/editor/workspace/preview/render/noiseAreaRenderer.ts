/** Composes the preview scene and draws sampled noise areas over it. */
import {
  NoiseAreaRuntime,
  type NoiseAreaSample,
} from "../../../../../../core/global/chart/noise/noiseRuntime.ts";
import type { BlockArea } from "../../../../../../core/global/chart/noise/blockArea.ts";
import { blockAreaColor } from "../../../../../../core/global/chart/noise/blockAreaColor.ts";
import type { TempoSource } from "../../../../../../core/global/chart/timing/events.ts";
import type { PreviewFrame } from "../scene/previewTypes.ts";
import { canvasPixelRatio } from "../../../canvas/canvas2d.ts";
import { NoiseFieldPipeline, type NoiseMaskEntry } from "./noiseFieldPipeline.ts";
import { noiseSourceSlice, partitionNoiseMaskEntries } from "./noiseGeometry.ts";
import {
  noiseLinePreviewArea,
  sampleNoiseLinePreviewInto,
} from "../../../../../../core/global/chart/noise/noiseLinePreview.ts";
import { noiseLineSettings } from "../../../../../../core/global/chart/noise/noiseLine.ts";
import { noiseLineSizeAt } from "../../../../../../core/global/chart/noise/noiseLineSize.ts";
import { noiseParentIndex } from "../../../../../../core/global/chart/noise/noiseParent.ts";
import type { JudgeLine } from "../../../../../../core/global/chart/chart.ts";
import { TempoMap } from "../../../../../../core/global/chart/timing/tempo.ts";

interface NoiseAreaSource {
  area: BlockArea;
  lineIndex?: number;
}

interface MutableNoiseMaskEntry extends Omit<NoiseMaskEntry, "vertices"> {
  vertices: { x: number; y: number }[];
}

/** Bounded NoiseField GPU pipeline recovery attempts between document clears. */
const MAX_PIPELINE_RECOVERY_ATTEMPTS = 3;
/** Minimum interval between automatic GPU pipeline rebuild attempts, in milliseconds. */
const PIPELINE_RECOVERY_COOLDOWN_MS = 1000;
/** Grace period allowing an existing context to restore in place before rebuilding, in ms. */
const CONTEXT_RESTORE_GRACE_MS = 1500;
/** Stable GPU rendering duration required before resetting recovery attempts, in ms. */
const PIPELINE_STABLE_RESET_MS = 5000;

/** Optional per-frame policy overrides for `NoiseAreaRenderer.draw()`. */
export interface NoiseAreaDrawOptions {
  /** Allow 2D Canvas fallback when detailed GPU noise is unavailable; defaults to true. */
  readonly allowFallback?: boolean;
  /** Caller-owned device pixel ratio used to size the offscreen composition surface. */
  readonly pixelRatio?: number;
}

/** Minimal NoiseField GPU pipeline contract consumed by `NoiseAreaRenderer`. */
export interface NoiseFieldPipelineLike {
  readonly isFailed: boolean;
  readonly isContextLost: boolean;
  readonly isRecovering: boolean;
  whenReady(): Promise<boolean>;
  render(
    scene: HTMLCanvasElement,
    entries: readonly NoiseMaskEntry[],
    seconds: number,
  ): HTMLCanvasElement | null;
  dispose(): void;
}

/** Factory building one `NoiseFieldPipelineLike` instance for detailed rendering. */
export type NoiseFieldPipelineFactory = (
  invalidate: () => void,
  onError: () => void,
) => NoiseFieldPipelineLike;

/** Create one reusable GPU-entry shell; its point arrays are filled per frame. */
function createMaskEntry(): MutableNoiseMaskEntry {
  return { state: "hidden", invert: false, vertices: [] };
}

function drawViewportSlice(
  destination: CanvasRenderingContext2D,
  source: HTMLCanvasElement,
  frame: PreviewFrame,
  fallbackRatio: number,
  width: number,
  height: number,
): void {
  if (!(source.width > 0) || !(source.height > 0) || !(width > 0) || !(height > 0)) {
    return;
  }
  const slice = noiseSourceSlice(source, frame, fallbackRatio);
  if (!(slice.width > 0) || !(slice.height > 0)) {
    return;
  }
  destination.drawImage(source, slice.x, slice.y, slice.width, slice.height, 0, 0, width, height);
}

/** Maintains reusable viewport-sized surfaces and the optional NoiseField pipeline. */
export class NoiseAreaRenderer {
  private readonly scene = document.createElement("canvas");
  private sceneContext: CanvasRenderingContext2D | null = this.scene.getContext("2d");
  private readonly surfaces = new Map<string, HTMLCanvasElement>();
  private readonly surfaceContexts = new Map<string, CanvasRenderingContext2D>();
  private runtimes = new WeakMap<
    BlockArea,
    { tempo: TempoSource; aspect: number; runtime: NoiseAreaRuntime }
  >();
  private pipeline: NoiseFieldPipelineLike | null = null;
  private recoveryAttempts = 0;
  private nextRecoveryAt = 0;
  private contextLostSince: number | null = null;
  private stableSince: number | null = null;
  /** Keeps the 2D fallback active until a pipeline that lost context renders again. */
  private detailedRecoveryPending = false;
  private recoveryTimer: ReturnType<typeof setTimeout> | null = null;
  private recoveryTimerDueAt = 0;
  private disposed = false;
  private readonly lineAreas = new WeakMap<
    JudgeLine,
    { chart: object; bpm: object; area: BlockArea }
  >();
  private readonly lineTempos = new WeakMap<object, TempoMap>();
  private readonly areaSources: NoiseAreaSource[] = [];
  /** Reused entry objects; the array is truncated to the current frame's entry count. */
  private readonly entries: MutableNoiseMaskEntry[] = [];
  private readonly simpleGroups: [NoiseMaskEntry[], NoiseMaskEntry[]] = [[], []];
  private readonly invalidate: () => void;
  private readonly onError: () => void;
  private readonly createPipeline: NoiseFieldPipelineFactory;
  /**
   * Creates the renderer; `invalidate` requests a repaint and `onError` reports GPU failure.
   * `createPipeline` lets tests inject a lightweight NoiseField pipeline stub.
   */
  constructor(
    invalidate: () => void,
    onError: () => void = () => {},
    createPipeline: NoiseFieldPipelineFactory = (invalidatePipeline, onPipelineError) =>
      new NoiseFieldPipeline(invalidatePipeline, onPipelineError),
  ) {
    this.invalidate = invalidate;
    this.onError = onError;
    this.createPipeline = createPipeline;
  }
  /** Cancel any scheduled recovery invalidation timer. */
  private cancelRecoveryTimer(): void {
    if (this.recoveryTimer !== null) {
      clearTimeout(this.recoveryTimer);
      this.recoveryTimer = null;
    }
    this.recoveryTimerDueAt = 0;
  }
  /** Schedule one invalidation at `targetAt` without starving behind frequent repaints. */
  private scheduleRecoveryAt(targetAt: number, now: number): void {
    if (this.disposed) {
      return;
    }
    if (this.recoveryTimer !== null && this.recoveryTimerDueAt <= targetAt) {
      return;
    }
    this.cancelRecoveryTimer();
    const delay = Math.max(1, Math.ceil(targetAt - now));
    this.recoveryTimerDueAt = targetAt;
    this.recoveryTimer = setTimeout(() => {
      this.recoveryTimer = null;
      this.recoveryTimerDueAt = 0;
      if (!this.disposed) {
        this.invalidate();
      }
    }, delay);
  }
  /** Create a pipeline whose callbacks ignore disposed or superseded instances. */
  private buildPipeline(): NoiseFieldPipelineLike {
    let created: NoiseFieldPipelineLike | null = null;
    let constructing = true;
    try {
      const pipeline = this.createPipeline(
        () => {
          if (!this.disposed && (constructing || this.pipeline === created)) {
            this.invalidate();
          }
        },
        () => {
          if (!this.disposed && (constructing || this.pipeline === created)) {
            this.onError();
          }
        },
      );
      created = pipeline;
      return pipeline;
    } finally {
      constructing = false;
    }
  }
  /** Maintain one recovery policy for both pre-render and post-render failures. */
  private updatePipelineRecovery(now: number, allowRebuild: boolean): void {
    const pipeline = this.pipeline;
    if (!pipeline) {
      return;
    }
    if (pipeline.isRecovering && !pipeline.isFailed && !pipeline.isContextLost) {
      // Context loss and restore may both occur between draw calls. Keep the
      // detailed layer suppressed until the pipeline reports ready again.
      this.detailedRecoveryPending = true;
      this.stableSince = null;
      this.contextLostSince = null;
      this.cancelRecoveryTimer();
      return;
    }
    if (pipeline.isContextLost && !pipeline.isFailed) {
      this.detailedRecoveryPending = true;
      this.stableSince = null;
      this.contextLostSince ??= now;
      const graceEndsAt = this.contextLostSince + CONTEXT_RESTORE_GRACE_MS;
      if (this.recoveryAttempts >= MAX_PIPELINE_RECOVERY_ATTEMPTS) {
        this.cancelRecoveryTimer();
        return;
      }
      if (allowRebuild && now >= graceEndsAt && now >= this.nextRecoveryAt) {
        pipeline.dispose();
        this.pipeline = null;
        this.contextLostSince = null;
        this.recoveryAttempts += 1;
        this.nextRecoveryAt = now + PIPELINE_RECOVERY_COOLDOWN_MS;
        this.cancelRecoveryTimer();
        return;
      }
      this.scheduleRecoveryAt(
        Math.max(graceEndsAt, this.nextRecoveryAt, allowRebuild ? now + 1 : now),
        now,
      );
      return;
    }
    if (pipeline.isFailed) {
      this.stableSince = null;
      this.contextLostSince = null;
      if (this.recoveryAttempts >= MAX_PIPELINE_RECOVERY_ATTEMPTS) {
        this.cancelRecoveryTimer();
        return;
      }
      if (allowRebuild && now >= this.nextRecoveryAt) {
        pipeline.dispose();
        this.pipeline = null;
        this.recoveryAttempts += 1;
        this.nextRecoveryAt = now + PIPELINE_RECOVERY_COOLDOWN_MS;
        this.cancelRecoveryTimer();
        return;
      }
      this.scheduleRecoveryAt(Math.max(now + 1, this.nextRecoveryAt), now);
      return;
    }
    this.contextLostSince = null;
    this.cancelRecoveryTimer();
  }
  /** Initialize detailed noise before an offline render reaches its first area. */
  async prepare(): Promise<boolean> {
    if (this.disposed) {
      return false;
    }
    if (this.pipeline && (this.pipeline.isFailed || this.pipeline.isContextLost)) {
      this.cancelRecoveryTimer();
      this.contextLostSince = null;
      this.stableSince = null;
      this.pipeline.dispose();
      this.pipeline = null;
    }
    let pipeline = this.pipeline;
    if (!pipeline) {
      pipeline = this.buildPipeline();
      if (this.disposed) {
        pipeline.dispose();
        return false;
      }
      this.pipeline = pipeline;
    }
    const ready = await pipeline.whenReady();
    return ready && !this.disposed && this.pipeline === pipeline;
  }
  /** Returns a cleared scratch context for `name`, resizing it when needed. */
  private layer(name: string, width: number, height: number): CanvasRenderingContext2D {
    let canvas = this.surfaces.get(name);
    if (!canvas) {
      canvas = document.createElement("canvas");
      this.surfaces.set(name, canvas);
    }
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    let context: CanvasRenderingContext2D | null = this.surfaceContexts.get(name) ?? null;
    if (!context) {
      context = canvas.getContext("2d");
      if (context) {
        this.surfaceContexts.set(name, context);
      }
    }
    if (!context) {
      throw new Error("Noise area canvas unavailable");
    }
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalCompositeOperation = "source-over";
    context.globalAlpha = 1;
    context.clearRect(0, 0, width, height);
    return context;
  }
  /** Samples one area, reusing its runtime while tempo and aspect stay unchanged. */
  private sample(
    area: BlockArea,
    tempo: TempoSource,
    seconds: number,
    aspect: number,
  ): NoiseAreaSample {
    let entry = this.runtimes.get(area);
    if (!entry || entry.tempo !== tempo || entry.aspect !== aspect) {
      entry = { tempo, aspect, runtime: new NoiseAreaRuntime(area, tempo, aspect) };
      this.runtimes.set(area, entry);
    }
    return entry.runtime.sampleInto(seconds);
  }
  /** Build one canvas-space polygon from normalized area vertices. */
  private canvasPath(vertices: NoiseMaskEntry["vertices"], width: number, height: number): Path2D {
    const path = new Path2D();
    for (const [index, point] of vertices.entries()) {
      const x = ((point.x + 1) * width) / 2;
      const y = ((1 - point.y) * height) / 2;
      if (index) {
        path.lineTo(x, y);
      } else {
        path.moveTo(x, y);
      }
    }
    path.closePath();
    return path;
  }
  /** Paint the moving diagonal hatch that keeps an inactive area readable. */
  private hatch(
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
    seconds: number,
  ): void {
    const spacing = 18;
    const offset = (seconds * 30) % spacing;
    context.strokeStyle = "rgba(255,255,255,0.32)";
    context.lineWidth = 2;
    for (let x = -height - spacing; x <= width + spacing; x += spacing) {
      context.beginPath();
      context.moveTo(x + offset, 0);
      context.lineTo(x + offset + height, height);
      context.stroke();
    }
  }
  /** Paints the 2-D fallback overlay for mask entries when GPU rendering is unavailable. */
  private simple(
    entries: readonly NoiseMaskEntry[],
    width: number,
    height: number,
    seconds: number,
  ): boolean {
    if (typeof Path2D !== "function") {
      return false;
    }
    const overlay = this.layer("overlay", width, height);
    partitionNoiseMaskEntries(entries, this.simpleGroups);
    for (let activeIndex = 0; activeIndex < 2; activeIndex++) {
      const active = activeIndex === 1;
      const group = this.simpleGroups[activeIndex];
      if (!group.length) {
        continue;
      }
      const normal = this.layer("normal", width, height),
        inverted = this.layer("inverted", width, height),
        overlap = this.layer("overlap", width, height),
        coverage = this.layer("coverage", width, height),
        material = this.layer("material", width, height);
      for (const entry of group) {
        const path = this.canvasPath(entry.vertices, width, height);
        const rgb =
          entry.color?.map((channel) => Math.round(channel * 255)) ??
          (active ? [182, 60, 60] : [127, 35, 35]);
        // The simple mode is an editing aid: it stays light enough that notes
        // and their outlines remain readable underneath every area.
        material.fillStyle = `rgba(${rgb.join(",")},${active ? 0.34 : 0.16})`;
        // Replacing covered pixels avoids increasing alpha when areas overlap.
        material.save();
        material.clip(path);
        material.clearRect(0, 0, width, height);
        material.fill(path);
        if (!active) {
          // Inactive areas get a moving diagonal hatch so an empty or disabled
          // region never hides the chart below.
          this.hatch(material, width, height, seconds);
        }
        material.restore();
        if (entry.invert) {
          overlap.save();
          overlap.clip(path);
          overlap.drawImage(inverted.canvas, 0, 0);
          overlap.restore();
          inverted.fillStyle = "#fff";
          inverted.fill(path);
        } else {
          normal.fillStyle = "#fff";
          normal.fill(path);
        }
      }
      inverted.globalCompositeOperation = "destination-out";
      inverted.drawImage(overlap.canvas, 0, 0);
      coverage.drawImage(normal.canvas, 0, 0);
      coverage.globalCompositeOperation = "xor";
      coverage.drawImage(inverted.canvas, 0, 0);
      overlay.globalCompositeOperation = "destination-out";
      overlay.drawImage(coverage.canvas, 0, 0);
      material.globalCompositeOperation = "destination-in";
      material.drawImage(coverage.canvas, 0, 0);
      overlay.globalCompositeOperation = "source-over";
      overlay.drawImage(material.canvas, 0, 0);
    }
    this.sceneContext?.drawImage(overlay.canvas, 0, 0);
    return true;
  }
  /** Paints a merged scene into the primary canvas and returns whether notes were merged. */
  draw(
    frame: PreviewFrame,
    primary: HTMLCanvasElement,
    notes: HTMLCanvasElement | null,
    detailed: boolean,
    prepareNotes?: () => HTMLCanvasElement | null,
    options?: NoiseAreaDrawOptions,
  ): boolean {
    if (this.disposed) {
      return false;
    }
    const areas = this.areaSources;
    areas.length = 0;
    for (const area of frame.chart.blockAreaList ?? []) {
      const source = areas[areas.length] ?? { area };
      source.area = area;
      source.lineIndex = undefined;
      areas.push(source);
    }
    for (const [lineIndex, line] of (frame.chart.judgeLineList ?? []).entries()) {
      // Most charts have hundreds of ordinary judge lines and no editor noise
      // lines. Do not build a synthetic noise-area chart for those lines just
      // to discover that the settings field is absent.
      if (!noiseLineSettings(line)) {
        continue;
      }
      try {
        let cached = this.lineAreas.get(line);
        if (
          !cached ||
          cached.bpm !== frame.chart.BPMList ||
          (noiseParentIndex(line.father) !== -1 && cached.chart !== frame.chart)
        ) {
          let tempo = this.lineTempos.get(frame.chart.BPMList);
          if (!tempo) {
            tempo = new TempoMap(frame.chart.BPMList);
            this.lineTempos.set(frame.chart.BPMList, tempo);
          }
          const area = noiseLinePreviewArea(line, tempo);
          if (area) {
            cached = { chart: frame.chart, bpm: frame.chart.BPMList, area };
            this.lineAreas.set(line, cached);
          }
        }
        if (cached) {
          const source = areas[areas.length] ?? { area: cached.area };
          source.area = cached.area;
          source.lineIndex = lineIndex;
          areas.push(source);
        }
      } catch {
        // Unsupported transforms remain editable; export rejects them explicitly.
      }
    }
    if (!areas.length || frame.viewport.width <= 0 || frame.viewport.height <= 0) {
      return false;
    }
    const aspect = frame.scaleY / frame.scaleX;
    // Vertices are clip-space, so the camera centre has to be folded into the
    // normalized position; otherwise zoomed noise areas stay pinned to the
    // frame while their judge lines move with the free camera.
    const originX = frame.centerX - frame.viewport.left;
    const originY = frame.centerY - frame.viewport.top;
    const entries = this.entries;
    let entryCount = 0;
    for (const { area, lineIndex } of areas) {
      let sample = this.sample(area, frame.tempo, frame.seconds, aspect);
      if (lineIndex !== undefined) {
        const state = frame.states[lineIndex];
        const runtime = frame.scene.lines[lineIndex];
        if (!state || !runtime) {
          continue;
        }
        sample = sampleNoiseLinePreviewInto(
          area,
          sample,
          state,
          noiseLineSizeAt(runtime.extended.scaleXEvents, state.scaleX, frame.seconds),
          noiseLineSizeAt(runtime.extended.scaleYEvents, state.scaleY, frame.seconds),
          aspect,
          sample,
        );
      }
      if (sample.state === "hidden") {
        continue;
      }
      const entry = entries[entryCount] ?? createMaskEntry();
      entries[entryCount] = entry;
      entryCount += 1;
      entry.state = sample.state;
      entry.invert = sample.invert;
      entry.color = blockAreaColor(area.color) ?? undefined;
      const vertices = entry.vertices;
      for (let index = 0; index < sample.points.length; index++) {
        const point = sample.points[index];
        const vertex = vertices[index] ?? (vertices[index] = { x: 0, y: 0 });
        vertex.x = (2 * (originX + point.x * frame.scaleX)) / frame.viewport.width - 1;
        vertex.y = (2 * (point.y * frame.scaleY - originY)) / frame.viewport.height + 1;
      }
      vertices.length = sample.points.length;
    }
    entries.length = entryCount;
    if (!entries.length) {
      return false;
    }
    const allowFallback = options?.allowFallback !== false;
    const ratio =
        options?.pixelRatio !== undefined
          ? canvasPixelRatio(options.pixelRatio)
          : canvasPixelRatio(),
      width = Math.max(1, Math.round(frame.viewport.width * ratio)),
      height = Math.max(1, Math.round(frame.viewport.height * ratio));
    if (this.scene.width !== width || this.scene.height !== height) {
      this.scene.width = width;
      this.scene.height = height;
    }
    const scene = this.sceneContext;
    if (!scene) {
      return false;
    }
    scene.clearRect(0, 0, width, height);
    const { left, top } = frame.viewport;
    drawViewportSlice(scene, primary, frame, ratio, width, height);
    const preparedNotes = notes ?? prepareNotes?.() ?? null;
    if (preparedNotes) {
      drawViewportSlice(scene, preparedNotes, frame, ratio, width, height);
    }
    let rendered: HTMLCanvasElement | null = null;
    let detailedReadyPending = false;
    if (detailed) {
      const now = performance.now();
      if (this.pipeline) {
        this.updatePipelineRecovery(now, true);
      }
      if (!this.pipeline) {
        const createdPipeline = this.buildPipeline();
        if (this.disposed) {
          createdPipeline.dispose();
          return false;
        }
        this.pipeline = createdPipeline;
      }
      rendered = this.pipeline.render(
        this.scene,
        entries,
        frame.seconds + Number(frame.chart.META?.offset ?? 0) / 1000,
      );
      if (this.disposed || !this.pipeline) {
        return false;
      }
      if (rendered) {
        this.detailedRecoveryPending = false;
        this.contextLostSince = null;
        this.cancelRecoveryTimer();
        if (this.recoveryAttempts > 0 || this.nextRecoveryAt > 0) {
          this.stableSince ??= now;
          if (now - this.stableSince >= PIPELINE_STABLE_RESET_MS) {
            this.recoveryAttempts = 0;
            this.nextRecoveryAt = 0;
            this.stableSince = null;
          }
        }
      } else {
        this.stableSince = null;
        this.updatePipelineRecovery(now, false);
        // Keep initial texture loading silent for one frame, but fall back to
        // the 2D mask whenever the GPU context is lost, failed, or recovering.
        detailedReadyPending =
          !this.pipeline.isFailed &&
          !this.pipeline.isContextLost &&
          !this.pipeline.isRecovering &&
          !this.detailedRecoveryPending &&
          this.recoveryAttempts === 0;
      }
    }
    if (detailed && !rendered && !allowFallback) {
      this.cancelRecoveryTimer();
      if (!this.disposed) {
        this.onError();
      }
      return false;
    }
    if (detailedReadyPending) {
      return false;
    }
    if (!rendered) {
      if (!this.simple(entries, width, height, frame.seconds)) {
        return false;
      }
      rendered = this.scene;
    }
    frame.context.clearRect(left, top, frame.viewport.width, frame.viewport.height);
    frame.context.drawImage(rendered, left, top, frame.viewport.width, frame.viewport.height);
    return true;
  }
  /** Release cached chart sampling data and drop broken GPU pipelines when a document closes. */
  clear(): void {
    this.cancelRecoveryTimer();
    this.areaSources.length = 0;
    this.runtimes = new WeakMap();
    this.recoveryAttempts = 0;
    this.nextRecoveryAt = 0;
    this.contextLostSince = null;
    this.stableSince = null;
    this.detailedRecoveryPending = false;
    if (this.pipeline && (this.pipeline.isFailed || this.pipeline.isContextLost)) {
      this.pipeline.dispose();
      this.pipeline = null;
    }
  }
  /** Release WebGL objects and temporary surfaces. */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.cancelRecoveryTimer();
    this.pipeline?.dispose();
    this.pipeline = null;
    for (const surface of this.surfaces.values()) {
      surface.width = 0;
      surface.height = 0;
    }
    this.surfaces.clear();
    this.surfaceContexts.clear();
    this.scene.width = 0;
    this.scene.height = 0;
    this.sceneContext = null;
    this.areaSources.length = 0;
    this.entries.length = 0;
    this.simpleGroups[0].length = 0;
    this.simpleGroups[1].length = 0;
    this.clear();
  }
}
