/** Pure media-element model, identity, validation, and CRUD helper coverage. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  assertMediaElementStructure,
  mediaElementAssetName,
  mediaElementValidationIssues,
  normalizeMediaAssetName,
} from "../../../core/global/chart/media/mediaElement.ts";
import {
  createMediaElement,
  deleteMediaElement,
  duplicateMediaElement,
  insertMediaElement,
  updateMediaElement,
} from "../../../core/global/chart/media/mediaElementFactory.ts";

test("media element factory creates a detached image element without notes", () => {
  const element = createMediaElement({
    name: "Backdrop",
    assetName: "images/backdrop.PNG",
    position: { x: 10, y: -4 },
    rotation: 12,
    scale: { x: 2, y: 0.5 },
  });
  assert.equal(element.Name, "Backdrop");
  assert.equal(element.assetName, "images/backdrop.PNG");
  assert.deepEqual(element.position, { x: 10, y: -4 });
  assert.deepEqual(element.scale, { x: 2, y: 0.5 });
  assert.equal(Object.hasOwn(element, "notes"), false);
  assert.doesNotThrow(() => assertMediaElementStructure(element));
});

test("media asset validation accepts chart-relative png/jpg/gif and rejects paths or URLs", () => {
  assert.equal(normalizeMediaAssetName("./images/a.png"), "images/a.png");
  assert.equal(normalizeMediaAssetName("images\\a.JPG"), "images/a.JPG");
  assert.equal(normalizeMediaAssetName("images/a.gif"), "images/a.gif");
  assert.equal(normalizeMediaAssetName("../images/a.png"), null);
  assert.equal(normalizeMediaAssetName("/images/a.png"), null);
  assert.equal(normalizeMediaAssetName("https://example.test/a.png"), null);
  assert.equal(normalizeMediaAssetName("images/a.webp"), null);
});

test("media element CRUD helpers clone values and preserve the no-notes invariant", () => {
  const first = createMediaElement({ assetName: "a.png" });
  const second = duplicateMediaElement(first);
  assert.notEqual(second.id, first.id);
  assert.deepEqual(second.position, first.position);
  assert.notEqual(second.position, first.position);

  const inserted = insertMediaElement(undefined, first);
  const updated = updateMediaElement(inserted, {
    id: first.id,
    patch: { Name: "Updated", position: { x: 3, y: 4 } },
  });
  assert.equal(updated[0].Name, "Updated");
  assert.deepEqual(updated[0].position, { x: 3, y: 4 });
  assert.deepEqual(inserted[0].position, { x: 0, y: 0 });
  assert.deepEqual(deleteMediaElement([...updated, second], first.id), [second]);
  assert.throws(
    () => updateMediaElement(updated, { id: first.id, patch: { notes: [] } }),
    /do not own notes/,
  );
});

test("Texture-only media elements retain a synchronized asset alias and UI binding", () => {
  const created = createMediaElement({ Texture: "a.png", attachUI: "score" });
  assert.equal(created.assetName, "a.png");
  assert.equal(created.Texture, "a.png");
  assert.equal(created.attachUI, "score");
  const updated = updateMediaElement([created], {
    id: created.id,
    patch: { assetName: "b.png" },
  });
  assert.equal(updated[0].assetName, "b.png");
  assert.equal(updated[0].Texture, "b.png");
  assert.doesNotThrow(() => assertMediaElementStructure(updated[0]));
});

test("media validator rejects a notes field and mismatched asset aliases", () => {
  const value = {
    id: "media-1",
    assetName: "a.png",
    source: "b.png",
    position: { x: 0, y: 0 },
    rotation: 0,
    scale: { x: 1, y: 1 },
    notes: [],
  };
  const codes = mediaElementValidationIssues(value).map((entry) => entry.code);
  assert.ok(codes.includes("mediaElement.notes.forbidden"));
  assert.ok(codes.includes("mediaElement.asset.invalid"));
  assert.equal(mediaElementAssetName(value), null);
  assert.throws(() => assertMediaElementStructure(value), /do not own notes/);
});
