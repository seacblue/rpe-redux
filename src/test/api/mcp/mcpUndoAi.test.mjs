/**
 * Session-level AI undo keeps human edits intact while rolling back one MCP origin.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { transaction } from "../../../core/api/index.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import {
  applyChartTransaction,
  previewChartTransaction,
} from "../../../core/edit/transaction/preview.ts";
import { connectTransactionApi } from "../../../core/edit/transaction/service.ts";
import { createChart } from "../../../core/global/chart/chart.ts";

test("transaction.write.undo can roll back the newest AI edit for a clientId", () => {
  const chart = createChart();
  const session = new EditorSession(chart);
  const disconnect = connectTransactionApi({
    session: () => session,
    revision: () => ({ generation: 1 }),
  });
  try {
    const applied = applyChartTransaction(
      session,
      { metadata: { name: "AI edited title" }, label: "AI rename" },
      undefined,
      {
        currentGeneration: 1,
        origin: { kind: "mcp", clientId: "client-a", requestId: "request-a" },
      },
    );
    assert.equal(applied.status, "committed");
    assert.equal(session.chart.META.name, "AI edited title");

    const preview = previewChartTransaction(
      session,
      { metadata: { name: "AI second title" }, label: "AI second" },
      { currentGeneration: 1 },
    );
    assert.equal(preview.status, "previewed");
    assert.ok(preview.previewId);
    const second = applyChartTransaction(session, preview.previewId, undefined, {
      currentGeneration: 1,
      origin: { kind: "mcp", clientId: "client-b", requestId: "request-b" },
    });
    assert.equal(second.status, "committed");
    assert.equal(session.chart.META.name, "AI second title");

    const undone = transaction.write.undo({ clientId: "client-b" });
    assert.equal(undone.ok, true);
    assert.equal(undone.value.status, "committed");
    assert.equal(undone.value.changed, true);
    assert.equal(session.chart.META.name, "AI edited title");
  } finally {
    disconnect();
  }
});
