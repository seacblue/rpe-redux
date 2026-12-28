/**
 * Host-owned floating frame around the Inspector surface.
 *
 * The frame owns its bounded rectangle: a drag grip moves it inside the chosen
 * bounds, a corner grip resizes it, and both pointer and keyboard input stay
 * clamped to the workbench viewport or the workspace box. The Inspector panel it
 * wraps keeps its own focus, close, help, and expand/collapse semantics.
 */
import {
  forwardRef,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { Button } from "../../../../design/components/button/Button.tsx";
import { Icon } from "../../../../design/components/icon/Icon.tsx";
import { useTranslation } from "../../../../i18n/react.ts";
import type { ResolvedInspectorFrame } from "../../../platform/themeSurfaces.ts";
import { mergeRefs } from "../../../platform/mergeRefs.ts";

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const MIN_WIDTH = 280;
const MIN_HEIGHT = 220;
const DEFAULT_WIDTH = 440;

/** Clamp one number to an inclusive range, preferring the minimum if empty. */
function clamp(value: number, min: number, max: number): number {
  return max < min ? min : Math.min(Math.max(value, min), max);
}

/** True when two rectangles carry the same geometry. */
function sameRect(left: Rect | null, right: Rect | null): boolean {
  return (
    left === right ||
    (left !== null &&
      right !== null &&
      left.x === right.x &&
      left.y === right.y &&
      left.width === right.width &&
      left.height === right.height)
  );
}

/** Read the frame edge inset from the shared spacing tokens. */
function edgeSize(container: HTMLElement): number {
  const value = Number.parseFloat(getComputedStyle(container).getPropertyValue("--space-4"));
  return Number.isFinite(value) && value > 0 ? value : 16;
}

/** Read the local coordinate box the frame must stay inside. */
function readBounds(container: HTMLElement, mode: ResolvedInspectorFrame["bounds"]): Rect {
  const parent = container.getBoundingClientRect();
  if (mode === "workspace") {
    const workspace = container.querySelector<HTMLElement>(".workbench-workspace");
    if (workspace) {
      const box = workspace.getBoundingClientRect();
      return {
        x: box.left - parent.left,
        y: box.top - parent.top,
        width: box.width,
        height: box.height,
      };
    }
  }
  // The floating inspector's viewport is the workbench area not occupied by a
  // top-bar or trailing-rail sidebar, so it never docks underneath host chrome.
  const left = 0;
  let top = 0;
  let right = parent.width;
  const bottom = parent.height;
  const sidebar = Array.from(container.children).find(
    (child): child is HTMLElement =>
      child instanceof HTMLElement && child.classList.contains("sidebar"),
  );
  if (sidebar) {
    const box = sidebar.getBoundingClientRect();
    if (sidebar.dataset.surfaceVariant === "top-bar") {
      top = Math.max(top, box.bottom - parent.top);
    } else if (sidebar.dataset.surfaceVariant === "right-rail") {
      right = Math.min(right, box.left - parent.left);
    }
  }
  return {
    x: left,
    y: top,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
}

/** Clamp a rectangle to the bounds inset by the frame margin. */
function clampRect(rect: Rect, bounds: Rect, edge: number): Rect {
  const availableWidth = Math.max(0, bounds.width - 2 * edge);
  const availableHeight = Math.max(0, bounds.height - 2 * edge);
  const width = clamp(rect.width, Math.min(MIN_WIDTH, availableWidth), availableWidth);
  const height = clamp(rect.height, Math.min(MIN_HEIGHT, availableHeight), availableHeight);
  const minX = bounds.x + edge;
  const maxX = Math.max(minX, bounds.x + bounds.width - edge - width);
  const minY = bounds.y + edge;
  const maxY = Math.max(minY, bounds.y + bounds.height - edge - height);
  return {
    x: clamp(rect.x, minX, maxX),
    y: clamp(rect.y, minY, maxY),
    width,
    height,
  };
}

/** Initial floating rectangle: right-aligned inside the bounds with one margin. */
function initialRect(bounds: Rect, edge: number): Rect {
  const availableWidth = Math.max(0, bounds.width - 2 * edge);
  const availableHeight = Math.max(0, bounds.height - 2 * edge);
  const width = Math.min(DEFAULT_WIDTH, availableWidth);
  const height = availableHeight;
  const x = bounds.x + bounds.width - edge - width;
  const y = bounds.y + edge;
  return clampRect({ x, y, width, height }, bounds, edge);
}

/** Props for the floating inspector frame wrapper. */
export interface InspectorFloatFrameProps {
  /** Validated frame recipe: handle visibility, resize grip, and bounds mode. */
  readonly frame: ResolvedInspectorFrame;
  /** The Inspector surface content. */
  readonly children: ReactNode;
}

/**
 * Wraps the Inspector panel in the floating frame and overlays its two grips.
 * A forwarded ref reaches the outer wrapper, which is the element the shell's
 * entrance animation and focus helpers address.
 */
export const InspectorFloatFrame = forwardRef<HTMLDivElement, InspectorFloatFrameProps>(
  function InspectorFloatFrame({ frame, children }, forwardedRef) {
    const { t } = useTranslation();
    const wrapperRef = useRef<HTMLDivElement>(null);
    const ref = mergeRefs(wrapperRef, forwardedRef);
    const [rect, setRect] = useState<Rect | null>(null);

    useLayoutEffect(() => {
      const wrapper = wrapperRef.current;
      const container = wrapper?.parentElement;
      if (!wrapper || !container) {
        return undefined;
      }
      const applyBounds = () => {
        const edge = edgeSize(container);
        const bounds = readBounds(container, frame.bounds);
        // A theme reparent or a hidden workbench can briefly measure zero; wait
        // for the real viewport instead of clamping the frame to its minimum.
        if (bounds.width <= edge * 2 || bounds.height <= edge * 2) {
          return;
        }
        setRect((previous) => {
          const next = previous ? clampRect(previous, bounds, edge) : initialRect(bounds, edge);
          return sameRect(previous, next) ? previous : next;
        });
      };
      applyBounds();
      const observer = new ResizeObserver(applyBounds);
      observer.observe(container);
      const workspace = container.querySelector<HTMLElement>(".workbench-workspace");
      if (workspace) {
        observer.observe(workspace);
      }
      const sidebar = Array.from(container.children).find(
        (child): child is HTMLElement =>
          child instanceof HTMLElement && child.classList.contains("sidebar"),
      );
      if (sidebar) {
        observer.observe(sidebar);
      }
      const mutationObserver = new MutationObserver(applyBounds);
      mutationObserver.observe(container, { childList: true });
      window.addEventListener("resize", applyBounds);
      return () => {
        observer.disconnect();
        mutationObserver.disconnect();
        window.removeEventListener("resize", applyBounds);
      };
    }, [frame.bounds]);

    const resetPosition = () => {
      const container = wrapperRef.current?.parentElement;
      if (!container) {
        return;
      }
      const edge = edgeSize(container);
      const next = initialRect(readBounds(container, frame.bounds), edge);
      setRect((previous) => (sameRect(previous, next) ? previous : next));
    };

    const startDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0) {
        return;
      }
      const wrapper = wrapperRef.current;
      const container = wrapper?.parentElement;
      if (!wrapper || !container || !rect) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const origin = rect;
      const startX = event.clientX;
      const startY = event.clientY;
      const pointerId = event.pointerId;
      const bounds = readBounds(container, frame.bounds);
      const edge = edgeSize(container);
      try {
        event.currentTarget.setPointerCapture(pointerId);
      } catch {
        // Synthetic events and older hosts may not expose pointer capture.
      }
      wrapper.dataset.dragging = "true";
      const onMove = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== pointerId) {
          return;
        }
        const next = clampRect(
          {
            ...origin,
            x: origin.x + moveEvent.clientX - startX,
            y: origin.y + moveEvent.clientY - startY,
          },
          bounds,
          edge,
        );
        setRect((previous) => (sameRect(previous, next) ? previous : next));
      };
      const finish = (pointerIdToFinish?: number) => {
        if (pointerIdToFinish !== undefined && pointerIdToFinish !== pointerId) {
          return;
        }
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onPointerCancel);
        window.removeEventListener("blur", onBlur);
        delete wrapper.dataset.dragging;
      };
      const onPointerUp = (upEvent: PointerEvent) => finish(upEvent.pointerId);
      const onPointerCancel = (cancelEvent: PointerEvent) => finish(cancelEvent.pointerId);
      const onBlur = () => finish();
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onPointerUp);
      window.addEventListener("pointercancel", onPointerCancel);
      window.addEventListener("blur", onBlur);
    };

    const startResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0) {
        return;
      }
      const wrapper = wrapperRef.current;
      const container = wrapper?.parentElement;
      if (!wrapper || !container || !rect) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const origin = rect;
      const right = origin.x + origin.width;
      const startX = event.clientX;
      const startY = event.clientY;
      const pointerId = event.pointerId;
      const bounds = readBounds(container, frame.bounds);
      const edge = edgeSize(container);
      const maxWidth = Math.max(0, right - (bounds.x + edge));
      const maxHeight = Math.max(0, bounds.y + bounds.height - edge - origin.y);
      try {
        event.currentTarget.setPointerCapture(pointerId);
      } catch {
        // Synthetic events and older hosts may not expose pointer capture.
      }
      wrapper.dataset.resizing = "true";
      const onMove = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== pointerId) {
          return;
        }
        const width = clamp(
          origin.width - (moveEvent.clientX - startX),
          Math.min(MIN_WIDTH, maxWidth),
          maxWidth,
        );
        const height = clamp(
          origin.height + (moveEvent.clientY - startY),
          Math.min(MIN_HEIGHT, maxHeight),
          maxHeight,
        );
        const next: Rect = { x: right - width, y: origin.y, width, height };
        setRect((previous) => (sameRect(previous, next) ? previous : next));
      };
      const finish = (pointerIdToFinish?: number) => {
        if (pointerIdToFinish !== undefined && pointerIdToFinish !== pointerId) {
          return;
        }
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onPointerCancel);
        window.removeEventListener("blur", onBlur);
        delete wrapper.dataset.resizing;
      };
      const onPointerUp = (upEvent: PointerEvent) => finish(upEvent.pointerId);
      const onPointerCancel = (cancelEvent: PointerEvent) => finish(cancelEvent.pointerId);
      const onBlur = () => finish();
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onPointerUp);
      window.addEventListener("pointercancel", onPointerCancel);
      window.addEventListener("blur", onBlur);
    };

    const resetOnHome = (event: { key: string; preventDefault(): void }) => {
      if (event.key === "Home") {
        event.preventDefault();
        resetPosition();
      }
    };

    const style = {
      ...(rect
        ? {
            "--inspector-float-x": `${rect.x}px`,
            "--inspector-float-y": `${rect.y}px`,
            "--inspector-float-width": `${rect.width}px`,
            "--inspector-float-height": `${rect.height}px`,
          }
        : {}),
    } as CSSProperties;

    return (
      <div
        ref={ref}
        className="workbench-inspector surface-inspector-float"
        data-surface-inspector="floating"
        data-surface-frame-handle={frame.handle ? "true" : "false"}
        data-surface-frame-resizable={frame.resizable ? "true" : "false"}
        data-surface-frame-bounds={frame.bounds}
        style={style}
      >
        {frame.handle && (
          <Button
            type="button"
            variant="plain"
            className="surface-inspector-handle"
            aria-label={t("chrome.inspector.floatMove")}
            data-tip-title={t("chrome.inspector.floatMove")}
            data-tip-desc={t("chrome.inspector.floatMoveHint")}
            onPointerDown={startDrag}
            onDoubleClick={resetPosition}
            onKeyDown={resetOnHome}
          >
            <Icon name="more" size={14} className="surface-inspector-handle-glyph" />
          </Button>
        )}
        {frame.resizable && (
          <Button
            type="button"
            variant="plain"
            className="surface-inspector-resize"
            aria-label={t("chrome.inspector.floatResize")}
            data-tip-title={t("chrome.inspector.floatResize")}
            data-tip-desc={t("chrome.inspector.floatResizeHint")}
            onPointerDown={startResize}
          >
            <span className="surface-inspector-resize-grip" aria-hidden="true" />
          </Button>
        )}
        {children}
      </div>
    );
  },
);
