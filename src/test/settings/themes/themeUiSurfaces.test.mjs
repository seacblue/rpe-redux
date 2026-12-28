/** Host surface variants: validated options, capability matrix, and host defaults. */
import assert from "node:assert/strict";
import test from "node:test";
import { parseThemePackage } from "../../../core/theme/packages.ts";
import {
  parseThemeUiSurfaces,
  THEME_UI_SURFACE_CELLS,
  THEME_UI_FRAME_BOUNDS,
  THEME_UI_ITEM_DISPLAYS,
  THEME_UI_SURFACE_DIVIDERS,
  THEME_UI_SURFACE_FIELDS,
  THEME_UI_SURFACE_LABELS,
  THEME_UI_SURFACE_OVERFLOW,
  THEME_UI_SURFACE_REGIONS,
  THEME_UI_SURFACE_TRANSPORT,
} from "../../../core/theme/ui.ts";
import {
  resolveInspectorSurface,
  resolveSidebarSurface,
  resolveToolbarSurface,
  toolbarItemCells,
} from "../../../frontend/platform/themeSurfaces.ts";
import { isShortcutBlockingSurface } from "../../../frontend/platform/shortcuts/focus.ts";

function basePackage(overrides = {}) {
  return {
    schemaVersion: 2,
    kind: "theme",
    id: "test.theme",
    name: "Test theme",
    appearance: "dark",
    colors: { "--accent": "#a8c7fa" },
    ...overrides,
  };
}

function parsed(surfaces) {
  return parseThemePackage(basePackage({ ui: { surfaces } }), "user");
}

test("surface vocabularies are closed and expose the documented values", () => {
  assert.deepEqual([...THEME_UI_SURFACE_REGIONS], ["toolbar", "sidebar", "inspector"]);
  assert.deepEqual([...THEME_UI_SURFACE_LABELS], ["show", "hidden", "tooltip"]);
  assert.deepEqual([...THEME_UI_SURFACE_FIELDS], ["inline", "popover"]);
  assert.deepEqual([...THEME_UI_SURFACE_DIVIDERS], ["horizontal", "vertical"]);
  assert.deepEqual([...THEME_UI_SURFACE_OVERFLOW], ["scroll", "more-menu"]);
  assert.deepEqual([...THEME_UI_SURFACE_TRANSPORT], ["inline", "separate", "detached"]);
  assert.deepEqual([...THEME_UI_SURFACE_CELLS], ["auto", "single"]);
  assert.deepEqual([...THEME_UI_ITEM_DISPLAYS], ["icon", "label", "icon-label", "auto"]);
  assert.deepEqual([...THEME_UI_FRAME_BOUNDS], ["viewport", "workspace"]);
});

test("toolbar left-rail accepts its display and item overrides", () => {
  const theme = parsed({
    toolbar: {
      variant: "left-rail",
      display: {
        labels: "show",
        fields: "popover",
        dividers: "horizontal",
        overflow: "scroll",
        transport: "separate",
        cells: "auto",
      },
      items: {
        "stage.notes": "icon-label",
        "stage.events": "label",
        "stage.preview": "icon",
        "free-camera": "auto",
        "toolbar.extensions": { display: "icon", cells: 1 },
        "toolbar.line": { cells: 2 },
      },
    },
  });
  assert.equal(theme?.ui.surfaces?.toolbar?.variant, "left-rail");
  assert.deepEqual(theme?.ui.surfaces?.toolbar?.display, {
    labels: "show",
    fields: "popover",
    dividers: "horizontal",
    overflow: "scroll",
    transport: "separate",
    cells: "auto",
  });
  assert.deepEqual(theme?.ui.surfaces?.toolbar?.items, {
    "stage.notes": "icon-label",
    "stage.events": "label",
    "stage.preview": "icon",
    "free-camera": "auto",
    "toolbar.extensions": { display: "icon", cells: 1 },
    "toolbar.line": { cells: 2 },
  });
  assert.equal(
    parsed({
      toolbar: {
        variant: "left-rail",
        display: { fields: "inline", transport: "inline", labels: "hidden", cells: "auto" },
      },
    })?.ui.surfaces?.toolbar?.display?.fields,
    "inline",
  );
});

