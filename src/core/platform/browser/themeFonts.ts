/**
 * Loads the optional sans and mono fonts contributed by a theme.
 *
 * The package supplies only validated bytes or bundled URLs. The host owns the
 * FontFace family names, descriptor mapping, lifecycle, and the CSS tokens that
 * put each family in front of the built-in fallback stacks. A theme switch
 * removes the previous faces and clears its token before loading the next set.
 */
import type { ThemeFontRole, ThemeFonts } from "../../theme/packages.ts";

const ROLE_TOKENS: Readonly<Record<ThemeFontRole, string>> = Object.freeze({
  sans: "--theme-font-sans",
  mono: "--theme-font-mono",
});
const ROLE_ORDER: readonly ThemeFontRole[] = ["sans", "mono"];

let generation = 0;
let familySerial = 0;
let activeFaces: FontFace[] = [];

/** Remove every FontFace owned by the previous theme application. */
function releaseActiveFaces(): void {
  for (const face of activeFaces) {
    document.fonts.delete(face);
  }
  activeFaces = [];
}

/**
 * Apply one theme's font contribution.
 *
 * The CSS token points at the host-generated family immediately, so the
 * fallback stack paints until the face finishes loading and swaps in place.
 * Rejecting or superseded loads clean up their own face and never clear a
 * newer theme's token.
 */
export function applyThemeFonts(fonts: ThemeFonts | undefined): void {
  if (typeof document === "undefined") {
    return;
  }
  const root = document.documentElement;
  const current = (generation += 1);
  releaseActiveFaces();
  for (const role of ROLE_ORDER) {
    const font = fonts?.[role];
    if (font === undefined) {
      root.style.removeProperty(ROLE_TOKENS[role]);
      continue;
    }
    const family = `ReduxThemeFont_${role}_${(familySerial += 1)}`;
    root.style.setProperty(ROLE_TOKENS[role], family);
    let face: FontFace;
    try {
      face = new FontFace(family, `url("${font.source}")`, {
        weight: font.weight ?? "normal",
        style: font.style ?? "normal",
        display: "swap",
      });
    } catch {
      root.style.removeProperty(ROLE_TOKENS[role]);
      continue;
    }
    document.fonts.add(face);
    activeFaces.push(face);
    void face
      .load()
      .then(() => {
        if (current !== generation) {
          document.fonts.delete(face);
        }
      })
      .catch(() => {
        document.fonts.delete(face);
        if (current === generation && root.style.getPropertyValue(ROLE_TOKENS[role]) === family) {
          root.style.removeProperty(ROLE_TOKENS[role]);
        }
      });
  }
}
