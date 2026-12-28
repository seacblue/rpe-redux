/**
 * Theme-aware default marker colour shared by marker manager and create dialogs.
 *
 * Both forms seed a new marker from the active theme's warning token and keep
 * the same dark-theme fallback when that token is not a hexadecimal colour.
 */
import { normalizeMarkerColor } from "../../../core/global/chart/timelineMarkers.ts";

/** Dark-theme marker colour used when the warning token is absent or not hex. */
const FALLBACK_MARKER_COLOR = "#ffcc66";

/** Read the warning token as a colour input value. */
export function defaultMarkerColor(): string {
  const root = globalThis.document?.documentElement;
  const value = root ? getComputedStyle(root).getPropertyValue("--warning").trim() : "";
  return normalizeMarkerColor(value) ?? FALLBACK_MARKER_COLOR;
}
