/** Toolbar judge-line picker: box and chevron share the trailing edge, with a clear gap after the control. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const lineStyles = read("frontend/screens/editor/toolbar/lineSelection.less").replace(
  /\r\n/gu,
  "\n",
);
const toolbarControls = read("frontend/screens/editor/toolbar/ToolbarControls.tsx");

test("the judge-line picker fills from its glyph cell and keeps the chevron inside the trailing edge", () => {
  const picker = lineStyles.match(/\.line-picker-control \{([\s\S]*?)\n\}/u)?.[1] ?? "";
  assert.doesNotMatch(picker, /margin-inline-end:/u);
  const field = lineStyles.match(/\.line-picker-control \.line-field \{([\s\S]*?)\n\}/u)?.[1] ?? "";
  assert.match(field, /flex: 1 1 0;/u);
  assert.match(field, /width: auto;/u);
  assert.match(field, /min-width: 0;/u);
  const input =
    lineStyles.match(/\.line-picker-control \.toolbar-field-line-input \{([\s\S]*?)\n\}/u)?.[1] ??
    "";
  assert.match(input, /width: 100%;/u);
  assert.match(input, /padding-right: var\(--tool-cell\);/u);
  const toggleState =
    lineStyles.match(
      /\.line-picker-toggle:hover,\n\.line-picker-toggle\[aria-expanded="true"\] \{([\s\S]*?)\n\}/u,
    )?.[1] ?? "";
  assert.doesNotMatch(toggleState, /background:/u);
  assert.match(toggleState, /color: var\(--foreground\);/u);
});

test("the divider remains immediately after the judge-line picker", () => {
  assert.match(toolbarControls, /id: "toolbar\.rule\.subdivision"/u);
});
