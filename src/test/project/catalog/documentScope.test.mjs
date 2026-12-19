/**
 * Project project scopes: the transport binds one id and the capability gate
 * refuses asset writes aimed at any other project.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { collectDocumentPages, project } from "../../../core/api/project.ts";
import { editorDocumentId } from "../../../core/edit/state/publishedValues.ts";
import { gateExtensionApi } from "../../../core/extensions/capabilityGate.ts";
import { ProjectDocumentStore } from "../../../core/global/documentStore/client.ts";

/** A facade-shaped API whose documentStore records every project-bound asset call. */
function fakeApi(calls) {
  const scope = (id) => ({
    id,
    get: async () => ({ ok: true, value: { document: { id, name: "Current" } } }),
    update: async () => ({ ok: true, value: { document: { id, name: "Current" } } }),
    remove: async () => ({ ok: true, value: { deleted: true } }),
    duplicate: async () => ({ ok: true, value: { document: { id, name: "Copy" } } }),
    assets: async () => ({ ok: true, value: { assets: [] } }),
    asset: async () => ({ ok: true, value: new Uint8Array([1]) }),
    addAsset: async (name) => {
      calls.push({ op: "addAsset", id, name });
      return {
        ok: true,
        value: { asset: { name, hash: "hash", size: 1 }, document: { id, name: "Current" } },
      };
    },
    removeAsset: async (name) => {
      calls.push({ op: "removeAsset", id, name });
      return { ok: true, value: { removed: true, document: { id, name: "Current" } } };
    },
    revisions: async () => ({ ok: true, value: { revisions: [] } }),
    createRevision: async () => ({ ok: true, value: { revision: { id: 1 } } }),
    revision: async (revisionId) => ({
      ok: true,
      value: { revision: { id: revisionId, projectId: id, label: "r", createdAt: "", size: 0 } },
    }),
    removeRevision: async () => ({ ok: true, value: { deleted: true } }),
  });
  return {
    version: "test",
    chart: {},
    transaction: {},
    selection: {},
    document: {},
    playback: {},
    settings: {},
    toolbar: {},
    sidebar: {},
    contextMenu: {},
    values: {},
    shortcuts: {},
    diagnostics: {},
    hitTest: {},
    preview: {},
    help: {},
    extensions: {},
    project: {
      list: async () => ({ ok: true, value: { documents: [], total: 0 } }),
      create: async () => ({ ok: true, value: {} }),
      createRaw: async () => ({ ok: true, value: {} }),
      document: scope,
    },
  };
}

test("the public project handle requires an explicit document id", () => {
  const previous = editorDocumentId.get();
  try {
    editorDocumentId.set("project-a");
    assert.equal("current" in project, false);
    assert.equal(project.document("project-b").id, "project-b");
  } finally {
    editorDocumentId.set(previous);
  }
});

test("collectDocumentPages drains every page and deduplicates ids", async () => {
  const data = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }, { id: "e" }];
  let calls = 0;
  const items = await collectDocumentPages(
    async (offset, limit) => {
      calls += 1;
      return { items: data.slice(offset, offset + limit), total: data.length };
    },
    (item) => item.id,
    2,
  );

  assert.deepEqual(
    items.map((item) => item.id),
    ["a", "b", "c", "d", "e"],
  );
  assert.equal(calls, 3);
});

test("ProjectDocumentStore.scope keeps every call on its captured project", async () => {
  const documentStore = new ProjectDocumentStore("http://127.0.0.1:47821");
  const calls = [];
  documentStore.get = async (id) => {
    calls.push({ op: "get", id });
    return { document: { id } };
  };
  documentStore.addAsset = async (id, name) => {
    calls.push({ op: "addAsset", id, name });
    return { asset: { name, hash: "hash", size: 1 }, document: { id } };
  };

  const document = documentStore.scope("project-a");
  assert.equal(document.id, "project-a");
  await document.get();
  await document.addAsset("cover.png", new Uint8Array([1, 2]));

  assert.deepEqual(calls, [
    { op: "get", id: "project-a" },
    { op: "addAsset", id: "project-a", name: "cover.png" },
  ]);
  assert.throws(() => documentStore.scope(" "), RangeError);
});

test("a gated documentStore rejects asset writes to another project", () => {
  const calls = [];
  const gated = gateExtensionApi(
    fakeApi(calls),
    new Set(["project.read", "assets.write"]),
    "cell.test",
    {
      currentDocumentId: () => "project-a",
    },
  );

  assert.throws(
    () => gated.project.document("project-b"),
    (error) => error?.code === "capabilityDenied" && error?.capability === "project.read",
  );
  assert.equal("addAsset" in gated.project, false);
  assert.deepEqual(calls, []);
});

test("the current project stays writable through its scoped handle", async () => {
  const calls = [];
  let projectId = "project-a";
  const gated = gateExtensionApi(
    fakeApi(calls),
    new Set(["project.read", "assets.write"]),
    "cell.test",
    {
      currentDocumentId: () => projectId,
    },
  );

  const current = gated.project.document("project-a");
  assert.equal(current.id, "project-a");
  const added = await current.addAsset("cover.png", new Uint8Array([1, 2]));
  assert.equal(added.ok, true);
  assert.equal(added.value.asset.name, "cover.png");

  const removed = await current.removeAsset("old.png");
  assert.equal(removed.ok, true);
  assert.deepEqual(calls, [
    { op: "addAsset", id: "project-a", name: "cover.png" },
    { op: "removeAsset", id: "project-a", name: "old.png" },
  ]);

  projectId = "project-b";
  assert.throws(
    () => current.addAsset("stale.png", new Uint8Array([3])),
    (error) => error?.code === "capabilityDenied" && error?.capability === "assets.write",
  );
  assert.deepEqual(calls, [
    { op: "addAsset", id: "project-a", name: "cover.png" },
    { op: "removeAsset", id: "project-a", name: "old.png" },
  ]);
});
