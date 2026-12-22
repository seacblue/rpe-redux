/** Timeline grid colors follow an independent preset, not the interface theme. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  RPE_CLASSIC_TIMELINE_GRID_COLORS,
  TIMELINE_GRID_COLORS,
  normalizeTimelineGridColorPreset,
  timelineGridPresetColor,
  timelineGridPresetUsesUniformSubdivisionAlpha,
} from "../../../core/settings/timelineGridColors.ts";
import { gridStrokeColor } from "../../../frontend/screens/editor/workspace/timeline/drawing/gridDrawing.ts";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

test("classic and RPE Classic presets define independent palette values", () => {
  for (const [denominator, color] of TIMELINE_GRID_COLORS) {
    assert.equal(timelineGridPresetColor("classic", denominator), color);
    assert.equal(
      timelineGridPresetColor("rpe-classic", denominator),
      denominator === "1" ? "#c80000" : "#00c800",
    );
    if (denominator !== "1") {
      assert.equal(RPE_CLASSIC_TIMELINE_GRID_COLORS[denominator], "#00c800");
    }
  }
  assert.equal(normalizeTimelineGridColorPreset("rpe-classic"), "rpe-classic");
  assert.equal(normalizeTimelineGridColorPreset("stale"), "classic");
  assert.equal(timelineGridPresetUsesUniformSubdivisionAlpha("classic"), false);
  assert.equal(timelineGridPresetUsesUniformSubdivisionAlpha("rpe-classic"), true);
});

test("preset colors feed every timeline grid role and RPE Classic keeps one green alpha", () => {
  const palette = {
    gridMajor: "#unused",
    gridMinor: "#unused",
    gridSubdivisions: Array.from({ length: 11 }, () => "#unused"),
  };
  const fallback = [palette.gridMajor, ...palette.gridSubdivisions, palette.gridMinor];
  const rpe = TIMELINE_GRID_COLORS.map(([denominator]) =>
    timelineGridPresetColor("rpe-classic", denominator),
  );
  assert.equal(gridStrokeColor(palette, 0, 4, rpe, fallback), "#c80000");
  for (const tick of [1, 2, 3]) {
    assert.equal(gridStrokeColor(palette, tick, 4, rpe, fallback), "#00c800");
  }
  const drawing = read("frontend/screens/editor/workspace/timeline/drawing/gridDrawing.ts");
  const uniformSites = drawing.match(/uniformSubdivisionAlpha[\s\S]{0,120}\? 0\.6/g) ?? [];
  assert.equal(uniformSites.length, 2);
  assert.match(
    read("frontend/screens/editor/workspace/timeline/drawing/timelineAppearance.ts"),
    /uniformSubdivisionAlpha = false/u,
  );
  assert.match(
    read("frontend/screens/editor/workspace/timeline/drawing/timelineAppearance.ts"),
    /this\.uniformSubdivisionAlpha = config\.uniformSubdivisionAlpha;/u,
  );
});

test("grid settings expose the preset above color rows and editing is independent of theme", () => {
  const feature = read("core/settings/features/timeline.ts");
  assert.match(feature, /key: "timeline-grid-color-preset"/u);
  assert.match(feature, /control: "select"/u);
  const presetIndex = feature.indexOf("TIMELINE_GRID_COLOR_PRESET,");
  const colorIndex = feature.indexOf("...TIMELINE_SUBDIVISION_COLORS");
  assert.ok(presetIndex >= 0 && colorIndex > presetIndex);
  const settings = read("frontend/screens/settings/editorDisplaySettings.ts");
  assert.match(settings, /storedTimelineGridColorPreset\(\)/u);
  assert.match(settings, /timelineGridPresetDefault\(key, preset\)/u);
  assert.match(settings, /uniformSubdivisionAlpha: timelineGridPresetUsesUniformSubdivisionAlpha/u);
  assert.doesNotMatch(settings, /activeTheme|theme.*[Gg]rid|usesThemeTimelineGridColors/u);
  const control = read("frontend/screens/settings/SettingControl.tsx");
  assert.match(control, /timelineGridPresetDefault\(field\.key, gridPreset\)/u);
  assert.match(control, /field\.key === TIMELINE_GRID_COLOR_PRESET_KEY/u);
  assert.match(control, /resetTimelineGridColorOverrides\(\);/u);
  assert.doesNotMatch(control, /timelineGridThemeDefault|activeTheme/u);
  const runtime = read("frontend/screens/settings/editorRuntime.ts");
  assert.match(runtime, /syncTimelineGridColorPresetOverrides\(\);/u);
});

test("switching the skin never changes the grid color preset", () => {
  const themeControl = read("frontend/screens/settings/appearance/ThemeControl.tsx");
  assert.doesNotMatch(themeControl, /timeline-grid|gridColor|applyTimelineGridColorPreset/u);
  const preset = read("frontend/screens/settings/timelineGridColorPreset.ts");
  assert.match(preset, /function applyTimelineGridColorPreset/u);
  assert.match(
    preset,
    /resetTimelineGridColorOverrides\(\);\s*values\.byId\.setUser\(TIMELINE_GRID_COLOR_PRESET_KEY, preset\);/u,
  );
  assert.match(preset, /previous !== null && previous !== current/u);
});
