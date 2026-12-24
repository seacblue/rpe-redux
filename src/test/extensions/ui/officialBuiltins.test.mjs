/** Official scripts ship as standalone folders on the declarative block vocabulary. */
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { matchRegisteredShortcut } from "../../../core/edit/shortcuts/shortcutCatalog.ts";
import { registerBuiltinScripts } from "../../../core/scripts/builtinScripts.ts";
import { validateStepProgram } from "../../../core/scripts/steps.ts";
import { shortcutRegistry } from "../../../core/shortcuts/registry.ts";

const root = new URL("../../../assets/scripts/", import.meta.url);
const folders = fs
  .readdirSync(root, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => {
    const folderRoot = new URL(`${entry.name}/`, root);
    return {
      manifest: JSON.parse(fs.readFileSync(new URL("script.json", folderRoot), "utf8")),
      translations: JSON.parse(fs.readFileSync(new URL("i18n.json", folderRoot), "utf8")),
    };
  });
const manifests = folders.map((folder) => folder.manifest);

/** Flatten every step reachable through a control-flow body. */
function allSteps(steps) {
  return steps.flatMap((step) => [
    step,
    ...(Array.isArray(step.then) ? allSteps(step.then) : []),
    ...(Array.isArray(step.else) ? allSteps(step.else) : []),
    ...(Array.isArray(step.steps) ? allSteps(step.steps) : []),
  ]);
}

test("all official scripts are standalone declarative block programs", () => {
  assert.equal(manifests.length, 11);
  for (const script of manifests) {
    assert.ok(script.steps.length > 0, script.id);
    assert.ok(
      script.steps.every((step) => step.op !== "transform"),
      script.id,
    );
    assert.equal(validateStepProgram(script.steps), null, script.id);
  }
  assert.doesNotMatch(JSON.stringify(manifests), /\bself\b|Number\(|\?\?/u);
  const assignments = JSON.stringify(manifests).match(/"op":"assign"/gu) ?? [];
  assert.equal(assignments.length, 21);
  assert.doesNotMatch(JSON.stringify(manifests), /"op":"assign","kind"/u);
});

test("MirrorY iterates selection.events directly without hard-coding an eventType", () => {
  const mirror = manifests.find((script) => script.id === "mirror-y");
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
  for (const script of manifests) {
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
  for (const folder of folders) {
    for (const language of ["en", "zh"]) {
      assert.match(folder.translations[language]["notice.notesUpdated"], /\{updated\}/u);
      assert.match(folder.translations[language]["notice.mirrorY.updated"], /\{skippedEvents\}/u);
    }
  }
});

test("MirrorY keeps its A shortcut and every built-in owns a shortcut command", () => {
  const mirror = manifests.find((script) => script.id === "mirror-y");
  assert.deepEqual(mirror?.defaultShortcuts, [{ key: "A" }]);
  const dispose = registerBuiltinScripts(folders);
  try {
    assert.equal(shortcutRegistry.bindingsOf("scripts.mirror-y")[0]?.key, "A");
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
      "scripts.mirror-y",
    );
    for (const script of manifests) {
      assert.equal(shortcutRegistry.has(`scripts.${script.id}`), true, script.id);
    }
  } finally {
    dispose();
  }
});
