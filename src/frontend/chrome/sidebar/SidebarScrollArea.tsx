/**
 * Vertical overflow treatment for the compact sidebar rail.
 *
 * The rail's scrollbar is an overlay thumb drawn beside the content column.
 * It never reserves layout width. The two chevron affordances mirror the
 * toolbar: they fade the content edge and step the rail smoothly only when
 * content is hidden above or below the viewport. They are portaled to the outer
 * sidebar so their bounds and edge fades span the rail itself rather than its
 * padded scroll viewport.
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { IconButton } from "../../../design/components/button/IconButton.tsx";
import { useTranslation } from "../../../i18n/react.ts";

/** Overflow state measured against the live sidebar scroll box. */
export interface SidebarOverflowState {
  readonly canScrollStart: boolean;
  readonly canScrollEnd: boolean;
  readonly hasOverflow: boolean;
  readonly thumbTop: number;
  readonly thumbHeight: number;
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
  const maxScroll = Math.max(0, element.scrollHeight - element.clientHeight);
  const track = element.clientHeight;
  const thumbHeight =
    maxScroll > 0 ? Math.min(track, Math.max(28, (track * track) / element.scrollHeight)) : track;
  const travel = Math.max(0, track - thumbHeight);
  return {
    canScrollStart: element.scrollTop > 1,
    canScrollEnd: element.scrollTop + element.clientHeight < element.scrollHeight - 1,
    hasOverflow: maxScroll > 0,
    thumbTop: maxScroll > 0 ? (element.scrollTop / maxScroll) * travel : 0,
    thumbHeight,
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
    hasOverflow: false,
    thumbTop: 0,
    thumbHeight: 0,
  });
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{
    readonly pointerId: number;
    readonly startY: number;
    readonly startScrollTop: number;
    readonly maxScroll: number;
    readonly travel: number;
  } | null>(null);

  const measure = useCallback(() => {
    const content = contentRef.current;
    if (!content) {
      return;
    }
    const next = readSidebarOverflowState(content);
    setOverflow((previous) =>
      previous.canScrollStart === next.canScrollStart &&
      previous.canScrollEnd === next.canScrollEnd &&
      previous.hasOverflow === next.hasOverflow &&
      Math.abs(previous.thumbTop - next.thumbTop) < 0.5 &&
      Math.abs(previous.thumbHeight - next.thumbHeight) < 0.5
        ? previous
        : next,
    );
  }, [contentRef]);

  useEffect(() => {
    const content = contentRef.current;
    if (!content) {
      return undefined;
    }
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

  const beginThumbDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const content = contentRef.current;
    if (!content || (typeof event.button === "number" && event.button !== 0)) {
      return;
    }
    const maxScroll = content.scrollHeight - content.clientHeight;
    const travel = content.clientHeight - overflow.thumbHeight;
    if (maxScroll <= 0 || travel <= 0) {
      return;
    }
    event.preventDefault();
    dragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startScrollTop: content.scrollTop,
      maxScroll,
      travel,
    };
    setDragging(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events and older hosts may not expose capture.
    }
  };

  const moveThumbDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const content = contentRef.current;
    if (!drag || !content || drag.pointerId !== event.pointerId) {
      return;
    }
    const offset = (event.clientY - drag.startY) * (drag.maxScroll / drag.travel);
    content.scrollTop = Math.min(drag.maxScroll, Math.max(0, drag.startScrollTop + offset));
  };

  const endThumbDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    dragRef.current = null;
    setDragging(false);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // The pointer may already have been released by the host.
    }
  };

  return (
    <>
      <div
        className="sidebar-scroll-area"
        data-sidebar-scroll-start={overflow.canScrollStart ? "true" : "false"}
        data-sidebar-scroll-end={overflow.canScrollEnd ? "true" : "false"}
      >
        {children}
        <div
          className="redux-sidebar-scroll-thumb"
          data-visible={overflow.hasOverflow}
          data-dragging={dragging ? "true" : undefined}
          style={{ top: `${overflow.thumbTop}px`, height: `${overflow.thumbHeight}px` }}
          onPointerDown={beginThumbDrag}
          onPointerMove={moveThumbDrag}
          onPointerUp={endThumbDrag}
          onPointerCancel={endThumbDrag}
        />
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
