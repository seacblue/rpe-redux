/** Home documentStore detail rules: no fabricated card, explicit selection, guarded actions. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  canOperateOnProjectEntry,
  projectDetailState,
  nextProjectSelection,
  resolveProjectSelection,
} from "../../../frontend/screens/welcome/projects/projectDetailState.ts";

/** Minimal documentStore entry for selector tests; the selectors only read `key`. */
function entry(key) {
  return {
    key,
    title: key,
    composer: "",
    charter: "",
    level: "",
    cover: "",
    audio: null,
    source: { kind: "project", project: { id: key } },
  };
}

test("an empty documentStore keeps the permanent detail prompt", () => {
  assert.equal(projectDetailState([], null), "prompt");
  assert.equal(projectDetailState([], entry("project:a")), "prompt");
});

test("a selection outside the current list falls back to the prompt", () => {
  assert.equal(projectDetailState([entry("project:a")], entry("project:b")), "prompt");
});

test("a populated documentStore without a selection shows the select prompt", () => {
  assert.equal(projectDetailState([entry("project:a")], null), "prompt");
});

test("a real selection shows the chart detail card", () => {
  assert.equal(projectDetailState([entry("project:a")], entry("project:a")), "detail");
});

test("selection never falls back to the first chart", () => {
  const entries = [entry("project:a"), entry("project:b")];
  assert.equal(resolveProjectSelection(entries, null), null);
  assert.equal(resolveProjectSelection(entries, "project:missing"), null);
  assert.equal(resolveProjectSelection(entries, "project:b")?.key, "project:b");
});

test("only a real entry can run export, delete, or open", () => {
  assert.equal(canOperateOnProjectEntry(null), false);
  assert.equal(canOperateOnProjectEntry(entry("project:a")), true);
});

test("clicking the selected chart again returns to the welcome panel", () => {
  assert.equal(nextProjectSelection("project:a", "project:a", true), null);
  assert.equal(nextProjectSelection("project:a", "project:b", true), "project:b");
  assert.equal(nextProjectSelection(null, "project:a", true), "project:a");
});

test("context-menu selection never toggles the current chart", () => {
  assert.equal(nextProjectSelection("project:a", "project:a", false), "project:a");
  assert.equal(nextProjectSelection(null, "project:a", false), "project:a");
});
