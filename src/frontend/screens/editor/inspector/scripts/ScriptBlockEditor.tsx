/**
 * The block editor: one canvas over a program, its pointer state, and the editor that opens over it.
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
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import { createPortal } from "react-dom";
import { canEditScriptSteps } from "../../../../../core/extensions/scriptBlocks.ts";
import { compileEditorSteps } from "../../../../../core/extensions/editorProgram.ts";
import { type ChartObjectId } from "../../../../../core/global/chart/identity.ts";

import {
  analyzeStepScopes,
  type ExtensionScriptStep,
} from "../../../../../core/extensions/steps.ts";
import { expressionEditorModeForPath } from "./scriptExpressionEditorModel.ts";
import { publishFlowInteraction } from "./flowInteractionEvents.ts";

import { IconButton } from "../../../../../design/components/button/IconButton.tsx";

import { useTranslation } from "../../../../../i18n/react.ts";

import {
  clientRectToCanvasPoint,
  chooseDropSlotGeometry,
  editorConnectorPath,
  insertStepAtTarget,
  insertionTargetsForStep,
  positionEditorBesideNode,
  positionEditorInViewport,
  viewportShrank,
  type EmbeddedEditorPosition,
  type InsertionTarget,
  type ClientRectLike,
  type DropSlotGeometry,
} from "./scriptEditorModel.ts";

import {
  type ExpressionOperation,
  stepAtPath,
  pathKey,
  findPathByStepId,
  listKeyForStep,
  listAtPath,
  pathFromKey,
  moveStepsBetweenLists,
  initialExpressionPath,
  replaceStepAtPath,
  scopeAtInsertionTarget,
  defaultAssignment,
  removeStepAtPath,
} from "./scriptEditorOperations.tsx";
import { forEachSourceIsInvalid, ScriptDragGhost } from "./scriptFlowNodes.tsx";
import { NodePalette, StepList, connectorAnchor } from "./scriptFlowBlocks.tsx";
import { EmbeddedNodeEditor, ExpressionOperationPalette } from "./scriptNodeEditors.tsx";
import { ScriptActionLibrary } from "./ScriptActionLibrary.tsx";
import { stripLegacyChartActions } from "./scriptChartActions.ts";

import type {
  ActiveExpressionEditor,
  BlockLayout,
  DragGhostPosition,
  DropTarget,
  ExpressionEditSide,
  ExpressionPath,
  NativeDropTarget,
  StepPath,
  StepPathPart,
} from "./scriptEditorTypes.ts";
/** Capture the first DOM element for each step so FLIP moves the whole step as one unit. */
function stepRootElements(surface: HTMLElement): Map<string, HTMLElement> {
  const elements = new Map<string, HTMLElement>();
  for (const element of surface.querySelectorAll<HTMLElement>("[data-script-step-id]")) {
    const stepId = element.dataset.scriptStepId;
    if (stepId && !elements.has(stepId)) {
      elements.set(stepId, element);
    }
  }
  return elements;
}

const FLOW_SCALE_MIN = 0.55;
const FLOW_SCALE_MAX = 1.8;
const FLOW_REVEAL_MARGIN = 24;

