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
const toolDockSource = read("frontend/screens/editor/inspector/multiEdit/MultiEditToolDock.tsx");
const inspectorSource = read("frontend/screens/editor/inspector/multiEdit/MultiEditInspector.tsx");
const backdropSource = read("frontend/app/CoverBackdrop.tsx");

test("multi-edit history and commit actions share one bottom-docked bar", () => {
  for (const source of [formSource, cloneSource]) {
    assert.match(
      source,
      /<div className="batch-dock">[\s\S]*?className="batch-history"[\s\S]*?className="batch-apply redux-footer-bar"/u,
    );
  }
});

test("the multi-edit form exposes both mode faces and the shared inspector pane", () => {
  assert.equal((paneSource.match(/className="multi-edit-face"/gu) ?? []).length, 2);
  assert.match(inspectorSource, /return multiEditPanel\?\.view \?\? null;/u);
  assert.doesNotMatch(inspectorSource, /return <div>/u);
});

test("the added tool dock keeps the batch footer inside the inspector viewport", () => {
  assert.match(
    styles,
    /\.multi-edit-footer \{[\s\S]*?position: sticky;[\s\S]*?bottom: 0;[\s\S]*?background: transparent;/u,
    "the combined footer does not add a second background layer",
  );
  assert.match(
    styles,
    /\.multi-edit-footer \.batch-dock \{[\s\S]*?margin: 0 calc\(-1 \* var\(--inspector-gutter\)\);[\s\S]*?padding: var\(--space-1\) var\(--inspector-gutter\) var\(--space-2\);/u,
    "the nested batch dock keeps edge bleed and a bottom safety margin",
  );
  assert.match(
    styles,
    /\.multi-edit-footer \.batch-dock \{[\s\S]*?background: transparent;/u,
    "the multi footer does not paint a second surface behind the tool dock",
  );
  assert.match(
    styles,
    /\.multi-edit-footer \.batch-dock::before,[\s\S]*?\.multi-edit-footer \.batch-dock::after \{[\s\S]*?display: none;/u,
    "the multi footer disables the batch backdrop layers",
  );
  assert.match(
    styles,
    /\.multi-edit-footer \.design-floating-tool-dock \{[\s\S]*?width: calc\(100% - \(2 \* var\(--space-3\)\)\);[\s\S]*?margin: 0 var\(--space-3\) var\(--space-1\);/u,
    "the tool dock matches the single-selection side margins",
  );
  assert.match(
    styles,
    /\.inspector-pane\[data-panel="multi"\] \.inspector-page-content \{[\s\S]*?padding-bottom: 0;/u,
    "the multi footer does not reserve a second bottom gutter",
  );
  assert.match(
    styles,
    /\.multi-edit-footer \.design-floating-tool-dock[\s\S]*?\.design-floating-tool-button:not\(:disabled\) \{[\s\S]*?color: var\(--foreground\);[\s\S]*?opacity: 1;/u,
    "tool buttons keep active foreground contrast",
  );
});

test("the field list owns scrolling while the footer stays fixed", () => {
  assert.match(
    styles,
    /\.inspector-pane\[data-panel="multi"\] \.inspector-page-scroll \{[\s\S]*?overflow: hidden;/u,
    "the multi page scrollport does not move the fixed footer",
  );
  assert.match(
    styles,
    /\.inspector-pane\[data-panel="multi"\] \.multi-edit-form > \.redux-field-rows \{[\s\S]*?overflow-y: auto;/u,
    "only the active field list consumes scroll input",
  );
});

test("multi-edit tool cells forward click actions", () => {
  assert.match(toolDockSource, /onClick=\{\(\) => onAction\(tool\.id\)\}/u);
  assert.match(toolDockSource, /data-tool-action=\{tool\.id\}/u);
  assert.match(
    toolDockSource,
    /export type MultiEditToolAction = "tangent" \| "trace" \| "fit" \| "bond";/u,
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
});

test("CoverBackdrop publishes the variables used by the editor surface", () => {
  for (const variable of [
    "--cover-backdrop-image",
    "--cover-backdrop-blur",
    "--cover-backdrop-brightness",
  ]) {
    assert.ok(backdropSource.includes(`"${variable}"`));
  }
});
