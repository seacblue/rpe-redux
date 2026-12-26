/** Hidden search keywords reach settings rows, shortcuts, and toolbar actions without rendering. */
import assert from "node:assert/strict";
import test from "node:test";
import { CATALOGS } from "../../../i18n/messages/index.ts";
import { getLanguage, setLanguage, tRaw } from "../../../i18n/index.ts";
import { registerEditorShortcuts } from "../../../core/edit/shortcuts/shortcutCatalog.ts";
import { shortcutRegistry } from "../../../core/shortcuts/registry.ts";
import { SHORTCUT_CATEGORIES } from "../../../core/shortcuts/categories.ts";
import { registerToolbarShortcuts } from "../../../core/shell/registries/toolbarShortcuts.ts";
import { searchSettings } from "../../../frontend/screens/settings/settingsCatalog.ts";
import { shortcutMatchesSearch } from "../../../frontend/screens/settings/shortcuts/shortcutSearch.ts";

const titles = {
  text: tRaw,
  english: (key) => CATALOGS.en[key],
};

/**
 * Run one assertion with the interface in the requested language.
 *
 * @param {"en" | "zh"} language Interface language for the assertion.
 * @param {() => void} run Assertion body.
 */
function withLanguage(language, run) {
  const previous = getLanguage();
  setLanguage(language);
  try {
    run();
  } finally {
    setLanguage(previous);
  }
}

test("motion keywords find the duration slider in each language", () => {
  const key = "animation-duration-scale";
  withLanguage("zh", () => {
    assert.ok(searchSettings("减少动画效果").some((field) => field.key === key));
    assert.ok(searchSettings("动效").some((field) => field.key === key));
  });
  withLanguage("en", () => {
    assert.ok(searchSettings("reduce motion").some((field) => field.key === key));
    assert.ok(searchSettings("disable animations").some((field) => field.key === key));
  });
});

test("setting keywords match alternate zoom and stretch terms without appearing in the row", () => {
  const key = "timeline-stretch-bar-enabled";
  withLanguage("zh", () => {
    const definition = searchSettings("时间轴缩放").find((field) => field.key === key);
    assert.ok(definition);
    assert.equal(tRaw(definition.label).includes("缩放"), false);
    assert.equal(tRaw(definition.description).includes("缩放"), false);
    assert.ok(searchSettings("时间轴拉伸").some((field) => field.key === key));
    assert.ok(searchSettings("shijianzhousuofang").some((field) => field.key === key));
  });
  withLanguage("en", () => {
    assert.ok(searchSettings("timeline zoom").some((field) => field.key === key));
    assert.equal(
      searchSettings("时间轴缩放").some((field) => field.key === key),
      false,
    );
  });
});

test("shortcut keywords match alternate names in both languages without changing the title", () => {
  const dispose = registerEditorShortcuts();
  try {
    const view = shortcutRegistry
      .shortcuts()
      .find((entry) => entry.id === "navigation.timeline.zoom.in");
    assert.ok(view);
    assert.equal(view.keywords, "shortcuts.keywords.timelineZoomIn");
    const category = shortcutRegistry.categories().find((entry) => entry.id === view.category);
    assert.ok(category);
    withLanguage("zh", () => {
      assert.equal(tRaw(view.title), "时间轴放大");
      assert.equal(shortcutMatchesSearch(view, category, "时间轴缩放", titles), true);
      assert.equal(shortcutMatchesSearch(view, category, "时间轴拉伸", titles), true);
      assert.equal(shortcutMatchesSearch(view, category, "zoom timeline", titles), true);
    });
    withLanguage("en", () => {
      assert.equal(shortcutMatchesSearch(view, category, "timeline stretch", titles), true);
      assert.equal(shortcutMatchesSearch(view, category, "时间轴缩放", titles), false);
    });
  } finally {
    dispose();
  }
});

test("toolbar shortcuts forward their search-only keywords to the shortcut registry", () => {
  const id = "test.toolbar.searchKeywords";
  const dispose = registerToolbarShortcuts([
    {
      kind: "action",
      id,
      order: 0,
      group: "test",
      label: "shortcuts.editor.showNotes",
      tooltip: "shortcuts.editor.showNotes",
      icon: "layers",
      shortcuts: [{ key: "Y", modifiers: ["CTRL", "SHIFT"] }],
      shortcutCategory: SHORTCUT_CATEGORIES.editorPlayback,
      shortcutScope: "editor",
      shortcutKeywords: "shortcuts.keywords.showNotes",
      run: () => undefined,
    },
  ]);
  try {
    const view = shortcutRegistry.shortcuts().find((entry) => entry.id === id);
    assert.ok(view);
    assert.equal(view.keywords, "shortcuts.keywords.showNotes");
    withLanguage("zh", () => {
      const category = shortcutRegistry.categories().find((entry) => entry.id === view.category);
      assert.ok(category);
      assert.equal(shortcutMatchesSearch(view, category, "音符区", titles), true);
    });
  } finally {
    dispose();
  }
});
