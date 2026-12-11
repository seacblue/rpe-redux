/**
 * The script flow: one canvas over a program, its pointer state, and the Step work window that opens over it.
 *
 * Rendering lives in scriptFlowNodes, the editors in scriptNodeEditors, the pure transitions in
 * scriptEditorOperations, and the shapes they exchange in scriptEditorTypes. What stays here is the
 * state those parts read: the canvas transform, the drag in flight, and the open selection.
 */
/* eslint-disable max-lines, react-hooks/refs, react-hooks/immutability */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import {
  canEditScriptSteps,
  memberExpression,
} from "../../../../../core/extensions/scriptBlocks.ts";
import { compileEditorSteps } from "../../../../../core/extensions/editorProgram.ts";
import { type ChartObjectId } from "../../../../../core/global/chart/identity.ts";

import {
  analyzeStepScopes,
  type ExtensionScriptStep,
} from "../../../../../core/extensions/steps.ts";
import { publishFlowInteraction } from "./flowInteractionEvents.ts";

import {
  clientRectToCanvasPoint,
  EMBEDDED_EDITOR_CONNECTOR_BEND,
  SCRIPT_FLOATING_WINDOW_GAP,
  fitFlowContentToViewport,
  editorConnectorPath,
  interpolateCanvasTransform,
  insertStepAtTarget,
  isStepSurfacePointerTarget,
  insertionTargetsForStep,
  normalizeCanvasWheelDelta,
  positionEditorOnCanvas,
  SCRIPT_FLOW_SCALE_MAX,
  SCRIPT_FLOW_SCALE_MIN,
  zoomCanvasTransformAtPoint,
  type EmbeddedEditorPosition,
  type CanvasTransform,
  type InsertionTarget,
  type ClientRectLike,
} from "./scriptEditorModel.ts";
import type { CurrentStepEditor } from "./scriptEditorTypes.ts";

import {
  stepAtPath,
  pathKey,
  findPathByStepId,
  listKeyForStep,
  listAtPath,
  moveStepsBetweenLists,
  replaceStepAtPath,
  removeStepAtPath,
} from "./scriptEditorOperations.tsx";
import { forEachSourceIsInvalid } from "./scriptFlowNodes.tsx";
import { connectorAnchor } from "./scriptFlowBlocks.tsx";
import { nativeDropTargetAtPoint, stepRootElements } from "./scriptDragModel.ts";
import { ScriptWorkbenchCanvas } from "./ScriptWorkbenchCanvas.tsx";

import type {
  ActiveExpressionEditor,
  BlockLayout,
  DragGhostPosition,
  DropTarget,
  ExpressionPath,
  NativeDropTarget,
  StepPath,
} from "./scriptEditorTypes.ts";
// Developer comparison switch: set false to compare the compact line-only preview.
const ENABLE_SCRIPT_DRAG_GHOST = true;

const FLOW_ZOOM_WHEEL_SENSITIVITY = 0.001;
const FLOW_ZOOM_RESPONSE = 0.018;
const FLOW_ZOOM_MAX_FRAME_DELTA = 64;
const CONNECTOR_SETTLE_FRAMES = 4;
const CONNECTOR_ENTER_FRAMES = 24;

/** Keep text editing native while the canvas owns step-level keyboard commands. */
function isScriptTextEntryTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.matches("input, textarea, select") || target.isContentEditable)
  );
}

/** Return the session key used by one branch's independent fold state. */
function branchCollapseKey(stepId: string, branch: "then" | "else"): string {
  return `${stepId}:${branch}`;
}

/** Read every visible step anchor except the selected step as a placement obstacle. */
function readEditorObstacleRects(
  surface: HTMLElement,
  selectedNode: HTMLElement,
): ClientRectLike[] {
  const selectedAnchor = connectorAnchor(selectedNode);
  const anchors = new Set<HTMLElement>();
  return [...stepRootElements(surface).values()]
    .map((element) => connectorAnchor(element))
    .filter((anchor) => anchor !== selectedAnchor && !anchors.has(anchor))
    .map((anchor) => {
      anchors.add(anchor);
      const rect = anchor.getBoundingClientRect();
      return {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      };
    });
}

/** Paint the current world transform without scheduling a React tree update. */
function paintCanvasTransform(surface: HTMLElement | null, transform: CanvasTransform): void {
  if (!surface) {
    return;
  }
  surface.style.transform = `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`;
}

/** Preserve the pointer's relative position when a rendered element becomes a canvas child. */
function pointerOffsetInLayout(
  pointer: number,
  edge: number,
  renderedSize: number,
  layoutSize: number,
): number {
  if (renderedSize <= 0 || layoutSize <= 0) {
    return 0;
  }
  return ((pointer - edge) / renderedSize) * layoutSize;
}

