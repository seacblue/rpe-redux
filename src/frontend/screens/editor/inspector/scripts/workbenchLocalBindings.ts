/**
 * Synchronizes workbench-local scripts, built-in reference templates, and
 * user-configured gesture triggers with the shared `shortcutRegistry` and
 * `scriptTriggerRegistry` so Settings -> Shortcuts and global gesture dispatch
 * stay bidirectionally aligned with the Script Workbench.
 */
import { scriptSelectionKey } from "../../../../../core/extensions/scriptProjection.ts";
import { BUILTIN_SCRIPT_TEMPLATES } from "../../../../../core/extensions/scriptTemplates.ts";
import { scriptTriggerRegistry } from "../../../../../core/extensions/scriptTriggers.ts";
import { scriptRegistry } from "../../../../../core/extensions/scripts.ts";
import { shortcutRegistry } from "../../../../../core/shortcuts/registry.ts";
import type { ShortcutDisposer } from "../../../../../core/shortcuts/types.ts";
import { t, type MessageKey } from "../../../../../i18n/index.ts";
import {
  readScriptLibrary,
  subscribeScriptLibrary,
  WORKBENCH_LOCAL_OWNER,
  writeScriptLibrary,
} from "./scriptLibrary.ts";
import {
  localScriptId,
  runDeclarativeStepsScript,
  runRegisteredScript,
} from "./scriptWorkbenchRunner.ts";

export { WORKBENCH_LOCAL_OWNER };

/** Owner identifier used for read-only built-in reference templates. */
export const WORKBENCH_TEMPLATE_OWNER = "builtin.templates";

const LOCAL_CATEGORY_ID = `extension.${WORKBENCH_LOCAL_OWNER}`;
const TEMPLATE_CATEGORY_ID = `extension.${WORKBENCH_TEMPLATE_OWNER}`;

/** Stable shortcut registry id for one workbench-local script. */
export function workbenchLocalShortcutId(scriptId: string): string {
  return `extension.${WORKBENCH_LOCAL_OWNER}.script.${scriptId}`;
}

/** Stable shortcut registry id for one built-in reference template. */
export function workbenchTemplateShortcutId(templateId: string): string {
  return `extension.${WORKBENCH_TEMPLATE_OWNER}.script.${templateId}`;
}

interface ManagedBinding<TDisposer extends () => void> {
  readonly signature: string;
  readonly dispose: TDisposer;
}

let installed = false;
let syncing = false;
const shortcutDisposers = new Map<string, ManagedBinding<ShortcutDisposer>>();
const triggerDisposers = new Map<string, ManagedBinding<() => void>>();
let categoryDisposers: ShortcutDisposer[] = [];

/** Migrate legacy fallback `library.shortcuts` into `shortcutRegistry` once. */
function migrateLegacyLocalShortcuts(shortcutIds: ReadonlyMap<string, string>): void {
  const library = readScriptLibrary();
  const legacy = library.shortcuts;
  if (!legacy || Object.keys(legacy).length === 0) {
    return;
  }
  let migrated = false;
  const remaining = { ...legacy };
  for (const [selectionKey, bindings] of Object.entries(legacy)) {
    const shortcutId = shortcutIds.get(selectionKey);
    if (!shortcutId || !Array.isArray(bindings)) {
      continue;
    }
    const existing = shortcutRegistry.bindingsOf(shortcutId);
    if (existing.length === 0 && bindings.length > 0) {
      for (const binding of bindings) {
        shortcutRegistry.addBinding(shortcutId, binding);
      }
    }
    delete remaining[selectionKey];
    migrated = true;
  }
  if (migrated) {
    writeScriptLibrary({ ...library, shortcuts: remaining });
  }
}

/** Reconcile a managed disposer map against the desired key/signature table without disrupting unchanged entries. */
function reconcileManagedBindings<TDisposer extends () => void>(
  current: Map<string, ManagedBinding<TDisposer>>,
  desired: ReadonlyMap<string, { readonly signature: string; readonly register: () => TDisposer }>,
): void {
  for (const [key, entry] of [...current.entries()]) {
    if (!desired.has(key)) {
      entry.dispose();
      current.delete(key);
    }
  }
  for (const [key, spec] of desired.entries()) {
    const existing = current.get(key);
    if (existing && existing.signature === spec.signature) {
      continue;
    }
    if (existing) {
      existing.dispose();
      current.delete(key);
    }
    current.set(key, { signature: spec.signature, dispose: spec.register() });
  }
}

