/** Guards the install review against browser-default code fonts and mismatched heading weight. */
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const styles = fs.readFileSync(
  new URL("../../../frontend/screens/settings/extensions/extensionManager.less", import.meta.url),
  "utf8",
);

test("Extension install review uses the shared code font and modal heading weight", () => {
  assert.match(
    styles,
    /\.redux-extension-install-dialog code\s*\{\s*font-family:\s*var\(--font-mono\);\s*font-size:\s*var\(--type-caption\);\s*line-height:\s*var\(--line-body\);/u,
  );
  assert.match(
    styles,
    /\.redux-extension-install-heading h3\s*\{[\s\S]*?font-size:\s*var\(--type-title\);\s*font-weight:\s*500;/u,
  );
});