test("toolbar top supports display overrides and item presentation only for its own layout", () => {
  for (const labels of THEME_UI_SURFACE_LABELS) {
    const theme = parsed({
      toolbar: {
        variant: "top",
        display: {
          labels,
          fields: "inline",
          dividers: "vertical",
          overflow: "scroll",
          transport: "inline",
        },
        items: { "stage.notes": "label" },
      },
    });
    assert.equal(theme?.ui.surfaces?.toolbar?.display?.labels, labels);
  }
  for (const surfaces of [
    { toolbar: { variant: "top", display: { fields: "popover" } } },
    { toolbar: { variant: "top", display: { dividers: "horizontal" } } },
    { toolbar: { variant: "top", display: { overflow: "more-menu" } } },
    { toolbar: { variant: "top", display: { transport: "separate" } } },
    { toolbar: { variant: "top", display: { cells: "single" } } },
    { toolbar: { variant: "top", items: { "stage.notes": { cells: 1 } } } },
    { toolbar: { variant: "left-rail", display: { cells: "single", fields: "inline" } } },
    { toolbar: { variant: "left-rail", display: { cells: "single", transport: "inline" } } },
    { toolbar: { variant: "left-rail", display: { cells: "single", transport: "separate" } } },
    { toolbar: { variant: "left-rail", items: { "stage.notes": { cells: 0 } } } },
    { toolbar: { variant: "left-rail", items: { "stage.notes": { cells: 17 } } } },
    { toolbar: { variant: "left-rail", items: { "stage.notes": { cells: 1.5 } } } },
    { toolbar: { variant: "left-rail", items: { "stage.notes": { display: "icon", extra: 1 } } } },
    { toolbar: { variant: "left-rail", items: { "stage.notes": {} } } },
    { toolbar: { variant: "left-rail", display: { dividers: "vertical" } } },
    { toolbar: { variant: "left-rail", display: { overflow: "more-menu" } } },
  ]) {
    assert.equal(parsed(surfaces), null, JSON.stringify(surfaces));
  }
});

test("sidebar top-bar supports label, overflow, and item display options", () => {
  const theme = parsed({
    sidebar: {
      variant: "top-bar",
      display: { labels: "tooltip", dividers: "vertical", overflow: "more-menu" },
      items: { metadata: "icon", timing: "label", lines: "icon-label", assets: "auto" },
    },
  });
  assert.deepEqual(theme?.ui.surfaces?.sidebar?.display, {
    labels: "tooltip",
    dividers: "vertical",
    overflow: "more-menu",
  });
  assert.deepEqual(theme?.ui.surfaces?.sidebar?.items, {
    metadata: "icon",
    timing: "label",
    lines: "icon-label",
    assets: "auto",
  });
  assert.equal(
    parsed({
      sidebar: { display: { labels: "hidden", overflow: "scroll" } },
    })?.ui.surfaces?.sidebar?.display?.overflow,
    "scroll",
  );
  for (const surfaces of [
    { sidebar: { variant: "top-bar", display: { fields: "popover" } } },
    { sidebar: { variant: "top-bar", display: { transport: "separate" } } },
    { sidebar: { variant: "top-bar", display: { dividers: "horizontal" } } },
    { sidebar: { variant: "top-bar", display: { labels: "show" }, items: { metadata: "bad" } } },
  ]) {
    assert.equal(parsed(surfaces), null, JSON.stringify(surfaces));
  }
});

test("sidebar right-rail accepts tooltip or hidden labels and rejects unsupported options", () => {
  const theme = parsed({
    sidebar: {
      variant: "right-rail",
      display: { labels: "hidden", dividers: "horizontal", overflow: "scroll" },
    },
  });
  assert.deepEqual(theme?.ui.surfaces?.sidebar?.display, {
    labels: "hidden",
    dividers: "horizontal",
    overflow: "scroll",
  });
  assert.equal(
    parsed({ sidebar: { variant: "right-rail", display: { labels: "tooltip" } } })?.ui.surfaces
      ?.sidebar?.display?.labels,
    "tooltip",
  );
  for (const surfaces of [
    { sidebar: { variant: "right-rail", display: { labels: "show" } } },
    { sidebar: { variant: "right-rail", display: { fields: "inline" } } },
    { sidebar: { variant: "right-rail", display: { transport: "inline" } } },
    { sidebar: { variant: "right-rail", display: { dividers: "vertical" } } },
    { sidebar: { variant: "right-rail", display: { overflow: "more-menu" } } },
    { sidebar: { variant: "right-rail", items: { metadata: "icon" } } },
  ]) {
    assert.equal(parsed(surfaces), null, JSON.stringify(surfaces));
  }
});

