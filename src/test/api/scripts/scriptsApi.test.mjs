/** The host scripts facade owns registration, execution, listing, and subscriptions. */
import assert from "node:assert/strict";
import test from "node:test";
import { connectScriptsApi, scripts } from "../../../core/api/scripts.ts";

test("scripts facade registers, runs, lists, subscribes, and unregisters host scripts", async () => {
  const detachApi = connectScriptsApi(() => ({}));
  let runs = 0;
  let notifications = 0;
  const stopListening = scripts.subscribe(() => {
    notifications += 1;
  });
  let dispose = () => {};
  try {
    dispose = scripts.register({
      id: "api-test",
      label: "API test",
      run: () => {
        runs += 1;
      },
    });
    const listed = scripts
      .list()
      .find((entry) => entry.owner === "host.scripts" && entry.id.endsWith("api-test"));
    assert.ok(listed);
    const result = await scripts.run(listed.key);
    assert.equal(result.ok, true);
    assert.equal(runs, 1);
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
    detachApi();
  }
});
