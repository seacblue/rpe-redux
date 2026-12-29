/** Shared NoiseField WebGL/2D test harness and raw shader/asset import hooks. */
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("?raw")) {
      return nextResolve(specifier.slice(0, -4), context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith("/noiseField/config.json")) {
      return {
        format: "module",
        shortCircuit: true,
        source: `export default ${readFileSync(fileURLToPath(url), "utf8")};`,
      };
    }
    if (url.endsWith(".glsl")) {
      return {
        format: "module",
        shortCircuit: true,
        source: `export default ${JSON.stringify(readFileSync(fileURLToPath(url), "utf8"))};`,
      };
    }
    if (url.endsWith(".png")) {
      return {
        format: "module",
        shortCircuit: true,
        source: `export default ${JSON.stringify(url)};`,
      };
    }
    return nextLoad(url, context);
  },
});

export const { TempoMap } = await import("../../../core/global/chart/timing/tempo.ts");
export const { ShaderRuntime } = await import("../../../core/global/chart/shader/shader.ts");
export const { WebGlRenderBackend } =
  await import("../../../frontend/screens/editor/canvas/renderBackend.ts");
export const { ShaderPipeline } =
  await import("../../../frontend/screens/editor/workspace/preview/render/shaderPipeline.ts");
export const { NoiseFieldPipeline } =
  await import("../../../frontend/screens/editor/workspace/preview/render/noiseFieldPipeline.ts");
export const { NoiseAreaRenderer } =
  await import("../../../frontend/screens/editor/workspace/preview/render/noiseAreaRenderer.ts");

export function fakeNoiseGlCanvas(options = {}) {
  const listeners = new Map();
  let lost = false;
  let loseContextCalls = 0;
  let nextId = 1;
  let programCount = 0;
  let framebufferCount = 0;
  let activeUnit = -1;
  const activeTextureCalls = [];
  const texSubImageSizes = [];
  const deleted = {
    textures: 0,
    framebuffers: 0,
    renderbuffers: 0,
    programs: 0,
    buffers: 0,
  };
  const gl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88e4,
    STREAM_DRAW: 0x88e0,
    TEXTURE_2D: 0x0de1,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    MAX_TEXTURE_SIZE: 0x0d33,
    LINEAR: 0x2601,
    NEAREST: 0x2600,
    CLAMP_TO_EDGE: 0x812f,
    REPEAT: 0x2901,
    MIRRORED_REPEAT: 0x8370,
    RGBA: 0x1908,
    RGBA8: 0x8058,
    R8: 0x8229,
    RG8: 0x822b,
    RED: 0x1903,
    RG: 0x8227,
    UNSIGNED_BYTE: 0x1401,
    FLOAT: 0x1406,
    INT: 0x1404,
    BOOL: 0x8b56,
    SAMPLER_2D: 0x8b5e,
    FLOAT_VEC2: 0x8b50,
    FLOAT_VEC3: 0x8b51,
    FLOAT_VEC4: 0x8b52,
    FRAMEBUFFER: 0x8d40,
    RENDERBUFFER: 0x8d41,
    COLOR_ATTACHMENT0: 0x8ce0,
    STENCIL_ATTACHMENT: 0x8d20,
    STENCIL_INDEX8: 0x8d48,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    FRAMEBUFFER_INCOMPLETE_ATTACHMENT: 0x8cd6,
    COLOR_BUFFER_BIT: 0x4000,
    STENCIL_BUFFER_BIT: 0x0400,
    TEXTURE0: 0x84c0,
    ACTIVE_UNIFORMS: 0x8b86,
    UNPACK_FLIP_Y_WEBGL: 0x9240,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
    UNPACK_COLORSPACE_CONVERSION_WEBGL: 0x9243,
    NONE: 0,
    TRIANGLES: 0x0004,
    TRIANGLE_STRIP: 0x0005,
    STENCIL_TEST: 0x0b90,
    BLEND: 0x0be2,
    DEPTH_TEST: 0x0b71,
    CULL_FACE: 0x0b44,
    SCISSOR_TEST: 0x0c11,
    ALWAYS: 0x0207,
    EQUAL: 0x0202,
    LEQUAL: 0x0203,
    KEEP: 0x1e00,
    INCR: 0x1e02,
    ONE: 1,
    isContextLost: () => lost,
    getParameter(param) {
      if (param === gl.MAX_TEXTURE_SIZE) {
        return options.maxTextureSize ?? 4096;
      }
      return 0;
    },
    getExtension(name) {
      if (name === "KHR_parallel_shader_compile" && options.parallelCompile) {
        return { COMPLETION_STATUS_KHR: 0x91b1 };
      }
      if (name !== "WEBGL_lose_context") {
        return null;
      }
      return {
        loseContext() {
          loseContextCalls += 1;
          lost = true;
          canvas.dispatch("webglcontextlost");
        },
      };
    },
    drawArraysInstanced() {},
    createShader: () => ({ id: nextId++ }),
    shaderSource() {},
    compileShader() {},
    getShaderParameter: () => true,
    getShaderInfoLog: () => "",
    deleteShader() {},
    createProgram: () => {
      programCount += 1;
      return { id: nextId++, ordinal: programCount };
    },
    attachShader() {},
    linkProgram() {},
    getProgramParameter(program, param) {
      if (param === 0x91b1 && options.parallelCompile) {
        return options.parallelComplete?.(program) ?? false;
      }
      if (param === gl.LINK_STATUS) {
        if (options.failProgramOrdinal && program?.ordinal === options.failProgramOrdinal) {
          return false;
        }
        return true;
      }
      return 0;
    },
    getProgramInfoLog: () => "mock link failure",
    deleteProgram() {
      deleted.programs += 1;
    },
    getActiveUniform: () => null,
    getUniformLocation: () => null,
    getAttribLocation: () => 0,
    createBuffer: () => ({ id: nextId++ }),
    bindBuffer() {},
    bufferData() {},
    bufferSubData() {},
    deleteBuffer() {
      deleted.buffers += 1;
    },
    createTexture: () => ({ id: nextId++ }),
    bindTexture(_target, texture) {
      options.onBindTexture?.(activeUnit, texture);
    },
    activeTexture(unit) {
      activeUnit = unit;
      activeTextureCalls.push(unit);
    },
    texImage2D(...args) {
      options.onTexImage2D?.(...args);
    },
    texSubImage2D(...args) {
      const source = args.at(-1);
      if (source && typeof source.width === "number" && typeof source.height === "number") {
        texSubImageSizes.push({ width: source.width, height: source.height });
      }
      options.onTexSubImage2D?.(...args);
    },
    texParameteri() {},
    pixelStorei() {},
    deleteTexture() {
      deleted.textures += 1;
    },
    createFramebuffer: () => {
      framebufferCount += 1;
      if (options.failCreateFramebufferAt && framebufferCount === options.failCreateFramebufferAt) {
        return null;
      }
      return { id: nextId++, ordinal: framebufferCount };
    },
    bindFramebuffer() {},
    framebufferTexture2D() {},
    checkFramebufferStatus: () => {
      if (options.failFramebufferAt && framebufferCount === options.failFramebufferAt) {
        return gl.FRAMEBUFFER_INCOMPLETE_ATTACHMENT;
      }
      return gl.FRAMEBUFFER_COMPLETE;
    },
    deleteFramebuffer() {
      deleted.framebuffers += 1;
    },
    createRenderbuffer: () => ({ id: nextId++ }),
    bindRenderbuffer() {},
    renderbufferStorage() {},
    framebufferRenderbuffer() {},
    deleteRenderbuffer() {
      deleted.renderbuffers += 1;
    },
    enable() {},
    disable() {},
    colorMask() {},
    clearColor() {},
    clearStencil() {},
    clear() {},
    viewport() {},
    useProgram() {},
    enableVertexAttribArray() {},
    vertexAttribPointer() {},
    uniform1i() {},
    uniform1f() {},
    uniform2fv() {},
    uniform3fv() {},
    uniform4fv() {},
    stencilMask() {},
    stencilFunc() {},
    stencilOp() {},
    blendFunc() {},
    drawArrays() {},
    flush() {},
  };
  const canvas = {
    width: 320,
    height: 180,
    style: {},
    getContext: (kind) => (kind === "webgl2" ? gl : null),
    addEventListener(type, listener) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    removeEventListener(type, listener) {
      listeners.set(
        type,
        (listeners.get(type) ?? []).filter((candidate) => candidate !== listener),
      );
    },
    dispatch(type) {
      let defaultPrevented = false;
      const event = {
        type,
        preventDefault() {
          defaultPrevented = true;
        },
        get defaultPrevented() {
          return defaultPrevented;
        },
      };
      for (const listener of listeners.get(type) ?? []) {
        listener(event);
      }
      return event;
    },
  };
  return {
    canvas,
    gl,
    deleted,
    activeTextureCalls,
    texSubImageSizes,
    setLost: (value) => {
      lost = value;
    },
    getLoseContextCalls: () => loseContextCalls,
  };
}

