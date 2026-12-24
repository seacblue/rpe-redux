/**
 * Script i18n catalogs: hidden key allocation, explicit-key preservation,
 * runtime language switching, low-pressure editor fields, and Notice editing.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import React from "react";
import { connectChartApi } from "../../../core/edit/chart/api.ts";
import { connectSelectionApi } from "../../../core/edit/selection/api.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { connectTransactionApi } from "../../../core/edit/transaction/service.ts";
import { createChart } from "../../../core/global/chart/chart.ts";
import { registerBuiltinScripts } from "../../../core/scripts/builtinScripts.ts";
import { scriptRegistry } from "../../../core/scripts/scriptRegistry.ts";
import { connectScriptUiHost } from "../../../core/scripts/scriptUi.ts";
import { shortcutRegistry } from "../../../core/shortcuts/registry.ts";
import { PREFERENCE_SECTIONS, preferences } from "../../../core/state/preferences.ts";
import { getLanguage, setLanguage, tRaw } from "../../../i18n/index.ts";
import { createInteractiveDom, installTsxLoader } from "../../extensions/ui/tsxDomTestHarness.mjs";

installTsxLoader();

const store =
  await import("../../../frontend/screens/editor/inspector/scripts/scriptLibraryTree.ts");
const model = await import("../../../frontend/screens/editor/inspector/scripts/scriptI18nModel.ts");
const coreI18n = await import("../../../core/scripts/i18n.ts");
const { ScriptI18nEditor } =
  await import("../../../frontend/screens/editor/inspector/scripts/ScriptI18nEditor.tsx");
const { ScriptI18nEditorProvider } =
  await import("../../../frontend/screens/editor/inspector/scripts/scriptI18nContext.ts");
const { NoticeEditor } =
  await import("../../../frontend/screens/editor/inspector/scripts/scriptNodeEditorFields.tsx");

const uniqueName = (prefix = "i18n") =>
  `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;

/** Build the runtime Notice editor context shared by the editor and test harness. */
function noticeContext(translations, sourceLanguage, editingLanguage, onChange) {
  return {
    editable: true,
    sourceLanguage,
    editingLanguage,
    translations,
    rawText: (key, language = editingLanguage) =>
      model.rawScriptText(translations, language, key) ?? "",
    resolveText: (value, language = editingLanguage) =>
      model.displayScriptText(translations, sourceLanguage, value, language),
    setText: (key, text, language = editingLanguage) => {
      onChange(model.setScriptCatalogText(translations, language, key, text));
    },
  };
}

test("local scripts store meta.name, description, and notices in one catalog", () => {
  const previousLanguage = getLanguage();
  setLanguage("zh");
  try {
    const name = uniqueName("镜像");
    const created = store.createScriptLibraryScript(name, "");
    assert.equal(created.sourceLanguage, "zh");
    assert.equal(created.nameKey, "meta.name");
    assert.equal(created.translations.zh["meta.name"], name);
    assert.equal(created.translations.en, undefined);

    let updated = store.updateScriptLibraryScriptProgram(created.id, {
      steps: [{ op: "notice", message: "已更新 {updated} 个音符" }],
      translations: {
        zh: {
          "meta.name": name,
          "meta.description": "按中点镜像选中的音符。",
        },
      },
    });
    const noticeKey = updated.steps[0].message.key;
    assert.match(noticeKey, /^notice_[a-z0-9]+$/u);
    assert.equal(noticeKey.includes("更新"), false, "keys never derive from notice text");
    assert.equal(updated.descriptionKey, "meta.description");
    assert.equal(updated.translations.zh["meta.description"], "按中点镜像选中的音符。");
    assert.equal(updated.translations.zh[noticeKey], "已更新 {updated} 个音符");

    const originalKey = noticeKey;
    updated = store.updateScriptLibraryScriptProgram(created.id, {
      translations: {
        ...updated.translations,
        zh: { ...updated.translations.zh, [noticeKey]: "已更新 {updated} 条" },
      },
    });
    assert.equal(updated.steps[0].message.key, originalKey);
    assert.equal(updated.translations.zh[noticeKey], "已更新 {updated} 条");

    const snapshot = scriptRegistry.list().find((entry) => entry.id === created.id);
    assert.ok(snapshot);
    assert.equal(snapshot.nameKey, "meta.name");
    assert.equal(snapshot.descriptionKey, "meta.description");
    assert.equal(snapshot.steps[0].message.key, originalKey);
    assert.equal(tRaw(snapshot.label), name);
    assert.equal(tRaw(snapshot.description), "按中点镜像选中的音符。");

    updated = store.updateScriptLibraryScriptProgram(created.id, {
      translations: {
        ...updated.translations,
        en: {
          "meta.name": "Mirror notes",
          [noticeKey]: "Updated {updated} notes",
        },
      },
    });
    assert.equal(tRaw(snapshot.label), name);
    setLanguage("en");
    assert.equal(tRaw(snapshot.label), "Mirror notes");
    assert.equal(
      tRaw(snapshot.description),
      "按中点镜像选中的音符。",
      "missing target description falls back to the source language",
    );

    store.updateScriptLibraryScriptProgram(created.id, { steps: [] });
    const pruned = store.getScriptLibraryTree().scripts.find((script) => script.id === created.id);
    assert.ok(pruned);
    assert.equal(
      Object.keys(pruned.translations.en ?? {}).includes(originalKey),
      false,
      "deleting the last Notice reference prunes its generated entries",
    );
    assert.equal(pruned.translations.zh["meta.name"], name);
  } finally {
    setLanguage(previousLanguage);
  }
});

