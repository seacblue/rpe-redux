/**
 * Verifies Extension host recovery, sandbox RPC/form helpers, monorepo i18n
 * staging paths, focus isolation, and host-owned script failure notices.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { redux } from "../../../core/api/index.ts";
import { connectChartApi } from "../../../core/edit/chart/api.ts";
import { connectSelectionApi } from "../../../core/edit/selection/api.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { connectTransactionApi } from "../../../core/edit/transaction/service.ts";
import {
  getExtensionStartupState,
  setExtensionStartupState,
  subscribeExtensionStartupState,
} from "../../../core/extensions/extensionStartupState.ts";
import { resolveTranslationInstallPaths } from "../../../core/extensions/install.ts";
import { scriptRegistry } from "../../../core/extensions/scripts.ts";
import { connectScriptUiHost } from "../../../core/extensions/scriptUi.ts";
import { createChart } from "../../../core/global/chart/chart.ts";
import {
  buildSandboxInputEvent,
  createSandboxMessageDispatcher,
  handleSandboxRpcFrame,
  recordModalSurfaceEventValue,
  registerSandboxProgressHandle,
} from "../../../frontend/platform/sandboxBridge.ts";
import {
  isShortcutBlockingSurface,
  releaseShortcutFocus,
} from "../../../frontend/platform/shortcuts/focus.ts";
import { resolveExtensionCardControls } from "../../../frontend/screens/settings/extensions/extensionCardControls.ts";

/** Build a minimal DOM-like element node for focus classification tests. */
function fakeTarget(matches, onBlur = () => {}) {
  return {
    blur: onBlur,
    closest(selector) {
      return matches.some((candidate) => selector.includes(candidate)) ? this : null;
    },
  };
}

/** Bind minimal live editor APIs so script bodies run in Node unit tests. */
function bindEditor() {
  const session = new EditorSession(createChart());
  const disconnects = [
    connectChartApi({ chart: () => session.chart }),
    connectSelectionApi({ session: () => session }),
    connectTransactionApi({ session: () => session }),
  ];
  return () => {
    for (const disconnect of disconnects.reverse()) {
      disconnect();
    }
  };
}

test("host script failure notices fire even when the package lacks ui.notice", async () => {
  const notices = [];
  const unbindEditor = bindEditor();
  const disconnect = connectScriptUiHost({
    capabilities: ["notice"],
    notice(request, message, options) {
      notices.push({ id: request.source.id, message, level: options?.level });
    },
    confirm: async () => false,
    progress: () => ({
      signal: new AbortController().signal,
      update() {},
      close() {},
    }),
    input: async () => null,
    select: async () => null,
    guide: async () => ({ status: "cancelled", values: [] }),
  });
  const owner = `test.no-notice.${Date.now()}`;
  const controller = new AbortController();
  const dispose = scriptRegistry.register(
    owner,
    {
      kind: "extension",
      id: owner,
      name: "No Notice",
      version: "1.0.0",
      engines: { "rpe-redux": 1 },
      capabilities: ["scripts"],
    },
    {
      id: "boom",
      label: "Boom",
      run() {
        throw new Error("script exploded");
      },
    },
    controller.signal,
    undefined,
    () => redux,
  );
  try {
    const result = await scriptRegistry.run(`${owner}:boom`);
    assert.equal(result.ok, false);
    assert.equal(notices.length, 1);
    assert.equal(notices[0].id, owner);
    assert.equal(notices[0].level, "error");
    assert.match(notices[0].message, /script exploded/u);
  } finally {
    dispose();
    disconnect();
    unbindEditor();
  }
});

