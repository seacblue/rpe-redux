/**
 * Layout presets: validation, owner-scoped registration, and applying through
 * the same saved layout the interactive editor owns.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { layout as layoutApi } from "../../core/api/layout.ts";
import { gateExtensionApi } from "../../core/extensions/capabilityGate.ts";
import { resolveSurfaceLayout } from "../../core/shell/layoutArrangement.ts";
import { currentArrangement } from "../../core/shell/layoutArrangementStore.ts";
import {
  activeLayoutPreset,
  applyLayoutPreset,
  layoutPresetInfos,
  parseLayoutPreset,
  registerLayoutPreset,
} from "../../core/shell/layoutPresets.ts";
import { LAYOUT_REGIONS } from "../../core/shell/layoutProportions.ts";
import {
  PREFERENCE_SECTIONS,
  readPreference,
  writePreference,
} from "../../core/state/preferences.ts";
import { values } from "../../core/state/values.ts";

/** A suffix that keeps process-wide preferences and registries independent. */
function suffix() {
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/** Snapshot the two sections a layout preset can write. */
function snapshot() {
  return {
    layout: structuredClone(readPreference(PREFERENCE_SECTIONS.layout, {})),
    settings: structuredClone(readPreference(PREFERENCE_SECTIONS.settings, {})),
  };
}

/** Put both preference sections back after a test. */
function restore(before) {
  writePreference(PREFERENCE_SECTIONS.layout, before.layout);
  writePreference(PREFERENCE_SECTIONS.settings, before.settings);
}

/** A facade-shaped host with the real layout handle and empty neighbours. */
function fakeApi() {
  return {
    version: "test",
    chart: {},
    transaction: {},
    selection: {},
    document: {},
    project: {},
    playback: {},
    settings: {},
    toolbar: {},
    sidebar: {},
    contextMenu: {},
    values: {},
    shortcuts: {},
    diagnostics: {},
    hitTest: {},
    preview: {},
    theme: {},
    layout: layoutApi,
    workspace: {},
    help: {},
    extensions: {},
  };
}

test("preset validation rejects unknown fields, duplicate entries, and unbounded scales", () => {
  const valid = {
    id: "example",
    name: "Example",
    arrangement: { toolbar: { slots: [{ slot: 1, items: [{ id: "alpha" }] }], hidden: [] } },
    scales: { toolbar: 0.7 },
  };
  assert.equal(parseLayoutPreset(valid).id, "example");
  assert.throws(
    () => parseLayoutPreset({ ...valid, unexpected: true }),
    (error) => error?.code === "invalid_request",
  );
  assert.throws(
    () =>
      parseLayoutPreset({
        ...valid,
        arrangement: {
          toolbar: { slots: [{ slot: 1, items: [{ id: "alpha" }, { id: "alpha" }] }] },
        },
      }),
    (error) => error?.code === "invalid_request",
  );
  assert.throws(
    () => parseLayoutPreset({ ...valid, scales: { toolbar: 99 } }),
    (error) => error?.code === "invalid_request",
  );
  assert.throws(
    () => parseLayoutPreset({ ...valid, scales: { unknown: 0.7 } }),
    (error) => error?.code === "invalid_request",
  );
  assert.throws(
    () =>
      parseLayoutPreset({
        ...valid,
        arrangement: { sidebar: { slots: [{ slot: 2, items: [] }] } },
      }),
    (error) => error?.code === "invalid_request",
  );
});

test("a preset applies ordering and scales through the saved layout", () => {
  const before = snapshot();
  const id = `test-preset-${suffix()}`;
  const dispose = registerLayoutPreset(
    {
      id,
      name: "Test preset",
      description: "A controlled arrangement.",
      arrangement: {
        toolbar: {
          slots: [
            { slot: 1, items: [{ id: "beta" }, { id: "alpha" }] },
            { slot: 2, items: [{ id: "gamma" }] },
          ],
          hidden: ["delta"],
        },
      },
      scales: { toolbar: 0.7, inspector: 0.9 },
    },
    "test.owner",
  );
  try {
    const info = layoutPresetInfos().find((entry) => entry.id === id);
    assert.equal(info?.owner, "test.owner");
    assert.equal(info?.name, "Test preset");

    applyLayoutPreset(id);
    assert.equal(activeLayoutPreset(), id);
    assert.equal(values.byId.get(LAYOUT_REGIONS.toolbar.key), "0.7");
    assert.equal(values.byId.get(LAYOUT_REGIONS.inspector.key), "0.9");

    const arrangement = currentArrangement();
    assert.deepEqual(
      resolveSurfaceLayout(
        arrangement,
        "toolbar",
        ["alpha", "beta", "gamma", "delta", "extra"],
        () => 1,
      ),
      [
        {
          slot: 1,
          items: [{ id: "beta" }, { id: "alpha" }, { id: "extra" }],
        },
        { slot: 2, items: [{ id: "gamma" }] },
      ],
    );

    assert.throws(
      () => applyLayoutPreset(`missing-${suffix()}`),
      (error) => error?.code === "not_found",
    );
    dispose();
    assert.equal(
      layoutPresetInfos().some((entry) => entry.id === id),
      false,
    );
    assert.throws(
      () => applyLayoutPreset(id),
      (error) => error?.code === "not_found",
    );
  } finally {
    dispose();
    restore(before);
  }
});

test("a different owner cannot replace an existing preset id", () => {
  const id = `owned-${suffix()}`;
  const dispose = registerLayoutPreset({ id, name: "First owner" }, "owner-a");
  try {
    assert.throws(
      () => registerLayoutPreset({ id, name: "Second owner" }, "owner-b"),
      (error) => error?.code === "conflict",
    );
    assert.equal(layoutPresetInfos().find((entry) => entry.id === id)?.name, "First owner");
  } finally {
    dispose();
  }
});

test("the gated layout handle namespaces package presets and requires ui.layout", () => {
  const before = snapshot();
  const owner = `layout-owner-${suffix()}`;
  const gated = gateExtensionApi(fakeApi(), new Set(["ui.layout"]), owner);
  const denied = gateExtensionApi(fakeApi(), new Set(["styles"]), `${owner}-denied`);
  try {
    assert.throws(
      () => denied.layout,
      (error) => error?.code === "capabilityDenied" && error?.capability === "ui.layout",
    );
    const dispose = gated.layout.register({
      id: "compact",
      name: "Compact",
      scales: { toolbar: 0.65 },
    });
    const qualified = `extension.${owner}.compact`;
    assert.equal(layoutPresetInfos().find((entry) => entry.id === qualified)?.owner, owner);
    assert.equal(
      gated.layout.presets().some((entry) => entry.id === qualified),
      true,
    );
    gated.layout.apply("compact");
    assert.equal(gated.layout.active(), qualified);
    assert.equal(values.byId.get(LAYOUT_REGIONS.toolbar.key), "0.65");
    dispose();
    assert.equal(
      layoutPresetInfos().some((entry) => entry.id === qualified),
      false,
    );
  } finally {
    restore(before);
  }
});
