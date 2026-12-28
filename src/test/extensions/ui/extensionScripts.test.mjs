/** Verifies standalone script folders register their shortcuts and execute whole programs. */
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { connectChartApi } from "../../../core/edit/chart/api.ts";
import { connectSelectionApi } from "../../../core/edit/selection/api.ts";
import { connectTransactionApi } from "../../../core/edit/transaction/service.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { createChart } from "../../../core/global/chart/chart.ts";
import { registerBuiltinScripts } from "../../../core/scripts/builtinScripts.ts";
import { scriptRegistry } from "../../../core/scripts/scriptRegistry.ts";
import { validateStepProgram } from "../../../core/scripts/steps.ts";
import { shortcutRegistry } from "../../../core/shortcuts/registry.ts";

const scriptsRoot = new URL("../../../assets/scripts/", import.meta.url);

/** Load every shipped script folder from the source assets. */
function builtinFolders() {
  return fs
    .readdirSync(scriptsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const root = new URL(`${entry.name}/`, scriptsRoot);
      return {
        manifest: JSON.parse(fs.readFileSync(new URL("script.json", root), "utf8")),
        translations: JSON.parse(fs.readFileSync(new URL("i18n.json", root), "utf8")),
      };
    });
}

/** Bind the editor handles a chart-mutating script needs. */
function bindEditor() {
  const session = new EditorSession(createChart());
  const disconnects = [
    connectChartApi({ chart: () => session.chart }),
    connectSelectionApi({ session: () => session }),
    connectTransactionApi({ session: () => session }),
  ];
  return {
    session,
    dispose() {
      for (const disconnect of disconnects.reverse()) {
        disconnect();
      }
    },
  };
}

test("every shipped script is its own folder with valid declarative steps", () => {
  const folders = builtinFolders();
  assert.equal(folders.length, 11);
  for (const { manifest, translations } of folders) {
    assert.equal(manifest.id.length > 0, true);
    assert.equal(validateStepProgram(manifest.steps), null, manifest.id);
    assert.ok(translations.en && translations.zh, manifest.id);
  }
});

test("built-in scripts register once and automatically own their shortcut commands", () => {
  const dispose = registerBuiltinScripts(builtinFolders());
  try {
    const builtins = scriptRegistry.list().filter((script) => script.builtin === true);
    assert.equal(builtins.length, 11);
    const mirror = builtins.find((script) => script.id === "mirror-y");
    assert.ok(mirror);
    assert.equal(mirror.shortcutId, "scripts.mirror-y");
    assert.deepEqual(mirror.defaultShortcuts, [{ key: "A" }]);
    assert.deepEqual(shortcutRegistry.bindingsOf(mirror.shortcutId), [{ key: "A", modifiers: [] }]);
    for (const script of builtins) {
      assert.equal(shortcutRegistry.has(script.shortcutId), true, script.id);
    }
  } finally {
    dispose();
  }
  assert.equal(
    scriptRegistry.list().some((script) => script.builtin === true),
    false,
  );
});

test("duplicate ids and invalid steps are rejected before registration", () => {
  const dispose = scriptRegistry.register({
    id: "test.duplicate-script",
    label: "Duplicate",
    steps: [{ op: "notice", message: "hello" }],
  });
  try {
    assert.throws(
      () =>
        scriptRegistry.register({
          id: "test.duplicate-script",
          label: "Duplicate",
          steps: [{ op: "notice", message: "again" }],
        }),
      /already registered/,
    );
    assert.throws(
      () =>
        scriptRegistry.register({
          id: "test.invalid-script",
          label: "Invalid",
          steps: [{ op: "for", variable: "i", from: 0, to: 1, steps: [] }],
        }),
      /cannot become a program/,
    );
  } finally {
    dispose();
  }
});

test("whole-script runs are serialized and update the chart through one commit boundary", async () => {
  const editor = bindEditor();
  const dispose = scriptRegistry.register({
    id: "test.write-bpm-script",
    label: "Write BPM",
    steps: Array.from({ length: 200 }, (_, index) => ({
      op: "setBpm",
      action: "add",
      startTime: [index + 1, 0, 1],
      bpm: 120 + (index % 10),
    })),
  });
  try {
    let completions = 0;
    const results = await Promise.all([
      scriptRegistry.run("test.write-bpm-script", undefined, {
        onComplete: () => {
          completions += 1;
        },
      }),
      scriptRegistry.run("test.write-bpm-script", undefined, {
        onComplete: () => {
          completions += 1;
        },
      }),
    ]);
    assert.deepEqual(
      results.map((result) => result.ok),
      [true, true],
      "back-to-back runs must both commit instead of exposing a stale-plan race",
    );
    assert.equal(completions, 2);
  } finally {
    dispose();
    editor.dispose();
  }
});