test("runtime notices and shortcut titles switch language without re-registering", async () => {
  const previousLanguage = getLanguage();
  const notices = [];
  const disconnectUi = connectScriptUiHost({
    capabilities: ["notice"],
    notice(_request, message) {
      notices.push(message);
    },
    async confirm() {
      return false;
    },
    progress() {
      throw new Error("progress is not part of this test");
    },
    async input() {
      return null;
    },
    async select() {
      return null;
    },
    async guide() {
      return { status: "cancelled", values: [] };
    },
  });
  const session = new EditorSession(createChart());
  const disconnects = [
    connectChartApi({ chart: () => session.chart }),
    connectSelectionApi({ session: () => session }),
    connectTransactionApi({ session: () => session }),
  ];
  try {
    setLanguage("zh");
    const created = store.createScriptLibraryScript(uniqueName("切换"), "");
    const updated = store.updateScriptLibraryScriptProgram(created.id, {
      steps: [{ op: "notice", message: "已完成" }],
      defaultShortcuts: [{ key: "F8" }],
      translations: {
        zh: { "meta.name": created.name },
        en: { "meta.name": "Language switch" },
      },
    });
    const noticeKey = updated.steps[0].message.key;
    store.updateScriptLibraryScriptProgram(created.id, {
      translations: {
        zh: { ...updated.translations.zh, [noticeKey]: "已完成" },
        en: { ...updated.translations.en, [noticeKey]: "Done" },
      },
    });
    const snapshot = scriptRegistry.list().find((entry) => entry.id === created.id);
    assert.ok(snapshot);
    const bindingsBefore = JSON.stringify(shortcutRegistry.bindingsOf(snapshot.shortcutId));

    setLanguage("zh");
    const zhRun = await scriptRegistry.run(snapshot.id);
    assert.equal(zhRun.ok, true, zhRun.ok ? "" : zhRun.reason);
    assert.equal(tRaw(snapshot.label), created.name);

    setLanguage("en");
    const enRun = await scriptRegistry.run(snapshot.id);
    assert.equal(enRun.ok, true, enRun.ok ? "" : enRun.reason);
    assert.equal(tRaw(snapshot.label), "Language switch");
    assert.deepEqual(notices, ["已完成", "Done"]);
    assert.equal(
      JSON.stringify(shortcutRegistry.bindingsOf(snapshot.shortcutId)),
      bindingsBefore,
      "switching language keeps the same shortcut command and user binding",
    );
  } finally {
    setLanguage(previousLanguage);
    for (const disconnect of disconnects.reverse()) {
      disconnect();
    }
    disconnectUi();
  }
});

