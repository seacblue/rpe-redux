/** Application and system preferences independently reduce scripted motion. */
import assert from "node:assert/strict";
import test from "node:test";
import { prefersReducedMotion, uiScrollBehavior } from "../../../design/patterns/motion.ts";

test("scripted motion and scrolling follow either preference at interaction time", (t) => {
  const originalDocument = globalThis.document;
  const originalMatchMedia = globalThis.matchMedia;
  t.after(() => {
    globalThis.document = originalDocument;
    globalThis.matchMedia = originalMatchMedia;
  });
  const attributes = new Set();
  globalThis.document = { documentElement: { hasAttribute: (name) => attributes.has(name) } };
  let system = false;
  globalThis.matchMedia = (query) => ({
    matches: system && query === "(prefers-reduced-motion: reduce)",
  });

  assert.equal(uiScrollBehavior(), "smooth");
  attributes.add("data-reduce-motion");
  assert.equal(prefersReducedMotion(), true);
  assert.equal(uiScrollBehavior(), "instant");
  system = true;
  attributes.clear();
  assert.equal(prefersReducedMotion(), true);
  assert.equal(uiScrollBehavior(), "instant");
  system = false;
  assert.equal(prefersReducedMotion(), false);
  assert.equal(uiScrollBehavior(), "smooth");
});