test("Extension UI form controls block editor shortcuts and keep focus", () => {
  let blurred = false;
  const scopedInput = fakeTarget(["[data-redux-extension-scope]", "input"], () => {
    blurred = true;
  });
  assert.equal(isShortcutBlockingSurface(scopedInput), true);
  releaseShortcutFocus(scopedInput);
  assert.equal(blurred, false);

  const scopedListbox = fakeTarget(["[data-redux-extension-scope]", '[role="listbox"]']);
  assert.equal(isShortcutBlockingSurface(scopedListbox), true);

  const scopedInlineListbox = {
    closest(selector) {
      if (selector.includes("[data-redux-extension-scope]")) {
        return this;
      }
      if (selector.includes(":not([data-inline-shortcut-surface])")) {
        return null;
      }
      return selector.includes('[role="listbox"]') ? this : null;
    },
  };
  assert.equal(isShortcutBlockingSurface(scopedInlineListbox), false);

  const scopedCombobox = fakeTarget(["[data-redux-extension-scope]", '[role="combobox"]']);
  assert.equal(isShortcutBlockingSurface(scopedCombobox), true);

  const scopedContainer = fakeTarget(["[data-redux-extension-scope]"]);
  assert.equal(isShortcutBlockingSurface(scopedContainer), false);

  let hostButtonBlurred = false;
  const hostButton = fakeTarget(["button"], () => {
    hostButtonBlurred = true;
  });
  releaseShortcutFocus(hostButton);
  assert.equal(hostButtonBlurred, true);
});

test("startup state subscribers receive safe-mode transitions", () => {
  const previous = getExtensionStartupState();
  const seen = [];
  const unsubscribe = subscribeExtensionStartupState(() => {
    seen.push(getExtensionStartupState().safeMode);
  });
  try {
    setExtensionStartupState({
      ...previous,
      safeMode: true,
      reason: "interrupted",
    });
    setExtensionStartupState({
      ...previous,
      safeMode: false,
      reason: null,
    });
    assert.deepEqual(seen, [true, false]);
  } finally {
    unsubscribe();
    setExtensionStartupState(previous);
  }
});

test("monorepo translation resolution separates GitHub download path from staged relative path", () => {
  assert.deepEqual(resolveTranslationInstallPaths("packages/demo", "i18n.json"), {
    repoPath: "packages/demo/i18n.json",
    packagePath: "i18n.json",
  });
  assert.deepEqual(resolveTranslationInstallPaths("/packages/demo/", "locales/strings.json"), {
    repoPath: "packages/demo/locales/strings.json",
    packagePath: "locales/strings.json",
  });
  assert.deepEqual(resolveTranslationInstallPaths("", null), {
    repoPath: "i18n.json",
    packagePath: "i18n.json",
  });
});

test("sandbox modal form events keep text, number, and range values instead of false", () => {
  const values = { title: "", amount: "0", enabled: false };
  recordModalSurfaceEventValue(values, buildSandboxInputEvent("title", "text", "Phigros", false));
  recordModalSurfaceEventValue(values, buildSandboxInputEvent("amount", "range", "42", false));
  recordModalSurfaceEventValue(values, buildSandboxInputEvent("enabled", "checkbox", "on", true));
  assert.deepEqual(values, { title: "Phigros", amount: "42", enabled: true });

  recordModalSurfaceEventValue(values, buildSandboxInputEvent("enabled", "checkbox", "on", false));
  assert.equal(values.enabled, false);
});

test("sandbox RPC frames run concurrently without deadlocking and return errors without throwing", async () => {
  let releaseFirst;
  const firstGate = new Promise((resolve) => {
    releaseFirst = resolve;
  });
  const responses = [];
  const handlers = {
    async handleRpc(message) {
      if (message.method === "ui.openModalSurface") {
        await firstGate;
        return { action: "ok", values: { name: "test" }, dismissed: false };
      }
      if (message.method === "api.probeDenied") {
        throw new Error("capability denied");
      }
      return "fast-reply";
    },
    respond(id, ok, value, error) {
      responses.push({ id, ok, value, error: error?.message });
    },
    toError(error) {
      return error instanceof Error ? error : new Error(String(error));
    },
  };

  const first = handleSandboxRpcFrame({ id: 1, method: "ui.openModalSurface" }, handlers);
  const second = handleSandboxRpcFrame({ id: 2, method: "api.fast" }, handlers);
  const failing = handleSandboxRpcFrame({ id: 3, method: "api.probeDenied" }, handlers);

  await Promise.all([second, failing]);
  // The nested RPC and the caught failure both settle while the modal RPC is still open.
  assert.deepEqual(responses, [
    { id: 2, ok: true, value: "fast-reply", error: undefined },
    { id: 3, ok: false, value: undefined, error: "capability denied" },
  ]);

  releaseFirst();
  await first;
  assert.equal(responses.length, 3);
  assert.equal(responses[2].id, 1);
  assert.equal(responses[2].ok, true);
});

