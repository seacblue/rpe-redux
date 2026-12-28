/**
 * Rendering contract of the event tool dock.
 *
 * The dock presents one short text label per tool. The checks pin the current
 * contract: one toolbar, one cell per available tool, one divider between
 * neighbouring cells, a short visible label, and the complete accessible name
 * and tooltip title on every cell. No icon is rendered as a fallback; a narrow
 * dock keeps its complete labels and owns horizontal overflow instead.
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
    if (url.startsWith("file:") && /\.(?:png|jpe?g|webp|gif)(?:\?.*)?$/iu.test(url)) {
      return {
        format: "module",
        source: 'export default "data:image/png;base64,";',
        shortCircuit: true,
      };
    }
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

const { EventToolDock } =
  await import("../../../frontend/screens/editor/inspector/events/EventToolDock.tsx");
const { t } = await import("../../../i18n/index.ts");

/** Minimal session surface the dock reads while rendering. */
const session = {
  cutDensity: 2,
  lineIndex: 0,
  eventLayer: 0,
  chart: { judgeLineList: [] },
};

/** An alpha event with a real span, so the cut tool stays enabled. */
const cuttableEvent = {
  id: "event-1",
  start: 0,
  end: 1,
  startTime: [0, 0, 1],
  endTime: [1, 0, 1],
};

/** Counts how often one literal marker appears in the rendered markup. */
function count(markup, marker) {
  return markup.split(marker).length - 1;
}

/** Renders the dock for one event shape. */
function render({
  samplingSupported = true,
  eventType = "alphaEvents",
  event = cuttableEvent,
} = {}) {
  return renderToStaticMarkup(
    createElement(EventToolDock, {
      session,
      tempo: {},
      eventType,
      event,
      eventIndex: 0,
      lineIndex: 0,
      samplingSupported,
      currentBeat: () => 0,
      notify: () => {},
      reportError: () => {},
    }),
  );
}

test("the dock is one toolbar with five text cells split by four dividers", () => {
  const markup = render();
  assert.equal(count(markup, 'role="toolbar"'), 1);
  assert.ok(markup.includes(`aria-label="${t("editorPanels.inspector.event.tools")}"`));
  assert.equal(count(markup, "design-floating-tool-button"), 5);
  assert.equal(count(markup, "redux-divider-y"), 4);
});

test("every cell shows a short label while keeping its complete tooltip and accessible name", () => {
  const markup = render();
  const tools = [
    ["editorPanels.sampling.entryShort", "editorPanels.sampling.entryTooltip"],
    [
      "editorPanels.inspector.event.stickNextShort",
      "editorPanels.inspector.event.stickNextTooltip",
    ],
    [
      "editorPanels.inspector.event.stickPreviousShort",
      "editorPanels.inspector.event.stickPreviousTooltip",
    ],
    ["editorPanels.inspector.event.cutShort", "editorPanels.inspector.event.cutTooltip"],
    ["editorPanels.inspector.event.swapShort", "editorPanels.inspector.event.swapTooltip"],
  ];
  for (const [shortKey, fullKey] of tools) {
    const label = t(fullKey);
    assert.ok(markup.includes(`aria-label="${label}"`), `${label} names its cell`);
    assert.ok(markup.includes(`data-tip-title="${label}"`), `${label} is the hover tip`);
    assert.ok(
      markup.includes(`<span class="design-floating-tool-label">${t(shortKey)}</span>`),
      `${label} has its own short visible label`,
    );
  }
  assert.ok(markup.includes(`data-tip-desc="${t("editorPanels.sampling.entryHint")}"`));
  assert.ok(markup.includes(`data-tip-desc="${t("editorPanels.inspector.event.cutHint")}"`));
  assert.equal(count(markup, "redux-icon-button"), 0, "the icon-only button surface is not used");
  assert.equal(count(markup, "redux-icon"), 0, "no glyph or icon fallback is rendered");
  assert.equal(count(markup, "design-floating-tool-label"), 5);
});

test("a track without a sampler drops its cell and one divider", () => {
  const markup = render({ samplingSupported: false, eventType: "colorEvents" });
  assert.equal(count(markup, "design-floating-tool-button"), 4);
  assert.equal(count(markup, "redux-divider-y"), 3);
  assert.ok(!markup.includes(t("editorPanels.sampling.entry")));
  assert.ok(!markup.includes(t("editorPanels.sampling.entryShort")));
});

test("an event that cannot be cut still shows the cut cell, disabled", () => {
  const unsplittable = { ...cuttableEvent, endTime: [0, 0, 1] };
  const markup = render({ event: unsplittable });
  assert.equal(count(markup, "design-floating-tool-button"), 5);
  const cutButton = markup.match(/<button[^>]*aria-label="[^"]*"[^>]*>/u) ?? [];
  assert.ok(cutButton.length > 0);
  assert.equal(count(markup, "disabled"), 1);
});
