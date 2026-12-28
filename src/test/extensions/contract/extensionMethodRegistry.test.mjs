/** Verifies the Extension method registry, completeness check, and consent catalog. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  EXTENSION_CAPABILITIES,
  isExtensionCapability,
} from "../../../core/extensions/capabilities.ts";
import {
  CAPABILITY_CATALOG,
  CAPABILITY_CONSENT_ROWS,
  consentRowsFor,
  riskOf,
} from "../../../core/extensions/capabilityCatalog.ts";
import {
  EXTENSION_METHODS,
  ExtensionMethodRegistrationError,
  assertRegistryComplete,
  lookupMethod,
  methodKey,
  methodsForCapability,
} from "../../../core/extensions/methodRegistry.ts";
import {
  createSandboxProjectDocumentHandleTable,
  dispatchProjectDocumentBridgeCall,
  LIBRARY_PROJECT_BRIDGE_METHODS,
} from "../../../frontend/platform/sandboxBridge.ts";

const FACADE_HANDLES = [
  "chart",
  "transaction",
  "selection",
  "document",
  "project",
  "playback",
  "toolbar",
  "sidebar",
  "contextMenu",
  "settings",
  "values",
  "shortcuts",
  "diagnostics",
  "hitTest",
  "preview",
  "shader",
  "theme",
  "help",
];
const RISK_TIERS = new Set(["read", "write", "sensitive"]);
const FORBIDDEN_NAME =
  /(^|[._])(?:host|patch|eval|exec|raw|internal|shell|fs|ipc|network)([._]|$)/u;

/** Build a facade-shaped object from the registered method paths. */
function facadeFrom(entries) {
  const facade = {};
  for (const entry of entries) {
    if (!entry.handle) {
      continue;
    }
    const parts = entry.method.split(".");
    let target = (facade[entry.handle] ??= {});
    for (const part of parts.slice(0, -1)) {
      target = target[part] ??= {};
    }
    target[parts.at(-1)] = () => {};
  }
  return facade;
}

test("every registry key is unique and names a grantable capability", () => {
  const keys = new Set();
  for (const entry of EXTENSION_METHODS) {
    const key = methodKey(entry.handle, entry.method);
    assert.equal(keys.has(key), false, `duplicate registration: ${key}`);
    keys.add(key);
    assert.ok(isExtensionCapability(entry.capability), `unknown capability: ${key}`);
    assert.notEqual(entry.capability, "host.patch", `retired capability: ${key}`);
    assert.ok(RISK_TIERS.has(entry.risk), `invalid risk: ${key}`);
    assert.equal(typeof entry.since, "string");
    assert.ok(entry.since.length > 0, `missing since: ${key}`);
    if (entry.handle === "") {
      assert.ok(
        entry.method.includes(".") || entry.method === "capabilities",
        `context method must be namespaced: ${key}`,
      );
    } else {
      assert.ok(entry.method.length > 0, `missing method name: ${key}`);
    }
  }
  assert.ok(EXTENSION_METHODS.length > FACADE_HANDLES.length);
});

test("read methods never claim to write host state", () => {
  for (const entry of EXTENSION_METHODS) {
    if (entry.writesHostState) {
      assert.notEqual(
        entry.risk,
        "read",
        `read method writes host state: ${methodKey(entry.handle, entry.method)}`,
      );
    }
  }
});

test("the completeness check accepts a facade built from the registry", () => {
  const facade = facadeFrom(EXTENSION_METHODS);
  assert.doesNotThrow(() => assertRegistryComplete(facade));
  assert.equal(lookupMethod("chart", "read")?.capability, "chart.read");
  assert.equal(lookupMethod("chart", "lineGroups")?.capability, "chart.read");
  assert.equal(lookupMethod("beats", "addFraction")?.capability, "chart.read");
  assert.equal(lookupMethod("schema", "get")?.capability, "chart.read");
  assert.equal(lookupMethod("chart", "metadata")?.capability, "chart.read");
  assert.equal(lookupMethod("chart", "lines")?.capability, "chart.read");
  assert.equal(lookupMethod("chart", "notes")?.capability, "chart.read");
  assert.equal(lookupMethod("chart", "events")?.capability, "chart.read");
  assert.equal(lookupMethod("project", "document")?.capability, "project.read");
  assert.equal(lookupMethod("", "ui.notice")?.capability, "ui.notice");
});

