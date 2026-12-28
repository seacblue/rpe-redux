/** Inspector scroll regions keep the reader's offset across revision remounts. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

test("inspector scroll regions restore their retained offset before paint", () => {
  const hook = read("frontend/chrome/inspectorPage/useRetainedInspectorScroll.ts");
  assert.match(hook, /export function useRetainedInspectorScroll/u);
  assert.match(hook, /const retained = useRef\(0\);/u);
  assert.match(hook, /element\.addEventListener\("scroll", track, \{ passive: true \}\);/u);
  assert.match(
    hook,
    /if \(Math\.abs\(element\.scrollTop - retained\.current\) > 0\.5\) \{\s*element\.scrollTop = retained\.current;/u,
  );
  assert.match(hook, /retained\.current = element\.scrollTop;\s*\}\);/u);
  const page = read("frontend/chrome/inspectorPage/InspectorPage.tsx");
  assert.match(page, /useRetainedInspectorScroll<HTMLDivElement>\(\)/u);
  assert.match(page, /<div ref=\{scrollRef\} className="inspector-page-scroll">/u);
  const split = read("frontend/chrome/inspectorPage/InspectorPageSplit.tsx");
  assert.match(split, /useRetainedInspectorScroll<HTMLElement>\(\)/u);
  assert.match(split, /<section\s+ref=\{topRef\}/u);
  assert.match(split, /<section\s+ref=\{bottomRef\}/u);
});

test("Segmented measures its first selection synchronously before the first paint", () => {
  const segmented = read("design/components/segmented/Segmented.tsx");
  assert.match(segmented, /const firstMeasure = useRef\(true\);/u);
  assert.match(
    segmented,
    /const readSelected = \(\) => \{\s*const selected = container\.querySelector<HTMLElement>\("\.redux-segmented-option\.is-selected"\);/u,
  );
  assert.match(
    segmented,
    /if \(firstMeasure\.current\) \{\s*const initial = readSelected\(\);\s*if \(initial\) \{\s*firstMeasure\.current = false;\s*setThumb\(initial\);/u,
  );
  assert.match(segmented, /firstMeasure\.current = false;\s*setThumb\(\(previous\) =>/u);
});
