/** Owns stateless WebGL2 target, stencil, program, and clamping helpers for NoiseFieldPipeline. */
import { configureTextureSampling, linkProgram } from "../../../canvas/webgl.ts";
import { NOISE_FIELD_TARGETS, rewriteNoiseFragmentSource } from "./noiseFieldAssets.ts";

/** Supported uniform value types uploaded by NoiseFieldPipeline. */
export type NoiseFieldUniform = number | readonly number[] | Float32Array;

/** Compiled NoiseField shader program and its reflected active uniform table. */
export interface NoiseFieldProgram {
  program: WebGLProgram;
  position: number;
  uniforms: Map<string, { location: WebGLUniformLocation | null; type: number }>;
}

/** Offscreen color texture and framebuffer pair owned by NoiseFieldPipeline. */
export interface NoiseFieldTarget {
  texture: WebGLTexture;
  framebuffer: WebGLFramebuffer;
  width: number;
  height: number;
  size: [number, number];
  texelSize: [number, number];
  stencil?: WebGLRenderbuffer;
}

/** Ping-pong render target pair used by multi-pass NoiseField effects. */
export interface NoiseFieldTargetPair {
  front: NoiseFieldTarget;
  back: NoiseFieldTarget;
}

/** Allocated set of viewport-sized NoiseField render targets. */
export interface NoiseFieldTargetSet {
  allocated: NoiseFieldTarget[];
  targets: Map<string, NoiseFieldTargetPair>;
  screen: [NoiseFieldTarget, NoiseFieldTarget];
  mask: NoiseFieldTarget;
  themeBase: NoiseFieldTarget;
  themeSeed: NoiseFieldTarget;
  themeEffects: [NoiseFieldTarget, NoiseFieldTarget];
  width: number;
  height: number;
}

/** Clears one render target framebuffer to transparent black. */
export function clearNoiseFieldTarget(gl: WebGL2RenderingContext, target: NoiseFieldTarget): void {
  gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
  gl.colorMask(true, true, true, true);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
}

/** Deletes a list of allocated GPU targets on a live WebGL2 context. */
export function deleteNoiseFieldTargets(
  gl: WebGL2RenderingContext,
  targets: Iterable<NoiseFieldTarget>,
): void {
  for (const target of targets) {
    gl.deleteTexture(target.texture);
    gl.deleteFramebuffer(target.framebuffer);
    if (target.stencil) {
      gl.deleteRenderbuffer(target.stencil);
    }
  }
}

/** Compiles and links one NoiseField program, reflecting its active uniforms. */
export function compileNoiseFieldProgram(
  gl: WebGL2RenderingContext,
  vertexSource: string,
  fragmentSource: string,
): NoiseFieldProgram {
  const program = linkProgram(gl, vertexSource, rewriteNoiseFragmentSource(fragmentSource));
  const uniforms = new Map<string, { location: WebGLUniformLocation | null; type: number }>();
  for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
    const info = gl.getActiveUniform(program, i);
    if (info) {
      uniforms.set(info.name.replace(/\[0\]$/, ""), {
        location: gl.getUniformLocation(program, info.name),
        type: info.type,
      });
    }
  }
  return { program, uniforms, position: gl.getAttribLocation(program, "position") };
}

/** Allocates a cleared texture and framebuffer pair of the requested format. */
export function allocateNoiseFieldTarget(
  gl: WebGL2RenderingContext,
  isUsable: () => boolean,
  width: number,
  height: number,
  format = "rgba8",
  filter = "nearest",
  sink?: NoiseFieldTarget[],
): NoiseFieldTarget {
  if (!(width > 0) || !(height > 0)) {
    throw new Error("Invalid NoiseField target size");
  }
  const texture = gl.createTexture();
  const framebuffer = gl.createFramebuffer();
  if (!texture || !framebuffer) {
    if (isUsable()) {
      if (texture) {
        gl.deleteTexture(texture);
      }
      if (framebuffer) {
        gl.deleteFramebuffer(framebuffer);
      }
    }
    throw new Error("Cannot allocate NoiseField target");
  }
  try {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    const [internal, channels] =
      format === "r8" ? [gl.R8, gl.RED] : format === "rg8" ? [gl.RG8, gl.RG] : [gl.RGBA8, gl.RGBA];
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, channels, gl.UNSIGNED_BYTE, null);
    configureTextureSampling(gl, filter === "linear" ? gl.LINEAR : gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error("Incomplete NoiseField framebuffer");
    }
    const target: NoiseFieldTarget = {
      texture,
      framebuffer,
      width,
      height,
      size: [width, height],
      texelSize: [1 / width, 1 / height],
    };
    clearNoiseFieldTarget(gl, target);
    sink?.push(target);
    return target;
  } catch (error) {
    if (isUsable()) {
      gl.deleteTexture(texture);
      gl.deleteFramebuffer(framebuffer);
    }
    throw error;
  }
}

