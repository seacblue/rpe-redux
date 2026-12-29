/**
 * Formats a localized fallback value for an unset or absent field.
 *
 * Fallback values use ASCII parentheses in every locale, for example
 * `(未选择)` / `(Not selected)`. The parentheses live at presentation time so
 * translation catalogs stay plain and every fallback keeps the same punctuation.
 */
export function fallbackLabel(value: string): string {
  return `(${value})`;
}