test("legacy literal names and notices migrate deterministically and preserve explicit keys", () => {
  const previousLanguage = getLanguage();
  setLanguage("zh");
  try {
    const legacyId = `legacy-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const explicitId = `explicit-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const stored = preferences.read(PREFERENCE_SECTIONS.values, null);
    const values = stored && typeof stored === "object" ? stored : {};
    const tree = values["scripts.libraryTree"];
    const scripts = Array.isArray(tree?.scripts) ? tree.scripts : [];
    preferences.write(PREFERENCE_SECTIONS.values, {
      ...values,
      "scripts.libraryTree": {
        ...(tree && typeof tree === "object" ? tree : {}),
        scripts: [
          ...scripts.filter((entry) => entry.id !== legacyId && entry.id !== explicitId),
          {
            id: legacyId,
            name: "旧脚本",
            folderId: "",
            steps: [{ op: "notice", message: "旧提示 {count}" }],
          },
          {
            id: explicitId,
            name: { key: "custom.name" },
            description: { key: "custom.description" },
            sourceLanguage: "en",
            folderId: "",
            steps: [{ op: "notice", message: { key: "custom.notice" } }],
            translations: {
              en: {
                "custom.name": "Explicit name",
                "custom.description": "Explicit description",
                "custom.notice": "Explicit notice",
              },
              zh: { "custom.name": "显式名称" },
            },
          },
        ],
      },
    });

    const first = store.getScriptLibraryTree();
    const legacy = first.scripts.find((script) => script.id === legacyId);
    assert.ok(legacy);
    const legacyKey = legacy.steps[0].message.key;
    assert.match(legacyKey, /^notice_/u);
    assert.equal(legacy.translations.zh["meta.name"], "旧脚本");
    assert.equal(legacy.translations.zh[legacyKey], "旧提示 {count}");

    // Re-reading the same legacy bytes keeps the generated id stable.
    const legacyAgain = store
      .getScriptLibraryTree()
      .scripts.find((script) => script.id === legacyId);
    assert.equal(legacyAgain.steps[0].message.key, legacyKey);

    store.updateScriptLibraryScriptProgram(legacyId, { defaultShortcuts: [{ key: "F9" }] });
    const migratedRecord = preferences
      .read(PREFERENCE_SECTIONS.values, null)
      ["scripts.libraryTree"].scripts.find((script) => script.id === legacyId);
    assert.deepEqual(migratedRecord.name, { key: "meta.name" });
    assert.equal(migratedRecord.sourceLanguage, "zh");
    assert.equal(migratedRecord.steps[0].message.key, legacyKey);

    const explicit = store
      .getScriptLibraryTree()
      .scripts.find((script) => script.id === explicitId);
    assert.ok(explicit);
    assert.equal(explicit.nameKey, "custom.name");
    assert.equal(explicit.descriptionKey, "custom.description");
    assert.equal(explicit.steps[0].message.key, "custom.notice");
    assert.equal(explicit.translations.en["custom.notice"], "Explicit notice");
    const explicitSnapshot = scriptRegistry.list().find((entry) => entry.id === explicitId);
    assert.ok(explicitSnapshot);
    assert.equal(explicitSnapshot.steps[0].message.key, "custom.notice");

    // Updating a local script never rewrites explicit imported keys.
    store.updateScriptLibraryScriptProgram(explicitId, { steps: explicit.steps });
    const explicitAfter = store
      .getScriptLibraryTree()
      .scripts.find((script) => script.id === explicitId);
    assert.equal(explicitAfter.steps[0].message.key, "custom.notice");
    assert.equal(explicitAfter.translations.en["custom.notice"], "Explicit notice");
  } finally {
    setLanguage(previousLanguage);
  }
});

test("built-in scripts keep their explicit semantic keys and source-language fallback", () => {
  const previousLanguage = getLanguage();
  const id = `builtin-i18n-${Date.now()}`;
  const dispose = registerBuiltinScripts([
    {
      manifest: {
        id,
        label: { key: "script.Fixture.label" },
        description: { key: "script.Fixture.description" },
        steps: [{ op: "notice", message: { key: "notice.fixture.updated" } }],
      },
      translations: {
        en: {
          "script.Fixture.label": "Fixture",
          "script.Fixture.description": "Source description",
          "notice.fixture.updated": "Updated {count}",
        },
        zh: {
          "script.Fixture.label": "夹具",
          "notice.fixture.updated": "已更新 {count}",
        },
      },
    },
  ]);
  try {
    const snapshot = scriptRegistry.list().find((entry) => entry.id === id);
    assert.ok(snapshot);
    assert.equal(snapshot.nameKey, "script.Fixture.label");
    assert.equal(snapshot.descriptionKey, "script.Fixture.description");
    assert.equal(snapshot.steps[0].message.key, "notice.fixture.updated");
    assert.equal(snapshot.translations.en["notice.fixture.updated"], "Updated {count}");
    assert.equal(snapshot.translations.zh["script.Fixture.label"], "夹具");
    setLanguage("zh");
    assert.equal(tRaw(snapshot.label), "夹具");
    assert.equal(tRaw(snapshot.description), "Source description");
    setLanguage("en");
    assert.equal(tRaw(snapshot.label), "Fixture");
    assert.equal(
      coreI18n.resolveScriptText(
        snapshot.translations,
        snapshot.sourceLanguage,
        snapshot.steps[0].message,
        "zh",
      ),
      "已更新 {count}",
    );
  } finally {
    dispose();
    setLanguage(previousLanguage);
  }
});

