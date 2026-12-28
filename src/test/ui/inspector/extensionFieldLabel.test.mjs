/** Verifies provenance markup for Extension-contributed field labels. */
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

test.after(() => tsxHooks.deregister());

const { ExtensionFieldLabel } =
  await import("../../../frontend/screens/editor/inspector/ExtensionFieldLabel.tsx");
const { t } = await import("../../../i18n/index.ts");

function render(owner) {
  return renderToStaticMarkup(createElement(ExtensionFieldLabel, { label: "Hand", owner }));
}

test("plugin field labels expose a dashed marker and owner tooltip", () => {
  const markup = render("builtin.hand");
  assert.ok(markup.includes("redux-extension-field-label"));
  assert.ok(markup.includes('tabindex="0"'));
  assert.ok(
    markup.includes(
      `data-tip-desc="${t("common.extensionField.source", { owner: "builtin.hand" })}"`,
    ),
  );
  assert.ok(markup.includes(">Hand</span>"));
});

test("native field labels do not advertise a plugin source", () => {
  const markup = render(undefined);
  assert.equal(markup, "Hand");
});