/** Reconcile every local script, built-in template, and workbench trigger override incrementally. */
export function syncWorkbenchLocalBindings(): void {
  if (syncing) {
    return;
  }
  syncing = true;
  try {
    const library = readScriptLibrary();
    const desiredShortcuts = new Map<string, string>();
    const nextShortcuts = new Map<
      string,
      { readonly signature: string; readonly register: () => ShortcutDisposer }
    >();
    const nextTriggers = new Map<
      string,
      { readonly signature: string; readonly register: () => () => void }
    >();

    if (categoryDisposers.length === 0) {
      categoryDisposers = [
        shortcutRegistry.registerCategory({
          id: LOCAL_CATEGORY_ID,
          title: "workspace.scripts.studio.library.myScripts",
          order: 65,
        }).dispose,
        shortcutRegistry.registerCategory({
          id: TEMPLATE_CATEGORY_ID,
          title: "workspace.scripts.studio.template.group",
          order: 64,
        }).dispose,
      ];
    }

    for (const template of BUILTIN_SCRIPT_TEMPLATES) {
      const selectionKey = scriptSelectionKey({
        owner: WORKBENCH_TEMPLATE_OWNER,
        scriptId: template.id,
      });
      const shortcutId = workbenchTemplateShortcutId(template.id);
      desiredShortcuts.set(selectionKey, shortcutId);
      const label = t(template.labelKey as MessageKey);
      nextShortcuts.set(shortcutId, {
        signature: `${TEMPLATE_CATEGORY_ID}:${template.labelKey}`,
        register: () =>
          shortcutRegistry.registerShortcut({
            id: shortcutId,
            category: TEMPLATE_CATEGORY_ID,
            title: template.labelKey,
            defaults: [],
            scope: "editor",
            run: () => {
              void runDeclarativeStepsScript({
                owner: WORKBENCH_TEMPLATE_OWNER,
                scriptId: template.id,
                label: t(template.labelKey as MessageKey),
                steps: template.steps,
                parameters: template.parameters,
              });
            },
          }),
      });
      const triggers = library.triggers?.[selectionKey];
      if (triggers && triggers.length > 0) {
        const triggerKey = `workbench-template:${template.id}`;
        nextTriggers.set(triggerKey, {
          signature: JSON.stringify({ label, triggers }),
          register: () =>
            scriptTriggerRegistry.register(triggerKey, {
              label,
              triggers,
              invoke: async (trigger) => {
                await runDeclarativeStepsScript({
                  owner: WORKBENCH_TEMPLATE_OWNER,
                  scriptId: template.id,
                  label: t(template.labelKey as MessageKey),
                  steps: template.steps,
                  parameters: template.parameters,
                  trigger,
                });
              },
            }),
        });
      }
    }

    for (const script of library.scripts) {
      const selectionKey = scriptSelectionKey({
        owner: WORKBENCH_LOCAL_OWNER,
        scriptId: script.id,
      });
      const shortcutId = workbenchLocalShortcutId(script.id);
      desiredShortcuts.set(selectionKey, shortcutId);
      nextShortcuts.set(shortcutId, {
        signature: `${LOCAL_CATEGORY_ID}:${script.name}`,
        register: () =>
          shortcutRegistry.registerShortcut({
            id: shortcutId,
            category: LOCAL_CATEGORY_ID,
            title: script.name,
            defaults: [],
            scope: "editor",
            run: () => {
              const latest = readScriptLibrary().scripts.find((entry) => entry.id === script.id);
              if (!latest) {
                return;
              }
              void runDeclarativeStepsScript({
                owner: WORKBENCH_LOCAL_OWNER,
                scriptId: latest.id,
                label: latest.name,
                steps: latest.steps,
                parameters: latest.parameters,
                origin: latest.origin,
              });
            },
          }),
      });
      const triggers = library.triggers?.[selectionKey] ?? script.triggers;
      if (triggers && triggers.length > 0) {
        nextTriggers.set(selectionKey, {
          signature: JSON.stringify({ label: script.name, triggers }),
          register: () =>
            scriptTriggerRegistry.register(selectionKey, {
              label: script.name,
              triggers,
              invoke: async (trigger) => {
                const latest = readScriptLibrary().scripts.find((entry) => entry.id === script.id);
                if (!latest) {
                  return;
                }
                await runDeclarativeStepsScript({
                  owner: WORKBENCH_LOCAL_OWNER,
                  scriptId: latest.id,
                  label: latest.name,
                  steps: latest.steps,
                  parameters: latest.parameters,
                  origin: latest.origin,
                  trigger,
                });
              },
            }),
        });
      }
    }

    for (const script of scriptRegistry.list()) {
      const metadataKey = scriptSelectionKey({
        owner: script.owner,
        scriptId: localScriptId(script),
      });
      const legacyKey = scriptSelectionKey({ owner: script.owner, scriptId: script.scriptId });
      const triggers = library.triggers?.[metadataKey] ?? library.triggers?.[legacyKey];
      if (triggers && triggers.length > 0) {
        const overrideKey = `workbench-override:${script.id}`;
        const targetScriptId = script.id;
        nextTriggers.set(overrideKey, {
          signature: JSON.stringify({ label: script.label, triggers, overrides: targetScriptId }),
          register: () =>
            scriptTriggerRegistry.register(overrideKey, {
              label: script.label,
              triggers,
              overrides: targetScriptId,
              invoke: async (trigger) => {
                const latestScript = scriptRegistry
                  .list()
                  .find((entry) => entry.id === targetScriptId);
                if (!latestScript) {
                  return;
                }
                const latestLibrary = readScriptLibrary();
                const draft = latestLibrary.drafts[metadataKey] ?? latestLibrary.drafts[legacyKey];
                await runRegisteredScript({
                  script: latestScript,
                  title: t("workspace.scripts.parameters.title", { script: latestScript.label }),
                  programOverrideSteps: draft,
                  trigger,
                });
              },
            }),
        });
      }
    }

    reconcileManagedBindings(shortcutDisposers, nextShortcuts);
    reconcileManagedBindings(triggerDisposers, nextTriggers);

    migrateLegacyLocalShortcuts(desiredShortcuts);
  } finally {
    syncing = false;
  }
}

/** Install singleton synchronization between workbench library and global shortcut/trigger registries. */
export function installWorkbenchLocalBindings(): void {
  if (installed) {
    syncWorkbenchLocalBindings();
    return;
  }
  installed = true;
  syncWorkbenchLocalBindings();
  subscribeScriptLibrary(() => {
    syncWorkbenchLocalBindings();
  });
  scriptRegistry.subscribe(() => {
    syncWorkbenchLocalBindings();
  });
}
