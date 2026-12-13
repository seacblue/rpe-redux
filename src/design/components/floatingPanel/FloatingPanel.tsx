/**
 * Shared draggable floating panel chrome for compact editor surfaces.
 *
 * The primitive owns the title-bar drag contract, viewport clamping, window
 * resize containment, keyboard resizing, and header/body/footer structure.
 * Callers own the panel content and persistence of the position they receive
 * from `onPositionChange`.
 */
import {
  forwardRef,
  useEffect,
  useRef,
  type CSSProperties,
  type HTMLAttributes,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  clampFloatingPanelPosition,
  clampFloatingPanelSize,
  type FloatingPanelSizeBounds,
} from "./floatingPanelPlacement.ts";

/** A viewport-relative position for a floating panel. */
export interface FloatingPanelPosition {
  left: number;
  top: number;
}

/** A viewport-relative panel size. */
export interface FloatingPanelSize {
  width: number;
  height: number;
}

/** Props for a compact panel with a draggable title bar and optional footer. */
export interface FloatingPanelProps {
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  style?: CSSProperties;
  defaultPosition?: FloatingPanelPosition;
  defaultSize?: FloatingPanelSize;
  position?: FloatingPanelPosition;
  size?: FloatingPanelSize;
  onPositionChange?: (position: FloatingPanelPosition) => void;
  onSizeChange?: (size: FloatingPanelSize) => void;
  sizeBounds?: FloatingPanelSizeBounds;
  resizeLabel?: string;
  /** Keep the panel below a host-owned top bar while it is being dragged. */
  safeTop?: number;
  role?: HTMLAttributes<HTMLDivElement>["role"];
  "aria-label"?: string;
  onPointerDown?: (event: ReactPointerEvent<HTMLDivElement>) => void;
}

interface DragState {
  pointerId: number;
  offsetX: number;
  offsetY: number;
}

interface ResizeState {
  pointerId: number;
  startX: number;
  startY: number;
  startSize: FloatingPanelSize;
}

const DEFAULT_MIN_SIZE: FloatingPanelSize = { width: 280, height: 180 };

/** Read the host chrome inset shared by every draggable floating surface. */
function floatingPanelSafeTop(): number {
  if (typeof document === "undefined") {
    return 0;
  }
  const value = Number.parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue("--titlebar-height"),
  );
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

/** Capture a pointer safely even when triggered by synthetic test events. */
function trySetPointerCapture(target: HTMLElement, pointerId: number): void {
  try {
    target.setPointerCapture?.(pointerId);
  } catch {
    // Synthetic pointer events in unit environments may not register active pointers.
  }
}

/** Release a captured pointer only while it is still held by the target element. */
function tryReleasePointerCapture(target: HTMLElement, pointerId: number): void {
  try {
    if (target.hasPointerCapture?.(pointerId)) {
      target.releasePointerCapture(pointerId);
    }
  } catch {
    // Ignore already-released capture states on blur or detach.
  }
}