test("host-only operations stay out of the package registry", () => {
  const removed = [
    ["chart", "snapshot"],
    ["playback", "replay"],
    ["playback", "stop"],
    ["playback", "seek"],
    ["playback", "seekBeat"],
    ["playback", "inspect"],
    ["playback", "renderAt"],
    ["playback", "textures"],
    ["playback", "frames"],
    ["playback", "startMeasurement"],
    ["playback", "stopMeasurement"],
    ["playback", "metrics"],
    ["playback", "resetDiagnostics"],
    ["toolbar", "refresh"],
    ["toolbar", "available"],
    ["toolbar", "bindings"],
    ["toolbar", "shortcutText"],
    ["diagnostics", "trace.enabled"],
    ["diagnostics", "trace.setEnabled"],
    ["diagnostics", "trace.clear"],
    ["preview", "frameForChart"],
    ["help", "openChangelog"],
    ["help", "openGuide"],
  ];
  for (const [handle, method] of removed) {
    assert.equal(
      lookupMethod(handle, method),
      undefined,
      `${handle}.${method} must stay host-only`,
    );
  }
});

test("preview inspection surfaces are available to plugins", () => {
  assert.equal(lookupMethod("hitTest", "geometry")?.capability, "preview.read");
  assert.equal(lookupMethod("preview", "frame")?.capability, "preview.read");
  assert.equal(lookupMethod("preview", "frameData")?.capability, "preview.read");
  assert.equal(lookupMethod("shader", "register")?.capability, "preview.shader");
  assert.equal(lookupMethod("shader", "update")?.capability, "preview.shader");
  assert.equal(lookupMethod("shader", "setNoteField")?.capability, "preview.shader");
  assert.equal(lookupMethod("playback", "nextNote"), undefined);
  assert.equal(lookupMethod("", "capabilities")?.capability, "document.read");
  assert.equal(lookupMethod("", "ui.playSound")?.capability, "audio.play");
  assert.equal(lookupMethod("layout", "anchors")?.capability, "ui.layout");
  assert.equal(lookupMethod("layout", "apply")?.capability, "ui.layout");
  assert.equal(lookupMethod("theme", "tokens")?.capability, "styles");
  assert.equal(lookupMethod("theme", "register")?.capability, "ui.theme");
  assert.equal(lookupMethod("theme", "apply")?.capability, "ui.theme");
  assert.equal(lookupMethod("theme", "list")?.capability, "ui.theme");
});

test("the completeness check rejects an unregistered facade method", () => {
  const facade = facadeFrom(EXTENSION_METHODS);
  facade.chart.unregisteredMethod = () => {};
  assert.throws(
    () => assertRegistryComplete(facade),
    (error) => {
      assert.ok(error instanceof ExtensionMethodRegistrationError);
      assert.equal(error.code, "methodNotRegistered");
      assert.equal(error.path, "chart.unregisteredMethod");
      return true;
    },
  );
});

test("the completeness check rejects an unregistered nested method", () => {
  const facade = facadeFrom(EXTENSION_METHODS);
  facade.theme.layout.unregisteredLayoutMethod = () => {};
  assert.throws(
    () => assertRegistryComplete(facade),
    (error) => {
      assert.equal(error.code, "methodNotRegistered");
      assert.equal(error.path, "theme.layout.unregisteredLayoutMethod");
      return true;
    },
  );
});

test("the capability vocabulary stays under the charter cap and excludes universal names", () => {
  assert.ok(EXTENSION_CAPABILITIES.length <= 40);
  for (const capability of EXTENSION_CAPABILITIES) {
    if (capability === "host.patch") {
      continue;
    }
    assert.equal(
      FORBIDDEN_NAME.test(capability),
      false,
      `forbidden capability name: ${capability}`,
    );
  }
  for (const entry of EXTENSION_METHODS) {
    const key = methodKey(entry.handle, entry.method);
    assert.equal(FORBIDDEN_NAME.test(key), false, `forbidden method name: ${key}`);
  }
});

