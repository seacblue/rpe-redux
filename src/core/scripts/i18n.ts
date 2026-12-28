/** Script text types and host language adapter for contributed catalogs. */
import {
  getLanguage,
  LANGUAGES,
  registerExternalCatalog,
  tRaw,
  type Language,
  type MessageParams,
} from "../../i18n/index.ts";
import { interpolate, type Catalog } from "../../i18n/types.ts";
import { isRecord } from "../utils/guards.ts";

/** One language's bare-key catalog. */
export type ExtensionCatalog = Readonly<Record<string, string>>;
/** Catalogs keyed by language; English is the fallback. */
export type ExtensionTranslations = Partial<Record<Language, ExtensionCatalog>>;
/** A literal string or a catalog key with optional interpolation parameters. */
export type ExtensionText = string | { key: string; params?: MessageParams };

/** Translation helpers bound to one package's catalog namespace. */
export interface ExtensionI18n {
  readonly language: () => Language;
  readonly t: (key: string, params?: MessageParams) => string;
  readonly key: (value: ExtensionText) => string;
  readonly text: (value: ExtensionText) => string;
}

/** Qualify a bare package key with its owner for the host catalog. */
export function extensionCatalogKey(owner: string, key: string): string {
  return `extension::${owner}::${key}`;
}

/** Reject keys that already carry a host-owned Extension prefix. */
function assertBareCatalogKey(key: string): void {
  if (key.startsWith("extension.") || key.startsWith("extension::")) {
    throw new Error(`Extension catalog keys must be bare; rejected key: ${key}`);
  }
}

/** Resolve a key through the active catalog, then English, then the bare key. */
function localText(
  catalog: ExtensionCatalog | undefined,
  fallback: ExtensionCatalog | undefined,
  value: ExtensionText,
): string {
  if (typeof value === "string") {
    return value;
  }
  const text = catalog?.[value.key] ?? fallback?.[value.key] ?? value.key;
  return interpolate(text, value.params);
}

/**
 * Register one package's catalogs under its owner namespace.
 *
 * Adds the `category` label used by host surfaces; returns the catalog disposer.
 */
export function registerExtensionTranslations(
  owner: string,
  translations: ExtensionTranslations | undefined,
  name: ExtensionText,
): () => void {
  const catalogs: Partial<Record<Language, Catalog>> = {};
  for (const language of ["en", "zh"] as const) {
    const catalog = translations?.[language];
    const fallback = translations?.en;
    for (const key of Object.keys(catalog ?? {})) {
      assertBareCatalogKey(key);
    }
    catalogs[language] = {
      ...Object.fromEntries(
        Object.entries(catalog ?? {}).map(([key, value]) => [
          extensionCatalogKey(owner, key),
          value,
        ]),
      ),
      [extensionCatalogKey(owner, "category")]: `Extension: ${localText(catalog, fallback, name)}`,
    };
  }
  return registerExternalCatalog(owner, catalogs);
}

/** Resolve one text value against the current language, falling back to English. */
export function resolveExtensionText(
  owner: string,
  translations: ExtensionTranslations | undefined,
  value: ExtensionText,
): string {
  if (typeof value === "string") {
    return value;
  }
  return localText(translations?.[getLanguage()], translations?.en, value);
}

/** The host catalog key for a text value; literals pass through unchanged. */
export function extensionTextKey(owner: string, value: ExtensionText): string {
  return typeof value === "string" ? value : extensionCatalogKey(owner, value.key);
}

/** Whether a bare script catalog key can be namespaced without colliding with host catalogs. */
export function isScriptCatalogKey(key: string): boolean {
  return (
    key.length > 0 &&
    key.length <= 128 &&
    !key.startsWith("extension.") &&
    !key.startsWith("extension::")
  );
}

