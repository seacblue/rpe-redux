/** Event and note-editor settings copy after stripping the requested descriptions. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const editing = read("core/settings/features/editingSettings.ts");
const timeline = read("core/settings/features/timeline.ts");
const editingFeatures = read("core/settings/features/editingFeatures.ts");
const zh = read("i18n/messages/zh/settings.ts");
const en = read("i18n/messages/en/settings.ts");

const row = (source, key) => {
  const start = source.indexOf(`\n    key: "${key}"`);
  assert.ok(start >= 0, key);
  return source.slice(start, source.indexOf("  },", start));
};

test("event sizing rows and multi-line width keep labels without descriptions", () => {
  for (const key of ["event-value-threshold", "event-curve-threshold", "event-curves-enabled"]) {
    const block = row(editing, key);
    assert.ok(block.includes(`label: "settings.field.${key}.label"`), key);
    assert.ok(!block.includes(`description:`), key);
  }
  const multiLine = row(timeline, "multi-line-window-width");
  assert.match(multiLine, /label: "settings\.field\.multi-line-window-width\.label"/u);
  assert.doesNotMatch(multiLine, /\bdescription:/u);
});

test("note colour and hit-sound toggles no longer pass a description", () => {
  assert.ok(!editingFeatures.includes("settings.field.editing-note-color-enabled.description"));
  assert.ok(!editingFeatures.includes("settings.field.editing-note-hitsound-enabled.description"));
  assert.ok(editingFeatures.includes("settings.field.editing-note-color-enabled.label"));
  assert.ok(editingFeatures.includes("settings.field.editing-note-hitsound-enabled.label"));
});

test("event cut density keeps only the sentence before the semicolon", () => {
  assert.match(
    zh,
    /"settings\.field\.event-cut-density\.description":\s*"切割事件时按当前横线数乘以该倍数。"/u,
  );
  assert.match(
    en,
    /"settings\.field\.event-cut-density\.description":\s*"Multiplies the current beat-line count when cutting events\."/u,
  );
  assert.ok(!zh.includes("数值越大切得越细"));
  assert.ok(!en.includes("higher values cut more finely"));
});
