/** Shared motion policy for scripted interface effects and scrolling. */

/** Either the application or the operating system can request reduced motion. */
export function prefersReducedMotion(): boolean {
  return (
    globalThis.document?.documentElement?.hasAttribute("data-reduce-motion") ||
    globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true
  );
}

/** Choose the scroll behavior for a user interface that normally scrolls smoothly. */
export function uiScrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? "instant" : "smooth";
}