export function fake2dCanvasFactory() {
  const created = [];
  const createElement = () => {
    const draws = [];
    const canvas = {
      width: 300,
      height: 150,
      draws,
      getContext(kind) {
        if (kind !== "2d") {
          return null;
        }
        return {
          canvas,
          globalCompositeOperation: "source-over",
          globalAlpha: 1,
          fillStyle: "#000",
          strokeStyle: "#000",
          lineWidth: 1,
          setTransform() {},
          clearRect() {},
          save() {},
          restore() {},
          clip() {},
          fill() {},
          stroke() {},
          beginPath() {},
          moveTo() {},
          lineTo() {},
          drawImage(...args) {
            draws.push(args);
          },
        };
      },
    };
    created.push(canvas);
    return canvas;
  };
  return { created, createElement };
}

export function makeFrame(primaryDraws) {
  const tempo = new TempoMap([{ startTime: [0, 0, 1], bpm: 120 }]);
  return {
    chart: {
      BPMList: [{ startTime: [0, 0, 1], bpm: 120 }],
      judgeLineList: [],
      blockAreaList: [
        {
          bottomLeft: { x: -200, y: -100 },
          topRight: { x: 200, y: 100 },
          appearTime: [0, 0, 1],
          disappearTime: [10, 0, 1],
          activeIntervals: [{ startTime: [0, 0, 1], endTime: [10, 0, 1] }],
          moveXEvents: [],
          moveYEvents: [],
          rotateEvents: [],
          scaleXEvents: [],
          scaleYEvents: [],
        },
      ],
    },
    tempo,
    seconds: 1,
    width: 640,
    height: 480,
    viewport: { left: 0, top: 0, width: 640, height: 480 },
    centerX: 320,
    centerY: 240,
    scaleX: 640 / 1350,
    scaleY: 480 / 900,
    states: [],
    scene: { lines: [] },
    context: {
      clearRect() {},
      drawImage(...args) {
        primaryDraws.push(args);
      },
    },
  };
}
