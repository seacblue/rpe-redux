/** Panel percentages paint authored CSS pixels with one explicit range everywhere. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_LAYOUT_SCALE,
  LAYOUT_REGIONS,
  MAX_LAYOUT_SCALE,
  MIN_LAYOUT_SCALE,
  formatScale,
  regionBounds,
  regionPixels,
  regionScale,
  scaleForPixels,
} from "../../../core/shell/layoutProportions.ts";
import { automaticWindowSize } from "../../../frontend/platform/desktop/windowDisplay.ts";
import { settingsRegistry } from "../../../core/settings/settings.ts";
import "../../../core/settings/features/layout.ts";

const desktop = { width: 1440, height: 900 };
const wide = { width: 2560, height: 1440 };
const narrow = { width: 600, height: 700 };

test("all regions share 25–200 percent with a 100 percent default", () => {
  assert.equal(MIN_LAYOUT_SCALE, 0.25);
  assert.equal(MAX_LAYOUT_SCALE, 2);
  assert.equal(DEFAULT_LAYOUT_SCALE, 1);
  for (const region of Object.values(LAYOUT_REGIONS)) {
    assert.equal(region.defaultScale, DEFAULT_LAYOUT_SCALE, region.key);
    assert.equal(region.minScale, MIN_LAYOUT_SCALE, region.key);
    assert.equal(region.maxScale, MAX_LAYOUT_SCALE, region.key);
    assert.equal(regionPixels(region, region.defaultScale, wide), region.basePixels, region.key);
    assert.equal(regionScale(region, region.defaultScale, wide), 1, region.key);
  }
});

test("100 percent paints the authored baseline without growing on a 2K window", () => {
  const authored = {
    toolbar: 96,
    statusbar: 36,
    inspector: 400,
    sidebar: 56,
    progress: 480,
  };
  // The old 2K default painted base × 1.25 host × 1.6 window × 0.8 stored.
  const previousWideDefault = {
    toolbar: 153.6,
    statusbar: 57.6,
    inspector: 640,
    sidebar: 89.6,
    progress: 768,
  };
  for (const [id, region] of Object.entries(LAYOUT_REGIONS)) {
    const pixels = regionPixels(region, DEFAULT_LAYOUT_SCALE, wide);
    assert.equal(pixels, authored[id], id);
    assert.ok(pixels < previousWideDefault[id], `${id} is smaller than the old 2K default`);
    assert.equal(regionPixels(region, DEFAULT_LAYOUT_SCALE, desktop), authored[id], id);
    assert.equal(
      regionPixels(region, DEFAULT_LAYOUT_SCALE, { width: 1280, height: 720 }),
      authored[id],
      `${id} does not follow the window size`,
    );
  }
});

test("25 percent reaches the authored quarter without a hidden floor", () => {
  const quarter = {
    toolbar: 24,
    statusbar: 9,
    inspector: 100,
    sidebar: 14,
    progress: 120,
  };
  for (const [id, region] of Object.entries(LAYOUT_REGIONS)) {
    assert.equal(regionPixels(region, MIN_LAYOUT_SCALE, wide), quarter[id], id);
    assert.equal(regionScale(region, MIN_LAYOUT_SCALE, wide), 0.25, id);
  }
  // A stored value below the former 0.8 readability floor now paints its actual
  // percentage instead of being lifted back to the default.
  assert.equal(regionPixels(LAYOUT_REGIONS.toolbar, 0.3, wide), 28.8);
  assert.equal(regionScale(LAYOUT_REGIONS.toolbar, 0.3, wide), 0.3);
});

test("the shared percentage range reaches 25 and 200 percent on every region", () => {
  for (const region of Object.values(LAYOUT_REGIONS)) {
    assert.equal(
      regionPixels(region, region.maxScale, wide),
      Number((region.basePixels * 2).toFixed(2)),
      region.key,
    );
    assert.equal(
      regionPixels(region, 10, wide),
      regionPixels(region, region.maxScale, wide),
      region.key,
    );
    assert.equal(
      regionPixels(region, 0.01, wide),
      regionPixels(region, region.minScale, wide),
      region.key,
    );
  }
});

test("an unreadable scale falls back to the 100 percent default", () => {
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, 0, -2]) {
    assert.equal(
      regionPixels(LAYOUT_REGIONS.toolbar, value, wide),
      LAYOUT_REGIONS.toolbar.basePixels,
      String(value),
    );
  }
});

test("a wide inspector never takes more than 57% of a narrow window", () => {
  assert.deepEqual(regionBounds(LAYOUT_REGIONS.inspector, narrow), { min: 100, max: 342 });
  // The box stops at the ceiling and the contents scale down with it, so nothing
  // spills out of the panel.
  assert.equal(regionPixels(LAYOUT_REGIONS.inspector, 2, narrow), 342);
  assert.equal(regionScale(LAYOUT_REGIONS.inspector, 2, narrow), 0.855);
  // The viewport ceiling does not create a higher minimum.
  assert.equal(regionPixels(LAYOUT_REGIONS.inspector, 0.25, narrow), 100);
});

test("a drag at the viewport ceiling stores the visible ratio instead of a floor", () => {
  const atCeiling = scaleForPixels(LAYOUT_REGIONS.inspector, 4000, narrow);
  assert.equal(formatScale(atCeiling), "0.855");
  assert.equal(regionPixels(LAYOUT_REGIONS.inspector, atCeiling, narrow), 342);
  assert.equal(regionScale(LAYOUT_REGIONS.inspector, atCeiling, narrow), 0.855);
  // A profile stored at the control's maximum paints the same box and the same
  // content factor, so dragging past the ceiling cannot reflow the inspector.
  assert.equal(regionPixels(LAYOUT_REGIONS.inspector, 2, narrow), 342);
  assert.equal(regionScale(LAYOUT_REGIONS.inspector, 2, narrow), 0.855);
});

test("a dragged pixel size round-trips into its percentage at any window size", () => {
  for (const viewport of [desktop, wide]) {
    const scale = scaleForPixels(LAYOUT_REGIONS.inspector, 500, viewport);
    assert.equal(formatScale(scale), "1.25");
    assert.equal(regionPixels(LAYOUT_REGIONS.inspector, scale, viewport), 500);
  }
});

test("a dragged size stays inside the shared percentage range", () => {
  assert.equal(scaleForPixels(LAYOUT_REGIONS.inspector, 1, wide), MIN_LAYOUT_SCALE);
  assert.equal(scaleForPixels(LAYOUT_REGIONS.inspector, 4000, wide), MAX_LAYOUT_SCALE);
  assert.equal(scaleForPixels(LAYOUT_REGIONS.inspector, 100, narrow), MIN_LAYOUT_SCALE);
});

test("the progress card shrinks its box and contents together with no content floor", () => {
  assert.deepEqual(regionBounds(LAYOUT_REGIONS.progress, wide), { min: 120, max: 960 });
  assert.deepEqual(regionBounds(LAYOUT_REGIONS.progress, desktop), { min: 120, max: 720 });
  assert.equal(regionPixels(LAYOUT_REGIONS.progress, 0.25, wide), 120);
  assert.equal(regionScale(LAYOUT_REGIONS.progress, 0.25, wide), 0.25);
  assert.equal(formatScale(scaleForPixels(LAYOUT_REGIONS.progress, 100, wide)), "0.25");
});

test("stored scales keep a short decimal form", () => {
  assert.equal(formatScale(1), "1");
  assert.equal(formatScale(1.25), "1.25");
  assert.equal(formatScale(1.234567), "1.2346");
});

test("each region is one registered percentage range row", () => {
  for (const region of Object.values(LAYOUT_REGIONS)) {
    const definition = settingsRegistry.definition(region.key);
    assert.ok(definition, region.key);
    assert.equal(definition.control, "range");
    assert.equal(definition.default, region.defaultScale);
    assert.equal(definition.min, region.minScale);
    assert.equal(definition.max, region.maxScale);
    assert.equal(definition.step, 0.01, `${region.key} steps one percentage point`);
    assert.equal(definition.percentage, true, `${region.key} shows a percent readout`);
    assert.equal("unit" in definition ? definition.unit : undefined, undefined, region.key);
    // The native range snaps a value off its step grid, so the 100% default must
    // be one of the stops the slider can actually paint.
    const stops = (definition.default - definition.min) / definition.step;
    assert.ok(
      Math.abs(stops - Math.round(stops)) < 1e-9,
      `${region.key} default lands on the slider grid`,
    );
  }
});

test("every row rejects values outside the shared 25–200 percent range", () => {
  for (const region of Object.values(LAYOUT_REGIONS)) {
    const definition = settingsRegistry.definition(region.key);
    assert.ok(definition, region.key);
    assert.equal(definition.min, 0.25);
    assert.equal(definition.max, 2);
  }
});

test("an automatic window keeps 70% of the display on its longest fitting axis", () => {
  assert.deepEqual(automaticWindowSize({ width: 1920, height: 1040, scaleFactor: 1 }), {
    width: 1294,
    height: 728,
  });
  assert.deepEqual(automaticWindowSize({ width: 3840, height: 2160, scaleFactor: 1 }), {
    width: 2688,
    height: 1512,
  });
});

test("an automatic window converts the work area through the display scale", () => {
  assert.deepEqual(automaticWindowSize({ width: 2560, height: 1400, scaleFactor: 1.5 }), {
    width: 1161,
    height: 680,
  });
  assert.deepEqual(
    automaticWindowSize({ width: 1920, height: 1040, scaleFactor: 0 }),
    automaticWindowSize({ width: 1920, height: 1040, scaleFactor: 1 }),
  );
});

test("the launch size never drops below the window minimum", () => {
  assert.deepEqual(automaticWindowSize({ width: 1366, height: 728, scaleFactor: 1 }), {
    width: 1000,
    height: 680,
  });
});
