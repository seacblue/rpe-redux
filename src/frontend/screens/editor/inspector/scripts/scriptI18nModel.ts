/**
 * Pure i18n rules for script folders: hidden key allocation, notice catalog
 * migration, fallback resolution, and immutable catalog edits.
 *
 * Keys are implementation details for user scripts: meta.name / meta.description
 * are fixed hidden ids, and each notice gets an opaque stable id that never
 * derives from its text. Explicit keys imported from built-ins stay untouched.
 */
import type { Language } from "../../../../../i18n/index.ts";
import {
  effectiveScriptTranslations,
  isScriptCatalogKey,
  normalizeScriptLanguage,
  normalizeScriptTranslations,
  resolveEffectiveScriptText,
  resolveScriptText,
  type ExtensionText,
  type ExtensionTranslations,
} from "../../../../../core/scripts/i18n.ts";
import type { ExtensionParameterSchema } from "../../../../../core/scripts/parameters.ts";
import type { ExtensionScriptStep } from "../../../../../core/scripts/steps.ts";
import { isRecord } from "../../../../../core/utils/guards.ts";

/** Fixed hidden catalog id for the script display name. */
export const SCRIPT_NAME_KEY = "meta.name";
/** Fixed hidden catalog id for the script description. */
export const SCRIPT_DESCRIPTION_KEY = "meta.description";
/** Prefix reserved for generated, hidden notice keys. */
export const SCRIPT_NOTICE_KEY_PREFIX = "notice_";

/** One notice entry discovered in a Step tree. */
export interface ScriptNoticeUsage {
  readonly key: string;
  readonly count: number;
}

/** Result of one immutable notice catalog migration. */
export interface ScriptNoticeCatalogResult {
  readonly steps: readonly ExtensionScriptStep[];
  readonly translations: ExtensionTranslations;
  readonly changed: boolean;
}

/** Normalize a stored or edited source language. */
export function scriptSourceLanguage(value: unknown, fallback: Language = "en"): Language {
  return normalizeScriptLanguage(value) ?? fallback;
}

/** Read a raw catalog entry in one exact language, or undefined when absent. */
export function rawScriptText(
  translations: ExtensionTranslations | undefined,
  language: Language,
  key: string,
): string | undefined {
  const text = translations?.[language]?.[key];
  return typeof text === "string" && text.trim() !== "" ? text : undefined;
}

/** Read a text after target → source → English fallback, spelling an absent key as undefined. */
export function resolvedScriptText(
  translations: ExtensionTranslations | undefined,
  sourceLanguage: Language,
  key: string,
  language: Language = sourceLanguage,
): string | undefined {
  if (rawScriptText(translations, language, key) === undefined) {
    const effective = effectiveScriptTranslations(translations, sourceLanguage);
    const text = effective[language]?.[key] ?? effective.en?.[key];
    if (text !== undefined && text.trim() !== "") {
      return text;
    }
  }
  const fallback = effectiveScriptTranslations(translations, sourceLanguage)[language]?.[key];
  return fallback !== undefined && fallback.trim() !== "" ? fallback : undefined;
}

/** Resolve one authored text and keep a missing key empty instead of displaying the id. */
export function displayScriptText(
  translations: ExtensionTranslations | undefined,
  sourceLanguage: Language,
  value: ExtensionText | undefined,
  language: Language = sourceLanguage,
): string {
  if (typeof value === "string") {
    return value;
  }
  if (value === undefined) {
    return "";
  }
  const effective = effectiveScriptTranslations(translations, sourceLanguage);
  const text = effective[language]?.[value.key];
  if (text === undefined) {
    return "";
  }
  return resolveEffectiveScriptText(effective, value, language);
}

/** Whether any language carries a non-empty value for this key. */
export function hasScriptCatalogText(
  translations: ExtensionTranslations | undefined,
  key: string,
): boolean {
  return Object.values(translations ?? {}).some(
    (catalog) => typeof catalog?.[key] === "string" && catalog[key].trim() !== "",
  );
}

/** Return every catalog key present in any language. */
export function scriptCatalogKeys(
  translations: ExtensionTranslations | undefined,
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const catalog of Object.values(translations ?? {})) {
    for (const key of Object.keys(catalog ?? {})) {
      keys.add(key);
    }
  }
  return keys;
}

