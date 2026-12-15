/** The inspection facade returns the same located issues as the editor scan. */
import assert from "node:assert/strict";
import test from "node:test";
import { inspectChartSnapshot } from "../../../core/api/chartInspect.ts";

function chart() {
  return {
    META: { name: "Inspect" },
    BPMList: [{ bpm: 120, startTime: [0, 0, 1] }],
    judgeLineList: [
      {
        id: "line-1",
        Name: "Line 1",
        notes: [
          {
            id: "note-early",
            type: 1,
            startTime: [-1, 0, 1],
            endTime: [-1, 0, 1],
            positionX: 0,
          },
        ],
        eventLayers: [],
      },
    ],
  };
}

test("chart inspection counts located negative-beat issues", () => {
  const result = inspectChartSnapshot(chart(), "fp-1");
  assert.equal(result.chartFingerprint, "fp-1");
  assert.ok(result.issues.length >= 1);
  assert.ok(result.counts["negative-beat"] >= 1);
  assert.equal(result.counts.overlap, 0);
  assert.ok(result.issues.every((issue) => issue.lineId === "line-1"));
});

test("checks can disable a kind", () => {
  const result = inspectChartSnapshot(chart(), null, {
    checks: { "negative-beat": false },
  });
  assert.equal(result.counts["negative-beat"], 0);
});

test("missing resources become located issues for the same inspection", () => {
  const value = chart();
  value.META.background = "missing-background.png";
  const result = inspectChartSnapshot(
    value,
    null,
    {},
    {
      assets: new Map(),
      chartName: "chart.rpe",
    },
  );
  const issue = result.issues.find((entry) => entry.kind === "missing-resource");
  assert.ok(issue);
  assert.equal(issue.resourceName, "missing-background.png");
  assert.equal(issue.resourceKind, "image");
  assert.equal(result.counts["missing-resource"], 1);
});
