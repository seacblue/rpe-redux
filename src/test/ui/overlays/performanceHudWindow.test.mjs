/** Keep the performance HUD resize contract visible at its component seam. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { resizePerformanceHud } from "../../../frontend/overlays/performance/performanceHudResize.ts";

const root = resolve(import.meta.dirname, "../../../..");
const component = readFileSync(
  resolve(root, "src/frontend/overlays/performance/PerformanceHud.tsx"),
  "utf8",
);
const styles = readFileSync(
  resolve(root, "src/frontend/overlays/performance/performanceHud.less"),
  "utf8",
);

test("performance HUD keeps the title bar outside the zoomed content", () => {
  const headerStart = component.indexOf('<header className="redux-performance-hud-header">');
  const headerEnd = component.indexOf("</header>", headerStart);
  const contentStart = component.indexOf('className="redux-performance-hud-content"');

  assert.ok(headerStart >= 0, "the HUD title bar is missing");
  assert.ok(headerEnd > headerStart, "the HUD title bar must close");
  assert.ok(contentStart > headerEnd, "the zoomed content must start after the title bar");
});

test("performance HUD exposes a close action in the title bar", () => {
  const headerEnd = component.indexOf("</header>");
  const contentStart = component.indexOf('className="redux-performance-hud-content"');
  const header = component.slice(0, headerEnd);

  assert.match(header, /<IconButton[\s\S]*icon="close"[\s\S]*common\.action\.close/u);
  assert.ok(contentStart > headerEnd, "the close action must belong to the title bar");
});

test("performance HUD keeps graph layout responsive instead of zooming the content surface", () => {
  const contentStart = styles.indexOf(".redux-performance-hud-content");
  const blocksStart = styles.indexOf(".redux-performance-hud-blocks");
  const content = styles.slice(contentStart, blocksStart);

  assert.ok(contentStart >= 0, "the HUD content surface is missing");
  assert.match(content, /flex:\s*1 1 auto/u);
  assert.doesNotMatch(content, /\bzoom\s*:/u);
  assert.match(
    styles,
    /\.redux-performance-hud-history-chart\s*\{[\s\S]*?width:\s*100%[\s\S]*?height:\s*100%/u,
  );
});

test("performance HUD corner resize is monotonic and keeps the opposite edge fixed", () => {
  const input = {
    edge: "bottom-right",
    startX: 500,
    startY: 400,
    startSize: { width: 400, height: 300 },
    startPosition: { x: 100, y: 80 },
  };
  const first = resizePerformanceHud(input, { x: 510, y: 400.1 }, { width: 1200, height: 900 });
  const second = resizePerformanceHud(input, { x: 510.1, y: 400.2 }, { width: 1200, height: 900 });

  assert.equal(first.position.x, input.startPosition.x);
  assert.equal(first.position.y, input.startPosition.y);
  assert.ok(
    second.size.width >= first.size.width,
    "corner resize must not reverse on pointer noise",
  );
  assert.ok(second.size.height >= first.size.height, "corner resize height must follow width");
});

test("performance HUD top-left resize uses the new size when clamping its position", () => {
  const result = resizePerformanceHud(
    {
      edge: "top-left",
      startX: 300,
      startY: 300,
      startSize: { width: 400, height: 300 },
      startPosition: { x: 200, y: 200 },
    },
    { x: 250, y: 250 },
    { width: 1200, height: 900 },
  );

  assert.equal(result.position.x + result.size.width, 600);
  assert.equal(result.position.y + result.size.height, 500);
});

test("performance HUD lower-right resize freezes without moving its left edge", () => {
  const result = resizePerformanceHud(
    {
      edge: "bottom-right",
      startX: 1200,
      startY: 700,
      startSize: { width: 400, height: 300 },
      startPosition: { x: 800, y: 400 },
    },
    { x: 1500, y: 1000 },
    { width: 1200, height: 900 },
  );

  assert.equal(result.position.x, 800);
  assert.equal(result.size.width, 400);
});
