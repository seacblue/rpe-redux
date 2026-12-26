/** One duration multiplier for interface animations, timers and theme styles. */

/** Live multiplier for durations in milliseconds. Read it when starting an effect. */
export let motionScale = 1;

/** Native scrolling exposes a behavior instead of a configurable duration. */
export let uiScrollBehavior: ScrollBehavior = "smooth";

/** Apply the validated slider value and track system overrides while the shell is mounted. */
export function bindMotionScale(scale: number): () => void {
  const root = document.documentElement;
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  const apply = () => {
    motionScale = media.matches ? 0 : scale;
    uiScrollBehavior = motionScale === 0 ? "instant" : "smooth";
    root.style.setProperty("--motion-scale", String(motionScale));
    root.toggleAttribute("data-reduce-motion", motionScale === 0);
  };
  apply();
  media.addEventListener("change", apply);
  return () => {
    media.removeEventListener("change", apply);
    root.style.removeProperty("--motion-scale");
    root.removeAttribute("data-reduce-motion");
    motionScale = 1;
    uiScrollBehavior = "smooth";
  };
}
