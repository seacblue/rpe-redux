/**
 * Code Cell WebSocket bridge behaviour: subprotocol auth, multi-window
 * instanceId, exponential backoff reconnects, cancel and disconnect propagation,
 * focus/state frames, and browser development mode.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { CodeCellActivityLog } from "../../../core/edit/codecell/activity.ts";
import { createCodeCellBridge } from "../../../frontend/platform/codeCellBridge.ts";

/** Wait for pending microtasks so async connect/message handlers finish. */
async function flushMicrotasks(rounds = 6) {
  for (let index = 0; index < rounds; index += 1) {
    await Promise.resolve();
  }
}

/** Minimal fake WebSocket implementing the subset used by `createCodeCellBridge`. */
class FakeWebSocket {
  constructor(url, protocols) {
    this.url = url;
    this.protocols = [...protocols];
    this.readyState = 0;
    this.sent = [];
    this.closed = null;
    this.listeners = new Map();
  }

  addEventListener(type, listener) {
    const group = this.listeners.get(type) ?? new Set();
    group.add(listener);
    this.listeners.set(type, group);
  }

  send(data) {
    this.sent.push(JSON.parse(data));
  }

  close(code, reason) {
    if (this.readyState === 3) {
      return;
    }
    this.readyState = 3;
    this.closed = { code, reason };
    this.emit("close", {});
  }

  open() {
    this.readyState = 1;
    this.emit("open", {});
  }

  receive(payload) {
    this.emit("message", { data: JSON.stringify(payload) });
  }

  emit(type, event) {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      listener(event);
    }
  }
}

/** Lightweight event emitter mimicking `window` / `document` focus surfaces. */
class FakeEventTarget {
  constructor(extra = {}) {
    this.listeners = new Map();
    Object.assign(this, extra);
  }

  addEventListener(type, listener) {
    const group = this.listeners.get(type) ?? new Set();
    group.add(listener);
    this.listeners.set(type, group);
  }

  removeEventListener(type, listener) {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type) {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      listener();
    }
  }
}

test("bridge authenticates via subprotocols without query tokens and sends hello, focus, and state frames", async () => {
  const sockets = [];
  const win = new FakeEventTarget();
  const doc = new FakeEventTarget({
    visibilityState: "visible",
    hasFocus: () => true,
  });

  const bridge = createCodeCellBridge({
    enabled: () => true,
    origin: () => "http://127.0.0.1:47822",
    instanceId: () => "window-alpha",
    label: "Editor A",
    readEndpoint: async () => ({ token: "secret-token", bridge: "/api/cell/bridge" }),
    createWebSocket: (url, protocols) => {
      const socket = new FakeWebSocket(url, protocols);
      sockets.push(socket);
      return socket;
    },
    initialState: {
      hasDocument: true,
      chartName: "demo.json",
      projectId: "proj-1",
      codeEnabled: true,
    },
    windowTarget: win,
    documentTarget: doc,
  });

  try {
    await flushMicrotasks();
    assert.equal(sockets.length, 1);
    const socket = sockets[0];
    const parsedUrl = new URL(socket.url);
    assert.equal(parsedUrl.protocol, "ws:");
    assert.equal(parsedUrl.pathname, "/api/cell/bridge");
    assert.equal(parsedUrl.searchParams.get("instanceId"), "window-alpha");
    assert.equal(parsedUrl.searchParams.has("token"), false);
    assert.deepEqual(socket.protocols, ["redux-bridge.v1", "redux-auth.secret-token"]);

    socket.open();
    assert.deepEqual(socket.sent[0], {
      type: "hello",
      instanceId: "window-alpha",
      label: "Editor A",
      focused: true,
      hasDocument: true,
      chartName: "demo.json",
      projectId: "proj-1",
      codeEnabled: true,
    });

    win.dispatch("blur");
    assert.deepEqual(socket.sent[1], {
      type: "focus",
      instanceId: "window-alpha",
      focused: false,
    });

    win.dispatch("focus");
    assert.deepEqual(socket.sent[2], {
      type: "focus",
      instanceId: "window-alpha",
      focused: true,
    });

    doc.visibilityState = "hidden";
    doc.dispatch("visibilitychange");
    assert.deepEqual(socket.sent[3], {
      type: "focus",
      instanceId: "window-alpha",
      focused: false,
    });

    bridge.updateState({ hasDocument: false, chartName: "", projectId: null });
    assert.deepEqual(socket.sent[4], {
      type: "state",
      instanceId: "window-alpha",
      hasDocument: false,
      chartName: "",
      projectId: null,
      codeEnabled: true,
    });
  } finally {
    bridge.dispose();
  }
});

