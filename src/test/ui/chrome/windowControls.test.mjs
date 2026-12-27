/** Window caption controls share their size and pointer feedback contract. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "../../../..");
const read = (path) => readFileSync(resolve(root, path), "utf8");
const component = read("src/frontend/chrome/topbar/windowControls/WindowControls.tsx");

test("default and themed caption buttons use the shared window-control class", () => {
  assert.match(component, /className=\{`redux-window-control\$\{urgent/u);
  assert.match(component, /redux-icon-button-native-window-caption redux-window-control/u);
});
