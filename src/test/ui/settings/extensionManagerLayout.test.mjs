/** Guards the Extension manager grid when a read-only card has no drag handle. */
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const manager = fs.readFileSync(
  new URL("../../../frontend/screens/settings/extensions/ExtensionManager.tsx", import.meta.url),
  "utf8",
);
const extensionSettings = fs.readFileSync(
  new URL("../../../core/settings/features/extensions.ts", import.meta.url),
  "utf8",
);

test("Extension settings avoid duplicate section headings", () => {
  assert.doesNotMatch(manager, /settings\.extensions\.installed\.title/u);
  assert.match(extensionSettings, /group:\s*""/u);
});
