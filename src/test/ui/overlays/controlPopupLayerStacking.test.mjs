/** Control popups must escape the shell-content stacking context. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "../../../..");
const shell = readFileSync(resolve(root, "src/frontend/app/Shell.tsx"), "utf8");

test("the control popup layer is a sibling of the isolated shell content", () => {
  const shellContent = shell.match(
    /<div className="shell-content">[\s\S]*?<\/div>\s*<ControlPopupLayer \/>\s*<StatusBar/u,
  );
  const shellContentClose = shellContent
    ? shellContent.index + shellContent[0].lastIndexOf("</div>")
    : -1;
  const popupLayer = shell.indexOf("<ControlPopupLayer />");

  assert.notEqual(shellContentClose, -1, "the shell content boundary must remain explicit");
  assert.notEqual(popupLayer, -1, "the shell must mount the control popup layer");
  assert.ok(
    popupLayer > shellContentClose,
    "a popup host must not be nested inside shell-content's isolated stacking context",
  );
});