test("a target language can become the source while the old source stays available", () => {
  const previousLanguage = getLanguage();
  setLanguage("zh");
  try {
    const created = store.createScriptLibraryScript(uniqueName("SourceSwitch"), "", "zh");
    let updated = store.updateScriptLibraryScriptProgram(created.id, {
      steps: [{ op: "notice", message: "中文提示" }],
    });
    const noticeKey = updated.steps[0].message.key;
    updated = store.updateScriptLibraryScriptProgram(created.id, {
      translations: {
        ...updated.translations,
        en: { "meta.name": "English source" },
      },
    });
    updated = store.updateScriptLibraryScriptProgram(created.id, { sourceLanguage: "en" });
    assert.equal(updated.sourceLanguage, "en");
    assert.equal(updated.translations.en["meta.name"], "English source");
    assert.equal(updated.translations.zh["meta.name"], created.name);
    assert.equal(updated.translations.zh[noticeKey], "中文提示");
    const snapshot = scriptRegistry.list().find((entry) => entry.id === created.id);
    assert.ok(snapshot);
    assert.equal(snapshot.sourceLanguage, "en");
    assert.equal(
      coreI18n.resolveScriptText(snapshot.translations, "en", { key: noticeKey }, "en"),
      "中文提示",
      "an untranslated entry in the new source keeps the previous text as fallback",
    );
    setLanguage("en");
    assert.equal(tRaw(snapshot.label), "English source");
    setLanguage("zh");
    assert.equal(tRaw(snapshot.label), created.name);

    const nameless = store.createScriptLibraryScript(uniqueName("CopySourceName"), "", "zh");
    store.updateScriptLibraryScriptProgram(nameless.id, {
      translations: {
        zh: { "meta.name": nameless.name },
        en: { "meta.description": "English description" },
      },
    });
    const switched = store.updateScriptLibraryScriptProgram(nameless.id, { sourceLanguage: "en" });
    assert.equal(switched.sourceLanguage, "en");
    assert.equal(
      switched.translations.en["meta.name"],
      nameless.name,
      "setting a language without a name as source inherits the previous source name",
    );
  } finally {
    setLanguage(previousLanguage);
  }
});

test("text editor hides generated keys and offers no completion pressure", async () => {
  const previousLanguage = getLanguage();
  setLanguage("en");
  const dom = await createInteractiveDom();
  try {
    const created = store.createScriptLibraryScript(uniqueName("Editor"), "", "zh");
    const updated = store.updateScriptLibraryScriptProgram(created.id, {
      steps: [{ op: "notice", message: "源语言提示" }],
      translations: {
        zh: {
          "meta.name": created.name,
          "meta.description": "源语言描述",
        },
      },
    });
    const noticeKey = updated.steps[0].message.key;
    const changes = [];
    const sourceChanges = [];
    function Harness() {
      const [translations, setTranslations] = React.useState(updated.translations);
      const [sourceLanguage, setSourceLanguage] = React.useState("zh");
      return React.createElement(ScriptI18nEditor, {
        scriptId: updated.id,
        nameKey: updated.nameKey,
        descriptionKey: updated.descriptionKey,
        sourceLanguage,
        translations,
        steps: updated.steps,
        editable: true,
        onChangeTranslations: (next) => {
          changes.push(next);
          setTranslations(next);
        },
        onSetSourceLanguage: (language) => {
          sourceChanges.push(language);
          setSourceLanguage(language);
        },
      });
    }
    await dom.render(React.createElement(Harness));
    assert.equal(dom.container.querySelector("[data-script-i18n-view='true']") !== null, true);
    assert.equal(dom.container.textContent.includes("meta.name"), false);
    assert.equal(dom.container.textContent.includes("meta.description"), false);
    assert.equal(dom.container.textContent.includes(noticeKey), false);
    assert.equal(dom.container.querySelector("[role='alert']"), null);
    assert.equal(/%|完成度|completion/iu.test(dom.container.textContent), false);

    const addEnglish = dom.container.querySelector("[data-script-i18n-add-language='en']");
    assert.ok(addEnglish, "secondary language is opt-in");
    await dom.act(async () => {
      addEnglish.dispatchEvent(new dom.TestEvent("click", { bubbles: true, cancelable: true }));
    });
    assert.ok(dom.container.querySelector("[data-script-i18n-language='en']"));

    const nameInput = dom.container.querySelector(`#${updated.id}-i18n-name`);
    const descriptionInput = dom.container.querySelector(`#${updated.id}-i18n-description`);
    const noticeInput = dom.container.querySelector(`#${updated.id}-i18n-${noticeKey}`);
    assert.ok(nameInput && descriptionInput && noticeInput);
    assert.equal(nameInput.value, "");
    assert.equal(nameInput.getAttribute("placeholder"), updated.name);
    assert.equal(descriptionInput.getAttribute("placeholder"), "源语言描述");
    assert.equal(noticeInput.getAttribute("placeholder"), "源语言提示");
    assert.equal(dom.container.querySelector("textarea"), null, "all fields stay fixed height");
    assert.equal(dom.container.textContent.includes("留空的文案"), false);

    await dom.act(async () => {
      nameInput.focus();
    });
    await dom.setInputValue(nameInput, "Editor script");
    await dom.act(async () => {
      nameInput.blur();
    });
    await dom.act(async () => {
      noticeInput.focus();
    });
    await dom.setInputValue(noticeInput, "Translated notice");
    await dom.act(async () => {
      noticeInput.blur();
    });
    const latest = changes.at(-1);
    assert.ok(latest);
    assert.equal(latest.en["meta.name"], "Editor script");
    assert.equal(latest.en[noticeKey], "Translated notice");
    assert.equal(latest.zh[noticeKey], "源语言提示");
    assert.equal(dom.container.querySelector("[role='alert']"), null);

    const setSource = dom.container.querySelector("[data-script-i18n-set-source='en']");
    assert.ok(setSource, "an active target language offers Set as source");
    await dom.act(async () => {
      setSource.dispatchEvent(new dom.TestEvent("click", { bubbles: true, cancelable: true }));
    });
    assert.deepEqual(sourceChanges, ["en"]);
    assert.equal(dom.container.querySelector("[data-script-i18n-set-source='en']"), null);

    const zhTab = dom.container.querySelector("[data-script-i18n-language='zh']");
    await dom.act(async () => {
      zhTab.dispatchEvent(new dom.TestEvent("click", { bubbles: true, cancelable: true }));
    });
    const zhName = dom.container.querySelector(`#${updated.id}-i18n-name`);
    assert.equal(zhName.value, updated.name);
  } finally {
    await dom.cleanup();
    setLanguage(previousLanguage);
  }
});