test("inspector floating validates frame options and docked rejects them", () => {
  const floating = parsed({
    inspector: {
      variant: "floating",
      frame: { handle: false, resizable: false, bounds: "workspace" },
    },
  });
  assert.deepEqual(floating?.ui.surfaces?.inspector, {
    variant: "floating",
    frame: { handle: false, resizable: false, bounds: "workspace" },
  });
  assert.deepEqual(
    parsed({
      inspector: {
        variant: "floating",
        frame: { handle: true, resizable: true, bounds: "viewport" },
      },
    })?.ui.surfaces?.inspector?.frame,
    { handle: true, resizable: true, bounds: "viewport" },
  );
  assert.deepEqual(parsed({ inspector: { variant: "docked" } })?.ui.surfaces?.inspector, {
    variant: "docked",
  });
  for (const surfaces of [
    { inspector: { variant: "docked", frame: { handle: true } } },
    { inspector: { variant: "docked", frame: { resizable: false } } },
    { inspector: { variant: "docked", frame: { bounds: "viewport" } } },
    { inspector: { variant: "floating", frame: { bounds: "screen" } } },
    { inspector: { variant: "floating", frame: { handle: "yes" } } },
    { inspector: { variant: "floating", frame: { resizable: 1 } } },
    { inspector: { variant: "floating", frame: { extra: true } } },
    { inspector: { variant: "floating", display: { labels: "show" } } },
    { inspector: { variant: "floating", items: { metadata: "icon" } } },
  ]) {
    assert.equal(parsed(surfaces), null, JSON.stringify(surfaces));
  }
});

test("surface recipes reject unknown regions, fields, values, and unsafe item ids", () => {
  const tooManyItems = Object.fromEntries(
    Array.from({ length: 65 }, (_, index) => [`item-${index}`, "icon"]),
  );
  for (const surfaces of [
    null,
    [],
    "toolbar",
    { hud: { variant: "left-rail" } },
    { toolbar: { variant: "right-rail" } },
    { toolbar: { variant: "top", width: 300 } },
    { toolbar: { variant: "top", display: { labels: "loud" } } },
    { toolbar: { variant: "top", display: { fields: "overlay" } } },
    { toolbar: { variant: "top", display: { dividers: "diagonal" } } },
    { toolbar: { variant: "top", display: { overflow: "wrap" } } },
    { toolbar: { variant: "top", display: { transport: "portal" } } },
    { toolbar: { variant: "top", display: { unknown: "show" } } },
    { toolbar: { variant: "top", display: [] } },
    { toolbar: { variant: "top", items: [] } },
    { toolbar: { variant: "top", items: { "stage.notes": "large" } } },
    { toolbar: { variant: "top", items: { " stage.notes": "icon" } } },
    { toolbar: { variant: "top", items: { ["x".repeat(129)]: "icon" } } },
    { toolbar: { variant: "top", items: { "stage.notes": undefined } } },
    { toolbar: { variant: "top", items: tooManyItems } },
    { sidebar: { variant: "bottom-bar" } },
    { sidebar: { variant: "top-bar", extra: true } },
    { inspector: { variant: "always-on-top" } },
    { inspector: { variant: "floating", frame: [] } },
    { inspector: { variant: "floating", frame: "viewport" } },
  ]) {
    assert.equal(parseThemeUiSurfaces(surfaces), null, JSON.stringify(surfaces));
    assert.equal(parsed(surfaces), null, JSON.stringify(surfaces));
  }
  const protoItem = JSON.parse('{"__proto__":"icon"}');
  assert.equal(parsed({ toolbar: { variant: "top", items: protoItem } }), null);
});

