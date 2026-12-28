/** The host scripts facade owns registration, execution, listing, and subscriptions. */
import assert from "node:assert/strict";
import test from "node:test";
import { connectChartApi } from "../../../core/edit/chart/api.ts";
import { connectSelectionApi } from "../../../core/edit/selection/api.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { connectTransactionApi } from "../../../core/edit/transaction/service.ts";
import { createChart } from "../../../core/global/chart/chart.ts";
import { connectScriptsApi, scripts } from "../../../core/api/scripts.ts";

test("scripts facade registers, runs, lists, subscribes, and unregisters host scripts", async () => {
  const detachApi = connectScriptsApi();
  const session = new EditorSession(createChart());
  const disconnects = [
    connectChartApi({ chart: () => session.chart }),
    connectSelectionApi({ session: () => session }),
    connectTransactionApi({ session: () => session }),
  ];
  let notifications = 0;
  const stopListening = scripts.subscribe(() => {
    notifications += 1;
  });
  let dispose = () => {};
  try {
    dispose = scripts.register({
      id: "api-test",
      label: "API test",
      steps: [{ op: "notice", message: "hello" }],
    });
    const listed = scripts.list().find((entry) => entry.id === "api-test");
    assert.ok(listed);
    const result = await scripts.run(listed.key);
    assert.equal(result.ok, true);
    assert.ok(notifications >= 2);
    assert.equal(scripts.unregister("api-test"), true);
    assert.equal(scripts.unregister("api-test"), false);
    assert.equal(
      scripts.list().some((entry) => entry.id === "api-test"),
      false,
    );
  } finally {
    dispose();
    stopListening();
    for (const disconnect of disconnects.reverse()) {
      disconnect();
    }
    detachApi();
  }
});
