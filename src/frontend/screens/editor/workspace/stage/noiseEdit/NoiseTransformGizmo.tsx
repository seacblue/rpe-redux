/**
 * Pure SVG manipulation gizmo and floating status chip for stage noise editing.
 *
 * Renders the projected noise-area outline, eight rotated resize handles, top
 * rotation stem and handle, centre crosshair, optional axis snap guides, and
 * the compact status/metrics chip. Pointer capture and draft mutations stay in
 * `NoiseTransformOverlay.tsx`.
 */
import type { PointerEvent as ReactPointerEvent } from "react";
import type { NoiseAreaSample } from "../../../../../../core/global/chart/noise/noiseRuntime.ts";
import type { BlockAreaPoint } from "../../../../../../core/global/chart/noise/blockArea.ts";
import {
  computeNoiseTransformHandlePoints,
  noiseTransformPoseDisplaySize,
  type NoiseTransformHandle,
  type NoiseTransformPose,
} from "../../../../../../core/edit/noise/noiseTransformMath.ts";
import { useTranslation } from "../../../../../../i18n/react.ts";
import { EditorTransformGizmo } from "../../../transform/EditorTransformGizmo.tsx";
import { TRANSFORM_ROTATE_HANDLE_GAP_PX } from "../../../transform/editorTransformGeometry.ts";
import {
  formatNoiseMetric,
  NOISE_RESIZE_HANDLES,
  noiseChartToScreen,
  type NoiseResizeHandle,
  type NoiseStageFrame,
} from "./noiseStageGeometry.ts";

/** Props for {@link NoiseTransformGizmo}. */
export interface NoiseTransformGizmoProps {
  readonly frame: NoiseStageFrame;
  readonly pose: NoiseTransformPose;
  readonly corners: readonly BlockAreaPoint[];
  readonly areaState: NoiseAreaSample["state"];
  readonly areaInvert: boolean;
  readonly activeHandle: NoiseTransformHandle | null;
  readonly showSnapGuides: boolean;
  readonly onStartHandleGesture: (
    event: ReactPointerEvent<SVGElement>,
    handle: NoiseTransformHandle,
  ) => void;
}

/** Projects and paints the stage transform gizmo and status chip for one area. */
export function NoiseTransformGizmo({
  frame,
  pose,
  corners,
  areaState,
  areaInvert,
  activeHandle,
  showSnapGuides,
  onStartHandleGesture,
}: NoiseTransformGizmoProps) {
  const { t } = useTranslation();

  if (corners.length !== 4) {
    return null;
  }

  const screenCorners = corners.map((point) => noiseChartToScreen(point, frame));
  const rotateDistanceChart = frame.scaleY > 0 ? TRANSFORM_ROTATE_HANDLE_GAP_PX / frame.scaleY : 0;
  const handleWorldPoints = computeNoiseTransformHandlePoints(
    pose,
    frame.rotationAspect,
    rotateDistanceChart,
  );
  const handleScreenPoints = Object.fromEntries(
    (Object.keys(handleWorldPoints) as NoiseTransformHandle[]).map((key) => [
      key,
      noiseChartToScreen(handleWorldPoints[key], frame),
    ]),
  ) as Record<NoiseTransformHandle, BlockAreaPoint>;
  const resizeHandlePoints = Object.fromEntries(
    NOISE_RESIZE_HANDLES.map((handle) => [handle, handleScreenPoints[handle]]),
  ) as Record<NoiseResizeHandle, BlockAreaPoint>;

  const displayMetrics = noiseTransformPoseDisplaySize(pose);
  const snapCenterX = showSnapGuides && Math.abs(displayMetrics.centerX) < 0.5;
  const snapCenterY = showSnapGuides && Math.abs(displayMetrics.centerY) < 0.5;

  const minY = Math.min(...screenCorners.map((point) => point.y), handleScreenPoints.rotate.y);
  const chipLeft = Math.max(108, Math.min(frame.stageWidth - 108, handleScreenPoints.move.x));
  const chipTop = Math.max(76, Math.min(frame.stageHeight - 86, minY - 14));

  const stateLabelKey =
    areaState === "active"
      ? "editorPanels.noiseTransform.stateActive"
      : areaState === "ready"
        ? "editorPanels.noiseTransform.stateReady"
        : areaState === "hidden"
          ? "editorPanels.noiseTransform.stateHidden"
          : "editorPanels.noiseTransform.stateDisabled";

  return (
    <>
      <EditorTransformGizmo
        width={frame.stageWidth}
        height={frame.stageHeight}
        box={{
          corners: [screenCorners[0], screenCorners[1], screenCorners[2], screenCorners[3]],
          center: handleScreenPoints.move,
          rotationStemStart: handleScreenPoints.n,
          rotationHandle: handleScreenPoints.rotate,
          handles: resizeHandlePoints,
        }}
        activeBoxHandle={
          activeHandle && activeHandle !== "move" && activeHandle !== "rotate" ? activeHandle : null
        }
        rotationActive={activeHandle === "rotate"}
        showCenter
        showRotation
        moveHit="body"
        interactive
        dataState={areaState}
        dataInvert={areaInvert}
        snapGuides={{
          vertical: snapCenterX ? frame.originX : undefined,
          horizontal: snapCenterY ? frame.originY : undefined,
        }}
        resizeRotation={pose.rotation}
        moveLabel={t("editorPanels.noiseTransform.handleMove")}
        rotateLabel={t("editorPanels.noiseTransform.handleRotate")}
        resizeLabel={t("editorPanels.noiseTransform.handleResize")}
        onTargetPointerDown={(event, target) => {
          if (target.kind === "move" || target.kind === "rotate") {
            onStartHandleGesture(event, target.kind);
          } else if (target.kind === "resize") {
            onStartHandleGesture(event, target.handle);
          }
        }}
      />

      <div className="noise-transform-chip" style={{ left: `${chipLeft}px`, top: `${chipTop}px` }}>
        <span className="noise-transform-state-dot" data-state={areaState} aria-hidden="true" />
        <span className="noise-transform-state-text">{t(stateLabelKey)}</span>
        <span className="noise-transform-chip-metrics">
          {t("editorPanels.noiseTransform.chipPos", {
            x: formatNoiseMetric(displayMetrics.centerX),
            y: formatNoiseMetric(displayMetrics.centerY),
          })}
          {" · "}
          {t("editorPanels.noiseTransform.chipSize", {
            w: formatNoiseMetric(displayMetrics.width),
            h: formatNoiseMetric(displayMetrics.height),
          })}
          {" · "}
          {t("editorPanels.noiseTransform.chipRot", {
            deg: formatNoiseMetric(pose.rotation),
          })}
        </span>
      </div>
    </>
  );
}