/** Renders the product-owned flow graph and its canvas-embedded node editor. */
export function ScriptBlockEditor({
  steps,
  language: unusedLanguage,
  readOnly = false,
  validObjectIds,
  onChange,
  actionHost,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
}: {
  readonly steps: readonly ExtensionScriptStep[];
  readonly language: string;
  readonly readOnly?: boolean;
  readonly validObjectIds?: ReadonlySet<ChartObjectId>;
  readonly onChange?: (steps: readonly ExtensionScriptStep[]) => void;
  readonly actionHost?: HTMLElement | null;
  readonly canUndo?: boolean;
  readonly canRedo?: boolean;
  readonly onUndo?: () => void;
  readonly onRedo?: () => void;
}) {
  void unusedLanguage;
  // Preserve the caller's step objects while a pointer gesture is active. The
  // drag model assigns stable session ids by object identity; normalizing a
  // semantic action here would replace its wrapper during render and make the
  // source path disappear between pointerdown and pointerup.
  const normalizedSteps = steps;
  const [currentStepEditor, setCurrentStepEditor] = useState<CurrentStepEditor | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [canvasTransform, setCanvasTransform] = useState<CanvasTransform>({
    x: 0,
    y: 0,
    scale: 1,
  });
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragGhostStep, setDragGhostStep] = useState<ExtensionScriptStep | null>(null);
  const [dragGhostWidth, setDragGhostWidth] = useState<number | null>(null);
  const [dragGhostHeight, setDragGhostHeight] = useState<number | null>(null);
  const [dragGhostSource, setDragGhostSource] = useState<HTMLElement | null>(null);
  const [dragGhostPosition, setDragGhostPosition] = useState<DragGhostPosition | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const [collapsedScopeIds, setCollapsedScopeIds] = useState<ReadonlySet<string>>(() => new Set());
  const [collapsedBranchIds, setCollapsedBranchIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [editorPosition, setEditorPosition] = useState<EmbeddedEditorPosition | null>(null);
  const [editorDragging, setEditorDragging] = useState(false);
  const [editorClosing, setEditorClosing] = useState(false);
  const [activeExpressionEditor, setActiveExpressionEditor] =
    useState<ActiveExpressionEditor | null>(null);
  const [connectorPath, setConnectorPath] = useState<string | null>(null);
  const [pickedTarget, setInsertionTarget] = useState<{
    path: StepPath;
    branch: InsertionTarget["branch"];
    index: number;
    steps: typeof steps;
  } | null>(null);
  const stepIdRegistry = useMemo(() => new WeakMap<object, string>(), []);
  const nextStepId = useMemo(() => ({ value: 0 }), []);
  const panRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const suppressClickId = useRef<string | null>(null);
  const suppressPaletteClickRef = useRef(false);
  const blockGesture = useRef<{
    kind: "move" | "insert";
    pointerId: number;
    nodeId: string;
    step?: ExtensionScriptStep;
    startX: number;
    startY: number;
    dragging: boolean;
    sourcePath: StepPath;
    selectedIds: ReadonlySet<string>;
    ghostWidth: number;
    ghostHeight: number;
    ghostOffsetX: number;
    ghostOffsetY: number;
    captureTarget: HTMLElement;
  } | null>(null);
  const flowViewportRef = useRef<HTMLDivElement | null>(null);
  const flowSurfaceRef = useRef<HTMLDivElement | null>(null);
  const dragOriginStepsRef = useRef<readonly ExtensionScriptStep[] | null>(null);
  const dropTargetRef = useRef<NativeDropTarget | null>(null);
  const dragPointerRef = useRef({ x: 0, y: 0 });
  const dragGhostFrameRef = useRef<number | null>(null);
  const dragLayoutSnapshotRef = useRef<Map<string, { left: number; top: number }> | null>(null);
  const dragFlipElementsRef = useRef<HTMLElement[]>([]);
  const nativePointerMoveRef = useRef<(event: PointerEvent) => void>(() => undefined);
  const nativePointerUpRef = useRef<(event: PointerEvent) => void>(() => undefined);
  const nativePointerCancelRef = useRef<(event: PointerEvent) => void>(() => undefined);
  const canvasTransformRef = useRef(canvasTransform);
  const canvasZoomTargetRef = useRef(canvasTransform);
  const canvasZoomFrameRef = useRef<number | null>(null);
  const canvasZoomLastFrameTimeRef = useRef<number | null>(null);
  const initialCanvasFittedRef = useRef(false);
  useLayoutEffect(() => {
    // Reapply the latest ref value after unrelated React renders. This keeps a
    // stale render snapshot from snapping the surface back during a gesture.
    paintCanvasTransform(flowSurfaceRef.current, canvasTransformRef.current);
  }, [canvasTransform]);
  const clearDragFlip = useCallback(() => {
    for (const element of dragFlipElementsRef.current) {
      element.classList.remove("is-drag-flip-initial", "is-drag-flip-settling");
      element.style.removeProperty("--redux-script-drag-flip-x");
      element.style.removeProperty("--redux-script-drag-flip-y");
    }
    dragFlipElementsRef.current = [];
  }, []);
  const releasePointerCapture = (gesture: NonNullable<typeof blockGesture.current>) => {
    if (gesture.captureTarget.hasPointerCapture(gesture.pointerId)) {
      gesture.captureTarget.releasePointerCapture(gesture.pointerId);
    }
  };
  useLayoutEffect(() => {
    if (initialCanvasFittedRef.current) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      const viewport = flowViewportRef.current;
      const surface = flowSurfaceRef.current;
      if (!viewport || !surface) {
        return;
      }
      const contentRects = [...stepRootElements(surface).values()]
        .map((element) => element.getBoundingClientRect())
        .filter((rect) => rect.width > 0 && rect.height > 0);
      if (contentRects.length === 0) {
        initialCanvasFittedRef.current = true;
        return;
      }
      const content = contentRects.reduce(
        (bounds, rect) => ({
          left: Math.min(bounds.left, rect.left),
          top: Math.min(bounds.top, rect.top),
          right: Math.max(bounds.right, rect.right),
          bottom: Math.max(bounds.bottom, rect.bottom),
        }),
        {
          left: Number.POSITIVE_INFINITY,
          top: Number.POSITIVE_INFINITY,
          right: Number.NEGATIVE_INFINITY,
          bottom: Number.NEGATIVE_INFINITY,
        },
      );
      const viewportRect = viewport.getBoundingClientRect();
      const surfaceRect = surface.getBoundingClientRect();
      const nextTransform = fitFlowContentToViewport(
        viewportRect,
        surfaceRect,
        {
          left: content.left,
          top: content.top,
          width: content.right - content.left,
          height: content.bottom - content.top,
        },
        canvasTransformRef.current,
      );
      initialCanvasFittedRef.current = true;
      canvasTransformRef.current = nextTransform;
      canvasZoomTargetRef.current = nextTransform;
      setCanvasTransform(nextTransform);
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);
  useEffect(() => {
    return () => {
      if (canvasZoomFrameRef.current !== null) {
        window.cancelAnimationFrame(canvasZoomFrameRef.current);
      }
      canvasZoomFrameRef.current = null;
      canvasZoomLastFrameTimeRef.current = null;
    };
  }, []);
  const captureDragLayout = useCallback(() => {
    const surface = flowSurfaceRef.current;
    if (!surface) {
      return;
    }
    const positions = new Map<string, { left: number; top: number }>();
    for (const [stepId, element] of stepRootElements(surface)) {
      const rect = element.getBoundingClientRect();
      positions.set(stepId, { left: rect.left, top: rect.top });
    }
    dragLayoutSnapshotRef.current = positions;
  }, []);
  useLayoutEffect(() => {
    const snapshot = dragLayoutSnapshotRef.current;
    dragLayoutSnapshotRef.current = null;
    if (!snapshot || draggingId === null) {
      return;
    }
    const surface = flowSurfaceRef.current;
    if (!surface) {
      return;
    }
    clearDragFlip();
    const movedElements: HTMLElement[] = [];
    for (const [stepId, element] of stepRootElements(surface)) {
      const previous = snapshot.get(stepId);
      if (!previous) {
        continue;
      }
      const next = element.getBoundingClientRect();
      const offsetX = previous.left - next.left;
      const offsetY = previous.top - next.top;
      if (Math.abs(offsetX) < 0.5 && Math.abs(offsetY) < 0.5) {
        continue;
      }
      element.style.setProperty("--redux-script-drag-flip-x", `${offsetX}px`);
      element.style.setProperty("--redux-script-drag-flip-y", `${offsetY}px`);
      element.classList.add("is-drag-flip-initial");
      movedElements.push(element);
    }
    if (movedElements.length === 0) {
      return;
    }
    dragFlipElementsRef.current = movedElements;
    void surface.offsetHeight;
    for (const element of movedElements) {
      element.classList.remove("is-drag-flip-initial");
      element.classList.add("is-drag-flip-settling");
    }
  }, [clearDragFlip, draggingId, dropTarget]);
  useEffect(() => {
    const cancelPointerGesture = () => {
      if (blockGesture.current) {
        releasePointerCapture(blockGesture.current);
      }
      blockGesture.current = null;
      suppressClickId.current = null;
      dragOriginStepsRef.current = null;
      dropTargetRef.current = null;
      setDragGhostStep(null);
      setDragGhostWidth(null);
      setDragGhostHeight(null);
      setDragGhostSource(null);
      setDragGhostPosition(null);
      setDropTarget(null);
      setDraggingId(null);
      dragLayoutSnapshotRef.current = null;
      clearDragFlip();
      if (dragGhostFrameRef.current !== null) {
        window.cancelAnimationFrame(dragGhostFrameRef.current);
        dragGhostFrameRef.current = null;
      }
    };
    window.addEventListener("blur", cancelPointerGesture);
    return () => window.removeEventListener("blur", cancelPointerGesture);
  }, [clearDragFlip]);
  const idForStep = (step: ExtensionScriptStep): string => {
    const objectStep = step as object;
    const existing = stepIdRegistry.get(objectStep);
    if (existing) {
      return existing;
    }
    const id = `script-step-${nextStepId.value++}`;
    stepIdRegistry.set(objectStep, id);
    return id;
  };
  const workingSteps = normalizedSteps;
  const existingPath = currentStepEditor?.stepPath ?? null;
  const currentStep = existingPath ? stepAtPath(workingSteps, existingPath) : undefined;
  const activeTargets = existingPath
    ? insertionTargetsForStep(workingSteps, existingPath, idForStep)
    : [];
  const picked = pickedTarget?.steps === steps ? pickedTarget : null;
  const insertionTarget: InsertionTarget = picked
    ? {
        listOwner: picked.path.length ? idForStep(stepAtPath(steps, picked.path)!) : null,
        branch: picked.branch,
        index: picked.index,
      }
    : (activeTargets[0] ?? { listOwner: null, branch: "root", index: steps.length });
  const dragPreviewSteps = (() => {
    const gesture = blockGesture.current;
    const target = dropTargetRef.current;
    const dragBaseSteps = dragOriginStepsRef.current;
    if (!draggingId || !gesture?.dragging || gesture.kind !== "move" || !target || !dragBaseSteps) {
      return workingSteps;
    }
    const sourcePath =
      findPathByStepId(dragBaseSteps, gesture.nodeId, idForStep) ?? gesture.sourcePath;
    const selectedPaths = [...gesture.selectedIds]
      .map((id) => findPathByStepId(dragBaseSteps, id, idForStep))
      .filter((path): path is StepPath => Boolean(path));
    return moveStepsBetweenLists(
      dragBaseSteps,
      sourcePath,
      target.pathPrefix,
      target.branch,
      target.index,
      selectedPaths.length > 0 ? selectedPaths : [sourcePath],
    );
  })();
  const renderedSteps = dragPreviewSteps;
  const scopeInfo = useMemo(() => analyzeStepScopes(workingSteps), [workingSteps]);
  const compilerResult = useMemo(() => {
    try {
      return compileEditorSteps(workingSteps);
    } catch {
      // Incomplete draft slots remain available until the slot is complete.
      return null;
    }
  }, [workingSteps]);
  const compilerInvalidIds = new Set(
    compilerResult
      ? [...compilerResult.statements.entries()]
          .filter(([, record]) => record.state !== "valid")
          .map(([step]) => idForStep(step))
      : [],
  );
  const scopeInvalidIds =
    compilerResult?.canExecute === true
      ? compilerInvalidIds
      : new Set(
          [...scopeInfo.entries()]
            .filter(([, info]) => info.issues.length > 0)
            .map(([step]) => idForStep(step)),
        );
  const scopeTargetInvalidIds = compilerResult
    ? new Set(
        [...compilerResult.statements.entries()]
          .filter(([, record]) => record.diagnostics.some((item) => item.node.includes("target")))
          .map(([step]) => idForStep(step)),
      )
    : new Set(
        [...scopeInfo.entries()]
          .filter(([, info]) => info.issues.some((issue) => issue.location === "target"))
          .map(([step]) => idForStep(step)),
      );
  const scopeExpressionInvalidIds = compilerResult
    ? new Set(
        [...compilerResult.statements.entries()]
          .filter(([, record]) => record.diagnostics.some((item) => !item.node.includes("target")))
          .map(([step]) => idForStep(step)),
      )
    : new Set(
        [...scopeInfo.entries()]
          .filter(([, info]) => info.issues.some((issue) => issue.location === "expression"))
          .map(([step]) => idForStep(step)),
      );
  const expressionTypeInvalidIds = compilerResult
    ? new Set(
        [...compilerResult.statements.entries()]
          .filter(
            ([step, record]) =>
              step.op === "forEach" &&
              record.diagnostics.some((item) => item.code === "type.expectedArray"),
          )
          .map(([step]) => idForStep(step)),
      )
    : new Set(
        [...scopeInfo.entries()]
          .filter(([step, info]) => step.op === "forEach" && forEachSourceIsInvalid(step, info))
          .map(([step]) => idForStep(step)),
      );
  const editorVisible = Boolean(currentStep);
  const editorPositionReady = editorPosition !== null;
  const editorDetached = editorPosition?.detached ?? false;
  useEffect(() => {
    if (!editorVisible) {
      const frame = window.requestAnimationFrame(() => {
        setEditorPosition(null);
        setConnectorPath(null);
      });
      return () => window.cancelAnimationFrame(frame);
    }
    if (editorDetached || editorDragging) {
      return;
    }
    let frame = 0;
    const positionCard = () => {
      const surface = flowSurfaceRef.current;
      if (!surface) {
        frame = window.requestAnimationFrame(positionCard);
        return;
      }
      const node = activeId
        ? surface.querySelector<HTMLElement>(
            `[data-script-step-id="${activeId}"], [data-script-editor-anchor-id="${activeId}"]`,
          )
        : null;
      if (!node) {
        frame = window.requestAnimationFrame(positionCard);
        return;
      }
      const obstacleRects = readEditorObstacleRects(surface, node);
      const surfaceRect = surface.getBoundingClientRect();
      const nodeRect = connectorAnchor(node).getBoundingClientRect();
      const card = surface.querySelector<HTMLElement>("[data-editor-card='true']");
      const scale = Math.min(
        SCRIPT_FLOW_SCALE_MAX,
        Math.max(SCRIPT_FLOW_SCALE_MIN, canvasTransformRef.current.scale),
      );
      const preferred = {
        ...clientRectToCanvasPoint(
          {
            left: nodeRect.right + SCRIPT_FLOATING_WINDOW_GAP * scale,
            top: nodeRect.top,
            width: 0,
            height: 0,
          },
          surfaceRect,
          scale,
        ),
        detached: false,
      } satisfies EmbeddedEditorPosition;
      const nextPosition = card
        ? positionEditorOnCanvas(
            preferred,
            nodeRect,
            surfaceRect,
            card.offsetWidth,
            scale,
            card.offsetHeight,
            obstacleRects,
          )
        : preferred;
      setEditorPosition((current) =>
        current &&
        !current.detached &&
        Math.abs(current.x - nextPosition.x) < 0.5 &&
        Math.abs(current.y - nextPosition.y) < 0.5
          ? current
          : nextPosition,
      );
    };
    frame = window.requestAnimationFrame(positionCard);
    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, [actionHost, activeId, editorDetached, editorDragging, editorPositionReady, editorVisible]);
  useEffect(() => {
    if (!editorPositionReady || !editorVisible) {
      const frame = window.requestAnimationFrame(() => setConnectorPath(null));
      return () => window.cancelAnimationFrame(frame);
    }
    let frame = 0;
    let framesRemaining = CONNECTOR_SETTLE_FRAMES;
    let enterFramesRemaining = CONNECTOR_ENTER_FRAMES;
    let lastGeometryKey: string | null = null;
    const updateConnector = () => {
      const surface = flowSurfaceRef.current;
      const card = surface?.querySelector<HTMLElement>("[data-editor-card='true']");
      const node = activeId
        ? surface?.querySelector<HTMLElement>(
            `[data-script-step-id="${activeId}"], [data-script-editor-anchor-id="${activeId}"]`,
          )
        : null;
      if (!surface || !card || !node) {
        setConnectorPath((current) => (current === null ? current : null));
        if (editorVisible) {
          frame = window.requestAnimationFrame(updateConnector);
        }
        return;
      }
      const surfaceRect = surface.getBoundingClientRect();
      const nodeRect = connectorAnchor(node).getBoundingClientRect();
      const cardRect = card.getBoundingClientRect();
      const renderedScale =
        surface.offsetWidth > 0
          ? surfaceRect.width / surface.offsetWidth
          : canvasTransformRef.current.scale;
      const start = clientRectToCanvasPoint(
        {
          left: nodeRect.left + nodeRect.width,
          top: nodeRect.top + nodeRect.height / 2,
          width: 0,
          height: 0,
        },
        surfaceRect,
        renderedScale,
      );
      const end = clientRectToCanvasPoint(
        {
          left: cardRect.left,
          top: cardRect.top + cardRect.height / 2,
          width: 0,
          height: 0,
        },
        surfaceRect,
        renderedScale,
      );
      const geometryKey = [renderedScale, start.x, start.y, end.x, end.y]
        .map((value) => (typeof value === "number" ? Math.round(value * 2) / 2 : value))
        .join("|");
      if (geometryKey !== lastGeometryKey) {
        lastGeometryKey = geometryKey;
        const nextPath = editorConnectorPath(start, end, EMBEDDED_EDITOR_CONNECTOR_BEND);
        setConnectorPath((current) => (current === nextPath ? current : nextPath));
      }
      framesRemaining -= 1;
      enterFramesRemaining -= 1;
      if (editorDragging || framesRemaining > 0 || enterFramesRemaining > 0) {
        frame = window.requestAnimationFrame(updateConnector);
      }
    };
    const card = flowSurfaceRef.current?.querySelector<HTMLElement>("[data-editor-card='true']");
    const refreshAfterAnimation = (event: AnimationEvent) => {
      if (event.animationName !== "redux-script-floating-window-enter") {
        return;
      }
      if (event.type === "animationstart") {
        enterFramesRemaining = CONNECTOR_ENTER_FRAMES;
      } else {
        enterFramesRemaining = 0;
      }
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(updateConnector);
    };
    updateConnector();
    const observer = new ResizeObserver(() => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(updateConnector);
    });
    if (card) {
      observer.observe(card);
      card.addEventListener("animationstart", refreshAfterAnimation);
      card.addEventListener("animationend", refreshAfterAnimation);
      card.addEventListener("animationcancel", refreshAfterAnimation);
    }
    return () => {
      observer.disconnect();
      card?.removeEventListener("animationstart", refreshAfterAnimation);
      card?.removeEventListener("animationend", refreshAfterAnimation);
      card?.removeEventListener("animationcancel", refreshAfterAnimation);
      window.cancelAnimationFrame(frame);
    };
  }, [
    activeId,
    editorDragging,
    editorPositionReady,
    editorPosition?.x,
    editorPosition?.y,
    editorVisible,
  ]);
  const onBlockClick = (path: StepPath, stepId: string, event: ReactMouseEvent<HTMLElement>) => {
    if (suppressClickId.current === stepId) {
      suppressClickId.current = null;
      return false;
    }
    const modifier = event.shiftKey || event.ctrlKey || event.metaKey;
    const clickedExpressionAnchor =
      event.target instanceof Element && event.target.closest("[data-expression-anchor]") !== null;
    if (!modifier && editorVisible && existingPath && pathKey(existingPath) === pathKey(path)) {
      if (!clickedExpressionAnchor) {
        closePanel();
        return false;
      }
      setSelectedIds(new Set([stepId]));
      setActiveId(stepId);
      return true;
    }
    if (event.shiftKey && activeId) {
      const activeRangePath = findPathByStepId(workingSteps, activeId, idForStep);
      if (activeRangePath && listKeyForStep(activeRangePath) === listKeyForStep(path)) {
        const list = listAtPath(
          workingSteps,
          path.slice(0, -1),
          path[path.length - 1]?.branch ?? "root",
        );
        const start = activeRangePath[activeRangePath.length - 1]?.index ?? 0;
        const end = path[path.length - 1]?.index ?? 0;
        const low = Math.min(start, end);
        const high = Math.max(start, end);
        setSelectedIds(new Set(list.slice(low, high + 1).map(idForStep)));
      } else {
        setSelectedIds(new Set([stepId]));
      }
    } else if (event.ctrlKey || event.metaKey) {
      setSelectedIds((current) => {
        const next = new Set(current);
        if (next.has(stepId)) {
          next.delete(stepId);
        } else {
          next.add(stepId);
        }
        return next;
      });
    } else {
      setSelectedIds(new Set([stepId]));
    }
    if (modifier) {
      setEditorClosing(true);
      setActiveExpressionEditor(null);
      setPaletteOpen(false);
    } else {
      setCurrentStepEditor({ stepId, stepPath: [...path] });
      setEditorPosition(null);
      setActiveExpressionEditor(null);
    }
    setActiveId(stepId);
    return true;
  };
  const getNativeDropTarget = (
    clientX: number,
    clientY: number,
    sourcePath: StepPath,
  ): NativeDropTarget | null => {
    const surface = flowSurfaceRef.current;
    if (!surface) {
      return null;
    }
    const currentSourcePath =
      draggingId && blockGesture.current?.kind === "move"
        ? (findPathByStepId(renderedSteps, draggingId, idForStep) ?? sourcePath)
        : sourcePath;
    return nativeDropTargetAtPoint(surface, clientX, clientY, currentSourcePath);
  };
  const updateDragGhostPosition = useCallback(() => {
    const surface = flowSurfaceRef.current;
    const ghost = surface?.querySelector<HTMLElement>("[data-script-drag-ghost]");
    if (!surface || !ghost) {
      return;
    }
    const surfaceRect = surface.getBoundingClientRect();
    const renderedScale =
      surface.offsetWidth > 0
        ? surfaceRect.width / surface.offsetWidth
        : canvasTransformRef.current.scale;
    const safeScale = Number.isFinite(renderedScale) && renderedScale > 0 ? renderedScale : 1;
    const gesture = blockGesture.current;
    const target = dropTargetRef.current;
    const targetSlot = target
      ? [...surface.querySelectorAll<HTMLElement>("[data-script-drop-slot]")].find(
          (slot) =>
            slot.classList.contains("is-drag-target") &&
            slot.dataset.scriptDropList === target.listKey &&
            Number(slot.dataset.scriptDropIndex) === target.index,
        )
      : null;
    const x = targetSlot
      ? (targetSlot.getBoundingClientRect().left - surfaceRect.left) / safeScale
      : (dragPointerRef.current.x - surfaceRect.left) / safeScale - (gesture?.ghostOffsetX ?? 0);
    const y = targetSlot
      ? (targetSlot.getBoundingClientRect().top - surfaceRect.top) / safeScale
      : (dragPointerRef.current.y - surfaceRect.top) / safeScale - (gesture?.ghostOffsetY ?? 0);
    ghost.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  }, []);
  const scheduleDragGhostPosition = useCallback(() => {
    if (dragGhostFrameRef.current !== null) {
      return;
    }
    dragGhostFrameRef.current = window.requestAnimationFrame(() => {
      dragGhostFrameRef.current = null;
      updateDragGhostPosition();
    });
  }, [updateDragGhostPosition]);
  const onBlockPointerDown = (stepId: string, event: ReactPointerEvent<HTMLElement>) => {
    if (event.target instanceof Element && event.target.closest("input, select, textarea, a")) {
      return;
    }
    if (
      !(event.target instanceof Element) ||
      !isStepSurfacePointerTarget(event.target, event.currentTarget) ||
      event.button !== 0 ||
      readOnly
    ) {
      return;
    }
    const sourcePath = findPathByStepId(normalizedSteps, stepId, idForStep);
    if (!sourcePath) {
      return;
    }
    const ghostSource = event.currentTarget.classList.contains("redux-script-step-container")
      ? event.currentTarget
      : connectorAnchor(event.currentTarget);
    const ghostRect = ghostSource.getBoundingClientRect();
    const surface = flowSurfaceRef.current;
    const renderedScale =
      surface && surface.offsetWidth > 0
        ? surface.getBoundingClientRect().width / surface.offsetWidth
        : canvasTransformRef.current.scale;
    const safeScale = Number.isFinite(renderedScale) && renderedScale > 0 ? renderedScale : 1;
    const captureTarget =
      event.target.closest<HTMLElement>(".redux-script-step-surface") ?? event.currentTarget;
    dragPointerRef.current = { x: event.clientX, y: event.clientY };
    captureTarget.setPointerCapture(event.pointerId);
    dragOriginStepsRef.current = normalizedSteps;
    setDragGhostSource(ghostSource);
    blockGesture.current = {
      kind: "move",
      pointerId: event.pointerId,
      nodeId: stepId,
      startX: event.clientX,
      startY: event.clientY,
      dragging: false,
      sourcePath,
      selectedIds: selectedIds.has(stepId) ? selectedIds : new Set([stepId]),
      ghostWidth: ghostRect.width / safeScale,
      ghostHeight: ghostRect.height / safeScale,
      ghostOffsetX: pointerOffsetInLayout(
        event.clientX,
        ghostRect.left,
        ghostRect.width,
        ghostRect.width / safeScale,
      ),
      ghostOffsetY: pointerOffsetInLayout(
        event.clientY,
        ghostRect.top,
        ghostRect.height,
        ghostRect.height / safeScale,
      ),
      captureTarget,
    };
  };
  /** Begin dragging a palette Step; the Step does not exist until pointerup commits it. */
  const onPalettePointerDown = (
    step: ExtensionScriptStep,
    event: ReactPointerEvent<HTMLElement>,
  ) => {
    if (event.button !== 0 || readOnly) {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const stepId = idForStep(step);
    dragPointerRef.current = { x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
    dragOriginStepsRef.current = normalizedSteps;
    setDragGhostSource(null);
    blockGesture.current = {
      kind: "insert",
      pointerId: event.pointerId,
      nodeId: stepId,
      step,
      startX: event.clientX,
      startY: event.clientY,
      dragging: false,
      sourcePath: [{ branch: "root", index: -1 }],
      selectedIds: new Set(),
      // Palette cards are already in their untransformed layout coordinate
      // system. The canvas surface applies its scale to the ghost after it is
      // inserted, so do not compensate their dimensions a second time.
      ghostWidth: rect.width,
      ghostHeight: rect.height,
      ghostOffsetX: pointerOffsetInLayout(event.clientX, rect.left, rect.width, rect.width),
      ghostOffsetY: pointerOffsetInLayout(event.clientY, rect.top, rect.height, rect.height),
      captureTarget: event.currentTarget,
    };
  };
  const finishNativeDrag = () => {
    const gesture = blockGesture.current;
    if (!gesture) {
      return;
    }
    const stepId = gesture.nodeId;
    const dragBaseSteps = dragOriginStepsRef.current ?? normalizedSteps;
    const target = dropTargetRef.current;
    let nextSteps: readonly ExtensionScriptStep[];
    if (target) {
      if (gesture.kind === "insert" && gesture.step) {
        const ownerPath = target.pathPrefix;
        const listOwner = ownerPath.length
          ? idForStep(stepAtPath(dragBaseSteps, ownerPath) as ExtensionScriptStep)
          : null;
        const insertion: InsertionTarget = {
          listOwner,
          branch: target.branch,
          index: target.index,
        };
        nextSteps = insertStepAtTarget(dragBaseSteps, insertion, gesture.step, idForStep);
        publishFlowInteraction({
          kind: "insert",
          surface: "step",
          source: gesture.step.op,
          target: `${target.pathPrefix.join(".")}:${target.index}`,
        });
      } else {
        const selectedPaths = [...gesture.selectedIds]
          .map((id) => findPathByStepId(dragBaseSteps, id, idForStep))
          .filter((path): path is StepPath => Boolean(path));
        nextSteps = moveStepsBetweenLists(
          dragBaseSteps,
          gesture.sourcePath,
          target.pathPrefix,
          target.branch,
          target.index,
          selectedPaths.length > 0 ? selectedPaths : [gesture.sourcePath],
        );
        publishFlowInteraction({
          kind: "reorder",
          surface: "step",
          source: stepId,
          target: `${target.pathPrefix.join(".")}:${target.index}`,
        });
      }
      onChange?.(nextSteps);
    } else {
      publishFlowInteraction({ kind: "cancel", surface: "step", source: stepId });
    }
    releasePointerCapture(gesture);
    if (gesture.kind === "insert") {
      suppressPaletteClickRef.current = true;
      window.setTimeout(() => {
        suppressPaletteClickRef.current = false;
      }, 0);
    }
    suppressClickId.current = stepId;
    setTimeout(() => {
      if (suppressClickId.current === stepId) {
        suppressClickId.current = null;
      }
    }, 0);
    blockGesture.current = null;
    dragOriginStepsRef.current = null;
    dropTargetRef.current = null;
    setDragGhostStep(null);
    setDragGhostWidth(null);
    setDragGhostHeight(null);
    setDragGhostSource(null);
    setDragGhostPosition(null);
    setDropTarget(null);
    setDraggingId(null);
    dragLayoutSnapshotRef.current = null;
    clearDragFlip();
    if (dragGhostFrameRef.current !== null) {
      window.cancelAnimationFrame(dragGhostFrameRef.current);
      dragGhostFrameRef.current = null;
    }
  };
  const cancelNativeDrag = (event: PointerEvent) => {
    if (blockGesture.current?.pointerId !== event.pointerId) {
      return;
    }
    releasePointerCapture(blockGesture.current);
    blockGesture.current = null;
    dragOriginStepsRef.current = null;
    dropTargetRef.current = null;
    suppressClickId.current = null;
    setDragGhostStep(null);
    setDragGhostWidth(null);
    setDragGhostHeight(null);
    setDragGhostSource(null);
    setDragGhostPosition(null);
    setDropTarget(null);
    setDraggingId(null);
    dragLayoutSnapshotRef.current = null;
    clearDragFlip();
    if (dragGhostFrameRef.current !== null) {
      window.cancelAnimationFrame(dragGhostFrameRef.current);
      dragGhostFrameRef.current = null;
    }
  };
  const handleNativePointerMove = (event: PointerEvent) => {
    const gesture = blockGesture.current;
    if (!gesture || gesture.pointerId !== event.pointerId) {
      return;
    }
    dragPointerRef.current = { x: event.clientX, y: event.clientY };
    if (event.cancelable) {
      event.preventDefault();
    }
    scheduleDragGhostPosition();
    const distance = Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY);
    if (distance < 4 && !gesture.dragging) {
      return;
    }
    if (!gesture.dragging) {
      gesture.dragging = true;
      suppressClickId.current = gesture.nodeId;
      setDraggingId(gesture.nodeId);
      setDragGhostStep(
        gesture.kind === "insert"
          ? (gesture.step ?? null)
          : (stepAtPath(normalizedSteps, gesture.sourcePath) ?? null),
      );
      setDragGhostWidth(gesture.ghostWidth);
      setDragGhostHeight(gesture.ghostHeight);
      const surface = flowSurfaceRef.current;
      if (surface) {
        const surfaceRect = surface.getBoundingClientRect();
        const renderedScale =
          surface.offsetWidth > 0
            ? surfaceRect.width / surface.offsetWidth
            : canvasTransformRef.current.scale;
        const safeScale = Number.isFinite(renderedScale) && renderedScale > 0 ? renderedScale : 1;
        setDragGhostPosition({
          x: (event.clientX - surfaceRect.left) / safeScale - gesture.ghostOffsetX,
          y: (event.clientY - surfaceRect.top) / safeScale - gesture.ghostOffsetY,
        });
      }
      dropTargetRef.current = null;
      setDropTarget(null);
      if (currentStepEditor !== null) {
        setEditorClosing(true);
        setActiveExpressionEditor(null);
      }
    }
    const target = getNativeDropTarget(event.clientX, event.clientY, gesture.sourcePath);
    const nextTarget = target;
    const previousTarget = dropTargetRef.current;
    if (
      previousTarget?.listKey === nextTarget?.listKey &&
      previousTarget?.index === nextTarget?.index
    ) {
      return;
    }
    dropTargetRef.current = target;
    captureDragLayout();
    setDropTarget(nextTarget);
  };
  const handleNativePointerUp = (event: PointerEvent) => {
    const gesture = blockGesture.current;
    if (!gesture || gesture.pointerId !== event.pointerId) {
      return;
    }
    if (gesture.dragging) {
      const finalTarget = getNativeDropTarget(event.clientX, event.clientY, gesture.sourcePath);
      dropTargetRef.current = finalTarget;
      setDropTarget(
        finalTarget,
      );
      finishNativeDrag();
    } else {
      releasePointerCapture(gesture);
      blockGesture.current = null;
      dragOriginStepsRef.current = null;
      setDragGhostSource(null);
    }
  };
  nativePointerMoveRef.current = handleNativePointerMove;
  nativePointerUpRef.current = handleNativePointerUp;
  nativePointerCancelRef.current = cancelNativeDrag;
  useEffect(() => {
    if (dragGhostStep && draggingId) {
      scheduleDragGhostPosition();
    }
  }, [dragGhostStep, draggingId, canvasTransform.scale, dropTarget, scheduleDragGhostPosition]);
  useEffect(() => {
    const onPointerMove = (event: PointerEvent) => nativePointerMoveRef.current(event);
    const onPointerUp = (event: PointerEvent) => nativePointerUpRef.current(event);
    const onPointerCancel = (event: PointerEvent) => nativePointerCancelRef.current(event);
    window.addEventListener("pointermove", onPointerMove, true);
    window.addEventListener("pointerup", onPointerUp, true);
    window.addEventListener("pointercancel", onPointerCancel, true);
    return () => {
      window.removeEventListener("pointermove", onPointerMove, true);
      window.removeEventListener("pointerup", onPointerUp, true);
      window.removeEventListener("pointercancel", onPointerCancel, true);
    };
  }, []);
  const blockLayout: BlockLayout = {
    scopeInvalidIds,
    scopeTargetInvalidIds,
    scopeExpressionInvalidIds,
    expressionTypeInvalidIds,
    activeExpressionEditor,
    selectedIds,
    collapsedScopeIds,
    collapsedBranchIds,
    onToggleScope: (stepId: string) => {
      setCollapsedScopeIds((current) => {
        const next = new Set(current);
        if (next.has(stepId)) {
          next.delete(stepId);
        } else {
          next.add(stepId);
        }
        return next;
      });
    },
    onToggleBranch: (stepId: string, branch: "then" | "else") => {
      const key = branchCollapseKey(stepId, branch);
      setCollapsedBranchIds((current) => {
        const next = new Set(current);
        if (next.has(key)) {
          next.delete(key);
        } else {
          next.add(key);
        }
        return next;
      });
    },
    draggingId,
    dropTarget,
    dragPlaceholderHeight: draggingId && dragGhostHeight !== null ? dragGhostHeight : null,
    dragPlaceholderWidth: draggingId && dragGhostWidth !== null ? dragGhostWidth : null,
    idForStep,
    onBlockClick,
    onBlockPointerDown,
    insertionTarget: actionHost ? insertionTarget : undefined,
    idForPath: (path) => {
      const step = stepAtPath(steps, path);
      return step && idForStep(step);
    },
  };
  const beginCanvasPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    const target = event.target as HTMLElement;
    if (target.closest("button, input, select, textarea, a")) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    panRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: canvasTransformRef.current.x,
      originY: canvasTransformRef.current.y,
    };
  };
  const moveCanvasPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) {
      return;
    }
    const nextTransform = {
      ...canvasTransformRef.current,
      x: pan.originX + event.clientX - pan.startX,
      y: pan.originY + event.clientY - pan.startY,
    };
    canvasTransformRef.current = nextTransform;
    canvasZoomTargetRef.current = nextTransform;
    paintCanvasTransform(flowSurfaceRef.current, nextTransform);
  };
  const endCanvasPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (panRef.current?.pointerId === event.pointerId) {
      panRef.current = null;
      setCanvasTransform(canvasTransformRef.current);
    }
  };
  const runCanvasZoomFrame = (timestamp: number) => {
    const lastTimestamp = canvasZoomLastFrameTimeRef.current;
    const frameDelta = Math.min(
      FLOW_ZOOM_MAX_FRAME_DELTA,
      Math.max(0, lastTimestamp === null ? 16 : timestamp - lastTimestamp),
    );
    canvasZoomLastFrameTimeRef.current = timestamp;
    const current = canvasTransformRef.current;
    const target = canvasZoomTargetRef.current;
    const progress = 1 - Math.exp(-FLOW_ZOOM_RESPONSE * frameDelta);
    const nextTransform = interpolateCanvasTransform(current, target, progress);
    const settled =
      Math.abs(target.x - nextTransform.x) < 0.01 &&
      Math.abs(target.y - nextTransform.y) < 0.01 &&
      Math.abs(target.scale - nextTransform.scale) < 0.0001;
    const committedTransform = settled ? target : nextTransform;
    canvasTransformRef.current = committedTransform;
    paintCanvasTransform(flowSurfaceRef.current, committedTransform);
    if (settled) {
      setCanvasTransform(committedTransform);
      canvasZoomFrameRef.current = null;
      canvasZoomLastFrameTimeRef.current = null;
      return;
    }
    canvasZoomFrameRef.current = window.requestAnimationFrame(runCanvasZoomFrame);
  };
  const startCanvasZoomAnimation = () => {
    if (canvasZoomFrameRef.current !== null) {
      return;
    }
    canvasZoomLastFrameTimeRef.current = null;
    canvasZoomFrameRef.current = window.requestAnimationFrame(runCanvasZoomFrame);
  };
  const zoomCanvas = (event: ReactWheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    const bounds = event.currentTarget.getBoundingClientRect();
    const pointer = {
      x: event.clientX - bounds.left,
      y: event.clientY - bounds.top,
    };
    const deltaY = normalizeCanvasWheelDelta(event.deltaY, event.deltaMode, bounds.height);
    const nextTarget = zoomCanvasTransformAtPoint(
      canvasZoomTargetRef.current,
      pointer,
      deltaY,
      SCRIPT_FLOW_SCALE_MIN,
      SCRIPT_FLOW_SCALE_MAX,
      FLOW_ZOOM_WHEEL_SENSITIVITY,
    );
    canvasZoomTargetRef.current = nextTarget;
    startCanvasZoomAnimation();
  };
  /** Insert a palette Step immediately; configuration belongs to the inserted Step. */
  const beginCreate = (step: ExtensionScriptStep) => {
    if (suppressPaletteClickRef.current) {
      suppressPaletteClickRef.current = false;
      return;
    }
    const nextSteps = insertStepAtTarget(workingSteps, insertionTarget, step, idForStep);
    const stepId = idForStep(step);
    const insertedPath = findPathByStepId(nextSteps, stepId, idForStep);
    const inlineEditorStep =
      step.op === "forEach" && step.steps.length === 1 ? step.steps[0] : undefined;
    const editorPath: StepPath | null =
      insertedPath &&
      inlineEditorStep &&
      (inlineEditorStep.op === "assign" ||
        inlineEditorStep.op === "create" ||
        inlineEditorStep.op === "update")
        ? [...insertedPath, { branch: "steps", index: 0 }]
        : insertedPath;
    const editorStep = editorPath ? stepAtPath(nextSteps, editorPath) : undefined;
    const editorId = editorStep ? idForStep(editorStep) : stepId;
    publishFlowInteraction({
      kind: "insert",
      surface: "editor",
      source: step.op,
      target: `${insertionTarget.listOwner ?? "root"}:${insertionTarget.index}`,
    });
    onChange?.(nextSteps);
    setPaletteOpen(false);
    setSelectedIds(new Set([editorId]));
    setActiveId(editorId);
    setCurrentStepEditor(editorPath ? { stepId: editorId, stepPath: editorPath } : null);
    setEditorPosition(null);
    setActiveExpressionEditor(null);
  };
  const panelSteps = (
    nextStep: ExtensionScriptStep,
  ): {
    steps: readonly ExtensionScriptStep[];
    step: ExtensionScriptStep;
  } => {
    if (
      !existingPath ||
      nextStep.op !== "update" ||
      existingPath.at(-1)?.branch !== "steps" ||
      existingPath.at(-1)?.index !== 0
    ) {
      return {
        steps: existingPath
          ? replaceStepAtPath(workingSteps, existingPath, nextStep)
          : workingSteps,
        step: nextStep,
      };
    }
    const parentPath = existingPath.slice(0, -1);
    const parent = stepAtPath(workingSteps, parentPath);
    if (
      !parent ||
      parent.op !== "forEach" ||
      parent.steps.length !== 1 ||
      parent.steps[0]?.op !== "update"
    ) {
      return { steps: replaceStepAtPath(workingSteps, existingPath, nextStep), step: nextStep };
    }
    const binding =
      nextStep.object === "lines" ? "line" : nextStep.object === "events" ? "event" : "note";
    const normalizedStep = {
      ...nextStep,
      id: memberExpression("id", nextStep.object, binding),
    };
    const normalizedParent = {
      ...parent,
      source: {
        kind: "member" as const,
        receiver: { kind: "selection" as const },
        name: nextStep.object,
      },
      binding,
      steps: [normalizedStep],
    };
    return {
      steps: replaceStepAtPath(workingSteps, parentPath, normalizedParent),
      step: normalizedStep,
    };
  };
  const candidateSteps = (nextStep: ExtensionScriptStep) =>
    existingPath ? panelSteps(nextStep).steps : workingSteps;
  const validatePanelStep = (nextStep: ExtensionScriptStep): boolean => {
    try {
      return compileEditorSteps(candidateSteps(nextStep)).canExecute;
    } catch {
      return false;
    }
  };
  const applyPanel = (nextStep: ExtensionScriptStep) => {
    if (!validatePanelStep(nextStep)) {
      return;
    }
    if (existingPath) {
      const stepId = currentStepEditor?.stepId ?? activeId;
      if (stepId) {
        setCurrentStepEditor({ stepId, stepPath: [...existingPath] });
      }
      const next = panelSteps(nextStep);
      if (stepId) {
        stepIdRegistry.set(next.step, stepId);
      }
      onChange?.(next.steps);
    }
    // Applying is a terminal action for this edit session. Clear the selected
    // step as well as its canvas position so the positioning effect cannot
    // mount the card again on the next frame.
    setCurrentStepEditor(null);
    setEditorClosing(false);
    setActiveId(null);
    setActiveExpressionEditor(null);
    setEditorPosition(null);
  };
  const closePanel = () => {
    setCurrentStepEditor(null);
    setEditorClosing(false);
    setActiveId(null);
    setActiveExpressionEditor(null);
    setEditorPosition(null);
  };
  const onExpressionFocus = (path: ExpressionPath) => {
    if (!activeExpressionEditor || path.length === 0) {
      return;
    }
    const side = path[0] === "target" || path[0] === "value" ? path[0] : null;
    setActiveExpressionEditor((current) =>
      current
        ? {
            ...current,
            ...(side ? { side } : {}),
            expressionPath: path,
          }
        : current,
    );
  };
  const activeScope = currentStep ? scopeInfo.get(currentStep) : undefined;
  const editorScope = activeScope;
  const activeBindings = editorScope?.bindings ?? [];
  const variableNames = editorScope?.variables ?? [];
  const deleteSelection = () => {
    const paths = [...selectedIds]
      .map((id) => findPathByStepId(workingSteps, id, idForStep))
      .filter((path): path is StepPath => Boolean(path));
    if (paths.length === 0 && existingPath) {
      paths.push(existingPath);
    }
    const next = paths
      .sort(
        (left, right) =>
          right.length - left.length || (right.at(-1)?.index ?? 0) - (left.at(-1)?.index ?? 0),
      )
      .reduce((current, path) => removeStepAtPath(current, path), workingSteps);
    if (paths.length > 0) {
      onChange?.(next);
    }
    closePanel();
    setSelectedIds(new Set());
  };
  const onEditorKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (readOnly || event.defaultPrevented || isScriptTextEntryTarget(event.target)) {
      return;
    }
    const commandKey = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (commandKey && !event.altKey && key === "z" && (canUndo || event.shiftKey)) {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey) {
        if (canRedo) {
          onRedo?.();
        }
      } else if (canUndo) {
        onUndo?.();
      }
      return;
    }
    if (commandKey && !event.altKey && key === "y") {
      event.preventDefault();
      event.stopPropagation();
      if (canRedo) {
        onRedo?.();
      }
      return;
    }
    if (!commandKey && (event.key === "Delete" || event.key === "Backspace")) {
      event.preventDefault();
      event.stopPropagation();
      deleteSelection();
    }
  };
  return (
    <ScriptWorkbenchCanvas
      steps={renderedSteps}
      readOnly={readOnly}
      existingPath={existingPath}
      layout={blockLayout}
      canvasTransform={canvasTransform}
      draggingId={draggingId}
      dropTarget={dropTarget}
      dragGhostHeight={dragGhostHeight}
      editorKey={currentStepEditor?.stepId ?? "script-editor"}
      currentStep={currentStep}
      activeBindings={activeBindings}
      targetCandidates={[]}
      variableNames={variableNames}
      variableTypes={editorScope?.variableTypes ?? new Map()}
      validObjectIds={validObjectIds}
      connectorPath={connectorPath}
      dragGhostStep={ENABLE_SCRIPT_DRAG_GHOST ? dragGhostStep : null}
      dragGhostWidth={ENABLE_SCRIPT_DRAG_GHOST ? dragGhostWidth : null}
      dragGhostSource={ENABLE_SCRIPT_DRAG_GHOST ? dragGhostSource : null}
      dragGhostPosition={dragGhostPosition}
      editorPosition={editorPosition}
      editorDragging={editorDragging}
      actionHost={actionHost}
      paletteOpen={paletteOpen}
      activeTargets={activeTargets}
      selectedTarget={insertionTarget}
      flowViewportRef={flowViewportRef}
      flowSurfaceRef={flowSurfaceRef}
      onCanvasPointerDown={beginCanvasPan}
      onCanvasPointerMove={moveCanvasPan}
      onCanvasPointerUp={endCanvasPan}
      onCanvasWheel={zoomCanvas}
      onEdit={(path, expressionPath) => {
        setEditorClosing(false);
        setPaletteOpen(false);
        setInsertionTarget(null);
        const step = stepAtPath(workingSteps, path);
        const stepId = step ? idForStep(step) : null;
        setActiveId(stepId);
        const switchingInsideOpenNode =
          expressionPath !== undefined &&
          existingPath !== null &&
          pathKey(existingPath) === pathKey(path);
        if (!switchingInsideOpenNode) {
          setEditorPosition(null);
        }
        const nextExpressionPath = expressionPath ? expressionPath : null;
        setActiveExpressionEditor(
          stepId && nextExpressionPath
            ? {
                stepId,
                side:
                  nextExpressionPath[0] === "target" || nextExpressionPath[0] === "value"
                    ? nextExpressionPath[0]
                    : "value",
                expressionPath: nextExpressionPath,
              }
            : null,
        );
        setCurrentStepEditor(stepId ? { stepId, stepPath: [...path] } : null);
      }}
      onExpressionFocus={onExpressionFocus}
      onPositionChange={setEditorPosition}
      onDraggingChange={setEditorDragging}
      onCloseEditor={closePanel}
      editorClosing={editorClosing}
      onEditorCloseAnimationEnd={closePanel}
      onApplyEditor={applyPanel}
      validateEditorStep={validatePanelStep}
      onInsertionTargetChange={(target) => {
        const path = target.listOwner ? findPathByStepId(steps, target.listOwner, idForStep) : [];
        if (path) {
          setInsertionTarget({ path, branch: target.branch, index: target.index, steps });
        }
      }}
      onChooseNode={beginCreate}
      onStartPaletteDrag={onPalettePointerDown}
      onTogglePalette={() => setPaletteOpen((open) => !open)}
      onDeleteSelection={deleteSelection}
      onEditorKeyDown={onEditorKeyDown}
    />
  );
}

export { canEditScriptSteps };
