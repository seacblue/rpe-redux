/** The shell seams own their gesture, their keys, and their persisted share. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const splitterSource = read("design/components/splitter/Splitter.tsx");
const workbenchSource = read("frontend/app/Workbench.tsx");
const shellSource = read("frontend/app/Shell.tsx");

test("a display scale change reaches the layout without a window resize", () => {
  const hook = read("frontend/app/layout/useLayoutProportions.ts");
  assert.match(hook, /window\.matchMedia\(`\(resolution: \$\{window\.devicePixelRatio\}dppx\)`\)/u);
  assert.match(hook, /media\.addEventListener\("change", onResolutionChange\);/u);
  assert.match(
    hook,
    /style\.setProperty\(\s*`--layout-\$\{id\}-content-scale`,\s*formatScale\(regionScale\(region, Number\(stored\), display, hostContentScale\)\),\s*\);/u,
  );
});

test("the host and the window size feed the published factor", () => {
  const scale = read("frontend/app/layout/layoutScale.ts");
  const hook = read("frontend/app/layout/useLayoutProportions.ts");
  assert.match(scale, /export const LAYOUT_HOST_SCALE = 1\.25;/u);
  assert.match(scale, /export function hostLayoutScale\(\): number \{/u);
  assert.match(scale, /return LAYOUT_HOST_SCALE;/u);
  assert.match(hook, /hostScale: hostLayoutScale\(\),/u);
  assert.match(hook, /viewportScale: viewportLayoutScale\(width, height\),/u);
});

test("the toolbar publishes the progress region content scale", () => {
  assert.match(
    read("frontend/chrome/toolbar/Toolbar.tsx"),
    /useLayoutRegion\("progress", viewport, toolbarSeam\.contentScale\)/u,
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
