/**
 * Vertical overflow treatment for the compact sidebar rail.
 *
 * The rail hides its scrollbar and exposes no thumb or scroll controls of its
 * own. While content is hidden above or below the viewport, the rail only fades
 * the corresponding content edge; normal wheel, trackpad, touch, and keyboard
 * scrolling remain the interaction.
 */
import { useCallback, useEffect, useState, type ReactNode, type RefObject } from "react";
import { bindSmoothWheelScroll } from "../smoothWheelScroll.ts";

/** Overflow state measured against the live sidebar scroll box. */
interface SidebarOverflowState {
  readonly canScrollStart: boolean;
  readonly canScrollEnd: boolean;
}

interface SidebarScrollAreaProps {
  /** The scrollable `.sidebar-content` element nested inside this area. */
  readonly contentRef: RefObject<HTMLDivElement | null>;
  readonly children: ReactNode;
}

/** Measure whether content extends above or below the visible rail. */
function readSidebarOverflowState(element: HTMLElement): SidebarOverflowState {
  return {
    canScrollStart: element.scrollTop > 1,
    canScrollEnd: element.scrollTop + element.clientHeight < element.scrollHeight - 1,
  };
}

/**
 * Wrap the rail's scroll box and expose its vertical overflow for edge fades.
 *
 * The edge fade belongs to `.sidebar-content` via the data attributes, so the
 * control never paints over a row that is still fully in view.
 */
export function SidebarScrollArea({ contentRef, children }: SidebarScrollAreaProps) {
  const [overflow, setOverflow] = useState<SidebarOverflowState>({
    canScrollStart: false,
    canScrollEnd: false,
  });

  const measure = useCallback(() => {
    const content = contentRef.current;
    if (!content) {
      return;
    }
    const next = readSidebarOverflowState(content);
    setOverflow((previous) =>
      previous.canScrollStart === next.canScrollStart && previous.canScrollEnd === next.canScrollEnd
        ? previous
        : next,
    );
  }, [contentRef]);

  useEffect(() => {
    const content = contentRef.current;
    if (!content) {
      return undefined;
    }
    const stopWheel = bindSmoothWheelScroll(content, "y");
    const observed = new Set<Element>();
    const resizeObserver = new ResizeObserver(measure);
    const observeChildren = () => {
      resizeObserver.observe(content);
      for (const child of Array.from(content.children)) {
        if (!observed.has(child)) {
          observed.add(child);
          resizeObserver.observe(child);
        }
      }
    };
    const mutationObserver = new MutationObserver(() => {
      observeChildren();
      measure();
    });
    const onScroll = () => measure();
    content.addEventListener("scroll", onScroll, { passive: true });
    mutationObserver.observe(content, { childList: true, subtree: true, characterData: true });
    observeChildren();
    measure();
    return () => {
      stopWheel();
      content.removeEventListener("scroll", onScroll);
      mutationObserver.disconnect();
      resizeObserver.disconnect();
    };
  }, [contentRef, measure]);

  return (
    <div
      className="sidebar-scroll-area"
      data-sidebar-scroll-start={overflow.canScrollStart ? "true" : "false"}
      data-sidebar-scroll-end={overflow.canScrollEnd ? "true" : "false"}
    >
      {children}
    </div>
  );
}
