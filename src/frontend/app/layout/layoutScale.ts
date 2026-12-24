/**
 * The host and viewport factors the shell's panel sizes multiply by.
 *
 * The authored panel sizes are a desktop baseline, and every host now paints
 * them 25% larger so a single default fits both the app window and a browser
 * page. Both hosts follow the window or page size directly, but keep a readable
 * lower bound: shrinking the window must not turn toolbar, inspector, or status
 * text into a 41% micro-layout. A wide but short window can therefore overflow
 * into scrolling rather than making its labels unreadable.
 */

/** The scale every host paints the authored chrome at. */
export const LAYOUT_HOST_SCALE = 1.25;

/** The window the authored chrome is measured against. */
export const LAYOUT_REFERENCE_WIDTH = 1440;
export const LAYOUT_REFERENCE_HEIGHT = 900;
/** The smallest viewport factor allowed by the readable text baseline. */
export const MIN_VIEWPORT_LAYOUT_SCALE = 0.8;

/**
 * The host factor for a desktop or browser page.
 *
 * Both hosts share one factor, so the same profile paints one size whether it
 * runs in the app window or in a browser tab.
 */
export function hostLayoutScale(): number {
  return LAYOUT_HOST_SCALE;
}

/**
 * The continuous window or page factor.
 *
 * The smaller of the two dimension shares wins, so a window that is wide but
 * short does not grow the chrome past the height it has to fit. The share grows
 * continuously for larger windows, while the readable floor protects labels in
 * smaller windows. A missing size reads as the reference.
 */
export function viewportLayoutScale(width: number, height: number): number {
  if (!(width > 0) || !(height > 0)) {
    return 1;
  }
  return Math.max(
    MIN_VIEWPORT_LAYOUT_SCALE,
    Math.min(width / LAYOUT_REFERENCE_WIDTH, height / LAYOUT_REFERENCE_HEIGHT),
  );
}
