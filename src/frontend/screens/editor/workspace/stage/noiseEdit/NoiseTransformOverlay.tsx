/**
 * Direct-manipulation stage overlay for native `blockAreaList` noise areas.
 *
 * Borrows the shared free camera while active, coordinates pointer/wheel/keyboard
 * gestures over the live WebGL preview, and routes high-frequency drags through
 * `noiseTransformSession`'s reusable transient draft so the preview updates at
 * 60/120fps without mutating the chart until release.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  isBlockAreaInverted,
  type BlockArea,
  type BlockAreaPoint,
} from "../../../../../../core/global/chart/noise/blockArea.ts";
import { toBeat } from "../../../../../../core/global/chart/timing/beat.ts";
import { TempoMap } from "../../../../../../core/global/chart/timing/tempo.ts";
import {
  blockAreaSelectionKey,
  resolveBlockAreaIndex,
} from "../../../../../../core/edit/noise/blockAreaSelection.ts";
import {
  applyNoiseTransformDrag,
  sampleBlockAreaPose,
  type NoiseTransformHandle,
  type NoiseTransformPose,
} from "../../../../../../core/edit/noise/noiseTransformMath.ts";
import {
  beginNoiseTransformDrag,
  cancelNoiseTransformDrag,
  closeNoiseTransform,
  getActiveNoiseTransformDraft,
  noiseTransformSession,
  setNoiseTransformCommitMode,
  setNoiseTransformTarget,
  subscribeNoiseTransformDraft,
  updateNoiseTransformDrag,
} from "../../../../../../core/edit/noise/noiseTransformSession.ts";
import { commitActiveNoiseTransformDrag } from "../../../../../../core/edit/noise/noiseTransformCommit.ts";
import { isSystemCancelKey } from "../../../../../../core/shortcuts/keyMatching.ts";
import { useTranslation } from "../../../../../../i18n/react.ts";
import { useEditorRuntime } from "../../runtime/composition/EditorRuntime.tsx";
import { previewCameraView } from "../../preview/scene/previewCamera.ts";
import {
  freeCameraState,
  isFreeCameraDragButton,
  resetFreeCamera,
  setFreeCameraView,
  wheelZoomDelta,
  zoomFreeCameraAt,
} from "../freeCamera/freeCamera.ts";
import {
  acquireNoiseTransformCamera,
  releaseNoiseTransformCamera,
} from "./noiseTransformCamera.ts";
import { NoiseTransformDock, type NoiseTransformTargetOption } from "./NoiseTransformDock.tsx";
import { NoiseTransformGizmo } from "./NoiseTransformGizmo.tsx";
import { NoiseStageScrub } from "./NoiseStageScrub.tsx";
import {
  buildNoiseStageScrubData,
  formatNoiseSwatchCss,
  noiseScreenToChart,
  sameNoiseStageFrame,
  type NoiseStageFrame,
} from "./noiseStageGeometry.ts";
import "./noiseTransform.less";

type InteractionKind = "idle" | "move" | "resize" | "rotate" | "camera";

interface ActiveGesture {
  readonly pointerId: number;
  readonly mode: "transform" | "camera";
  readonly handle?: NoiseTransformHandle;
  readonly originPose?: NoiseTransformPose;
  readonly startPoint?: BlockAreaPoint;
  readonly startClientX?: number;
  readonly startClientY?: number;
  readonly panX?: number;
  readonly panY?: number;
}

interface LocalInteractionState {
  readonly areaKey: string | null;
  readonly interaction: InteractionKind;
  readonly activeHandle: NoiseTransformHandle | null;
}

const EMPTY_BLOCK_AREAS: readonly BlockArea[] = [];
const SNAP_GRID_PX = 25;
const ROTATION_SNAP_DEGREES = 15;

/** Stage overlay for directly moving, resizing, and rotating native noise areas. */
export function NoiseTransformOverlay() {
  const { t } = useTranslation();
  const runtime = useEditorRuntime();
  const sessionState = useSyncExternalStore(
    noiseTransformSession.subscribe,
    noiseTransformSession.get,
    noiseTransformSession.get,
  );
  const camera = useSyncExternalStore(
    freeCameraState.subscribe,
    freeCameraState.get,
    freeCameraState.get,
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef<ActiveGesture | null>(null);
  const draftVersionRef = useRef(0);
  const frameRef = useRef<NoiseStageFrame | null>(null);
  const [frame, setFrame] = useState<NoiseStageFrame | null>(null);
  const [localState, setLocalState] = useState<LocalInteractionState>({
    areaKey: null,
    interaction: "idle",
    activeHandle: null,
  });
  const [shiftHeld, setShiftHeld] = useState(false);

  const active = sessionState.active;
  const sessionAreaKey = sessionState.areaKey;
  const chart = runtime?.session.chart ?? null;
  const blockAreas = chart?.blockAreaList ?? EMPTY_BLOCK_AREAS;
  const resolvedIndex = active && chart ? resolveBlockAreaIndex(chart, sessionAreaKey) : -1;
  const activeArea = resolvedIndex >= 0 ? (blockAreas[resolvedIndex] ?? null) : null;
  const activeKey =
    activeArea && resolvedIndex >= 0
      ? blockAreaSelectionKey(activeArea, resolvedIndex)
      : (sessionAreaKey ?? "");
  const isMounted = Boolean(active && runtime && activeArea && resolvedIndex >= 0);
  const interaction: InteractionKind =
    active && localState.areaKey === sessionAreaKey ? localState.interaction : "idle";
  const activeHandle: NoiseTransformHandle | null =
    active && localState.areaKey === sessionAreaKey ? localState.activeHandle : null;

  // Borrow the shared free camera when stage transform opens and restore the
  // exact prior camera pose and activation when it closes or unmounts.
  useEffect(() => {
    if (active) {
      acquireNoiseTransformCamera();
      return undefined;
    }
    gestureRef.current = null;
    releaseNoiseTransformCamera();
    return undefined;
  }, [active]);

  useEffect(
    () => () => {
      gestureRef.current = null;
      closeNoiseTransform();
      releaseNoiseTransformCamera();
    },
    [],
  );

  // Route every high-frequency draft update directly to the preview renderer
  // while letting the rAF loop sync the SVG gizmo at display refresh rate.
  useEffect(() => {
    if (!active || !runtime) {
      return undefined;
    }
    return subscribeNoiseTransformDraft(() => {
      draftVersionRef.current = (draftVersionRef.current + 1) & 0x3fffffff;
      runtime.preview.invalidateFrame();
      runtime.preview.invalidate?.();
    });
  }, [active, runtime]);

  // Synchronize camera projection, transport time, and live draft frames.
  useEffect(() => {
    if (!isMounted || !runtime) {
      frameRef.current = null;
      return undefined;
    }
    let handle = 0;
    let stopped = false;
    const tick = () => {
      if (stopped) {
        return;
      }
      handle = requestAnimationFrame(tick);
      const layer = rootRef.current;
      const preview = runtime.preview;
      if (!layer || !preview.viewport) {
        return;
      }
      const bounds = layer.getBoundingClientRect();
      const canvasBounds = preview.canvas.getBoundingClientRect();
      const content = previewCameraView(preview.viewport, preview.camera, preview.viewDivisor ?? 1);
      const scaleX = content.scaleX;
      const scaleY = content.scaleY;
      const seconds = runtime.providers.playback.chartSeconds();
      const beat = runtime.providers.playback.currentBeat();
      const playing = runtime.audio.playing || runtime.providers.playback.playback.pending;
      const next: NoiseStageFrame = {
        stageWidth: bounds.width,
        stageHeight: bounds.height,
        originX: canvasBounds.left - bounds.left + content.centerX,
        originY: canvasBounds.top - bounds.top + content.centerY,
        scaleX,
        scaleY,
        rotationAspect: scaleX > 0 ? scaleY / scaleX : 1,
        seconds: Number.isFinite(seconds) ? seconds : 0,
        beat: Number.isFinite(beat) ? beat : 0,
        playing,
        chart: runtime.session.chart,
        contentRevision: runtime.session.contentRevision,
        draftVersion: draftVersionRef.current,
      };
      frameRef.current = next;
      setFrame((previous) => (sameNoiseStageFrame(previous, next) ? previous : next));
    };
    handle = requestAnimationFrame(tick);
    return () => {
      stopped = true;
      cancelAnimationFrame(handle);
    };
  }, [isMounted, runtime]);

  const cancelCurrentDrag = useCallback(() => {
    const current = gestureRef.current;
    gestureRef.current = null;
    setLocalState({ areaKey: sessionAreaKey, interaction: "idle", activeHandle: null });
    if (current?.mode === "transform" || noiseTransformSession.get().dragging) {
      cancelNoiseTransformDrag();
      runtime?.preview.invalidateFrame();
      runtime?.preview.invalidate?.();
    }
  }, [runtime, sessionAreaKey]);

  // Capture Escape (cancel active drag without history pollution, or exit when
  // idle) and Space (toggle preview playback).
  useEffect(() => {
    if (!active || !runtime) {
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Shift") {
        setShiftHeld(true);
      }
      const target = event.target instanceof Element ? event.target : null;
      const inInput = Boolean(target?.closest("input, select, textarea, [contenteditable='true']"));
      const foreignOverlay = target?.closest("[role='dialog'], [role='menu'], [role='listbox']");
      if (foreignOverlay && !foreignOverlay.closest(".noise-transform-overlay")) {
        return;
      }
      if (isSystemCancelKey(event)) {
        if (inInput) {
          return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        if (gestureRef.current?.mode === "transform" || noiseTransformSession.get().dragging) {
          cancelCurrentDrag();
        } else {
          closeNoiseTransform();
        }
        return;
      }
      if (
        event.code === "Space" &&
        !event.defaultPrevented &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !inInput &&
        !target?.closest("button")
      ) {
        event.preventDefault();
        event.stopPropagation();
        void runtime.providers.playback.togglePlayback();
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === "Shift") {
        setShiftHeld(false);
      }
    };
    const onBlur = () => {
      setShiftHeld(false);
      if (gestureRef.current) {
        cancelCurrentDrag();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [active, cancelCurrentDrag, runtime]);

  // Wheel zooms the borrowed free camera around the cursor and never falls
  // through to the timeline. Keyed on `isMounted` so late runtime or fallback
  // target resolution always attaches the listener once `rootRef` mounts.
  useEffect(() => {
    const layer = rootRef.current;
    if (!isMounted || !layer) {
      return undefined;
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const deltaY = wheelZoomDelta(event.deltaY, event.deltaMode);
      if (deltaY === 0) {
        return;
      }
      const bounds = layer.getBoundingClientRect();
      zoomFreeCameraAt(
        event.clientX - bounds.left - bounds.width / 2,
        event.clientY - bounds.top - bounds.height / 2,
        deltaY,
      );
    };
    layer.addEventListener("wheel", onWheel, { passive: false });
    return () => layer.removeEventListener("wheel", onWheel);
  }, [isMounted]);

  // Keep the session targeting a valid noise area if the chart changes under it.
  useEffect(() => {
    if (!active || !chart || resolvedIndex >= 0) {
      return;
    }
    if (blockAreas.length > 0) {
      setNoiseTransformTarget(blockAreaSelectionKey(blockAreas[0], 0));
      return;
    }
    closeNoiseTransform();
  }, [active, blockAreas, chart, resolvedIndex]);

  const tempo = useMemo(() => {
    if (!chart) {
      return null;
    }
    try {
      return new TempoMap(chart.BPMList);
    } catch {
      return null;
    }
  }, [chart]);

  const targetOptions = useMemo<NoiseTransformTargetOption[]>(
    () =>
      blockAreas.map((area, index) => ({
        key: blockAreaSelectionKey(area, index),
        label: area.Name?.trim() || t("editorPanels.noiseTransform.unnamed", { index: index + 1 }),
        swatchCss: formatNoiseSwatchCss(area.color),
        isInvert: isBlockAreaInverted(area),
      })),
    [blockAreas, t],
  );

  // Sample the authored pose only when chart, time, or aspect actually changes;
  // live drags bypass this via `getActiveNoiseTransformDraft()`.
  const frameSeconds = frame?.seconds ?? null;
  const frameRotationAspect = frame?.rotationAspect ?? 1;
  const baseSample = useMemo(() => {
    if (!activeArea || !tempo || frameSeconds === null) {
      return null;
    }
    try {
      return sampleBlockAreaPose(activeArea, tempo, frameSeconds, frameRotationAspect);
    } catch {
      return null;
    }
  }, [activeArea, tempo, frameSeconds, frameRotationAspect]);

  const frameBeat = frame?.beat ?? 0;
  const audioDuration = runtime?.audio.duration ?? 0;
  const chartDuration = runtime?.providers.preview.timelineActivity.duration ?? 0;
  const scrubData = useMemo(
    () => buildNoiseStageScrubData(activeArea, tempo, audioDuration, chartDuration, frameBeat),
    [activeArea, audioDuration, chartDuration, frameBeat, tempo],
  );

  const handleSeekBeat = useCallback(
    (beat: number) => {
      if (!runtime || !Number.isFinite(beat)) {
        return;
      }
      runtime.providers.playback.seekBeat(Math.max(0, beat), true);
    },
    [runtime],
  );

  const handleTogglePlayback = useCallback(() => {
    if (!runtime) {
      return;
    }
    void runtime.providers.playback.togglePlayback();
  }, [runtime]);

  if (!active || !runtime || !activeArea || resolvedIndex < 0) {
    return null;
  }

  const activeDraft = getActiveNoiseTransformDraft();
  const isDraftActive =
    activeDraft !== null &&
    activeDraft.areaKey === activeKey &&
    activeDraft.areaIndex === resolvedIndex;

  const livePose: NoiseTransformPose | null = isDraftActive
    ? {
        x: activeDraft.x,
        y: activeDraft.y,
        scaleX: activeDraft.scaleX,
        scaleY: activeDraft.scaleY,
        rotation: activeDraft.rotation,
        baseWidth: activeDraft.baseWidth,
        baseHeight: activeDraft.baseHeight,
        anchorOffsetX: activeDraft.anchorOffsetX,
        anchorOffsetY: activeDraft.anchorOffsetY,
      }
    : baseSample;

  const liveCorners: readonly BlockAreaPoint[] | null = isDraftActive
    ? activeDraft.corners
    : (baseSample?.corners ?? null);

  const areaState = baseSample?.state ?? "disabled";
  const areaInvert = baseSample?.invert ?? isBlockAreaInverted(activeArea);
  const swatchCss = formatNoiseSwatchCss(activeArea.color);
  const overlayStyle = swatchCss
    ? ({ "--noise-area-swatch": swatchCss } as CSSProperties)
    : undefined;

  const startTransformGesture = (
    event: ReactPointerEvent<SVGElement>,
    handle: NoiseTransformHandle,
  ): void => {
    if (event.button !== 0 || gestureRef.current || !livePose || !frameRef.current) {
      return;
    }
    const layer = rootRef.current;
    if (!layer) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const bounds = layer.getBoundingClientRect();
    const currentFrame = frameRef.current;
    const startPoint = noiseScreenToChart(
      event.clientX - bounds.left,
      event.clientY - bounds.top,
      currentFrame,
    );
    const commitBeat = toBeat(Math.max(0, currentFrame.beat));
    const originPose: NoiseTransformPose = { ...livePose };
    layer.setPointerCapture(event.pointerId);
    gestureRef.current = {
      pointerId: event.pointerId,
      mode: "transform",
      handle,
      originPose,
      startPoint,
    };
    setLocalState({
      areaKey: sessionAreaKey,
      interaction: handle === "move" ? "move" : handle === "rotate" ? "rotate" : "resize",
      activeHandle: handle,
    });
    beginNoiseTransformDrag({
      areaKey: activeKey,
      areaIndex: resolvedIndex,
      beat: commitBeat,
      pose: originPose,
      handle,
      rotationAspect: currentFrame.rotationAspect,
    });
  };

  const handleRootPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (
      event.target instanceof Element &&
      event.target.closest(".noise-transform-dock, .noise-stage-scrub")
    ) {
      return;
    }
    event.stopPropagation();
    if (gestureRef.current) {
      return;
    }
    if ((event.button === 2 && isFreeCameraDragButton(event.button)) || event.button === 1) {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      const currentCamera = freeCameraState.get();
      gestureRef.current = {
        pointerId: event.pointerId,
        mode: "camera",
        startClientX: event.clientX,
        startClientY: event.clientY,
        panX: currentCamera.panX,
        panY: currentCamera.panY,
      };
      setLocalState({ areaKey: sessionAreaKey, interaction: "camera", activeHandle: null });
    }
  };

  const handleRootPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const current = gestureRef.current;
    if (!current || current.pointerId !== event.pointerId) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (current.mode === "camera") {
      setFreeCameraView(
        freeCameraState.get().zoom,
        (current.panX ?? 0) + event.clientX - (current.startClientX ?? event.clientX),
        (current.panY ?? 0) + event.clientY - (current.startClientY ?? event.clientY),
      );
      return;
    }
    const layer = rootRef.current;
    const currentFrame = frameRef.current;
    if (!layer || !currentFrame || !current.handle || !current.originPose || !current.startPoint) {
      return;
    }
    const bounds = layer.getBoundingClientRect();
    const currentPoint = noiseScreenToChart(
      event.clientX - bounds.left,
      event.clientY - bounds.top,
      currentFrame,
    );
    const nextPose = applyNoiseTransformDrag(current.originPose, {
      handle: current.handle,
      startPoint: current.startPoint,
      currentPoint,
      rotationAspect: currentFrame.rotationAspect,
      shift: event.shiftKey,
      alt: event.altKey,
      snap: !event.shiftKey,
      snapGrid: SNAP_GRID_PX,
      rotationSnapDegrees: ROTATION_SNAP_DEGREES,
    });
    updateNoiseTransformDrag(nextPose, currentFrame.rotationAspect);
  };

  const handleRootPointerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const current = gestureRef.current;
    if (!current || current.pointerId !== event.pointerId) {
      return;
    }
    event.stopPropagation();
    gestureRef.current = null;
    setLocalState({ areaKey: sessionAreaKey, interaction: "idle", activeHandle: null });
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (current.mode === "transform") {
      const result = commitActiveNoiseTransformDrag(runtime.session, {
        mode: noiseTransformSession.get().commitMode,
        rotationAspect: frameRef.current?.rotationAspect ?? 1,
      });
      if (result.changed) {
        runtime.timeline.changed();
      }
      runtime.preview.invalidateFrame();
      runtime.preview.invalidate?.();
    }
  };

  const handleRootPointerCancel = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const current = gestureRef.current;
    if (current?.pointerId === event.pointerId) {
      cancelCurrentDrag();
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleLostPointerCapture = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const current = gestureRef.current;
    if (current?.pointerId === event.pointerId) {
      cancelCurrentDrag();
    }
  };

  return (
    <div
      ref={rootRef}
      className="noise-transform-overlay"
      role="region"
      aria-label={t("editorPanels.noiseTransform.stageLabel")}
      data-interaction={interaction}
      data-state={areaState}
      style={overlayStyle}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      onPointerDown={handleRootPointerDown}
      onPointerMove={handleRootPointerMove}
      onPointerUp={handleRootPointerUp}
      onPointerCancel={handleRootPointerCancel}
      onLostPointerCapture={handleLostPointerCapture}
    >
      <NoiseTransformDock
        targets={targetOptions}
        activeKey={activeKey}
        commitMode={sessionState.commitMode}
        zoomPercent={camera.zoom * 100}
        onSelectTarget={setNoiseTransformTarget}
        onChangeCommitMode={setNoiseTransformCommitMode}
        onResetView={resetFreeCamera}
        onExit={closeNoiseTransform}
      />

      {frame && livePose && liveCorners && (
        <NoiseTransformGizmo
          frame={frame}
          pose={livePose}
          corners={liveCorners}
          areaState={areaState}
          areaInvert={areaInvert}
          activeHandle={activeHandle}
          showSnapGuides={Boolean(isDraftActive && !shiftHeld)}
          onStartHandleGesture={startTransformGesture}
        />
      )}

      <div className="noise-transform-hint" aria-hidden="true">
        {t("editorPanels.noiseTransform.hint")}
      </div>

      <NoiseStageScrub
        currentBeat={frameBeat}
        minBeat={scrubData.minBeat}
        maxBeat={scrubData.maxBeat}
        appearBeat={scrubData.appearBeat}
        disappearBeat={scrubData.disappearBeat}
        intervals={scrubData.intervals}
        swatchCss={swatchCss}
        isInvert={areaInvert}
        playing={frame?.playing ?? false}
        onSeekBeat={handleSeekBeat}
        onTogglePlayback={handleTogglePlayback}
      />
    </div>
  );
}
