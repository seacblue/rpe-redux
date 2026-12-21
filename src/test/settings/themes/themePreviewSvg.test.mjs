/** Programmatic SVG previews for every theme package, including user packages. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { parseThemePackage } from "../../../core/theme/packages.ts";
import { themePreviewDataUrl, themePreviewSvg } from "../../../core/theme/previewSvg.ts";

const THEME_ROOT = resolve(import.meta.dirname, "../../..", "assets", "themes");

/** Read and parse one bundled theme document. */
function bundledTheme(id) {
  const document = JSON.parse(readFileSync(join(THEME_ROOT, id, "package.json"), "utf8"));
  const parsed = parseThemePackage(document, "builtin");
  assert.ok(parsed);
  return parsed;
}

const dark = bundledTheme("dark");
const rpe = bundledTheme("rpe-classic");

test("every built-in theme gets its own generated preview", () => {
  const darkSvg = themePreviewSvg(dark, dark.colors);
  const rpeSvg = themePreviewSvg(rpe, dark.colors);
  assert.match(darkSvg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/u);
  assert.match(darkSvg, /viewBox="0 0 160 100"/u);
  assert.match(darkSvg, /#a8c7fa/u);
  assert.match(rpeSvg, /#ffe066/u);
  assert.notEqual(darkSvg, rpeSvg);
  assert.match(darkSvg, /rx="7"/u);
  assert.match(rpeSvg, /rx="0"/u);
});

test("a preview encodes to a self-contained image URL", () => {
  const svg = themePreviewSvg(rpe, dark.colors);
  const url = themePreviewDataUrl(rpe, dark.colors);
  assert.match(url, /^data:image\/svg\+xml;charset=utf-8,/u);
  assert.equal(decodeURIComponent(url.split(",", 2)[1]), svg);
});

test("a user package gets raised cards and its pattern without extra assets", () => {
  const parsed = parseThemePackage(
    {
      schemaVersion: 2,
      kind: "theme",
      id: "test.preview",
      name: "Test preview",
      appearance: "dark",
      colors: { "--accent": "#22cc88" },
      chrome: {
        surface: { shape: "round", material: "raised", pattern: "dots" },
      },
    },
    "user",
  );
  assert.ok(parsed);
  const svg = themePreviewSvg(parsed, dark.colors);
  assert.match(svg, /#22cc88/u);
  assert.match(svg, /rx="13"/u);
  assert.match(svg, /filter="url\(#preview-shadow\)"/u);
  assert.match(svg, /url\(#preview-pattern\)/u);
});
