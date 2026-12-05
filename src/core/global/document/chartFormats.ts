/**
 * Shared chart file-format declarations used by browser and native pickers.
 */

/** File extensions accepted by chart import flows, without leading dots. */
export const CHART_FILE_EXTENSIONS = ["json", "pec", "pez", "zip"] as const;

/** Extension filter consumed by native file dialogs. */
export const CHART_FILE_ACCEPT = CHART_FILE_EXTENSIONS.map((extension) => `.${extension}`).join(
  ",",
);

/**
 * Browser file inputs intentionally stay unfiltered for chart imports.
 *
 * iPadOS Files/Safari hides extensions that do not have a registered UTI when
 * they appear in `accept`; that makes valid `.pez` and `.pec` files invisible
 * (and some versions also hide `.json`). The importer validates the selected
 * bytes, so the broad browser filter preserves access without weakening parsing.
 */
export const CHART_BROWSER_FILE_ACCEPT = "*/*";