test("sandbox ui.progress does not leak already-aborted handles and cleans up on abort or close", () => {
  const progress = new Map();

  // Already-aborted handles notify cancellation without inserting into the map.
  const abortedController = new AbortController();
  abortedController.abort();
  let abortedCancels = 0;
  const abortedId = registerSandboxProgressHandle(
    progress,
    "progress:aborted",
    { signal: abortedController.signal, update() {}, close() {} },
    () => {
      abortedCancels += 1;
    },
  );
  assert.equal(abortedId, "progress:aborted");
  assert.equal(progress.size, 0);
  assert.equal(abortedCancels, 1);

  // Active handles stay tracked until aborted, then delete themselves once.
  const activeController = new AbortController();
  let activeCancels = 0;
  registerSandboxProgressHandle(
    progress,
    "progress:active",
    { signal: activeController.signal, update() {}, close() {} },
    () => {
      activeCancels += 1;
    },
  );
  assert.equal(progress.has("progress:active"), true);
  activeController.abort();
  assert.equal(progress.has("progress:active"), false);
  assert.equal(activeCancels, 1);

  // Closing removes the abort listener so a later abort cannot fire a stale cancel.
  const closedController = new AbortController();
  let closedCancels = 0;
  let closedCalls = 0;
  registerSandboxProgressHandle(
    progress,
    "progress:closed",
    {
      signal: closedController.signal,
      update() {},
      close() {
        closedCalls += 1;
      },
    },
    () => {
      closedCancels += 1;
    },
  );
  progress.get("progress:closed")?.close();
  progress.delete("progress:closed");
  closedController.abort();
  assert.equal(closedCalls, 1);
  assert.equal(closedCancels, 0);
});

test("sandbox inbound dispatcher enforces disposal, caps concurrent requests, and lets replies through", async () => {
  let disposed = false;
  const handled = [];
  const rejected = [];
  const reported = [];
  const releaseRpc = new Map();

  const dispatcher = createSandboxMessageDispatcher({
    maxConcurrentRequests: 2,
    isDisposed: () => disposed,
    async handleMessage(message) {
      handled.push(`${message.type}:${message.id ?? ""}`);
      if (message.type === "rpc") {
        await new Promise((resolve) => {
          releaseRpc.set(message.id, resolve);
        });
      }
    },
    rejectBackpressure(message, limit) {
      rejected.push({ type: message.type, id: message.id, limit });
    },
    reportFailure(error, action) {
      reported.push({ message: error instanceof Error ? error.message : String(error), action });
    },
  });

  dispatcher.receive({ type: "rpc", id: 1, method: "ui.openModalSurface" });
  dispatcher.receive({ type: "rpc", id: 2, method: "api.slow" });
  assert.equal(dispatcher.inFlight(), 2);

  // Excess inbound requests fail fast with backpressure rather than queueing unboundedly.
  dispatcher.receive({ type: "rpc", id: 3, method: "api.flood" });
  dispatcher.receive({ type: "notify", id: 4, method: "ui.notice" });
  assert.deepEqual(rejected, [
    { type: "rpc", id: 3, limit: 2 },
    { type: "notify", id: 4, limit: 2 },
  ]);

  // Reply frames bypass the inbound request cap so nested callbacks never deadlock.
  dispatcher.receive({ type: "callback-result", id: 99 });
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(handled, ["rpc:1", "rpc:2", "callback-result:99"]);

  // Completing in-flight requests restores capacity for subsequent requests.
  releaseRpc.get(1)?.();
  releaseRpc.get(2)?.();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(dispatcher.inFlight(), 0);

  dispatcher.receive({ type: "rpc", id: 4, method: "api.recovered" });
  await Promise.resolve();
  releaseRpc.get(4)?.();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(dispatcher.inFlight(), 0);
  assert.deepEqual(handled, ["rpc:1", "rpc:2", "callback-result:99", "rpc:4"]);

  // Disposed sandboxes drop every subsequent frame without running handlers or backpressure.
  disposed = true;
  dispatcher.receive({ type: "rpc", id: 5, method: "api.afterDispose" });
  dispatcher.receive({ type: "callback-result", id: 100 });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(handled, ["rpc:1", "rpc:2", "callback-result:99", "rpc:4"]);
  assert.equal(rejected.length, 2);
  assert.equal(reported.length, 0);
});