/** Clamps a requested NoiseField render size to the device `MAX_TEXTURE_SIZE`. */
export function clampNoiseFieldSize(
  gl: WebGL2RenderingContext,
  requestedWidth: number,
  requestedHeight: number,
): [number, number] {
  let width = Math.max(1, Math.floor(requestedWidth));
  let height = Math.max(1, Math.floor(requestedHeight));
  const maxTextureSize =
    typeof gl.getParameter === "function" && typeof gl.MAX_TEXTURE_SIZE === "number"
      ? Number(gl.getParameter(gl.MAX_TEXTURE_SIZE))
      : Number.NaN;
  if (Number.isFinite(maxTextureSize) && maxTextureSize > 0) {
    const maxDimension = Math.max(1, Math.floor(maxTextureSize));
    if (width > maxDimension || height > maxDimension) {
      const scale = Math.min(maxDimension / width, maxDimension / height);
      width = Math.max(1, Math.min(maxDimension, Math.floor(width * scale)));
      height = Math.max(1, Math.min(maxDimension, Math.floor(height * scale)));
    }
  }
  return [width, height];
}

/** Draws one normalized quad entry as two triangles into the bound geometry program. */
export function drawNoiseFieldGeometry(
  gl: WebGL2RenderingContext,
  vertices: Float32Array,
  points: readonly { x: number; y: number }[],
): void {
  const [a, b, c, d] = points;
  if (!a || !b || !c || !d) {
    return;
  }
  const area = (b.x - a.x) * (d.y - a.y) - (b.y - a.y) * (d.x - a.x);
  if (!Number.isFinite(area) || Math.abs(area) < 1e-12) {
    return;
  }
  vertices[0] = a.x;
  vertices[1] = a.y;
  vertices[2] = b.x;
  vertices[3] = b.y;
  vertices[4] = c.x;
  vertices[5] = c.y;
  vertices[6] = a.x;
  vertices[7] = a.y;
  vertices[8] = c.x;
  vertices[9] = c.y;
  vertices[10] = d.x;
  vertices[11] = d.y;
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices);
  gl.drawArrays(gl.TRIANGLES, 0, 6);
}

/** Allocates every size-dependent NoiseField target atomically, freeing partial allocations on error. */
export function createNoiseFieldTargetSet(
  gl: WebGL2RenderingContext,
  isUsable: () => boolean,
  width: number,
  height: number,
): NoiseFieldTargetSet {
  const allocated: NoiseFieldTarget[] = [];
  const targets = new Map<string, NoiseFieldTargetPair>();
  try {
    const screen: [NoiseFieldTarget, NoiseFieldTarget] = [
      allocateNoiseFieldTarget(gl, isUsable, width, height, "rgba8", "linear", allocated),
      allocateNoiseFieldTarget(gl, isUsable, width, height, "rgba8", "linear", allocated),
    ];
    for (const [name, spec] of Object.entries(NOISE_FIELD_TARGETS)) {
      const w = Math.max(1, Math.floor(width * (spec.scaleX ?? 1)));
      const h = Math.max(1, Math.floor(height * (spec.scaleY ?? 1)));
      targets.set(name, {
        front: allocateNoiseFieldTarget(gl, isUsable, w, h, spec.format, spec.filter, allocated),
        back: allocateNoiseFieldTarget(gl, isUsable, w, h, spec.format, spec.filter, allocated),
      });
    }
    const mask = allocateNoiseFieldTarget(
      gl,
      isUsable,
      Math.max(1, Math.floor(width / 8)),
      Math.max(1, Math.floor(height / 8)),
      "r8",
      "nearest",
      allocated,
    );
    gl.bindFramebuffer(gl.FRAMEBUFFER, mask.framebuffer);
    const stencil = gl.createRenderbuffer();
    if (!stencil) {
      throw new Error("Cannot allocate stencil");
    }
    mask.stencil = stencil;
    gl.bindRenderbuffer(gl.RENDERBUFFER, stencil);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.STENCIL_INDEX8, mask.width, mask.height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.STENCIL_ATTACHMENT, gl.RENDERBUFFER, stencil);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error("Incomplete NoiseField stencil");
    }
    const themeBase = allocateNoiseFieldTarget(
      gl,
      isUsable,
      mask.width,
      mask.height,
      "rgba8",
      "nearest",
      allocated,
    );
    const quarterW = Math.max(1, Math.floor(width / 4));
    const quarterH = Math.max(1, Math.floor(height / 4));
    const themeSeed = allocateNoiseFieldTarget(
      gl,
      isUsable,
      quarterW,
      quarterH,
      "rgba8",
      "nearest",
      allocated,
    );
    const themeEffects: [NoiseFieldTarget, NoiseFieldTarget] = [
      allocateNoiseFieldTarget(gl, isUsable, quarterW, quarterH, "rgba8", "nearest", allocated),
      allocateNoiseFieldTarget(gl, isUsable, quarterW, quarterH, "rgba8", "nearest", allocated),
    ];
    return { allocated, targets, screen, mask, themeBase, themeSeed, themeEffects, width, height };
  } catch (error) {
    if (isUsable()) {
      deleteNoiseFieldTargets(gl, allocated);
    }
    throw error;
  }
}
