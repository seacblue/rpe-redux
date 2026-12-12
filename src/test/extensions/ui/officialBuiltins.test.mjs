/** Official built-ins stay on the host-owned declarative block vocabulary and activate cleanly. */
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { redux } from "../../../core/api/index.ts";
import { matchRegisteredShortcut } from "../../../core/edit/shortcuts/shortcutCatalog.ts";
import { ExtensionRuntime } from "../../../core/extensions/extensionRuntime.ts";
import {
  dataOnlyDefinition,
  materializeManifest,
} from "../../../core/extensions/extensionRuntimeSupport.ts";
import { projectScript } from "../../../core/extensions/scriptProjection.ts";
import { scriptRegistry } from "../../../core/extensions/scripts.ts";
import { shortcutRegistry } from "../../../core/shortcuts/registry.ts";
import { PreferenceStore } from "../../../core/state/preferences.ts";

const root = new URL("../../../assets/extensions/builtin.official/", import.meta.url);
const manifest = JSON.parse(fs.readFileSync(new URL("manifest.json", root), "utf8"));
const i18n = JSON.parse(fs.readFileSync(new URL("i18n.json", root), "utf8"));

test("all official scripts are declarative block programs", () => {
  assert.equal(manifest.entry, undefined);
  assert.equal(manifest.kind, "data-only");
  assert.equal(manifest.scripts.length, 11);
  for (const script of manifest.scripts) {
    assert.ok(script.steps.length > 0, script.id);
    assert.ok(
      script.steps.every((step) => step.op !== "transform"),
      script.id,
    );
  }
  assert.doesNotMatch(JSON.stringify(manifest), /\bself\b|Number\(|\?\?/u);
  const assignments = JSON.stringify(manifest).match(/"op":"assign"/gu) ?? [];
  assert.equal(assignments.length, 21);
  assert.doesNotMatch(JSON.stringify(manifest), /"op":"assign","kind"/u);
});

test("MirrorY is represented by exact selection iterator blocks", () => {
  const mirror = manifest.scripts.find((script) => script.id === "mirror-y");
  assert.equal(mirror?.steps[0]?.op, "forEach");
  assert.equal(mirror?.steps[0]?.binding, "note");
  assert.deepEqual(mirror?.steps[0]?.steps[0]?.target, {
    kind: "member",
    receiver: { kind: "identifier", name: "note" },
    name: "positionX",
  });
  assert.deepEqual(mirror?.steps[0]?.steps[0]?.value?.value, {
    kind: "member",
    receiver: { kind: "identifier", name: "note" },
    name: "positionX",
  });
  assert.equal(mirror?.steps[1]?.op, "forEach");
  assert.equal(mirror?.steps[1]?.binding, "event");
  assert.equal(mirror?.steps[1]?.source?.kind, "method");
  assert.equal(mirror?.steps[1]?.source?.method, "filter");
  assert.equal(mirror?.steps[1]?.steps.length, 2);
});

test("MirrorY projection contains declarative blocks without source projections", () => {
  const mirror = manifest.scripts.find((script) => script.id === "mirror-y");
  const projection = projectScript({
    owner: "builtin.official",
    scriptId: "mirror-y",
    steps: mirror?.steps,
  });
  assert.equal(projection.blocks[0]?.implementation, undefined);
  assert.equal(projection.blocks[1]?.implementation, undefined);
});

test("MirrorY keeps its A shortcut through the data-only Steps bridge", () => {
  const mirror = manifest.scripts.find((script) => script.id === "mirror-y");
  assert.deepEqual(mirror?.defaultShortcuts, [{ key: "A" }]);

  const owner = `test.official-shortcut.${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const signal = new AbortController().signal;
  const disposers = [];
  const definition = dataOnlyDefinition({ ...manifest, id: owner });
  try {
    definition.activate({
      i18n: {
        text: (value) => (typeof value === "string" ? value : value.key),
      },
      scripts: {
        register: (script) => {
          const dispose = scriptRegistry.register(
            owner,
            { ...manifest, id: owner },
            script,
            signal,
            undefined,
            () => redux,
          );
          disposers.push(dispose);
          return dispose;
        },
      },
      addCleanup: (cleanup) => disposers.push(cleanup),
    });

    const shortcutId = `extension.${owner}.script.mirror-y`;
    assert.equal(shortcutRegistry.bindingsOf(shortcutId)[0]?.key, "A");
    assert.equal(
      matchRegisteredShortcut(
        { key: "a", code: "KeyA" },
        {
          atHome: false,
          documentOpen: true,
          modal: "none",
          capturing: false,
          developerMode: false,
          textEntry: false,
          surface: null,
        },
      )?.id,
      shortcutId,
    );
  } finally {
    for (const dispose of disposers.reverse()) {
      dispose();
    }
  }
});

test("every official built-in script registers through the Steps bridge", () => {
  const owner = `test.official-builtins.${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const signal = new AbortController().signal;
  const disposers = [];
  try {
    for (const script of manifest.scripts) {
      disposers.push(
        scriptRegistry.register(owner, manifest, script, signal, undefined, () => redux),
      );
    }
  } finally {
    for (const dispose of disposers.reverse()) {
      dispose();
    }
  }
});

test("verified built-ins resist disable and emergency disableAll", async () => {
  const runtime = new ExtensionRuntime({
    preferenceStore: new PreferenceStore(),
    hostVersion: "1.0.20",
  });
  const thirdPartyId = `test.third-party.${Date.now()}`;
  const materialized = materializeManifest(manifest, i18n);
  const loaded = runtime.loadManifest(materialized, undefined, {
    fingerprint: "official-builtin-fingerprint",
    source: "bundled",
    verifiedBuiltin: true,
  });
  assert.equal(loaded.ok, true);

  const thirdPartyLoaded = runtime.loadManifest(
    {
      kind: "data-only",
      id: thirdPartyId,
      name: "Third Party",
      version: "1.0.0",
      engines: { "rpe-redux": 1 },
      capabilities: ["scripts"],
      scripts: [{ id: "noop", label: "Noop", steps: [{ op: "define", name: "x", value: 1 }] }],
    },
    undefined,
    { source: "installed", verifiedBuiltin: false },
  );
  assert.equal(thirdPartyLoaded.ok, true);

  try {
    const enabled = await runtime.enableAsync("builtin.official", true);
    assert.equal(enabled.ok, true, enabled.ok ? "" : enabled.reason);
    const thirdEnabled = await runtime.enableAsync(thirdPartyId, true);
    assert.equal(thirdEnabled.ok, true);

    assert.equal(runtime.disable("builtin.official").code, "builtinProtected");
    runtime.disableAll();

    const builtinSnapshot = runtime
      .list()
      .find((entry) => entry.manifest.id === "builtin.official");
    const thirdSnapshot = runtime.list().find((entry) => entry.manifest.id === thirdPartyId);
    assert.equal(builtinSnapshot?.status, "enabled");
    assert.equal(builtinSnapshot?.verifiedBuiltin, true);
    assert.equal(thirdSnapshot?.status, "disabled");
  } finally {
    runtime.unload(thirdPartyId);
    runtime.unload("builtin.official");
  }
});
