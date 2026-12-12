/** Verifies recipe plan retention policy and extended script run history persistence. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  clearRecipePlans,
  consumeRecipePlan,
  peekRecipePlan,
  storeRecipePlan,
  takeRecipePlan,
} from "../../../core/extensions/recipePlans.ts";
import {
  appendScriptRun,
  scriptRunEntries,
  scriptRunEntriesForChart,
} from "../../../core/extensions/scriptRunHistory.ts";
import { values } from "../../../core/state/values.ts";

/** Minimal RuntimePlan stub sufficient for plan-pool retention tests. */
function fakePlan(tag) {
  return Object.freeze({
    beforeFingerprint: `before-${tag}`,
    afterFingerprint: `after-${tag}`,
    chart: { BPMList: [{ bpm: 120, startTime: [0, 0, 1] }], judgeLineList: [] },
    affectedObjectIds: [],
    changedObjectIds: [],
    currentObjectIds: [],
    focus: "notes",
    lineIndex: 0,
    eventLayer: 0,
    notices: [],
    intermediate: [],
  });
}

test("peekRecipePlan retains plans across reads while consumeRecipePlan and takeRecipePlan release them", () => {
  clearRecipePlans();
  try {
    const id = storeRecipePlan("owner.a", fakePlan("1"), "Test Plan", { amount: 2 });

    // Other owners cannot read or remove the plan.
    assert.equal(peekRecipePlan("owner.b", id), undefined);
    assert.equal(consumeRecipePlan("owner.b", id), undefined);

    const firstPeek = peekRecipePlan("owner.a", id);
    const secondPeek = peekRecipePlan("owner.a", id);
    assert.ok(firstPeek);
    assert.equal(firstPeek, secondPeek);
    assert.equal(firstPeek.label, "Test Plan");
    assert.deepEqual(firstPeek.params, { amount: 2 });

    const consumed = consumeRecipePlan("owner.a", id);
    assert.equal(consumed, firstPeek);
    assert.equal(peekRecipePlan("owner.a", id), undefined);
    assert.equal(consumeRecipePlan("owner.a", id), undefined);

    const legacyId = storeRecipePlan("owner.a", fakePlan("legacy"), "Legacy Take", {});
    const taken = takeRecipePlan("owner.a", legacyId);
    assert.equal(taken?.id, legacyId);
    assert.equal(peekRecipePlan("owner.a", legacyId), undefined);
  } finally {
    clearRecipePlans();
  }
});

test("recipe plan pool keeps up to 32 entries and expires entries past the 15 minute TTL", () => {
  clearRecipePlans();
  const realNow = Date.now;
  let now = 1_700_000_000_000;
  Date.now = () => now;
  try {
    const ids = [];
    for (let index = 0; index < 35; index += 1) {
      now += 10;
      ids.push(storeRecipePlan("owner.pool", fakePlan(String(index)), `Plan ${index}`, {}));
    }

    // Oldest 3 are evicted; newest 32 remain readable.
    for (const evicted of ids.slice(0, 3)) {
      assert.equal(peekRecipePlan("owner.pool", evicted), undefined);
    }
    for (const retained of ids.slice(3)) {
      assert.ok(peekRecipePlan("owner.pool", retained));
    }

    const ttlTarget = ids.at(-1);
    const createdAt = peekRecipePlan("owner.pool", ttlTarget).createdAt;

    // Still alive at 14m 59s.
    now = createdAt + 14 * 60_000 + 59_000;
    assert.ok(peekRecipePlan("owner.pool", ttlTarget));

    // Expired past 15m: peek deletes it and returns undefined.
    now = createdAt + 15 * 60_000 + 1;
    assert.equal(peekRecipePlan("owner.pool", ttlTarget), undefined);
    // Even if the clock moves back, the expired plan was deleted on peek.
    now = createdAt;
    assert.equal(consumeRecipePlan("owner.pool", ttlTarget), undefined);

    // Expired consume also deletes and returns undefined.
    const secondTarget = ids.at(-2);
    const secondCreatedAt = peekRecipePlan("owner.pool", secondTarget).createdAt;
    now = secondCreatedAt + 15 * 60_000 + 1;
    assert.equal(consumeRecipePlan("owner.pool", secondTarget), undefined);
  } finally {
    Date.now = realNow;
    clearRecipePlans();
  }
});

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
