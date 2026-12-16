/**
 * Shared pointer-marquee lifecycle for the judge-line selector and multi-line
 * line list.
 *
 * The controller converts pointer positions into list content coordinates,
 * hit-tests row elements, owns the animation-frame auto-scroll loop, and
 * suppresses the click synthesized after release. Preview rules and committed
 * selection updates stay with each surface; the React binding exposes the
 * painted snapshot and controller operations to a component.
 */
import { useEffect, useState, type RefObject } from "react";
import type { ListSelectionModifiers } from "../../../../design/patterns/list/listSelection.ts";
import {
  createMarqueeDrag,
  listContentX,
  listContentY,
  marqueeBox,
  type MarqueeBox,
  type MarqueeDrag,
  type MarqueePoint,
  type MarqueePreview,
} from "../toolbar/lineSelectionMarquee.ts";

const MARQUEE_EDGE = 28;
const MARQUEE_SCROLL_STEP = 14;
const MARQUEE_DRAG_THRESHOLD = 4;
const MARQUEE_CLICK_SUPPRESS_MS = 80;

/** Painted marquee rectangle and preview sets for the current drag. */
export interface ListMarqueeSnapshot {
  readonly rect: MarqueeBox | null;
  readonly preview: ReadonlySet<number> | null;
  readonly touched: ReadonlySet<number> | null;
}

/** Pointer-down fields consumed by the shared marquee controller. */
export interface ListMarqueePointerStart {
  readonly button: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly pointerId: number;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  preventDefault(): void;
}

/** Selection callbacks that stay owned by each list surface. */
export interface ListMarqueeHandlers {
  /** Publish the drag's final preview once on release, or drop it on cancel. */
  readonly onPreview: (preview: MarqueePreview, modifiers: ListSelectionModifiers) => void;
  /** Apply the ordinary click for a press released without crossing the drag threshold. */
  readonly onClick: (index: number, modifiers: ListSelectionModifiers) => void;
}

/** Source of the list geometry and row elements for one live marquee. */
export interface ListMarqueeControllerOptions {
  /** Current scrolling list element, or null while the surface is unmounted. */
  readonly container: () => HTMLDivElement | null;
  /** Row elements addressed by `data-line-index`, in any iteration order. */
  readonly rows: () => Iterable<HTMLElement>;
  /** Receives every painted snapshot, including the cleared snapshot after stop. */
  readonly onChange: (snapshot: ListMarqueeSnapshot) => void;
}

/** Imperative lifecycle bound to one scrolling list. */
export interface ListMarqueeController {
  /** Start a left-button drag from `committed`; returns false for other buttons. */
  begin(
    event: ListMarqueePointerStart,
    index: number,
    committed: ReadonlySet<number>,
    handlers: ListMarqueeHandlers,
  ): boolean;
  /** Cancel frame work, release listeners, and clear the painted snapshot. */
  stop(): void;
  /** Whether the synthetic click after the latest release is still suppressed. */
  isClickSuppressed(): boolean;
  /** Read and clear the release-click suppression for one click event. */
  consumeSuppressedClick(): boolean;
}

const IDLE_SNAPSHOT: ListMarqueeSnapshot = Object.freeze({
  rect: null,
  preview: null,
  touched: null,
});

/**
 * Create one marquee lifecycle over a scrolling list.
 *
 * `begin` snapshots the pressed set, tracks only its pointer id, and schedules
 * at most one layout frame. Edge scrolling advances in fixed steps on frames
 * while the pointer stays in an edge band; release performs one final
 * non-scrolling update before committing a drag or invoking the ordinary click
 * for a sub-threshold press.
 */