test("bridge reconnects with bounded exponential backoff and resets delay after open", async () => {
  const scheduled = [];
  const sockets = [];
  let tokenAvailable = false;

  const bridge = createCodeCellBridge({
    enabled: () => true,
    origin: () => "http://127.0.0.1:47822",
    instanceId: () => "win-backoff",
    readEndpoint: async () =>
      tokenAvailable ? { token: "tok", bridge: "/api/cell/bridge" } : null,
    createWebSocket: (url, protocols) => {
      const socket = new FakeWebSocket(url, protocols);
      sockets.push(socket);
      return socket;
    },
    windowTarget: null,
    documentTarget: null,
    initialRetryMs: 1_000,
    maxRetryMs: 15_000,
    setTimeout: (fn, ms) => {
      const entry = { fn, ms, cancelled: false };
      scheduled.push(entry);
      return entry;
    },
    clearTimeout: (handle) => {
      handle.cancelled = true;
    },
  });

  try {
    await flushMicrotasks();
    // 1st failure -> 1000ms; trigger 5 more failures -> 2000, 4000, 8000, 15000, 15000.
    for (let step = 0; step < 5; step += 1) {
      const next = scheduled.at(-1);
      next.fn();
      await flushMicrotasks();
    }
    assert.deepEqual(
      scheduled.map((item) => item.ms),
      [1_000, 2_000, 4_000, 8_000, 15_000, 15_000],
    );

    // Succeeding resets backoff back to 1000ms on the next close.
    tokenAvailable = true;
    scheduled.at(-1).fn();
    await flushMicrotasks();
    assert.equal(sockets.length, 1);
    sockets[0].open();
    sockets[0].close();
    assert.equal(scheduled.at(-1).ms, 1_000);
  } finally {
    bridge.dispose();
  }
});

test("cancel frames abort only the matching in-flight request without disturbing concurrent cell.run calls", async () => {
  const sockets = [];
  const activityLog = new CodeCellActivityLog({ now: () => 100 });
  const signals = new Map();
  const resolvers = new Map();

  const bridge = createCodeCellBridge({
    enabled: () => true,
    origin: () => "http://127.0.0.1:47822",
    instanceId: () => "win-cancel",
    readEndpoint: async () => ({ token: "tok", bridge: "/api/cell/bridge" }),
    createWebSocket: (url, protocols) => {
      const socket = new FakeWebSocket(url, protocols);
      sockets.push(socket);
      return socket;
    },
    getApi: () => ({
      handle: (request, signal) => {
        const key = `${request.method}:${request.params?.source ?? request.params?.seconds ?? ""}`;
        signals.set(key, signal);
        return new Promise((resolve, reject) => {
          resolvers.set(key, resolve);
          signal?.addEventListener(
            "abort",
            () => {
              if (request.method === "cell.frame") {
                const error = new Error("aborted");
                error.name = "AbortError";
                reject(error);
                return;
              }
              resolve({ ok: true, value: { ok: true, value: "stale-success" }, revisions: null });
            },
            { once: true },
          );
        });
      },
    }),
    activityLog,
    windowTarget: null,
    documentTarget: null,
  });

  try {
    await flushMicrotasks();
    const socket = sockets[0];
    socket.open();

    // Two concurrent cell.run requests: cancelling req-run-b must NOT abort req-run-a.
    socket.receive({
      type: "request",
      id: "req-run-a",
      request: { method: "cell.run", params: { source: "run-a" } },
    });
    socket.receive({
      type: "request",
      id: "req-run-b",
      request: { method: "cell.run", params: { source: "run-b" } },
    });
    await flushMicrotasks();

    socket.receive({ type: "cancel", id: "req-run-b" });
    await flushMicrotasks();

    assert.equal(signals.get("cell.run:run-b")?.aborted, true);
    assert.equal(signals.get("cell.run:run-a")?.aborted, false);
    assert.equal(
      socket.sent.some((frame) => frame.type === "response" && frame.id === "req-run-b"),
      false,
    );

    resolvers.get("cell.run:run-a")?.({
      ok: true,
      value: { ok: true, value: "a-complete" },
      revisions: null,
    });
    await flushMicrotasks();
    assert.equal(
      socket.sent.some(
        (frame) =>
          frame.type === "response" &&
          frame.id === "req-run-a" &&
          frame.response?.value?.value === "a-complete",
      ),
      true,
    );

    socket.receive({
      type: "request",
      id: "req-frame",
      request: { method: "cell.frame", params: { seconds: 1 } },
    });
    await flushMicrotasks();
    assert.equal(signals.get("cell.frame:1")?.aborted, false);
    socket.receive({ type: "cancel", id: "req-frame" });
    await flushMicrotasks();

    assert.equal(signals.get("cell.frame:1")?.aborted, true);
    assert.equal(activityLog.get()[0].status, "error");
    assert.equal(activityLog.get()[0].response.error.code, "cancelled");
  } finally {
    bridge.dispose();
  }
});

