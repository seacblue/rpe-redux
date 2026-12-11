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
  handleSandboxRpcFrame,
  recordModalSurfaceEventValue,
} from "../../../frontend/platform/sandboxBridge.ts";
import {
  isShortcutBlockingSurface,
  releaseShortcutFocus,
} from "../../../frontend/platform/shortcuts/focus.ts";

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
