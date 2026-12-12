/** Verify shader overlay uploads premultiply alpha and clear shared staging surfaces. */
import assert from "node:assert/strict";
import test from "node:test";
import { ShaderPipeline } from "../../../frontend/screens/editor/workspace/preview/render/shaderPipeline.ts";

const UNPACK_FLIP_Y_WEBGL = 0x9240;
const UNPACK_PREMULTIPLY_ALPHA_WEBGL = 0x9241;

function recordingPipeline() {
  const uploads = [];
  let premultiply = false;
  let flipY = false;
  let boundTexture = null;
  const compositeDraws = [];
  const sourceTexture = { name: "source" };
  const overlayTexture = { name: "overlay" };
  const pingTexture = { name: "ping" };
  const pongTexture = { name: "pong" };

  const gl = {
    UNPACK_FLIP_Y_WEBGL,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL,
    TEXTURE_2D: 0x0de1,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    FRAMEBUFFER: 0x8d40,
    COLOR_ATTACHMENT0: 0x8ce0,
    TEXTURE0: 0x84c0,
    TEXTURE1: 0x84c1,
    ARRAY_BUFFER: 0x8892,
    TRIANGLE_STRIP: 0x0005,
    FLOAT: 0x1406,
    pixelStorei(param, value) {
      if (param === UNPACK_PREMULTIPLY_ALPHA_WEBGL) {
        premultiply = Boolean(value);
      } else if (param === UNPACK_FLIP_Y_WEBGL) {
        flipY = Boolean(value);
      }
    },
    bindTexture(_target, texture) {
      boundTexture = texture;
    },
    texSubImage2D(_target, _level, _x, _y, _format, _type, source) {
      uploads.push({ texture: boundTexture?.name, source, premultiply, flipY });
    },
    bindFramebuffer() {},
    framebufferTexture2D() {},
    viewport() {},
    disable() {},
    useProgram() {},
    bindBuffer() {},
    enableVertexAttribArray() {},
    vertexAttribPointer() {},
    activeTexture() {},
    uniform1i() {},
    drawArrays() {},
    vertexAttribDivisor() {},
  };

  const pipeline = new ShaderPipeline();
  pipeline.gl = gl;
  pipeline.canvas = { width: 64, height: 64 };
  pipeline.sourceTexture = sourceTexture;
  pipeline.overlayTexture = overlayTexture;
  pipeline.pingTexture = pingTexture;
  pipeline.pongTexture = pongTexture;
  pipeline.framebuffer = { name: "fb" };
  pipeline.compositeProgram = { name: "composite" };
  pipeline.textureWidth = 64;
  pipeline.textureHeight = 64;
  pipeline.ensure = () => true;
  pipeline.resizeTargets = () => {};
  pipeline.compile = () => ({
    program: {},
    defaults: new Map(),
    types: new Map(),
    uniforms: new Map(),
    uniformCache: new Map(),
    positionAttribute: 0,
    texCoordAttribute: 1,
    builtin: false,
  });
  pipeline.drawCompositeQuad = (baseTex, ovTex, targetTex) => {
    compositeDraws.push({
      base: baseTex?.name,
      overlay: ovTex?.name,
      target: targetTex?.name,
    });
    return true;
  };
  pipeline.drawQuad = () => {};

  return { pipeline, uploads, compositeDraws, getPremultiply: () => premultiply };
}

function fakeCanvas(width, height, tag) {
  return {
    width,
    height,
    clientWidth: width,
    clientHeight: height,
    style: {},
    tag,
    getBoundingClientRect: () => ({ width, height }),
  };
}

test("overlayCanvas and globalOverlayCanvas upload with premultiplied alpha while sourceCanvas stays straight", () => {
  const { pipeline, uploads, compositeDraws, getPremultiply } = recordingPipeline();
  const sourceCanvas = fakeCanvas(64, 64, "source");
  const targetCanvas = fakeCanvas(64, 64, "target");
  const noteOverlay = fakeCanvas(64, 64, "notes");
  const hudOverlay = fakeCanvas(64, 64, "hud");

  const rendered = pipeline.render(
    sourceCanvas,
    targetCanvas,
    [
      { shader: "bg", values: {}, global: false },
      { shader: "post", values: {}, global: true },
    ],
    1,
    () => "void main() {}",
    null,
    1,
    noteOverlay,
    null,
    null,
    { width: 64, height: 64 },
    null,
    null,
    hudOverlay,
  );

  assert.equal(rendered, true);
  assert.equal(pipeline.lastGlobalOverlayComposited, true);
  assert.equal(getPremultiply(), false);
  assert.deepEqual(
    uploads.map((entry) => ({
      texture: entry.texture,
      tag: entry.source.tag,
      premultiply: entry.premultiply,
    })),
    [
      { texture: "source", tag: "source", premultiply: false },
      { texture: "overlay", tag: "notes", premultiply: true },
      { texture: "overlay", tag: "hud", premultiply: true },
    ],
  );
  assert.deepEqual(compositeDraws, [
    { base: "source", overlay: "overlay", target: "ping" },
    { base: "pong", overlay: "overlay", target: "ping" },
  ]);
});

test("scaled overlay uploads clear the shared staging canvas before drawing", () => {
  const { pipeline, uploads } = recordingPipeline();
  const calls = [];
  const staging = {
    width: 64,
    height: 64,
    tag: "staging",
    getContext: () => ({
      clearRect: (x, y, w, h) => calls.push(["clearRect", x, y, w, h]),
      drawImage: (src, x, y, w, h) => calls.push(["drawImage", src.tag, x, y, w, h]),
    }),
  };
  pipeline.sourceStaging = staging;

  const sourceCanvas = fakeCanvas(128, 128, "source");
  const targetCanvas = fakeCanvas(64, 64, "target");
  const noteOverlay = fakeCanvas(128, 128, "notes");

  pipeline.render(
    sourceCanvas,
    targetCanvas,
    [{ shader: "bg", values: {}, global: false }],
    1,
    () => "void main() {}",
    null,
    1,
    noteOverlay,
    null,
    null,
    { width: 64, height: 64 },
  );

  assert.deepEqual(calls, [
    ["clearRect", 0, 0, 64, 64],
    ["drawImage", "source", 0, 0, 64, 64],
    ["clearRect", 0, 0, 64, 64],
    ["drawImage", "notes", 0, 0, 64, 64],
  ]);
  assert.deepEqual(
    uploads.map((entry) => ({ texture: entry.texture, premultiply: entry.premultiply })),
    [
      { texture: "source", premultiply: false },
      { texture: "overlay", premultiply: true },
    ],
  );
});
