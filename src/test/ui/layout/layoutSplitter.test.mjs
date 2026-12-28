/** The shell seams own their gesture, their keys, and their persisted share. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const splitterSource = read("design/components/splitter/Splitter.tsx");
const workbenchSource = read("frontend/app/Workbench.tsx");
const shellSource = read("frontend/app/Shell.tsx");

test("the viewport feeds the layout without any hidden display factor", () => {
  const hook = read("frontend/app/layout/useLayoutProportions.ts");
  const tokens = read("design/styles/tokens.less");
  assert.match(hook, /window\.addEventListener\("resize", listener\);/u);
  assert.match(
    hook,
    /style\.setProperty\(\s*`--layout-\$\{id\}-content-scale`,\s*formatScale\(regionScale\(region, Number\(stored\), viewport\)\),\s*\);/u,
  );
  assert.doesNotMatch(hook, /devicePixelRatio|hostLayoutScale|viewportLayoutScale/u);
  assert.doesNotMatch(tokens, /--layout-display-scale|--layout-density/u);
});

test("the toolbar and the progress card read their own stored scales", () => {
  const toolbar = read("frontend/chrome/toolbar/Toolbar.tsx");
  const hook = read("frontend/app/layout/useLayoutProportions.ts");
  assert.match(toolbar, /useLayoutRegion\("progress", viewport\)/u);
  assert.doesNotMatch(toolbar, /hostContentScale|toolbarSeam/u);
  assert.match(
    hook,
    /export function useLayoutRegion\(\s*id: LayoutRegionId,\s*viewport: LayoutViewport,\s*\): LayoutRegionController/u,
  );
});

test("the shell places one seam per region", () => {
  for (const name of ["toolbar", "statusbar"]) {
    assert.match(shellSource, new RegExp(`className="layout-splitter--${name}"`, "u"), name);
  }
  for (const name of ["inspector", "sidebar"]) {
    assert.match(workbenchSource, new RegExp(`className="layout-splitter--${name}"`, "u"), name);
  }
  assert.match(
    shellSource,
    /className="layout-splitter--statusbar"[\s\S]*?onChange=\{statusbarSeam\.setPixels\}\s+invert/u,
  );
});

test("a seam hands its keys to the shared claim instead of matching them itself", () => {
  assert.match(
    splitterSource,
    /import \{ registerKeyClaim \} from "\.\.\/\.\.\/\.\.\/frontend\/platform\/shortcuts\/keyClaims\.ts";/u,
  );
  assert.match(splitterSource, /return registerKeyClaim\(\(event, context\) => \{/u);
  assert.match(splitterSource, /if \(document\.activeElement !== seamRef\.current\) \{/u);
  assert.doesNotMatch(splitterSource, /onKeyDown=\{/u);
  assert.match(splitterSource, /role="separator"/u);
  assert.match(splitterSource, /aria-valuenow=\{Math\.round\(value\)\}/u);
  assert.match(splitterSource, /aria-valuemin=\{Math\.round\(min\)\}/u);
  assert.match(splitterSource, /tabIndex=\{0\}/u);
});

test("a seam resizes by drag, by key, and by double click", () => {
  assert.match(splitterSource, /setPointerCapture\(event\.pointerId\)/u);
  assert.match(splitterSource, /onDoubleClick=\{\(\) => onChange\(defaultValue\)\}/u);
  assert.match(splitterSource, /const KEY_STEP = 4;/u);
  assert.match(splitterSource, /const KEY_STEP_LARGE = 16;/u);
  assert.match(splitterSource, /event\.shiftKey/u);
  assert.match(
    splitterSource,
    /onChange\(clamp\(current\.value \+ travel \* \(invert \? -1 : 1\)\)\)/u,
  );
});
