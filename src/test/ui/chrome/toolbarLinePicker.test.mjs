/** Toolbar judge-line picker: box and chevron share the trailing edge, with a clear gap after the control. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const treeFolder = read("frontend/screens/editor/lineSelection/LineSelectionFolder.tsx");
const picker = read("frontend/screens/editor/toolbar/LineSelectionPicker.tsx");
const toolbarControls = read("frontend/screens/editor/toolbar/ToolbarControls.tsx");
const lineTree = read("frontend/screens/global/sections/lines/LineTree.tsx");
const lineFolderPanel = read("frontend/screens/global/sections/lines/LineFolderPanel.tsx");

test("the divider remains immediately after the judge-line picker", () => {
  assert.match(toolbarControls, /id: "toolbar\.rule\.subdivision"/u);
});

test("the toolbar picker reuses the Inspector folder anatomy and guide", () => {
  assert.match(treeFolder, /<TreeFolder/u);
  assert.match(treeFolder, /icon="folder"/u);
  assert.match(treeFolder, /reserveDragSpace=\{false\}/u);
  assert.match(treeFolder, /onClick=\{handleTitleClick\}/u);
  assert.doesNotMatch(treeFolder, /onDoubleClick|setTimeout|DOUBLE_CLICK_DELAY/u);
  assert.match(
    read("design/patterns/tree/TreeFolder.tsx"),
    /onClick=\{\(event\) => \{[\s\S]*?closest\([\s\S]*?button,[\s\S]*?onFolderClick\?\.\(event\)/u,
  );
  assert.match(treeFolder, /onClick=\{handleTitleClick\}/u);
  assert.match(
    read("design/patterns/tree/folderTitleClick.ts"),
    /event\.ctrlKey[\s\S]*?onSelect\(\);[\s\S]*?onToggle\(\);/u,
  );
  assert.doesNotMatch(treeFolder, /onClick=\{\(event\) => \{[\s\S]*?onSelect\(\);/u);
  assert.match(picker, /line-row line-selection-item/u);
  assert.match(picker, /Math\.max\(3, String\(highest\)\.length\)/u);
  assert.match(picker, /open: open && presence\.mounted/u);
});

test("the judge-line picker fades out before its popover is removed", () => {
  assert.match(picker, /usePresence\(open, [^)]+\)/u);
  assert.match(picker, /data-closing=\{presence\.closing \? "true" : undefined\}/u);
});

test("judge-line folder titles fold normally and Ctrl-click selects the folder", () => {
  assert.match(
    lineTree,
    /handleFolderTitleClick\([\s\S]*?onToggleGroup\(label\)[\s\S]*?selectGroup\(group\)/u,
  );
  assert.match(lineTree, /onFolderClick=\{\(\) => onToggleGroup\(label\)\}/u);
  assert.doesNotMatch(lineTree, /onHeaderClick=\{\(\) => selectGroup\(group\)\}/u);
});

test("folder properties do not repeat the selected folder title", () => {
  assert.doesNotMatch(lineFolderPanel, /editorPanels\.linePanel\.folder\.title/u);
  assert.match(lineFolderPanel, /label=\{t\("editorPanels\.linePanel\.folder\.name"\)\}/u);
});

test("the picker tooltip stays neutral", () => {
  const zh = read("i18n/messages/zh/chrome.ts");
  const en = read("i18n/messages/en/chrome.ts");
  assert.match(zh, /chrome\.toolbar\.lineSelectionHint.*打开判定线选择器/u);
  assert.match(en, /chrome\.toolbar\.lineSelectionHint.*Open judge-line selector/u);
  assert.doesNotMatch(zh, /单条、范围或分组/u);
  assert.doesNotMatch(en, /One line, a range, or a folder/u);
});
