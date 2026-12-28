/**
 * Samples the preview renderer into an offscreen canvas stack.
 *
 * Recording and frame capture both need preview output at explicit chart times
 * without the live playback clock. This renderer owns that offscreen composition
 * and leaves destination handling to its caller.
 */
import type { Chart } from "../../../../../../core/global/chart/chart.ts";
import type { TempoMap } from "../../../../../../core/global/chart/timing/tempo.ts";
import type { PreviewImages } from "../scene/previewTypes.ts";
import { Preview } from "../scene/preview.ts";
import { createPreviewDisplay } from "../surface/previewDisplay.ts";
import { noiseLineSettings } from "../../../../../../core/global/chart/noise/noiseLine.ts";
import { canvasPixelRatio } from "../../../canvas/canvas2d.ts";
import { PreviewCompositeRenderDevice } from "./previewCompositeRenderDevice.ts";
import { runtimeShaders } from "../../../../../../core/edit/preview/runtimeShaders.ts";
import {
  previewFrameMimeType,
  type PreviewFrameFormat,
} from "../../../../../../core/edit/preview/frame.ts";

/** Canvases mounted by the caller; the renderer never creates shell nodes. */
export interface OffscreenPreviewSurface {
  readonly primary: HTMLCanvasElement;
  readonly notes: HTMLCanvasElement;
  readonly shader: HTMLCanvasElement;
  readonly mask: HTMLCanvasElement;
  readonly noteFieldMask: HTMLCanvasElement;
  readonly overlay: HTMLCanvasElement;
  readonly output: HTMLCanvasElement;
}

/** Appearance copied when the offscreen render is requested. */
export type OffscreenPreviewAppearance = Pick<
  Preview,
  | "skin"
  | "noteSize"
  | "hitEffectScale"
  | "lineScale"
  | "backgroundEnabled"
  | "backgroundAlpha"
  | "backgroundBrightness"
  | "backgroundBlur"
  | "defaultLineColor"
  | "defaultParticleColor"
  | "highlight"
  | "showHitEffects"
  | "showGameUI"
  | "gameUiCornerCompression"
>;

/** An isolated renderer that samples explicit chart times. */
export class OffscreenPreviewRenderer {
  private readonly preview: Preview;
  private readonly surface: OffscreenPreviewSurface;
  private readonly compositeDevice: PreviewCompositeRenderDevice;
  private readonly chart: Chart;
  private readonly tempo: TempoMap;
  private noiseFailed = false;

  /** Creates the offscreen preview renderer bound to the supplied canvases. */
  constructor(options: {
    surface: OffscreenPreviewSurface;
    chart: Chart;
    tempo: TempoMap;
    images: PreviewImages;
    reference: OffscreenPreviewAppearance;
    width: number;
    height: number;
    duration: number;
  }) {
    const { surface, reference, width, height } = options;
    this.surface = surface;
    this.chart = options.chart;
    this.tempo = options.tempo;
    const display = createPreviewDisplay(
      {
        primary: () => surface.primary,
        noteBatch: () => surface.notes,
        shader: () => surface.shader,
        overlay: () => surface.overlay,
      },
      "dedicated",
    );
    const preview = new Preview(surface.primary, {
      noteBatch: surface.notes,
      shader: surface.shader,
      mask: surface.mask,
      noteFieldMask: surface.noteFieldMask,
      overlay: surface.overlay,
      display,
    });
    this.preview = preview;
    preview.visible = true;
    preview.images = options.images;
    preview.skin = reference.skin;
    preview.aspectRatio = width / height;
    preview.viewDivisor = 1;
    preview.duration = options.duration;
    // A render is the game view: every line is fully opaque. The editor's
    // non-current-line dimming exists only to distinguish the selected line.
    preview.noteOpacity = 1;
    preview.opacity = 1;
    preview.noteSize = reference.noteSize;
    preview.hitEffectScale = reference.hitEffectScale;
    preview.lineScale = reference.lineScale;
    preview.backgroundEnabled = reference.backgroundEnabled;
    preview.backgroundAlpha = reference.backgroundAlpha;
    preview.backgroundBrightness = reference.backgroundBrightness;
    preview.backgroundBlur = reference.backgroundBlur;
    preview.defaultLineColor = [...reference.defaultLineColor];
    preview.defaultParticleColor = [...reference.defaultParticleColor];
    preview.selectedLineColor = [];
    preview.multiSelectLineColor = [];
    preview.highlight = reference.highlight;
    preview.showHitEffects = reference.showHitEffects;
    preview.showGameUI = reference.showGameUI;
    preview.gameUiCornerCompression = reference.gameUiCornerCompression;
    preview.lineNumbers = false;
    preview.lineArrows = false;
    preview.effectsSince = -Number.MAX_VALUE;
    preview.applyShaders = true;
    preview.detailedNoise = true;
    preview.noiseError = () => {
      this.noiseFailed = true;
    };
    // Render each layer at exactly the requested output pixels, independent of
    // the editor window's device-pixel ratio. The measurement is the CSS-size
    // counterpart `prepareCanvas` multiplies by the same capped ratio, so the
    // backing store lands on `width × height` rather than a fraction of it.
    const ratio = canvasPixelRatio();
    preview.frameMeasurement = { width: width / ratio, height: height / ratio };
    // Shader passes allocate their own texture; a stretched shader layer was the
    // visible softness source at 1440p/4K and on scaled displays.
    preview.shaderTextureLimit = { width, height };
    surface.output.width = width;
    surface.output.height = height;
    this.compositeDevice = new PreviewCompositeRenderDevice(surface.output);
  }

