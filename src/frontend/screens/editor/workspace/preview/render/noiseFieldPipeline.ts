/* eslint-disable max-lines -- the pipeline keeps shader, target, and context recovery ownership together. */
/** Owns the NoiseField GPU passes used by the editor preview. */
import type { NoiseAreaSample } from "../../../../../../core/global/chart/noise/noiseRuntime.ts";
import type { WebGlRenderBackend } from "../../../canvas/renderBackend.ts";
import { tryCreateWebGl2Backend } from "../../../canvas/renderBackend.ts";
import { createCornerBuffer } from "../../../canvas/webgl.ts";
import { noiseMaskBitsForEntry, noiseThemeEntryBelongsToPass } from "./noiseGeometry.ts";
import {
  NOISE_FIELD_BLIT_FRAGMENT,
  NOISE_FIELD_GEOMETRY_VERTEX,
  NOISE_FIELD_IMAGE_SOURCES,
  NOISE_FIELD_MASK_FRAGMENT,
  NOISE_FIELD_MASK_SOLID,
  NOISE_FIELD_PASS_PLANS,
  NOISE_FIELD_QUAD_VERTEX,
  NOISE_FIELD_SHADER_SOURCES,
  NOISE_FIELD_THEME_COMPOSE,
  NOISE_FIELD_THEME_DILATE,
  NOISE_FIELD_THEME_SOLID,
  parseNoiseFieldParameters,
} from "./noiseFieldAssets.ts";
import {
  allocateNoiseFieldTarget,
  clampNoiseFieldSize,
  clearNoiseFieldTarget,
  compileNoiseFieldProgram,
  createNoiseFieldTargetSet,
  deleteNoiseFieldTargets,
  drawNoiseFieldGeometry,
  type NoiseFieldProgram,
  type NoiseFieldTarget,
  type NoiseFieldTargetPair,
  type NoiseFieldUniform,
} from "./noiseFieldTargets.ts";

const quad = new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]);

type Uniform = NoiseFieldUniform;
type Program = NoiseFieldProgram;
type Target = NoiseFieldTarget;
type TargetPair = NoiseFieldTargetPair;

/** One sampled noise area prepared for the GPU passes; `vertices` is its only geometry. */
export interface NoiseMaskEntry {
  state: NoiseAreaSample["state"];
  invert: boolean;
  /** Polygon vertices normalized to the preview viewport, with Y increasing upward. */
  vertices: readonly { x: number; y: number }[];
  /** Optional theme RGB in the 0–1 range. */
  color?: readonly [number, number, number];
}

