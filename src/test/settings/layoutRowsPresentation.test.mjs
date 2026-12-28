/** Layout size rows expose labels and controls without explanatory copy. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(
  new URL("../../core/settings/features/layout.ts", import.meta.url),
  "utf8",
);
const keys = [
  "layout-sidebar-hidden",
  "layout-toolbar-scale",
  "layout-statusbar-scale",
  "layout-inspector-scale",
  "layout-sidebar-scale",
  "layout-progress-scale",
];

test("the interface layout rows keep labels but no descriptions", () => {
  for (const key of keys) {
    assert.ok(source.includes(`label: "settings.field.${key}.label"`), key);
    assert.ok(!source.includes(`description: "settings.field.${key}.description"`), key);
  }
  assert.doesNotMatch(source, /\bdescription:/u);
});
