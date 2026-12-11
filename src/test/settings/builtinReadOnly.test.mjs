/** Verifies built-in skin and Extension surfaces expose one-way read-only guards. */
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), "utf8");
const skinSettings = read("../../frontend/screens/settings/skin/SkinSettings.tsx");
const skinWorkbench = read("../../frontend/screens/settings/skin/SkinWorkbench.tsx");
const skinSlot = read("../../frontend/screens/settings/skin/SkinWorkbenchSlot.tsx");
const skinMenu = read("../../frontend/screens/settings/skin/SkinWorkbenchMenu.tsx");
const extensionList = read("../../frontend/screens/settings/extensions/ExtensionListView.tsx");

test("built-in skin editing opens through the workbench readOnly prop", () => {
  assert.match(
    skinSettings,
    /readOnly=\{workbench === "edit" && active\.startsWith\(BUILTIN_NOTE_SKIN_PREFIX\)\}/u,
  );
  assert.match(skinWorkbench, /readOnly = false/u);
  assert.match(skinWorkbench, /if \(readOnly \|\| busy\)/u);
  assert.match(skinWorkbench, /readOnly=\{readOnly\}/gu);
});

test("skin slots and menus reject asset writes while preserving previews", () => {
  assert.match(skinSlot, /readOnly = false/u);
  assert.match(skinSlot, /if \(!readOnly\) \{\s*onDropTransfer/u);
  assert.match(skinSlot, /disabled=\{readOnly\}/u);
  assert.match(skinSlot, /readOnly=\{readOnly\}/u);
  assert.match(skinMenu, /readOnly = false/u);
  assert.match(skinMenu, /if \(readOnly\) \{\s*return null;/u);
});

test("verified built-in Extensions render without mutation controls", () => {
  assert.match(extensionList, /readOnly=\{extension\.verifiedBuiltin\}/u);
  assert.match(extensionList, /if \(extension\.verifiedBuiltin\) \{\s*return;/u);
  assert.match(extensionList, /data-read-only=\{readOnly \? "true" : "false"\}/u);
  assert.match(extensionList, /!readOnly && \(\s*<Button/u);
  assert.match(extensionList, /mergeMovableOrder/u);
});
