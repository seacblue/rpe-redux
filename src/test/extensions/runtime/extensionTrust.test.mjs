/** Pins the separation between built-in ids, content trust, and user consent. */
import assert from "node:assert/strict";
import test from "node:test";
import { matchesBuiltinTrust } from "../../../frontend/platform/extensionTrust.ts";
import { consentOf, trustStateOf } from "../../../core/extensions/extensionTrust.ts";
import { ExtensionRuntime } from "../../../core/extensions/extensionRuntime.ts";
import { PreferenceStore } from "../../../core/state/preferences.ts";

test("a matching built-in id does not verify different package content", () => {
  const expected = { version: "1.0.0", fingerprint: "shipped" };

  assert.equal(matchesBuiltinTrust(expected, "1.0.0", "spoofed"), false);
  assert.equal(matchesBuiltinTrust(expected, "1.0.1", "shipped"), false);
});

test("an unverified built-in-looking package still needs consent", () => {
  const facts = {
    manifest: { id: "builtin.official" },
    status: "loaded",
    error: null,
    fingerprint: "spoofed",
    source: "portable",
    verifiedBuiltin: false,
    riskAcknowledged: false,
    acknowledgedFingerprint: null,
    consentStale: false,
  };

  assert.equal(consentOf(facts), "none");
  assert.equal(trustStateOf(facts), "external-pending");
});

test("the runtime publishes the host's built-in verification for read-only surfaces", () => {
  const runtime = new ExtensionRuntime({
    preferenceStore: new PreferenceStore(),
    hostVersion: "1.0.0",
  });
  const id = `test.builtin.snapshot.${Date.now()}`;
  const result = runtime.loadManifest(
    {
      kind: "extension",
      id,
      name: id,
      version: "1.0.0",
      engines: { "rpe-redux": 1 },
      entry: "index.js",
    },
    async () => ({ source: "export default {};" }),
    { source: "bundled", verifiedBuiltin: true },
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(runtime.list()[0]?.verifiedBuiltin, true);
  assert.equal(runtime.uninstall(id).ok, true);
});
