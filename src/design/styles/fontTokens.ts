/**
 * Bundled font-family tokens shared by font loaders and canvas renderers.
 *
 * The values mirror `--font-ui`, `--font-cjk`, and `--font-canvas` in
 * `tokens.less`; interface loaders and authored canvas stacks therefore name
 * the same faces instead of repeating font-family strings per feature.
 */
export const UI_FONT_FAMILY = "IBM Plex Sans";
export const UI_FONT_WEIGHTS = [400, 500, 600] as const;
export const CJK_FONT_FAMILY = "Source Han Sans CN";
export const CANVAS_LATIN_FONT_FAMILY = "Saira";
export const CANVAS_FONT_FAMILY = `${CANVAS_LATIN_FONT_FAMILY}, '${CJK_FONT_FAMILY}', sans-serif`;