/** Shared floating panel with one drag and resize implementation for all panel owners. */
export const FloatingPanel = forwardRef<HTMLDivElement, FloatingPanelProps>(function FloatingPanel(
  {
    title,
    children,
    footer,
    className = "",
    style,
    defaultPosition,
    defaultSize,
    position,
    size,
    onPositionChange,
    onSizeChange,
    sizeBounds,
    resizeLabel = "Resize panel",
    safeTop,
    role = "dialog",
    "aria-label": ariaLabel,
    onPointerDown,
  },
  forwardedRef,
) {
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<DragState | null>(null);
  const resize = useRef<ResizeState | null>(null);
  const removeDragListeners = useRef<(() => void) | null>(null);
  const positionRef = useRef<FloatingPanelPosition | undefined>(position ?? defaultPosition);
  const sizeRef = useRef<FloatingPanelSize | undefined>(size ?? defaultSize);
  const onPositionChangeRef = useRef(onPositionChange);
  const onSizeChangeRef = useRef(onSizeChange);
  const sizeBoundsRef = useRef(sizeBounds);
  const safeTopRef = useRef(safeTop);

  positionRef.current = position ?? defaultPosition;
  sizeRef.current = size ?? defaultSize;
  onPositionChangeRef.current = onPositionChange;
  onSizeChangeRef.current = onSizeChange;
  sizeBoundsRef.current = sizeBounds;
  safeTopRef.current = safeTop;

  const resolveSafeTop = () => safeTopRef.current ?? floatingPanelSafeTop();
  const safeTopInset = safeTop ?? floatingPanelSafeTop();

  useEffect(
    () => () => {
      removeDragListeners.current?.();
    },
    [],
  );

  // Re-clamp floating panels when the host window shrinks so they never strand off-screen.
  useEffect(() => {
    const handleWindowResize = () => {
      const element = panel.current;
      if (!element) {
        return;
      }
      const currentSafeTop = resolveSafeTop();
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      const usableHeight = Math.max(0, viewport.height - currentSafeTop);
      let effectiveSize: FloatingPanelSize = {
        width: element.offsetWidth || sizeRef.current?.width || 0,
        height: element.offsetHeight || sizeRef.current?.height || 0,
      };
      if (sizeRef.current && onSizeChangeRef.current) {
        const clampedSize = clampFloatingPanelSize(
          sizeRef.current,
          sizeBoundsRef.current ?? { min: DEFAULT_MIN_SIZE },
          { width: viewport.width, height: usableHeight },
        );
        effectiveSize = clampedSize;
        if (
          clampedSize.width !== sizeRef.current.width ||
          clampedSize.height !== sizeRef.current.height
        ) {
          onSizeChangeRef.current(clampedSize);
        }
      }
      if (onPositionChangeRef.current) {
        const bounds = element.getBoundingClientRect();
        const currentPos = positionRef.current ?? { left: bounds.left, top: bounds.top };
        const clampedPos = clampFloatingPanelPosition(
          currentPos.left,
          currentPos.top,
          effectiveSize,
          currentSafeTop,
          viewport,
        );
        if (clampedPos.left !== currentPos.left || clampedPos.top !== currentPos.top) {
          onPositionChangeRef.current(clampedPos);
        }
      }
    };
    window.addEventListener("resize", handleWindowResize);
    return () => window.removeEventListener("resize", handleWindowResize);
  }, []);

  /** Start tracking a primary-button drag from the shared title bar. */
  const beginDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !onPositionChange) {
      return;
    }
    if (
      event.target instanceof Element &&
      event.target.closest("button, input, select, textarea, a, [role='button']")
    ) {
      return;
    }
    const element = panel.current;
    if (!element) {
      return;
    }
    const header = event.currentTarget;
    const bounds = element.getBoundingClientRect();
    const pointerId = event.pointerId;
    drag.current = {
      pointerId,
      offsetX: event.clientX - bounds.left,
      offsetY: event.clientY - bounds.top,
    };
    trySetPointerCapture(header, pointerId);
    event.preventDefault();
    const move = (moveEvent: PointerEvent) => {
      const current = drag.current;
      const currentPanel = panel.current;
      const publishPosition = onPositionChangeRef.current;
      if (
        !current ||
        current.pointerId !== moveEvent.pointerId ||
        !currentPanel ||
        !publishPosition
      ) {
        return;
      }
      publishPosition(
        clampFloatingPanelPosition(
          moveEvent.clientX - current.offsetX,
          moveEvent.clientY - current.offsetY,
          { width: currentPanel.offsetWidth, height: currentPanel.offsetHeight },
          resolveSafeTop(),
          { width: window.innerWidth, height: window.innerHeight },
        ),
      );
    };
    const stopDrag = () => {
      drag.current = null;
      tryReleasePointerCapture(header, pointerId);
      removeDragListeners.current?.();
    };
    const finish = (finishEvent: PointerEvent) => {
      if (finishEvent.pointerId !== pointerId) {
        return;
      }
      stopDrag();
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      window.removeEventListener("blur", stopDrag);
      tryReleasePointerCapture(header, pointerId);
      if (removeDragListeners.current === cleanup) {
        removeDragListeners.current = null;
      }
    };
    removeDragListeners.current?.();
    removeDragListeners.current = cleanup;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    window.addEventListener("blur", stopDrag);
  };

  /** Start resizing from the lower-right handle while preserving panel bounds. */
  const beginResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !onSizeChange) {
      return;
    }
    const element = panel.current;
    if (!element) {
      return;
    }
    const handle = event.currentTarget;
    const bounds = element.getBoundingClientRect();
    const pointerId = event.pointerId;
    const initialSize = sizeRef.current ?? { width: bounds.width, height: bounds.height };
    resize.current = {
      pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startSize: initialSize,
    };
    trySetPointerCapture(handle, pointerId);
    event.preventDefault();
    event.stopPropagation();
    const move = (moveEvent: PointerEvent) => {
      const current = resize.current;
      const publishSize = onSizeChangeRef.current;
      if (!current || current.pointerId !== moveEvent.pointerId || !publishSize) {
        return;
      }
      const currentSafeTop = resolveSafeTop();
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      const usableHeight = Math.max(0, viewport.height - currentSafeTop);
      const next = clampFloatingPanelSize(
        {
          width: current.startSize.width + moveEvent.clientX - current.startX,
          height: current.startSize.height + moveEvent.clientY - current.startY,
        },
        sizeBoundsRef.current ?? { min: DEFAULT_MIN_SIZE },
        { width: viewport.width, height: usableHeight },
      );
      publishSize(next);
      const publishPosition = onPositionChangeRef.current;
      if (publishPosition) {
        const liveRect = panel.current?.getBoundingClientRect() ?? bounds;
        const currentPosition = positionRef.current ?? { left: liveRect.left, top: liveRect.top };
        publishPosition(
          clampFloatingPanelPosition(
            currentPosition.left,
            currentPosition.top,
            next,
            currentSafeTop,
            viewport,
          ),
        );
      }
    };
    const stopResize = () => {
      resize.current = null;
      tryReleasePointerCapture(handle, pointerId);
      removeDragListeners.current?.();
    };
    const finish = (finishEvent: PointerEvent) => {
      if (finishEvent.pointerId !== pointerId) {
        return;
      }
      stopResize();
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      window.removeEventListener("blur", stopResize);
      tryReleasePointerCapture(handle, pointerId);
      if (removeDragListeners.current === cleanup) {
        removeDragListeners.current = null;
      }
    };
    removeDragListeners.current?.();
    removeDragListeners.current = cleanup;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    window.addEventListener("blur", stopResize);
  };

  const panelStyle: CSSProperties = {
    maxWidth: "100vw",
    maxHeight: `calc(100vh - ${safeTopInset}px)`,
    ...style,
    ...((position ?? defaultPosition)
      ? { left: (position ?? defaultPosition)?.left, top: (position ?? defaultPosition)?.top }
      : {}),
    ...((size ?? defaultSize)
      ? { width: (size ?? defaultSize)?.width, height: (size ?? defaultSize)?.height }
      : {}),
  };

  return (
    <div
      ref={(node) => {
        panel.current = node;
        if (typeof forwardedRef === "function") {
          forwardedRef(node);
        } else if (forwardedRef) {
          forwardedRef.current = node;
        }
      }}
      className={`redux-floating-panel ${className}`.trim()}
      style={panelStyle}
      role={role}
      aria-label={ariaLabel}
      onPointerDown={onPointerDown}
    >
      <div
        className="redux-floating-panel-header"
        onPointerDown={beginDrag}
        data-draggable={Boolean(onPositionChange)}
      >
        <span className="redux-floating-panel-title">{title}</span>
        <span className="redux-floating-panel-grip" aria-hidden="true">
          ⠿
        </span>
      </div>
      <div className="redux-floating-panel-body">{children}</div>
      {footer ? <div className="redux-floating-panel-footer">{footer}</div> : null}
      {onSizeChange ? (
        <div
          className="redux-floating-panel-resize-handle"
          role="separator"
          aria-label={resizeLabel}
          tabIndex={0}
          onPointerDown={beginResize}
          onKeyDown={(event) => {
            if (!onSizeChange) {
              return;
            }
            const element = panel.current;
            const baseSize =
              sizeRef.current ??
              (element ? { width: element.offsetWidth, height: element.offsetHeight } : null);
            if (!baseSize) {
              return;
            }
            const step = event.shiftKey ? 32 : 8;
            const delta =
              event.key === "ArrowRight" || event.key === "ArrowDown"
                ? step
                : event.key === "ArrowLeft" || event.key === "ArrowUp"
                  ? -step
                  : 0;
            if (!delta) {
              return;
            }
            event.preventDefault();
            const currentSafeTop = resolveSafeTop();
            const viewport = { width: window.innerWidth, height: window.innerHeight };
            const usableHeight = Math.max(0, viewport.height - currentSafeTop);
            const next = clampFloatingPanelSize(
              {
                width:
                  baseSize.width +
                  (event.key === "ArrowRight" || event.key === "ArrowLeft" ? delta : 0),
                height:
                  baseSize.height +
                  (event.key === "ArrowDown" || event.key === "ArrowUp" ? delta : 0),
              },
              sizeBounds ?? { min: DEFAULT_MIN_SIZE },
              { width: viewport.width, height: usableHeight },
            );
            onSizeChange(next);
            if (onPositionChange) {
              const rect = element?.getBoundingClientRect();
              const currentPosition =
                positionRef.current ?? (rect ? { left: rect.left, top: rect.top } : null);
              if (currentPosition) {
                onPositionChange(
                  clampFloatingPanelPosition(
                    currentPosition.left,
                    currentPosition.top,
                    next,
                    currentSafeTop,
                    viewport,
                  ),
                );
              }
            }
          }}
        />
      ) : null}
    </div>
  );
});
