/**
 * Horizontal scroll synchronization for the toolbar rows.
 *
 * The toolbar keeps every action at its authored size and lets the rows own
 * their horizontal overflow. Both rows remain one synchronized scrolling
 * surface, while wheel input is mapped onto that surface without adding a
 * visible edge control.
 */
import { useCallback, useEffect, type RefObject } from "react";
import { bindSmoothWheelScroll } from "../smoothWheelScroll.ts";
import { calculateSharedScrollCompensation } from "./toolbarOverflow.ts";

/** Gives every toolbar row the same maximum scroll range, including short rows. */
function synchronizeToolbarScrollSpace(root: HTMLElement): HTMLElement[] {
  const lines = Array.from(root.querySelectorAll<HTMLElement>(".redux-toolbar-line"));
  const measurements = lines.map((line) => {
    const previousExtra = Number.parseFloat(line.style.getPropertyValue("--toolbar-scroll-extra"));
    return {
      clientWidth: line.clientWidth,
      contentWidth: line.scrollWidth - (Number.isFinite(previousExtra) ? previousExtra : 0),
    };
  });
  const compensation = calculateSharedScrollCompensation(measurements);
  lines.forEach((line, index) => {
    line.style.setProperty("--toolbar-scroll-extra", `${compensation[index]}px`);
  });
  return lines;
}

/** Synchronizes all rows to one horizontal scroll position. */
function synchronizeToolbarScrollPosition(lines: readonly HTMLElement[], source: HTMLElement) {
  const target = Math.max(0, source.scrollLeft);
  lines.forEach((line) => {
    if (Math.abs(line.scrollLeft - target) > 1) {
      line.scrollLeft = target;
    }
  });
}

/** Binds wheel input and keeps both toolbar rows at one scroll position. */
export function ToolbarScrollSync({ toolbarRef }: { toolbarRef: RefObject<HTMLElement | null> }) {
  const measure = useCallback(() => {
    const root = toolbarRef.current;
    if (root) {
      synchronizeToolbarScrollSpace(root);
    }
  }, [toolbarRef]);

  useEffect(() => {
    const root = toolbarRef.current;
    if (!root) {
      return undefined;
    }
    const lines = Array.from(root.querySelectorAll<HTMLElement>(".redux-toolbar-line"));
    const stopWheel = lines[0] ? bindSmoothWheelScroll(lines[0], "x", root) : null;
    const onScroll = (event: Event) => {
      const source = event.currentTarget;
      if (source instanceof HTMLElement) {
        synchronizeToolbarScrollPosition(lines, source);
      }
      measure();
    };
    lines.forEach((line) => line.addEventListener("scroll", onScroll, { passive: true }));
    const resizeObserver = new ResizeObserver(measure);
    resizeObserver.observe(root);
    lines.forEach((line) => resizeObserver.observe(line));
    const mutationObserver = new MutationObserver(measure);
    mutationObserver.observe(root, { childList: true, subtree: true });
    measure();
    return () => {
      stopWheel?.();
      lines.forEach((line) => line.removeEventListener("scroll", onScroll));
      resizeObserver.disconnect();
      mutationObserver.disconnect();
    };
  }, [measure, toolbarRef]);

  return null;
}
