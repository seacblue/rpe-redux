/** Host-scoped settings rows and pages follow the Tauri host boundary. */
import assert from "node:assert/strict";
import test from "node:test";
import { settingsRegistry } from "../../../core/settings/settings.ts";
import {
  searchSettings,
  settingsFields,
  settingsNavigations,
} from "../../../frontend/screens/settings/settingsCatalog.ts";

/** Run one assertion pass with the Tauri host marker present or absent. */
function withHost(desktop, run) {
  const hadMarker = Object.hasOwn(globalThis, "__TAURI_INTERNALS__");
  const previous = globalThis.__TAURI_INTERNALS__;
  if (desktop) {
    globalThis.__TAURI_INTERNALS__ = {};
  } else {
    delete globalThis.__TAURI_INTERNALS__;
  }
  try {
    return run();
  } finally {
    if (hadMarker) {
      globalThis.__TAURI_INTERNALS__ = previous;
    } else {
      delete globalThis.__TAURI_INTERNALS__;
    }
  }
}

test("both hosts offer the animation duration slider beside the interface theme", () => {
  for (const desktop of [false, true]) {
    withHost(desktop, () => {
      const fields = settingsFields("general.interface");
      const motion = fields.find((field) => field.key === "animation-duration-scale");
      assert.equal(motion?.control, "range");
      assert.equal(motion.default, 1);
      assert.equal(motion.min, 0);
      assert.equal(motion.max, 1.2);
      assert.equal(motion.step, 0.05);
      assert.equal(motion.group, fields.find((field) => field.key === "appearance-skin")?.group);
    });
  }
});

test("built-in window rows are visible only on the desktop host", () => {
  withHost(false, () => {
    const fields = settingsFields("general.interface");
    assert.equal(
      fields.some((field) => field.key === "window-resolution"),
      false,
    );
    assert.equal(
      fields.some((field) => field.key === "window-display-mode"),
      false,
    );
    assert.equal(
      searchSettings("resolution").some((field) => field.key === "window-resolution"),
      false,
    );
    assert.equal(
      searchSettings("fullscreen").some((field) => field.key === "window-display-mode"),
      false,
    );
  });
  withHost(true, () => {
    assert.equal(
      settingsFields("general.interface").some((field) => field.key === "window-resolution"),
      true,
    );
    assert.equal(
      searchSettings("resolution").some((field) => field.key === "window-resolution"),
      true,
    );
  });
});

test("desktop-only settings pages disappear on the web host", () => {
  const desktopOnly = ["files", "general.mcp"];
  withHost(false, () => {
    const keys = settingsNavigations().map((entry) => entry.key);
    for (const key of desktopOnly) {
      assert.equal(keys.includes(key), false, `${key} should be hidden on web`);
    }
    assert.equal(keys.includes("extensions"), true, "extensions should be visible on web");
    assert.equal(keys.includes("general"), true);
    assert.equal(keys.includes("help"), true);
  });
  withHost(true, () => {
    const keys = settingsNavigations().map((entry) => entry.key);
    for (const key of desktopOnly) {
      assert.equal(keys.includes(key), true, `${key} should be visible on desktop`);
    }
  });
});

test("a host-scoped contribution follows the same host boundary", () => {
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const key = `test.hosts.${suffix}`;
  const navigation = `test.hosts.page.${suffix}`;
  const disposeNavigation = settingsRegistry.registerNavigation({
    key: navigation,
    label: "settings.category.help.label",
    hosts: ["desktop"],
  });
  const disposeSetting = settingsRegistry.registerSetting({
    key,
    navigation: "general.interface",
    group: "",
    label: "settings.field.window-resolution.label",
    control: "select",
    default: "auto",
    options: [{ value: "auto", label: "settings.option.window-resolution.auto" }],
    hosts: ["desktop"],
  });
  try {
    withHost(false, () => {
      assert.equal(
        settingsFields("general.interface").some((field) => field.key === key),
        false,
      );
      assert.equal(
        settingsNavigations().some((entry) => entry.key === navigation),
        false,
      );
    });
    withHost(true, () => {
      assert.equal(
        settingsFields("general.interface").some((field) => field.key === key),
        true,
      );
      assert.equal(
        settingsNavigations().some((entry) => entry.key === navigation),
        true,
      );
    });
  } finally {
    disposeSetting();
    disposeNavigation();
  }
});

test("browser development runtime exposes desktop-scoped MCP settings", () => {
  const hadDevRuntime = Object.hasOwn(globalThis, "__REDUX_DEV_RUNTIME__");
  const previousDevRuntime = globalThis.__REDUX_DEV_RUNTIME__;
  globalThis.__REDUX_DEV_RUNTIME__ = {
    ports: { frontendPort: 4173, backendPort: 47821, aiPort: 47822, collabPort: 47830 },
    preferenceToken: null,
    preferenceHeader: "X-Redux-Preference-Token",
    mcpToken: null,
    mcpBridgePath: null,
  };
  try {
    withHost(false, () => {
      assert.equal(
        settingsNavigations().some((entry) => entry.key === "general.mcp"),
        true,
        "MCP settings should be reachable from npm run dev",
      );
      assert.ok(
        settingsFields("general.mcp").some((field) => field.key === "code-execution-enabled"),
        "MCP access switch should be rendered in the browser development loop",
      );
    });
  } finally {
    if (hadDevRuntime) {
      globalThis.__REDUX_DEV_RUNTIME__ = previousDevRuntime;
    } else {
      delete globalThis.__REDUX_DEV_RUNTIME__;
    }
  }
});
