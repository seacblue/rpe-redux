/** Verifies the editor-owned flat folder contract for non-line chart elements. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  addElementGroup,
  elementGroupIndex,
  elementGroupNames,
  renameElementGroup,
} from "../../../core/global/chart/elementGroups.ts";

function chart(extra = {}) {
  return { META: {}, BPMList: [], ...extra };
}

test("missing element folder metadata reads as one default folder", () => {
  assert.deepEqual(elementGroupNames(chart(), "noiseAreas"), [""]);
  assert.deepEqual(elementGroupNames(chart(), "mediaElements"), [""]);
  assert.equal(elementGroupIndex(undefined), 0);
  assert.equal(elementGroupIndex({ Group: "invalid" }), 0);
  assert.equal(elementGroupIndex({ Group: 2 }), 2);
});

test("adding an element folder persists the per-kind names and avoids duplicates", () => {
  const first = addElementGroup(chart(), "noiseAreas", "Folder 2");
  const second = addElementGroup(first, "noiseAreas", "Folder 2");
  const media = addElementGroup(second, "mediaElements", "Media");

  assert.deepEqual(first.reduxNoiseAreaGroups, ["", "Folder 2"]);
  assert.deepEqual(second.reduxNoiseAreaGroups, ["", "Folder 2", "Folder 2 2"]);
  assert.deepEqual(media.reduxMediaElementGroups, ["", "Media"]);
  assert.deepEqual(media.reduxNoiseAreaGroups, ["", "Folder 2", "Folder 2 2"]);
});

test("renaming an element folder sanitizes punctuation and keeps names unique", () => {
  const source = {
    ...chart(),
    reduxNoiseAreaGroups: ["", "FX", "FX 2"],
  };
  const renamed = renameElementGroup(source, "noiseAreas", 1, " FX 2,() ");
  assert.deepEqual(renamed.reduxNoiseAreaGroups, ["", "FX 2 2", "FX 2"]);
  assert.deepEqual(source.reduxNoiseAreaGroups, ["", "FX", "FX 2"]);
  assert.throws(() => renameElementGroup(source, "noiseAreas", 8, "Other"), /out of range/u);
});
