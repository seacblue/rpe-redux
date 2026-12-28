/**
 * Loads shipped standalone script folders into the script registry.
 *
 * Each folder under `src/assets/scripts/<id>/` contains `script.json` and its
 * own `i18n.json`; the loader resolves both eagerly into the standard registry.
 */
import {
  registerBuiltinScripts,
  type BuiltinScriptFolder,
} from "../../core/scripts/builtinScripts.ts";
import type { ExtensionTranslations } from "../../core/scripts/i18n.ts";

const bundledManifests = import.meta.glob<string>("../../assets/scripts/*/script.json", {
  query: "?raw",
  import: "default",
  eager: true,
});
const bundledTranslations = import.meta.glob<string>("../../assets/scripts/*/i18n.json", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** Directory name of one bundled script path. */
function folderIdOf(path: string): string {
  const parts = path.split("/");
  return parts[parts.length - 2] ?? "";
}

/** Register every shipped script folder and return the aggregate disposer. */
export function installBuiltinScripts(): () => void {
  const translationsById = new Map<string, ExtensionTranslations | undefined>();
  for (const [path, text] of Object.entries(bundledTranslations)) {
    try {
      translationsById.set(folderIdOf(path), JSON.parse(text) as ExtensionTranslations);
    } catch {
      translationsById.set(folderIdOf(path), undefined);
    }
  }
  const folders: BuiltinScriptFolder[] = [];
  for (const [path, text] of Object.entries(bundledManifests)) {
    try {
      folders.push({
        manifest: JSON.parse(text) as unknown,
        translations: translationsById.get(folderIdOf(path)),
      });
    } catch {
      // A malformed shipped folder is ignored; valid folders still register.
    }
  }
  return registerBuiltinScripts(folders);
}
