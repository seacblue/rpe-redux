/** Collaboration secret controls preserve their vertical centre while pressed. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const collaborationStyles = readFileSync(
  new URL("frontend/screens/editor/workspace/collaboration/collaboration.less", root),
  "utf8",
);

test("the inline secret reveal button keeps its translate while scaling on press", () => {
  assert.match(
    collaborationStyles,
    /\.collab-secret-input \.collab-secret-toggle \{[\s\S]*?transform: translateY\(-50%\);/u,
  );
  assert.match(
    collaborationStyles,
    /\.collab-secret-input \.collab-secret-toggle:active:not\(:disabled\) \{[\s\S]*?transform: translateY\(-50%\) scale\(0\.94\);/u,
  );
});