test("Extension card controls block unreviewed stale approvals and non-failed blocked rows", () => {
  const staleExtension = {
    status: "loaded",
    consent: "stale",
    trustState: "blocked",
    error: null,
  };

  // Opening stale review without loaded files must keep Accept and enable disabled.
  const missingReview = resolveExtensionCardControls({
    extension: staleExtension,
    readOnly: false,
    busy: false,
    disclaimerAccepted: true,
    reviewOpen: true,
    review: undefined,
  });
  assert.equal(missingReview.mode, "review");
  assert.equal(missingReview.canAcceptReview, false);
  assert.equal(missingReview.acceptReviewDisabled, true);

  const emptyFilesReview = resolveExtensionCardControls({
    extension: staleExtension,
    readOnly: false,
    busy: false,
    disclaimerAccepted: true,
    reviewOpen: true,
    review: { id: "pkg.a", source: "portable", sourceLabel: null, fingerprint: "abc", files: [] },
  });
  assert.equal(emptyFilesReview.canAcceptReview, false);
  assert.equal(emptyFilesReview.acceptReviewDisabled, true);

  const populatedReview = resolveExtensionCardControls({
    extension: staleExtension,
    readOnly: false,
    busy: false,
    disclaimerAccepted: true,
    reviewOpen: true,
    review: {
      id: "pkg.a",
      source: "portable",
      sourceLabel: null,
      fingerprint: "abc",
      files: [{ path: "manifest.json", bytes: 2, hash: "0".repeat(64), text: "{}" }],
    },
  });
  assert.equal(populatedReview.canAcceptReview, true);
  assert.equal(populatedReview.acceptReviewDisabled, false);

  // Non-failed blocked state (error !== null && status !== "failed" && consent !== "stale")
  // must remain disabled instead of enabling directly.
  const suspendedBlocked = resolveExtensionCardControls({
    extension: {
      status: "disabled",
      consent: "current",
      trustState: "blocked",
      error: "Dependency pkg.dep is missing from disk",
    },
    readOnly: false,
    busy: false,
    disclaimerAccepted: true,
    reviewOpen: false,
    review: undefined,
  });
  assert.equal(suspendedBlocked.mode, "enable");
  assert.equal(suspendedBlocked.blockedWithoutRecovery, true);
  assert.equal(suspendedBlocked.actionDisabled, true);

  // Failed rows still expose the Retry button.
  const failedRetry = resolveExtensionCardControls({
    extension: {
      status: "failed",
      consent: "current",
      trustState: "blocked",
      error: "Activation timed out",
    },
    readOnly: false,
    busy: false,
    disclaimerAccepted: true,
    reviewOpen: false,
    review: undefined,
  });
  assert.equal(failedRetry.mode, "retry");
  assert.equal(failedRetry.blockedWithoutRecovery, false);
  assert.equal(failedRetry.actionDisabled, false);
});
