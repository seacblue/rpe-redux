/**
 * Vertical overflow treatment for the compact sidebar rail.
 *
 * The rail hides its scrollbar and exposes no thumb of its own. The two chevron
 * affordances mirror the toolbar: they fade the content edge and step the rail
 * smoothly only when content is hidden above or below the viewport. They are
 * portaled to the outer sidebar so their bounds and edge fades span the rail
 * itself rather than its padded scroll viewport.
 */
import { useCallback, useEffect, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { IconButton } from "../../../design/components/button/IconButton.tsx";
import { useTranslation } from "../../../i18n/react.ts";
import { bindSmoothWheelScroll } from "../smoothWheelScroll.ts";

/** Overflow state measured against the live sidebar scroll box. */
export interface SidebarOverflowState {
  readonly canScrollStart: boolean;
  readonly canScrollEnd: boolean;
}

interface SidebarScrollAreaProps {
  /** The scrollable `.sidebar-content` element nested inside this area. */
  readonly contentRef: RefObject<HTMLDivElement | null>;
  /** The outer sidebar that owns the full-bleed chevron controls. */
  readonly overlayHost: HTMLElement | null;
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
 * Wrap the rail's scroll box with its top and bottom chevron affordances.
 *
 * The edge fade belongs to `.sidebar-content` via the data attributes, so the
 * control never paints over a row that is still fully in view.
 */
export function SidebarScrollArea({ contentRef, overlayHost, children }: SidebarScrollAreaProps) {
  const { t } = useTranslation();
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

  const step = (direction: -1 | 1) => {
    const content = contentRef.current;
    if (!content) {
      return;
    }
    content.scrollBy({
      top: direction * Math.max(160, content.clientHeight * 0.75),
      behavior: "smooth",
    });
  };

  return (
    <>
      <div
        className="sidebar-scroll-area"
        data-sidebar-scroll-start={overflow.canScrollStart ? "true" : "false"}
        data-sidebar-scroll-end={overflow.canScrollEnd ? "true" : "false"}
      >
        {children}
      </div>
      {overlayHost
        ? createPortal(
            <>
              <IconButton
                className={`redux-sidebar-scroll-affordance is-start${overflow.canScrollStart ? " is-visible" : ""}`}
                icon="chevronUp"
                size={28}
                label={t("chrome.sidebar.scrollStart")}
                tooltip={false}
                disabled={!overflow.canScrollStart}
                tabIndex={overflow.canScrollStart ? 0 : -1}
                onClick={() => step(-1)}
              />
              <IconButton
                className={`redux-sidebar-scroll-affordance is-end${overflow.canScrollEnd ? " is-visible" : ""}`}
                icon="chevronDown"
                size={28}
                label={t("chrome.sidebar.scrollEnd")}
                tooltip={false}
                disabled={!overflow.canScrollEnd}
                tabIndex={overflow.canScrollEnd ? 0 : -1}
                onClick={() => step(1)}
              />
            </>,
            overlayHost,
          )
        : null}
    </>
  );
}
