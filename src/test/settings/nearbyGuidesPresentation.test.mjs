/** The nearby-guides toggle shows its label and control without a description. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(
  new URL("../../core/settings/features/timeline.ts", import.meta.url),
  "utf8",
);

test("the nearby-guides setting keeps its label but no description", () => {
  const marker = 'key: "nearby-guides-only-enabled"';
  const start = source.indexOf(marker);
  assert.ok(start >= 0);
  const row = source.slice(start, source.indexOf("  },", start));
  assert.match(row, /label: "settings\.field\.nearby-guides-only-enabled\.label"/u);
  assert.doesNotMatch(row, /\bdescription:/u);
});