test("Notice editor edits the active catalog entry and keeps the hidden key stable", async () => {
  const previousLanguage = getLanguage();
  setLanguage("en");
  const dom = await createInteractiveDom();
  try {
    const key = "notice_editorcase";
    const initial = { zh: { [key]: "正在处理" } };
    const state = { translations: initial, step: { op: "notice", message: { key } } };
    function Harness() {
      const [translations, setTranslations] = React.useState(initial);
      const [step, setStep] = React.useState({ op: "notice", message: { key } });
      state.translations = translations;
      state.step = step;
      const context = noticeContext(translations, "zh", "en", setTranslations);
      return React.createElement(
        ScriptI18nEditorProvider,
        { value: context },
        React.createElement(NoticeEditor, { step, onChange: setStep }),
      );
    }
    await dom.render(React.createElement(Harness));
    const input = dom.container.querySelector("input");
    assert.ok(input);
    assert.equal(input.value, "", "target language starts empty and falls back quietly");
    assert.equal(input.getAttribute("placeholder"), "正在处理");
    assert.equal(dom.container.textContent.includes(key), false);

    await dom.act(async () => {
      input.focus();
    });
    await dom.setInputValue(input, "Working {count}");
    assert.equal(input.value, "Working {count}");
    await dom.act(async () => {
      input.blur();
    });
    assert.equal(
      state.step.message.key,
      key,
      "editing a translation never replaces the step with literal text",
    );
    assert.equal(state.translations.en[key], "Working {count}");
    assert.equal(state.translations.zh[key], "正在处理");
  } finally {
    await dom.cleanup();
    setLanguage(previousLanguage);
  }
});

test("script detail header places the Flow / Text switch on the right without shortcut binding", () => {
  const source = readFileSync(
    new URL(
      "../../../frontend/screens/editor/inspector/scripts/ScriptWorkbenchPanel.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  assert.equal(source.includes("ShortcutBindingControl"), false);
  assert.equal(source.includes("redux-script-detail-tabs"), false);
  assert.match(source, /Segmented[\s\S]*?className="redux-script-detail-view-switch"/u);
  assert.match(source, /workspace\.scripts\.i18n\.tabFlow/u);
  assert.match(source, /workspace\.scripts\.i18n\.tabText/u);
  assert.match(source, /redux-script-secondary-header-actions[\s\S]*?Segmented/u);
});
