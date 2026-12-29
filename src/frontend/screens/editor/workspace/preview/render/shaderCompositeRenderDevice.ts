/** Submits retained preview shader-composite packets to the shader pipeline. */
import type { RenderDevice } from "../../../canvas/renderGraph.ts";
import type {
  ShaderFrameSize,
  ShaderInputLayer,
  ShaderPipeline,
  ShaderPass,
  ShaderRuntimeFrame,
  ShaderView,
} from "./shaderPipeline.ts";

/** Complete shader composite request for one preview frame. */
export interface ShaderCompositeRenderPacket {
  readonly sourceCanvas: HTMLCanvasElement;
  readonly targetCanvas: HTMLCanvasElement | null;
  readonly passes: readonly ShaderPass[];
  readonly seconds: number;
  readonly sourceFor: (pass: ShaderPass) => string | null | undefined;
  readonly viewport?: ShaderView | null;
  readonly sourceRevision?: number;
  readonly overlayCanvas?: HTMLCanvasElement | null;
  readonly inputLayer?: ShaderInputLayer | null;
  /** Fixed device-pixel target size, or null to follow the source measurement. */
  readonly textureLimit?: { width: number; height: number } | null;
  /** Logical size the frame was drawn in. */
  readonly frameSize?: ShaderFrameSize | null;
  /** RGBA semantic object-layer atlas for masked runtime passes. */
  readonly maskCanvas?: HTMLCanvasElement | null;
  /** Note-field semantic atlas for field-aware runtime passes. */
  readonly noteFieldMaskCanvas?: HTMLCanvasElement | null;
  /** Game-UI overlay composited into the pipeline right before the first global pass. */
  readonly globalOverlayCanvas?: HTMLCanvasElement | null;
  /** Per-frame chart state used by runtime shader uniforms. */
  readonly runtime?: ShaderRuntimeFrame | null;
}

/** Render device that owns the shader pipeline submission seam. */
export class ShaderCompositeRenderDevice implements RenderDevice<ShaderCompositeRenderPacket> {
  private readonly pipeline: ShaderPipeline;

  /** Bind the device to the preview's persistent shader pipeline. */
  constructor(pipeline: ShaderPipeline) {
    this.pipeline = pipeline;
  }

  /** Whether the most recent submission composited `globalOverlayCanvas` into a global pass. */
  get globalOverlayComposited(): boolean {
    return Boolean(this.pipeline.lastGlobalOverlayComposited);
  }

  /** Submit one shader packet and return whether a visible pass was rendered. */
  render(packet: ShaderCompositeRenderPacket): boolean {
    const maskCanvas = packet.maskCanvas ?? null;
    const noteFieldMaskCanvas = packet.noteFieldMaskCanvas ?? null;
    const globalOverlayCanvas = packet.globalOverlayCanvas ?? null;
    const args: unknown[] = [
      packet.sourceCanvas,
      packet.targetCanvas,
      packet.passes,
      packet.seconds,
      packet.sourceFor,
      packet.viewport,
      packet.sourceRevision,
      packet.overlayCanvas,
    ];
    if (globalOverlayCanvas) {
      args.push(
        packet.inputLayer ?? null,
        packet.textureLimit ?? null,
        packet.frameSize ?? null,
        maskCanvas,
        noteFieldMaskCanvas,
        globalOverlayCanvas,
      );
    } else if (packet.frameSize != null) {
      args.push(packet.inputLayer ?? null, packet.textureLimit ?? null, packet.frameSize);
      if (maskCanvas || noteFieldMaskCanvas) {
        args.push(maskCanvas, noteFieldMaskCanvas);
      }
    } else if (!packet.inputLayer) {
      if (maskCanvas || noteFieldMaskCanvas) {
        args.push(undefined, packet.textureLimit, undefined, maskCanvas, noteFieldMaskCanvas);
      } else {
        args.push(undefined, packet.textureLimit);
      }
    } else {
      args.push(packet.inputLayer, packet.textureLimit);
      if (maskCanvas || noteFieldMaskCanvas) {
        args.push(undefined, maskCanvas, noteFieldMaskCanvas);
      }
    }
    if (packet.runtime !== undefined) {
      while (args.length < 14) {
        args.push(undefined);
      }
      args[14] = packet.runtime ?? null;
    }
    return this.pipeline.render(...(args as Parameters<ShaderPipeline["render"]>));
  }

  /**
   * Release the pipeline resources owned by this device.
   *
   * `releaseContext` returns a dedicated offscreen WebGL slot when the caller
   * discards the surface instead of reusing it.
   */
  dispose(options?: { readonly releaseContext?: boolean }): void {
    this.pipeline.dispose(options);
  }
}
