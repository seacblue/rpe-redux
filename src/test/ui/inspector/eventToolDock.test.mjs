/**
 * Rendering contract of the event tool dock.
 *
 * The dock replaced four text buttons with icon cells, so the checks pin the
 * shape the labels moved into: one toolbar, one cell per available tool, one
 * divider between neighbouring cells, an accessible name and a tooltip title on
 * every cell, and no visible text label left on the bar.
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

test("the dock is one toolbar with five icon cells split by four dividers", () => {
  const markup = render();
  assert.equal(count(markup, 'role="toolbar"'), 1);
  assert.ok(markup.includes(`aria-label="${t("editorPanels.inspector.event.tools")}"`));
  assert.equal(count(markup, "redux-icon-button redux-icon-button-"), 5);
  assert.equal(count(markup, "redux-divider-y"), 4);
});

test("every cell carries its tooltip title instead of a visible label", () => {
  const markup = render();
  const labels = [
    t("editorPanels.sampling.entry"),
    t("editorPanels.inspector.event.stickNext"),
    t("editorPanels.inspector.event.stickPrevious"),
    t("editorPanels.inspector.event.cutEvent"),
    t("editorPanels.inspector.event.swap"),
  ];
  for (const label of labels) {
    assert.ok(markup.includes(`aria-label="${label}"`), `${label} names its cell`);
    assert.ok(markup.includes(`data-tip-title="${label}"`), `${label} is the hover tip`);
  }
  assert.ok(markup.includes(`data-tip-desc="${t("editorPanels.sampling.entryHint")}"`));
  assert.ok(markup.includes(`data-tip-desc="${t("editorPanels.inspector.event.cutHint")}"`));
  assert.ok(!markup.includes("redux-button-label"), "no cell paints its label");
});

test("a track without a sampler drops its cell and one divider", () => {
  const markup = render({ samplingSupported: false, eventType: "colorEvents" });
  assert.equal(count(markup, "redux-icon-button redux-icon-button-"), 4);
  assert.equal(count(markup, "redux-divider-y"), 3);
  assert.ok(!markup.includes(t("editorPanels.sampling.entry")));
});

test("an event that cannot be cut still shows the cut cell, disabled", () => {
  const unsplittable = { ...cuttableEvent, endTime: [0, 0, 1] };
  const markup = render({ event: unsplittable });
  assert.equal(count(markup, "redux-icon-button redux-icon-button-"), 5);
  const cutButton = markup.match(/<button[^>]*aria-label="[^"]*"[^>]*>/u) ?? [];
  assert.ok(cutButton.length > 0);
  assert.equal(count(markup, "disabled"), 1);
});
