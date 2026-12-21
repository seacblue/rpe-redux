/** RPE Classic's timeline beat grid follows its red/green palette unless the user overrides a row. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  TIMELINE_GRID_COLORS,
  timelineGridColorKey,
} from "../../../core/settings/timelineGridColors.ts";
import { gridStrokeColor } from "../../../frontend/screens/editor/workspace/timeline/drawing/gridDrawing.ts";
import {
  isTimelineGridColorKey,
  timelineGridThemeDefault,
  usesThemeTimelineGridColors,
} from "../../../frontend/screens/settings/timelineGridColorDefaults.ts";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

test("RPE Classic maps full beats to red and every other grid row to green", () => {
  for (const [denominator] of TIMELINE_GRID_COLORS) {
    const key = timelineGridColorKey(denominator);
    assert.equal(isTimelineGridColorKey(key), true);
    assert.equal(usesThemeTimelineGridColors(key, "rpe-classic"), true);
    assert.equal(
      timelineGridThemeDefault(key, "rpe-classic"),
      denominator === "1" ? "#c80000" : "#00c800",
      denominator,
    );
  }
  assert.equal(usesThemeTimelineGridColors("timeline-grid-color-1", "dark"), false);
  assert.equal(timelineGridThemeDefault("timeline-grid-color-1", "dark"), undefined);
  assert.equal(timelineGridThemeDefault("timeline-playhead-color", "rpe-classic"), undefined);
});

test("blank themed grid rows fall back to the canvas palette while overrides win", () => {
  const palette = {
    gridMajor: "#c80000",
    gridMinor: "#00c800",
    gridSubdivisions: Array.from({ length: 11 }, () => "#00c800"),
  };
  const fallback = [palette.gridMajor, ...palette.gridSubdivisions, palette.gridMinor];
  const themed = Array.from({ length: 9 }, () => "");
  assert.equal(gridStrokeColor(palette, 0, 4, themed, fallback), "#c80000");
  assert.equal(gridStrokeColor(palette, 1, 4, themed, fallback), "#00c800");
  assert.equal(gridStrokeColor(palette, 2, 4, themed, fallback), "#00c800");
  const overridden = [...themed];
  overridden[0] = "#123456";
  assert.equal(gridStrokeColor(palette, 0, 4, overridden, fallback), "#123456");
});

test("theme-aware defaults reach editor drawing, controls, and reset provenance", () => {
  const editor = read("frontend/screens/settings/editorDisplaySettings.ts");
  assert.match(editor, /values\.byId\.isModified\(key\)/u);
  assert.match(editor, /usesThemeTimelineGridColors\(key\)/u);
  assert.match(editor, /contributedTimelineGridColor\(timelineGridColorKey\(denominator\)\)/u);
  const control = read("frontend/screens/settings/SettingControl.tsx");
  assert.match(control, /timelineGridThemeDefault\(field\.key, theme\)/u);
  assert.match(control, /themeDefault !== undefined && !modified/u);
  const reset = read("frontend/screens/settings/SettingReset.tsx");
  assert.match(reset, /themeDefault !== undefined[\s\S]*?modified/u);
  const drawing = read("frontend/screens/editor/workspace/timeline/drawing/gridDrawing.ts");
  assert.match(drawing, /subdivisionColors\[index\] \|\| fallbackColors\[index\]/u);
});
