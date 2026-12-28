/** The judge-line Inspector drills into one detail page and keeps both columns when expanded. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

test("the compact judge-line inspector swaps list and detail instead of stacking a split", () => {
  const panel = read("frontend/screens/global/sections/lines/LinePanel.tsx");
  const lines = read("frontend/screens/global/sections/lines/LinesPanel.tsx");
  assert.doesNotMatch(panel, /InspectorPageSplit/u);
  assert.doesNotMatch(lines, /\bvariant=|\bshowTitle\b|variant:\s*"/u);
  assert.match(panel, /<div className="line-panel-split">/u);
  assert.match(
    panel,
    /<div className="line-panel-list-column">\s*<InspectorPage>\{treeFace\}<\/InspectorPage>/u,
  );
  assert.match(
    panel,
    /<div className="line-panel-detail-column">\s*<InspectorPage>\{detailFace\}<\/InspectorPage>/u,
  );
});

test("opening a line or folder enters the detail page; modified clicks stay in the list", () => {
  const tree = read("frontend/screens/global/sections/lines/LineTree.tsx");
  assert.match(
    tree,
    /if \(!modifiers\.ctrlKey && !modifiers\.metaKey && !modifiers\.shiftKey\) \{\s*current\.onOpenDetail\?\.\(\);/u,
  );
  assert.match(
    tree,
    /const selectGroup = \(group: number\) => \{\s*onSelectFolder\(group\);\s*onOpenDetail\?\.\(\);/u,
  );
  assert.match(tree, /editorPanels\.linePanel\.editSelected/u);
});

test("the compact detail header returns to the list and titles the numeric identifier", () => {
  const panel = read("frontend/screens/global/sections/lines/LinePanel.tsx");
  const header = read("frontend/screens/global/sections/lines/LinePanelDetailHeader.tsx");
  const less = read("frontend/screens/global/sections/lines/linePanel.less");
  assert.match(header, /className="line-panel-detail-back"/u);
  assert.match(header, /<span className="line-panel-detail-title" title=\{title\}>/u);
  assert.match(panel, /onBack=\{\(\) => onLineViewChange\("lines"\)\}/u);
  assert.match(panel, /editorPanels\.linePanel\.detailLineTitle/u);
  assert.match(panel, /editorPanels\.linePanel\.detailSelectionTitle/u);
  assert.match(panel, /index: singleIndex/u);
  assert.match(panel, /indices: fallbackSelection\.join\(", "\)/u);
  assert.doesNotMatch(panel, /duplicateLine|deleteLine|duplicateLabel|deleteLabel/u);
  assert.doesNotMatch(header, /IconButton|duplicateLabel|deleteLabel|<strong/u);
  assert.match(less, /\.line-panel-detail-title \{[^}]*margin-left: auto;[^}]*\}/u);
  assert.doesNotMatch(less, /\.line-panel-detail-title \{[^}]*font-weight:/u);
  assert.doesNotMatch(less, /\.line-panel-detail-actions/u);
});

test("the expanded judge-line inspector shows the list and detail columns together", () => {
  const less = read("frontend/screens/global/sections/lines/linePanel.less");
  assert.match(
    less,
    /\.line-panel\[data-view="lines"\] \.line-panel-detail-column,\s*\.line-panel\[data-view="properties"\] \.line-panel-list-column \{\s*display: none;/u,
  );
  assert.match(
    less,
    /\.inspector\[data-mode-surface="true"\] \.line-panel \.line-panel-list-column,\s*\.inspector\[data-mode-surface="true"\] \.line-panel \.line-panel-detail-column \{\s*display: flex;/u,
  );
  assert.match(
    less,
    /\.inspector\[data-mode-surface="true"\] \.line-panel \.line-panel-list-column \{\s*flex: 0 0 calc\(var\(--inspector-compact-width, 400px\) - var\(--inspector-frame-border, 2px\)\);/u,
  );
  assert.match(
    less,
    /\.inspector\[data-mode-surface="true"\] \.line-panel-detail-back \{\s*display: none;/u,
  );
});
