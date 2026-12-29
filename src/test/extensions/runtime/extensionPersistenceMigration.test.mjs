/**
 * Verifies the Extension rename migrates stored Mod-era preference keys once,
 * without losing installed-extension settings, consent, order, or keybindings.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  extensionPreferenceStore,
  hasDisabledExtensionVersion,
  hasPersistedExtensionState,
  pruneRetiredExtensionPreferences,
  readExtensionBootMarker,
  readExtensionOrder,
  readPersistedExtensionState,
  RETIRED_BUILTIN_EXTENSION_IDS,
  writePersistedExtensionState,
} from "../../../core/extensions/extensionRuntimeSupport.ts";
import {
  PREFERENCE_SECTIONS,
  PreferenceStore,
  preferences,
} from "../../../core/state/preferences.ts";
import { defineValue } from "../../../core/state/values.ts";

const manifest = { id: "test.migrate", version: "1.0.0" };

test("owner settings and values move from mod: to extension: on first read", () => {
  const store = new PreferenceStore();
  store.write(PREFERENCE_SECTIONS.settings, {
    "mod:test.migrate:theme": "dark",
    "mod:test.migrate:volume": "0.5",
    "other:owner:theme": "light",
  });
  const scoped = extensionPreferenceStore(PREFERENCE_SECTIONS.settings, "test.migrate", store);

  assert.equal(scoped.get("theme"), "dark");
  assert.equal(scoped.get("volume"), "0.5");

  let section = store.read(PREFERENCE_SECTIONS.settings, {});
  assert.equal(section["extension:test.migrate:theme"], "dark");
  assert.equal(section["extension:test.migrate:volume"], "0.5");
  assert.equal("mod:test.migrate:theme" in section, false);
  assert.equal("mod:test.migrate:volume" in section, false);
  assert.equal(section["other:owner:theme"], "light");

  scoped.set("theme", "light");
  section = store.read(PREFERENCE_SECTIONS.settings, {});
  assert.equal(section["extension:test.migrate:theme"], "light");
  assert.equal("mod:test.migrate:theme" in section, false);

  scoped.clear();
  section = store.read(PREFERENCE_SECTIONS.settings, {});
  assert.equal("extension:test.migrate:theme" in section, false);
  assert.equal("extension:test.migrate:volume" in section, false);
  assert.equal(section["other:owner:theme"], "light");
});

test("extension order and boot marker migrate from their mod: keys", () => {
  const store = new PreferenceStore();
  store.write(PREFERENCE_SECTIONS.settings, {
    "mod:order": ["a", "b"],
    "mod:boot": { id: "startup", at: 42 },
  });

  assert.deepEqual(readExtensionOrder(store), ["a", "b"]);
  assert.deepEqual(readExtensionBootMarker(store), { id: "startup", at: 42 });

  const section = store.read(PREFERENCE_SECTIONS.settings, {});
  assert.deepEqual(section["extension:order"], ["a", "b"]);
  assert.deepEqual(section["extension:boot"], { id: "startup", at: 42 });
  assert.equal("mod:order" in section, false);
  assert.equal("mod:boot" in section, false);
});

test("persisted consent and disabled state migrate and clear both spellings", () => {
  const store = new PreferenceStore();
  store.write(PREFERENCE_SECTIONS.settings, {
    "mod:test.migrate@1.0.0": {
      acknowledged: true,
      enabled: false,
      fingerprint: "fingerprint",
    },
  });

  assert.equal(hasPersistedExtensionState(manifest, store), true);
  assert.equal(hasDisabledExtensionVersion(manifest, store), true);
  assert.deepEqual(readPersistedExtensionState(manifest, store), {
    acknowledged: true,
    enabled: false,
    fingerprint: "fingerprint",
  });

  let section = store.read(PREFERENCE_SECTIONS.settings, {});
  assert.equal("extension:test.migrate@1.0.0" in section, true);
  assert.equal("mod:test.migrate@1.0.0" in section, false);

  writePersistedExtensionState(
    manifest,
    { acknowledged: false, enabled: true, fingerprint: null },
    store,
  );
  section = store.read(PREFERENCE_SECTIONS.settings, {});
  assert.deepEqual(section["extension:test.migrate@1.0.0"], {
    acknowledged: false,
    enabled: true,
    fingerprint: null,
  });
  assert.equal("mod:test.migrate@1.0.0" in section, false);
});

test("shortcut bindings move from the legacy mod.* storage key once", () => {
  const previous = preferences.read(PREFERENCE_SECTIONS.shortcuts, {});
  try {
    preferences.write(PREFERENCE_SECTIONS.shortcuts, {
      "mod.example.script.hello": ["CTRL+K"],
      keep: ["CTRL+L"],
    });
    const handle = defineValue({
      id: "shortcut:extension.example.script.hello",
      storageKey: "extension.example.script.hello",
      legacyStorageKey: "mod.example.script.hello",
      initial: [],
      persist: PREFERENCE_SECTIONS.shortcuts,
    });

    assert.deepEqual(handle.get(), ["CTRL+K"]);
    const section = preferences.read(PREFERENCE_SECTIONS.shortcuts, {});
    assert.deepEqual(section["extension.example.script.hello"], ["CTRL+K"]);
    assert.equal("mod.example.script.hello" in section, false);
    assert.deepEqual(section.keep, ["CTRL+L"]);
  } finally {
    preferences.write(PREFERENCE_SECTIONS.shortcuts, previous);
  }
});

test("pruneRetiredExtensionPreferences removes retired built-in keys idempotently", () => {
  assert.equal(RETIRED_BUILTIN_EXTENSION_IDS.has("builtin.official"), true);
  const store = new PreferenceStore();
  store.write(PREFERENCE_SECTIONS.settings, {
    "extension:builtin.official@1.0.0": { acknowledged: true, enabled: true, fingerprint: "a" },
    "mod:builtin.official@0.9.0": { acknowledged: true, enabled: false, fingerprint: "b" },
    "extension:builtin.official:flag": "1",
    "mod:builtin.official:flag": "0",
    "extension:builtin.official2@1.0.0": { acknowledged: true, enabled: true, fingerprint: "c" },
    "extension:demo.keep@1.0.0": { acknowledged: true, enabled: true, fingerprint: "d" },
    "extension:order": ["builtin.official", "demo.keep"],
    "mod:order": ["demo.keep", "builtin.official"],
    "extension:removed": [
      { id: "builtin.official", identity: "sha1", removedAt: 1 },
      { id: "demo.keep", identity: "sha2", removedAt: 2 },
    ],
  });
  store.write(PREFERENCE_SECTIONS.values, {
    "extension:builtin.official:cache": "stale",
    "mod:builtin.official:cache": "legacy",
    "extension:demo.keep:cache": "fresh",
  });
  store.write(PREFERENCE_SECTIONS.shortcuts, {
    "extension.builtin.official.script.mirror-y": ["CTRL+M"],
    "mod.builtin.official.script.to-tap": ["CTRL+T"],
    "extension.demo.keep.script.hello": ["CTRL+H"],
  });

  let writes = 0;
  const originalWrite = store.write.bind(store);
  store.write = (section, value) => {
    writes += 1;
    originalWrite(section, value);
  };

  assert.equal(pruneRetiredExtensionPreferences(store), true);
  assert.equal(writes, 3);

  const settings = store.read(PREFERENCE_SECTIONS.settings, {});
  assert.equal("extension:builtin.official@1.0.0" in settings, false);
  assert.equal("mod:builtin.official@0.9.0" in settings, false);
  assert.equal("extension:builtin.official:flag" in settings, false);
  assert.equal("mod:builtin.official:flag" in settings, false);
  assert.equal("extension:builtin.official2@1.0.0" in settings, true);
  assert.equal("extension:demo.keep@1.0.0" in settings, true);
  assert.deepEqual(settings["extension:order"], ["demo.keep"]);
  assert.deepEqual(settings["mod:order"], ["demo.keep"]);
  assert.deepEqual(settings["extension:removed"], [
    { id: "demo.keep", identity: "sha2", removedAt: 2 },
  ]);

  const values = store.read(PREFERENCE_SECTIONS.values, {});
  assert.equal("extension:builtin.official:cache" in values, false);
  assert.equal("mod:builtin.official:cache" in values, false);
  assert.equal(values["extension:demo.keep:cache"], "fresh");

  const shortcuts = store.read(PREFERENCE_SECTIONS.shortcuts, {});
  assert.equal("extension.builtin.official.script.mirror-y" in shortcuts, false);
  assert.equal("mod.builtin.official.script.to-tap" in shortcuts, false);
  assert.deepEqual(shortcuts["extension.demo.keep.script.hello"], ["CTRL+H"]);

  // Second pass must be a no-op with zero writes.
  assert.equal(pruneRetiredExtensionPreferences(store), false);
  assert.equal(writes, 3);
});

test("pruneRetiredExtensionPreferences drops empty removal list and skips untouched stores", () => {
  const store = new PreferenceStore();
  store.write(PREFERENCE_SECTIONS.settings, {
    "extension:removed": [{ id: "builtin.official", identity: "sha1", removedAt: 1 }],
  });
  assert.equal(pruneRetiredExtensionPreferences(store), true);
  const settings = store.read(PREFERENCE_SECTIONS.settings, {});
  assert.equal("extension:removed" in settings, false);

  const clean = new PreferenceStore();
  clean.write(PREFERENCE_SECTIONS.settings, {
    "mod:order": ["demo.keep"],
    "extension:demo.keep:key": "ok",
  });
  let writes = 0;
  const originalWrite = clean.write.bind(clean);
  clean.write = (section, value) => {
    writes += 1;
    originalWrite(section, value);
  };
  assert.equal(pruneRetiredExtensionPreferences(clean), false);
  assert.equal(writes, 0);
  assert.deepEqual(clean.read(PREFERENCE_SECTIONS.settings, {})["mod:order"], ["demo.keep"]);
});
