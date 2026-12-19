/** Guards the Extension manager grid when a read-only card has no drag handle. */
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const styles = fs.readFileSync(
  new URL("../../../frontend/screens/settings/extensions/extensionManager.less", import.meta.url),
  "utf8",
);
const manager = fs.readFileSync(
  new URL("../../../frontend/screens/settings/extensions/ExtensionManager.tsx", import.meta.url),
  "utf8",
);
const extensionSettings = fs.readFileSync(
  new URL("../../../core/settings/features/extensions.ts", import.meta.url),
  "utf8",
);

test("read-only Extension cards give the copy and actions their own grid columns", () => {
  assert.match(
    styles,
    /\.redux-extension-card\[data-read-only="true"\] \.redux-extension-card-heading\s*\{\s*grid-template-columns:\s*minmax\(0, 1fr\) minmax\(160px, max-content\);/u,
  );
});

test("Extension settings share the page width and avoid duplicate section headings", () => {
  assert.match(styles, /\.redux-extension-manager\s*\{[\s\S]*?padding:\s*0;/u);
  assert.match(
    styles,
    /\.redux-extension-manager\s*\{\s*margin-top:\s*0;\s*margin-bottom:\s*0;\s*padding:\s*0;/u,
  );
  assert.match(styles, /\.redux-extension-list\s*\{[\s\S]*?margin-top:\s*0;/u);
  assert.match(
    styles,
    /\.redux-settings-panel\[data-category="extensions"\] > \.redux-setting-group\s*\{\s*width:\s*auto;\s*margin-inline:\s*var\(--space-3\);/u,
  );
  assert.doesNotMatch(manager, /settings\.extensions\.installed\.title/u);
  assert.match(extensionSettings, /group:\s*""/u);
});
