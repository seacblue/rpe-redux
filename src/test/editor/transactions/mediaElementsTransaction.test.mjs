/** Transaction insert/update/delete/diff coverage for root media elements. */
import assert from "node:assert/strict";
import test from "node:test";
import { createChart } from "../../../core/global/chart/chart.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { applyChartTransaction } from "../../../core/edit/transaction/preview.ts";

const media = (overrides = {}) => ({
  Name: "Poster",
  assetName: "images/poster.png",
  position: { x: 0, y: 0 },
  rotation: 0,
  scale: { x: 1, y: 1 },
  appear: [0, 0, 1],
  disappear: [16, 0, 1],
  ...overrides,
});

test("mediaElements transaction inserts, updates, deletes, and reports diff counts", () => {
  const session = new EditorSession(createChart());
  const inserted = applyChartTransaction(session, {
    mediaElements: { insert: [{ mediaElement: media({ custom: { keep: true } }) }] },
  });
  assert.equal(inserted.status, "committed");
  assert.equal(inserted.diff.mediaElements.inserted, 1);
  const element = session.chart.mediaElementList[0];
  assert.match(element.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.deepEqual(element.custom, { keep: true });

  const updated = applyChartTransaction(session, {
    mediaElements: {
      update: [{ id: element.id, patch: { Name: "Renamed", position: { x: 12, y: 6 } } }],
    },
  });
  assert.equal(updated.status, "committed");
  assert.equal(updated.diff.mediaElements.updated, 1);
  assert.equal(session.chart.mediaElementList[0].Name, "Renamed");
  assert.deepEqual(session.chart.mediaElementList[0].position, { x: 12, y: 6 });

  const deleted = applyChartTransaction(session, {
    mediaElements: { delete: [element.id] },
  });
  assert.equal(deleted.status, "committed");
  assert.equal(deleted.diff.mediaElements.deleted, 1);
  assert.deepEqual(session.chart.mediaElementList, []);
});

test("mediaElements transaction rejects notes and non-chart-relative resources", () => {
  const session = new EditorSession(createChart());
  const notes = applyChartTransaction(session, {
    mediaElements: { insert: [{ mediaElement: media({ notes: [] }) }] },
  });
  assert.equal(notes.status, "rejected");
  assert.ok(notes.issues.some((entry) => entry.code === "mediaElement.notes.forbidden"));
  assert.equal(session.chart.mediaElementList, undefined);

  const resource = applyChartTransaction(session, {
    mediaElements: {
      insert: [{ mediaElement: media({ assetName: "https://example.test/poster.png" }) }],
    },
  });
  assert.equal(resource.status, "rejected");
  assert.ok(resource.issues.some((entry) => entry.code === "mediaElement.asset.invalid"));
  assert.equal(session.chart.mediaElementList, undefined);
});
