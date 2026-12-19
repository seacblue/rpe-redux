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
const timingStyles = read("frontend/screens/global/sections/timing/timing.less");
const lineStyles = read("frontend/screens/global/sections/lines/linePanel.less");
const assetStyles = read("frontend/screens/global/sections/assets/assetLibrary.less");
const treeFolderStyles = read("design/patterns/tree/treeFolder.less");
const bpmStyles = read("frontend/screens/editor/inspector/bpm/bpm.less");
const inspectorSource = read("frontend/screens/editor/inspector/InspectorPanel.tsx");
const inspectorStyles = read("frontend/screens/editor/inspector/inspector.less");
const inspectorDesignStyles = read("frontend/screens/editor/inspector/inspectorDesign.less");
const drawerSplitSource = read("frontend/chrome/drawer/DrawerSplit.tsx");
const pageSplitSource = read("frontend/chrome/inspectorPage/InspectorPageSplit.tsx");
const pageStyles = read("frontend/chrome/inspectorPage/inspectorPage.less");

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
  assert.match(
    timingStyles,
    /\.global-timing-list-shell[\s\S]*?margin-right: calc\(-1 \* var\(--space-2\)\);/u,
  );
  assert.doesNotMatch(timingStyles, /\.global-timing-list\s*\{[\s\S]*?margin-right:/u);
  assert.doesNotMatch(bpmStyles, /\.bpm-tool\s*\{[\s\S]*?border-top:/u);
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
  const bodyRule = inspectorStyles.match(/\.inspector-body \{([\s\S]*?)\}/u);
  assert.ok(bodyRule);
  assert.doesNotMatch(bodyRule[1], /padding:|margin:/u);
  const paneRule = inspectorStyles.match(/\.inspector-pane \{([\s\S]*?)\}/u);
  assert.ok(paneRule);
  assert.doesNotMatch(paneRule[1], /padding:|margin:/u);
  const contentRule = pageStyles.match(/\.inspector-page-content \{([\s\S]*?)\}/u);
  assert.ok(contentRule);
  assert.match(contentRule[1], /padding: var\(--space-4\) var\(--inspector-gutter\)/u);
  assert.doesNotMatch(inspectorDesignStyles, /inspector-panel-content|inspector-panel-surface/u);
});

