/**
 * Validate the generated UI font manifest and its shipped WOFF2 slices.
 *
 * The generated CSS is a runtime contract: every dynamic slice must declare
 * only the codepoints it owns, stay within the transfer budget, and remain
 * disjoint from the UI subset so a UI glyph never preloads a lazy slice.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const cssPath = join(root, "src", "design", "styles", "uiFontFaces.less");
const fontsPath = join(root, "src", "public", "assets", "fonts");
const slicesPath = join(fontsPath, "ui");
const dynamicLimitBytes = 200 * 1024;
const uiLimitBytes = 256 * 1024;
const facePattern = /@font-face\s*\{([\s\S]*?)\}/gu;
const property = (block, name) =>
  new RegExp(`${name}:\\s*([^;]+);`, "u").exec(block)?.[1].trim() ?? "";
const publicAsset = (source) =>
  join(root, "src", "public", ...source.replace(/^\/+/, "").split("/"));

/** Parse a generated unicode-range descriptor into inclusive numeric ranges. */
function parseRanges(value, source) {
  const ranges = value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const match = /^U\+([0-9A-F]+)(?:-([0-9A-F]+))?$/iu.exec(part);
      assert.ok(match, `${source} has an invalid unicode-range token: ${part}`);
      const start = Number.parseInt(match[1], 16);
      const end = match[2] === undefined ? start : Number.parseInt(match[2], 16);
      assert.ok(start <= end, `${source} has a reversed unicode range: ${part}`);
      return { start, end };
    });
  for (let index = 1; index < ranges.length; index += 1) {
    assert.ok(
      ranges[index - 1].end + 1 < ranges[index].start,
      `${source} has overlapping or uncoalesced ranges`,
    );
  }
  return ranges;
}

/** Return true when two sorted inclusive range lists share a codepoint. */
function intersects(left, right) {
  let rightIndex = 0;
  for (const current of left) {
    while (rightIndex < right.length && right[rightIndex].end < current.start) {
      rightIndex += 1;
    }
    if (rightIndex < right.length && right[rightIndex].start <= current.end) {
      return true;
    }
  }
  return false;
}

const css = readFileSync(cssPath, "utf8");
const faces = [...css.matchAll(facePattern)].map((match) => {
  const block = match[1];
  const source = /url\(["']([^"']+)["']\)/u.exec(block)?.[1] ?? "";
  assert.ok(source, "Every generated font face must have a URL");
  return {
    source,
    ranges: parseRanges(property(block, "unicode-range"), source),
  };
});

const ui = faces.find(({ source }) => source.endsWith("/SourceHanSansCN-UI.woff2"));
assert.ok(ui, "The generated CSS must contain the UI Source Han Sans face");
const dynamic = faces.filter(({ source }) => source.includes("/fonts/ui/"));
assert.ok(dynamic.length > 0, "The generated CSS must contain lazy font slices");

const uiFile = join(fontsPath, basename(ui.source));
assert.ok(
  statSync(uiFile).size <= uiLimitBytes,
  "The UI font exceeds the 256 KiB first-frame budget",
);

const dynamicRanges = [];
for (const slice of dynamic) {
  const file = publicAsset(slice.source);
  const size = statSync(file).size;
  assert.ok(size <= dynamicLimitBytes, `${slice.source} exceeds the 200 KiB lazy-slice budget`);
  assert.ok(slice.ranges.length > 0, `${slice.source} must declare codepoints`);
  assert.equal(intersects(ui.ranges, slice.ranges), false, `${slice.source} overlaps the UI face`);
  dynamicRanges.push(...slice.ranges);
}

dynamicRanges.sort((left, right) => left.start - right.start);
for (let index = 1; index < dynamicRanges.length; index += 1) {
  assert.ok(
    dynamicRanges[index - 1].end < dynamicRanges[index].start,
    "Dynamic font slices overlap each other",
  );
}

const declaredSlices = new Set(dynamic.map(({ source }) => basename(source)));
const shippedSlices = new Set(
  readdirSync(slicesPath).filter((entry) => entry.toLowerCase().endsWith(".woff2")),
);
assert.deepEqual(
  [...shippedSlices].sort(),
  [...declaredSlices].sort(),
  "The generated CSS and shipped lazy-slice files must stay in sync",
);

const dynamicBytes = dynamic.reduce(
  (total, { source }) => total + statSync(publicAsset(source)).size,
  0,
);
console.log(
  `Font slices OK: UI ${(statSync(uiFile).size / 1024).toFixed(1)} KiB + ` +
    `${dynamic.length} lazy slices ${(dynamicBytes / 1048576).toFixed(2)} MiB; ` +
    `max ${(Math.max(...dynamic.map(({ source }) => statSync(publicAsset(source)).size)) / 1024).toFixed(1)} KiB.`,
);
