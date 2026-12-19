/** Verifies extended script run history persistence. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  appendScriptRun,
  scriptRunEntries,
  scriptRunEntriesForChart,
} from "../../../core/extensions/scriptRunHistory.ts";
import { values } from "../../../core/state/values.ts";

test("scriptRunHistory stores extended metadata, truncates long fields, and filters by chartId", () => {
  const previous = values.byId.get("script-run-history");
  values.byId.set("script-run-history", "[]");
  try {
    const longError = "E".repeat(2000);
    const longChartName = "N".repeat(600);

    assert.equal(
      appendScriptRun({
        at: 1000,
        owner: "ext.one",
        scriptId: "s1",
        params: { step: 1 },
        affectedCount: 4,
        status: "committed",
        chartId: "chart-alpha",
        chartName: "Alpha Chart",
        durationMs: 12.5,
        counts: { lines: 2, notes: 40, events: 18 },
      }),
      true,
    );
    assert.equal(
      appendScriptRun({
        at: 2000,
        owner: "ext.one",
        scriptId: "s2",
        params: {},
        affectedCount: 0,
        status: "failed",
        chartId: "chart-beta",
        chartName: longChartName,
        error: longError,
        diagnosticCode: "type.mismatch",
        durationMs: 3,
      }),
      true,
    );
    assert.equal(
      appendScriptRun({
        at: 3000,
        owner: "ext.two",
        scriptId: "s3",
        params: {},
        affectedCount: 1,
        status: "unchanged",
        chartId: "chart-alpha",
        counts: { lines: 1, notes: 0, events: 5 },
      }),
      true,
    );

    const all = scriptRunEntries();
    assert.equal(all.length, 3);
    assert.equal(all[0].scriptId, "s3");
    assert.equal(all[1].scriptId, "s2");
    assert.equal(all[1].chartName.length, 256);
    assert.equal(all[1].error.length, 1024);
    assert.equal(all[1].diagnosticCode, "type.mismatch");
    assert.equal(all[2].durationMs, 12.5);
    assert.deepEqual(all[2].counts, { lines: 2, notes: 40, events: 18 });
    assert.equal(Object.isFrozen(all[2]), true);
    assert.equal(Object.isFrozen(all[2].counts), true);

    const alpha = scriptRunEntriesForChart("chart-alpha");
    assert.deepEqual(
      alpha.map((entry) => entry.scriptId),
      ["s3", "s1"],
    );
    assert.deepEqual(scriptRunEntriesForChart("   "), []);
    assert.deepEqual(scriptRunEntriesForChart("missing"), []);
  } finally {
    values.byId.set("script-run-history", previous);
  }
});

test("scriptRunHistory decodes legacy entries and sanitizes oversized or malformed persisted fields", () => {
  const previous = values.byId.get("script-run-history");
  try {
    values.byId.set(
      "script-run-history",
      JSON.stringify([
        {
          at: 100,
          owner: "legacy.owner",
          scriptId: "legacy.script",
          params: { x: 1 },
          affectedCount: 2,
          status: "committed",
        },
        {
          at: 200,
          owner: "ext.owner",
          scriptId: "ext.script",
          params: {},
          affectedCount: 0,
          status: "failed",
          chartId: "  chart-legacy  ",
          chartName: "C".repeat(500),
          error: "X".repeat(2000),
          diagnosticCode: "name.unknown",
          durationMs: -5,
          counts: { lines: 1, notes: "bad", events: 2 },
        },
      ]),
    );

    const entries = scriptRunEntries();
    assert.equal(entries.length, 2);

    const legacy = entries[0];
    assert.equal(legacy.scriptId, "legacy.script");
    assert.equal("chartId" in legacy, false);
    assert.equal("chartName" in legacy, false);
    assert.equal("error" in legacy, false);
    assert.equal("diagnosticCode" in legacy, false);
    assert.equal("durationMs" in legacy, false);
    assert.equal("counts" in legacy, false);

    const cleaned = entries[1];
    assert.equal(cleaned.chartId, "chart-legacy");
    assert.equal(cleaned.chartName.length, 256);
    assert.equal(cleaned.error.length, 1024);
    assert.equal(cleaned.diagnosticCode, "name.unknown");
    assert.equal("durationMs" in cleaned, false);
    assert.equal("counts" in cleaned, false);

    assert.equal(scriptRunEntriesForChart("chart-legacy").length, 1);
  } finally {
    values.byId.set("script-run-history", previous);
  }
});
