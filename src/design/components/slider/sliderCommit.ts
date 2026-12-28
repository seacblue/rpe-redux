/**
 * Keyboard keys whose release finishes a native range adjustment.
 *
 * Slider primitives share this set so callers persist a settled value on the
 * same keys no matter which slider surface they use.
 */
export const SLIDER_COMMIT_KEYS: ReadonlySet<string> = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);
