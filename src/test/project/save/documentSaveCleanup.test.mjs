/** A failed first documentStore save must clean up the project it created. */
import assert from "node:assert/strict";
import test from "node:test";
import { saveDocumentRecord } from "../../../core/global/documentStore/save.ts";

/** Minimal documentStore double for the create-then-fail path. */
function documentStore({ fail }) {
  const removed = [];
  return {
    removed,
    createRaw: async () => ({ document: { id: "partial", revision: 1 } }),
    duplicate: async () => ({ document: { id: "copy", revision: 1 } }),
    stageAsset: async (projectId, name, bytes) => ({
      asset: { name, hash: "a".repeat(64), size: bytes.byteLength },
    }),
    commit: async () => {
      if (fail) {
        throw new Error("disk full");
      }
      return { document: { id: "partial", name: "copy", revision: 2 } };
    },
    remove: async (id) => {
      removed.push(id);
      return { deleted: true };
    },
  };
}

test("a failed first save removes the partial documentStore project", async () => {
  const fake = documentStore({ fail: true });
  await assert.rejects(
    () =>
      saveDocumentRecord({
        documentStore: fake,
        chart: {},
        chartJson: "{}",
        name: "room copy",
        assets: new Map(),
      }),
    /disk full/,
  );
  assert.deepEqual(fake.removed, ["partial"]);
});

test("a completed save keeps the created project", async () => {
  const fake = documentStore({ fail: false });
  const saved = await saveDocumentRecord({
    documentStore: fake,
    chart: {},
    chartJson: "{}",
    name: "room copy",
    assets: new Map(),
  });
  assert.equal(saved.projectId, "partial");
  assert.equal(saved.created, true);
  assert.deepEqual(fake.removed, []);
});

test("saving does not remove a live generated thumbnail from the asset map", async () => {
  const assets = new Map([["__redux/thumbnail.png", new Uint8Array([1, 2, 3])]]);
  const fake = documentStore({ fail: false });

  await saveDocumentRecord({
    documentStore: fake,
    chart: { META: { background: "" } },
    chartJson: '{"META":{"background":""}}',
    name: "thumbnail cleanup",
    assets,
  });

  assert.equal(assets.has("__redux/thumbnail.png"), true);
});
