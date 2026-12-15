/** Timeline layouts reserve an external left ruler gutter for beat numbers. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "../../../..");
const timeline = readFileSync(
  resolve(root, "src/frontend/screens/editor/workspace/timeline/surface/timeline.less"),
  "utf8",
);
const layers = readFileSync(
  resolve(root, "src/frontend/screens/editor/workspace/timeline/layers/layers.less"),
  "utf8",
);

/** Return the declaration block for the first matching rule. */
function ruleBlock(source, selectorPattern) {
  const match = source.match(new RegExp(`${selectorPattern}\\s*\\{([\\s\\S]*?)\\n\\}`, "u"));
  assert.ok(match, `missing rule ${selectorPattern}`);
  return match[1];
}

test("split and multi-line timeline grids reserve a ruler track outside their fields", () => {
  const editor = ruleBlock(timeline, "\\.editor");
  assert.match(editor, /--timeline-field-gap: var\([^;]+\);/u);
  assert.match(
    editor,
    /--timeline-ruler-width: clamp\(\s*calc\(2 \* var\(--space-2\)\),\s*1\.6vw,\s*calc\(3 \* var\(--space-2\)\)\s*\);/u,
  );
  const canvases = ruleBlock(timeline, "\\.canvases");
  assert.match(canvases, /grid-template-columns:[\s\S]*?var\(--timeline-ruler-width\)/u);
  assert.match(canvases, /minmax\(0, 1fr\) var\(--timeline-ruler-width\)/u);
  assert.match(canvases, /column-gap: var\(--timeline-field-gap\);/u);

  const multiFill = ruleBlock(timeline, "\\.editor\\.multi-fill \\.canvases");
  assert.match(
    multiFill,
    /var\(--timeline-strip-width, 24px\) var\(--timeline-ruler-width\) minmax\(0, 1fr\)/u,
  );

  const beatRuler = ruleBlock(timeline, "\\.timeline-beat-ruler");
  assert.match(beatRuler, /position:\s*absolute;/u);
  assert.match(beatRuler, /pointer-events:\s*none;/u);
});

test("the split layout moves event chrome and the layer selector to the right of the ruler", () => {
  const events = ruleBlock(timeline, "\n\\.timeline-events");
  assert.match(events, /grid-column:\s*4;/u);
  const layerButtons = ruleBlock(layers, "\\.layer-buttons\\.redux-segmented");
  assert.match(layerButtons, /grid-column:\s*4;/u);
});
