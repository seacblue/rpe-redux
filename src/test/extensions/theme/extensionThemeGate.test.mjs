/** ui.theme gating, owner-qualified ids, and local application for Extension themes. */
import assert from "node:assert/strict";
import test from "node:test";
import { gateExtensionApi } from "../../../core/extensions/capabilityGate.ts";

function owner() {
  return `theme-owner-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

/** A facade-shaped host with the theme control methods and inert neighbours. */
function fakeApi() {
  const calls = { registered: [], applied: [], disposed: 0 };
  return {
    calls,
    api: {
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
      theme: {
        tokens: () => ({}),
        subscribe: () => () => {},
        layout: { anchors: () => [] },
        register(definition) {
          calls.registered.push(definition);
          return () => {
            calls.disposed += 1;
          };
        },
        apply(id) {
          calls.applied.push(id);
        },
        list: () => [],
      },
      layout: {},
      workspace: {},
      help: {},
      extensions: {},
      extendFields: {},
    },
  };
}

test("ui.theme registers under the owner namespace and applies local ids", () => {
  const { api, calls } = fakeApi();
  const id = owner();
  const gated = gateExtensionApi(api, new Set(["ui.theme"]), id);
  const dispose = gated.theme.register({
    id: "compact",
    name: "Compact",
    colors: { "--accent": "#ff9900" },
    fonts: { sans: { source: "data:font/ttf;base64,AAAA" } },
    layoutPreset: { id: "compact", name: "Compact", scales: { inspector: 0.9 } },
  });
  const qualified = `extension.${id}.compact`;
  assert.equal(calls.registered[0].id, qualified);
  assert.equal(calls.registered[0].colors["--accent"], "#ff9900");
  gated.theme.apply("compact");
  assert.deepEqual(calls.applied, [qualified]);
  dispose();
  assert.equal(calls.disposed, 1);
});

test("theme reads keep the styles grant separate from theme writes", () => {
  const { api } = fakeApi();
  const id = owner();
  const readOnly = gateExtensionApi(api, new Set(["styles"]), id);
  assert.equal(typeof readOnly.theme.tokens, "function");
  assert.throws(
    () => readOnly.theme.register({ id: "compact", name: "Compact" }),
    (error) => error?.code === "capabilityDenied" && error?.capability === "ui.theme",
  );
  assert.throws(
    () => readOnly.theme.apply("dark"),
    (error) => error?.code === "capabilityDenied" && error?.capability === "ui.theme",
  );
  const themeOnly = gateExtensionApi(api, new Set(["ui.theme"]), `${id}-read`);
  assert.throws(
    () => themeOnly.theme.tokens(),
    (error) => error?.code === "capabilityDenied" && error?.capability === "styles",
  );
  assert.throws(
    () => themeOnly.theme.register({ id: "extension.reserved", name: "Bad" }),
    (error) => error?.code === "invalid_request",
  );
});
