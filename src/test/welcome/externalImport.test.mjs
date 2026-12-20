/**
 * Regression coverage for browser archive routing between external and RPE
 * chart importers.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  externalImportResult,
  unsupportedChartImportError,
} from "../../frontend/screens/welcome/browserImportRouting.ts";

test("regular RPE ZIP files fall through the external browser importer", async () => {
  assert.equal(externalImportResult(null), null);
  assert.deepEqual(externalImportResult("project-1"), ["project-1"]);
});

test("an import that no chart importer can handle has a user-facing failure code", () => {
  const error = unsupportedChartImportError(["mystery.bin"]);

  assert.equal(error.name, "UnsupportedChartImportError");
  assert.equal(error.code, "unsupported_chart_format");
  assert.equal(error.message, "No chart importer supports the selected file(s).");
});
