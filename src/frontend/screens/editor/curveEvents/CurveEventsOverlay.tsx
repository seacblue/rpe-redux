/** Curve trajectory overlay: paints the draft, handles pointer tools, and hosts the tool rail. */
/* eslint-disable max-lines -- pointer tools, preview, drawing, and keyboard wiring share one canvas surface. */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useEditorRuntime } from "../workspace/runtime/composition/EditorRuntime.tsx";
import { closeInspector } from "../inspector/controller.ts";
import { t } from "../../../../i18n/index.ts";
import {
  attachComponentAtEndpoint,
  componentEndpoints,
  componentFromNodes,
  connectEndpoints,
  fitStroke,
  reverseComponent,
  subdivideComponent,
  type CurvePathComponent,
  type CurvePathEndpoint,
  type CurvePathPoint,
} from "./pathModel.ts";
import { resizeComponent, rotateComponent, shortestAngleDeltaRadians } from "./pathGeometry.ts";
import { componentVisualBounds } from "./pathBounds.ts";
import { CurveToolDock } from "./CurveToolDock.tsx";
import { curvePreviewMode } from "./mode.ts";
import { closeCurvePane } from "./paneSession.ts";
import { CURVE_CREATION_TOOLS, type CurveTool } from "./curveTools.ts";
import {
  beginCurveEdit,
  bindCurveGestures,
  clearCurveHistory,
  curveActiveComponents,
  curveActiveTarget,
  curvePreviewState,
  updateCurvePreview,
} from "./store.ts";
import { CURVE_HIT_RADIUS, nearestCurveEndpoint, pickCurveTarget } from "./curveHitTest.ts";
import {
  curveEditPoint,
  curveGridSpacing,
  drawCurveOverlay,
  drawCurvePreviewMarker,
  moveHandle,
  overlayToScreen,
  overlayToWorld,
  previewOverlayView,
  rotationGeometry,
  type OverlayHandle,
} from "./drawOverlay.ts";
import { undoCurveEdit } from "./store.ts";
import {
  buildAxisAlignedTransformBox,
  cursorForTransformResizeHandle,
  transformPointKey,
  type TransformBoxHandle,
} from "../transform/editorTransformGeometry.ts";
import {
  EditorTransformGizmo,
  type EditorTransformPoint,
} from "../transform/EditorTransformGizmo.tsx";
import { deleteCurveSelection } from "./selection.ts";
import {
  freeCameraState,
  setFreeCameraView,
  zoomFreeCameraAt,
} from "../workspace/stage/freeCamera/freeCamera.ts";
import {
  finishesOnDoubleClick,
  translateComponent,
  type CanvasDrag,
  type Draft,
  type PanDrag,
} from "./overlayModel.ts";
import { useCurvePreviewPlayback } from "./useCurvePreviewPlayback.ts";
import { useCurveOverlayKeyboard } from "./useCurveOverlayKeyboard.ts";
import { useCurveToolDock } from "./useCurveToolDock.ts";
import { samplePreviewMarker } from "./previewSampling.ts";
import { applyCurveWheelZoom } from "./curveWheel.ts";
import { useTimelineDomSurface } from "../workspace/timeline/surface/TimelineDomSurface.tsx";

/** Tools that create a path; path handles remain hidden while one is active. */
const CREATION_TOOLS: ReadonlySet<CurveTool> = new Set(
  CURVE_CREATION_TOOLS.map((entry) => entry.id),
);

interface CurveHover {
  componentId: string;
  segmentIndex: number | null;
}

interface DraftPoint {
  point: CurvePathPoint;
  endpoint: CurvePathEndpoint | null;
}

/** Compare hover targets without re-rendering when both are equal. */
function sameHover(left: CurveHover | null, right: CurveHover | null): boolean {
  return (
    left === right ||
    (Boolean(left && right) &&
      left?.componentId === right?.componentId &&
      left?.segmentIndex === right?.segmentIndex)
  );
}

/** Compare handles by address so equal hover targets do not re-render. */
function sameHandle(left: OverlayHandle | null, right: OverlayHandle | null): boolean {
  return (
    left === right ||
    (Boolean(left && right) &&
      left?.segmentIndex === right?.segmentIndex &&
      left?.field === right?.field)
  );
}

/** Whether two chart points represent the same shared curve node. */
function samePoint(left: CurvePathPoint | undefined, right: CurvePathPoint): boolean {
  return Boolean(left && Math.hypot(left.x - right.x, left.y - right.y) < 1e-6);
}

/** Build the shared frame points for one selected Bezier component. */
function curveTransformPoints(
  component: CurvePathComponent,
  view: ReturnType<typeof previewOverlayView>,
  active: OverlayHandle | null,
  hovered: OverlayHandle | null,
): EditorTransformPoint[] {
  const points: EditorTransformPoint[] = [];
  const isSameHandle = (candidate: OverlayHandle | null, segmentIndex: number, field: string) =>
    candidate?.segmentIndex === segmentIndex && candidate.field === field;
  for (const [segmentIndex, segment] of component.segments.entries()) {
    for (const field of ["p1", "p2"] as const) {
      const point = segment[field];
      points.push({
        key: transformPointKey(segmentIndex, field),
        point: overlayToScreen(view, point),
        anchor: overlayToScreen(view, field === "p1" ? segment.p0 : segment.p3),
        kind: "control",
        active: isSameHandle(active, segmentIndex, field),
        hovered: isSameHandle(hovered, segmentIndex, field),
      });
    }
    for (const field of ["p0", "p3"] as const) {
      const point = segment[field];
      points.push({
        key: transformPointKey(segmentIndex, field),
        point: overlayToScreen(view, point),
        kind: "node",
        active:
          isSameHandle(active, segmentIndex, field) ||
          (active?.kind === "node" && samePoint(active.point, point)),
        hovered:
          isSameHandle(hovered, segmentIndex, field) ||
          (hovered?.kind === "node" && samePoint(hovered.point, point)),
      });
    }
  }
  return points;
}

