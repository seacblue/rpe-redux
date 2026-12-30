/** Shared SVG transform frame used by curve trajectory and noise-area editing. */
import type { PointerEvent as ReactPointerEvent } from "react";
import {
  cursorForTransformResizeHandle,
  TRANSFORM_BOX_HANDLES,
  TRANSFORM_CORNER_HANDLES,
  type EditorTransformBox,
  type TransformBoxHandle,
  type TransformScreenPoint,
} from "./editorTransformGeometry.ts";

/** A node or control point painted around the shared transform frame. */
export interface EditorTransformPoint {
  readonly key: string;
  readonly point: TransformScreenPoint;
  readonly kind: "node" | "control";
  readonly anchor?: TransformScreenPoint;
  readonly active?: boolean;
  readonly hovered?: boolean;
}

/** Pointer targets exposed by the shared frame. */
export type EditorTransformTarget =
  | { readonly kind: "move" }
  | { readonly kind: "rotate" }
  | { readonly kind: "resize"; readonly handle: TransformBoxHandle }
  | { readonly kind: "point"; readonly key: string };

/** Optional snap lines painted through the frame centre. */
export interface EditorTransformSnapGuides {
  readonly vertical?: number;
  readonly horizontal?: number;
}

/** Props for the shared editor transform frame. */
export interface EditorTransformGizmoProps {
  readonly width: number;
  readonly height: number;
  readonly box: EditorTransformBox;
  readonly points?: readonly EditorTransformPoint[];
  readonly activeBoxHandle?: TransformBoxHandle | null;
  readonly hoveredBoxHandle?: TransformBoxHandle | null;
  readonly rotationActive?: boolean;
  readonly showResizeHandles?: boolean;
  readonly showCenter?: boolean;
  readonly showRotation?: boolean;
  readonly moveHit?: "body" | "frame" | "none";
  readonly interactive?: boolean;
  readonly dataState?: string;
  readonly dataInvert?: boolean;
  readonly snapGuides?: EditorTransformSnapGuides;
  readonly resizeRotation?: number;
  readonly moveLabel?: string;
  readonly rotateLabel?: string;
  readonly resizeLabel?: string;
  readonly onTargetPointerDown?: (
    event: ReactPointerEvent<SVGElement>,
    target: EditorTransformTarget,
  ) => void;
}

/** Format one screen point for an SVG polygon/polyline attribute. */
function pointText(point: TransformScreenPoint): string {
  return `${point.x.toFixed(2)},${point.y.toFixed(2)}`;
}

