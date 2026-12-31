/** Verifies the public selected-state contract of the Segmented primitive. */
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("../../../../", import.meta.url)));
const COMPONENT = join(ROOT, "src", "design", "components", "segmented", "Segmented.tsx");
const STYLES = join(ROOT, "src", "design", "components", "segmented", "segmented.less");

test("Segmented always uses the shared accent line and has no thumb implementation", async () => {
  const [component, styles] = await Promise.all([
    readFile(COMPONENT, "utf8"),
    readFile(STYLES, "utf8"),
  ]);

  assert.doesNotMatch(component, /selectionIndicator|redux-segmented-thumb|ResizeObserver/u);
  assert.doesNotMatch(styles, /redux-segmented-thumb|has-selection-indicator/u);
  assert.match(styles, /&\.is-selected::after/u);
  assert.match(styles, /overflow: visible;/u);
});
