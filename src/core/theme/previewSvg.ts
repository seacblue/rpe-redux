/**
 * Deterministic SVG thumbnails for theme packages.
 *
 * The preview is derived from the resolved palette and chrome recipe, so every
 * built-in or user package gets the same treatment without shipping artwork.
 * Its shapes cover accent actions, fields, cards, and the corner and material
 * presets a picker needs to distinguish before a theme is applied.
 */
import { resolveThemeColors, type ThemePackage } from "./packages.ts";

const VIEWBOX_WIDTH = 160;
const VIEWBOX_HEIGHT = 100;

type ChromeShape = ThemePackage["chrome"]["surface"]["shape"];
type ChromeMaterial = ThemePackage["chrome"]["surface"]["material"];
type ChromePattern = ThemePackage["chrome"]["surface"]["pattern"];

/** Corner radii for cards, keyed by the theme's surface shape preset. */
const CARD_RADIUS: Readonly<Record<ChromeShape, number>> = Object.freeze({
  square: 0,
  soft: 7,
  round: 13,
});

/** Corner radii for fields and buttons, keyed by the surface shape preset. */
const CONTROL_RADIUS: Readonly<Record<ChromeShape, number>> = Object.freeze({
  square: 0,
  soft: 3,
  round: 7,
});

/** Escape one value before it enters an SVG attribute. */
function xml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/** Read one resolved token, falling back for themes that inherit the default palette. */
function token(colors: Readonly<Record<string, string>>, name: string, fallback: string): string {
  return xml(colors[name] ?? fallback);
}

/** Build the background pattern definition and its id for the workspace overlay. */
function patternMarkup(
  pattern: ChromePattern,
  gridColor: string,
): { definition: string; fill: string } {
  if (pattern === "none") {
    return { definition: "", fill: "none" };
  }
  const body =
    pattern === "grid"
      ? `<path d="M 10 0 L 0 0 0 10" fill="none" stroke="${gridColor}" stroke-width="0.5" opacity="0.65"/>`
      : pattern === "dots"
        ? `<circle cx="2" cy="2" r="0.7" fill="${gridColor}" opacity="0.8"/>`
        : `<path d="M 0 0 H 10" fill="none" stroke="${gridColor}" stroke-width="0.5" opacity="0.55"/>`;
  return {
    definition: `<pattern id="preview-pattern" width="10" height="10" patternUnits="userSpaceOnUse">${body}</pattern>`,
    fill: "url(#preview-pattern)",
  };
}

/** The soft drop shadow used only by the raised material preset. */
function shadowMarkup(material: ChromeMaterial, shadowColor: string): string {
  if (material !== "raised") {
    return "";
  }
  return `<filter id="preview-shadow" x="-25%" y="-25%" width="150%" height="160%"><feDropShadow dx="0" dy="2" stdDeviation="2" flood-color="${shadowColor}"/></filter>`;
}

/**
 * Build a self-contained SVG thumbnail for one theme package.
 *
 * `baseColors` supplies the reference palette a partial theme inherits; pass
 * the resolved dark reference palette. The returned markup contains no text,
 * scripts, remote URLs, or package-supplied markup — only validated token values
 * and host-authored shapes.
 */
