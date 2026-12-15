/** The multi-edit history pager and commit action stay in one bottom-docked backdrop bar. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const styles = read("frontend/screens/editor/inspector/multiEdit/multiEdit.less");
const formSource = read("frontend/screens/editor/inspector/multiEdit/MultiEditForm.tsx");
const cloneSource = read("frontend/screens/editor/inspector/multiEdit/EventCloneForm.tsx");
const paneSource = read("frontend/screens/editor/inspector/multiEdit/MultiEditPane.tsx");
const inspectorSource = read("frontend/screens/editor/inspector/multiEdit/MultiEditInspector.tsx");
const backdropSource = read("frontend/app/CoverBackdrop.tsx");

test("multi-edit history and commit actions share one bottom-docked bar", () => {
  const dock = styles.match(/\.batch-dock \{([\s\S]*?)\}/u);
  assert.ok(dock);
  assert.match(dock[1], /position: sticky;/u);
  assert.match(dock[1], /bottom: 0;/u);
  assert.match(dock[1], /display: flex;/u);
  assert.match(dock[1], /justify-content: space-between;/u);
  assert.match(dock[1], /border-top: 1px solid var\(--edge-divider\);/u);
  assert.match(dock[1], /background: var\(--surface\);/u);
  assert.match(
    dock[1],
    /margin: auto calc\(-1 \* var\(--inspector-gutter\)\) calc\(-1 \* var\(--inspector-gutter\)\);/u,
  );
  assert.match(
    styles,
    /\.batch-dock \.batch-apply \{[\s\S]*?margin: 0 0 0 auto;/u,
    "the commit actions stay in the trailing half of the bar",
  );
  for (const source of [formSource, cloneSource]) {
    assert.match(
      source,
      /<div className="batch-dock">[\s\S]*?className="batch-history"[\s\S]*?className="batch-apply redux-footer-bar"/u,
      "both forms keep the pager and commit action in the same footer",
    );
  }
});

test("the multi-edit form stretches so its footer reaches the page bottom", () => {
  assert.match(
    styles,
    /\.multi-edit-pane,\s*\.multi-edit-face:not\(\[hidden\]\),\s*\.multi-edit-form \{[\s\S]*?display: flex;[\s\S]*?flex: 1 0 auto;[\s\S]*?flex-direction: column;/u,
  );
  assert.equal(
    (paneSource.match(/className="multi-edit-face"/gu) ?? []).length,
    2,
    "both mode faces participate in the filling column",
  );
  assert.match(inspectorSource, /return multiEditPanel\?\.view \?\? null;/u);
  assert.doesNotMatch(
    inspectorSource,
    /return <div>/u,
    "a wrapper would stop the pane from filling the page height",
  );
});

test("the footer bar follows the editor-window backdrop image settings", () => {
  const imageLayer = styles.match(/\.batch-dock::before \{([\s\S]*?)\}/u);
  assert.ok(imageLayer);
  assert.match(imageLayer[1], /background-image: var\(--cover-backdrop-image, none\);/u);
  assert.match(imageLayer[1], /background-position: center;/u);
  assert.match(imageLayer[1], /background-size: cover;/u);
  assert.match(
    imageLayer[1],
    /filter: blur\(var\(--cover-backdrop-blur, 24px\)\) brightness\(var\(--cover-backdrop-brightness, 0.55\)\);/u,
  );
  assert.match(
    styles,
    /\.batch-dock::after \{[\s\S]*?color-mix\(in srgb, var\(--surface\) 50%, transparent\);/u,
  );
  for (const variable of [
    "--cover-backdrop-image",
    "--cover-backdrop-blur",
    "--cover-backdrop-brightness",
  ]) {
    assert.ok(
      backdropSource.includes(`"${variable}"`),
      `CoverBackdrop must publish ${variable} for the footer bar`,
    );
  }
});
