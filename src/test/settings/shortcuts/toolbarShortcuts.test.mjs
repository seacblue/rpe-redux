/** Verify toolbar actions with empty defaults remain rebindable commands. */
import assert from "node:assert/strict";
import test from "node:test";
import { SHORTCUT_CATEGORIES } from "../../../core/shortcuts/categories.ts";
import { shortcutRegistry } from "../../../core/shortcuts/registry.ts";
import { registerToolbarShortcuts } from "../../../core/shell/registries/toolbarShortcuts.ts";

test("toolbar actions with no defaults still appear as unbound shortcuts", () => {
  const id = "test.toolbar.noDefaultPitch";
  const dispose = registerToolbarShortcuts([
    {
      kind: "action",
      id,
      order: 0,
      group: "test",
      label: "Test pitch",
      tooltip: "Test pitch",
      icon: "rate",
      toolbar: false,
      shortcuts: [],
      shortcutCategory: SHORTCUT_CATEGORIES.editorPlayback,
      shortcutScope: "workspace",
      run: () => undefined,
    },
  ]);
  try {
    const shortcut = shortcutRegistry.shortcuts().find((entry) => entry.id === id);
    assert.ok(shortcut);
    assert.deepEqual(shortcut.defaults, []);
    assert.deepEqual(shortcut.bindings, []);
  } finally {
    dispose();
  }
});
