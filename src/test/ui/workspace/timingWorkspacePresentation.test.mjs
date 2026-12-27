/** Timing and line pages keep one composition for both compact and expanded states. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const pageSource = read("frontend/screens/global/sections/timing/page.tsx");
const timingLayoutSource = read("frontend/screens/global/sections/timing/TimingPageLayout.tsx");
const linesPageSource = read("frontend/screens/global/sections/lines/LinePanel.tsx");
const linesRegistration = read("frontend/screens/global/sections/lines/page.tsx");
const linesTreeSource = read("frontend/screens/global/sections/lines/LineTree.tsx");
const assetsViewSource = read("frontend/screens/global/sections/assets/AssetLibraryView.tsx");
const assetsRegistration = read("frontend/screens/global/sections/assets/page.tsx");
const workspaceSource = read("frontend/screens/global/sections/timing/GlobalTimingWorkspace.tsx");
const inspectorSource = read("frontend/screens/editor/inspector/InspectorPanel.tsx");
const drawerSplitSource = read("frontend/chrome/drawer/DrawerSplit.tsx");
const pageSplitSource = read("frontend/chrome/inspectorPage/InspectorPageSplit.tsx");

test("timing inspector keeps one stable page and omits deleted extras", () => {
  assert.match(pageSource, /component: TimingPageLayout/u);
  assert.match(pageSource, /registerWorkspaceMode/u);
  assert.match(pageSource, /layout: "split"/u);
  assert.match(timingLayoutSource, /InspectorPageSplit/u);
  assert.doesNotMatch(timingLayoutSource, /layout=/u);
  assert.match(linesPageSource, /top=\{treeFace\}/u);
  assert.match(linesRegistration, /layout: "split"/u);
  assert.doesNotMatch(assetsViewSource, /InspectorPageSplit/u);
  assert.match(assetsViewSource, /<InspectorPage key=\{selected \? "detail" : "list"\}>/u);
  assert.match(assetsRegistration, /layout: "split"/u);
  assert.doesNotMatch(pageSource, /TimingMap|timing-map/u);
  assert.doesNotMatch(workspaceSource, /global-timing-columns|data-variant/u);
  assert.match(workspaceSource, /global-timing-list-shell/u);
});

test("the page owns one split composition in both layouts", () => {
  assert.match(timingLayoutSource, /<GlobalTimingWorkspace \/>/u);
  assert.match(timingLayoutSource, /<GlobalTimingInspector \/>/u);
  assert.doesNotMatch(timingLayoutSource, /layout=|className="timing-studio"/u);
  assert.doesNotMatch(pageSource, /Studio|modeDetailShare/u);
  assert.doesNotMatch(linesRegistration, /Studio|modeDetailShare/u);
  assert.doesNotMatch(assetsRegistration, /Studio|modeDetailShare/u);
});

test("the frame owns no pane inset and each page supplies the content layer", () => {
  assert.match(inspectorSource, /className="inspector-body"/u);
  assert.match(inspectorSource, /className="inspector-pane"/u);
  assert.match(inspectorSource, /<InspectorPage>/u);
  assert.doesNotMatch(inspectorSource, /inspector-panel-surface|inspector-panel-content/u);
  assert.match(drawerSplitSource, /<InspectorPage>/u);
});

test("a split page keeps its non-resizable composition", () => {
  assert.match(pageSplitSource, /inspector-page-split-rule/u);
  assert.match(pageSplitSource, /inspector-page-content/u);
  assert.doesNotMatch(pageSplitSource, /resizable|aria-valuenow|PointerEvent/u);
});

test("stacked page sources use the shared page structure", () => {
  assert.doesNotMatch(linesPageSource, /inspector-panel-content/u);
  assert.doesNotMatch(assetsViewSource, /inspector-panel-content/u);
  assert.doesNotMatch(workspaceSource, /inspector-panel-content/u);
  assert.doesNotMatch(workspaceSource, /inspector-page-split\.is-static/u);
});

test("the asset tree owns its view container", () => {
  assert.match(
    assetsViewSource,
    /<div className="asset-library-view" data-view=\{selected \? "detail" : "list"\}>/u,
  );
});

test("folder disclosure controls stay outside the line-tree marquee gesture", () => {
  assert.match(
    linesTreeSource,
    /\.line-folder-header, button, input, select, textarea, a, \[contenteditable='true'\]/u,
  );
  assert.match(linesTreeSource, /target\.closest\(/u);
});

test("the scrollbar source stays on the inspector pane", () => {
  assert.match(inspectorSource, /className="inspector-pane"/u);
  assert.doesNotMatch(inspectorSource, /inspector-content\b/u);
});
