/** Window caption controls share their size and pointer feedback contract. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "../../../..");
const read = (path) => readFileSync(resolve(root, path), "utf8");
const component = read("src/frontend/chrome/topbar/windowControls/WindowControls.tsx");
const styles = read("src/frontend/chrome/topbar/windowControls/windowControls.less");
const iconButton = read("src/design/components/button/iconButton.less");

test("default and themed caption buttons use the shared window-control class", () => {
  assert.match(component, /className=\{`redux-window-control\$\{urgent/u);
  assert.match(component, /redux-icon-button-native-window-caption redux-window-control/u);
});

test("all caption buttons keep the Windows caption cell and ordinary hover surface", () => {
  assert.doesNotMatch(styles, /\.redux-app-root\s+\.redux-window-controls/u);
  const control = styles.match(/\.redux-window-control \{([\s\S]*?)\n\}/u);
  assert.ok(control, "shared window-control rule is missing");
  assert.match(control[1], /width:\s*var\(--window-control-width,\s*46px\)/u);
  assert.match(control[1], /min-width:\s*var\(--window-control-width,\s*46px\)/u);
  assert.match(
    styles,
    /\.redux-window-controls button:hover:not\(:disabled\)\s*\{[\s\S]*?background:\s*var\(--surface-hover\)/u,
  );
  assert.match(
    iconButton,
    /redux-icon-button-native-window-caption[\s\S]*?var\(--window-control-width,\s*46px\)/u,
  );
});
