/** The settings slider and system preference drive a single live duration scale. */
import assert from "node:assert/strict";
import test from "node:test";
import { bindMotionScale, motionScale, uiScrollBehavior } from "../../../design/patterns/motion.ts";

test("CSS and scripted motion share the slider value and follow system changes", (t) => {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  const media = new EventTarget();
  media.matches = false;
  const styles = new Map();
  const attributes = new Set();
  globalThis.window = {
    matchMedia(query) {
      assert.equal(query, "(prefers-reduced-motion: reduce)");
      return media;
    },
  };
  globalThis.document = {
    documentElement: {
      style: {
        setProperty: (key, value) => styles.set(key, value),
        removeProperty: (key) => styles.delete(key),
      },
      toggleAttribute: (key, on) => (on ? attributes.add(key) : attributes.delete(key)),
      removeAttribute: (key) => attributes.delete(key),
    },
  };
  t.after(() => {
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
  });

  function check(scale) {
    assert.equal(motionScale, scale);
    assert.equal(styles.get("--motion-scale"), String(scale));
    assert.equal(attributes.has("data-reduce-motion"), scale === 0);
    assert.equal(uiScrollBehavior, scale === 0 ? "instant" : "smooth");
  }

  for (const scale of [0, 0.05, 0.5, 1, 1.2]) {
    const dispose = bindMotionScale(scale);
    try {
      check(scale);
      media.matches = true;
      media.dispatchEvent(new Event("change"));
      check(0);
      media.matches = false;
      media.dispatchEvent(new Event("change"));
      check(scale);
    } finally {
      dispose();
    }
  }
  media.dispatchEvent(new Event("change"));
  assert.equal(styles.size, 0);
  assert.equal(attributes.size, 0);
  assert.equal(motionScale, 1);
  assert.equal(uiScrollBehavior, "smooth");
});