test("a split page is two fixed faces above and below one full-width rule", () => {
  assert.match(pageSplitSource, /inspector-page-split-rule/u);
  assert.match(pageSplitSource, /inspector-page-content/u);
  assert.doesNotMatch(pageSplitSource, /resizable|aria-valuenow|PointerEvent/u);
  const splitRule = pageStyles.match(/\.inspector-page-split \{([\s\S]*?)\}/u);
  assert.ok(splitRule);
  assert.match(splitRule[1], /display: flex;/u);
  assert.match(splitRule[1], /flex-direction: column;/u);
  assert.match(pageStyles, /\.inspector-page-split-top \{\s*flex: 0 0 42%;/u);
  assert.match(pageStyles, /\.inspector-page-split-bottom \{\s*flex: 1 1 auto;/u);
  const ruleRule = pageStyles.match(/\.inspector-page-split-rule \{([\s\S]*?)\}/u);
  assert.ok(ruleRule);
  assert.match(ruleRule[1], /height: 1px;/u);
  assert.match(ruleRule[1], /background: var\(--edge-divider\);/u);
  assert.match(ruleRule[1], /pointer-events: none;/u);
  const faceRule = pageStyles.match(/\.inspector-page-split-face \{([\s\S]*?)\}/u);
  assert.ok(faceRule);
  assert.match(faceRule[1], /overflow-y: auto;/u);
  assert.match(faceRule[1], /scrollbar-gutter: stable;/u);
  assert.doesNotMatch(faceRule[1], /padding:|margin:/u);
  assert.doesNotMatch(pageStyles, /row-resize|page-split-seam|page-split-grip/u);
  assert.match(pageStyles, /\.inspector-page-scroll \{[\s\S]*?overflow-y: auto;/u);
});

test("stacked page sheets size their own face content instead of padding the frame", () => {
  assert.match(
    lineStyles,
    /\.line-panel\[data-variant="stacked"\] \.inspector-page-split-top \.line-tree \{[\s\S]*?flex: 1 1 auto;/u,
  );
  assert.match(
    lineStyles,
    /\.line-panel\[data-variant="stacked"\] \.inspector-page-split-top \.line-tree-footer \{[\s\S]*?margin: 0;/u,
  );
  assert.match(assetStyles, /\.asset-details-page \{[\s\S]*?flex: 1 1 auto;/u);
  assert.doesNotMatch(lineStyles, /\.inspector-content\s*>|\.inspector-panel-content/u);
  assert.doesNotMatch(assetStyles, /\.inspector-content\s*>|\.inspector-panel-content/u);
  assert.doesNotMatch(timingStyles, /\.inspector-content\s*>|\.inspector-panel-content/u);
  assert.doesNotMatch(timingStyles, /inspector-page-split\.is-static/u);
  assert.match(timingStyles, /\.global-timing-workspace \{[\s\S]*?flex: 1 1 auto;/u);
});

test("the asset tree owns one edge-aligned scrollbar and scales every row rhythm", () => {
  assert.match(
    assetsViewSource,
    /<div className="asset-library-view" data-view=\{selected \? "detail" : "list"\}>/u,
  );
  assert.match(
    assetStyles,
    /\.asset-library-view\[data-view="list"\] > \.inspector-page > \.inspector-page-scroll \{\s*overflow: hidden;\s*scrollbar-gutter: auto;/u,
  );
  assert.match(
    assetStyles,
    /\.asset-library-view\[data-view="list"\] \.asset-tree \{[\s\S]*?width: auto;[\s\S]*?margin-right: calc\(-1 \* var\(--inspector-gutter\)\);[\s\S]*?padding-right: var\(--inspector-gutter\);/u,
  );
  const treeRule = assetStyles.match(/\n\.asset-tree \{([\s\S]*?)\}/u);
  assert.ok(treeRule);
  assert.match(treeRule[1], /overflow-x: hidden;/u);
  assert.match(treeRule[1], /overflow-y: auto;/u);
  assert.match(treeRule[1], /scrollbar-gutter: stable;/u);
  const folderHeaderRule = assetStyles.match(/\.asset-tree \.asset-folder-header \{([\s\S]*?)\}/u);
  assert.ok(folderHeaderRule);
  assert.match(folderHeaderRule[1], /min-height: calc\(30px \* var\(--ui-scale, 1\)\);/u);
  const rowRule = assetStyles.match(/\.asset-row \{([\s\S]*?)\}/u);
  assert.ok(rowRule);
  assert.match(
    rowRule[1],
    /grid-template-columns: calc\(28px \* var\(--ui-scale, 1\)\) minmax\(0, 1fr\) auto;/u,
  );
  assert.match(rowRule[1], /min-height: calc\(36px \* var\(--ui-scale, 1\)\);/u);
  const thumbRule = assetStyles.match(/\.asset-row \.asset-image \{([\s\S]*?)\}/u);
  assert.ok(thumbRule);
  assert.match(thumbRule[1], /width: calc\(28px \* var\(--ui-scale, 1\)\);/u);
  assert.match(thumbRule[1], /height: calc\(28px \* var\(--ui-scale, 1\)\);/u);
  const nameRule = assetStyles.match(/\.asset-row-name \{([\s\S]*?)\}/u);
  assert.ok(nameRule);
  assert.match(nameRule[1], /font-size: var\(--type-body\);/u);
  assert.match(nameRule[1], /line-height: var\(--line-label\);/u);
  const rowsRule = assetStyles.match(
    /\.asset-tree \.asset-folder \.redux-tree-folder-rows \{([\s\S]*?)\}/u,
  );
  assert.ok(rowsRule);
  assert.match(
    rowsRule[1],
    /margin-left: calc\(var\(--tree-folder-disclosure-size\) \/ 2 - 0\.5px\);/u,
  );
  assert.match(
    treeFolderStyles,
    /\.redux-tree-folder \.redux-tree-folder-body\[data-folded="true"\] \{[\s\S]*?padding-block: 0;[\s\S]*?visibility: hidden;/u,
  );
  assert.match(assetStyles, /\.asset-tree \{[\s\S]*?gap: var\(--tree-folder-gap\);/u);
  assert.match(
    assetStyles,
    /\.asset-tree \.asset-folder \.redux-tree-folder-rows \{[\s\S]*?gap: var\(--tree-folder-gap\);/u,
  );
  assert.match(assetStyles, /\.asset-folder-items \{[\s\S]*?gap: var\(--tree-folder-gap\);/u);
});

test("the judge-line tree owns one edge-aligned scrollbar and scales every row rhythm", () => {
  assert.match(
    lineStyles,
    /\.line-panel\[data-variant="stacked"\] \.inspector-page-split-top \{\s*overflow: hidden;\s*scrollbar-gutter: auto;/u,
  );
  assert.match(
    lineStyles,
    /\.line-panel\[data-variant="stacked"\] \.inspector-page-split-top \.line-tree \{[\s\S]*?margin-right: calc\(-1 \* var\(--inspector-gutter\)\);[\s\S]*?padding: 0 var\(--inspector-gutter\) 0 0;/u,
  );
  const treeRule = lineStyles.match(/\n\.line-tree \{([\s\S]*?)\}/u);
  assert.ok(treeRule);
  assert.match(treeRule[1], /max-height: calc\(200px \* var\(--ui-scale, 1\)\);/u);
  const folderHeaderRule = lineStyles.match(
    /\.redux-app-root \.line-folder-header,[\s\S]*?\{([\s\S]*?)\}/u,
  );
  assert.ok(folderHeaderRule);
  assert.match(folderHeaderRule[1], /min-height: calc\(30px \* var\(--ui-scale, 1\)\);/u);
  const rowRule = lineStyles.match(/\.line-row \{([\s\S]*?)\}/u);
  assert.ok(rowRule);
  assert.match(rowRule[1], /min-height: calc\(30px \* var\(--ui-scale, 1\)\);/u);
  const indexRule = lineStyles.match(/\.line-row \.line-list-index \{([\s\S]*?)\}/u);
  assert.ok(indexRule);
  assert.match(indexRule[1], /font-size: var\(--type-body\);/u);
  assert.match(indexRule[1], /line-height: var\(--line-label\);/u);
  const nameRule = lineStyles.match(/\.line-row \.line-list-name \{([\s\S]*?)\}/u);
  assert.ok(nameRule);
  assert.match(nameRule[1], /font-size: var\(--type-body\);/u);
  assert.match(nameRule[1], /line-height: var\(--line-label\);/u);
  const rowsRule = lineStyles.match(
    /\.line-tree \.line-folder \.redux-tree-folder-rows,[\s\S]*?\{([\s\S]*?)\}/u,
  );
  assert.ok(rowsRule);
  assert.match(
    rowsRule[1],
    /margin-left: calc\(var\(--tree-folder-disclosure-size\) \/ 2 - 0\.5px\);/u,
  );
});

test("folder disclosure controls stay outside the line-tree marquee gesture", () => {
  assert.match(
    linesTreeSource,
    /\.line-folder-header, button, input, select, textarea, a, \[contenteditable='true'\]/u,
  );
  assert.match(linesTreeSource, /if \(\s*target\.closest\([\s\S]*?\)\s*\)\s*\{\s*return;\s*\}/u);
});

test("the scrollbar rides the pane edge rather than an inner gutter", () => {
  assert.match(inspectorStyles, /\.inspector-pane\[hidden\] \{[\s\S]*?display: none;/u);
  assert.doesNotMatch(inspectorStyles, /\.inspector-content\b/u);
  const scrollRule = pageStyles.match(/\.inspector-page-scroll \{([\s\S]*?)\}/u);
  assert.ok(scrollRule);
  assert.doesNotMatch(scrollRule[1], /padding:|margin:/u);
});