/** Allocate an opaque collision-free notice key for a newly authored notice. */
export function allocateScriptNoticeKey(
  translations: ExtensionTranslations | undefined,
  steps: readonly ExtensionScriptStep[] = [],
): string {
  const used = new Set(scriptCatalogKeys(translations));
  for (const key of collectNoticeKeys(steps)) {
    used.add(key);
  }
  for (let attempt = 0; attempt < 32; attempt += 1) {
    const uuid =
      typeof globalThis.crypto?.randomUUID === "function"
        ? globalThis.crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    const token = uuid.replaceAll("-", "").slice(0, 10).toLowerCase();
    const key = `${SCRIPT_NOTICE_KEY_PREFIX}${token}`;
    if (isScriptCatalogKey(key) && !used.has(key)) {
      return key;
    }
  }
  // A deterministic fallback keeps allocation total even on mocked randomness.
  let suffix = used.size;
  while (true) {
    const key = `${SCRIPT_NOTICE_KEY_PREFIX}${suffix.toString(36)}`;
    if (!used.has(key)) {
      return key;
    }
    suffix += 1;
  }
}

/** Legacy migration key: deterministic for the same script id and notice text. */
function migratedNoticeKey(
  scriptId: string,
  text: string,
  index: number,
  used: ReadonlySet<string>,
): string {
  let hash = 2166136261;
  const source = `${scriptId}:${index}:${text}`;
  for (let cursor = 0; cursor < source.length; cursor += 1) {
    hash ^= source.charCodeAt(cursor);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  let attempt = 0;
  while (true) {
    const key = `${SCRIPT_NOTICE_KEY_PREFIX}${hash.toString(36)}${attempt === 0 ? "" : `_${attempt}`}`;
    if (isScriptCatalogKey(key) && !used.has(key)) {
      return key;
    }
    attempt += 1;
  }
}

/** Default source text when the palette inserts a notice without authored text. */
export function defaultNoticeText(language: Language): string {
  return language === "zh" ? "新提示" : "New notice";
}

/** Immutably set or remove one raw catalog entry. Empty values are removed. */
export function setScriptCatalogText(
  translations: ExtensionTranslations | undefined,
  language: Language,
  key: string,
  value: string,
): ExtensionTranslations {
  const current = translations ?? {};
  const currentCatalog = current[language] ?? {};
  if (value.trim() === "") {
    if (!Object.hasOwn(currentCatalog, key)) {
      return current;
    }
    const nextCatalog = { ...currentCatalog };
    delete nextCatalog[key];
    const next: Partial<Record<Language, Readonly<Record<string, string>>>> = { ...current };
    if (Object.keys(nextCatalog).length === 0) {
      delete next[language];
    } else {
      next[language] = Object.freeze(nextCatalog);
    }
    return normalizeScriptTranslations(next) ?? {};
  }
  if (currentCatalog[key] === value) {
    return current;
  }
  return (
    normalizeScriptTranslations({
      ...current,
      [language]: { ...currentCatalog, [key]: value },
    }) ?? current
  );
}

/** Rewrite one catalog prefix (used when a parameter is renamed). */
export function renameScriptCatalogPrefix(
  translations: ExtensionTranslations | undefined,
  fromPrefix: string,
  toPrefix: string,
): ExtensionTranslations | undefined {
  if (!translations || fromPrefix === toPrefix) {
    return translations;
  }
  let changed = false;
  const next: Partial<Record<Language, Record<string, string>>> = {};
  for (const [language, catalog] of Object.entries(translations) as [
    Language,
    Readonly<Record<string, string>>,
  ][]) {
    const entries = Object.entries(catalog).map(([key, text]) => {
      if (!key.startsWith(fromPrefix)) {
        return [key, text] as const;
      }
      changed = true;
      return [`${toPrefix}${key.slice(fromPrefix.length)}`, text] as const;
    });
    next[language] = Object.fromEntries(entries);
  }
  return changed ? normalizeScriptTranslations(next) : translations;
}

/** Collect every notice key referenced by a Step tree and count its uses. */
export function collectNoticeKeys(steps: readonly ExtensionScriptStep[]): ReadonlySet<string> {
  const keys = new Set<string>();
  const visit = (level: readonly ExtensionScriptStep[]): void => {
    for (const step of level) {
      if (step.op === "notice" && typeof step.message === "object") {
        keys.add(step.message.key);
      }
      if (step.op === "if") {
        visit(step.then);
        if (step.else) {
          visit(step.else);
        }
      } else if (step.op === "repeat" || step.op === "forEach" || step.op === "procedure") {
        visit(step.steps);
      }
    }
  };
  visit(steps);
  return keys;
}

/** Collect only generated notice keys that are still referenced by steps. */
function collectNoticeUsages(steps: readonly ExtensionScriptStep[]): ReadonlyMap<string, number> {
  const usages = new Map<string, number>();
  const visit = (level: readonly ExtensionScriptStep[]): void => {
    for (const step of level) {
      if (step.op === "notice" && typeof step.message === "object") {
        usages.set(step.message.key, (usages.get(step.message.key) ?? 0) + 1);
      }
      if (step.op === "if") {
        visit(step.then);
        if (step.else) {
          visit(step.else);
        }
      } else if (step.op === "repeat" || step.op === "forEach" || step.op === "procedure") {
        visit(step.steps);
      }
    }
  };
  visit(steps);
  return usages;
}

/** List referenced notices in authored order with reference counts. */
export function scriptNoticeEntries(
  steps: readonly ExtensionScriptStep[],
): readonly ScriptNoticeUsage[] {
  return [...collectNoticeUsages(steps)].map(([key, count]) => Object.freeze({ key, count }));
}

/** Remove generated notice entries that no Step references anymore. */
export function pruneUnusedGeneratedNotices(
  translations: ExtensionTranslations | undefined,
  steps: readonly ExtensionScriptStep[],
): ExtensionTranslations {
  if (!translations) {
    return {};
  }
  const referenced = collectNoticeKeys(steps);
  const next: Partial<Record<Language, Record<string, string>>> = {};
  let changed = false;
  for (const [language, catalog] of Object.entries(translations) as [
    Language,
    Readonly<Record<string, string>>,
  ][]) {
    const entries: [string, string][] = [];
    for (const [key, text] of Object.entries(catalog)) {
      if (key.startsWith(SCRIPT_NOTICE_KEY_PREFIX) && !referenced.has(key)) {
        changed = true;
        continue;
      }
      entries.push([key, text]);
    }
    next[language] = Object.fromEntries(entries);
  }
  return changed ? (normalizeScriptTranslations(next) ?? {}) : translations;
}

/**
 * Convert literal notice messages into keyed catalog entries.
 *
 * `deterministic` keeps legacy migration stable across reads; new palette
 * insertions use opaque random allocation. Explicit keyed notices are preserved.
 */
export function ensureNoticeCatalog(
  steps: readonly ExtensionScriptStep[],
  translations: ExtensionTranslations | undefined,
  sourceLanguage: Language,
  options: { readonly scriptId?: string; readonly deterministic?: boolean } = {},
): ScriptNoticeCatalogResult {
  const raw: Partial<Record<Language, Record<string, string>>> = {};
  for (const [language, catalog] of Object.entries(translations ?? {}) as [
    Language,
    Readonly<Record<string, string>>,
  ][]) {
    raw[language] = { ...catalog };
  }
  let translationChanged = false;
  let noticeIndex = 0;
  const ensureLanguage = (language: Language): Record<string, string> => {
    raw[language] ??= {};
    return raw[language];
  };

  const visitList = (level: readonly ExtensionScriptStep[]): ExtensionScriptStep[] => {
    let listChanged = false;
    const mapped = level.map((step) => {
      let nextStep = step;
      if (step.op === "notice" && typeof step.message === "string") {
        const message = step.message;
        const text = message.trim() === "" ? defaultNoticeText(sourceLanguage) : message;
        const used = new Set(Object.values(raw).flatMap((catalog) => Object.keys(catalog ?? {})));
        const key = options.deterministic
          ? migratedNoticeKey(options.scriptId ?? "", message, noticeIndex, used)
          : allocateScriptNoticeKey(raw, steps);
        noticeIndex += 1;
        ensureLanguage(sourceLanguage)[key] = text;
        translationChanged = true;
        nextStep = { ...step, message: { key } };
      }
      if (nextStep.op === "if") {
        const thenSteps = visitList(nextStep.then);
        const elseSteps = nextStep.else ? visitList(nextStep.else) : undefined;
        if (thenSteps !== nextStep.then || elseSteps !== nextStep.else) {
          nextStep = {
            ...nextStep,
            then: thenSteps,
            ...(elseSteps === undefined ? {} : { else: elseSteps }),
          };
        }
      } else if (
        nextStep.op === "repeat" ||
        nextStep.op === "forEach" ||
        nextStep.op === "procedure"
      ) {
        const children = visitList(nextStep.steps);
        if (children !== nextStep.steps) {
          nextStep = { ...nextStep, steps: children };
        }
      }
      if (nextStep !== step) {
        listChanged = true;
      }
      return nextStep;
    });
    return listChanged ? mapped : (level as ExtensionScriptStep[]);
  };

  const nextSteps = visitList(steps);
  const stepChanged = nextSteps !== steps;
  let nextTranslations = normalizeScriptTranslations(raw) ?? {};
  if (stepChanged || translationChanged) {
    const pruned = pruneUnusedGeneratedNotices(nextTranslations, nextSteps);
    if (pruned !== nextTranslations) {
      nextTranslations = pruned;
    }
  }
  return {
    steps: stepChanged ? nextSteps : steps,
    translations: nextTranslations,
    changed: stepChanged || translationChanged || nextTranslations !== translations,
  };
}

/** Convert persisted legacy schemas into keyed local metadata catalogs. */
export function normalizeLocalScriptTranslations(
  rawTranslations: unknown,
  rawName: unknown,
  rawDescription: unknown,
  scriptId: string,
  fallbackLanguage: Language,
): {
  readonly name: string;
  readonly description?: string;
  readonly nameKey: string;
  readonly descriptionKey?: string;
  readonly sourceLanguage: Language;
  readonly translations: ExtensionTranslations;
  readonly changed: boolean;
} | null {
  let translations = normalizeScriptTranslations(rawTranslations) ?? {};
  let changed = false;
  let nameKey = SCRIPT_NAME_KEY;
  let descriptionKey: string | undefined;
  const sourceLanguage = fallbackLanguage;

  if (typeof rawName === "string") {
    const text = rawName.trim();
    if (!text) {
      return null;
    }
    if (!rawScriptText(translations, sourceLanguage, nameKey)) {
      translations = setScriptCatalogText(translations, sourceLanguage, nameKey, text);
      changed = true;
    }
    nameKey = SCRIPT_NAME_KEY;
  } else if (isRecord(rawName) && typeof rawName.key === "string" && rawName.key.trim()) {
    nameKey = rawName.key.trim();
  } else {
    return null;
  }

  if (typeof rawDescription === "string") {
    if (rawDescription.trim()) {
      descriptionKey = SCRIPT_DESCRIPTION_KEY;
      if (!rawScriptText(translations, sourceLanguage, descriptionKey)) {
        translations = setScriptCatalogText(
          translations,
          sourceLanguage,
          descriptionKey,
          rawDescription,
        );
        changed = true;
      }
    }
  } else if (
    isRecord(rawDescription) &&
    typeof rawDescription.key === "string" &&
    rawDescription.key.trim()
  ) {
    descriptionKey = rawDescription.key.trim();
  }

  const name = resolvedScriptText(translations, sourceLanguage, nameKey, sourceLanguage);
  if (name === undefined) {
    return null;
  }
  if (rawScriptText(translations, sourceLanguage, nameKey) === undefined) {
    translations = setScriptCatalogText(translations, sourceLanguage, nameKey, name);
    changed = true;
  }
  const description =
    descriptionKey === undefined
      ? undefined
      : resolvedScriptText(translations, sourceLanguage, descriptionKey, sourceLanguage);

  const normalized = normalizeScriptTranslations(translations) ?? {};
  return {
    name,
    ...(description === undefined ? {} : { description }),
    nameKey,
    ...(descriptionKey === undefined ? {} : { descriptionKey }),
    sourceLanguage,
    translations: normalized,
    changed: changed || normalized !== rawTranslations,
  };
}

/** Resolve one raw authored text with a fallback chain, returning `undefined` when absent. */
export function resolveStoredScriptText(
  translations: ExtensionTranslations | undefined,
  sourceLanguage: Language,
  key: string,
  language: Language,
): string | undefined {
  return resolvedScriptText(translations, sourceLanguage, key, language);
}

/** Resolve one script metadata value with the active UI language. */
export function resolveScriptTextValue(
  translations: ExtensionTranslations | undefined,
  sourceLanguage: Language,
  value: ExtensionText,
  language?: Language,
): string {
  return language === undefined
    ? resolveScriptText(translations, sourceLanguage, value)
    : resolveScriptText(translations, sourceLanguage, value, language);
}

/** If a script has no typed description, omit the reference from its manifest. */
export function scriptDescriptionRef(script: {
  readonly descriptionKey?: string;
}): { readonly key: string } | undefined {
  return script.descriptionKey ? { key: script.descriptionKey } : undefined;
}

/** Return count of notices that reference an exact key. */
export function countNoticeReferences(steps: readonly ExtensionScriptStep[], key: string): number {
  return collectNoticeUsages(steps).get(key) ?? 0;
}

/** List authored parameter schema keys with their current resolved label sources. */
export function parameterSchemaKeys(
  schema: ExtensionParameterSchema | undefined,
): readonly string[] {
  return schema ? Object.keys(schema.parameters) : [];
}
