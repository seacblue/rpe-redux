/**
 * Registration of shipped standalone script folders.
 *
 * Each folder contributes one script and its own translation catalog. Built-ins
 * use the same registry, shortcut ownership, and execution path as user scripts.
 */
import {
  extensionTextKey,
  registerExtensionTranslations,
  resolveExtensionText,
  type ExtensionText,
  type ExtensionTranslations,
} from "./i18n.ts";
import { scriptRegistry, type ScriptDefinition, type ScriptDisposer } from "./scriptRegistry.ts";
import type { Shortcut, ShortcutScope } from "../shortcuts/types.ts";
import type { ExtensionParameterSchema } from "./parameters.ts";
import type { ExtensionScriptStep } from "./steps.ts";
import { isRecord } from "../utils/guards.ts";

/** Raw manifest and translations read from one shipped script folder. */
export interface BuiltinScriptFolder {
  readonly manifest: unknown;
  readonly translations?: ExtensionTranslations;
}

/** Read one manifest into the registry definition when it has the authoring shape. */
export function builtinScriptDefinition(folder: BuiltinScriptFolder): {
  readonly definition: ScriptDefinition;
  readonly owner: string;
  readonly resolveText: (text: ExtensionText) => string;
} | null {
  const manifest = folder.manifest;
  if (!isRecord(manifest)) {
    return null;
  }
  if (
    typeof manifest.id !== "string" ||
    !/^[a-z][a-z0-9._-]{0,63}$/.test(manifest.id) ||
    !Array.isArray(manifest.steps)
  ) {
    return null;
  }
  const owner = `scripts.builtin.${manifest.id}`;
  const translations = folder.translations;
  const resolveText = (text: ExtensionText): string =>
    resolveExtensionText(owner, translations, text);
  const labelText: ExtensionText =
    typeof manifest.label === "string" || isRecord(manifest.label)
      ? (manifest.label as ExtensionText)
      : { key: "label" };
  const descriptionText: ExtensionText | undefined =
    typeof manifest.description === "string" || isRecord(manifest.description)
      ? (manifest.description as ExtensionText)
      : undefined;
  const defaultShortcuts = Array.isArray(manifest.defaultShortcuts)
    ? (manifest.defaultShortcuts as readonly Shortcut[])
    : undefined;
  const shortcutScope =
    manifest.shortcutScope === "app" ||
    manifest.shortcutScope === "instrument" ||
    manifest.shortcutScope === "workspace" ||
    manifest.shortcutScope === "editor" ||
    manifest.shortcutScope === "surface" ||
    manifest.shortcutScope === "modal"
      ? (manifest.shortcutScope as ShortcutScope)
      : undefined;
  const parameters = isRecord(manifest.parameters)
    ? (manifest.parameters as unknown as ExtensionParameterSchema)
    : undefined;
  const definition: ScriptDefinition = {
    id: manifest.id,
    label: extensionTextKey(owner, labelText),
    ...(descriptionText === undefined
      ? {}
      : { description: extensionTextKey(owner, descriptionText) }),
    ...(defaultShortcuts === undefined ? {} : { defaultShortcuts }),
    ...(shortcutScope === undefined ? {} : { shortcutScope }),
    ...(parameters === undefined ? {} : { parameters }),
    ...(typeof manifest.source === "string" ? { source: manifest.source } : {}),
    steps: manifest.steps as readonly ExtensionScriptStep[],
    builtin: true,
  };
  return { definition, owner, resolveText };
}

/** Register every shipped script folder in order and return their aggregate disposer. */
export function registerBuiltinScripts(folders: readonly BuiltinScriptFolder[]): ScriptDisposer {
  const disposers: ScriptDisposer[] = [];
  try {
    for (const folder of folders) {
      const parsed = builtinScriptDefinition(folder);
      if (!parsed) {
        continue;
      }
      const disposeTranslations = registerExtensionTranslations(parsed.owner, folder.translations, {
        key: "label",
      });
      disposers.push(disposeTranslations);
      try {
        disposers.push(
          scriptRegistry.register(parsed.definition, { resolveText: parsed.resolveText }),
        );
      } catch (error) {
        console.warn("[redux.scripts] built-in script failed to register", {
          id: parsed.definition.id,
          error,
        });
      }
    }
  } catch (error) {
    for (const dispose of disposers.reverse()) {
      dispose();
    }
    throw error;
  }
  return () => {
    for (const dispose of disposers.reverse()) {
      dispose();
    }
  };
}