  /** Load all effects before frame zero so asynchronous initialization cannot change the output. */
  async prepare(signal: AbortSignal): Promise<void> {
    const preview = this.preview;
    preview.shaderRuntime.compile(this.chart, this.tempo);
    const hasNoise =
      this.chart.blockAreaList?.length || this.chart.judgeLineList?.some(noiseLineSettings);
    const noise = hasNoise ? preview.prepareNoise() : Promise.resolve(true);
    await Promise.all([
      document.fonts.ready,
      document.fonts.load('35px "Saira"'),
      document.fonts.load('35px "Source Han Sans CN"'),
    ]);
    while (preview.shaderRuntime.loading.size > 0) {
      if (signal.aborted) {
        throw new DOMException("Cancelled", "AbortError");
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const chartShaderSources = preview.shaderRuntime.effects.map((effect) => {
      const source = preview.shaderRuntime.source(effect.shader, effect.sourceName);
      if (!source) {
        throw new Error(`preview_frame_shader_unavailable:${effect.shader}`);
      }
      return { name: effect.shader, source };
    });
    const runtimeShaderSources = runtimeShaders.active().flatMap((pass) => {
      const source = runtimeShaders.source(pass.runtimePassId);
      return source ? [{ name: pass.shader, source }] : [];
    });
    const shaderSources = [...chartShaderSources, ...runtimeShaderSources];
    if (shaderSources.length) {
      if (!preview.shaderPipeline.ensure(this.surface.shader)) {
        throw new Error("preview_frame_shader_failed");
      }
      preview.shaderPipeline.retainSources(shaderSources.map((entry) => entry.source));
      await preview.shaderPipeline.precompile(shaderSources);
      for (const entry of chartShaderSources) {
        if (!preview.shaderPipeline.compile(entry.name, entry.source)) {
          throw new Error(`preview_frame_shader_failed:${entry.name}`);
        }
      }
      for (const entry of runtimeShaderSources) {
        // A package shader that fails to link is skipped like one in the live preview.
        preview.shaderPipeline.compile(entry.name, entry.source);
      }
    }
    if (!(await noise) || this.noiseFailed) {
      throw new Error("preview_frame_noise_unavailable");
    }
    if (signal.aborted) {
      throw new DOMException("Cancelled", "AbortError");
    }
  }

  /** Render and copy every visible layer synchronously before the WebGL buffer can clear. */
  render(seconds: number): HTMLCanvasElement {
    const { primary, notes, shader, overlay, output } = this.surface;
    // A cached capture renderer outlives runtime pass changes; link any active
    // package sources before the paint so a frame never races the idle prewarm.
    const runtimeSources = runtimeShaders.active().flatMap((pass) => {
      const source = runtimeShaders.source(pass.runtimePassId);
      return source ? [{ name: pass.shader, source }] : [];
    });
    if (runtimeSources.length && this.preview.shaderPipeline.ensure(shader)) {
      for (const entry of runtimeSources) {
        this.preview.shaderPipeline.compile(entry.name, entry.source);
      }
    }
    this.preview.draw(this.chart, this.tempo, seconds, -1, new Map(), { effectTime: seconds });
    if (this.noiseFailed) {
      throw new Error("preview_frame_noise_unavailable");
    }
    const effects = this.preview.shaderRuntime.activeInto(seconds);
    if (effects.length && shader.style.visibility !== "visible") {
      throw new Error(`preview_frame_shader_failed:${this.preview.shaderPipeline.lastError ?? ""}`);
    }
    const base = shader.style.visibility === "visible" ? shader : primary;
    this.compositeDevice.render({
      base,
      notes,
      overlay,
      includeNotes: shader.style.visibility !== "visible" && notes.style.opacity !== "0",
      includeOverlay: overlay.style.visibility === "visible",
    });
    return output;
  }

  /** Encode the composited canvas as the requested image data URL. */
  frameDataUrl(seconds: number, format: PreviewFrameFormat = "png", quality = 0.92): string {
    return this.render(seconds).toDataURL(previewFrameMimeType(format), quality);
  }

  /** Encode the composited canvas as a PNG byte payload. */
  async frame(seconds: number): Promise<Uint8Array> {
    const output = this.render(seconds);
    const blob = await new Promise<Blob | null>((resolve) => output.toBlob(resolve, "image/png"));
    if (!blob) {
      throw new Error("preview_frame_encode_failed");
    }
    return new Uint8Array(await blob.arrayBuffer());
  }

  /** Releases the preview renderer and its WebGL resources. */
  dispose(): void {
    this.compositeDevice.dispose();
    this.preview.dispose();
  }
}
