/** Official built-ins stay on the host-owned declarative block vocabulary. */
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { redux } from "../../../core/api/index.ts";
import { matchRegisteredShortcut } from "../../../core/edit/shortcuts/shortcutCatalog.ts";
import { dataOnlyDefinition } from "../../../core/extensions/extensionRuntimeSupport.ts";
import { projectScript } from "../../../core/extensions/scriptProjection.ts";
import { scriptRegistry } from "../../../core/extensions/scripts.ts";
import { shortcutRegistry } from "../../../core/shortcuts/registry.ts";

const root = new URL("../../../assets/extensions/builtin.official/", import.meta.url);
const manifest = JSON.parse(fs.readFileSync(new URL("manifest.json", root), "utf8"));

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
  assert.equal(assignments.length, 14);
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
