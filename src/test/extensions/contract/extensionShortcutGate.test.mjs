/** Verifies shortcut registration and triggering stay inside one Extension owner. */
import assert from "node:assert/strict";
import test from "node:test";
import { shortcuts as shortcutsApi } from "../../../core/api/shortcuts.ts";
import { gateExtensionApi } from "../../../core/extensions/capabilityGate.ts";

/** A facade-shaped object with the handles the capability gate assembles. */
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
    shortcuts: shortcutsApi,
    diagnostics: {},
    hitTest: {},
    preview: {},
    layout: {},
    help: {},
    extensions: {},
  };
}

test("an Extension can trigger its registered shortcut but not another owner", () => {
  const owner = `shortcut-owner-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const gated = gateExtensionApi(fakeApi(), new Set(["shortcuts"]), owner);
  const category = gated.shortcuts.registerCategory({
    id: "commands",
    title: "Commands",
    order: 900,
  });
  const inputs = [];
  const dispose = gated.shortcuts.registerShortcut({
    id: "ping",
    category: category.id,
    title: "Ping",
    defaults: [{ key: "P" }],
    scope: "app",
    run: (input) => inputs.push(input),
  });

  try {
    assert.equal(gated.shortcuts.trigger("ping", { source: "self" }), true);
    assert.equal(gated.shortcuts.trigger(`extension.${owner}.ping`, { source: "full-id" }), true);
    assert.deepEqual(inputs, [{ source: "self" }, { source: "full-id" }]);

    assert.throws(
      () => gated.shortcuts.trigger("extension.other-owner.ping"),
      (error) => error?.code === "capabilityDenied",
    );
    assert.throws(
      () => gated.shortcuts.trigger("missing"),
      (error) => error?.code === "capabilityDenied",
    );
    assert.deepEqual(inputs, [{ source: "self" }, { source: "full-id" }]);

    dispose();
    assert.throws(
      () => gated.shortcuts.trigger("ping"),
      (error) => error?.code === "capabilityDenied",
      "a disposed shortcut remained triggerable",
    );
  } finally {
    dispose();
    category.dispose();
  }
});