export function createListMarqueeController({
  container,
  rows,
  onChange,
}: ListMarqueeControllerOptions): ListMarqueeController {
  let cleanup: (() => void) | null = null;
  let active = false;
  let pointer = { x: 0, y: 0 };
  let startContent: MarqueePoint = { x: 0, y: 0 };
  let drag: MarqueeDrag | null = null;
  let frame: number | null = null;
  let moved = false;
  let suppressClick = false;

  const rowsInMarquee = (list: HTMLDivElement, from: MarqueePoint, to: MarqueePoint): number[] => {
    const listRect = list.getBoundingClientRect();
    // The rectangle is absolutely positioned in the list's padding box, so row
    // hit testing starts from the same origin rather than the border box.
    const originX = listRect.left + list.clientLeft;
    const originY = listRect.top + list.clientTop;
    const left = Math.min(from.x, to.x);
    const right = Math.max(from.x, to.x);
    const top = Math.min(from.y, to.y);
    const bottom = Math.max(from.y, to.y);
    const hits: { index: number; top: number }[] = [];
    for (const row of rows()) {
      const index = Number(row.dataset.lineIndex);
      const rect = row.getBoundingClientRect();
      const rowLeft = rect.left - originX;
      const rowTop = rect.top - originY + list.scrollTop;
      const rowRight = rowLeft + rect.width;
      const rowBottom = rowTop + rect.height;
      if (
        Number.isInteger(index) &&
        rowRight >= left &&
        rowLeft <= right &&
        rowBottom >= top &&
        rowTop <= bottom
      ) {
        hits.push({ index, top: rowTop });
      }
    }
    return hits.sort((leftRow, rightRow) => leftRow.top - rightRow.top).map((row) => row.index);
  };

  /**
   * Paint the marquee at the pointer's current content position.
   *
   * `allowScroll` advances edge auto-scroll before measuring. Returns whether
   * the list moved, so the frame loop keeps ticking only while it can still do
   * useful work.
   */
  const update = (allowScroll: boolean): boolean => {
    const list = container();
    const currentDrag = drag;
    if (!list || !currentDrag || !active) {
      return false;
    }
    const rect = list.getBoundingClientRect();
    let delta = 0;
    if (allowScroll) {
      if (pointer.y < rect.top + MARQUEE_EDGE) {
        delta = -MARQUEE_SCROLL_STEP;
      } else if (pointer.y > rect.bottom - MARQUEE_EDGE) {
        delta = MARQUEE_SCROLL_STEP;
      }
    }
    let scrolling = false;
    if (delta) {
      const before = list.scrollTop;
      list.scrollTop = Math.max(0, Math.min(list.scrollHeight - list.clientHeight, before + delta));
      scrolling = list.scrollTop !== before;
    }
    const contentY = listContentY(pointer.y, rect.top, list.clientTop, list.scrollTop);
    const contentX = listContentX(pointer.x, rect.left, list.clientLeft);
    const start = startContent;
    const touchedRows = rowsInMarquee(list, start, {
      x: contentX,
      y: contentY,
    });
    const preview = currentDrag.update(touchedRows, contentY >= start.y);
    onChange({
      rect: marqueeBox(start, { x: contentX, y: contentY }),
      preview: new Set(preview.selection),
      touched: new Set(touchedRows),
    });
    return scrolling;
  };

  /** One drag frame: repaint, then keep scrolling while the pointer is at an edge. */
  const runFrame = () => {
    frame = null;
    if (!active) {
      return;
    }
    if (update(true)) {
      frame = requestAnimationFrame(runFrame);
    }
  };

  /** Coalesce pointer moves and auto-scroll into one repaint per frame. */
  const scheduleFrame = () => {
    if (frame === null) {
      frame = requestAnimationFrame(runFrame);
    }
  };

  /** Cancel the frame loop, remove window listeners, and clear the preview. */
  const stop = () => {
    if (frame !== null) {
      cancelAnimationFrame(frame);
      frame = null;
    }
    cleanup?.();
    cleanup = null;
    drag?.cancel();
    drag = null;
    active = false;
    onChange(IDLE_SNAPSHOT);
  };

  /** Start a left-button drag and bind its pointer listeners until release or cancel. */
  const begin = (
    event: ListMarqueePointerStart,
    index: number,
    committed: ReadonlySet<number>,
    handlers: ListMarqueeHandlers,
  ): boolean => {
    if (event.button !== 0) {
      return false;
    }
    stop();
    event.preventDefault();
    const list = container();
    if (!list) {
      return true;
    }
    const rect = list.getBoundingClientRect();
    const modifiers: ListSelectionModifiers = {
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
    };
    const currentDrag = createMarqueeDrag(
      committed,
      index,
      (preview) => {
        handlers.onPreview(preview, modifiers);
      },
      modifiers,
    );
    active = true;
    drag = currentDrag;
    moved = false;
    const start = {
      x: listContentX(event.clientX, rect.left, list.clientLeft),
      y: listContentY(event.clientY, rect.top, list.clientTop, list.scrollTop),
    };
    startContent = start;
    pointer = { x: event.clientX, y: event.clientY };
    suppressClick = true;
    onChange({
      rect: marqueeBox(start, start),
      preview: new Set(currentDrag.preview().selection),
      touched: new Set([index]),
    });

    const pointerId = event.pointerId;
    const move = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) {
        return;
      }
      if (
        Math.hypot(moveEvent.clientX - event.clientX, moveEvent.clientY - event.clientY) >=
        MARQUEE_DRAG_THRESHOLD
      ) {
        moved = true;
      }
      pointer = { x: moveEvent.clientX, y: moveEvent.clientY };
      scheduleFrame();
    };
    const finish = (finishEvent: PointerEvent) => {
      if (finishEvent.pointerId !== pointerId) {
        return;
      }
      const releasedDrag = drag;
      if (releasedDrag) {
        pointer = { x: finishEvent.clientX, y: finishEvent.clientY };
        if (moved) {
          update(false);
          releasedDrag.finish();
        } else {
          releasedDrag.cancel();
          handlers.onClick(index, modifiers);
        }
        suppressClick = true;
        window.setTimeout(() => {
          suppressClick = false;
        }, MARQUEE_CLICK_SUPPRESS_MS);
      }
      stop();
    };
    const cancel = () => {
      stop();
    };
    cleanup = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
    if (update(true)) {
      scheduleFrame();
    }
    return true;
  };

  const isClickSuppressed = () => suppressClick;
  const consumeSuppressedClick = () => {
    if (!suppressClick) {
      return false;
    }
    suppressClick = false;
    return true;
  };

  return { begin, stop, isClickSuppressed, consumeSuppressedClick };
}

