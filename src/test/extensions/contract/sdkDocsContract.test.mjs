/**
 * Guards SDK, extension platform, and Code Cell documentation against contract drift.
 *
 * Cross-checks the maintained English and Chinese documentation against the
 * runtime capability vocabulary, method registry, sandbox surface, and AI guide
 * filter so removed methods, stale capability counts, or leaked internal notes
 * fail fast in `npm run check`.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { EXTENSION_CAPABILITIES } from "../../../core/extensions/capabilities.ts";
import * as methodRegistry from "../../../core/extensions/methodRegistry.ts";
import { filterAiGuide } from "../../../core/edit/codecell/aiGuide.ts";
import { EDITING_FEATURES } from "../../../core/settings/editingFeatureKeys.ts";

const ROOT = resolve(fileURLToPath(new URL("../../../..", import.meta.url)));
const HAN = /[\p{Script=Han}]/u;

/** Read a repository file with normalized LF newlines. */
function readRepoFile(...segments) {
  return readFileSync(join(ROOT, ...segments), "utf8").replace(/\r\n/gu, "\n");
}

/** Collect all Markdown files directly inside a repository directory. */
function markdownIn(...segments) {
  const dir = join(ROOT, ...segments);
  return readdirSync(dir)
    .filter((name) => name.endsWith(".md"))
    .sort()
    .map((name) => ({
      path: [...segments, name].join("/"),
      content: readFileSync(join(dir, name), "utf8").replace(/\r\n/gu, "\n"),
    }));
}

test("capability counts and full vocabulary stay aligned with EXTENSION_CAPABILITIES", () => {
  const total = EXTENSION_CAPABILITIES.length;
  const grantable = EXTENSION_CAPABILITIES.filter((name) => name !== "host.patch").length;
  assert.equal(total, 38);
  assert.equal(grantable, 37);

  const extensionsEn = readRepoFile("docs", "extensions.md");
  const extensionsZh = readRepoFile("docs", "extensions-zh.md");
  const sdkCapsEn = readRepoFile("docs-sdk", "en", "capabilities.md");
  const sdkCapsZh = readRepoFile("docs-sdk", "zh", "capabilities.md");

  assert.match(
    extensionsEn,
    new RegExp(`${grantable}\\s+grantable[\\s\\S]{0,80}${total}`, "u"),
    "docs/extensions.md must report the exact grantable and total capability counts",
  );
  assert.match(
    extensionsZh,
    new RegExp(`共\\s*${total}\\s*项[\\s\\S]{0,40}${grantable}\\s*项可授予`, "u"),
    "docs/extensions-zh.md must report the exact total and grantable capability counts",
  );
  assert.match(
    sdkCapsZh,
    new RegExp(`共\\s*${total}\\s*项[：:]\\s*${grantable}\\s*项可授予`, "u"),
    "docs-sdk/zh/capabilities.md must report the exact total and grantable capability counts",
  );
  assert.match(
    sdkCapsEn,
    new RegExp(`${total}\\s+names[\\s\\S]{0,40}${grantable}\\s+grantable`, "u"),
    "docs-sdk/en/capabilities.md must report the exact total and grantable capability counts",
  );

  for (const capability of EXTENSION_CAPABILITIES) {
    assert.ok(
      extensionsEn.includes(`\`${capability}\``),
      `docs/extensions.md is missing capability ${capability}`,
    );
    assert.ok(
      extensionsZh.includes(`\`${capability}\``),
      `docs/extensions-zh.md is missing capability ${capability}`,
    );
  }
});

