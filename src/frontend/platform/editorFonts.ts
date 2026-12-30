/**
 * Warms the bundled interface and authored canvas faces before the shell mounts.
 *
 * IBM Plex Sans carries Latin interface text and Source Han Sans CN carries CJK
 * interface text. Canvas labels, the game preview, and chart text keep their
 * authored Saira and Source Han Sans faces. Waiting for these local WOFF2 files
 * avoids a fallback-font flash on the first editor paint.
 */
import {
  CANVAS_LATIN_FONT_FAMILY,
  CJK_FONT_FAMILY,
  UI_FONT_FAMILY,
  UI_FONT_WEIGHTS,
} from "../../design/styles/fontTokens.ts";

const UI_FONT_SAMPLE = "0123456789 ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const CANVAS_CJK_SAMPLE = "界";
let loading: Promise<void> | null = null;

/** Load every bundled editor face once, in parallel, before the shell appears. */
export function loadEditorFonts(): Promise<void> {
  if (!loading) {
    loading = (async () => {
      if (typeof document === "undefined" || !document.fonts) {
        return;
      }
      try {
        await Promise.all([
          ...UI_FONT_WEIGHTS.map((weight) =>
            document.fonts.load(`${weight} 16px "${UI_FONT_FAMILY}"`, UI_FONT_SAMPLE),
          ),
          document.fonts.load(`400 16px "${CANVAS_LATIN_FONT_FAMILY}"`, UI_FONT_SAMPLE),
          document.fonts.load(`400 16px "${CJK_FONT_FAMILY}"`, CANVAS_CJK_SAMPLE),
        ]);
      } catch {
        // Interface and canvas surfaces keep their declared fallbacks if a face is absent.
      }
    })();
  }
  return loading;
}
