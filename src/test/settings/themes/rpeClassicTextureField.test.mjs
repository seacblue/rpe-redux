/** Texture selector trigger consumes the shared field tokens like native selects. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const css = readFileSync(
  new URL("frontend/screens/global/sections/lines/linePanel.less", root),
  "utf8",
);
const block = (selector) => {
  const start = css.indexOf(selector);
  assert.ok(start >= 0, `missing ${selector}`);
  const open = css.indexOf("{", start);
  const close = css.indexOf("}", open);
  return css.slice(open + 1, close);
};

test("the line texture trigger follows themed field tokens", () => {
  const trigger = block(".line-texture-trigger {");
  assert.match(trigger, /border:\s*1px solid var\(--field-border\)/u);
  assert.match(trigger, /background:\s*var\(--field-surface\)/u);
  assert.match(trigger, /color:\s*var\(--field-ink\)/u);
  assert.match(trigger, /--icon-color:\s*var\(--field-ink\)/u);
  assert.doesNotMatch(trigger, /--input-surface|--edge-control|--foreground\b/u);
  assert.match(
    css,
    /\.line-texture-trigger:hover\s*\{[^}]*border-color:\s*var\(--field-border-hover\);/u,
  );
  assert.match(
    css,
    /\.line-texture-trigger:focus-visible,\s*\.line-texture-trigger\[aria-expanded="true"\]\s*\{[^}]*border-color:\s*var\(--field-border-focus\);/u,
  );
  const active = block(".line-texture-trigger:active {");
  assert.match(active, /background:\s*var\(--field-surface\)/u);
  assert.match(active, /color:\s*var\(--field-ink\)/u);
  const caret = block(".line-texture-caret {");
  assert.doesNotMatch(caret, /--foreground-muted/u);
  assert.match(caret, /var\(--field-ink\) 46%/u);
  const thumb = block(".line-texture-thumb {");
  assert.match(thumb, /var\(--field-surface\)/u);
  assert.match(thumb, /color:\s*var\(--field-ink\)/u);
});
