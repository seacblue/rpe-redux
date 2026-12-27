/** The multi-edit history pager and commit action stay in one bottom-docked backdrop bar. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const formSource = read("frontend/screens/editor/inspector/multiEdit/MultiEditForm.tsx");
const cloneSource = read("frontend/screens/editor/inspector/multiEdit/EventCloneForm.tsx");
const paneSource = read("frontend/screens/editor/inspector/multiEdit/MultiEditPane.tsx");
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

test("CoverBackdrop publishes the variables used by the editor surface", () => {
  for (const variable of [
    "--cover-backdrop-image",
    "--cover-backdrop-blur",
    "--cover-backdrop-brightness",
  ]) {
    assert.ok(backdropSource.includes(`"${variable}"`));
  }
});
