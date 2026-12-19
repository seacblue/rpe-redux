/**
 * Runtime port lifecycle separation: writing next-launch ports must update
 * configured ports and pending restart markers without mutating the active
 * running process ports or live service origins.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { aiServiceOrigin, serverOrigin } from "../../core/global/documentStore/client.ts";
import {
  DEFAULT_RUNTIME_PORTS,
  getConfiguredRuntimePorts,
  getRuntimePorts,
  setRuntimePorts,
} from "../../core/platform/runtimePorts.ts";
import {
  initializeRuntimePorts,
  runtimePortFor,
  runtimePortPending,
  runtimePorts,
  subscribeRuntimePorts,
  writeRuntimePort,
} from "../../frontend/platform/desktop/runtimePorts.ts";

test("writeRuntimePort keeps active process ports and origins intact while marking restart pending", async () => {
  const previousWindow = globalThis.window;
  const previousTauri = globalThis.__TAURI_INTERNALS__;
  const previousDev = globalThis.__REDUX_DEV_RUNTIME__;
  const previousPorts = getRuntimePorts();
  const invoked = [];

  const persistedFile = {
    frontendPort: 4173,
    backendPort: 48121,
    aiPort: 48122,
    collabPort: 48130,
  };
  const tauriInternals = {
    invoke: async (command, args) => {
      invoked.push({ command, args });
      if (command === "read_runtime_ports") {
        return { ...persistedFile };
      }
      if (command === "write_runtime_port") {
        persistedFile[`${args.name}Port`] = args.port;
        return { ...persistedFile };
      }
      throw new Error(`Unexpected command: ${command}`);
    },
  };
  globalThis.__TAURI_INTERNALS__ = tauriInternals;
  globalThis.window = { __TAURI_INTERNALS__: tauriInternals };
  delete globalThis.__REDUX_DEV_RUNTIME__;

  let notifications = 0;
  const unsubscribe = subscribeRuntimePorts(() => {
    notifications += 1;
  });

  try {
    const initialized = await initializeRuntimePorts();
    assert.equal(initialized.backendPort, 48121);
    assert.equal(initialized.aiPort, 48122);
    assert.equal(serverOrigin(), "http://127.0.0.1:48121");
    assert.equal(aiServiceOrigin(), "http://127.0.0.1:48122");
    assert.equal(runtimePortPending("backend-port"), false);
    assert.equal(runtimePortPending("ai-port"), false);

    await writeRuntimePort("backend", 49001);
    await writeRuntimePort("ai", 49002);

    // Active process ports and origins must remain pinned to the running sidecar.
    assert.equal(getRuntimePorts().backendPort, 48121);
    assert.equal(getRuntimePorts().aiPort, 48122);
    assert.equal(serverOrigin(), "http://127.0.0.1:48121");
    assert.equal(aiServiceOrigin(), "http://127.0.0.1:48122");

    // Next-launch configured ports and restart-required markers reflect the edits.
    assert.equal(getConfiguredRuntimePorts().backendPort, 49001);
    assert.equal(getConfiguredRuntimePorts().aiPort, 49002);
    assert.equal(runtimePorts().backendPort, 49001);
    assert.equal(runtimePortFor("backend"), 49001);
    assert.equal(runtimePortFor("ai"), 49002);
    assert.equal(runtimePortPending("backend-port"), true);
    assert.equal(runtimePortPending("general.backend-port"), true);
    assert.equal(runtimePortPending("ai-port"), true);
    assert.equal(runtimePortPending("frontend-port"), false);
    assert.ok(notifications >= 3);
    assert.deepEqual(
      invoked.map((entry) => entry.command),
      ["read_runtime_ports", "write_runtime_port", "write_runtime_port"],
    );

    // Reverting a port back to the active value clears its restart-required marker.
    await writeRuntimePort("backend", 48121);
    assert.equal(runtimePortPending("backend-port"), false);
    assert.equal(runtimePortPending("ai-port"), true);
  } finally {
    unsubscribe();
    setRuntimePorts(previousPorts ?? DEFAULT_RUNTIME_PORTS);
    if (previousTauri === undefined) {
      delete globalThis.__TAURI_INTERNALS__;
    } else {
      globalThis.__TAURI_INTERNALS__ = previousTauri;
    }
    if (previousWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = previousWindow;
    }
    if (previousDev === undefined) {
      delete globalThis.__REDUX_DEV_RUNTIME__;
    } else {
      globalThis.__REDUX_DEV_RUNTIME__ = previousDev;
    }
  }
});
