/** Guards the Extension review as a package-level Add action with an ordered access summary. */
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { consentRowsFor } from "../../../core/extensions/capabilityCatalog.ts";

const dialog = fs.readFileSync(
  new URL(
    "../../../frontend/screens/settings/extensions/ExtensionInstallDialog.tsx",
    import.meta.url,
  ),
  "utf8",
);

/** Return the capability names in the catalog's stable display order. */
function capabilitiesOf(capabilities) {
  return consentRowsFor(capabilities).map((row) => row.capability);
}

test("the consent list keeps catalog order and removes duplicates", () => {
  assert.deepEqual(
    capabilitiesOf(["ui.dialog", "chart.write", "chart.read", "document.write", "chart.read"]),
    ["chart.read", "chart.write", "document.write", "ui.dialog"],
  );
});

test("only declared grantable capabilities are shown", () => {
  assert.deepEqual(capabilitiesOf(["chart.read"]), ["chart.read"]);
  assert.deepEqual(capabilitiesOf([]), []);
});

test("the deprecated host.patch name never reaches the access summary", () => {
  assert.deepEqual(capabilitiesOf(["host.patch"]), []);
});

test("the review has one package-level Add action and no per-capability controls", () => {
  assert.match(dialog, /<ol className="redux-extension-consent-rows">/u);
  assert.doesNotMatch(dialog, /data-extension-enable|data-capability|consentDecision/u);
  assert.match(dialog, /settings\.extensions\.install\.confirm/u);
});