test("sdk/llm-guide.md stays English-only, accurate, and covers core Code Cell methods", () => {
  const guide = readRepoFile("sdk", "llm-guide.md");

  assert.equal(
    HAN.test(guide),
    false,
    "sdk/llm-guide.md must not contain Chinese text or internal audit memos",
  );
  assert.equal(
    /0\.\.4/u.test(guide),
    false,
    "sdk/llm-guide.md must not claim base event layers are 0..4",
  );
  assert.match(guide, /Base layers are `0\.\.3`/u);
  assert.equal(
    /recipe\.plan\([\s\S]{0,120}\bsteps\s*:/u.test(guide),
    false,
    "sdk/llm-guide.md must not document fabricated recipe.plan({ steps })",
  );
  assert.match(
    guide,
    /redux\.recipe\.plan\(request:\s*\{[\s\S]{0,80}request:\s*ChartTransactionRequest/u,
  );
  assert.equal(
    /chart\.snapshot\(\)[^.\n]*directly/iu.test(guide),
    false,
    "sdk/llm-guide.md must document that chart.snapshot() returns ApiResult",
  );

  const requiredSignatures = [
    "redux.capabilities(",
    "redux.chart.snapshot(",
    "redux.chart.metadata(",
    "redux.chart.readAll",
    "redux.chart.lineSummaries(",
    "redux.chart.lineGroups(",
    "redux.chart.range(",
    "redux.chart.beats.add(",
    "redux.chart.beats.addFraction(",
    "redux.chart.beats.subtract(",
    "redux.preview.frame(",
    "redux.preview.frameData(",
    "redux.hitTest.geometry(",
    "redux.recipe.plan(",
    "redux.transaction.undoSelf(",
    "redux.playback.state(",
  ];
  for (const snippet of requiredSignatures) {
    assert.ok(guide.includes(snippet), `sdk/llm-guide.md is missing signature: ${snippet}`);
  }

  assert.ok(
    Array.isArray(methodRegistry.CODE_CELL_METHODS) && methodRegistry.CODE_CELL_METHODS.length >= 5,
    "methodRegistry.CODE_CELL_METHODS must export the registered Code Cell methods",
  );
  for (const entry of methodRegistry.CODE_CELL_METHODS) {
    const key = methodRegistry.methodKey(entry.handle, entry.method);
    const token = key === "capabilities" ? "redux.capabilities(" : `redux.${key}`;
    assert.ok(guide.includes(token), `sdk/llm-guide.md is missing CODE_CELL_METHODS entry: ${key}`);
  }
});

test("filterAiGuide trims high-risk Code Cell switches while staying backwards compatible", () => {
  const guide = readRepoFile("sdk", "llm-guide.md");
  const allEditingEnabled = Object.fromEntries(EDITING_FEATURES.map((feature) => [feature, true]));

  // Backwards compatibility: omitting high-risk keys leaves those passages visible.
  const defaultVisible = filterAiGuide(guide, allEditingEnabled);
  assert.ok(defaultVisible.includes("delete?: readonly string[]; // requires allowLineDeletion"));
  assert.ok(defaultVisible.includes("`lines.delete` removes lines by id"));
  assert.ok(defaultVisible.includes("addAsset(name: string"));
  assert.equal(/<!--\s*\/?ai-(?:block|line):/u.test(defaultVisible), false);

  // Disabling the high-risk switches hides lines.delete and asset mutation signatures/blocks.
  const restricted = filterAiGuide(guide, {
    ...allEditingEnabled,
    allowLineDeletion: false,
    allowAssetMutation: false,
  });
  assert.equal(restricted.includes("requires allowLineDeletion"), false);
  assert.equal(restricted.includes("`lines.delete` removes lines by id"), false);
  assert.equal(restricted.includes("addAsset(name: string"), false);
  assert.equal(restricted.includes("removeAsset(name: string"), false);
});

test("extension and SDK docs do not recommend removed methods or broken examples", () => {
  const registryKeys = new Set(
    methodRegistry.EXTENSION_METHODS.map((entry) =>
      methodRegistry.methodKey(entry.handle, entry.method),
    ),
  );
  const removedFromRegistry = [
    "values.getHandle",
    "values.byId.snapshot",
    "values.byId.subscribeAll",
    "toolbar.bindings",
    "toolbar.shortcutText",
    "layout.anchors",
  ];
  for (const key of removedFromRegistry) {
    assert.equal(registryKeys.has(key), false, `${key} should remain unregistered for packages`);
  }

  // Confirm sandbox.ts enforces the same omissions on the package surface.
  const sandboxSource = readRepoFile("src", "core", "extensions", "sandbox.ts");
  assert.match(sandboxSource, /Omit<ReduxApi\["values"\],\s*"getHandle"/u);
  assert.match(sandboxSource, /"subscribeAll"\s*\|\s*"snapshot"/u);
  assert.match(sandboxSource, /"bindings"\s*\|\s*"shortcutText"/u);
  assert.match(sandboxSource, /"openChangelog"\s*\|\s*"openGuide"/u);

  const enDocs = [
    { path: "sdk/README.md", content: readRepoFile("sdk", "README.md") },
    { path: "docs/extensions.md", content: readRepoFile("docs", "extensions.md") },
    ...markdownIn("docs-sdk", "en"),
  ];
  const allDocs = [
    ...enDocs,
    { path: "docs/extensions-zh.md", content: readRepoFile("docs", "extensions-zh.md") },
    ...markdownIn("docs-sdk", "zh"),
  ];

  for (const doc of enDocs) {
    assert.equal(HAN.test(doc.content), false, `${doc.path} must not contain Han characters`);
  }

  const forbiddenPatterns = [
    [/\bvalues\.getHandle\b/u, "removed values.getHandle"],
    [/\bbyId\.snapshot\b/u, "removed values.byId.snapshot"],
    [/\bsubscribeAll\b/u, "removed values.byId.subscribeAll"],
    [/\btoolbar\.bindings\b/u, "removed toolbar.bindings"],
    [/\bshortcutText\s*\(/u, "removed toolbar.shortcutText"],
    [/\blayout\.anchors\b/u, "host-only layout.anchors"],
    [/\bapi\.availability\s*\(/u, "non-existent api.availability()"],
    [/\bP[0-3]\b/u, "internal milestone label"],
  ];

  for (const doc of allDocs) {
    for (const [pattern, label] of forbiddenPatterns) {
      assert.equal(pattern.test(doc.content), false, `${doc.path} must not mention ${label}`);
    }
  }

  // Specific regression checks from the SDK documentation audit.
  const placeNoteEn = readRepoFile("docs-sdk", "en", "place-note.md");
  const placeNoteZh = readRepoFile("docs-sdk", "zh", "place-note.md");
  assert.equal(/lines`\s+has no delete operation/iu.test(placeNoteEn), false);
  assert.equal(/lines`\s*没有删除操作/u.test(placeNoteZh), false);
  assert.ok(placeNoteEn.includes("lines.delete"));
  assert.ok(placeNoteZh.includes("lines.delete"));

  const designEn = readRepoFile("docs-sdk", "en", "design-system.md");
  assert.match(designEn, /await\s+context\.api\.theme\.subscribe\(\(\)\s*=>/u);
  assert.equal(/const\s+\w+\s*=\s*context\.api\.theme\.subscribe/u.test(designEn), false);

  const examplesEn = readRepoFile("docs-sdk", "en", "examples.md");
  assert.match(examplesEn, /registerPanel\(\{[\s\S]{0,120}kind:\s*"element"/u);
  assert.ok(examplesEn.includes("panel.dispose()"));

  const persistenceZh = readRepoFile("docs-sdk", "zh", "persistence.md");
  assert.match(persistenceZh, /await\s+context\.api\.values\.define\(/u);

  const extensionsEn = readRepoFile("docs", "extensions.md");
  const extensionsZh = readRepoFile("docs", "extensions-zh.md");
  assert.ok(extensionsEn.includes("`chart:changed`"));
  assert.ok(extensionsZh.includes("`chart:changed`"));
});