/** Geometry refs supplied by a list surface to its shared marquee lifecycle. */
export interface UseListMarqueeOptions {
  readonly containerRef: RefObject<HTMLDivElement | null>;
  readonly rowRefs: RefObject<Map<number, HTMLElement>>;
}

/** Painted snapshot plus imperative marquee operations for one React list. */
export interface ListMarquee extends ListMarqueeSnapshot, ListMarqueeController {}

/** Bind the shared marquee lifecycle to a list element and its row-element map. */
export function useListMarquee({ containerRef, rowRefs }: UseListMarqueeOptions): ListMarquee {
  const [snapshot, setSnapshot] = useState<ListMarqueeSnapshot>(IDLE_SNAPSHOT);
  const [controller] = useState(() =>
    createListMarqueeController({
      container: () => containerRef.current,
      rows: () => rowRefs.current.values(),
      onChange: setSnapshot,
    }),
  );
  useEffect(
    () => () => {
      controller.stop();
    },
    [controller],
  );
  return {
    rect: snapshot.rect,
    preview: snapshot.preview,
    touched: snapshot.touched,
    begin: controller.begin,
    stop: controller.stop,
    isClickSuppressed: controller.isClickSuppressed,
    consumeSuppressedClick: controller.consumeSuppressedClick,
  };
}