export function themePreviewSvg(
  theme: ThemePackage,
  baseColors: Readonly<Record<string, string>> = {},
): string {
  const colors = resolveThemeColors(baseColors, theme.colors, theme.actionForeground);
  const surface = theme.chrome.surface;
  const cardRadius = CARD_RADIUS[surface.shape];
  const controlRadius = CONTROL_RADIUS[surface.shape];
  const color = (name: string, fallback: string) => token(colors, name, fallback);

  const surfaceColor = color("--surface", "#111111");
  const raised = color("--surface-raised", "#1c1c1c");
  const panelBorder = color("--panel-border", "#333333");
  const foreground = color("--foreground", "#f2f2f2");
  const foregroundMuted = color("--foreground-muted", "#aaaaaa");
  const accent = color("--accent", "#6aa9ff");
  const onAccent = color("--on-accent", "#111111");
  const playing = color("--playing-indicator", "#5fd08a");
  const warning = color("--warning", "#e6c65c");
  const danger = color("--danger", "#e46e6e");
  const gridColor = color("--grid-minor", "#3a3a3a");
  const fieldSurface = color("--field-surface", color("--input-surface", raised));
  const fieldBorder = color("--field-border", color("--input-border", panelBorder));
  const fieldInk = color("--field-ink", foreground);
  const cardStroke = surface.material === "flat" ? "none" : panelBorder;
  const cardOpacity = surface.material === "glass" ? "0.82" : "1";
  const cardShadow = surface.material === "raised" ? ' filter="url(#preview-shadow)"' : "";
  const pattern = patternMarkup(surface.pattern, gridColor);

  const bar = (x: number, y: number, width: number, height: number, fill: string, opacity = 1) =>
    `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${controlRadius}" fill="${fill}"${opacity === 1 ? "" : ` opacity="${opacity}"`}/>`;

  const backgroundPattern =
    pattern.fill === "none"
      ? ""
      : `<rect x="0" y="0" width="${VIEWBOX_WIDTH}" height="${VIEWBOX_HEIGHT}" fill="${pattern.fill}" clip-path="url(#preview-background)"/>`;

  const swatches = [
    [34, accent],
    [45, playing],
    [56, warning],
    [67, danger],
  ]
    .map(([x, fill]) => `<circle cx="${x}" cy="77.5" r="3" fill="${fill}"/>`)
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${VIEWBOX_WIDTH}" height="${VIEWBOX_HEIGHT}" viewBox="0 0 ${VIEWBOX_WIDTH} ${VIEWBOX_HEIGHT}" role="img" aria-hidden="true"><defs><clipPath id="preview-background"><rect x="0" y="0" width="${VIEWBOX_WIDTH}" height="${VIEWBOX_HEIGHT}" rx="${cardRadius}"/></clipPath>${pattern.definition}${shadowMarkup(surface.material, color("--shadow-color", "#000000"))}</defs><rect x="0" y="0" width="${VIEWBOX_WIDTH}" height="${VIEWBOX_HEIGHT}" rx="${cardRadius}" fill="${surfaceColor}"/><rect x="0.5" y="0.5" width="${VIEWBOX_WIDTH - 1}" height="${VIEWBOX_HEIGHT - 1}" rx="${Math.max(cardRadius - 0.5, 0)}" fill="none" stroke="${panelBorder}" stroke-opacity="0.7"/>${backgroundPattern}<g${cardShadow}><rect x="18" y="14" width="124" height="72" rx="${cardRadius}" fill="${raised}" fill-opacity="${cardOpacity}" stroke="${cardStroke}"/><rect x="30" y="25" width="18" height="18" rx="${controlRadius}" fill="${accent}"/><circle cx="39" cy="34" r="3" fill="${onAccent}" opacity="0.8"/>${bar(56, 28, 46, 5, foreground, 0.85)}${bar(56, 38, 28, 3, foregroundMuted, 0.6)}<rect x="30" y="51" width="55" height="14" rx="${controlRadius}" fill="${fieldSurface}" stroke="${fieldBorder}"/>${bar(36, 56.5, 22, 3, fieldInk, 0.72)}<path d="M78.5 56.5 l2 2 2 -2" fill="none" stroke="${fieldInk}" stroke-width="1" stroke-linecap="round"/>${bar(91, 51, 39, 14, accent)}${bar(103, 56.5, 15, 3, onAccent, 0.82)}${swatches}</g></svg>`;
}

/**
 * Encode the generated preview as an image URL for option thumbnails.
 *
 * The URL is a data URL, so an option preview never performs a network request
 * and does not need a separate asset file or cache entry.
 */
export function themePreviewDataUrl(
  theme: ThemePackage,
  baseColors: Readonly<Record<string, string>> = {},
): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(themePreviewSvg(theme, baseColors))}`;
}
