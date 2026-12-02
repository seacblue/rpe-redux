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
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import {
  canEditScriptSteps,
  memberExpression,
} from "../../../../../core/extensions/scriptBlocks.ts";
import { compileEditorSteps } from "../../../../../core/extensions/editorProgram.ts";
import {
  entityNameForObject,
  entityTargetCandidates,
} from "../../../../../core/extensions/compiler/entityTargets.ts";
import { type ChartObjectId } from "../../../../../core/global/chart/identity.ts";

import {
  analyzeStepScopes,
  type ExtensionScriptStep,
} from "../../../../../core/extensions/steps.ts";
import { publishFlowInteraction } from "./flowInteractionEvents.ts";

import {
  clientRectToCanvasPoint,
  fitFlowContentToViewport,
  editorConnectorPath,
  connectorSideForRects,
  insertStepAtTarget,
  isStepSurfacePointerTarget,
  insertionTargetsForStep,
  positionEditorInViewport,
  viewportShrank,
  type EmbeddedEditorPosition,
  type CanvasRect,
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
const FLOW_SCALE_MIN = 0.55;
const FLOW_SCALE_MAX = 1.8;
const FLOW_FOCUS_SCALE = 0.9;
const FLOW_REVEAL_MIN_SCALE = 0.45;
const FLOW_REVEAL_MARGIN = 24;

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

/** Convert client-space step obstacles to the transformed canvas coordinate system. */
function toCanvasObstacleRects(
  rects: readonly ClientRectLike[],
  surface: ClientRectLike,
  scale: number,
): CanvasRect[] {
  return rects.map((rect) => ({
    ...clientRectToCanvasPoint(rect, surface, scale),
    width: rect.width / scale,
    height: rect.height / scale,
  }));
}

/** Handle-only Steps return an object reference and have no editable configuration. */
function isHandleOnlyStep(step: ExtensionScriptStep): boolean {
  if (step.op === "create") {
    return step.object === "notes" || step.object === "events";
  }
  return step.op === "forEach" && step.steps.length === 1 && isHandleOnlyStep(step.steps[0]);
}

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
    placeholderHeight: number;
    ghostOffsetX: number;
    ghostOffsetY: number;
  } | null>(null);
  const flowViewportRef = useRef<HTMLDivElement | null>(null);
  const flowSurfaceRef = useRef<HTMLDivElement | null>(null);
  const viewportSizeRef = useRef<ClientRectLike | null>(null);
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
  const initialCanvasFittedRef = useRef(false);
  const initialCanvasFittedStepsRef = useRef<readonly ExtensionScriptStep[] | null>(steps);
  canvasTransformRef.current = canvasTransform;
  const clearDragFlip = useCallback(() => {
    for (const element of dragFlipElementsRef.current) {
      element.classList.remove("is-drag-flip-initial", "is-drag-flip-settling");
      element.style.removeProperty("--redux-script-drag-flip-x");
      element.style.removeProperty("--redux-script-drag-flip-y");
    }
    dragFlipElementsRef.current = [];
  }, []);
  useLayoutEffect(() => {
    if (initialCanvasFittedStepsRef.current !== steps) {
      initialCanvasFittedStepsRef.current = steps;
      initialCanvasFittedRef.current = false;
    }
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
        if (steps.length === 0) {
          initialCanvasFittedRef.current = true;
          return;
        }
        // Keep fitting pending until the flow nodes have measurable geometry.
        // A zero-sized first paint must never lock the canvas at (0, 0).
        window.requestAnimationFrame(() => {
          initialCanvasFittedStepsRef.current = null;
          setCanvasTransform((current) => ({ ...current }));
        });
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
      setCanvasTransform(nextTransform);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [steps]);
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
  const renderedSteps = workingSteps;
  const scopeInfo = useMemo(() => analyzeStepScopes(workingSteps), [workingSteps]);
  const compilerResult = useMemo(() => {
    try {
      return compileEditorSteps(workingSteps);
    } catch {
      // Incomplete draft slots remain available until the slot is complete.
      return null;
    }
  }, [workingSteps]);
  const activeCompilerRecord = currentStep
    ? compilerResult?.statements.get(currentStep)
    : undefined;
  const targetCandidates =
    currentStep?.op === "update" || currentStep?.op === "delete"
      ? entityTargetCandidates(activeCompilerRecord, entityNameForObject(currentStep.object))
      : [];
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
  const revealKey = editorVisible ? activeId : null;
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
      const viewportRect = viewport.getBoundingClientRect();
      const node = activeId
        ? surface.querySelector<HTMLElement>(`[data-script-step-id="${activeId}"]`)
        : null;
      if (node) {
        const obstacleRects = readEditorObstacleRects(surface, node);
        const surfaceRect = surface.getBoundingClientRect();
        const nodeRect = connectorAnchor(node).getBoundingClientRect();
        const card = surface.querySelector<HTMLElement>("[data-editor-card='true']");
        const scale = Math.min(
          FLOW_SCALE_MAX,
          Math.max(FLOW_SCALE_MIN, canvasTransformRef.current.scale),
        );
        const preferred = {
          ...clientRectToCanvasPoint(
            {
              left: nodeRect.right + 24,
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
          ? positionEditorInViewport(
              preferred,
              nodeRect,
              surfaceRect,
              viewportRect,
              card.offsetWidth,
              scale,
              card.offsetHeight,
              obstacleRects,
            )
          : preferred;

        if (card) {
          const positionedClient = {
            left: surfaceRect.left + nextPosition.x * scale,
            top: surfaceRect.top + nextPosition.y * scale,
            width: card.offsetWidth * scale,
            height: card.offsetHeight * scale,
          };
          const content = {
            left: Math.min(nodeRect.left, positionedClient.left),
            top: Math.min(nodeRect.top, positionedClient.top),
            width:
              Math.max(nodeRect.right, positionedClient.left + positionedClient.width) -
              Math.min(nodeRect.left, positionedClient.left),
            height:
              Math.max(nodeRect.bottom, positionedClient.top + positionedClient.height) -
              Math.min(nodeRect.top, positionedClient.top),
          };
          setCanvasTransform(
            fitFlowContentToViewport(
              viewportRect,
              surfaceRect,
              content,
              canvasTransformRef.current,
              FLOW_REVEAL_MARGIN,
              FLOW_REVEAL_MIN_SCALE,
              FLOW_SCALE_MAX,
            ),
          );
        }
        if (!card) {
          frame = window.requestAnimationFrame(positionCard);
        }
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
      const nextPosition = {
        x: Math.max(16, (viewport.clientWidth - 520) / 2),
        y: Math.max(16, (viewport.clientHeight - 380) / 2),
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
  }, [actionHost, activeId, canvasTransform.scale, editorDetached, editorVisible]);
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
      setCanvasRevealAnimating(true);
      const viewport = flowViewportRef.current;
      const surface = flowSurfaceRef.current;
      const card = surface?.querySelector<HTMLElement>("[data-editor-card='true']");
      const node = activeId
        ? surface?.querySelector<HTMLElement>(`[data-script-step-id="${activeId}"]`)
        : null;
      if (!viewport || !surface || !card) {
        return;
      }
      const nodeElement = node ?? null;
      const viewportRect = viewport.getBoundingClientRect();
      const surfaceRect = surface.getBoundingClientRect();
      if (!nodeElement) {
        lastRevealedKeyRef.current = revealKey;
        return;
      }
      const currentScale = Math.min(
        FLOW_SCALE_MAX,
        Math.max(FLOW_SCALE_MIN, canvasTransformRef.current.scale),
      );
      const nodeRect = connectorAnchor(nodeElement).getBoundingClientRect();
      const currentCardLeft = surfaceRect.left + (editorPositionX ?? 0) * currentScale;
      const currentCardTop = surfaceRect.top + (editorPositionY ?? 0) * currentScale;
      const cardRect: ClientRectLike = {
        left: currentCardLeft,
        top: currentCardTop,
        width: card.offsetWidth * currentScale,
        height: card.offsetHeight * currentScale,
      };
      const currentTransform = canvasTransformRef.current;
      const surfaceOriginLeft = surfaceRect.left - currentTransform.x;
      const surfaceOriginTop = surfaceRect.top - currentTransform.y;
      const contentRect: ClientRectLike = {
        left: Math.min(nodeRect.left, cardRect.left),
        top: Math.min(nodeRect.top, cardRect.top),
        width:
          Math.max(
            nodeRect.right ?? nodeRect.left + nodeRect.width,
            cardRect.left + cardRect.width,
          ) - Math.min(nodeRect.left, cardRect.left),
        height:
          Math.max(
            nodeRect.bottom ?? nodeRect.top + nodeRect.height,
            cardRect.top + cardRect.height,
          ) - Math.min(nodeRect.top, cardRect.top),
      };
      const contentWorld = {
        left: (contentRect.left - surfaceRect.left) / currentScale,
        top: (contentRect.top - surfaceRect.top) / currentScale,
        width: contentRect.width / currentScale,
        height: contentRect.height / currentScale,
      };
      const sideBySideWorldWidth =
        nodeRect.width / currentScale + card.offsetWidth + 24 / currentScale;
      const sideBySideScale = (viewportRect.width - 32) / sideBySideWorldWidth;
      const targetScale = Math.min(
        currentScale,
        FLOW_FOCUS_SCALE,
        sideBySideScale,
        (viewportRect.width - FLOW_REVEAL_MARGIN * 2) / contentWorld.width,
        (viewportRect.height - FLOW_REVEAL_MARGIN * 2) / contentWorld.height,
      );
      const nextScale = Math.min(FLOW_SCALE_MAX, Math.max(FLOW_REVEAL_MIN_SCALE, targetScale));
      const nextX =
        viewportRect.left +
        (viewportRect.width - contentWorld.width * nextScale) / 2 -
        surfaceOriginLeft -
        contentWorld.left * nextScale;
      const nextY =
        viewportRect.top +
        Math.max(FLOW_REVEAL_MARGIN, (viewportRect.height - contentWorld.height * nextScale) / 2) -
        surfaceOriginTop -
        contentWorld.top * nextScale;
      const transformRect = (rect: ClientRectLike): ClientRectLike => ({
        left:
          surfaceOriginLeft + nextX + ((rect.left - surfaceRect.left) / currentScale) * nextScale,
        top: surfaceOriginTop + nextY + ((rect.top - surfaceRect.top) / currentScale) * nextScale,
        width: (rect.width / currentScale) * nextScale,
        height: (rect.height / currentScale) * nextScale,
      });
      const nextNodeRect = transformRect(nodeRect);
      const nextObstacleRects = readEditorObstacleRects(surface, nodeElement).map(transformRect);
      const nextSurfaceRect: ClientRectLike = {
        left: surfaceOriginLeft + nextX,
        top: surfaceOriginTop + nextY,
        width: (surfaceRect.width / currentScale) * nextScale,
        height: (surfaceRect.height / currentScale) * nextScale,
      };
      const nextPreferred = {
        ...clientRectToCanvasPoint(
          {
            left: nextNodeRect.left + nextNodeRect.width,
            top: nextNodeRect.top,
            width: 0,
            height: 0,
          },
          nextSurfaceRect,
          nextScale,
        ),
        detached: false,
      } satisfies EmbeddedEditorPosition;
      const nextPosition = positionEditorInViewport(
        nextPreferred,
        nextNodeRect,
        nextSurfaceRect,
        viewportRect,
        card.offsetWidth,
        nextScale,
        card.offsetHeight,
        nextObstacleRects,
      );
      setEditorPosition((current) => (current?.detached ? current : nextPosition));
      lastRevealedKeyRef.current = revealKey;
      if (
        Math.abs(nextScale - currentScale) > 0.01 ||
        Math.abs(nextX - currentTransform.x) > 0.5 ||
        Math.abs(nextY - currentTransform.y) > 0.5
      ) {
        setCanvasTransform({
          scale: nextScale,
          x: nextX,
          y: nextY,
        });
      }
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
      const obstacleRects = toCanvasObstacleRects(
        readEditorObstacleRects(surface, node),
        surfaceRect,
        renderedScale,
      );
      const nodeCenterX = nodeRect.left + nodeRect.width / 2;
      const nodeCenterY = nodeRect.top + nodeRect.height / 2;
      const cardCenterX = cardRect.left + cardRect.width / 2;
      const cardCenterY = cardRect.top + cardRect.height / 2;
      const connectorSide = connectorSideForRects(nodeRect, cardRect);
      const start = clientRectToCanvasPoint(
        {
          left:
            connectorSide === "right"
              ? nodeRect.right
              : connectorSide === "left"
                ? nodeRect.left
                : nodeCenterX,
          top:
            connectorSide === "bottom"
              ? nodeRect.bottom
              : connectorSide === "top"
                ? nodeRect.top
                : nodeCenterY,
          width: 0,
          height: 0,
        },
        surfaceRect,
        renderedScale,
      );
      const end = clientRectToCanvasPoint(
        {
          left:
            connectorSide === "right"
              ? cardRect.left
              : connectorSide === "left"
                ? cardRect.right
                : cardCenterX,
          top:
            connectorSide === "bottom"
              ? cardRect.top
              : connectorSide === "top"
                ? cardRect.bottom
                : cardCenterY,
          width: 0,
          height: 0,
        },
        surfaceRect,
        renderedScale,
      );
      const nextPath = editorConnectorPath(start, end, 72, obstacleRects);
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
  const primeEditorPlacement = (nodeElement: HTMLElement) => {
    const viewport = flowViewportRef.current;
    const surface = flowSurfaceRef.current;
    if (!viewport || !surface) {
      return;
    }
    const viewportRect = viewport.getBoundingClientRect();
    const surfaceRect = surface.getBoundingClientRect();
    const nodeRect = connectorAnchor(nodeElement).getBoundingClientRect();
    const scale = Math.min(
      FLOW_SCALE_MAX,
      Math.max(FLOW_SCALE_MIN, canvasTransformRef.current.scale),
    );
    const cardWidth = Math.min(608, Math.max(240, viewportRect.width - FLOW_REVEAL_MARGIN * 2));
    const cardHeight = Math.min(672, Math.max(180, viewportRect.height * 0.76));
    const obstacles = readEditorObstacleRects(surface, nodeElement);
    const preferredClient = {
      left: nodeRect.right + 24,
      top: nodeRect.top,
      width: cardWidth * scale,
      height: cardHeight * scale,
    };
    const position = positionEditorInViewport(
      {
        ...clientRectToCanvasPoint(preferredClient, surfaceRect, scale),
        detached: false,
      },
      nodeRect,
      surfaceRect,
      viewportRect,
      cardWidth,
      scale,
      cardHeight,
      obstacles,
    );
    // Fit around the position that survived obstacle and connector checks.
    // The preferred right-hand lane must not drive the camera after the card moves.
    const positionedClient = {
      left: surfaceRect.left + position.x * scale,
      top: surfaceRect.top + position.y * scale,
      width: preferredClient.width,
      height: preferredClient.height,
    };
    const content = {
      left: Math.min(nodeRect.left, positionedClient.left),
      top: Math.min(nodeRect.top, positionedClient.top),
      width:
        Math.max(nodeRect.right, positionedClient.left + positionedClient.width) -
        Math.min(nodeRect.left, positionedClient.left),
      height:
        Math.max(nodeRect.bottom, positionedClient.top + positionedClient.height) -
        Math.min(nodeRect.top, positionedClient.top),
    };
    const nextTransform = fitFlowContentToViewport(
      viewportRect,
      surfaceRect,
      content,
      canvasTransformRef.current,
      FLOW_REVEAL_MARGIN,
      FLOW_SCALE_MIN,
      FLOW_SCALE_MAX,
    );
    setCanvasTransform(nextTransform);
    setEditorPosition(position);
  };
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
    const clickedStep = stepAtPath(workingSteps, path);
    if (!modifier && clickedStep && isHandleOnlyStep(clickedStep)) {
      closePanel();
      return true;
    }
    if (modifier) {
      setCurrentStepEditor(null);
      setPaletteOpen(false);
    } else {
      setCurrentStepEditor({ stepId, stepPath: [...path] });
      primeEditorPlacement(event.currentTarget);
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
    return nativeDropTargetAtPoint(surface, clientX, clientY, sourcePath);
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
    const ghostSource = connectorAnchor(event.currentTarget);
    const ghostRect = ghostSource.getBoundingClientRect();
    const sourceRect = event.currentTarget.getBoundingClientRect();
    dragPointerRef.current = { x: event.clientX, y: event.clientY };
    dragOriginStepsRef.current = normalizedSteps;
    blockGesture.current = {
      kind: "move",
      pointerId: event.pointerId,
      nodeId: stepId,
      startX: event.clientX,
      startY: event.clientY,
      dragging: false,
      sourcePath,
      selectedIds: selectedIds.has(stepId) ? selectedIds : new Set([stepId]),
      ghostWidth: ghostRect.width,
      placeholderHeight: sourceRect.height,
      ghostOffsetX: event.clientX - ghostRect.left,
      ghostOffsetY: event.clientY - ghostRect.top,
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
    dragOriginStepsRef.current = normalizedSteps;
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
      ghostWidth: rect.width,
      placeholderHeight: rect.height,
      ghostOffsetX: event.clientX - rect.left,
      ghostOffsetY: event.clientY - rect.top,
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
      setDragGhostStep(
        gesture.kind === "insert"
          ? (gesture.step ?? null)
          : (stepAtPath(normalizedSteps, gesture.sourcePath) ?? null),
      );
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
      setCurrentStepEditor(null);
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
  /** Insert a palette Step immediately; configuration belongs to the inserted Step. */
  const beginCreate = (step: ExtensionScriptStep) => {
    const nextSteps = insertStepAtTarget(workingSteps, insertionTarget, step, idForStep);
    const stepId = idForStep(step);
    const insertedPath = findPathByStepId(nextSteps, stepId, idForStep);
    const editorPath: StepPath | null =
      insertedPath &&
      step.op === "forEach" &&
      step.steps.length === 1 &&
      step.steps[0]?.op === "update"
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
    setActiveExpressionEditor(null);
    setEditorPosition(null);
  };
  const closePanel = () => {
    setCurrentStepEditor(null);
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
  return (
    <ScriptWorkbenchCanvas
      steps={renderedSteps}
      readOnly={readOnly}
      existingPath={existingPath}
      layout={blockLayout}
      canvasTransform={canvasTransform}
      canvasRevealAnimating={canvasRevealAnimating}
      draggingId={draggingId}
      dropTarget={dropTarget}
      editorKey={currentStepEditor?.stepId ?? "script-editor"}
      currentStep={currentStep}
      activeBindings={activeBindings}
      variableNames={variableNames}
      variableTypes={editorScope?.variableTypes ?? new Map()}
      targetCandidates={targetCandidates}
      validObjectIds={validObjectIds}
      connectorPath={connectorPath}
      dragGhostStep={dragGhostStep}
      dragGhostWidth={dragGhostWidth}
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
    />
  );
}

export { canEditScriptSteps };
