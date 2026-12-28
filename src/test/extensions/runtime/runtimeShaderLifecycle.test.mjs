/** Verifies a package's runtime shader passes are scoped to its activation. */
import assert from "node:assert/strict";
import test from "node:test";
import { redux } from "../../../core/api/index.ts";
import { connectExtensionApi } from "../../../core/extensions/extensionApi.ts";
import { ExtensionRuntime } from "../../../core/extensions/extensionRuntime.ts";
import { runtimeShaders } from "../../../core/edit/preview/runtimeShaders.ts";
import { PreferenceStore } from "../../../core/state/preferences.ts";

connectExtensionApi(redux);

test("runtime shader passes follow Extension enable, disable, and unload", async () => {
  const id = `test.runtime-shader.${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const manifest = {
    kind: "extension",
    id,
    name: "Runtime shader lifecycle",
    version: "1.0.0",
    engines: { "rpe-redux": 1 },
    entry: "index.js",
    capabilities: ["preview.shader"],
  };
  const runtime = new ExtensionRuntime({
    preferenceStore: new PreferenceStore(),
    hostVersion: "1.0.0",
    sandboxFactory: (input) => ({
      start: async () => {
        const registered = input.context.shader.register({
          id: "probe",
          label: "Lifecycle probe",
          source: "void main() { gl_FragColor = vec4(1.0); }",
          mask: { kind: "note-field", field: "next", value: true },
        });
        assert.equal(registered.id, `extension.${id}.probe`);
        input.context.shader.setNoteField("note-1", "next", true);
      },
      dispose: () => {},
    }),
  });
  runtime.loadManifest(manifest, async () => ({
    source: "export default { activate() {} };",
  }));
  try {
    const enabled = await runtime.enableAsync(id, true);
    assert.equal(enabled.ok, true, JSON.stringify(enabled));
    assert.equal(runtimeShaders.list(id).length, 1);
    assert.equal(runtimeShaders.list(id)[0].id, `extension.${id}.probe`);
    assert.equal(runtimeShaders.getNoteField("note-1", "next", id), true);

    assert.equal(runtime.disable(id).ok, true);
    assert.equal(runtimeShaders.list(id).length, 0);
    assert.equal(runtimeShaders.getNoteField("note-1", "next", id), null);

    assert.equal((await runtime.enableAsync(id, true)).ok, true);
    assert.equal(runtimeShaders.list(id).length, 1);
    assert.equal(runtimeShaders.getNoteField("note-1", "next", id), true);
    await runtime.reloadEnabled();
    assert.equal(runtimeShaders.list(id).length, 1);
    assert.equal(runtimeShaders.getNoteField("note-1", "next", id), true);
  } finally {
    runtimeShaders.removeOwner(id);
    runtime.uninstall(id);
  }
});
