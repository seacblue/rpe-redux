/**
 * Keeps one inspector scroll region at the viewer's position while a keyed
 * property form inside it remounts for a fresh snapshot. The region itself is
 * stable; this hook restores its last user scroll offset before paint whenever
 * a revision replaces the content.
 */
import { useLayoutEffect, useRef, type RefObject } from "react";

/** Attach the returned ref to an inspector scroll element. */
export function useRetainedInspectorScroll<T extends HTMLElement>(): RefObject<T | null> {
  const elementRef = useRef<T>(null);
  const retained = useRef(0);
  const initialized = useRef(false);

  useLayoutEffect(() => {
    const element = elementRef.current;
    if (!element) {
      return undefined;
    }
    retained.current = element.scrollTop;
    initialized.current = true;
    const track = () => {
      retained.current = element.scrollTop;
    };
    element.addEventListener("scroll", track, { passive: true });
    return () => element.removeEventListener("scroll", track);
  }, []);

  useLayoutEffect(() => {
    const element = elementRef.current;
    if (!element || !initialized.current) {
      return;
    }
    if (Math.abs(element.scrollTop - retained.current) > 0.5) {
      element.scrollTop = retained.current;
    }
    // Content can shrink below the previous offset; keep the clamped position as
    // the new truth so a later expansion never jumps back to a stale offset.
    retained.current = element.scrollTop;
  });

  return elementRef;
}