/** Renders the product-owned flow graph and its canvas-embedded node editor. */
export function ScriptBlockEditor({
  steps,
  language: unusedLanguage,
  readOnly = false,
  validObjectIds,
  onChange,
  actionHost,
}: {
  readonly steps: readonly ExtensionScriptStep[];
  readonly language: string;
  readonly readOnly?: boolean;
  readonly validObjectIds?: ReadonlySet<ChartObjectId>;
  readonly onChange?: (steps: readonly ExtensionScriptStep[]) => void;
  readonly actionHost?: HTMLElement | null;
}) {
  const { t } = useTranslation();
  void unusedLanguage;
  const normalizedSteps = useMemo(() => stripLegacyChartActions(steps), [steps]);
  const [activePath, setActivePath] = useState<StepPath | null>(null);
  const [creating, setCreating] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [pendingStep, setPendingStep] = useState<ExtensionScriptStep | null>(null);
  const [canvasTransform, setCanvasTransform] = useState({ x: 0, y: 0, scale: 1 });
  const [canvasRevealAnimating, setCanvasRevealAnimating] = useState(false);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragGhostStep, setDragGhostStep] = useState<ExtensionScriptStep | null>(null);
  const [dragGhostWidth, setDragGhostWidth] = useState<number | null>(null);
  const [dragPlaceholderHeight, setDragPlaceholderHeight] = useState<number | null>(null);
  const [dragGhostPosition, setDragGhostPosition] = useState<DragGhostPosition | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const [editorPosition, setEditorPosition] = useState<EmbeddedEditorPosition | null>(null);
  const [editorDragging, setEditorDragging] = useState(false);
  const [activeExpressionEditor, setActiveExpressionEditor] =
    useState<ActiveExpressionEditor | null>(null);
  const [expressionPaletteOpen, setExpressionPaletteOpen] = useState(false);
  const [expressionOperationCommand, setExpressionOperationCommand] = useState<{
    id: number;
    operation: ExpressionOperation;
  } | null>(null);
  const [connectorPath, setConnectorPath] = useState<string | null>(null);
  const [pickedTarget, setInsertionTarget] = useState<{
    path: StepPath;
    branch: InsertionTarget["branch"];
    index: number;
    steps: typeof steps;
  } | null>(null);
  const stepIdRegistry = useMemo(() => new WeakMap<object, string>(), []);
  const nextStepId = useMemo(() => ({ value: 0 }), []);
  const nextExpressionCommandId = useRef(0);
  const panRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const suppressClickId = useRef<string | null>(null);
  const blockGesture = useRef<{
    pointerId: number;
    nodeId: string;
    startX: number;
    startY: number;
    dragging: boolean;
    sourcePath: StepPath;
    selectedIds: ReadonlySet<string>;
    ghostWidth: number;
    placeholderHeight: number;
    ghostOffsetX: number;
    ghostOffsetY: number;
  } | null>(null);
  const flowViewportRef = useRef<HTMLDivElement | null>(null);
  const flowSurfaceRef = useRef<HTMLDivElement | null>(null);
  const viewportSizeRef = useRef<ClientRectLike | null>(null);
  const editorPositionRef = useRef<EmbeddedEditorPosition | null>(null);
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
  const lastRevealedKeyRef = useRef<string | null>(null);
  editorPositionRef.current = editorPosition;
  canvasTransformRef.current = canvasTransform;
  const clearDragFlip = useCallback(() => {
    for (const element of dragFlipElementsRef.current) {
      element.classList.remove("is-drag-flip-initial", "is-drag-flip-settling");
      element.style.removeProperty("--redux-script-drag-flip-x");
      element.style.removeProperty("--redux-script-drag-flip-y");
    }
    dragFlipElementsRef.current = [];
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
      blockGesture.current = null;
      suppressClickId.current = null;
      dragOriginStepsRef.current = null;
      dropTargetRef.current = null;
      setDragGhostStep(null);
      setDragGhostWidth(null);
      setDragPlaceholderHeight(null);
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
  const activeStep = activePath ? stepAtPath(workingSteps, activePath) : undefined;
  const activeTargets = activePath
    ? insertionTargetsForStep(workingSteps, activePath, idForStep)
    : [];
  const picked = pickedTarget?.steps === steps ? pickedTarget : null;
  const insertionTarget: InsertionTarget = picked
    ? {
        listOwner: picked.path.length ? idForStep(stepAtPath(steps, picked.path)!) : null,
        branch: picked.branch,
        index: picked.index,
      }
    : (activeTargets[0] ?? { listOwner: null, branch: "root", index: steps.length });
  const renderedSteps =
    actionHost && pendingStep
      ? insertStepAtTarget(workingSteps, insertionTarget, pendingStep, idForStep)
      : workingSteps;
  const pendingPath =
    pendingStep && actionHost
      ? (findPathByStepId(renderedSteps, idForStep(pendingStep), idForStep) ?? null)
      : null;
  const activeExpressionPath = activeExpressionEditor?.expressionPath ?? null;
  const activeExpressionPart = activeExpressionPath?.[0] ?? null;
  const scopeInfo = useMemo(() => analyzeStepScopes(workingSteps), [workingSteps]);
  const compilerResult = useMemo(() => {
    try {
      return compileEditorSteps(workingSteps);
    } catch {
      // Incomplete draft slots are a temporary editor state; the legacy scope
      // projection remains available until the slot is complete.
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
  const editorVisible = Boolean(activeStep || pendingStep);
  const expressionContext = Boolean(
    editorVisible &&
    activeExpressionPath !== null &&
    activeExpressionPath.length > 0 &&
    activeExpressionPart !== "binding",
  );
  const revealKey = editorVisible
    ? (activeId ?? (pendingStep ? `create:${pendingStep.op}` : null))
    : null;
  const editorPositionReady = editorPosition !== null;
  const editorDetached = editorPosition?.detached ?? false;
  const editorPositionX = editorPosition?.x ?? null;
  const editorPositionY = editorPosition?.y ?? null;
  useEffect(() => {
    if (!editorVisible) {
      viewportSizeRef.current = null;
      const frame = window.requestAnimationFrame(() => {
        setEditorPosition(null);
        setConnectorPath(null);
      });
      return () => window.cancelAnimationFrame(frame);
    }
    if (editorDetached) {
      return;
    }
    const viewportElement = flowViewportRef.current;
    let frame = 0;
    let resizeTimer: number | undefined;
    const positionCard = () => {
      const surface = flowSurfaceRef.current;
      const viewport = flowViewportRef.current;
      if (!surface || !viewport) {
        return;
      }
      const surfaceRect = surface.getBoundingClientRect();
      viewportSizeRef.current = viewport.getBoundingClientRect();
      const node = activeId
        ? surface.querySelector<HTMLElement>(`[data-script-step-id="${activeId}"]`)
        : null;
      if (node) {
        const obstacleRects = [
          ...surface.querySelectorAll<HTMLElement>("[data-script-step-id]"),
        ].map((element) => element.getBoundingClientRect());
        const nodeRect = connectorAnchor(node).getBoundingClientRect();
        const scale = canvasTransformRef.current.scale;
        const preferred = positionEditorBesideNode(nodeRect, surfaceRect, scale, 32, obstacleRects);
        const card = surface.querySelector<HTMLElement>("[data-editor-card='true']");
        const nextPosition =
          card && actionHost
            ? positionEditorInViewport(
                preferred,
                nodeRect,
                surfaceRect,
                viewport.getBoundingClientRect(),
                card.offsetWidth,
                scale,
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
        return;
      }
      const scale = canvasTransformRef.current.scale > 0 ? canvasTransformRef.current.scale : 1;
      const nextPosition = {
        x: Math.max(32, (viewport.clientWidth / scale - 520) / 2),
        y: Math.max(32, (viewport.clientHeight / scale - 380) / 2),
        detached: false,
      } satisfies EmbeddedEditorPosition;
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
    const observer = new ResizeObserver(() => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        lastRevealedKeyRef.current = null;
        const nextViewport = flowViewportRef.current?.getBoundingClientRect();
        if (!nextViewport) {
          return;
        }
        const previousViewport = viewportSizeRef.current;
        viewportSizeRef.current = nextViewport;
        if (viewportShrank(previousViewport, nextViewport)) {
          positionCard();
        }
      }, 120);
    });
    if (viewportElement) {
      observer.observe(viewportElement);
    }
    return () => {
      observer.disconnect();
      window.clearTimeout(resizeTimer);
      window.cancelAnimationFrame(frame);
    };
  }, [actionHost, activeId, editorDetached, editorVisible]);
  useEffect(() => {
    if (!editorPositionReady || editorDetached || !editorVisible || !revealKey) {
      if (!editorVisible) {
        lastRevealedKeyRef.current = null;
      }
      return;
    }
    if (lastRevealedKeyRef.current === revealKey) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      const currentEditorPosition = editorPositionRef.current;
      setCanvasRevealAnimating(true);
      const viewport = flowViewportRef.current;
      const surface = flowSurfaceRef.current;
      const card = surface?.querySelector<HTMLElement>("[data-editor-card='true']");
      const node = activeId
        ? surface?.querySelector<HTMLElement>(`[data-script-step-id="${activeId}"]`)
        : null;
      if (
        !currentEditorPosition ||
        currentEditorPosition.detached ||
        !viewport ||
        !surface ||
        !card
      ) {
        return;
      }
      const viewportRect = viewport.getBoundingClientRect();
      const surfaceRect = surface.getBoundingClientRect();
      const nodeRect = node?.getBoundingClientRect();
      const currentScale = Math.min(
        FLOW_SCALE_MAX,
        Math.max(FLOW_SCALE_MIN, canvasTransformRef.current.scale),
      );
      const cardLeft = surfaceRect.left + currentEditorPosition.x * currentScale;
      const cardTop = surfaceRect.top + currentEditorPosition.y * currentScale;
      const cardRight = cardLeft + card.offsetWidth * currentScale;
      const cardBottom = cardTop + card.offsetHeight * currentScale;
      const left = nodeRect ? Math.min(nodeRect.left, cardLeft) : cardLeft;
      const right = nodeRect ? Math.max(nodeRect.right, cardRight) : cardRight;
      const top = nodeRect ? Math.min(nodeRect.top, cardTop) : cardTop;
      const bottom = nodeRect ? Math.max(nodeRect.bottom, cardBottom) : cardBottom;
      const contentWidth = Math.max(1, right - left);
      const contentHeight = Math.max(1, bottom - top);
      const fitFactor = Math.min(
        1,
        (viewportRect.width - FLOW_REVEAL_MARGIN * 2) / contentWidth,
        (viewportRect.height - FLOW_REVEAL_MARGIN * 2) / contentHeight,
      );
      const nextScale = Math.min(
        FLOW_SCALE_MAX,
        Math.max(FLOW_SCALE_MIN, currentScale * fitFactor),
      );
      if (Math.abs(nextScale - currentScale) > 0.01) {
        const worldCenter = clientRectToCanvasPoint(
          {
            left: (left + right) / 2,
            top: (top + bottom) / 2,
            width: 0,
            height: 0,
          },
          surfaceRect,
          currentScale,
        );
        const surfaceOriginLeft = surfaceRect.left - canvasTransformRef.current.x;
        const surfaceOriginTop = surfaceRect.top - canvasTransformRef.current.y;
        const leftWorld = (left - surfaceRect.left) / currentScale;
        const topWorld = (top - surfaceRect.top) / currentScale;
        const nextX = Math.max(
          viewportRect.width / 2 - worldCenter.x * nextScale,
          viewportRect.left + FLOW_REVEAL_MARGIN - surfaceOriginLeft - leftWorld * nextScale,
        );
        const nextY = Math.max(
          viewportRect.height / 2 - worldCenter.y * nextScale,
          viewportRect.top + FLOW_REVEAL_MARGIN - surfaceOriginTop - topWorld * nextScale,
        );
        lastRevealedKeyRef.current = revealKey;
        setCanvasTransform({
          scale: nextScale,
          x: nextX,
          y: nextY,
        });
        return;
      }
      let dx = 0;
      let dy = 0;
      if (left < viewportRect.left + FLOW_REVEAL_MARGIN) {
        dx = viewportRect.left + FLOW_REVEAL_MARGIN - left;
      } else if (right > viewportRect.right - FLOW_REVEAL_MARGIN) {
        dx = viewportRect.right - FLOW_REVEAL_MARGIN - right;
      }
      if (top < viewportRect.top + FLOW_REVEAL_MARGIN) {
        dy = viewportRect.top + FLOW_REVEAL_MARGIN - top;
      } else if (bottom > viewportRect.bottom - FLOW_REVEAL_MARGIN) {
        dy = viewportRect.bottom - FLOW_REVEAL_MARGIN - bottom;
      }
      const currentTransform = canvasTransformRef.current;
      const surfaceOriginLeft = surfaceRect.left - currentTransform.x;
      const surfaceOriginTop = surfaceRect.top - currentTransform.y;
      const leftWorld = (left - surfaceRect.left) / currentScale;
      const topWorld = (top - surfaceRect.top) / currentScale;
      const minimumX =
        viewportRect.left + FLOW_REVEAL_MARGIN - surfaceOriginLeft - leftWorld * currentScale;
      const minimumY =
        viewportRect.top + FLOW_REVEAL_MARGIN - surfaceOriginTop - topWorld * currentScale;
      const nextX = Math.max(currentTransform.x + dx, minimumX);
      const nextY = Math.max(currentTransform.y + dy, minimumY);
      if (nextX !== currentTransform.x || nextY !== currentTransform.y) {
        setCanvasTransform((current) => ({ ...current, x: nextX, y: nextY }));
      }
      lastRevealedKeyRef.current = revealKey;
    });
    const release = window.setTimeout(() => setCanvasRevealAnimating(false), 260);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(release);
    };
  }, [
    activeId,
    editorDetached,
    editorPositionReady,
    editorPositionX,
    editorPositionY,
    editorVisible,
    revealKey,
  ]);
  useEffect(() => {
    if (!editorPositionReady || !editorVisible) {
      const frame = window.requestAnimationFrame(() => setConnectorPath(null));
      return () => window.cancelAnimationFrame(frame);
    }
    let frame = 0;
    let framesRemaining = 30;
    const updateConnector = () => {
      const surface = flowSurfaceRef.current;
      const card = surface?.querySelector<HTMLElement>("[data-editor-card='true']");
      const node = activeId
        ? surface?.querySelector<HTMLElement>(`[data-script-step-id="${activeId}"]`)
        : null;
      if (!surface || !card || !node) {
        setConnectorPath((current) => (current === null ? current : null));
        return;
      }
      const surfaceRect = surface.getBoundingClientRect();
      const nodeRect = connectorAnchor(node).getBoundingClientRect();
      const cardRect = card.getBoundingClientRect();
      const renderedScale =
        surface.offsetWidth > 0 ? surfaceRect.width / surface.offsetWidth : canvasTransform.scale;
      const stacked = cardRect.left < nodeRect.right && cardRect.top >= nodeRect.bottom;
      const start = clientRectToCanvasPoint(
        {
          left: stacked ? nodeRect.left + nodeRect.width / 2 : nodeRect.right,
          top: stacked ? nodeRect.bottom : nodeRect.top + nodeRect.height / 2,
          width: 0,
          height: 0,
        },
        surfaceRect,
        renderedScale,
      );
      const end = clientRectToCanvasPoint(
        {
          left: stacked
            ? Math.max(
                cardRect.left + 16,
                Math.min(start.x * renderedScale + surfaceRect.left, cardRect.right - 16),
              )
            : cardRect.left,
          top: stacked ? cardRect.top : cardRect.top + cardRect.height / 2,
          width: 0,
          height: 0,
        },
        surfaceRect,
        renderedScale,
      );
      const nextPath = stacked
        ? `M ${start.x} ${start.y} C ${start.x} ${(start.y + end.y) / 2}, ${end.x} ${(start.y + end.y) / 2}, ${end.x} ${end.y}`
        : editorConnectorPath(start, end);
      setConnectorPath((current) => (current === nextPath ? current : nextPath));
      framesRemaining -= 1;
      if (editorDragging || framesRemaining > 0) {
        frame = window.requestAnimationFrame(updateConnector);
      }
    };
    frame = window.requestAnimationFrame(updateConnector);
    const observer = new ResizeObserver(() => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(updateConnector);
    });
    const card = flowSurfaceRef.current?.querySelector<HTMLElement>("[data-editor-card='true']");
    if (card) {
      observer.observe(card);
    }
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frame);
    };
  }, [
    activeId,
    canvasTransform.scale,
    canvasTransform.x,
    canvasTransform.y,
    editorDragging,
    editorPositionReady,
    editorPositionX,
    editorPositionY,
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
    if (!modifier && editorVisible && activePath && pathKey(activePath) === pathKey(path)) {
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
      setActivePath(null);
      setPaletteOpen(false);
    } else {
      setActivePath(path);
      setEditorPosition(null);
      setActiveExpressionEditor(null);
      setExpressionOperationCommand(null);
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
    const slots: DropSlotGeometry[] = [];
    const lists = [
      ...surface.querySelectorAll<HTMLElement>(".redux-script-block-list[data-script-drop-list]"),
    ].map((element) => {
      const listKeyValue = element.dataset.scriptDropList;
      const pathPrefix = pathFromKey(element.dataset.scriptDropPath ?? "");
      return { element, listKeyValue, pathPrefix, rect: element.getBoundingClientRect() };
    });
    for (const { element, listKeyValue, pathPrefix } of lists) {
      const branch = element.dataset.scriptDropBranch as StepPathPart["branch"] | undefined;
      if (!listKeyValue || !branch) {
        continue;
      }
      for (const slot of element.querySelectorAll<HTMLElement>("[data-script-drop-slot]")) {
        if (slot.dataset.scriptDropList !== listKeyValue) {
          continue;
        }
        const index = Number(slot.dataset.scriptDropIndex ?? -1);
        if (index < 0) {
          continue;
        }
        const rect = slot.getBoundingClientRect();
        slots.push({
          listKey: listKeyValue,
          pathPrefix,
          branch,
          index,
          rect,
          depth: pathPrefix.length,
          empty: slot.dataset.scriptDropEmpty === "true",
          end: slot.dataset.scriptDropEnd === "true",
        });
      }
    }
    const candidate = chooseDropSlotGeometry(slots, clientX, clientY, sourcePath);
    return candidate
      ? {
          listKey: candidate.listKey,
          index: candidate.index,
          pathPrefix: candidate.pathPrefix,
          branch: candidate.branch,
        }
      : null;
  };
  const updateDragGhostPosition = useCallback(() => {
    const viewport = flowViewportRef.current;
    const ghost = viewport?.querySelector<HTMLElement>("[data-script-drag-ghost]");
    if (!viewport || !ghost) {
      return;
    }
    const rect = viewport.getBoundingClientRect();
    const gesture = blockGesture.current;
    const x =
      dragPointerRef.current.x - rect.left + viewport.scrollLeft - (gesture?.ghostOffsetX ?? 0);
    const y =
      dragPointerRef.current.y - rect.top + viewport.scrollTop - (gesture?.ghostOffsetY ?? 0);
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
    const nearestStep =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-script-step-id]")
        : null;
    if (nearestStep !== event.currentTarget || event.button !== 0 || readOnly) {
      return;
    }
    const sourcePath = findPathByStepId(normalizedSteps, stepId, idForStep);
    if (!sourcePath) {
      return;
    }
    const ghostSource = connectorAnchor(event.currentTarget);
    const ghostRect = ghostSource.getBoundingClientRect();
    dragPointerRef.current = { x: event.clientX, y: event.clientY };
    dragOriginStepsRef.current = normalizedSteps;
    blockGesture.current = {
      pointerId: event.pointerId,
      nodeId: stepId,
      startX: event.clientX,
      startY: event.clientY,
      dragging: false,
      sourcePath,
      selectedIds: selectedIds.has(stepId) ? selectedIds : new Set([stepId]),
      ghostWidth: ghostRect.width,
      placeholderHeight: ghostRect.height,
      ghostOffsetX: event.clientX - ghostRect.left,
      ghostOffsetY: event.clientY - ghostRect.top,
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
    let nextSteps = dragBaseSteps;
    if (target) {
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
      onChange?.(nextSteps);
    } else {
      publishFlowInteraction({ kind: "cancel", surface: "step", source: stepId });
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
    setDragPlaceholderHeight(null);
    setDragGhostPosition(null);
    setDropTarget(null);
    setDraggingId(null);
    dragLayoutSnapshotRef.current = null;
    clearDragFlip();
    setActiveId(stepId);
    setActivePath(findPathByStepId(nextSteps, stepId, idForStep));
    if (dragGhostFrameRef.current !== null) {
      window.cancelAnimationFrame(dragGhostFrameRef.current);
      dragGhostFrameRef.current = null;
    }
  };
  const cancelNativeDrag = (event: PointerEvent) => {
    if (blockGesture.current?.pointerId !== event.pointerId) {
      return;
    }
    blockGesture.current = null;
    dragOriginStepsRef.current = null;
    dropTargetRef.current = null;
    suppressClickId.current = null;
    setDragGhostStep(null);
    setDragGhostWidth(null);
    setDragPlaceholderHeight(null);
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
      setDragGhostStep(stepAtPath(normalizedSteps, gesture.sourcePath) ?? null);
      setDragGhostWidth(gesture.ghostWidth);
      setDragPlaceholderHeight(gesture.placeholderHeight);
      const viewport = flowViewportRef.current;
      if (viewport) {
        const rect = viewport.getBoundingClientRect();
        setDragGhostPosition({
          x: event.clientX - rect.left + viewport.scrollLeft - gesture.ghostOffsetX,
          y: event.clientY - rect.top + viewport.scrollTop - gesture.ghostOffsetY,
        });
      }
      dropTargetRef.current = null;
      setDropTarget(null);
      setActivePath(null);
    }
    const target = getNativeDropTarget(event.clientX, event.clientY, gesture.sourcePath);
    const nextTarget = target ? { listKey: target.listKey, index: target.index } : null;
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
        finalTarget ? { listKey: finalTarget.listKey, index: finalTarget.index } : null,
      );
      finishNativeDrag();
    } else {
      blockGesture.current = null;
      dragOriginStepsRef.current = null;
    }
  };
  nativePointerMoveRef.current = handleNativePointerMove;
  nativePointerUpRef.current = handleNativePointerUp;
  nativePointerCancelRef.current = cancelNativeDrag;
  useEffect(() => {
    if (dragGhostStep && draggingId) {
      scheduleDragGhostPosition();
    }
  }, [dragGhostStep, draggingId, canvasTransform.scale, scheduleDragGhostPosition]);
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
    draggingId,
    dragPlaceholderHeight,
    dropTarget,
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
      originX: canvasTransform.x,
      originY: canvasTransform.y,
    };
  };
  const moveCanvasPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) {
      return;
    }
    setCanvasTransform((current) => ({
      ...current,
      x: pan.originX + event.clientX - pan.startX,
      y: pan.originY + event.clientY - pan.startY,
    }));
  };
  const endCanvasPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (panRef.current?.pointerId === event.pointerId) {
      panRef.current = null;
    }
  };
  const zoomCanvas = (event: ReactWheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    const bounds = event.currentTarget.getBoundingClientRect();
    const cursorX = event.clientX - bounds.left;
    const cursorY = event.clientY - bounds.top;
    const zoomFactor = Math.exp(-event.deltaY * 0.001);
    setCanvasTransform((current) => {
      const nextScale = Math.min(
        FLOW_SCALE_MAX,
        Math.max(FLOW_SCALE_MIN, current.scale * zoomFactor),
      );
      const contentX = (cursorX - current.x) / current.scale;
      const contentY = (cursorY - current.y) / current.scale;
      return {
        scale: nextScale,
        x: cursorX - contentX * nextScale,
        y: cursorY - contentY * nextScale,
      };
    });
  };
  const beginCreate = (step: ExtensionScriptStep) => {
    const path = insertionTarget.listOwner
      ? findPathByStepId(steps, insertionTarget.listOwner, idForStep)
      : [];
    if (!path) {
      return;
    }
    setInsertionTarget({
      path,
      branch: insertionTarget.branch,
      index: insertionTarget.index,
      steps,
    });
    setPaletteOpen(false);
    setExpressionPaletteOpen(false);
    setActivePath(null);
    setActiveId(actionHost ? idForStep(step) : null);
    setSelectedIds(new Set());
    setEditorPosition(null);
    const expressionPath = initialExpressionPath(step);
    setActiveExpressionEditor(
      expressionPath
        ? {
            stepId: "pending",
            side: expressionPath[0] === "target" ? "target" : "value",
            expressionPath,
          }
        : null,
    );
    setExpressionOperationCommand(null);
    setCreating(true);
    setPendingStep(step);
  };
  const candidateSteps = (nextStep: ExtensionScriptStep) =>
    creating
      ? insertStepAtTarget(workingSteps, insertionTarget, nextStep, idForStep)
      : activePath
        ? replaceStepAtPath(workingSteps, activePath, nextStep)
        : workingSteps;
  const validatePanelStep = (nextStep: ExtensionScriptStep): boolean => {
    try {
      const result = compileEditorSteps(candidateSteps(nextStep));
      const first = result.statements.get(nextStep);
      return result.canExecute || first?.state === "valid";
    } catch {
      return false;
    }
  };
  const applyPanel = (nextStep: ExtensionScriptStep) => {
    if (!validatePanelStep(nextStep)) {
      return;
    }
    if (creating) {
      publishFlowInteraction({
        kind: "insert",
        surface: "editor",
        source: nextStep.op,
        target: `${insertionTarget.listOwner ?? "root"}:${insertionTarget.index}`,
      });
      const nextSteps = candidateSteps(nextStep);
      const id = idForStep(nextStep);
      setActivePath(findPathByStepId(nextSteps, id, idForStep) ?? null);
      setActiveId(id);
      onChange?.(nextSteps);
    } else if (activePath) {
      if (activeId) {
        stepIdRegistry.set(nextStep, activeId);
      }
      onChange?.(replaceStepAtPath(workingSteps, activePath, nextStep));
    }
    setActiveExpressionEditor(null);
    setExpressionPaletteOpen(false);
    setEditorPosition(null);
    setExpressionOperationCommand(null);
    setCreating(false);
    setPendingStep(null);
  };
  const closePanel = () => {
    setActivePath(null);
    setActiveId(null);
    setActiveExpressionEditor(null);
    setExpressionPaletteOpen(false);
    setEditorPosition(null);
    setExpressionOperationCommand(null);
    setCreating(false);
    setPendingStep(null);
  };
  const onExpressionSide = (side: ExpressionEditSide) => {
    const stepId = creating ? "pending" : activeId;
    if (!stepId) {
      return;
    }
    setActiveExpressionEditor({
      stepId,
      side,
      expressionPath: [side],
    });
    setExpressionOperationCommand(null);
  };
  const onExpressionPath = (path: ExpressionPath) => {
    const stepId = creating ? "pending" : activeId;
    if (!stepId || path.length === 0) {
      return;
    }
    const root = path[0];
    setActiveExpressionEditor((current) => ({
      stepId,
      side: root === "target" || root === "value" ? root : (current?.side ?? "value"),
      expressionPath: path,
    }));
    setExpressionOperationCommand(null);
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
  const insertionScope = scopeAtInsertionTarget(
    workingSteps,
    insertionTarget,
    scopeInfo,
    idForStep,
    compilerResult ?? undefined,
  );
  const activeScope = activeStep ? scopeInfo.get(activeStep) : undefined;
  const editorScope = creating ? insertionScope : activeScope;
  const activeBindings = editorScope?.bindings ?? [];
  const variableNames = editorScope?.variables ?? [];
  const setFlowViewportRef = useCallback((element: HTMLDivElement | null) => {
    flowViewportRef.current = element;
  }, []);
  const chooseExpressionOperation = (operation: ExpressionOperation) => {
    setExpressionPaletteOpen(false);
    if (!activeExpressionPath || activeExpressionPath.length === 0) {
      return;
    }
    setExpressionOperationCommand({
      id: nextExpressionCommandId.current++,
      operation,
    });
  };
  return (
    <div
      className="redux-script-native-editor"
      aria-label={t("workspace.scripts.studio.editor.ariaLabel" as never)}
    >
      <div
        className={`redux-script-flow-scroll${draggingId && !dropTarget ? " is-drag-over-outside" : ""}`}
        ref={setFlowViewportRef}
        onPointerDown={beginCanvasPan}
        onPointerMove={moveCanvasPan}
        onPointerUp={endCanvasPan}
        onPointerCancel={endCanvasPan}
        onWheel={zoomCanvas}
      >
        <div
          className={`redux-script-flow-canvas-surface${canvasRevealAnimating ? " is-reveal-animating" : ""}`}
          ref={flowSurfaceRef}
          style={{
            transform: `translate(${canvasTransform.x}px, ${canvasTransform.y}px) scale(${canvasTransform.scale})`,
          }}
        >
          <StepList
            steps={renderedSteps}
            readOnly={readOnly || creating}
            selectedPath={pendingPath ?? activePath}
            layout={blockLayout}
            onEdit={(path, expressionPath) => {
              setPaletteOpen(false);
              setExpressionPaletteOpen(false);
              setCreating(false);
              setPendingStep(null);
              setInsertionTarget(null);
              const step = stepAtPath(workingSteps, path);
              const stepId = step ? idForStep(step) : null;
              setActiveId(stepId);
              const switchingInsideOpenNode =
                expressionPath !== undefined &&
                activePath !== null &&
                pathKey(activePath) === pathKey(path);
              if (!switchingInsideOpenNode) {
                setEditorPosition(null);
              }
              const nextExpressionPath =
                expressionPath ?? (step ? initialExpressionPath(step) : null);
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
              setExpressionOperationCommand(null);
              setActivePath(path);
            }}
          />
          {connectorPath && (
            <svg className="redux-script-connector-layer" aria-hidden="true" focusable="false">
              <path d={connectorPath} pathLength={1} />
            </svg>
          )}
          {(activeStep || pendingStep) && (
            <EmbeddedNodeEditor
              key={
                creating
                  ? `new:${pendingStep ? idForStep(pendingStep) : "node"}`
                  : `edit:${activeId}`
              }
              step={
                creating
                  ? (pendingStep ?? defaultAssignment("notes", activeBindings))
                  : (activeStep as ExtensionScriptStep)
              }
              isNew={creating}
              bindings={activeBindings}
              variables={variableNames}
              variableTypes={editorScope?.variableTypes}
              validObjectIds={validObjectIds}
              position={
                editorPosition ?? {
                  x: 640,
                  y: 32,
                  detached: false,
                }
              }
              positionReady={editorPosition !== null}
              isDragging={editorDragging}
              canvasScale={canvasTransform.scale}
              onPositionChange={setEditorPosition}
              onDraggingChange={setEditorDragging}
              activeExpressionPath={activeExpressionPath}
              expressionOperationCommand={expressionOperationCommand}
              onExpressionOperationConsumed={() => setExpressionOperationCommand(null)}
              onExpressionFocus={onExpressionFocus}
              onExpressionSide={onExpressionSide}
              onExpressionPath={onExpressionPath}
              onClose={closePanel}
              onApply={applyPanel}
              validateStep={validatePanelStep}
              onExpressionPalette={
                expressionContext ? () => setExpressionPaletteOpen((open) => !open) : undefined
              }
              connected={!!pendingPath || !creating}
            />
          )}
        </div>
        {dragGhostStep && draggingId && dragGhostWidth !== null && (
          <ScriptDragGhost
            step={dragGhostStep}
            width={dragGhostWidth}
            position={dragGhostPosition}
          />
        )}
      </div>
      {!readOnly && (
        <>
          {actionHost &&
            createPortal(<ScriptActionLibrary busy={creating} choose={beginCreate} />, actionHost)}
          {(!actionHost || (expressionPaletteOpen && expressionContext)) && (
            <div className="redux-script-add-anchor">
              {expressionPaletteOpen && expressionContext ? (
                <ExpressionOperationPalette
                  onChoose={chooseExpressionOperation}
                  mode={expressionEditorModeForPath(activeExpressionPath)}
                  bindings={activeBindings}
                  variables={variableNames}
                />
              ) : paletteOpen ? (
                <NodePalette
                  targets={activeTargets}
                  selectedTarget={insertionTarget}
                  onTargetChange={(target) => {
                    const path = target.listOwner
                      ? findPathByStepId(steps, target.listOwner, idForStep)
                      : [];
                    if (path) {
                      setInsertionTarget({
                        path,
                        branch: target.branch,
                        index: target.index,
                        steps,
                      });
                    }
                  }}
                  onChoose={beginCreate}
                />
              ) : null}
              {!actionHost && (
                <IconButton
                  icon="plus"
                  size="caption"
                  variant="solid"
                  label={t(
                    (expressionContext
                      ? "workspace.scripts.studio.expression.addOrReplace"
                      : "workspace.scripts.studio.addNode") as never,
                  )}
                  className={`redux-script-flow-add${paletteOpen || expressionPaletteOpen ? " is-active" : ""}${editorVisible ? " is-editor-open" : ""}${expressionContext ? " is-expression-context" : ""}`}
                  onClick={() => {
                    if (expressionContext) {
                      setPaletteOpen(false);
                      setExpressionPaletteOpen((open) => !open);
                      return;
                    }
                    setExpressionPaletteOpen(false);
                    setPaletteOpen((open) => !open);
                  }}
                />
              )}
            </div>
          )}
          <IconButton
            icon="trash"
            size="caption"
            variant="danger"
            label={t("workspace.scripts.studio.deleteNode" as never)}
            className="redux-script-flow-delete"
            disabled={creating || (!activePath && selectedIds.size === 0)}
            onClick={() => {
              const paths = [...selectedIds]
                .map((id) => findPathByStepId(workingSteps, id, idForStep))
                .filter((path): path is StepPath => Boolean(path));
              if (paths.length === 0 && activePath) {
                paths.push(activePath);
              }
              const next = paths
                .sort(
                  (left, right) =>
                    right.length - left.length ||
                    (right.at(-1)?.index ?? 0) - (left.at(-1)?.index ?? 0),
                )
                .reduce((current, path) => removeStepAtPath(current, path), workingSteps);
              if (paths.length > 0) {
                onChange?.(next);
              }
              closePanel();
              setSelectedIds(new Set());
            }}
          />
        </>
      )}
    </div>
  );
}

export { canEditScriptSteps };
