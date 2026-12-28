/**
 * The native chart picker advertises every chart package supported by import.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  CHART_BROWSER_FILE_ACCEPT,
  CHART_FILE_ACCEPT,
  CHART_FILE_EXTENSIONS,
} from "../../core/global/document/chartFormats.ts";

test("chart pickers allow JSON, PEC, PEZ, and ZIP files", () => {
  assert.deepEqual([...CHART_FILE_EXTENSIONS], ["json", "pec", "pez", "zip"]);
  assert.equal(CHART_FILE_ACCEPT, ".json,.pec,.pez,.zip");
  assert.equal(CHART_BROWSER_FILE_ACCEPT, "*/*");
});
