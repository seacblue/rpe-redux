/** Verifies runtime shader ownership, layered masks, runtime note fields, and gating. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  RuntimeShaderPassRegistry,
  runtimeShaders,
} from "../../../core/edit/preview/runtimeShaders.ts";
import { createShaderApi, shader } from "../../../core/api/shader.ts";
import { redux } from "../../../core/api/index.ts";
import { gateExtensionApi } from "../../../core/extensions/capabilityGate.ts";
import { lookupMethod } from "../../../core/extensions/methodRegistry.ts";

const FIELD_SOURCE = `uniform vec3 tintColor;
uniform sampler2D screenTexture;
void main() {
  vec4 base = texture2D(screenTexture, uv);
  float mask = rpeNoteFieldMask(uv);
  gl_FragColor = vec4(mix(base.rgb, base.rgb * tintColor, mask), base.a);
}`;
const LAYER_SOURCE = `uniform sampler2D screenTexture;
void main() {
  vec4 base = texture2D(screenTexture, uv);
  float mask = rpeLayerMask(uv);
  gl_FragColor = vec4(base.rgb * mix(vec3(1.0), vec3(1.0, 0.2, 0.2), mask), base.a);
}`;
const PLAIN_SOURCE = `
uniform sampler2D screenTexture;
void main() { gl_FragColor = texture2D(screenTexture, uv); }`;

test("runtime passes resolve semantic layer and note-field masks in render order", () => {
  const registry = new RuntimeShaderPassRegistry();
  let notifications = 0;
  const unsubscribe = registry.subscribe(() => {
    notifications += 1;
  });
  try {
    registry.register(
      {
        id: "next-tint",
        label: "Next note tint",
        source: FIELD_SOURCE,
        mask: { kind: "note-field", field: "next", value: true },
        values: { tintColor: [1, 0.8, 0.4] },
        position: "after-chart",
        order: 20,
      },
      "owner-a",
    );
    registry.register(
      {
        id: "before-base",
        label: "Before base",
        source: PLAIN_SOURCE,
        position: "before-chart",
        order: 10,
      },
      "owner-a",
    );

    assert.deepEqual(
      registry.active().map((pass) => pass.runtimePassId),
      ["before-base", "next-tint"],
    );
    const next = registry.active("after-chart")[0];
    assert.equal(next.mask?.atlas, "note-fields");
    assert.deepEqual(next.mask?.selection, [1, 0, 0, 0]);
    assert.equal(next.mask?.field, "next");
    assert.equal(next.mask?.value, true);
    assert.equal(next.mask?.owner, "owner-a");
    assert.deepEqual(next.values.tintColor, [1, 0.8, 0.4]);
    assert.equal(registry.hasNoteFieldMask(), true);
    assert.equal(registry.hasLayerMask(), false);
    assert.equal(registry.activeNoteFieldMaskBindings().length, 1);
    assert.equal(registry.hasEnabled(), true);
    assert.equal(registry.source("next-tint"), FIELD_SOURCE.trim());

    const updated = registry.update(
      "next-tint",
      {
        values: { tintColor: [1, 0, 0] },
        order: 1,
        mask: { layers: ["chart.note.flick", "chart.note.tap", "chart.note.tap"] },
        source: LAYER_SOURCE,
      },
      "owner-a",
    );
    assert.deepEqual(updated.values, { tintColor: [1, 0, 0] });
    assert.equal(updated.order, 1);
    assert.deepEqual(updated.mask?.layers, ["chart.note.flick", "chart.note.tap"]);
    assert.equal(registry.hasNoteFieldMask(), false);
    assert.equal(registry.hasLayerMask(), true);
    assert.deepEqual(registry.active("after-chart")[0].mask?.selection, [0, 0, 1, 1]);
    assert.equal(registry.active("after-chart")[0].mask?.atlas, "layers");

    const cleared = registry.update("next-tint", { mask: null }, "owner-a");
    assert.equal(cleared.mask, undefined);
    assert.equal(registry.active("after-chart")[0].mask, undefined);
    assert.equal(registry.hasLayerMask(), false);
    assert.equal(registry.setEnabled("next-tint", false, "owner-a").enabled, false);
    assert.equal(registry.hasEnabled(), true);
    assert.equal(registry.active().length, 1);
    assert.equal(registry.setEnabled("next-tint", true, "owner-a").enabled, true);
    assert.equal(registry.removeOwner("owner-a"), 2);
    assert.equal(registry.hasEnabled(), false);
    assert.equal(registry.list().length, 0);
    assert.equal(notifications >= 7, true);
  } finally {
    unsubscribe();
  }
});

test("runtime shader validation rejects malformed masks, values, and excess selectors", () => {
  const registry = new RuntimeShaderPassRegistry();
  const base = { label: "Pass", source: PLAIN_SOURCE };
  assert.throws(
    () => registry.register({ ...base, id: "Bad Id" }),
    (error) => error?.code === "invalid_request",
  );
  assert.throws(
    () => registry.register({ ...base, id: "empty", label: " " }),
    (error) => error?.code === "invalid_request",
  );
  assert.throws(
    () => registry.register({ ...base, id: "empty-source", source: "   " }),
    (error) => error?.code === "invalid_request",
  );
  assert.throws(
    () =>
      registry.register({
        ...base,
        id: "reserved",
        values: { u_time: 1 },
      }),
    (error) => error?.code === "invalid_request" && /host-owned/u.test(error.message),
  );
  assert.throws(
    () =>
      registry.register({
        ...base,
        id: "bad-uniform",
        values: { tint: [1, 2, 3, 4, 5] },
      }),
    (error) => error?.code === "invalid_request",
  );
  assert.throws(
    () =>
      registry.register({
        ...base,
        id: "nan-uniform",
        values: { amount: Number.NaN },
      }),
    (error) => error?.code === "invalid_request",
  );
  assert.throws(
    () =>
      registry.register({
        ...base,
        id: "bad-position",
        position: "middle",
      }),
    (error) => error?.code === "invalid_request",
  );
  assert.throws(
    () =>
      registry.register({
        ...base,
        id: "too-large",
        source: "x".repeat(40_000),
      }),
    (error) => error?.code === "limit_exceeded",
  );
  assert.throws(
    () =>
      registry.register({
        ...base,
        id: "empty-layers",
        mask: { layers: [] },
      }),
    (error) => error?.code === "invalid_request",
  );
  assert.throws(
    () =>
      registry.register({
        ...base,
        id: "non-renderable-layer",
        mask: { layers: ["chart.judge-line"] },
      }),
    (error) => error?.code === "invalid_request" && /not renderable/u.test(error.message),
  );
  assert.throws(
    () =>
      registry.register({
        ...base,
        id: "bad-layer",
        mask: { layers: ["chart.unknown"] },
      }),
    (error) => error?.code === "invalid_request",
  );
  assert.throws(
    () =>
      registry.register({
        ...base,
        id: "bad-field",
        mask: { kind: "note-field", field: "9bad", value: true },
      }),
    (error) => error?.code === "invalid_request",
  );
  assert.throws(
    () =>
      registry.register({
        ...base,
        id: "bad-field-value",
        mask: { kind: "note-field", field: "next", value: Number.NaN },
      }),
    (error) => error?.code === "invalid_request",
  );
  assert.throws(
    () =>
      registry.register({
        ...base,
        id: "bad-kind",
        mask: { kind: "next-note" },
      }),
    (error) => error?.code === "invalid_request",
  );
  assert.equal(registry.unregister("missing"), false);
  assert.throws(
    () => registry.update("missing", { enabled: false }),
    (error) => error?.code === "not_found",
  );

  for (let index = 0; index < 8; index += 1) {
    registry.register({ ...base, id: `pass-${index}` }, "owner-a");
  }
  assert.throws(
    () => registry.register({ ...base, id: "pass-8" }, "owner-a"),
    (error) => error?.code === "limit_exceeded",
  );
  registry.removeOwner("owner-a");

  for (let index = 0; index < 4; index += 1) {
    registry.register(
      {
        ...base,
        id: `field-${index}`,
        mask: { kind: "note-field", field: `mark${index}`, value: index },
      },
      "owner-a",
    );
  }
  assert.throws(
    () =>
      registry.register(
        {
          ...base,
          id: "field-4",
          mask: { kind: "note-field", field: "mark4", value: true },
        },
        "owner-a",
      ),
    (error) => error?.code === "limit_exceeded",
  );
  registry.update("field-0", { mask: null }, "owner-a");
  assert.equal(
    registry.register(
      {
        ...base,
        id: "field-4",
        mask: { kind: "note-field", field: "mark4", value: true },
      },
      "owner-a",
    ).id,
    "field-4",
  );
  registry.removeOwner("owner-a");
});

test("runtime note fields are owner-scoped, transient, bounded, and never chart data", () => {
  const registry = new RuntimeShaderPassRegistry();
  try {
    registry.setNoteField("note-1", "next", true, "owner-a");
    assert.equal(registry.getNoteField("note-1", "next", "owner-a"), true);
    assert.equal(registry.noteFieldValue("owner-a", "note-1", "next"), true);
    assert.equal(registry.getNoteField("note-1", "next", "owner-b"), null);
    assert.equal(registry.noteFieldValue("owner-b", "note-1", "next"), null);
    registry.setNoteField("note-1", "next", false, "owner-b");
    assert.equal(registry.noteFieldValue("owner-a", "note-1", "next"), true);
    assert.equal(registry.noteFieldValue("owner-b", "note-1", "next"), false);
    registry.setNoteField("note-2", "mark", 0, "owner-a");
    registry.setNoteField("note-3", "mark", "", "owner-a");
    assert.equal(registry.noteFieldValue("owner-a", "note-2", "mark"), 0);
    assert.equal(registry.noteFieldValue("owner-a", "note-3", "mark"), "");
    assert.equal(registry.clearNoteField("note-1", "next", "owner-a"), true);
    assert.equal(registry.clearNoteField("note-1", "next", "owner-a"), false);
    assert.equal(registry.noteFieldValue("owner-a", "note-1", "next"), null);
    assert.equal(registry.noteFieldValue("owner-b", "note-1", "next"), false);

    assert.throws(
      () => registry.setNoteField("", "next", true, "owner-a"),
      (error) => error?.code === "invalid_request",
    );
    assert.throws(
      () => registry.setNoteField(" note-1", "next", true, "owner-a"),
      (error) => error?.code === "invalid_request",
    );
    assert.throws(
      () => registry.setNoteField("note-1", "9bad", true, "owner-a"),
      (error) => error?.code === "invalid_request",
    );
    assert.throws(
      () => registry.setNoteField("note-1", "next", Number.NaN, "owner-a"),
      (error) => error?.code === "invalid_request",
    );
    assert.throws(
      () => registry.setNoteField("note-1", "next", { value: true }, "owner-a"),
      (error) => error?.code === "invalid_request",
    );
    assert.throws(
      () => registry.setNoteField("note-1", "next", "x".repeat(129), "owner-a"),
      (error) => error?.code === "limit_exceeded",
    );

    for (let index = 0; index < 15; index += 1) {
      registry.setNoteField("note-2", `field-${index}`, index, "owner-a");
    }
    assert.throws(
      () => registry.setNoteField("note-3", "field-overflow", 1, "owner-a"),
      (error) => error?.code === "limit_exceeded",
    );
    for (let index = 0; index < 4096; index += 1) {
      registry.setNoteField(`bulk-${index}`, "mark", index, "owner-c");
    }
    assert.throws(
      () => registry.setNoteField("bulk-overflow", "mark", 1, "owner-c"),
      (error) => error?.code === "limit_exceeded",
    );
    assert.equal(registry.noteFieldValue("owner-c", "bulk-0", "mark"), 0);

    const revision = registry.getRevision();
    registry.setNoteField("note-1", "mark", 42, "owner-a");
    assert.equal(registry.getRevision() > revision, true);
    assert.equal(registry.removeOwner("owner-a") >= 1, true);
    assert.equal(registry.noteFieldValue("owner-a", "note-1", "next"), null);
    assert.equal(registry.noteFieldValue("owner-a", "note-2", "mark"), null);
    assert.equal(registry.noteFieldValue("owner-b", "note-1", "next"), false);
    assert.equal(registry.noteFieldValue("owner-c", "bulk-0", "mark"), 0);
  } finally {
    registry.removeOwner("owner-a");
    registry.removeOwner("owner-b");
    registry.removeOwner("owner-c");
  }
});

test("runtime shaders and fields are isolated by owner", () => {
  const registry = new RuntimeShaderPassRegistry();
  registry.register({ id: "shared", label: "First", source: PLAIN_SOURCE }, "owner-a");
  assert.throws(
    () => registry.register({ id: "shared", label: "Second", source: PLAIN_SOURCE }, "owner-b"),
    (error) => error?.code === "conflict",
  );
  assert.throws(
    () => registry.update("shared", { values: {} }, "owner-b"),
    (error) => error?.code === "conflict",
  );
  assert.equal(registry.list("owner-b").length, 0);
  assert.throws(
    () => registry.unregister("shared", "owner-b"),
    (error) => error?.code === "conflict",
  );
  registry.removeOwner("owner-a");

  const api = createShaderApi("example.owner");
  try {
    const status = api.register({
      id: "next-note",
      label: "Next note",
      source: FIELD_SOURCE,
      mask: { kind: "note-field", field: "next", value: true },
      values: { tintColor: [1, 0.8, 0.4] },
    });
    assert.equal(status.id, "extension.example.owner.next-note");
    assert.equal(api.list().length, 1);
    assert.equal(
      api.update("next-note", { values: { tintColor: [1, 0, 0] } }).values.tintColor[0],
      1,
    );
    api.setNoteField("note-1", "next", true);
    assert.equal(api.getNoteField("note-1", "next"), true);
    assert.equal(shader.getNoteField("note-1", "next"), null);
    const bindings = runtimeShaders.activeNoteFieldMaskBindings();
    assert.equal(bindings.length, 1);
    assert.equal(bindings[0].owner, "example.owner");
    assert.equal(runtimeShaders.noteFieldValue(bindings[0].owner, "note-1", "next"), true);
    assert.equal(api.clearNoteField("note-1", "next"), true);
    assert.equal(api.getNoteField("note-1", "next"), null);
    assert.equal(api.disable("next-note").enabled, false);
    assert.equal(api.enable("next-note").enabled, true);
    assert.equal(api.unregister("next-note"), true);
    assert.equal(api.list().length, 0);
  } finally {
    runtimeShaders.removeOwner("example.owner");
    runtimeShaders.removeOwner("gate-owner");
  }
});

test("the Extension facade exposes runtime shaders and fields only behind preview.shader", () => {
  assert.equal(lookupMethod("shader", "register")?.capability, "preview.shader");
  assert.equal(lookupMethod("shader", "list")?.capability, "preview.shader");
  assert.equal(lookupMethod("shader", "update")?.writesHostState, true);
  assert.equal(lookupMethod("shader", "setNoteField")?.capability, "preview.shader");
  assert.equal(lookupMethod("shader", "setNoteField")?.writesHostState, true);
  assert.equal(lookupMethod("shader", "clearNoteField")?.writesHostState, true);
  assert.equal(lookupMethod("shader", "getNoteField")?.writesHostState, false);
  assert.equal(lookupMethod("playback", "nextNote"), undefined);

  const gated = gateExtensionApi(redux, new Set(["preview.shader"]), "gate-owner");
  try {
    const registered = gated.shader.register({
      id: "next-note",
      label: "Next note",
      source: FIELD_SOURCE,
      mask: { kind: "note-field", field: "next", value: true },
      values: { tintColor: [1, 0.8, 0.4] },
    });
    assert.equal(registered.id, "extension.gate-owner.next-note");
    assert.equal(registered.owner, "gate-owner");
    gated.shader.setNoteField("note-1", "next", true);
    assert.equal(gated.shader.getNoteField("note-1", "next"), true);
    assert.equal(shader.getNoteField("note-1", "next"), null);
    assert.equal(gated.shader.list().length, 1);
    assert.equal(shader.list("gate-owner").length, 1);
    assert.equal(
      gated.shader.update("next-note", { values: { tintColor: [0, 1, 0] } }).values.tintColor[1],
      1,
    );
    assert.equal(gated.shader.disable("next-note").enabled, false);
    assert.equal(gated.shader.enable("next-note").enabled, true);
    assert.equal(gated.shader.clearNoteField("note-1", "next"), true);
    assert.equal(gated.shader.unregister("next-note"), true);
    assert.equal(gated.shader.list().length, 0);
    assert.throws(
      () => gated.preview,
      (error) => error?.code === "capabilityDenied" && error.capability === "preview.read",
    );
  } finally {
    runtimeShaders.removeOwner("gate-owner");
  }

  const denied = gateExtensionApi(redux, new Set(["preview.read"]), "denied-owner");
  assert.throws(
    () => denied.shader,
    (error) => error?.code === "capabilityDenied" && error.capability === "preview.shader",
  );
});
