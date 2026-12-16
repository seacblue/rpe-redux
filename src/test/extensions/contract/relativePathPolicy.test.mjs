/**
 * TypeScript package paths follow the same shared Windows-safe filename policy
 * as the Go intake service and Rust host: traversal, device names, trailing
 * dots/spaces, control characters, and invalid filename characters are rejected.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { isSafePackageRelativePath } from "../../../core/extensions/install.ts";

const fixtures = JSON.parse(
  readFileSync(new URL("../../fixtures/relativePathPolicy.json", import.meta.url), "utf8"),
);

test("package relative paths match the shared cross-host policy vectors", () => {
  for (const value of fixtures.accept) {
    assert.equal(
      isSafePackageRelativePath(value),
      true,
      `${JSON.stringify(value)} should be accepted`,
    );
  }
  for (const value of fixtures.reject) {
    assert.equal(
      isSafePackageRelativePath(value),
      false,
      `${JSON.stringify(value)} should be rejected`,
    );
  }
});
