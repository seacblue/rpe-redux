/**
 * Real TSX rendering and helper checks for the AI onboarding UX in
 * `CodeCellAccessControl`:
 * - 3-step external AI Agent onboarding card (EN + ZH) and host/toggle gating
 * - ready-to-paste `mcpServers` JSON generation and boundary port fallback
 * - collapsed-by-default Advanced / Manual endpoints disclosure containing all
 *   five loopback URLs (`/api/cell/guide`, `/api/cell/run`, `/api/cell/frame`,
 *   `/api/cell/frame-data`, `/mcp`) with per-endpoint copy actions and
 *   non-breaking single-line URL styling
 * - custom prompt normalization, save/reset persistence, and clipboard guards
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { transformSync } from "rolldown/experimental";

const tsxHooks = registerHooks({
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && url.endsWith(".tsx")) {
      const filename = fileURLToPath(url);
      const source = readFileSync(filename, "utf8");
      const transformed = transformSync(filename, source, {
        lang: "tsx",
        jsx: { runtime: "automatic" },
      });
      return { format: "module", source: transformed.code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

test.after(() => {
  tsxHooks.deregister();
});

const { CODE_CELL_CUSTOM_PROMPT_KEY, CODE_EXECUTION_KEY } =
  await import("../../../core/codecell/enabled.ts");
const { DEFAULT_RUNTIME_PORTS, getRuntimePorts, setRuntimePorts } =
  await import("../../../core/platform/runtimePorts.ts");
const { EDITING_FEATURE_AI_KEYS, EDITING_FEATURES } =
  await import("../../../core/settings/editingFeatureKeys.ts");
await import("../../../core/settings/features/codeCell.ts");
await import("../../../core/settings/features/editingFeatures.ts");
const { PREFERENCE_SECTIONS, readPreference, writePreference } =
  await import("../../../core/state/preferences.ts");
const { values } = await import("../../../core/state/values.ts");
const { getLanguage, setLanguage, t } = await import("../../../i18n/index.ts");
const {
  CodeCellAccessControl,
  buildCodeCellEndpoints,
  buildMcpConfigJson,
  normalizeCustomPrompt,
  persistCustomPrompt,
  resetPersistedCustomPrompt,
  resolveEffectivePrompt,
  writeClipboardText,
} = await import("../../../frontend/screens/settings/CodeCellAccessControl.tsx");

const SETTINGS_SECTION = PREFERENCE_SECTIONS.settings;
const SETTINGS_STYLES_PATH = fileURLToPath(
  new URL("../../../frontend/screens/settings/settingsFields.less", import.meta.url),
);

function withSettings(patch, run) {
  const previous = readPreference(SETTINGS_SECTION, {});
  writePreference(SETTINGS_SECTION, patch);
  try {
    return run();
  } finally {
    writePreference(SETTINGS_SECTION, previous);
  }
}

function withDesktopHost(enabled, run) {
  const previous = globalThis.__TAURI_INTERNALS__;
  if (enabled) {
    globalThis.__TAURI_INTERNALS__ = {};
  } else {
    delete globalThis.__TAURI_INTERNALS__;
  }
  try {
    return run();
  } finally {
    if (previous === undefined) {
      delete globalThis.__TAURI_INTERNALS__;
    } else {
      globalThis.__TAURI_INTERNALS__ = previous;
    }
  }
}

function withAiPort(aiPort, run) {
  const previous = getRuntimePorts();
  setRuntimePorts({ ...previous, aiPort });
  try {
    return run();
  } finally {
    setRuntimePorts(previous);
  }
}

function withLanguage(language, run) {
  const previous = getLanguage();
  setLanguage(language);
  try {
    return run();
  } finally {
    setLanguage(previous);
  }
}

function decodeHtmlEntities(html) {
  return html
    .replaceAll("&quot;", '"')
    .replaceAll("&#x27;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

test("buildCodeCellEndpoints builds all five loopback URLs and guards invalid ports", () => {
  const custom = buildCodeCellEndpoints(49123);
  assert.equal(custom.origin, "http://127.0.0.1:49123");
  assert.equal(custom.guide, "http://127.0.0.1:49123/api/cell/guide");
  assert.equal(custom.run, "http://127.0.0.1:49123/api/cell/run");
  assert.equal(custom.frame, "http://127.0.0.1:49123/api/cell/frame");
  assert.equal(custom.frameData, "http://127.0.0.1:49123/api/cell/frame-data");
  assert.equal(custom.mcp, "http://127.0.0.1:49123/mcp");
  assert.deepEqual(
    custom.items.map((item) => item.id),
    ["guide", "run", "frame", "frameData", "mcp"],
  );

  // TCP port boundaries are accepted verbatim.
  assert.equal(buildCodeCellEndpoints(1).origin, "http://127.0.0.1:1");
  assert.equal(buildCodeCellEndpoints(65535).origin, "http://127.0.0.1:65535");

  // Out-of-range or non-integer ports fall back to the default AI port.
  const fallbackOrigin = `http://127.0.0.1:${DEFAULT_RUNTIME_PORTS.aiPort}`;
  for (const invalid of [0, -1, 65536, Number.NaN, 47822.5, Number.POSITIVE_INFINITY]) {
    assert.equal(buildCodeCellEndpoints(invalid).origin, fallbackOrigin);
  }
});

test("buildMcpConfigJson emits valid Streamable HTTP mcpServers JSON for the active port", () => {
  const { mcp } = buildCodeCellEndpoints(48822);
  const snippet = buildMcpConfigJson(mcp);
  const parsed = JSON.parse(snippet);
  assert.deepEqual(parsed, {
    mcpServers: {
      "rpe-redux": {
        type: "http",
        url: "http://127.0.0.1:48822/mcp",
      },
    },
  });

  // Blank endpoints fall back to the default loopback /mcp URL instead of emitting "".
  const fallbackParsed = JSON.parse(buildMcpConfigJson("   "));
  assert.equal(
    fallbackParsed.mcpServers["rpe-redux"].url,
    `http://127.0.0.1:${DEFAULT_RUNTIME_PORTS.aiPort}/mcp`,
  );
});

test("CodeCellAccessControl gates desktop-only view and shows 3-step onboarding before enable", () => {
  withDesktopHost(false, () => {
    const markup = renderToStaticMarkup(createElement(CodeCellAccessControl));
    assert.ok(markup.includes(t("settings.codeCell.desktopOnly")));
    assert.doesNotMatch(markup, /data-code-cell-onboarding/);
  });

  withDesktopHost(true, () => {
    withSettings({ [CODE_EXECUTION_KEY]: false }, () => {
      const markup = renderToStaticMarkup(createElement(CodeCellAccessControl));
      assert.match(markup, /data-code-cell-onboarding/);
      assert.match(markup, /data-onboarding-step="1"/);
      assert.match(markup, /data-onboarding-step="2"/);
      assert.match(markup, /data-onboarding-step="3"/);
      assert.ok(markup.includes(t("settings.codeCell.nothingEnabled")));
      assert.doesNotMatch(markup, /data-action="mcp-config-copy"/);
      assert.doesNotMatch(markup, /data-action="prompt-copy"/);
      assert.doesNotMatch(markup, /data-code-cell-advanced/);
    });
  });
});

test("CodeCellAccessControl renders 3-step onboarding, MCP JSON, and collapsed advanced endpoints", () => {
  withDesktopHost(true, () => {
    withAiPort(49222, () => {
      withSettings(
        {
          [CODE_EXECUTION_KEY]: true,
          [EDITING_FEATURE_AI_KEYS.noteSpeed]: false,
          [EDITING_FEATURE_AI_KEYS.bezier]: false,
        },
        () => {
          withLanguage("zh", () => {
            const zhMarkup = renderToStaticMarkup(createElement(CodeCellAccessControl));
            assert.match(zhMarkup, /data-code-cell-onboarding/);
            assert.match(zhMarkup, /Claude Code/);
            assert.match(zhMarkup, /不是在浏览器中打开的网页/);
            assert.match(zhMarkup, /data-onboarding-step="1"/);
            assert.match(zhMarkup, /data-onboarding-step="2"/);
            assert.match(zhMarkup, /data-onboarding-step="3"/);
            assert.match(zhMarkup, /data-action="mcp-config-copy"/);
            assert.match(zhMarkup, /data-action="prompt-copy"/);
            assert.match(zhMarkup, /data-action="prompt-edit"/);
            assert.match(zhMarkup, /data-code-cell-mcp-json/);
            const renderedJsonMatch = zhMarkup.match(
              /<pre[^>]*data-code-cell-mcp-json[^>]*><code>([\s\S]*?)<\/code><\/pre>/,
            );
            assert.ok(renderedJsonMatch, "expected rendered MCP JSON <pre><code> block");
            assert.deepEqual(JSON.parse(decodeHtmlEntities(renderedJsonMatch[1])), {
              mcpServers: {
                "rpe-redux": {
                  type: "http",
                  url: "http://127.0.0.1:49222/mcp",
                },
              },
            });
            assert.match(zhMarkup, /redux-service --mcp-stdio/);

            // Advanced / Manual endpoints must be inside a native <details> collapsed by default.
            const detailsMatch = zhMarkup.match(/<details\b[^>]*data-code-cell-advanced[^>]*>/);
            assert.ok(detailsMatch, "expected advanced endpoints <details> disclosure");
            assert.doesNotMatch(detailsMatch[0], /\bopen(?:=|[\s>])/);

            // All five loopback URLs and per-endpoint copy buttons are present inside the disclosure.
            assert.match(zhMarkup, /http:\/\/127\.0\.0\.1:49222\/api\/cell\/guide/);
            assert.match(zhMarkup, /http:\/\/127\.0\.0\.1:49222\/api\/cell\/run/);
            assert.match(zhMarkup, /http:\/\/127\.0\.0\.1:49222\/api\/cell\/frame(?!")/);
            assert.match(zhMarkup, /http:\/\/127\.0\.0\.1:49222\/api\/cell\/frame-data/);
            assert.match(zhMarkup, /data-action="endpoint-copy-guide"/);
            assert.match(zhMarkup, /data-action="endpoint-copy-run"/);
            assert.match(zhMarkup, /data-action="endpoint-copy-frame"/);
            assert.match(zhMarkup, /data-action="endpoint-copy-frameData"/);
            assert.match(zhMarkup, /data-action="endpoint-copy-mcp"/);
            // Endpoint pills route hover tips through TooltipHost instead of native `title`.
            assert.match(
              zhMarkup,
              /<code[^>]*class="code-cell-endpoint-url"[^>]*data-tip-title="http:\/\/127\.0\.0\.1:49222\/api\/cell\/frame-data"/,
            );
            assert.doesNotMatch(zhMarkup, /<code[^>]*class="code-cell-endpoint-url"[^>]*\stitle="/);

            const expectedSummary = t("settings.codeCell.editingPermissionsSummary", {
              enabled: EDITING_FEATURES.length - 2,
              total: EDITING_FEATURES.length,
            });
            assert.ok(zhMarkup.includes(expectedSummary));
          });

          withLanguage("en", () => {
            const enMarkup = renderToStaticMarkup(createElement(CodeCellAccessControl));
            assert.match(enMarkup, /external AI Agents/);
            assert.match(enMarkup, /not web pages to open in a browser/);
            assert.match(enMarkup, /Copy MCP config \(JSON\)/);
            assert.match(enMarkup, /Copy full prompt for Agent/);
            assert.match(enMarkup, /Advanced \/ Manual endpoints/);
          });
        },
      );
    });
  });
});

test("AI onboarding and endpoint stylesheet rules enforce crisp font, contrast, and non-wrapping layout", () => {
  const lessSource = readFileSync(SETTINGS_STYLES_PATH, "utf8");
  const ruleMatch = lessSource.match(/\.code-cell-endpoint-url\s*\{([^}]+)\}/);
  assert.ok(ruleMatch, "expected .code-cell-endpoint-url stylesheet rule");
  const declarations = ruleMatch[1];
  assert.match(declarations, /white-space:\s*nowrap;/);
  assert.match(declarations, /overflow-x:\s*auto;/);
  assert.match(declarations, /word-break:\s*normal;/);
  assert.match(declarations, /overflow-wrap:\s*normal;/);
  assert.doesNotMatch(declarations, /overflow-wrap:\s*anywhere;/);

  // Child <code> inside MCP JSON <pre> must inherit --font-mono rather than UA `monospace`.
  const mcpCodeRule = lessSource.match(/\.code-cell-mcp-json\s+code\s*\{([^}]+)\}/);
  assert.ok(mcpCodeRule, "expected .code-cell-mcp-json code font inheritance rule");
  assert.match(mcpCodeRule[1], /font-family:\s*inherit;/);

  // Disabled row state for schema-declared interactive custom rows keeps full contrast without product-key CSS selectors.
  assert.doesNotMatch(lessSource, /\[data-setting="code-cell-access"\]/);
  assert.match(
    lessSource,
    /\[data-interactive-when-disabled="true"\]\[data-disabled="true"\]\s*\.redux-field-control\s*\{[^}]*opacity:\s*1;[^}]*pointer-events:\s*auto;/s,
  );

  // Endpoint list uses an inline container query so mid-width dialogs stack cleanly before truncating URLs.
  assert.match(lessSource, /container-type:\s*inline-size;/);
  assert.match(lessSource, /@container\s+code-cell-endpoints\s*\(max-width:\s*580px\)/);
});

test("prompt normalization, persistence, reset, and default prompt interpolation work across edge cases", () => {
  const endpoints = buildCodeCellEndpoints(47999);
  const defaultPrompt = t("settings.codeCell.aiPrompt", {
    guide: endpoints.guide,
    run: endpoints.run,
    frame: endpoints.frame,
    frameData: endpoints.frameData,
    mcp: endpoints.mcp,
  });
  assert.ok(defaultPrompt.includes(endpoints.guide));
  assert.ok(defaultPrompt.includes(endpoints.run));
  assert.ok(defaultPrompt.includes(endpoints.frame));
  assert.ok(defaultPrompt.includes(endpoints.frameData));
  assert.ok(defaultPrompt.includes(endpoints.mcp));

  assert.equal(normalizeCustomPrompt("", defaultPrompt), "");
  assert.equal(normalizeCustomPrompt("   \n\t  ", defaultPrompt), "");
  assert.equal(normalizeCustomPrompt(defaultPrompt, defaultPrompt), "");
  assert.equal(normalizeCustomPrompt("Custom Agent prompt", defaultPrompt), "Custom Agent prompt");

  assert.equal(resolveEffectivePrompt("", defaultPrompt), defaultPrompt);
  assert.equal(resolveEffectivePrompt("   \n\t  ", defaultPrompt), defaultPrompt);
  assert.equal(resolveEffectivePrompt("Saved override", defaultPrompt), "Saved override");

  withSettings({}, () => {
    const saved = persistCustomPrompt("Custom persisted instructions", defaultPrompt);
    assert.equal(saved, "Custom persisted instructions");
    assert.equal(values.byId.get(CODE_CELL_CUSTOM_PROMPT_KEY), "Custom persisted instructions");

    // Saving a draft equal to the default clears the persisted override.
    assert.equal(persistCustomPrompt(defaultPrompt, defaultPrompt), "");
    assert.equal(values.byId.get(CODE_CELL_CUSTOM_PROMPT_KEY), "");

    // Explicit reset also clears a stored custom prompt.
    persistCustomPrompt("Temporary custom prompt", defaultPrompt);
    assert.equal(values.byId.get(CODE_CELL_CUSTOM_PROMPT_KEY), "Temporary custom prompt");
    resetPersistedCustomPrompt();
    assert.equal(values.byId.get(CODE_CELL_CUSTOM_PROMPT_KEY), "");
  });
});

test("writeClipboardText copies text, falls back to execCommand on denial, and fails safely", async () => {
  const written = [];
  const ok = await writeClipboardText(
    "hello-mcp",
    {
      async writeText(value) {
        written.push(value);
      },
    },
    null,
  );
  assert.equal(ok, true);
  assert.deepEqual(written, ["hello-mcp"]);

  // When async clipboard rejects, fall back to a hidden textarea + execCommand("copy"),
  // clean up the node, and restore focus to the previously active element.
  let restoredFocus = false;
  let appendedNode = null;
  let removedNode = false;
  let selectedText = "";
  const mockDoc = {
    activeElement: {
      focus() {
        restoredFocus = true;
      },
    },
    body: {
      append(node) {
        appendedNode = node;
      },
    },
    createElement(tag) {
      assert.equal(tag, "textarea");
      return {
        className: "",
        value: "",
        readOnly: false,
        tabIndex: 0,
        attrs: {},
        setAttribute(name, value) {
          this.attrs[name] = value;
        },
        select() {
          selectedText = this.value;
        },
        remove() {
          removedNode = true;
        },
      };
    },
    execCommand(command) {
      assert.equal(command, "copy");
      return true;
    },
  };
  const fallbackOk = await writeClipboardText(
    "fallback-mcp",
    {
      async writeText() {
        throw new Error("clipboard denied");
      },
    },
    mockDoc,
  );
  assert.equal(fallbackOk, true);
  assert.equal(selectedText, "fallback-mcp");
  assert.equal(appendedNode?.className, "code-cell-copy-sink");
  assert.equal(removedNode, true);
  assert.equal(restoredFocus, true);

  // When both async clipboard and fallback fail (or DOM is absent), return false without throwing.
  const rejected = await writeClipboardText(
    "fail-mcp",
    {
      async writeText() {
        throw new Error("clipboard denied");
      },
    },
    null,
  );
  assert.equal(rejected, false);

  const unavailable = await writeClipboardText("no-clipboard", undefined, null);
  assert.equal(unavailable, false);

  const fallbackDenied = await writeClipboardText("denied-both", undefined, {
    ...mockDoc,
    execCommand() {
      return false;
    },
  });
  assert.equal(fallbackDenied, false);
});