/** Fixed NoiseField renderer; the caller owns scene composition and the canvas being displayed. */
export class NoiseFieldPipeline {
  private canvas = document.createElement("canvas");
  private backend: WebGlRenderBackend | null = null;
  private programs = new Map<string, Program>();
  private targets = new Map<string, TargetPair>();
  private resources: Target[] = [];
  private images = new Map<string, Target>();
  private quadBuffer: WebGLBuffer | null = null;
  private geometryBuffer: WebGLBuffer | null = null;
  private readonly geometryVertices = new Float32Array(12);
  private readonly maskGroups: [
    NoiseMaskEntry[],
    NoiseMaskEntry[],
    NoiseMaskEntry[],
    NoiseMaskEntry[],
    NoiseMaskEntry[],
    NoiseMaskEntry[],
  ] = [[], [], [], [], [], []];
  private screen: [Target, Target] | null = null;
  private mask: Target | null = null;
  private themeBase: Target | null = null;
  private themeSeed: Target | null = null;
  private themeEffects: [Target, Target] | null = null;
  private width = 0;
  private height = 0;
  private ready = false;
  private failed = false;
  private contextLost = false;
  /** Remains true from a context loss until the replacement resources are ready. */
  private recovering = false;
  private disposed = false;
  private initEpoch = 0;
  private initialization: Promise<void> = Promise.resolve();
  private restoreWait: Promise<void> | null = null;
  private resolveRestore: (() => void) | null = null;
  private loadAbort: AbortController | null = null;
  private sceneStaging: HTMLCanvasElement | null = null;
  private sceneStagingContext: CanvasRenderingContext2D | null = null;
  private readonly parameters = new Map<string, Uniform>();
  private readonly touchPoints = new Float32Array(128);
  private readonly themeColor = new Float32Array(4);
  private readonly invalidate: () => void;
  private readonly onError: () => void;
  /** Creates the pipeline and starts texture loading; `onError` reports GPU failure. */
  constructor(invalidate: () => void, onError: () => void = () => {}) {
    this.invalidate = invalidate;
    this.onError = onError;
    for (const [name, value] of parseNoiseFieldParameters()) {
      this.parameters.set(name, value);
    }
    this.backend = tryCreateWebGl2Backend(
      this.canvas,
      {
        alpha: true,
        premultipliedAlpha: false,
        antialias: false,
        preserveDrawingBuffer: true,
        depth: false,
        stencil: true,
      },
      {
        onLost: () => this.handleContextLost(),
        onRestored: () => this.handleContextRestored(),
      },
    );
    if (!this.backend) {
      this.canvas.width = 0;
      this.canvas.height = 0;
      this.fail();
      return;
    }
    try {
      this.initializeGpuResources();
    } catch (error) {
      this.abortImageLoad();
      this.releaseCurrentGpuObjects();
      this.resetGpuHandleRefs();
      this.backend?.dispose({ releaseContext: true });
      this.backend = null;
      this.canvas.width = 0;
      this.canvas.height = 0;
      this.fail();
      console.error("NoiseField initialization failed", error);
    }
  }
  /** True once all shader programs and noise textures are ready on a live WebGL2 context. */
  get isReady(): boolean {
    return this.ready && !this.failed && !this.contextLost && !this.disposed;
  }
  /** True when GPU initialization or a pass failed outside recoverable context loss. */
  get isFailed(): boolean {
    return this.failed;
  }
  /** True while the backing WebGL2 context is lost and awaiting restore. */
  get isContextLost(): boolean {
    return this.contextLost;
  }
  /** True while a lost context is being rebuilt, including the post-restore load window. */
  get isRecovering(): boolean {
    return this.recovering;
  }
  /** Wait until the GPU resources are available for deterministic frame sampling. */
  async whenReady(): Promise<boolean> {
    while (!this.disposed) {
      const initialization = this.initialization;
      await initialization;
      if (this.isReady) {
        return true;
      }
      if (this.disposed) {
        return false;
      }
      if (this.contextLost) {
        await (this.restoreWait ?? Promise.resolve());
        continue;
      }
      if (this.failed) {
        return false;
      }
      // A restore can replace the initialization promise while the previous
      // load is settling. Follow the replacement instead of returning false.
      if (this.initialization !== initialization) {
        continue;
      }
      return false;
    }
    return false;
  }
  /** Abort any in-flight noise texture fetches. */
  private abortImageLoad(): void {
    if (this.loadAbort) {
      this.loadAbort.abort();
      this.loadAbort = null;
    }
  }
  /** Delete all GPU objects currently tracked by this pipeline when the context is usable. */
  private releaseCurrentGpuObjects(): void {
    const gl = this.backend?.isUsable() ? (this.backend.gl as WebGL2RenderingContext) : null;
    if (!gl) {
      return;
    }
    deleteNoiseFieldTargets(gl, this.resources);
    for (const program of this.programs.values()) {
      gl.deleteProgram(program.program);
    }
    if (this.quadBuffer) {
      gl.deleteBuffer(this.quadBuffer);
    }
    if (this.geometryBuffer) {
      gl.deleteBuffer(this.geometryBuffer);
    }
  }
  /** Release the optional 2D staging canvas used when a scene exceeds MAX_TEXTURE_SIZE. */
  private clearSceneStaging(): void {
    if (this.sceneStaging) {
      this.sceneStaging.width = 0;
      this.sceneStaging.height = 0;
    }
    this.sceneStaging = null;
    this.sceneStagingContext = null;
  }
  /** Clear all JS-side GL resource references without calling `gl.delete*`. */
  private resetGpuHandleRefs(): void {
    this.programs.clear();
    this.targets.clear();
    this.resources = [];
    this.images.clear();
    this.quadBuffer = null;
    this.geometryBuffer = null;
    this.screen = null;
    this.mask = null;
    this.themeBase = null;
    this.themeSeed = null;
    this.themeEffects = null;
    this.width = 0;
    this.height = 0;
    this.ready = false;
  }
  /** Compile programs, allocate geometry buffers, and kick off noise texture uploads. */
  private initializeGpuResources(): void {
    this.resetGpuHandleRefs();
    const gl = this.context();
    this.quadBuffer = createCornerBuffer(gl, quad);
    this.geometryBuffer = gl.createBuffer();
    if (this.geometryBuffer) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.geometryBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, this.geometryVertices.byteLength, gl.STREAM_DRAW);
    }
    for (const [name, source] of Object.entries({
      ...NOISE_FIELD_SHADER_SOURCES,
      "@mask": NOISE_FIELD_MASK_FRAGMENT,
      "@maskSolid": NOISE_FIELD_MASK_SOLID,
      "@themeSolid": NOISE_FIELD_THEME_SOLID,
      "@themeCompose": NOISE_FIELD_THEME_COMPOSE,
      "@themeDilate": NOISE_FIELD_THEME_DILATE,
      "@blit": NOISE_FIELD_BLIT_FRAGMENT,
    })) {
      this.programs.set(
        name,
        this.compile(
          source,
          name === "@maskSolid" || name === "@themeSolid"
            ? NOISE_FIELD_GEOMETRY_VERTEX
            : NOISE_FIELD_QUAD_VERTEX,
        ),
      );
    }
    this.initialization = this.loadImages(++this.initEpoch);
  }
  /** Release lost GPU handle references cleanly without deleting dead GL objects. */
  private handleContextLost(): void {
    if (this.disposed) {
      return;
    }
    if (!this.restoreWait) {
      this.restoreWait = new Promise((resolve) => {
        this.resolveRestore = resolve;
      });
    }
    this.initEpoch += 1;
    this.abortImageLoad();
    this.contextLost = true;
    this.recovering = true;
    this.failed = false;
    this.resetGpuHandleRefs();
    this.invalidate();
  }
  /** Recompile shaders and reload noise textures once the host restores the GL context. */
  private handleContextRestored(): void {
    if (this.disposed || !this.backend?.isUsable()) {
      return;
    }
    this.contextLost = false;
    this.failed = false;
    this.resolveRestore?.();
    this.resolveRestore = null;
    this.restoreWait = null;
    try {
      this.initializeGpuResources();
    } catch (error) {
      if (!this.backend?.isUsable()) {
        this.handleContextLost();
        return;
      }
      this.abortImageLoad();
      this.releaseCurrentGpuObjects();
      this.resetGpuHandleRefs();
      this.backend?.dispose({ releaseContext: true });
      this.backend = null;
      this.canvas.width = 0;
      this.canvas.height = 0;
      this.fail();
      console.error("NoiseField restore failed", error);
    }
    if (!this.disposed) {
      this.invalidate();
    }
  }
  /** Marks the pipeline failed once and notifies the host. */
  private fail(): void {
    if (!this.failed && !this.disposed) {
      this.failed = true;
      this.onError();
    }
  }
  /** Returns the live GL context or throws when initialization failed. */
  private context(): WebGL2RenderingContext {
    if (!this.backend?.isUsable()) {
      throw new Error("WebGL2 unavailable");
    }
    return this.backend.gl as WebGL2RenderingContext;
  }
  /** Compiles and links one program, throwing with the GL log on failure. */
  private compile(source: string, vertexSource = NOISE_FIELD_QUAD_VERTEX): Program {
    return compileNoiseFieldProgram(this.context(), vertexSource, source);
  }
  /** Allocates a cleared texture and framebuffer pair of the requested format. */
  private target(
    width: number,
    height: number,
    format = "rgba8",
    filter = "nearest",
    sink: Target[] = this.resources,
  ): Target {
    return allocateNoiseFieldTarget(
      this.context(),
      () => this.backend?.isUsable() === true,
      width,
      height,
      format,
      filter,
      sink,
    );
  }
  /** Fetches the three noise textures and uploads them as GL targets. */
  private async loadImages(epoch: number): Promise<void> {
    this.abortImageLoad();
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    this.loadAbort = controller;
    const stale = (): boolean =>
      this.disposed ||
      this.failed ||
      this.contextLost ||
      epoch !== this.initEpoch ||
      controller?.signal.aborted === true;
    try {
      await Promise.all(
        NOISE_FIELD_IMAGE_SOURCES.map(async ([name, url, mirror]) => {
          const response = await fetch(url, controller ? { signal: controller.signal } : undefined);
          if (stale()) {
            return;
          }
          if (!response.ok) {
            throw new Error(`Texture load failed: ${name}`);
          }
          const blob = await response.blob();
          if (stale()) {
            return;
          }
          const bitmap = await createImageBitmap(blob, {
            premultiplyAlpha: "none",
            colorSpaceConversion: "none",
            imageOrientation: "flipY",
          });
          try {
            if (stale()) {
              return;
            }
            const gl = this.context();
            const allocated: Target[] = [];
            const target = this.target(bitmap.width, bitmap.height, "rgba8", "nearest", allocated);
            try {
              gl.activeTexture(gl.TEXTURE0);
              gl.bindTexture(gl.TEXTURE_2D, target.texture);
              gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
              gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
              gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
              gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
              gl.texParameteri(
                gl.TEXTURE_2D,
                gl.TEXTURE_WRAP_S,
                mirror ? gl.MIRRORED_REPEAT : gl.REPEAT,
              );
              gl.texParameteri(
                gl.TEXTURE_2D,
                gl.TEXTURE_WRAP_T,
                mirror ? gl.MIRRORED_REPEAT : gl.REPEAT,
              );
            } catch (uploadError) {
              if (this.backend?.isUsable()) {
                deleteNoiseFieldTargets(gl, allocated);
              }
              throw uploadError;
            }
            if (stale()) {
              if (this.backend?.isUsable()) {
                deleteNoiseFieldTargets(gl, allocated);
              }
              return;
            }
            this.resources.push(target);
            this.images.set(name, target);
          } finally {
            bitmap.close();
          }
        }),
      );
      if (!stale()) {
        this.ready = true;
        this.recovering = false;
        this.invalidate();
      }
    } catch (error) {
      const wasAborted = controller?.signal.aborted === true;
      if (this.loadAbort === controller) {
        controller?.abort();
        this.loadAbort = null;
      }
      if (this.disposed || this.contextLost || epoch !== this.initEpoch || wasAborted) {
        return;
      }
      if (!this.backend?.isUsable()) {
        this.handleContextLost();
        return;
      }
      this.fail();
      console.error("NoiseField texture loading failed", error);
      if (!this.disposed) {
        this.invalidate();
      }
    } finally {
      if (this.loadAbort === controller) {
        this.loadAbort = null;
      }
    }
  }
  /** Clears a target framebuffer to transparent black. */
  private clear(target: Target): void {
    clearNoiseFieldTarget(this.context(), target);
  }
  /** Draw the shared fullscreen quad with the currently bound program. */
  private drawQuad(): void {
    const gl = this.context();
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }
  /** Binds a program, its output target, and the shared quad buffer. */
  private bind(program: Program, target: Target | null): void {
    const gl = this.context();
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.framebuffer ?? null);
    gl.viewport(0, 0, target?.width ?? this.width, target?.height ?? this.height);
    gl.useProgram(program.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
    gl.enableVertexAttribArray(program.position);
    gl.vertexAttribPointer(program.position, 2, gl.FLOAT, false, 0, 0);
  }
  /** Uploads one uniform, choosing the GL call from its declared type. */
  private uniform(program: Program, name: string, value: Uniform): void {
    const gl = this.context(),
      entry = program.uniforms.get(name);
    if (!entry || entry.location === null) {
      return;
    }
    if (entry.type === gl.INT || entry.type === gl.BOOL || entry.type === gl.SAMPLER_2D) {
      gl.uniform1i(entry.location, Number(value));
    } else if (entry.type === gl.FLOAT) {
      gl.uniform1f(entry.location, Number(value));
    } else if (entry.type === gl.FLOAT_VEC2 && typeof value !== "number") {
      gl.uniform2fv(entry.location, value);
    } else if (entry.type === gl.FLOAT_VEC3 && typeof value !== "number") {
      gl.uniform3fv(entry.location, value);
    } else if (entry.type === gl.FLOAT_VEC4 && typeof value !== "number") {
      gl.uniform4fv(entry.location, value);
    }
  }
  /** Binds `target` to the next texture unit and returns the following unit. */
  private sampler(
    program: Program,
    name: string,
    target: Target | undefined,
    unit: number,
  ): number {
    if (!program.uniforms.has(name) || !target) {
      return unit;
    }
    const gl = this.context();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, target.texture);
    this.uniform(program, name, unit);
    this.uniform(program, `${name}Size`, target.size);
    return unit + 1;
  }
  /** Returns a required program, throwing when its name is unknown. */
  private getProgram(name: string): Program {
    const program = this.programs.get(name);
    if (!program) {
      throw new Error(`Missing NoiseField program ${name}`);
    }
    return program;
  }
  /** Copies one target into another through the blit program. */
  private blit(source: Target, target: Target | null, program = this.getProgram("@blit")): void {
    this.bind(program, target);
    this.sampler(program, "screenTexture", source, 0);
    this.uniform(program, "screenSize", source.size);
    this.drawQuad();
  }
  /** Rebuilds every size-dependent target when the scene size changes. */
  private resize(requestedWidth: number, requestedHeight: number): void {
    const gl = this.context();
    const [width, height] = clampNoiseFieldSize(gl, requestedWidth, requestedHeight);
    if (this.width === width && this.height === height && this.screen) {
      return;
    }
    const next = createNoiseFieldTargetSet(
      gl,
      () => this.backend?.isUsable() === true,
      width,
      height,
    );
    const images = new Set(this.images.values());
    const obsoleteTargets = this.resources.filter((target) => !images.has(target));
    if (this.backend?.isUsable()) {
      deleteNoiseFieldTargets(gl, obsoleteTargets);
    }
    this.resources = [...this.images.values(), ...next.allocated];
    this.targets = next.targets;
    this.screen = next.screen;
    this.mask = next.mask;
    this.themeBase = next.themeBase;
    this.themeSeed = next.themeSeed;
    this.themeEffects = next.themeEffects;
    this.width = next.width;
    this.height = next.height;
    this.canvas.width = width;
    this.canvas.height = height;
  }
  /** Rasterise theme owners into the same low-resolution grid as the mask. */
  private themeGeometry(entries: readonly NoiseMaskEntry[], fallback: readonly number[]): void {
    const target = this.themeBase;
    if (!target) {
      return;
    }
    this.clear(target);
    const gl = this.context();
    const program = this.getProgram("@themeSolid");
    gl.disable(gl.BLEND);
    this.bindGeometry(program, target);
    // Active owners take priority over disabled/ready owners at overlaps;
    // two stable passes preserve the old order without filtering or sorting.
    for (const active of [false, true]) {
      for (const entry of entries) {
        if (!noiseThemeEntryBelongsToPass(entry.state, active)) {
          continue;
        }
        const color = entry.color ?? fallback;
        this.themeColor[0] = color[0];
        this.themeColor[1] = color[1];
        this.themeColor[2] = color[2];
        this.themeColor[3] = 1;
        this.uniform(program, "themeColor", this.themeColor);
        this.drawGeometry(entry);
      }
    }
  }
  /** Binds the geometry vertex layout for a mask or theme pass. */
  private bindGeometry(program: Program, target: Target): void {
    const gl = this.context();
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.viewport(0, 0, target.width, target.height);
    gl.useProgram(program.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.geometryBuffer);
    gl.enableVertexAttribArray(program.position);
    gl.vertexAttribPointer(program.position, 2, gl.FLOAT, false, 0, 0);
  }
  /** Draw the entry's quad as two triangles into the currently bound geometry program. */
  private drawGeometry(entry: NoiseMaskEntry): void {
    drawNoiseFieldGeometry(this.context(), this.geometryVertices, entry.vertices);
  }
  /** Displace the body colour and grow its edge/glow ownership field. */
  private composeTheme(seconds: number): Target | undefined {
    const base = this.themeBase,
      seed = this.themeSeed,
      effects = this.themeEffects;
    const mask = this.targets.get("activeCompose")?.front;
    if (!base || !seed || !effects || !mask) {
      return undefined;
    }
    const compose = this.getProgram("@themeCompose");
    this.bind(compose, seed);
    let unit = this.sampler(compose, "themeBaseRT", base, 0);
    unit = this.sampler(compose, "composeRT", mask, unit);
    this.sampler(compose, "blockNoise", this.images.get("blockNoise"), unit);
    this.uniform(compose, "time", seconds);
    this.drawQuad();
    let [front, back] = effects;
    this.blit(seed, front);
    const dilate = this.getProgram("@themeDilate");
    for (let i = 0; i < 6; i++) {
      this.bind(dilate, back);
      this.sampler(dilate, "themeRT", front, 0);
      this.uniform(dilate, "texelSize", front.texelSize);
      this.drawQuad();
      [front, back] = [back, front];
    }
    return front;
  }
  /**
   * Rasterise the six packed masks at Screen/8. The effect draws its mask quads
   * at that resolution, so drawing them directly avoids half-cell drift at
   * rotated and non-integer boundaries.
   */
  private geometry(entries: readonly NoiseMaskEntry[]): void {
    const gl = this.context(),
      full = this.mask,
      mask = this.mask;
    if (!full || !mask) {
      return;
    }
    this.clear(full);
    for (const selected of this.maskGroups) {
      selected.length = 0;
    }
    for (const entry of entries) {
      const bits = noiseMaskBitsForEntry(entry);
      for (let bit = 0; bit < 6; bit++) {
        if (bits & (1 << bit)) {
          this.maskGroups[bit].push(entry);
        }
      }
    }
    for (let bit = 0; bit < 6; bit++) {
      const selected = this.maskGroups[bit];
      const inverted = bit % 2 === 1;
      if (!selected.length) {
        continue;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, full.framebuffer);
      gl.enable(gl.STENCIL_TEST);
      gl.stencilMask(255);
      gl.clearStencil(0);
      gl.clear(gl.STENCIL_BUFFER_BIT);
      gl.stencilFunc(gl.ALWAYS, 0, 255);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
      gl.colorMask(false, false, false, false);
      const solid = this.getProgram("@maskSolid");
      this.bindGeometry(solid, full);
      for (const entry of selected) {
        this.drawGeometry(entry);
      }
      gl.colorMask(true, true, true, true);
      gl.stencilMask(0);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
      gl.stencilFunc(inverted ? gl.EQUAL : gl.LEQUAL, 1, 255);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      const program = this.getProgram("@mask");
      this.bind(program, full);
      this.uniform(program, "bitValue", (1 << bit) / 255);
      this.drawQuad();
      gl.disable(gl.BLEND);
      gl.disable(gl.STENCIL_TEST);
    }
  }
  /** Render a viewport-sized scene into the returned canvas, or null until GPU assets are ready. */
  render(
    scene: HTMLCanvasElement,
    entries: readonly NoiseMaskEntry[],
    seconds: number,
  ): HTMLCanvasElement | null {
    if (!this.isReady || !scene.width || !scene.height) {
      return null;
    }
    try {
      const gl = this.context();
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.STENCIL_TEST);
      gl.colorMask(true, true, true, true);
      this.resize(scene.width, scene.height);
      if (!this.screen || !this.mask) {
        return null;
      }
      let [screen, other] = this.screen;
      let uploadSource: HTMLCanvasElement = scene;
      if (scene.width !== this.width || scene.height !== this.height) {
        let staging = this.sceneStaging;
        if (!staging) {
          staging = document.createElement("canvas");
          this.sceneStaging = staging;
        }
        if (staging.width !== this.width || staging.height !== this.height) {
          staging.width = this.width;
          staging.height = this.height;
        }
        let stagingContext = this.sceneStagingContext;
        if (!stagingContext) {
          stagingContext = staging.getContext("2d");
          this.sceneStagingContext = stagingContext;
        }
        if (!stagingContext) {
          throw new Error("NoiseField staging canvas unavailable");
        }
        stagingContext.clearRect(0, 0, this.width, this.height);
        stagingContext.drawImage(scene, 0, 0, this.width, this.height);
        uploadSource = staging;
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, screen.texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      try {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, uploadSource);
      } finally {
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      }
      this.geometry(entries);
      for (const pair of this.targets.values()) {
        this.clear(pair.front);
      }
      const defaultColor = this.parameters.get("outlineColor") as readonly number[];
      const firstColor = entries[0]?.color ?? defaultColor;
      let sharedTheme = true;
      for (const entry of entries) {
        const color = entry.color ?? defaultColor;
        if (
          color[0] !== firstColor[0] ||
          color[1] !== firstColor[1] ||
          color[2] !== firstColor[2]
        ) {
          sharedTheme = false;
          break;
        }
      }
      const uniformColor = [firstColor[0], firstColor[1], firstColor[2], 1];
      if (!sharedTheme) {
        this.themeGeometry(entries, defaultColor);
      }
      let themeEffect = this.themeEffects?.[0];
      for (const pass of NOISE_FIELD_PASS_PLANS) {
        const pair = this.targets.get(pass.outputName),
          output = pair ? pair.back : other;
        if (pass.component && pair) {
          this.blit(pair.front, output);
        }
        const program = this.getProgram(pass.shader);
        this.bind(program, output);
        let unit = 0;
        unit = this.sampler(program, "screenTexture", screen, unit);
        unit = this.sampler(program, "blockMask", this.mask, unit);
        for (const [uniformName, input] of pass.inputs) {
          unit = this.sampler(
            program,
            uniformName,
            input === "$screen" ? screen : this.targets.get(input)?.front,
            unit,
          );
        }
        for (const [uniformName, target] of this.images) {
          unit = this.sampler(program, uniformName, target, unit);
        }
        unit = this.sampler(program, "themeBaseRT", this.themeBase ?? undefined, unit);
        this.sampler(program, "themeEffectRT", themeEffect, unit);
        this.uniform(program, "useThemeField", sharedTheme ? 0 : 1);
        this.uniform(program, "screenSize", [this.width, this.height]);
        this.uniform(program, "targetSize", output.size);
        this.uniform(program, "targetTexelSize", output.texelSize);
        this.uniform(program, "time", seconds);
        this.uniform(program, "touchCount", 0);
        this.uniform(program, "touchPoints", this.touchPoints);
        for (const [key, value] of this.parameters) {
          this.uniform(program, key, key === "outlineColor" ? uniformColor : value);
        }
        for (const [key, value] of pass.constants) {
          this.uniform(program, key, value);
        }
        if (pass.colorMask) {
          gl.colorMask(...pass.colorMask);
        }
        this.drawQuad();
        gl.colorMask(true, true, true, true);
        if (pair) {
          [pair.front, pair.back] = [pair.back, pair.front];
        } else {
          [screen, other] = [other, screen];
        }
        if (!sharedTheme && pass.shader === "composeActive.glsl") {
          themeEffect = this.composeTheme(seconds);
        }
      }
      this.blit(screen, null);
      gl.flush();
      return this.canvas;
    } catch (error) {
      if (!this.backend?.isUsable()) {
        this.handleContextLost();
        return null;
      }
      this.fail();
      console.error("NoiseField render failed", error);
      if (!this.disposed) {
        this.invalidate();
      }
      return null;
    }
  }
  /** Release programs, render targets and image textures when the preview is disposed. */
  dispose(): void {
    this.disposed = true;
    this.initEpoch += 1;
    this.resolveRestore?.();
    this.resolveRestore = null;
    this.restoreWait = null;
    this.abortImageLoad();
    this.releaseCurrentGpuObjects();
    this.resetGpuHandleRefs();
    this.clearSceneStaging();
    this.backend?.dispose({ releaseContext: true });
    this.backend = null;
    this.canvas.width = 0;
    this.canvas.height = 0;
  }
}
