/** Scripts tree geometry, scaling, add controls, and local persistence contract. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const listSource = read("frontend/screens/editor/inspector/scripts/ExtensionScriptList.tsx");
const panelSource = read("frontend/screens/editor/inspector/scripts/ScriptWorkbenchPanel.tsx");
const promptSource = read("frontend/screens/editor/inspector/scripts/ScriptTreeCreatePrompt.tsx");
const storeSource = read("frontend/screens/editor/inspector/scripts/scriptLibraryTree.ts");
const itemSource = read("frontend/screens/editor/inspector/scripts/scriptWorkbenchItems.ts");
const treeFolderSource = read("design/patterns/tree/TreeFolder.tsx");
const { scriptLibraryNameIssue } =
  await import("../../../frontend/screens/editor/inspector/scripts/scriptLibraryTree.ts");

test("clicking a Scripts folder name also toggles its disclosure", () => {
  assert.match(treeFolderSource, /closest\([\s\S]*?button,[\s\S]*?onFolderClick\?\.\(event\)/u);
  assert.match(
    treeFolderSource,
    /onFolderClick\?\(event\?: ReactMouseEvent<HTMLElement>\): void;/u,
  );
  assert.match(treeFolderSource, /onFolderClick\?\.\(event\);[\s\S]*?onSelectName\?\.\(\);/u);
  assert.match(listSource, /onFolderClick=\{\(\) => toggleGroup\(group\)\}/u);
});

test("the Scripts footer exposes real script and folder creation actions", () => {
  assert.match(listSource, /data-script-action="new-script"/u);
  assert.match(listSource, /data-script-action="new-folder"/u);
  assert.match(listSource, /createScriptLibraryFolder\(name\)/u);
  assert.match(listSource, /createScriptLibraryScript\(name, targetFolderId\)/u);
  assert.match(listSource, /expandGroup\(/u);
  assert.match(promptSource, /<Popconfirm/u);
  assert.match(promptSource, /event\.key === "Enter"/u);
  assert.match(promptSource, /event\.key === "Escape"/u);
});

test("script-tree creation names are validated live with the commit rule", () => {
  const tree = {
    folders: [{ id: "folder-a", name: "Folder A" }],
    scripts: [{ id: "script-a", name: "Start", folderId: "folder-a" }],
  };
  assert.equal(scriptLibraryNameIssue("folder", "", "", tree), "empty");
  assert.equal(scriptLibraryNameIssue("folder", " folder a ", "", tree), "duplicate");
  assert.equal(scriptLibraryNameIssue("folder", "Folder B", "", tree), null);
  assert.equal(scriptLibraryNameIssue("script", "start", "folder-a", tree), "duplicate");
  assert.equal(scriptLibraryNameIssue("script", "start", "", tree), null);
  assert.match(listSource, /const createPromptIncomplete =/u);
  assert.match(listSource, /incomplete=\{createPromptIncomplete\}/u);
  assert.match(
    promptSource,
    /confirmIncomplete=\{Boolean\(prompt && \(incomplete \|\| prompt\.error\)\)\}/u,
  );
});

test("local script entries persist beside sibling Scripts values and refresh their tree", () => {
  assert.match(storeSource, /const LIBRARY_TREE_KEY = "scripts\.libraryTree";/u);
  assert.match(
    storeSource,
    /preferences\.write\(PREFERENCE_SECTIONS\.values, \{[\s\S]*?\.\.\.readValuesSection\(\),[\s\S]*?\[LIBRARY_TREE_KEY\]: storedTree\(tree\),/u,
  );
  assert.match(storeSource, /preferences\.subscribe\(PREFERENCE_SECTIONS\.values/u);
  assert.match(storeSource, /export function createScriptLibraryFolder/u);
  assert.match(storeSource, /export function createScriptLibraryScript/u);
});

test("standalone registered scripts resolve through one workbench item model", () => {
  assert.match(itemSource, /export function listScriptWorkbenchItems/u);
  assert.match(itemSource, /scriptWorkbenchItem\(/u);
  assert.match(itemSource, /shortcutId: script\.shortcutId/u);
  assert.match(panelSource, /listScriptWorkbenchItems\(/u);
  assert.match(panelSource, /items\.find\(\(script\) => script\.id === selectedId\)/u);
});
