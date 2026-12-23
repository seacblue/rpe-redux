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
import { scriptRegistry } from "../../../core/extensions/scripts.ts";
import { shortcutRegistry } from "../../../core/shortcuts/registry.ts";
import { validateStepProgram } from "../../../core/scripts/steps.ts";
import { PreferenceStore } from "../../../core/state/preferences.ts";

const root = new URL("../../../assets/extensions/builtin.official/", import.meta.url);
const manifest = JSON.parse(fs.readFileSync(new URL("manifest.json", root), "utf8"));
const i18n = JSON.parse(fs.readFileSync(new URL("i18n.json", root), "utf8"));

/** Flatten every step reachable through a control-flow body. */
function allSteps(steps) {
  return steps.flatMap((step) => [
    step,
    ...(Array.isArray(step.then) ? allSteps(step.then) : []),
    ...(Array.isArray(step.else) ? allSteps(step.else) : []),
    ...(Array.isArray(step.steps) ? allSteps(step.steps) : []),
  ]);
}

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

test("MirrorY iterates selection.events directly without hard-coding an eventType", () => {
  const mirror = manifest.scripts.find((script) => script.id === "mirror-y");
  const steps = allSteps(mirror.steps);
  const noteLoop = steps.find((step) => step.op === "forEach" && step.source?.name === "notes");
  assert.equal(noteLoop?.binding, "note");
  const noteAssign = allSteps(noteLoop?.steps ?? []).find((step) => step.op === "assign");
  assert.deepEqual(noteAssign?.target, {
    kind: "member",
    receiver: { kind: "identifier", name: "note" },
    name: "positionX",
  });
  assert.deepEqual(noteAssign?.value?.value, {
    kind: "member",
    receiver: { kind: "identifier", name: "note" },
    name: "positionX",
  });
  const eventLoop = steps.find(
    (step) =>
      step.op === "forEach" &&
      step.source?.kind === "member" &&
      step.source.receiver?.kind === "selection" &&
      step.source.name === "events",
  );
  assert.equal(eventLoop?.binding, "event");
  assert.equal(
    steps.some((step) => step.op === "forEach" && step.source?.method === "filter"),
    false,
  );
  assert.equal(JSON.stringify(mirror.steps).includes("eventType"), false);
  assert.equal(JSON.stringify(mirror.steps).includes("moveXEvents"), false);
  assert.match(JSON.stringify(mirror.steps), /"method":"isNumber"/u);
  assert.match(JSON.stringify(mirror.steps), /notice\.mirrorY\.updated/);
});

test("every official script guards an empty selection and reports counts", () => {
  for (const script of manifest.scripts) {
    assert.equal(validateStepProgram(script.steps), null, script.id);
    const messages = allSteps(script.steps)
      .filter((step) => step.op === "notice")
      .map((step) => step.message?.key);
    assert.ok(
      messages.includes(script.id === "mirror-y" ? "notice.noObjects" : "notice.noNotes"),
      script.id,
    );
    assert.ok(
      messages.includes(
        script.id === "mirror-y" ? "notice.mirrorY.updated" : "notice.notesUpdated",
      ),
      script.id,
    );
    assert.equal(messages.includes("notice.success"), false, script.id);
  }
  for (const language of ["en", "zh"]) {
    assert.match(i18n[language]["notice.notesUpdated"], /\{updated\}/u);
    assert.match(i18n[language]["notice.notesUpdated"], /\{unchanged\}/u);
    assert.match(i18n[language]["notice.mirrorY.updated"], /\{skippedEvents\}/u);
  }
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