test("the capability catalog covers all names and consent excludes host.patch", () => {
  assert.equal(EXTENSION_CAPABILITIES.length, 40);
  assert.equal(CAPABILITY_CATALOG.length, EXTENSION_CAPABILITIES.length);
  assert.deepEqual(
    CAPABILITY_CATALOG.map((row) => row.capability),
    [...EXTENSION_CAPABILITIES],
  );

  const typedKeys = new Set(
    EXTENSION_METHODS.map((entry) => methodKey(entry.handle, entry.method)),
  );
  const seen = new Set();
  for (const row of CAPABILITY_CATALOG) {
    assert.equal(seen.has(row.capability), false, `duplicate row: ${row.capability}`);
    seen.add(row.capability);
    assert.equal(row.risk, riskOf(row.capability));
    assert.equal(row.labelKey, `settings.extensions.capability.${row.capability}.label`);
    assert.equal(
      row.descriptionKey,
      `settings.extensions.capability.${row.capability}.description`,
    );
    assert.ok(row.examples.length <= 5);
    for (const example of row.examples) {
      assert.ok(typedKeys.has(example), `unregistered example: ${example}`);
    }
  }
  assert.equal(seen.size, EXTENSION_CAPABILITIES.length);

  const shortcutRead = CAPABILITY_CATALOG.find((row) => row.capability === "shortcuts.read");
  assert.ok(shortcutRead);
  assert.equal(shortcutRead.risk, "read");
  assert.deepEqual(shortcutRead.examples, []);
  assert.equal(
    methodsForCapability("shortcuts.read").some((entry) => entry.writesHostState),
    false,
  );

  const grantable = EXTENSION_CAPABILITIES.filter((capability) => capability !== "host.patch");
  assert.equal(CAPABILITY_CONSENT_ROWS.length, grantable.length);
  assert.equal(CAPABILITY_CONSENT_ROWS.length, 39);
  assert.deepEqual(
    CAPABILITY_CONSENT_ROWS.map((row) => row.capability),
    grantable,
  );
});

test("consentRowsFor keeps only declared capabilities", () => {
  const rows = consentRowsFor(["chart.read", "document.write", "host.patch"]);
  assert.deepEqual(
    rows.map((row) => row.capability),
    ["chart.read", "document.write"],
  );
  assert.equal(methodsForCapability("shortcuts.read").length, 0);
});

test("project document bridge dispatches all 13 methods and rejects unknown ones", async () => {
  let id = 1;
  const table = createSandboxProjectDocumentHandleTable(() => id++);
  const called = [];
  const handle = { id: "doc-1" };
  for (const methodName of LIBRARY_PROJECT_BRIDGE_METHODS) {
    handle[methodName] = (...args) => {
      called.push([methodName, args]);
      return { ok: true, method: methodName, args };
    };
  }
  const marker = table.encode(handle);
  assert.equal(marker.id, "doc-1");
  assert.equal(typeof marker.__projectDocumentHandle, "string");

  assert.equal(LIBRARY_PROJECT_BRIDGE_METHODS.size, 13);
  for (const methodName of LIBRARY_PROJECT_BRIDGE_METHODS) {
    const result = await dispatchProjectDocumentBridgeCall(
      table,
      [marker.__projectDocumentHandle, methodName, ["arg-1"]],
      (value) => value,
      (value) => value,
    );
    assert.deepEqual(result, { ok: true, method: methodName, args: ["arg-1"] });
  }
  assert.equal(called.length, 13);

  for (const [badMethod, expectedPath] of [
    ["unknownMethod", "project.document.unknownMethod"],
    ["", "project.document.<invalid>"],
    ["constructor", "project.document.constructor"],
    ["__proto__", "project.document.__proto__"],
    ["toString", "project.document.toString"],
  ]) {
    await assert.rejects(
      () =>
        dispatchProjectDocumentBridgeCall(
          table,
          [marker.__projectDocumentHandle, badMethod, []],
          (value) => value,
          (value) => value,
        ),
      (error) =>
        error instanceof ExtensionMethodRegistrationError &&
        error.code === "methodNotRegistered" &&
        error.path === expectedPath,
    );
  }
});
