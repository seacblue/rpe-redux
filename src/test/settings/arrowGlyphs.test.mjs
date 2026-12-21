/** Navigation-path arrows use the plain `>` character across visible copy. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const arrowGlyphs = /[→›➜⇒▸❯»]/u;

test("the appearance hint and user-facing settings paths use a plain > arrow", () => {
  const zh = read("i18n/messages/zh/workspace.ts");
  assert.match(zh, /"onboarding\.theme\.description": "以后可以在设置 > 外观中随时更换。"/u);
  for (const path of [
    "i18n/messages/zh/workspace.ts",
    "i18n/messages/en/workspace.ts",
    "i18n/messages/zh/chrome.ts",
    "i18n/messages/en/chrome.ts",
    "i18n/messages/zh/editorPanels.ts",
    "i18n/messages/en/editorPanels.ts",
    "i18n/messages/zh/scriptWorkbench.ts",
    "i18n/messages/en/scriptWorkbench.ts",
  ]) {
    assert.doesNotMatch(read(path), arrowGlyphs, path);
  }
});

test("settings breadcrumbs and debug range labels use the plain > arrow", () => {
  const settings = read("frontend/screens/settings/SettingsWindow.tsx");
  assert.ok(!arrowGlyphs.test(settings));
  assert.match(settings, /&gt;\s*<\/span>/u);
  assert.match(settings, /<span aria-hidden="true"> &gt; <\/span>/u);
  assert.doesNotMatch(
    read("frontend/screens/editor/workspace/preview/debug/PreviewNoteBorders.tsx"),
    arrowGlyphs,
  );
  assert.doesNotMatch(read("backend/internal/mcp/mcp.go"), arrowGlyphs);
});
