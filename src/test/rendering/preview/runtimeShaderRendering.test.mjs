/** Verifies generic runtime shader helpers, transport uniforms, and note-field masks. */
import assert from "node:assert/strict";
import test from "node:test";
import { fragmentSource } from "../../../frontend/screens/editor/workspace/preview/render/shaderSource.ts";
import { ShaderPipeline } from "../../../frontend/screens/editor/workspace/preview/render/shaderPipeline.ts";
import { ShaderCompositeRenderDevice } from "../../../frontend/screens/editor/workspace/preview/render/shaderCompositeRenderDevice.ts";
import { drawLinePasses } from "../../../frontend/screens/editor/workspace/preview/drawing/previewLines.ts";
import { runtimeShaders } from "../../../core/edit/preview/runtimeShaders.ts";

test("runtime shader source keeps the generic layer and note-field mask helpers", () => {
  const source = fragmentSource(
    `uniform sampler2D screenTexture;\nvoid main() { gl_FragColor = vec4(vec3(rpeLayerMask(uv) + rpeNoteFieldMask(uv)), 1.0); }`,
  );
  assert.match(source, /float rpeLayerMask\(vec2 coordinate\)/);
  assert.match(source, /float rpeNoteFieldMask\(vec2 coordinate\)/);
  assert.doesNotMatch(source, /rpeTargetNoteMask|u_targetNoteMask/u);
  const webgl2 = fragmentSource(
    `uniform sampler2D screenTexture;\nvoid main() { gl_FragColor = vec4(vec3(rpeNoteFieldMask(uv)), 1.0); }`,
    true,
  );
  assert.equal((webgl2.match(/uniform sampler2D u_noteFieldMask;/g) ?? []).length, 1);
  assert.match(webgl2, /texture\(u_noteFieldMask/);
});

test("setUniforms uploads generic frame transport state and mask selections", () => {
  const writes = [];
  const gl = {
    FLOAT: 0x1406,
    FLOAT_VEC2: 0x8b50,
    FLOAT_VEC3: 0x8b51,
    FLOAT_VEC4: 0x8b52,
    INT: 0x1404,
    BOOL: 0x8b56,
    SAMPLER_2D: 0x8b5e,
    uniform1f(location, value) {
      writes.push([location, value]);
    },
    uniform1i(location, value) {
      writes.push([location, value]);
    },
    uniform2fv(location, value) {
      writes.push([location, [...value]]);
    },
    uniform3fv(location, value) {
      writes.push([location, [...value]]);
    },
    uniform4fv(location, value) {
      writes.push([location, [...value]]);
    },
  };
  const floats = ["u_chartSeconds", "u_beat", "u_playing", "u_playbackRate", "u_time", "time"];
  const types = new Map(floats.map((name) => [name, gl.FLOAT]));
  types.set("u_texture", gl.SAMPLER_2D);
  types.set("u_layerMaskSelection", gl.FLOAT_VEC4);
  types.set("u_noteFieldMaskSelection", gl.FLOAT_VEC4);
  const uniforms = new Map([...types.keys()].map((name) => [name, name]));
  const program = {
    program: {},
    defaults: {},
    types,
    uniforms,
    uniformCache: new Map(),
    positionAttribute: -1,
    texCoordAttribute: -1,
    builtin: false,
  };
  const pipeline = new ShaderPipeline();
  pipeline.gl = gl;
  const latest = (name) => writes.filter(([location]) => location === name).at(-1)?.[1];

  pipeline.setUniforms(
    program,
    {},
    2,
    640,
    360,
    { min: [0, 0], max: [1, 1] },
    [640, 360],
    [0, 0, 1, 1],
    { beat: 4.5, playing: true, rate: 0.5 },
  );
  assert.equal(latest("u_chartSeconds"), 2);
  assert.equal(latest("u_beat"), 4.5);
  assert.equal(latest("u_playing"), 1);
  assert.equal(latest("u_playbackRate"), 0.5);
  assert.deepEqual(latest("u_layerMaskSelection"), [0, 0, 1, 1]);
  assert.deepEqual(latest("u_noteFieldMaskSelection"), [0, 0, 1, 1]);

  writes.length = 0;
  pipeline.setUniforms(
    program,
    {},
    2.5,
    640,
    360,
    { min: [0, 0], max: [1, 1] },
    [640, 360],
    [1, 0, 0, 0],
    { beat: 5, playing: false, rate: 1 },
  );
  assert.equal(latest("u_chartSeconds"), 2.5);
  assert.equal(latest("u_beat"), 5);
  assert.equal(latest("u_playing"), 0);
  assert.equal(latest("u_playbackRate"), 1);
  assert.deepEqual(latest("u_layerMaskSelection"), [1, 0, 0, 0]);
});

test("the composite device forwards generic runtime frame state", () => {
  const calls = [];
  const pipeline = {
    render: (...args) => {
      calls.push(args);
      return true;
    },
    dispose: () => {},
  };
  const device = new ShaderCompositeRenderDevice(pipeline);
  const runtime = { beat: 2, playing: true, rate: 1 };
  device.render({
    sourceCanvas: {},
    targetCanvas: {},
    passes: [{ shader: "runtime:next", runtimePassId: "next" }],
    seconds: 1,
    sourceFor: () => "shader",
    runtime,
  });
  assert.equal(calls[0][14], runtime);
  assert.equal(calls[0].length, 15);
});

test("runtime note fields paint only matching notes into their owner's mask channels", () => {
  const previousDocument = globalThis.document;
  const previousGetComputedStyle = globalThis.getComputedStyle;
  const previousWindow = globalThis.window;
  globalThis.document = { documentElement: {} };
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => "#FFFFFF" });
  globalThis.window = { addEventListener() {} };
  try {
    runtimeShaders.register(
      {
        id: "field-mask-probe",
        label: "Field mask probe",
        source: "void main() { gl_FragColor = vec4(1.0); }",
        mask: { kind: "note-field", field: "next", value: 1 },
      },
      "mask-owner",
    );
    runtimeShaders.setNoteField("note-target", "next", 1, "mask-owner");
    runtimeShaders.setNoteField("note-foreign", "next", 1, "foreign-owner");
    const bindings = runtimeShaders.activeNoteFieldMaskBindings();
    assert.equal(bindings.length, 1);
    assert.equal(bindings[0].owner, "mask-owner");
    assert.deepEqual(bindings[0].selection, [1, 0, 0, 0]);

    const fills = [];
    const maskContext = {
      fillStyle: "",
      strokeStyle: "",
      globalCompositeOperation: "source-over",
      save() {},
      restore() {},
      translate() {},
      rotate() {},
      transform() {},
      fillRect(...args) {
        fills.push(args);
      },
    };
    const state = {
      x: 0,
      y: 0,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      alpha: 255,
      color: [255, 255, 255, 1],
    };
    const entries = [
      { note: { id: "note-target", type: 1 }, noteIndex: 0 },
      { note: { id: "note-foreign", type: 1 }, noteIndex: 1 },
      { note: { id: "note-plain", type: 1 }, noteIndex: 2 },
    ];
    const runtime = {
      line: {},
      noteState(_entry, _state, _seconds, target) {
        Object.assign(target, {
          x: 0,
          y: 100,
          tail: 100,
          size: 1,
          alpha: 1,
          skew: 0,
          showHead: true,
        });
        return target;
      },
    };
    const surface = {
      noteBatch: {
        isActive: () => true,
        addHeadSlotted: () => true,
        addHold: () => true,
      },
      noteTextures: [],
      lineBatchable: false,
      passes: [{ kind: "note", depth: 1000 }],
      noteOpacity: 1,
      selectedLines: [],
      selectedLineSet: new Set(),
      selectedLineColor: [],
      multiSelectLineColor: [],
      selectedNotes: new Map(),
      simultaneous: null,
      noteSize: 1,
      lineFrames: [],
      noteHitAreas: [],
      collectGeometry: false,
      skin: null,
      shaderMaskContext: null,
      shaderNoteFieldMaskContext: maskContext,
      runtimeNoteFieldBindings: bindings,
    };
    const frame = {
      context: {},
      chart: { judgeLineList: [{}] },
      states: [state],
      order: [0],
      visibleNotes: [entries],
      visibleHolds: [[]],
      seconds: 0,
      selectedLine: -1,
      scale: 1,
      scaleX: 1,
      scaleY: 1,
      viewport: { left: 0, top: 0, width: 400, height: 300 },
      centerX: 100,
      centerY: 100,
      scene: { lines: [runtime] },
    };

    drawLinePasses(surface, frame);
    assert.equal(fills.length, 1);

    fills.length = 0;
    runtimeShaders.clearNoteField("note-target", "next", "mask-owner");
    drawLinePasses(surface, frame);
    assert.equal(fills.length, 0);

    fills.length = 0;
    surface.runtimeNoteFieldBindings = [];
    runtimeShaders.setNoteField("note-target", "next", 1, "mask-owner");
    drawLinePasses(surface, frame);
    assert.equal(fills.length, 0);
  } finally {
    runtimeShaders.removeOwner("mask-owner");
    runtimeShaders.removeOwner("foreign-owner");
    if (previousDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = previousDocument;
    }
    if (previousGetComputedStyle === undefined) {
      delete globalThis.getComputedStyle;
    } else {
      globalThis.getComputedStyle = previousGetComputedStyle;
    }
    if (previousWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = previousWindow;
    }
  }
});
