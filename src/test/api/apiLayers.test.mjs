/** The audited facade exposes fixed nested inventories for host, plugin, and script code. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  GLOBAL_API,
  PLUGIN_API,
  SCRIPT_API,
  apiLayerForPath,
  assertApiLayerHierarchy,
} from "../../core/api/layers.ts";
import { methodsForLayer } from "../../core/extensions/methodRegistry.ts";

test("the audited API inventories remain strict subsets", () => {
  assert.doesNotThrow(assertApiLayerHierarchy);
  const global = new Set(GLOBAL_API.map((entry) => entry.path));
  const plugin = new Set(PLUGIN_API.map((entry) => entry.path));
  for (const entry of SCRIPT_API) {
    assert.equal(plugin.has(entry.path), true);
    assert.equal(global.has(entry.path), true);
  }
  for (const entry of PLUGIN_API) {
    assert.equal(global.has(entry.path), true);
  }
  assert.equal(apiLayerForPath("chart.note"), "script");
  assert.equal(apiLayerForPath("toolbar.register"), "plugin");
  assert.equal(apiLayerForPath("extensions.subscribe"), "global");
});

test("method registry follows the same fixed layer split", () => {
  const script = methodsForLayer("script");
  const plugin = methodsForLayer("plugin");
  const global = methodsForLayer("global");
  assert.ok(script.length > 0);
  assert.ok(plugin.length > script.length);
  assert.equal(
    global.length,
    plugin.length + methodsForLayer("global").filter((entry) => entry.layer === "global").length,
  );
  assert.ok(script.every((entry) => entry.layer === "script"));
});