test("unexpected WebSocket close aborts every in-flight cell.run and cell.frame on that socket", async () => {
  const sockets = [];
  const activityLog = new CodeCellActivityLog({ now: () => 200 });
  let runSignal = null;
  let resolveRun = null;
  let frameSignal = null;
  let resolveFrame = null;

  const bridge = createCodeCellBridge({
    enabled: () => true,
    origin: () => "http://127.0.0.1:47822",
    instanceId: () => "win-drop",
    readEndpoint: async () => ({ token: "tok", bridge: "/api/cell/bridge" }),
    createWebSocket: (url, protocols) => {
      const socket = new FakeWebSocket(url, protocols);
      sockets.push(socket);
      return socket;
    },
    getApi: () => ({
      handle: (request, signal) => {
        if (request.method === "cell.run") {
          runSignal = signal;
          return new Promise((resolve) => {
            resolveRun = resolve;
          });
        }
        frameSignal = signal;
        return new Promise((resolve) => {
          resolveFrame = resolve;
        });
      },
    }),
    activityLog,
    windowTarget: null,
    documentTarget: null,
    setTimeout: () => ({}),
    clearTimeout: () => {},
  });

  try {
    await flushMicrotasks();
    const socket = sockets[0];
    socket.open();

    socket.receive({
      type: "request",
      id: "run-1",
      request: { method: "cell.run", params: { source: "return 1;" } },
    });
    socket.receive({
      type: "request",
      id: "frame-1",
      request: { method: "cell.frame", params: { seconds: 1 } },
    });
    await flushMicrotasks();

    socket.close();
    resolveRun?.({ ok: true, value: { ok: true, value: "after-disconnect" }, revisions: null });
    resolveFrame?.({ ok: true, value: { dataUrl: "data:image/png;base64,AAAA" }, revisions: null });
    await flushMicrotasks();

    assert.equal(runSignal?.aborted, true);
    assert.equal(frameSignal?.aborted, true);
    const entries = activityLog.get();
    assert.equal(entries.length, 2);
    for (const entry of entries) {
      assert.equal(entry.status, "error");
      assert.equal(entry.response.error.code, "disconnected");
    }
  } finally {
    bridge.dispose();
  }
});

test("browser development mode connects using injected dev runtime token and bridge path", async () => {
  const previousTauri = globalThis.__TAURI_INTERNALS__;
  const previousDev = globalThis.__REDUX_DEV_RUNTIME__;
  delete globalThis.__TAURI_INTERNALS__;
  globalThis.__REDUX_DEV_RUNTIME__ = {
    ports: {
      frontendPort: 4173,
      backendPort: 47821,
      aiPort: 47899,
      collabPort: 47830,
    },
    preferenceToken: "pref-tok",
    preferenceHeader: "X-Redux-Preference-Token",
    codeCellToken: "dev-bridge-token",
    codeCellBridgePath: "/api/cell/bridge",
  };
  const sockets = [];
  let bridge = null;
  try {
    bridge = createCodeCellBridge({
      origin: () => "http://127.0.0.1:47899",
      instanceId: () => "dev-browser-tab",
      createWebSocket: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
      windowTarget: null,
      documentTarget: null,
    });
    await flushMicrotasks();
    assert.equal(sockets.length, 1);
    assert.equal(sockets[0].url, "ws://127.0.0.1:47899/api/cell/bridge?instanceId=dev-browser-tab");
    assert.deepEqual(sockets[0].protocols, ["redux-bridge.v1", "redux-auth.dev-bridge-token"]);
  } finally {
    bridge?.dispose();
    if (previousTauri === undefined) {
      delete globalThis.__TAURI_INTERNALS__;
    } else {
      globalThis.__TAURI_INTERNALS__ = previousTauri;
    }
    if (previousDev === undefined) {
      delete globalThis.__REDUX_DEV_RUNTIME__;
    } else {
      globalThis.__REDUX_DEV_RUNTIME__ = previousDev;
    }
  }
});