/** Paint the common transform frame and route optional interactive targets. */
export function EditorTransformGizmo({
  width,
  height,
  box,
  points = [],
  activeBoxHandle = null,
  hoveredBoxHandle = null,
  rotationActive = false,
  showResizeHandles = true,
  showCenter = true,
  showRotation = true,
  moveHit = "none",
  interactive = false,
  dataState,
  dataInvert,
  snapGuides,
  resizeRotation = 0,
  moveLabel,
  rotateLabel,
  resizeLabel,
  onTargetPointerDown,
}: EditorTransformGizmoProps) {
  const polygonPoints = box.corners.map(pointText).join(" ");
  const pointerDown = (event: ReactPointerEvent<SVGElement>, target: EditorTransformTarget) => {
    if (!interactive || !onTargetPointerDown) {
      return;
    }
    onTargetPointerDown(event, target);
  };

  return (
    <svg
      className="editor-transform-gizmo"
      width={width}
      height={height}
      aria-hidden={!interactive}
      data-interactive={interactive ? "true" : undefined}
    >
      {snapGuides?.vertical !== undefined && (
        <line
          className="editor-transform-snap-guide"
          x1={snapGuides.vertical}
          y1={0}
          x2={snapGuides.vertical}
          y2={height}
        />
      )}
      {snapGuides?.horizontal !== undefined && (
        <line
          className="editor-transform-snap-guide"
          x1={0}
          y1={snapGuides.horizontal}
          x2={width}
          y2={snapGuides.horizontal}
        />
      )}

      {moveHit === "body" && (
        <polygon
          className="editor-transform-body-hit"
          points={polygonPoints}
          data-stage-handle="move"
          aria-label={moveLabel}
          onPointerDown={(event) => pointerDown(event, { kind: "move" })}
        />
      )}
      {moveHit === "frame" && (
        <polyline
          className="editor-transform-frame-hit"
          points={`${polygonPoints} ${pointText(box.corners[0])}`}
          data-stage-handle="move"
          aria-label={moveLabel}
          onPointerDown={(event) => pointerDown(event, { kind: "move" })}
        />
      )}

      <polygon
        className="editor-transform-outline-halo"
        points={polygonPoints}
        data-state={dataState}
      />
      <polygon
        className="editor-transform-outline"
        points={polygonPoints}
        data-invert={dataInvert ? "true" : undefined}
        data-state={dataState}
      />

      {showRotation && (
        <>
          <line
            className="editor-transform-rotate-stem"
            x1={box.rotationStemStart.x}
            y1={box.rotationStemStart.y}
            x2={box.rotationHandle.x}
            y2={box.rotationHandle.y}
          />
          <g
            className="editor-transform-rotate-hit"
            transform={`translate(${box.rotationHandle.x} ${box.rotationHandle.y})`}
            data-stage-handle="rotate"
            aria-label={rotateLabel}
            onPointerDown={(event) => pointerDown(event, { kind: "rotate" })}
          >
            <circle
              className="editor-transform-rotate-handle"
              r={6}
              data-active={rotationActive ? "true" : undefined}
            />
            <path className="editor-transform-rotate-mark" d="M3.29 1.9A3.8 3.8 0 1 1 1.9-3.29" />
            <path
              className="editor-transform-rotate-arrow"
              d="M1.9-3.29l-.28 2.4M1.9-3.29l-2.4.28"
            />
          </g>
        </>
      )}

      {showCenter && (
        <g className="editor-transform-center-cross" aria-hidden="true">
          <line x1={box.center.x - 8} y1={box.center.y} x2={box.center.x + 8} y2={box.center.y} />
          <line x1={box.center.x} y1={box.center.y - 8} x2={box.center.x} y2={box.center.y + 8} />
          <circle
            className="editor-transform-center-dot"
            cx={box.center.x}
            cy={box.center.y}
            r={3}
          />
        </g>
      )}

      {showResizeHandles &&
        TRANSFORM_BOX_HANDLES.map((handle) => {
          const point = box.handles[handle];
          const isCorner = TRANSFORM_CORNER_HANDLES.has(handle);
          const size = isCorner ? 10 : 8;
          const half = size / 2;
          return (
            <rect
              key={handle}
              className="editor-transform-box-handle"
              x={point.x - half}
              y={point.y - half}
              width={size}
              height={size}
              rx={isCorner ? 1.5 : 4}
              data-handle-kind={isCorner ? "corner" : "edge"}
              data-stage-handle={handle}
              data-active={activeBoxHandle === handle ? "true" : undefined}
              data-hovered={hoveredBoxHandle === handle ? "true" : undefined}
              style={{ cursor: cursorForTransformResizeHandle(handle, resizeRotation) }}
              aria-label={resizeLabel}
              onPointerDown={(event) => pointerDown(event, { kind: "resize", handle })}
            />
          );
        })}

      {points.map((point) => {
        const pointClass =
          point.kind === "node" ? "editor-transform-point-node" : "editor-transform-point-control";
        return (
          <g
            key={point.key}
            className="editor-transform-point-group"
            data-stage-handle={`point:${point.key}`}
          >
            {point.anchor && (
              <line
                className="editor-transform-point-stem"
                x1={point.anchor.x}
                y1={point.anchor.y}
                x2={point.point.x}
                y2={point.point.y}
              />
            )}
            {point.kind === "node" ? (
              <rect
                className={pointClass}
                x={point.point.x - (point.active ? 4.5 : 3.5)}
                y={point.point.y - (point.active ? 4.5 : 3.5)}
                width={point.active ? 9 : 7}
                height={point.active ? 9 : 7}
                data-active={point.active ? "true" : undefined}
                data-hovered={point.hovered ? "true" : undefined}
              />
            ) : (
              <circle
                className={pointClass}
                cx={point.point.x}
                cy={point.point.y}
                r={point.active ? 5.5 : point.hovered ? 5 : 4}
                data-active={point.active ? "true" : undefined}
                data-hovered={point.hovered ? "true" : undefined}
              />
            )}
          </g>
        );
      })}
    </svg>
  );
}
