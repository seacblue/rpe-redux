/** Home documentStore ordering, the published card snapshot, and sort defaults. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  HomeProjectCardsAdapter,
  getHomeProjectCardsSnapshot,
} from "../../../frontend/screens/welcome/homeProjectCards.ts";
import {
  defaultProjectDirection,
  getProjectSort,
} from "../../../frontend/screens/welcome/projectSort.ts";
import {
  buildProjectEntries,
  matchesProjectGroups,
} from "../../../frontend/screens/welcome/projects/projectEntries.ts";

function project(id, name, group = "") {
  return {
    id,
    name,
    group,
    charter: "",
    composer: "",
    level: "",
    noteCount: 0,
    revision: 1,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    size: 0,
  };
}

function actions(overrides = {}) {
  const noop = () => {};
  return {
    onOpenProject: noop,
    onExportProject: noop,
    onRename: noop,
    onCopy: noop,
    onArchive: noop,
    onDelete: noop,
    onSort: noop,
    ...overrides,
  };
}

test("every documentStore project becomes a card in the published order", () => {
  const entries = buildProjectEntries({
    projectDocuments: [project("b", "Second"), project("a", "First")],
    ...actions(),
  });
  assert.deepEqual(
    entries.map((entry) => entry.key),
    ["project:b", "project:a"],
  );
  assert.deepEqual(
    entries.map((entry) => entry.title),
    ["Second", "First"],
  );
});

test("the home card adapter publishes every loaded project", () => {
  const adapter = new HomeProjectCardsAdapter(actions());
  try {
    adapter.updateProjects([project("b", "Second"), project("a", "First")]);
    const published = getHomeProjectCardsSnapshot()?.projectDocuments ?? [];
    assert.deepEqual(
      published.map((entry) => entry.id),
      ["b", "a"],
    );
  } finally {
    adapter.dispose();
  }
});

test("welcome cards use the generated thumbnail while the detail pane uses the full-size cover", () => {
  const [entry] = buildProjectEntries({
    projectDocuments: [
      {
        ...project("thumb", "Thumbnail chart"),
        thumbnailUrl: "http://redux.localhost/thumbnail.png",
        coverUrl: "http://redux.localhost/original.png",
      },
    ],
    ...actions(),
  });
  assert.equal(entry.cover, "http://redux.localhost/thumbnail.png");
  assert.equal(entry.detailCover, "http://redux.localhost/original.png");
});

test("welcome detail falls back to the generated thumbnail without a full-size cover", () => {
  const [entry] = buildProjectEntries({
    projectDocuments: [
      {
        ...project("thumb", "Thumbnail chart"),
        thumbnailUrl: "http://redux.localhost/thumbnail.png",
      },
    ],
    ...actions(),
  });
  assert.equal(entry.cover, "http://redux.localhost/thumbnail.png");
  assert.equal(entry.detailCover, "http://redux.localhost/thumbnail.png");
});

test("group filtering keeps all groups by default and matches stored values", () => {
  const [rpe, phi] = buildProjectEntries({
    projectDocuments: [project("rpe", "RPE chart", "RPE"), project("phi", "Phi chart", "PhiEdit")],
    ...actions(),
  });
  assert.equal(matchesProjectGroups(rpe, new Set()), true);
  assert.equal(matchesProjectGroups(rpe, new Set(["RPE"])), true);
  assert.equal(matchesProjectGroups(phi, new Set(["RPE"])), false);
});

test("timestamps sort newest first and text sorts ascending by default", () => {
  assert.equal(defaultProjectDirection("created"), "desc");
  assert.equal(defaultProjectDirection("updated"), "desc");
  assert.equal(defaultProjectDirection("name"), "asc");
  assert.equal(defaultProjectDirection("composer"), "asc");
  assert.equal(defaultProjectDirection("charter"), "asc");
  assert.deepEqual(getProjectSort(), { field: "updated", direction: "desc" });
});
