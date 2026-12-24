/** React context exposing one script's active translation catalog to deep editors. */
import { createContext, useContext } from "react";
import type { ExtensionText, ExtensionTranslations } from "../../../../../core/scripts/i18n.ts";
import type { Language } from "../../../../../i18n/index.ts";

/** Catalog operations shared by the Notice editor and the i18n management view. */
export interface ScriptI18nEditorContextValue {
  readonly editable: boolean;
  readonly sourceLanguage: Language;
  readonly editingLanguage: Language;
  readonly translations: ExtensionTranslations;
  /** Exact text stored for one language, or empty when not translated. */
  rawText(key: string, language?: Language): string;
  /** Display text with target → source → English fallback; never reveals a raw key. */
  resolveText(value: ExtensionText, language?: Language): string;
  /** Persist one edited text in the selected language. */
  setText(key: string, text: string, language?: Language): void;
}

const ScriptI18nEditorContext = createContext<ScriptI18nEditorContextValue | null>(null);

/** Provider for the active script detail page. */
export const ScriptI18nEditorProvider = ScriptI18nEditorContext.Provider;

/** Read the active script i18n context, or null outside the script detail editor. */
export function useScriptI18nEditor(): ScriptI18nEditorContextValue | null {
  return useContext(ScriptI18nEditorContext);
}