/** Normalize one script's persisted translation catalogs without mutating author data. */
export function normalizeScriptTranslations(value: unknown): ExtensionTranslations | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const normalized: Partial<Record<Language, ExtensionCatalog>> = {};
  let hasText = false;
  for (const language of LANGUAGES) {
    const catalog = value[language];
    if (!isRecord(catalog)) {
      continue;
    }
    const entries: [string, string][] = [];
    for (const [key, text] of Object.entries(catalog)) {
      if (typeof text !== "string" || text.trim() === "" || !isScriptCatalogKey(key)) {
        continue;
      }
      entries.push([key, text]);
      hasText = true;
    }
    if (entries.length > 0) {
      normalized[language] = Object.freeze(Object.fromEntries(entries));
    }
  }
  return hasText ? Object.freeze(normalized) : undefined;
}

/** Validate a persisted script source language name. */
export function normalizeScriptLanguage(value: unknown): Language | undefined {
  return value === "en" || value === "zh" ? value : undefined;
}

/** Host catalog owner for one script's text tables. */
export function scriptTranslationOwner(id: string, builtin = false): string {
  return `scripts.${builtin ? "builtin" : "local"}.${id}`;
}

/** Build complete per-language catalogs with target → source → English fallback. */
export function effectiveScriptTranslations(
  translations: ExtensionTranslations | undefined,
  sourceLanguage: Language = "en",
): Readonly<Record<Language, ExtensionCatalog>> {
  const raw = translations ?? {};
  const otherLanguages: ExtensionCatalog = {};
  for (const language of LANGUAGES) {
    if (language !== "en" && language !== sourceLanguage) {
      Object.assign(otherLanguages, raw[language] ?? {});
    }
  }
  const base: ExtensionCatalog = {
    ...otherLanguages,
    ...(raw.en ?? {}),
    ...(raw[sourceLanguage] ?? {}),
  };
  return Object.freeze(
    Object.fromEntries(
      LANGUAGES.map((language) => [language, Object.freeze({ ...base, ...(raw[language] ?? {}) })]),
    ) as Record<Language, ExtensionCatalog>,
  );
}

/** Resolve one script text against already-merged language catalogs. */
export function resolveEffectiveScriptText(
  catalogs: Readonly<Record<Language, ExtensionCatalog>>,
  value: ExtensionText,
  language: Language = getLanguage(),
): string {
  if (typeof value === "string") {
    return value;
  }
  const text = catalogs[language]?.[value.key] ?? catalogs.en?.[value.key] ?? value.key;
  return interpolate(text, value.params);
}

/** Resolve one script text using the active language and the script's source language. */
export function resolveScriptText(
  translations: ExtensionTranslations | undefined,
  sourceLanguage: Language,
  value: ExtensionText,
  language: Language = getLanguage(),
): string {
  return resolveEffectiveScriptText(
    effectiveScriptTranslations(translations, sourceLanguage),
    value,
    language,
  );
}

/** Register one script's complete fallback catalogs under its host namespace. */
export function registerScriptTranslations(
  owner: string,
  translations: ExtensionTranslations | undefined,
  sourceLanguage: Language,
): () => void {
  const effective = effectiveScriptTranslations(translations, sourceLanguage);
  const catalogs: Partial<Record<Language, Catalog>> = {};
  for (const language of LANGUAGES) {
    const entries = Object.entries(effective[language])
      .filter(([key]) => isScriptCatalogKey(key))
      .map(([key, text]) => [extensionCatalogKey(owner, key), text]);
    catalogs[language] = Object.fromEntries(entries);
  }
  return registerExternalCatalog(owner, catalogs);
}

/** Build the translation helpers one package receives in its context. */
export function createExtensionI18n(
  owner: string,
  translations: ExtensionTranslations | undefined,
): ExtensionI18n {
  return {
    language: getLanguage,
    t: (key, params) => tRaw(extensionCatalogKey(owner, key), params),
    key: (value) => extensionTextKey(owner, value),
    text: (value) => resolveExtensionText(owner, translations, value),
  };
}