/** Stage overlay for curve authoring: paints the draft, handles pointer tools, and hosts the tool dock. */
export function CurveEventsOverlay() {
  const {
    refs: { stage },
  } = useTimelineDomSurface();
  const runtime = useEditorRuntime();
  const active = useSyncExternalStore(
    curvePreviewMode.subscribe,
    curvePreviewMode.get,
    curvePreviewMode.get,
  );
  const draftState = useSyncExternalStore(
    curvePreviewState.subscribe,
    curvePreviewState.get,
    curvePreviewState.get,
  );
  const camera = useSyncExternalStore(
    freeCameraState.subscribe,
    freeCameraState.get,
    freeCameraState.get,
  );
  const canvas = useRef<HTMLCanvasElement>(null);
  const [canvasElement, setCanvasElement] = useState<HTMLCanvasElement | null>(null);
  const markerCanvas = useRef<HTMLCanvasElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const toolDockHovered = useRef(false);
  const dragCanvas = useRef<CanvasDrag | null>(null);
  const panDrag = useRef<PanDrag | null>(null);
  const endingPointerId = useRef<number | null>(null);
  const draftRef = useRef<Draft | null>(null);
  const gridHover = useRef<CurvePathPoint | null>(null);
  const drawRef = useRef<(() => void) | null>(null);
  const drawMarkerRef = useRef<((progress: number) => void) | null>(null);
  const progressRef = useRef(0);
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });
  const [activeHandle, setActiveHandle] = useState<OverlayHandle | null>(null);
  const [hoveredHandle, setHoveredHandle] = useState<OverlayHandle | null>(null);
  const [rotationActive, setRotationActive] = useState(false);
  const [activeBoxHandle, setActiveBoxHandle] = useState<TransformBoxHandle | null>(null);
  const [hoveredBoxHandle, setHoveredBoxHandle] = useState<TransformBoxHandle | null>(null);
  const [hover, setHover] = useState<CurveHover | null>(null);
  const [connectFirstId, setConnectFirstId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [tool, setTool] = useState<CurveTool>("select");
  const setCanvasRef = useCallback((element: HTMLCanvasElement | null) => {
    canvas.current = element;
    setCanvasElement(element);
  }, []);
  const { position, beginDrag: beginToolDockDrag } = useCurveToolDock(layer);
  const {
    components,
    selectedId,
    selectedSegment,
    editMode,
    gridEnabled,
    gridDistance,
    previewProgress,
  } = draftState;
  const gridSpacing = curveGridSpacing(Number(gridDistance));
  const drawing = editMode === "draw";
  const activeComponents = curveActiveComponents(draftState);
  const showSelection = drawing && !CREATION_TOOLS.has(tool);
  const previewTarget = curveActiveTarget(draftState) ?? activeComponents[0] ?? null;

  /**
   * One view for drawing, the chart underlay, and the preview marker.
   *
   * The chart's presentation frame scales X and Y independently, so the editor
   * uses the same mapping to keep authored shapes matching the preview.
   */
  const viewFor = useCallback(
    (element: HTMLCanvasElement) =>
      previewOverlayView(element, runtime?.preview.aspectRatio, runtime?.preview.viewDivisor, {
        ...camera,
        active: true,
      }),
    [camera, runtime],
  );

  const setStatus = (message: string) => updateCurvePreview({ status: message });

  /** Drop the transient stroke, connector, drag, pan, and hover state. */
  const cancelGestures = useCallback(() => {
    if (dragCanvas.current?.tracked) {
      undoCurveEdit();
    }
    draftRef.current = null;
    dragCanvas.current = null;
    panDrag.current = null;
    endingPointerId.current = null;
    setDraft(null);
    setConnectFirstId(null);
    setActiveHandle(null);
    setHoveredHandle(null);
    setRotationActive(false);
    setActiveBoxHandle(null);
    setHoveredBoxHandle(null);
    setHover(null);
    if (canvas.current) {
      canvas.current.style.cursor = "";
    }
  }, []);

  /**
   * Close the inspection pane that owns this surface.
   *
   * The pane lifecycle flushes the draft and returns the borrowed camera; the
   * direct close keeps the surface closed when the pane was already cleared by
   * another surface.
   */
  const close = useCallback(() => {
    cancelGestures();
    clearCurveHistory();
    if (runtime) {
      closeInspector(runtime.ui.activeInspector);
    }
    closeCurvePane();
  }, [cancelGestures, runtime]);

  /** Delete the selected segment or path, then clear gesture state. */
  const deleteSelected = useCallback(() => {
    const current = curvePreviewState.get();
    if (current.editMode !== "draw") {
      return;
    }
    const result = deleteCurveSelection(
      current.components,
      current.selectedId,
      current.selectedSegment,
    );
    if (!result.removed) {
      updateCurvePreview({ status: t("editorPanels.curvePreview.deleteNoSelection") });
      return;
    }
    beginCurveEdit();
    updateCurvePreview({
      components: result.components,
      selectedId: result.selectedId,
      selectedSegment: result.selectedSegment,
      status: t(
        result.removed === "segment"
          ? "editorPanels.curvePreview.segmentDeleted"
          : "editorPanels.curvePreview.pathDeleted",
      ),
    });
    setConnectFirstId(null);
    setActiveHandle(null);
    setHoveredHandle(null);
    setRotationActive(false);
    setActiveBoxHandle(null);
    setHoveredBoxHandle(null);
    setHover(null);
  }, []);

  // The pane lifecycle owns the camera the surface draws through: it borrows the
  // saved view on open and returns it on close. This overlay only reads the view.

  // A mode switch must not leave a half-finished draft or connector behind.
  useEffect(
    () =>
      bindCurveGestures({
        hasPending: () =>
          draftRef.current !== null || dragCanvas.current !== null || panDrag.current !== null,
        cancel: cancelGestures,
        deleteSelected,
      }),
    [cancelGestures, deleteSelected],
  );

  // Hiding the surface removes its canvas, so no pointer-up can end an active
  // stroke, drag, or pan. The cleanup runs on deactivation and on unmount.
  useEffect(() => () => cancelGestures(), [active, cancelGestures]);

  useLayoutEffect(() => {
    const element = canvas.current;
    if (!active || !element) {
      drawRef.current = null;
      return;
    }
    const draw = () => {
      drawCurveOverlay(element, {
        components: activeComponents,
        selectedId: drawing ? selectedId : null,
        selectedSegment: drawing ? selectedSegment : null,
        hover: showSelection ? hover : null,
        connectFirstId: showSelection ? connectFirstId : null,
        draft: drawing ? draft : null,
        endpointSnap: drawing ? (draft?.snapEnd?.point ?? draft?.snapStart?.point ?? null) : null,
        gridDistance: gridEnabled ? gridSpacing : null,
        gridHover: gridEnabled ? gridHover.current : null,
        view: viewFor(element),
        showEndpoints: false,
      });
    };
    drawRef.current = draw;
    draw();
    return () => {
      if (drawRef.current === draw) {
        drawRef.current = null;
      }
    };
  }, [
    active,
    activeComponents,
    connectFirstId,
    draft,
    drawing,
    gridEnabled,
    gridSpacing,
    hover,
    selectedId,
    selectedSegment,
    showSelection,
    tool,
    viewFor,
  ]);

  /** Paint the transport marker without updating the shared store. */
  const drawMarker = useCallback(
    (progress: number) => {
      progressRef.current = progress;
      if (layer.current) {
        layer.current.dataset.previewProgress = progress.toFixed(4);
      }
      const element = markerCanvas.current;
      if (!element) {
        return;
      }
      const position = previewTarget
        ? samplePreviewMarker(
            previewTarget,
            draftState.tEasing,
            progress,
            drawing ? Number(draftState.pathTStart) : 0,
            drawing ? Number(draftState.pathTEnd) : 1,
          )
        : null;
      drawCurvePreviewMarker(element, { view: viewFor(element), position });
    },
    [
      draftState.pathTEnd,
      draftState.pathTStart,
      draftState.tEasing,
      drawing,
      previewTarget,
      viewFor,
    ],
  );

  useLayoutEffect(() => {
    drawMarkerRef.current = drawMarker;
    drawMarker(previewProgress);
    return () => {
      if (drawMarkerRef.current === drawMarker) {
        drawMarkerRef.current = null;
      }
    };
  }, [drawMarker, previewProgress]);

  // Size changes are the only reason to rebuild the observer; playback frames
  // reuse the latest draw callbacks without re-rendering this component.
  useLayoutEffect(() => {
    const element = canvas.current;
    if (!active || !element) {
      return;
    }
    const observer = new ResizeObserver(() => {
      const width = element.clientWidth;
      const height = element.clientHeight;
      setCanvasSize((current) =>
        current.width === width && current.height === height ? current : { width, height },
      );
      drawRef.current?.();
      drawMarkerRef.current?.(progressRef.current);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [active]);

  useCurvePreviewPlayback({
    active,
    previewLineOnly: draftState.previewLineOnly,
    runtime,
    onProgress: drawMarker,
  });

  // The wheel is one navigation gesture for the whole curve surface; the native
  // listener can prevent the page from scrolling.
  useEffect(() => {
    if (!gridEnabled || !drawing) {
      gridHover.current = null;
    }
  }, [drawing, gridEnabled]);

  useLayoutEffect(() => {
    if (!active) {
      return;
    }
    // Curve mode owns every wheel over the stage, including equation mode where
    // the canvas ignores pointers. The window capture runs before the stage's
    // timeline route, so the gesture never seeks or switches lines; the target
    // filter keeps wheels over the inspector and other surfaces untouched.
    const wheel = (event: WheelEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || !stage.current?.contains(target)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const element = canvas.current;
      if (!element) {
        return;
      }
      applyCurveWheelZoom(
        {
          clientX: event.clientX,
          clientY: event.clientY,
          deltaY: event.deltaY,
          deltaMode: event.deltaMode,
          bounds: element.getBoundingClientRect(),
          overToolDock: toolDockHovered.current,
        },
        zoomFreeCameraAt,
      );
    };
    window.addEventListener("wheel", wheel, { capture: true, passive: false });
    return () => window.removeEventListener("wheel", wheel, { capture: true });
  }, [active, stage]);

  /** Clear path and segment selection plus transient hover state. */
  function clearSelection(): void {
    updateCurvePreview({ selectedId: null, selectedSegment: null });
    setConnectFirstId(null);
    setActiveHandle(null);
    setHoveredHandle(null);
    setActiveBoxHandle(null);
    setHoveredBoxHandle(null);
    setHover(null);
  }

  useCurveOverlayKeyboard({
    active,
    drawing,
    selectedId,
    selectedSegment,
    connectFirstId,
    hasDraft: () =>
      draftRef.current !== null || dragCanvas.current !== null || panDrag.current !== null,
    cancelDraft: cancelGestures,
    cancelConnect: () => setConnectFirstId(null),
    clearSelection,
    close,
  });

  const selectedCurve =
    drawing && tool === "select" && selectedId
      ? (components.find((component) => component.id === selectedId) ?? null)
      : null;
  const curveTransform = useMemo(() => {
    const element = canvasElement;
    if (!selectedCurve || !element || canvasSize.width <= 0 || canvasSize.height <= 0) {
      return null;
    }
    const view = viewFor(element);
    const bounds = componentVisualBounds(selectedCurve);
    if (!bounds) {
      return null;
    }
    const topLeft = overlayToScreen(view, { x: bounds.left, y: bounds.top });
    const bottomRight = overlayToScreen(view, { x: bounds.right, y: bounds.bottom });
    const box = buildAxisAlignedTransformBox({
      left: Math.min(topLeft.x, bottomRight.x),
      top: Math.min(topLeft.y, bottomRight.y),
      right: Math.max(topLeft.x, bottomRight.x),
      bottom: Math.max(topLeft.y, bottomRight.y),
    });
    return {
      box,
      points: curveTransformPoints(selectedCurve, view, activeHandle, hoveredHandle),
    };
  }, [activeHandle, canvasElement, canvasSize, hoveredHandle, selectedCurve, viewFor]);

  if (!active || !runtime) {
    return null;
  }

  /** Convert a pointer event to chart coordinates without grid snapping. */
  const rawPointFor = (event: { clientX: number; clientY: number }): CurvePathPoint | null => {
    const element = canvas.current;
    if (!element) {
      return null;
    }
    const rect = element.getBoundingClientRect();
    return overlayToWorld(viewFor(element), {
      x: ((event.clientX - rect.left) * element.clientWidth) / rect.width,
      y: ((event.clientY - rect.top) * element.clientHeight) / rect.height,
    });
  };

  /** Convert a pointer event to an authoring point, snapped while the grid is on. */
  const editPointFor = (event: { clientX: number; clientY: number }): CurvePathPoint | null => {
    const raw = rawPointFor(event);
    if (!raw) {
      return null;
    }
    return curveEditPoint(raw, gridEnabled, gridSpacing);
  };

  /** Convert a pointer event for a new stroke, preferring nearby open endpoints. */
  const draftPointFor = (
    event: {
      clientX: number;
      clientY: number;
      shiftKey?: boolean;
    },
    snapEndpoint = true,
  ): DraftPoint | null => {
    const raw = rawPointFor(event);
    if (!raw) {
      return null;
    }
    const endpoint =
      !snapEndpoint || event.shiftKey
        ? null
        : nearestCurveEndpoint(components, raw, viewFor(canvas.current!), undefined);
    return {
      point: endpoint?.point ?? curveEditPoint(raw, gridEnabled, gridSpacing),
      endpoint,
    };
  };

  /** Publish hover state only when it changed and update the canvas cursor. */
  const updateHover = (
    next: CurveHover | null,
    handle: OverlayHandle | null,
    cursor: string,
    boxHandle: TransformBoxHandle | null = null,
  ): void => {
    setHover((current) => (sameHover(current, next) ? current : next));
    setHoveredHandle((current) => (sameHandle(current, handle) ? current : handle));
    setHoveredBoxHandle((current) => (current === boxHandle ? current : boxHandle));
    const element = canvas.current;
    if (element) {
      element.style.cursor = cursor;
    }
  };

  /** Handle one connect click: choose the first path, then merge with the second. */
  const handleConnect = (point: CurvePathPoint) => {
    const view = viewFor(canvas.current!);
    const pick = pickCurveTarget({
      components,
      selectedId: null,
      point,
      view,
      radius: CURVE_HIT_RADIUS,
    });
    const hit =
      pick.kind === "path" ? components.find((entry) => entry.id === pick.componentId) : undefined;
    if (!hit) {
      setConnectFirstId(null);
      setStatus(t("editorPanels.curvePreview.connectNeedTwo"));
      return;
    }
    if (!connectFirstId) {
      setConnectFirstId(hit.id);
      updateCurvePreview({
        selectedId: hit.id,
        selectedSegment: null,
        status: t("editorPanels.curvePreview.connectFirst"),
      });
      return;
    }
    if (connectFirstId === hit.id) {
      setConnectFirstId(null);
      setStatus(t("editorPanels.curvePreview.connectNeedTwo"));
      return;
    }
    const first = components.find((component) => component.id === connectFirstId);
    const firstEndpoints = first ? componentEndpoints(first) : null;
    const secondEndpoints = componentEndpoints(hit);
    if (!first || !firstEndpoints || !secondEndpoints) {
      setConnectFirstId(null);
      return;
    }
    const next = connectEndpoints(
      components,
      { componentId: first.id, atStart: false, point: firstEndpoints[1] },
      { componentId: hit.id, atStart: true, point: secondEndpoints[0] },
    );
    beginCurveEdit();
    updateCurvePreview({
      components: next,
      selectedId: first.id,
      selectedSegment: null,
      status: t("editorPanels.curvePreview.connected"),
    });
    setConnectFirstId(null);
    setActiveHandle(null);
  };

  /** Split the clicked segment at the pointer's progress. */
  const handleSubdivide = (point: CurvePathPoint) => {
    const element = canvas.current;
    if (!element) {
      return;
    }
    const pick = pickCurveTarget({
      components,
      selectedId: null,
      point,
      view: viewFor(element),
      radius: CURVE_HIT_RADIUS,
    });
    const component =
      pick.kind === "path" ? components.find((entry) => entry.id === pick.componentId) : undefined;
    if (pick.kind !== "path" || !component) {
      setStatus("");
      return;
    }
    const next = subdivideComponent(component, pick.segmentIndex, pick.progress);
    beginCurveEdit();
    updateCurvePreview((current) => ({
      components: current.components.map((entry) => (entry.id === next.id ? next : entry)),
      selectedId: next.id,
      selectedSegment: null,
      status: t("editorPanels.curvePreview.subdivided"),
    }));
    setActiveHandle(null);
  };

  /** Reverse the selected path's direction. */
  const reverseSelected = () => {
    const selected = components.find((component) => component.id === selectedId);
    if (!selected) {
      setStatus(t("editorPanels.curvePreview.reverseNoSelection"));
      return;
    }
    beginCurveEdit();
    updateCurvePreview((current) => ({
      components: current.components.map((component) =>
        component.id === selected.id ? reverseComponent(component) : component,
      ),
      selectedSegment: null,
      status: t("editorPanels.curvePreview.reversed"),
    }));
    setConnectFirstId(null);
    setActiveHandle(null);
  };

  /** Start a new pencil, line, polyline, or curve draft at `point`. */
  const beginDraft = (
    kind: Draft["kind"],
    point: CurvePathPoint,
    snapStart: CurvePathEndpoint | null,
  ) => {
    const next: Draft = {
      kind,
      points: kind === "line" ? [point, point] : [point],
      snapStart,
      snapEnd: null,
    };
    draftRef.current = next;
    setDraft(next);
    setConnectFirstId(null);
    setActiveHandle(null);
    setStatus("");
  };

  /** Add a clicked node to a polyline or curve draft, ignoring near-duplicates. */
  const appendDraftPoint = (
    kind: "polyline" | "curve",
    point: CurvePathPoint,
    snapEnd: CurvePathEndpoint | null,
  ) => {
    const current = draftRef.current;
    if (!current || current.kind !== kind) {
      beginDraft(kind, point, snapEnd);
      return;
    }
    const last = current.points.at(-1);
    if (last && Math.hypot(point.x - last.x, point.y - last.y) < 2) {
      const next = { ...current, snapEnd };
      draftRef.current = next;
      setDraft(next);
      return;
    }
    const next = { ...current, points: [...current.points, point], snapEnd };
    draftRef.current = next;
    setDraft(next);
  };

  /** Commit the current draft as a component when it has enough points. */
  const finishDraft = (shiftDisabled = false) => {
    const current = draftRef.current;
    draftRef.current = null;
    setDraft(null);
    if (!current) {
      return;
    }
    if (current.kind === "pencil") {
      const component = fitStroke(current.points);
      if (!component) {
        setStatus(t("editorPanels.curvePreview.pencilTooShort"));
        return;
      }
      const snapStart = shiftDisabled ? null : current.snapStart;
      const snapEnd = shiftDisabled ? null : current.snapEnd;
      const attachment = snapStart ?? snapEnd;
      const incomingAtStart = snapStart !== null;
      const state = curvePreviewState.get();
      const nextComponents =
        attachment && !component.closed
          ? attachComponentAtEndpoint(
              state.components,
              attachment,
              component,
              incomingAtStart,
              true,
            )
          : [...state.components, component];
      const attached = nextComponents.length === state.components.length;
      beginCurveEdit();
      updateCurvePreview({
        components: nextComponents,
        selectedId: attached && attachment ? attachment.componentId : component.id,
        selectedSegment: null,
        status: t(
          attached
            ? "editorPanels.curvePreview.connected"
            : "editorPanels.curvePreview.pencilCreated",
        ),
      });
      return;
    }
    const name = t(
      current.kind === "line"
        ? "editorPanels.curvePreview.linePath"
        : current.kind === "polyline"
          ? "editorPanels.curvePreview.polylinePath"
          : "editorPanels.curvePreview.curvePath",
    );
    const component = componentFromNodes(name, current.points, {
      smooth: current.kind === "curve",
    });
    if (!component) {
      setStatus(t("editorPanels.curvePreview.pathTooShort"));
      return;
    }
    const snapStart = shiftDisabled ? null : current.snapStart;
    const snapEnd = shiftDisabled ? null : current.snapEnd;
    const attachment = snapStart ?? snapEnd;
    const incomingAtStart = snapStart !== null;
    const state = curvePreviewState.get();
    const nextComponents =
      attachment && !component.closed
        ? attachComponentAtEndpoint(
            state.components,
            attachment,
            component,
            incomingAtStart,
            current.kind === "curve",
          )
        : [...state.components, component];
    const attached = nextComponents.length === state.components.length;
    beginCurveEdit();
    updateCurvePreview({
      components: nextComponents,
      selectedId: attached && attachment ? attachment.componentId : component.id,
      selectedSegment: null,
      status: t(
        attached ? "editorPanels.curvePreview.connected" : "editorPanels.curvePreview.pathCreated",
        attached ? undefined : { name },
      ),
    });
  };

  /** Start dragging the canvas from anywhere the tool does not claim the press. */
  const beginPan = (event: ReactPointerEvent<HTMLCanvasElement>, deselectOnClick: boolean) => {
    const current = freeCameraState.get();
    panDrag.current = {
      startX: event.clientX,
      startY: event.clientY,
      panX: current.panX,
      panY: current.panY,
      moved: false,
      deselectOnClick,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best-effort; synthetic test events have no active pointer.
    }
  };

  /** Route right/middle presses to panning and left presses to the active tool. */
  const onCanvasPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.button === 2) {
      event.preventDefault();
      beginPan(event, false);
      return;
    }
    if (event.button === 1) {
      event.preventDefault();
      beginPan(event, false);
      return;
    }
    if (event.button !== 0) {
      return;
    }
    const raw = rawPointFor(event);
    if (!raw) {
      return;
    }
    if (!drawing) {
      beginPan(event, false);
      return;
    }
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best-effort; synthetic test events have no active pointer.
    }
    const element = event.currentTarget;
    const view = viewFor(element);

    if (tool === "pencil" || tool === "line") {
      const authored = draftPointFor(event);
      if (authored) {
        beginDraft(tool, authored.point, authored.endpoint);
      }
      return;
    }
    if (tool === "polyline" || tool === "curve") {
      const authored = draftPointFor(event);
      if (authored) {
        appendDraftPoint(tool, authored.point, authored.endpoint);
      }
      return;
    }
    if (tool === "connect") {
      handleConnect(raw);
      return;
    }
    if (tool === "subdivide") {
      handleSubdivide(raw);
      return;
    }

    const pick = pickCurveTarget({ components, selectedId, point: raw, view });
    if (pick.kind === "rotate" && selectedId) {
      const selected = components.find((component) => component.id === selectedId);
      const rotation = selected ? rotationGeometry(selected, view) : null;
      if (rotation) {
        setActiveHandle(null);
        setHoveredHandle(null);
        setRotationActive(true);
        setActiveBoxHandle(null);
        setHoveredBoxHandle(null);
        dragCanvas.current = {
          kind: "rotate",
          componentId: selectedId,
          center: rotation.center,
          lastAngle: Math.atan2(raw.y - rotation.center.y, raw.x - rotation.center.x),
        };
        return;
      }
    }
    if (pick.kind === "handle" && selectedId) {
      setActiveHandle(pick.handle);
      setHoveredHandle(pick.handle);
      setRotationActive(false);
      setActiveBoxHandle(null);
      setHoveredBoxHandle(null);
      dragCanvas.current = {
        kind: "handle",
        componentId: selectedId,
        handle: pick.handle,
      };
      return;
    }
    if (pick.kind === "resize" && selectedId) {
      const selected = components.find((component) => component.id === selectedId);
      const bounds = selected ? componentVisualBounds(selected) : null;
      if (selected && bounds) {
        setActiveHandle(null);
        setHoveredHandle(null);
        setRotationActive(false);
        setActiveBoxHandle(pick.handle);
        setHoveredBoxHandle(pick.handle);
        dragCanvas.current = {
          kind: "resize",
          componentId: selectedId,
          boxHandle: pick.handle,
          originComponent: selected,
          originBounds: bounds,
          startPoint: raw,
        };
        return;
      }
    }
    if (pick.kind === "frame" && selectedId) {
      setActiveBoxHandle(null);
      setHoveredBoxHandle(null);
      setRotationActive(false);
      dragCanvas.current = {
        kind: "component",
        componentId: selectedId,
        last: editPointFor(event) ?? raw,
      };
      return;
    }
    if (pick.kind === "path") {
      setActiveHandle(null);
      setHoveredHandle(null);
      setRotationActive(false);
      setActiveBoxHandle(null);
      setHoveredBoxHandle(null);
      if (pick.componentId !== selectedId) {
        updateCurvePreview({
          selectedId: pick.componentId,
          selectedSegment: null,
        });
        return;
      }
      updateCurvePreview({
        selectedId: pick.componentId,
        selectedSegment: {
          componentId: pick.componentId,
          segmentIndex: pick.segmentIndex,
        },
      });
      return;
    }
    beginPan(event, true);
  };

  /** Update a pan, draft, drag, or hover from the pointer's new position. */
  const onCanvasPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const pan = panDrag.current;
    if (pan) {
      const dx = event.clientX - pan.startX;
      const dy = event.clientY - pan.startY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
        pan.moved = true;
      }
      setFreeCameraView(freeCameraState.get().zoom, pan.panX + dx, pan.panY + dy);
      return;
    }
    const point = rawPointFor(event);
    if (!point) {
      return;
    }
    if (gridEnabled) {
      gridHover.current = point;
      drawRef.current?.();
    }
    if (!drawing) {
      return;
    }
    const currentDraft = draftRef.current;
    if (currentDraft) {
      if (currentDraft.kind === "line") {
        const authored = draftPointFor(event);
        const end = authored?.point ?? point;
        const next = {
          ...currentDraft,
          points: [currentDraft.points[0], end],
          snapEnd: authored?.endpoint ?? null,
        };
        draftRef.current = next;
        setDraft(next);
        return;
      }
      if (currentDraft.kind === "polyline" || currentDraft.kind === "curve") {
        return;
      }
      const last = currentDraft.points.at(-1);
      const authored = draftPointFor(event, false);
      if (!authored) {
        return;
      }
      // Freehand sampling is coarser than the pointer rate; the stroke is
      // simplified afterwards and smaller samples keep undo snapshots light.
      if (
        last &&
        Math.hypot(authored.point.x - last.x, authored.point.y - last.y) < 4 &&
        !authored.endpoint
      ) {
        return;
      }
      const next = {
        ...currentDraft,
        points: [...currentDraft.points, authored.point],
        snapEnd: authored.endpoint,
      };
      draftRef.current = next;
      setDraft(next);
      return;
    }
    const drag = dragCanvas.current;
    if (!drag) {
      const element = event.currentTarget;
      const pick = pickCurveTarget({
        components,
        selectedId,
        point,
        view: viewFor(element),
      });
      if (pick.kind === "handle") {
        updateHover(
          selectedId ? { componentId: selectedId, segmentIndex: pick.handle.segmentIndex } : null,
          pick.handle,
          "pointer",
        );
      } else if (pick.kind === "rotate") {
        updateHover(
          selectedId ? { componentId: selectedId, segmentIndex: null } : null,
          null,
          "grab",
        );
      } else if (pick.kind === "frame") {
        updateHover(
          selectedId ? { componentId: selectedId, segmentIndex: null } : null,
          null,
          "move",
        );
      } else if (pick.kind === "resize") {
        updateHover(
          selectedId ? { componentId: selectedId, segmentIndex: null } : null,
          null,
          cursorForTransformResizeHandle(pick.handle, 0),
          pick.handle,
        );
      } else if (pick.kind === "path") {
        updateHover(
          {
            componentId: pick.componentId,
            segmentIndex: pick.componentId === selectedId ? pick.segmentIndex : null,
          },
          null,
          "pointer",
        );
      } else {
        updateHover(null, null, tool === "select" ? "default" : "crosshair");
      }
      return;
    }
    if (
      drag.kind === "resize" &&
      drag.boxHandle &&
      drag.originComponent &&
      drag.originBounds &&
      drag.startPoint
    ) {
      if (!drag.tracked) {
        drag.tracked = true;
        beginCurveEdit();
      }
      const resized = resizeComponent(
        drag.originComponent,
        drag.boxHandle,
        drag.originBounds,
        drag.startPoint,
        point,
        { shift: event.shiftKey, alt: event.altKey },
      );
      updateCurvePreview((current) => ({
        components: current.components.map((component) =>
          component.id === drag.componentId ? resized : component,
        ),
      }));
      return;
    }
    if (drag.kind === "handle" && drag.handle) {
      const target = editPointFor(event) ?? point;
      if (!drag.tracked) {
        drag.tracked = true;
        beginCurveEdit();
      }
      updateCurvePreview((current) => ({
        components: current.components.map((component) =>
          component.id === drag.componentId
            ? moveHandle(component, drag.handle!, target)
            : component,
        ),
      }));
      return;
    }
    if (drag.kind === "rotate" && drag.center) {
      const angle = Math.atan2(point.y - drag.center.y, point.x - drag.center.x);
      if (drag.lastAngle === undefined) {
        drag.lastAngle = angle;
        return;
      }
      const delta = shortestAngleDeltaRadians(angle - drag.lastAngle);
      drag.lastAngle = angle;
      if (Math.abs(delta) < 0.00001) {
        return;
      }
      if (!drag.tracked) {
        drag.tracked = true;
        beginCurveEdit();
      }
      updateCurvePreview((current) => ({
        components: current.components.map((component) =>
          component.id === drag.componentId
            ? rotateComponent(component, drag.center!, delta)
            : component,
        ),
      }));
      return;
    }
    const target = editPointFor(event) ?? point;
    if (!drag.last) {
      drag.last = target;
      return;
    }
    const delta = { x: target.x - drag.last.x, y: target.y - drag.last.y };
    drag.last = target;
    if (!drag.tracked) {
      drag.tracked = true;
      beginCurveEdit();
    }
    updateCurvePreview((current) => ({
      components: current.components.map((component) =>
        component.id === drag.componentId ? translateComponent(component, delta) : component,
      ),
    }));
  };

  /** Finish a pan, commit a single-gesture draft, or release the active drag. */
  const onCanvasPointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const pan = panDrag.current;
    if (pan) {
      panDrag.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        endingPointerId.current = event.pointerId;
        event.currentTarget.releasePointerCapture(event.pointerId);
        queueMicrotask(() => {
          if (endingPointerId.current === event.pointerId) {
            endingPointerId.current = null;
          }
        });
      }
      if (!pan.moved && pan.deselectOnClick) {
        clearSelection();
      }
      return;
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      endingPointerId.current = event.pointerId;
      event.currentTarget.releasePointerCapture(event.pointerId);
      queueMicrotask(() => {
        if (endingPointerId.current === event.pointerId) {
          endingPointerId.current = null;
        }
      });
    }
    const current = draftRef.current;
    if (current && current.kind !== "polyline" && current.kind !== "curve") {
      const authored = draftPointFor(event);
      if (authored) {
        const lastIndex = current.points.length - 1;
        const next = {
          ...current,
          points: [...current.points.slice(0, lastIndex), authored.point],
          snapEnd: authored.endpoint,
        };
        draftRef.current = next;
        setDraft(next);
      }
      finishDraft(event.shiftKey);
      setActiveBoxHandle(null);
      setHoveredBoxHandle(null);
      return;
    }
    dragCanvas.current = null;
    setActiveHandle(null);
    setHoveredHandle(null);
    setRotationActive(false);
    setActiveBoxHandle(null);
    setHoveredBoxHandle(null);
  };

  /** Cancel a draft or transform without committing a partial pointer gesture. */
  const onCanvasPointerCancel = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    cancelGestures();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  /** Treat lost pointer capture like an explicit cancel unless the gesture is already gone. */
  const onCanvasLostPointerCapture = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (endingPointerId.current === event.pointerId) {
      endingPointerId.current = null;
      return;
    }
    if (dragCanvas.current || panDrag.current || draftRef.current) {
      onCanvasPointerCancel(event);
    }
  };

  /** Commit a polyline or curve draft on double-click. */
  const onCanvasDoubleClick = (event: ReactMouseEvent<HTMLCanvasElement>) => {
    if (finishesOnDoubleClick(draftRef.current)) {
      finishDraft(event.shiftKey);
    }
  };

  /** Clear hover and grid guides when the pointer leaves and no gesture is active. */
  const onCanvasPointerLeave = () => {
    if (dragCanvas.current || panDrag.current || draftRef.current) {
      return;
    }
    const hadGridHover = gridHover.current !== null;
    gridHover.current = null;
    setHover(null);
    setHoveredHandle(null);
    setHoveredBoxHandle(null);
    setRotationActive(false);
    const element = canvas.current;
    if (element) {
      element.style.cursor = "default";
    }
    if (hadGridHover) {
      drawRef.current?.();
    }
  };

  /** Switch tools and discard any draft, connector, or hover from the old tool. */
  const changeTool = (next: CurveTool) => {
    setTool(next);
    cancelGestures();
    const element = canvas.current;
    if (element) {
      element.style.cursor = "";
    }
    updateCurvePreview({ selectedSegment: null, status: "" });
  };

  return (
    <div
      ref={layer}
      className="curve-preview-layer"
      role="region"
      aria-label={t("editorPanels.curvePreview.title")}
      data-components={activeComponents.length}
      data-draw-components={components.length}
      data-equation-components={draftState.equation.component ? "1" : "0"}
      data-selected={drawing ? (selectedId ?? "") : ""}
      data-selected-segment={
        drawing && selectedSegment
          ? `${selectedSegment.componentId}:${selectedSegment.segmentIndex}`
          : ""
      }
      data-tool={tool}
      data-mode={editMode}
      data-grid={gridEnabled ? String(gridSpacing) : ""}
      data-hover={
        hover ? `${hover.componentId}:${hover.segmentIndex === null ? "" : hover.segmentIndex}` : ""
      }
      data-zoom={camera.zoom.toFixed(2)}
      data-pan={`${Math.round(camera.panX)},${Math.round(camera.panY)}`}
      data-frame="true"
      data-selection-box={drawing && tool === "select" && selectedId ? "true" : "false"}
      data-preview-progress={previewProgress.toFixed(4)}
      data-connect-first={connectFirstId ?? ""}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <canvas
        ref={setCanvasRef}
        className="curve-preview-edit-canvas"
        role="region"
        aria-label={t("editorPanels.curvePreview.authoring.title")}
        onPointerDown={onCanvasPointerDown}
        onPointerMove={onCanvasPointerMove}
        onPointerUp={onCanvasPointerUp}
        onPointerCancel={onCanvasPointerCancel}
        onLostPointerCapture={onCanvasLostPointerCapture}
        onPointerLeave={onCanvasPointerLeave}
        onDoubleClick={onCanvasDoubleClick}
      />
      <canvas ref={markerCanvas} className="curve-preview-marker-canvas" aria-hidden="true" />
      {curveTransform && (
        <EditorTransformGizmo
          width={canvasSize.width}
          height={canvasSize.height}
          box={curveTransform.box}
          points={curveTransform.points}
          rotationActive={rotationActive}
          activeBoxHandle={activeBoxHandle}
          hoveredBoxHandle={hoveredBoxHandle}
          showResizeHandles
          showCenter
          showRotation
          moveHit="none"
          interactive={false}
          resizeRotation={0}
        />
      )}
      {drawing && (
        <CurveToolDock
          tool={tool}
          position={position}
          onToolChange={changeTool}
          onDragPointerDown={beginToolDockDrag}
          onHoverChange={(hovered) => {
            toolDockHovered.current = hovered;
          }}
          onReverse={reverseSelected}
        />
      )}
    </div>
  );
}
