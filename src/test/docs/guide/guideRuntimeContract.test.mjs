/**
 * Guards sdk/llm-guide.md against drift from the live Code Cell contract.
 *
 * The guide is the only contract an AI client reads before writing a cell, so
 * its capability table and public recipe/transaction shapes must agree with
 * the runtime definitions rather than drift into a second, stale contract.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { codeCellCapabilities } from "../../../core/codecell/profiles.ts";

const ROOT = resolve(fileURLToPath(new URL("../../../..", import.meta.url)));
const GUIDE = readFileSync(join(ROOT, "sdk", "llm-guide.md"), "utf8").replace(/\r\n/g, "\n");

/** Read the capabilities of one profile row in the guide's table. */
function documentedCapabilities(profile) {
  const label = profile === "write" ? "`write` (default)" : "`read`";
  const line = GUIDE.split("\n").find((entry) => entry.startsWith(`| ${label} |`));
  assert.ok(line, `the guide must have a ${profile} profile row`);
  const capabilitiesCell = line.split("|")[2] ?? "";
  return [...capabilitiesCell.matchAll(/`([^`]+)`/g)].map((match) => match[1]).sort();
}

test("the guide capability table matches the default Code Cell profiles", () => {
  assert.deepEqual(documentedCapabilities("read"), [...codeCellCapabilities("read")].sort());
  assert.deepEqual(documentedCapabilities("write"), [...codeCellCapabilities("write")].sort());
  assert.ok(!documentedCapabilities("write").includes("assets.write"));
  assert.ok(
    GUIDE.includes("`assets.write` is not part of either default list"),
    "the guide must not present assets.write as a default grant",
  );
  assert.ok(
    codeCellCapabilities("write", { allowAssetMutation: true }).includes("assets.write") &&
      GUIDE.includes("only when `assets.write` is granted by the separate asset-mutation switch"),
    "the guide must describe the separate asset-mutation grant",
  );
  for (const profile of ["read", "write"]) {
    assert.ok(documentedCapabilities(profile).includes("playback.read"));
  }
  assert.match(GUIDE, /`playback\.control`/u);
  assert.match(GUIDE, /calling a denied method rejects with `capabilityDenied`/u);
});

test("the guide documents the current recipe request shape and lifecycle", () => {
  const requestBlock = GUIDE.match(/interface RecipePlanRequest \{([\s\S]*?)\n\}/u)?.[1];
  assert.ok(requestBlock, "the guide must define RecipePlanRequest");
  assert.match(requestBlock, /request: ChartTransactionRequest/u);
  assert.match(requestBlock, /params\?:/u);
  assert.doesNotMatch(requestBlock, /\bsteps\b/u);
  assert.doesNotMatch(GUIDE, /steps: readonly ExtensionScriptStep\[\]/u);
  assert.match(GUIDE, /redux\.recipe\.plan\(request: RecipePlanRequest\)/u);
  assert.match(GUIDE, /redux\.recipe\.previewFrame\(/u);
  assert.match(GUIDE, /A plan id belongs to the cell that created it/u);
  assert.match(GUIDE, /not a named reusable script/u);
  assert.match(GUIDE, /workbench_scripts_list/u);
  assert.match(GUIDE, /workbench_script_preview/u);
  assert.match(GUIDE, /Workbench scripts and MCP/u);
  assert.match(GUIDE, /redux\.media\.render/u);
  assert.match(GUIDE, /redux\.chart\.schema/u);
  assert.match(GUIDE, /legacy `redux\.recipe` handle is deprecated/u);
  assert.doesNotMatch(GUIDE, /recipe_save|recipe_remove/u);
  assert.match(GUIDE, /AI collaborator presence/u);
  assert.match(GUIDE, /Collaboration rooms/u);
  assert.match(GUIDE, /AI-assisted editing is disabled while a collaboration room is open/u);
});

test("the guide keeps the timing collection, read-only playback, and undo boundary", () => {
  assert.match(
    GUIDE,
    /type ChartReadCollection = "metadata" \| "timing" \| "lines" \| "notes" \| "events";/u,
  );
  assert.match(GUIDE, /redux\.playback\.state\(\): Promise<ApiResult<PlaybackState>>;/u);
  assert.match(GUIDE, /redux\.transaction\.undoSelf\(/u);
  assert.match(GUIDE, /calling them rejects with `capabilityDenied`/u);
});