test("absent surface keys keep the authored shell and empty recipes stay harmless", () => {
  assert.deepEqual(parseThemeUiSurfaces(undefined), {});
  assert.deepEqual(parseThemeUiSurfaces({}), {});
  assert.deepEqual(parsed({ toolbar: {}, sidebar: {}, inspector: {} })?.ui.surfaces, {
    toolbar: {},
    sidebar: {},
    inspector: {},
  });
  assert.equal(parsed(undefined)?.ui.surfaces, undefined);
});

test("host resolvers apply authored defaults only to the selected variant", () => {
  assert.deepEqual(resolveToolbarSurface(undefined), {
    variant: "top",
    labels: "authored",
    fields: "inline",
    dividers: "vertical",
    overflow: "scroll",
    transport: "inline",
    cells: "auto",
    items: {},
  });
  const rail = resolveToolbarSurface({ variant: "left-rail" });
  assert.equal(rail.variant, "left-rail");
  assert.equal(rail.labels, "tooltip");
  assert.equal(rail.fields, "popover");
  assert.equal(rail.dividers, "horizontal");
  assert.equal(rail.transport, "detached");
  assert.equal(rail.cells, "single");
  assert.equal(rail.overflow, "scroll");
  assert.deepEqual(
    resolveToolbarSurface({
      variant: "left-rail",
      display: { cells: "auto", transport: "separate" },
      items: { "stage.notes": { display: "label", cells: 3 } },
    }),
    {
      variant: "left-rail",
      labels: "tooltip",
      fields: "popover",
      dividers: "horizontal",
      overflow: "scroll",
      transport: "separate",
      cells: "auto",
      items: { "stage.notes": { display: "label", cells: 3 } },
    },
  );

  const rightRail = resolveSidebarSurface(undefined);
  assert.deepEqual(rightRail, {
    variant: "right-rail",
    labels: "tooltip",
    dividers: "horizontal",
    overflow: "scroll",
    items: {},
  });
  const topBar = resolveSidebarSurface({ variant: "top-bar" });
  assert.equal(topBar.labels, "show");
  assert.equal(topBar.dividers, "vertical");
  assert.equal(topBar.overflow, "more-menu");

  assert.deepEqual(resolveInspectorSurface(undefined), {
    variant: "docked",
    frame: { handle: true, resizable: true, bounds: "viewport" },
  });
  assert.deepEqual(
    resolveInspectorSurface({
      variant: "floating",
      frame: { handle: false, resizable: false, bounds: "workspace" },
    }),
    {
      variant: "floating",
      frame: { handle: false, resizable: false, bounds: "workspace" },
    },
  );
});

test("a focused compact field trigger owns its Enter and Space activation", () => {
  assert.equal(
    isShortcutBlockingSurface({
      closest: (selector) => (selector === "[data-owns-shortcut-keys]" ? {} : null),
    }),
    true,
  );
  assert.equal(isShortcutBlockingSurface({ closest: () => null }), false);
});

test("rail cells default to one and per-entry cells override the surface width", () => {
  const single = resolveToolbarSurface({ variant: "left-rail" });
  assert.equal(toolbarItemCells(single, "toolbar.ratio"), 1);
  assert.equal(toolbarItemCells(single, "not-registered"), 1);
  assert.equal(
    toolbarItemCells(
      resolveToolbarSurface({
        variant: "left-rail",
        items: { "toolbar.ratio": { display: "icon-label", cells: 3 } },
      }),
      "toolbar.ratio",
    ),
    1,
  );
  const wide = resolveToolbarSurface({
    variant: "left-rail",
    display: { cells: "auto" },
    items: { "toolbar.ratio": { display: "icon-label", cells: 3 } },
  });
  assert.equal(wide.cells, "auto");
  assert.equal(toolbarItemCells(wide, "toolbar.ratio"), 3);
  assert.equal(toolbarItemCells(wide, "toolbar.line"), undefined);
  assert.equal(toolbarItemCells(resolveToolbarSurface(undefined), "toolbar.line"), undefined);
});
