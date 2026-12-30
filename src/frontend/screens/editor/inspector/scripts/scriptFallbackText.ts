/**
 * Shared fallback text helper for new script workbench UI strings.
 *
 * Reads the host catalog through `tRaw` first so finalized `src/i18n/` entries
 * take over automatically, falling back to concise English or Chinese copy
 * until catalog keys are registered.
 */
import { getLanguage } from "../../../../../i18n/index.ts";

/** Simple `{name}` placeholder substitution used when a catalog key is missing. */
function interpolateFallback(
  template: string,
  params?: Readonly<Record<string, string | number>>,
): string {
  if (!params) {
    return template;
  }
  return template.replace(/\{([A-Za-z0-9_]+)\}/gu, (match, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : match,
  );
}

/**
 * Resolve one script UI label from `tRaw`, falling back to `zh`/`en` when the
 * catalog does not yet define `key`.
 */
export function resolveScriptUiText(
  translateRaw: (key: string, params?: Readonly<Record<string, string | number>>) => string,
  key: string,
  fallbackEn: string,
  fallbackZh: string,
  params?: Readonly<Record<string, string | number>>,
  language?: string,
): string {
  const translated = translateRaw(key, params);
  if (translated !== key) {
    return translated;
  }
  const activeLanguage = language ?? getLanguage();
  return interpolateFallback(activeLanguage === "zh" ? fallbackZh : fallbackEn, params);
}
