/** Multi-line timeline panels keep direct CSS borders at their calculated edges. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "../../../..");
const canvases = readFileSync(
  resolve(root, "src/frontend/screens/editor/workspace/timeline/surface/TimelineCanvases.tsx"),
  "utf8",
);

test("multi-line timeline fields mount per-panel CSS edge elements", () => {
  assert.doesNotMatch(canvases, /timeline-(?:note|event)-edges/u);
  assert.match(canvases, /function TimelinePanelEdges/u);
  assert.match(canvases, /className="timeline-panel-edges"/u);
  assert.match(canvases, /className="timeline-panel-edge"/u);
});
