/**
 * The script flow: one canvas over a program, its pointer state, compiler
 * projection, viewport controls, and the screen-space Step editor that opens
 * over it.
 *
 * Rendering lives in scriptFlowNodes/scriptFlowBlocks, the editors in
 * scriptNodeEditors, the pure transitions in scriptEditorOperations, and the
 * shapes they exchange in scriptEditorTypes. What stays here is the live state
 * those parts read: the canvas transform, the drag in flight, diagnostics, and
 * the open selection.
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
} from "react";
import { pathKey as compilerPathKey } from "../../../../../core/extensions/compiler/compile.ts";
import type { FormattedScriptDiagnostic } from "../../../../../core/extensions/compiler/diagnosticMessages.ts";
import {
  entityNameForObject,
  entityTargetCandidates,
  type SemanticTargetContext,
} from "../../../../../core/extensions/compiler/entityTargets.ts";
import {
  compileEditorSteps,
  compileEnvironmentForEditor,
} from "../../../../../core/extensions/editorProgram.ts";
import type { ExtensionParameterSchema } from "../../../../../core/extensions/parameters.ts";
import { canEditScriptSteps } from "../../../../../core/extensions/scriptBlocks.ts";
import {
  analyzeStepScopes,
  type ExtensionScriptStep,
} from "../../../../../core/extensions/steps.ts";
import type { ChartObjectId } from "../../../../../core/global/chart/identity.ts";

import { publishFlowInteraction } from "./flowInteractionEvents.ts";
import { nativeDropTargetAtPoint, stepRootElements } from "./scriptDragModel.ts";
import {
  clampCanvasPan,
  clampEditorViewportPosition,
  connectorEndpoints,
  deduplicateStepBindings,
  editorConnectorPath,
  EMBEDDED_EDITOR_CONNECTOR_BEND,
  fitFlowContentToViewport,
  insertStepAtTarget,
  insertionTargetsForStep,
  interpolateCanvasTransform,
  isStepSurfacePointerTarget,
  normalizeCanvasWheelDelta,
  positionEditorInViewport,
  SCRIPT_FLOW_SCALE_MAX,
  SCRIPT_FLOW_SCALE_MIN,
  zoomCanvasTransformAtPoint,
  type CanvasTransform,
  type ClientRectLike,
  type EmbeddedEditorPosition,
  type InsertionTarget,
} from "./scriptEditorModel.ts";
import {
  findPathByStepId,
  listAtPath,
  listKeyForStep,
  moveStepsBetweenLists,
  moveStepsByIds,
  pathKey,
  removeStepAtPath,
  replaceStepAtPath,
  stepAtPath,
} from "./scriptEditorOperations.tsx";
import type {
  ActiveExpressionEditor,
  BlockLayout,
  CurrentStepEditor,
  DragGhostPosition,
  DropAnchor,
  DropTarget,
  EntityTargetCandidatesByEntity,
  ExpressionPath,
  NativeDropTarget,
  StepPath,
  StepValidationFeedback,
} from "./scriptEditorTypes.ts";
import { connectorAnchor } from "./scriptFlowBlocks.tsx";
import { forEachSourceIsInvalid } from "./scriptFlowNodes.tsx";
import { ScriptWorkbenchCanvas } from "./ScriptWorkbenchCanvas.tsx";

// Developer comparison switch: set false to compare the compact line-only preview.
const ENABLE_SCRIPT_DRAG_GHOST = true;

const FLOW_ZOOM_WHEEL_SENSITIVITY = 0.001;
const FLOW_ZOOM_RESPONSE = 0.018;
const FLOW_ZOOM_MAX_FRAME_DELTA = 64;
const FLOW_ZOOM_BUTTON_FACTOR = 1.2;
const CONNECTOR_SETTLE_FRAMES = 4;
const CONNECTOR_ENTER_FRAMES = 24;
const MAX_ANCHOR_RETRIES = 10;
const DRAG_START_THRESHOLD = 6;
const EDGE_PAN_ZONE_PX = 40;
const EDGE_PAN_MAX_SPEED_PX = 12;
const SOFT_CLOSE_FALLBACK_MS = 220;
const WHEEL_COMMIT_DEBOUNCE_MS = 120;

/** Keep text editing native while the canvas owns step-level keyboard commands. */
function isScriptTextEntryTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.matches("input, textarea, select") || target.isContentEditable)
  );
}

/** Return true when an event target lives inside an open step editor or dialog surface. */
function isInsideEditorDialog(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest("[data-editor-card='true'], [role='dialog'], [role='alertdialog']") !== null
  );
}

/** Return the session key used by one branch's independent fold state. */
function branchCollapseKey(stepId: string, branch: "then" | "else"): string {
  return `${stepId}:${branch}`;
}

/** Return true when a diagnostic statement key targets the step or any nested descendant. */
function diagnosticMatchesStepOrDescendant(diagStepId: string, targetStepKey: string): boolean {
  return diagStepId === targetStepKey || diagStepId.startsWith(`${targetStepKey}/`);
}

/** Compare two drop targets by their stable semantic anchor when available. */
function sameDropTarget(left: DropTarget | null, right: DropTarget | null): boolean {
  if (left === right) {
    return true;
  }
  if (!left || !right) {
    return false;
  }
  if (left.anchor && right.anchor) {
    return (
      left.anchor.listOwnerId === right.anchor.listOwnerId &&
      left.anchor.branch === right.anchor.branch &&
      left.anchor.anchorStepId === right.anchor.anchorStepId &&
      left.anchor.position === right.anchor.position
    );
  }
  return left.listKey === right.listKey && left.index === right.index;
}

/** Collect every step id in `rootIds` plus all nested descendant step ids. */
function collectDescendantStepIds(
  steps: readonly ExtensionScriptStep[],
  rootIds: ReadonlySet<string>,
  idForStep: (step: ExtensionScriptStep) => string,
): ReadonlySet<string> {
  const excluded = new Set<string>();
  const visit = (list: readonly ExtensionScriptStep[], insideSelected: boolean) => {
    for (const step of list) {
      const id = idForStep(step);
      const active = insideSelected || rootIds.has(id);
      if (active) {
        excluded.add(id);
      }
      if (step.op === "if") {
        visit(step.then, active);
        if (step.else) {
          visit(step.else, active);
        }
      } else if (
        step.op === "repeat" ||
        step.op === "forEach" ||
        step.op === "for" ||
        step.op === "while"
      ) {
        visit(step.steps, active);
      }
    }
  };
  visit(steps, false);
  return excluded;
}

/** Resolve a palette drop anchor against the pre-drag step tree without index drift. */
function resolveInsertionTargetFromAnchor(
  baseSteps: readonly ExtensionScriptStep[],
  anchor: DropAnchor,
  idForStep: (step: ExtensionScriptStep) => string,
): InsertionTarget {
  const ownerPath =
    anchor.listOwnerId !== null ? findPathByStepId(baseSteps, anchor.listOwnerId, idForStep) : [];
  const branch = anchor.listOwnerId !== null ? anchor.branch : "root";
  const list = listAtPath(baseSteps, ownerPath ?? [], branch);
  let insertAt = list.length;
  if (anchor.anchorStepId !== null) {
    const anchorIndex = list.findIndex((candidate) => idForStep(candidate) === anchor.anchorStepId);
    if (anchorIndex >= 0) {
      insertAt = anchor.position === "after" ? anchorIndex + 1 : anchorIndex;
    } else if (anchor.position === "start") {
      insertAt = 0;
    } else if (anchor.fallbackIndex !== undefined) {
      insertAt = anchor.fallbackIndex;
    }
  } else if (anchor.position === "start") {
    insertAt = 0;
  } else if (anchor.position === "end") {
    insertAt = list.length;
  } else if (anchor.fallbackIndex !== undefined) {
    insertAt = anchor.fallbackIndex;
  }
  return {
    listOwner: ownerPath !== null ? anchor.listOwnerId : null,
    branch: ownerPath !== null ? branch : "root",
    index: Math.max(0, Math.min(insertAt, list.length)),
  };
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
    })
    .filter((rect) => rect.width > 0 && rect.height > 0);
}

/** Measure the bounding rectangle of all rendered steps in canvas world coordinates. */
function measureContentWorldBounds(
  surface: HTMLElement,
  currentScale: number,
): ClientRectLike | null {
  const surfaceRect = surface.getBoundingClientRect();
  const renderedScale =
    surface.offsetWidth > 0 ? surfaceRect.width / surface.offsetWidth : currentScale;
  const safeScale = Number.isFinite(renderedScale) && renderedScale > 0 ? renderedScale : 1;
  const contentRects = [...stepRootElements(surface).values()]
    .map((element) => element.getBoundingClientRect())
    .filter((rect) => rect.width > 0 && rect.height > 0);
  if (contentRects.length === 0) {
    return null;
  }
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const rect of contentRects) {
    left = Math.min(left, rect.left);
    top = Math.min(top, rect.top);
    right = Math.max(right, rect.right);
    bottom = Math.max(bottom, rect.bottom);
  }
  return {
    left: (left - surfaceRect.left) / safeScale,
    top: (top - surfaceRect.top) / safeScale,
    width: (right - left) / safeScale,
    height: (bottom - top) / safeScale,
  };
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

/** Props for the interactive script block flow editor. */
export interface ScriptBlockEditorProps {
  readonly steps: readonly ExtensionScriptStep[];
  readonly language: string;
  readonly readOnly?: boolean;
  readonly validObjectIds?: ReadonlySet<ChartObjectId>;
  readonly parameters?: ExtensionParameterSchema;
  readonly chartLines?: readonly { readonly index: number; readonly name?: string }[];
  readonly onChange?: (steps: readonly ExtensionScriptStep[]) => void;
  readonly onDirtyChange?: (dirty: boolean) => void;
  readonly onDiagnosticsChange?: (diagnostics: readonly FormattedScriptDiagnostic[]) => void;
  readonly actionHost?: HTMLElement | null;
  readonly canUndo?: boolean;
  readonly canRedo?: boolean;
  readonly onUndo?: () => void;
  readonly onRedo?: () => void;
}

/** Renders the product-owned flow graph and its screen-space node editor. */
export function ScriptBlockEditor({
  steps,
  language: unusedLanguage,
  readOnly = false,
  validObjectIds,
  parameters,
  chartLines,
  onChange,
  onDirtyChange,
  onDiagnosticsChange,
  actionHost,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
}: ScriptBlockEditorProps) {
  void unusedLanguage;
  const normalizedSteps = steps;
  const [currentStepEditor, setCurrentStepEditor] = useState<CurrentStepEditor | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [canvasTransform, setCanvasTransform] = useState<CanvasTransform>({
    x: 0,
    y: 0,
    scale: 1,
  });
  const [viewportBounds, setViewportBounds] = useState<{
    readonly width: number;
    readonly height: number;
  }>({ width: 0, height: 0 });
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [draggingIds, setDraggingIds] = useState<ReadonlySet<string>>(() => new Set());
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
  const [pendingDiscardAction, setPendingDiscardAction] = useState<(() => void) | null>(null);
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
  const editorContainerRef = useRef<HTMLDivElement | null>(null);
  const flowViewportRef = useRef<HTMLDivElement | null>(null);
  const flowSurfaceRef = useRef<HTMLDivElement | null>(null);
  const editorDirtyRef = useRef(false);
  const closeFallbackTimerRef = useRef<number | null>(null);
  const wheelCommitTimerRef = useRef<number | null>(null);
  const panRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
    captureTarget: HTMLElement;
    startedOnBlank: boolean;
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
  const dragOriginStepsRef = useRef<readonly ExtensionScriptStep[] | null>(null);
  const dropTargetRef = useRef<NativeDropTarget | null>(null);
  const dragPointerRef = useRef({ x: 0, y: 0 });
  const dragGhostFrameRef = useRef<number | null>(null);
  const dragMoveFrameRef = useRef<number | null>(null);
  const dragLayoutSnapshotRef = useRef<Map<string, { left: number; top: number }> | null>(null);
  const dragFlipElementsRef = useRef<HTMLElement[]>([]);
  const nativePointerMoveRef = useRef<(event: PointerEvent) => void>(() => undefined);
  const nativePointerUpRef = useRef<(event: PointerEvent) => void>(() => undefined);
  const nativePointerCancelRef = useRef<(event: PointerEvent) => void>(() => undefined);
  const refreshConnectorRef = useRef<(() => void) | null>(null);
  const canvasTransformRef = useRef(canvasTransform);
  const canvasZoomTargetRef = useRef(canvasTransform);
  const canvasZoomFrameRef = useRef<number | null>(null);
  const canvasZoomLastFrameTimeRef = useRef<number | null>(null);
  const hasFittedNonEmptyRef = useRef(false);
  const hasUserTransformedRef = useRef(false);
  const lastViewportSizeRef = useRef({ width: 0, height: 0 });

  const idForStep = useCallback(
    (step: ExtensionScriptStep): string => {
      const objectStep = step as object;
      const existing = stepIdRegistry.get(objectStep);
      if (existing) {
        return existing;
      }
      const id = `script-step-${nextStepId.value++}`;
      stepIdRegistry.set(objectStep, id);
      return id;
    },
    [nextStepId, stepIdRegistry],
  );

  const clampCurrentCanvasTransform = useCallback((transform: CanvasTransform): CanvasTransform => {
    const viewport = flowViewportRef.current;
    const surface = flowSurfaceRef.current;
    if (!viewport || !surface) {
      return transform;
    }
    const viewportRect = viewport.getBoundingClientRect();
    const contentWorld = measureContentWorldBounds(surface, canvasTransformRef.current.scale);
    return clampCanvasPan(
      transform,
      { width: viewportRect.width, height: viewportRect.height },
      contentWorld,
    );
  }, []);

  const commitCanvasTransform = useCallback((nextTransform: CanvasTransform) => {
    if (canvasZoomFrameRef.current !== null) {
      window.cancelAnimationFrame(canvasZoomFrameRef.current);
      canvasZoomFrameRef.current = null;
      canvasZoomLastFrameTimeRef.current = null;
    }
    canvasTransformRef.current = nextTransform;
    canvasZoomTargetRef.current = nextTransform;
    paintCanvasTransform(flowSurfaceRef.current, nextTransform);
    setCanvasTransform(nextTransform);
    refreshConnectorRef.current?.();
  }, []);

  const fitCanvasToViewport = useCallback(
    (maxScale = 1): boolean => {
      const viewport = flowViewportRef.current;
      const surface = flowSurfaceRef.current;
      if (!viewport || !surface) {
        return false;
      }
      const viewportRect = viewport.getBoundingClientRect();
      if (viewportRect.width <= 0 || viewportRect.height <= 0) {
        return false;
      }
      const contentRects = [...stepRootElements(surface).values()]
        .map((element) => element.getBoundingClientRect())
        .filter((rect) => rect.width > 0 && rect.height > 0);
      if (contentRects.length === 0) {
        return false;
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
        32,
        SCRIPT_FLOW_SCALE_MIN,
        maxScale,
      );
      hasFittedNonEmptyRef.current = true;
      commitCanvasTransform(nextTransform);
      return true;
    },
    [commitCanvasTransform],
  );

  const resetCanvasZoom = useCallback(() => {
    hasUserTransformedRef.current = false;
    const fitted = fitCanvasToViewport(1);
    if (!fitted) {
      commitCanvasTransform({ x: 0, y: 0, scale: 1 });
      return;
    }
    const viewport = flowViewportRef.current;
    const surface = flowSurfaceRef.current;
    if (!viewport || !surface) {
      return;
    }
    const viewportRect = viewport.getBoundingClientRect();
    const contentWorld = measureContentWorldBounds(surface, canvasTransformRef.current.scale);
    if (!contentWorld) {
      commitCanvasTransform({ x: 0, y: 0, scale: 1 });
      return;
    }
    const centered = clampCanvasPan(
      {
        scale: 1,
        x: (viewportRect.width - contentWorld.width) / 2 - contentWorld.left,
        y: 32 - contentWorld.top,
      },
      { width: viewportRect.width, height: viewportRect.height },
      contentWorld,
    );
    commitCanvasTransform(centered);
  }, [commitCanvasTransform, fitCanvasToViewport]);

  const handleFitView = useCallback(() => {
    hasUserTransformedRef.current = false;
    if (!fitCanvasToViewport(1)) {
      commitCanvasTransform({ x: 0, y: 0, scale: 1 });
    }
  }, [commitCanvasTransform, fitCanvasToViewport]);

  const runCanvasZoomFrame = useCallback((timestamp: number) => {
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
    refreshConnectorRef.current?.();
    if (settled) {
      setCanvasTransform(committedTransform);
      canvasZoomFrameRef.current = null;
      canvasZoomLastFrameTimeRef.current = null;
      return;
    }
    canvasZoomFrameRef.current = window.requestAnimationFrame(runCanvasZoomFrame);
  }, []);

  const startCanvasZoomAnimation = useCallback(() => {
    if (canvasZoomFrameRef.current !== null) {
      return;
    }
    canvasZoomLastFrameTimeRef.current = null;
    canvasZoomFrameRef.current = window.requestAnimationFrame(runCanvasZoomFrame);
  }, [runCanvasZoomFrame]);

  const zoomCanvasByFactor = useCallback(
    (factor: number) => {
      const viewport = flowViewportRef.current;
      if (!viewport) {
        return;
      }
      hasUserTransformedRef.current = true;
      const bounds = viewport.getBoundingClientRect();
      const pointer = { x: bounds.width / 2, y: bounds.height / 2 };
      const deltaY = -Math.log(factor) / FLOW_ZOOM_WHEEL_SENSITIVITY;
      const nextTarget = clampCurrentCanvasTransform(
        zoomCanvasTransformAtPoint(
          canvasZoomTargetRef.current,
          pointer,
          deltaY,
          SCRIPT_FLOW_SCALE_MIN,
          SCRIPT_FLOW_SCALE_MAX,
          FLOW_ZOOM_WHEEL_SENSITIVITY,
        ),
      );
      canvasZoomTargetRef.current = nextTarget;
      startCanvasZoomAnimation();
    },
    [clampCurrentCanvasTransform, startCanvasZoomAnimation],
  );

  const zoomInCanvas = useCallback(
    () => zoomCanvasByFactor(FLOW_ZOOM_BUTTON_FACTOR),
    [zoomCanvasByFactor],
  );
  const zoomOutCanvas = useCallback(
    () => zoomCanvasByFactor(1 / FLOW_ZOOM_BUTTON_FACTOR),
    [zoomCanvasByFactor],
  );

  useLayoutEffect(() => {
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

  // Fit on initial mount once steps exist, and automatically when first steps are added to an empty script.
  useLayoutEffect(() => {
    if (hasFittedNonEmptyRef.current || normalizedSteps.length === 0) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      fitCanvasToViewport(1);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [fitCanvasToViewport, normalizedSteps.length]);

  // Observe viewport size changes (e.g., inspector expand/collapse) to re-fit or keep content and card visible.
  useEffect(() => {
    const viewport = flowViewportRef.current;
    if (!viewport) {
      return;
    }
    const updateViewportMetrics = () => {
      const rect = viewport.getBoundingClientRect();
      const width = Math.round(rect.width);
      const height = Math.round(rect.height);
      if (width <= 0 || height <= 0) {
        return;
      }
      const previous = lastViewportSizeRef.current;
      const changedSignificantly =
        previous.width > 0 &&
        previous.height > 0 &&
        (Math.abs(width - previous.width) > 24 || Math.abs(height - previous.height) > 24);
      lastViewportSizeRef.current = { width, height };
      setViewportBounds((current) =>
        current.width === width && current.height === height ? current : { width, height },
      );
      if (changedSignificantly) {
        if (!hasUserTransformedRef.current) {
          fitCanvasToViewport(1);
        } else {
          const clamped = clampCurrentCanvasTransform(canvasTransformRef.current);
          if (
            Math.abs(clamped.x - canvasTransformRef.current.x) > 0.5 ||
            Math.abs(clamped.y - canvasTransformRef.current.y) > 0.5
          ) {
            commitCanvasTransform(clamped);
          }
        }
      } else if (!hasFittedNonEmptyRef.current && normalizedSteps.length > 0) {
        fitCanvasToViewport(1);
      }
      const card = viewport.querySelector<HTMLElement>("[data-editor-card='true']");
      if (card) {
        setEditorPosition((current) =>
          current
            ? clampEditorViewportPosition(
                current,
                { width, height },
                card.offsetWidth || 360,
                card.offsetHeight || 320,
              )
            : current,
        );
      }
    };
    updateViewportMetrics();
    const observer = new ResizeObserver(() => {
      updateViewportMetrics();
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [
    clampCurrentCanvasTransform,
    commitCanvasTransform,
    fitCanvasToViewport,
    normalizedSteps.length,
  ]);

  // Native non-passive wheel handler: plain scroll pans, Shift+wheel pans horizontally, Ctrl/Meta+wheel zooms.
  useEffect(() => {
    const viewport = flowViewportRef.current;
    if (!viewport) {
      return;
    }
    const onNativeWheel = (event: WheelEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (
        target?.closest(
          "[data-editor-card='true'], .redux-script-node-palette, .redux-script-canvas-controls",
        )
      ) {
        return;
      }
      event.preventDefault();
      hasUserTransformedRef.current = true;
      const bounds = viewport.getBoundingClientRect();
      if (event.ctrlKey || event.metaKey) {
        const pointer = {
          x: event.clientX - bounds.left,
          y: event.clientY - bounds.top,
        };
        const deltaY = normalizeCanvasWheelDelta(event.deltaY, event.deltaMode, bounds.height);
        const nextTarget = clampCurrentCanvasTransform(
          zoomCanvasTransformAtPoint(
            canvasZoomTargetRef.current,
            pointer,
            deltaY,
            SCRIPT_FLOW_SCALE_MIN,
            SCRIPT_FLOW_SCALE_MAX,
            FLOW_ZOOM_WHEEL_SENSITIVITY,
          ),
        );
        canvasZoomTargetRef.current = nextTarget;
        startCanvasZoomAnimation();
        return;
      }
      const rawDeltaX = normalizeCanvasWheelDelta(event.deltaX, event.deltaMode, bounds.width);
      const rawDeltaY = normalizeCanvasWheelDelta(event.deltaY, event.deltaMode, bounds.height);
      const panX = event.shiftKey && Math.abs(rawDeltaX) < 0.5 ? -rawDeltaY : -rawDeltaX;
      const panY = event.shiftKey && Math.abs(rawDeltaX) < 0.5 ? 0 : -rawDeltaY;
      const nextTransform = clampCurrentCanvasTransform({
        ...canvasTransformRef.current,
        x: canvasTransformRef.current.x + panX,
        y: canvasTransformRef.current.y + panY,
      });
      if (canvasZoomFrameRef.current !== null) {
        window.cancelAnimationFrame(canvasZoomFrameRef.current);
        canvasZoomFrameRef.current = null;
        canvasZoomLastFrameTimeRef.current = null;
      }
      canvasTransformRef.current = nextTransform;
      canvasZoomTargetRef.current = nextTransform;
      paintCanvasTransform(flowSurfaceRef.current, nextTransform);
      refreshConnectorRef.current?.();
      if (wheelCommitTimerRef.current !== null) {
        window.clearTimeout(wheelCommitTimerRef.current);
      }
      wheelCommitTimerRef.current = window.setTimeout(() => {
        wheelCommitTimerRef.current = null;
        setCanvasTransform(canvasTransformRef.current);
      }, WHEEL_COMMIT_DEBOUNCE_MS);
    };
    viewport.addEventListener("wheel", onNativeWheel, { passive: false });
    return () => {
      viewport.removeEventListener("wheel", onNativeWheel);
      if (wheelCommitTimerRef.current !== null) {
        window.clearTimeout(wheelCommitTimerRef.current);
        wheelCommitTimerRef.current = null;
      }
    };
  }, [clampCurrentCanvasTransform, startCanvasZoomAnimation]);

  useEffect(() => {
    return () => {
      if (canvasZoomFrameRef.current !== null) {
        window.cancelAnimationFrame(canvasZoomFrameRef.current);
      }
      if (closeFallbackTimerRef.current !== null) {
        window.clearTimeout(closeFallbackTimerRef.current);
      }
      if (wheelCommitTimerRef.current !== null) {
        window.clearTimeout(wheelCommitTimerRef.current);
      }
      if (dragMoveFrameRef.current !== null) {
        window.cancelAnimationFrame(dragMoveFrameRef.current);
      }
      if (dragGhostFrameRef.current !== null) {
        window.cancelAnimationFrame(dragGhostFrameRef.current);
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

  const clearActiveDragState = useCallback(() => {
    if (blockGesture.current) {
      releasePointerCapture(blockGesture.current);
    }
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
    setDraggingIds(new Set());
    dragLayoutSnapshotRef.current = null;
    clearDragFlip();
    if (dragGhostFrameRef.current !== null) {
      window.cancelAnimationFrame(dragGhostFrameRef.current);
      dragGhostFrameRef.current = null;
    }
    if (dragMoveFrameRef.current !== null) {
      window.cancelAnimationFrame(dragMoveFrameRef.current);
      dragMoveFrameRef.current = null;
    }
  }, [clearDragFlip]);

  useEffect(() => {
    const cancelPointerGestures = () => {
      if (panRef.current) {
        if (panRef.current.captureTarget.hasPointerCapture(panRef.current.pointerId)) {
          panRef.current.captureTarget.releasePointerCapture(panRef.current.pointerId);
        }
        panRef.current = null;
        setCanvasTransform(canvasTransformRef.current);
      }
      suppressClickId.current = null;
      clearActiveDragState();
    };
    window.addEventListener("blur", cancelPointerGestures);
    return () => window.removeEventListener("blur", cancelPointerGestures);
  }, [clearActiveDragState]);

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
    if (target.anchor) {
      return moveStepsByIds(dragBaseSteps, gesture.selectedIds, target.anchor, idForStep);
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

  const compileEnvironment = useMemo(() => compileEnvironmentForEditor(parameters), [parameters]);
  const parameterNames = useMemo(() => Object.keys(parameters?.parameters ?? {}), [parameters]);
  const scopeInfo = useMemo(() => analyzeStepScopes(workingSteps), [workingSteps]);
  const compilerResult = useMemo(() => {
    try {
      return compileEditorSteps(workingSteps, compileEnvironment);
    } catch {
      return null;
    }
  }, [workingSteps, compileEnvironment]);

  const onDiagnosticsChangeRef = useRef(onDiagnosticsChange);
  onDiagnosticsChangeRef.current = onDiagnosticsChange;

  useEffect(() => {
    onDiagnosticsChangeRef.current?.(compilerResult?.formattedDiagnostics ?? []);
  }, [compilerResult]);

  const diagnosticsByStepId = useMemo(() => {
    const map = new Map<string, FormattedScriptDiagnostic[]>();
    if (!compilerResult) {
      return map;
    }
    for (const diagnostic of compilerResult.formattedDiagnostics) {
      const step = compilerResult.stepsByPath.get(diagnostic.location.stepId);
      if (!step) {
        continue;
      }
      const stepId = idForStep(step);
      const list = map.get(stepId);
      if (list) {
        list.push(diagnostic);
      } else {
        map.set(stepId, [diagnostic]);
      }
    }
    return map;
  }, [compilerResult, idForStep]);

  const legacyScopeInvalidIds = useMemo(
    () =>
      new Set(
        [...scopeInfo.entries()]
          .filter(([, info]) => info.issues.length > 0)
          .map(([step]) => idForStep(step)),
      ),
    [scopeInfo, idForStep],
  );

  const scopeInvalidIds = useMemo(() => {
    if (!compilerResult) {
      return legacyScopeInvalidIds;
    }
    if (compilerResult.canExecute) {
      return new Set<string>();
    }
    const invalid = new Set<string>(legacyScopeInvalidIds);
    for (const [step, record] of compilerResult.statements.entries()) {
      if (record.state !== "valid") {
        invalid.add(idForStep(step));
      }
    }
    for (const stepId of diagnosticsByStepId.keys()) {
      invalid.add(stepId);
    }
    return invalid;
  }, [compilerResult, diagnosticsByStepId, idForStep, legacyScopeInvalidIds]);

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

  const currentStatementRecord = currentStep
    ? compilerResult?.statements.get(currentStep)
    : undefined;
  const targetContext = useMemo<SemanticTargetContext>(
    () => ({ includeSelection: true, lines: chartLines }),
    [chartLines],
  );
  const targetCandidatesByEntity = useMemo<EntityTargetCandidatesByEntity>(
    () => ({
      line: entityTargetCandidates(currentStatementRecord, "line", targetContext),
      note: entityTargetCandidates(currentStatementRecord, "note", targetContext),
      event: entityTargetCandidates(currentStatementRecord, "event", targetContext),
    }),
    [currentStatementRecord, targetContext],
  );
  const targetCandidates = useMemo(() => {
    if (!currentStep) {
      return [];
    }
    if (currentStep.op === "create" || currentStep.op === "update" || currentStep.op === "delete") {
      return targetCandidatesByEntity[entityNameForObject(currentStep.object)];
    }
    return [
      ...targetCandidatesByEntity.line,
      ...targetCandidatesByEntity.note,
      ...targetCandidatesByEntity.event,
    ];
  }, [currentStep, targetCandidatesByEntity]);

  const currentStepDiagnostics = useMemo<readonly FormattedScriptDiagnostic[]>(() => {
    if (!currentStep || !compilerResult) {
      return [];
    }
    const stepPath = compilerResult.stepPaths.get(currentStep);
    if (!stepPath) {
      return [];
    }
    const stepKey = compilerPathKey(stepPath);
    return compilerResult.formattedDiagnostics.filter((item) =>
      diagnosticMatchesStepOrDescendant(item.location.stepId, stepKey),
    );
  }, [compilerResult, currentStep]);

  const editorVisible = Boolean(currentStep);
  const editorPositionReady = editorPosition !== null;
  const editorDetached = editorPosition?.detached ?? false;

  const handleEditorDirtyChange = useCallback(
    (dirty: boolean) => {
      editorDirtyRef.current = dirty;
      onDirtyChange?.(dirty);
    },
    [onDirtyChange],
  );

  const focusEditorCanvas = useCallback(() => {
    const container = editorContainerRef.current;
    if (!container) {
      return;
    }
    const active = document.activeElement;
    if (!active || active === document.body || active.closest("[data-editor-card='true']")) {
      container.focus({ preventScroll: true });
    }
  }, []);

  const closePanel = useCallback(() => {
    if (closeFallbackTimerRef.current !== null) {
      window.clearTimeout(closeFallbackTimerRef.current);
      closeFallbackTimerRef.current = null;
    }
    editorDirtyRef.current = false;
    onDirtyChange?.(false);
    setPendingDiscardAction(null);
    setCurrentStepEditor(null);
    setEditorClosing(false);
    setActiveId(null);
    setActiveExpressionEditor(null);
    setEditorPosition(null);
    focusEditorCanvas();
  }, [focusEditorCanvas, onDirtyChange]);

  const requestSoftCloseEditor = useCallback(() => {
    if (!currentStepEditor) {
      return;
    }
    if (closeFallbackTimerRef.current !== null) {
      window.clearTimeout(closeFallbackTimerRef.current);
      closeFallbackTimerRef.current = null;
    }
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
    if (prefersReducedMotion) {
      closePanel();
      return;
    }
    setEditorClosing(true);
    setActiveExpressionEditor(null);
    closeFallbackTimerRef.current = window.setTimeout(() => {
      closeFallbackTimerRef.current = null;
      closePanel();
    }, SOFT_CLOSE_FALLBACK_MS);
  }, [closePanel, currentStepEditor]);

  const guardUnsavedChanges = useCallback(
    (action: () => void) => {
      if (editorVisible && !readOnly && editorDirtyRef.current) {
        setPendingDiscardAction(() => action);
        return;
      }
      action();
    },
    [editorVisible, readOnly],
  );

  const handleKeepEditing = useCallback(() => {
    setPendingDiscardAction(null);
  }, []);

  const handleDiscardEdits = useCallback(() => {
    const pending = pendingDiscardAction;
    editorDirtyRef.current = false;
    onDirtyChange?.(false);
    setPendingDiscardAction(null);
    pending?.();
  }, [onDirtyChange, pendingDiscardAction]);

  // Position the unscaled editor card in viewport screen space without clipping or frame-1 jump.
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
    let retries = 0;
    const positionCard = () => {
      const viewport = flowViewportRef.current;
      const surface = flowSurfaceRef.current;
      if (!viewport || !surface) {
        retries += 1;
        if (retries < MAX_ANCHOR_RETRIES) {
          frame = window.requestAnimationFrame(positionCard);
        }
        return;
      }
      const node = activeId
        ? surface.querySelector<HTMLElement>(
            `[data-script-step-id="${activeId}"], [data-script-editor-anchor-id="${activeId}"]`,
          )
        : null;
      if (!node) {
        retries += 1;
        if (retries < MAX_ANCHOR_RETRIES) {
          frame = window.requestAnimationFrame(positionCard);
        }
        return;
      }
      const viewportRect = viewport.getBoundingClientRect();
      if (viewportRect.width <= 0 || viewportRect.height <= 0) {
        return;
      }
      const obstacleRects = readEditorObstacleRects(surface, node);
      const nodeRect = connectorAnchor(node).getBoundingClientRect();
      const card = viewport.querySelector<HTMLElement>("[data-editor-card='true']");
      const cardWidth =
        card && card.offsetWidth > 0
          ? card.offsetWidth
          : Math.min(420, Math.max(240, viewportRect.width - 16));
      const cardHeight =
        card && card.offsetHeight > 0
          ? card.offsetHeight
          : Math.min(440, Math.max(220, viewportRect.height - 16));
      const nextPosition = positionEditorInViewport(
        nodeRect,
        viewportRect,
        cardWidth,
        cardHeight,
        obstacleRects,
      );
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
  }, [
    actionHost,
    activeId,
    collapsedBranchIds,
    collapsedScopeIds,
    editorDetached,
    editorDragging,
    editorPositionReady,
    editorVisible,
    viewportBounds.height,
    viewportBounds.width,
    workingSteps,
  ]);

  // Connect the canvas step anchor and screen-space editor card across all four sides.
  useEffect(() => {
    if (!editorPositionReady || !editorVisible) {
      refreshConnectorRef.current = null;
      const frame = window.requestAnimationFrame(() => setConnectorPath(null));
      return () => window.cancelAnimationFrame(frame);
    }
    let frame = 0;
    let retries = 0;
    let framesRemaining = CONNECTOR_SETTLE_FRAMES;
    let enterFramesRemaining = CONNECTOR_ENTER_FRAMES;
    let lastGeometryKey: string | null = null;
    const updateConnector = () => {
      const viewport = flowViewportRef.current;
      const surface = flowSurfaceRef.current;
      const card = viewport?.querySelector<HTMLElement>("[data-editor-card='true']");
      const node = activeId
        ? surface?.querySelector<HTMLElement>(
            `[data-script-step-id="${activeId}"], [data-script-editor-anchor-id="${activeId}"]`,
          )
        : null;
      if (!viewport || !surface || !card || !node) {
        setConnectorPath((current) => (current === null ? current : null));
        retries += 1;
        if (editorVisible && retries < MAX_ANCHOR_RETRIES) {
          frame = window.requestAnimationFrame(updateConnector);
        }
        return;
      }
      retries = 0;
      const surfaceRect = surface.getBoundingClientRect();
      const nodeRect = connectorAnchor(node).getBoundingClientRect();
      const cardRect = card.getBoundingClientRect();
      const renderedScale =
        surface.offsetWidth > 0
          ? surfaceRect.width / surface.offsetWidth
          : canvasTransformRef.current.scale;
      const safeScale = Number.isFinite(renderedScale) && renderedScale > 0 ? renderedScale : 1;
      const nodeCanvasRect: ClientRectLike = {
        left: (nodeRect.left - surfaceRect.left) / safeScale,
        top: (nodeRect.top - surfaceRect.top) / safeScale,
        width: nodeRect.width / safeScale,
        height: nodeRect.height / safeScale,
      };
      const cardCanvasRect: ClientRectLike = {
        left: (cardRect.left - surfaceRect.left) / safeScale,
        top: (cardRect.top - surfaceRect.top) / safeScale,
        width: cardRect.width / safeScale,
        height: cardRect.height / safeScale,
      };
      const endpoints = connectorEndpoints(nodeCanvasRect, cardCanvasRect);
      const geometryKey = [
        safeScale,
        endpoints.startSide,
        endpoints.endSide,
        endpoints.start.x,
        endpoints.start.y,
        endpoints.end.x,
        endpoints.end.y,
      ]
        .map((value) => (typeof value === "number" ? Math.round(value * 2) / 2 : value))
        .join("|");
      if (geometryKey !== lastGeometryKey) {
        lastGeometryKey = geometryKey;
        const nextPath = editorConnectorPath(
          endpoints.start,
          endpoints.end,
          EMBEDDED_EDITOR_CONNECTOR_BEND,
          [],
          "direct",
          endpoints,
        );
        setConnectorPath((current) => (current === nextPath ? current : nextPath));
      }
      framesRemaining -= 1;
      enterFramesRemaining -= 1;
      if (editorDragging || framesRemaining > 0 || enterFramesRemaining > 0) {
        frame = window.requestAnimationFrame(updateConnector);
      }
    };
    refreshConnectorRef.current = () => {
      window.cancelAnimationFrame(frame);
      framesRemaining = 1;
      frame = window.requestAnimationFrame(updateConnector);
    };
    const card = flowViewportRef.current?.querySelector<HTMLElement>("[data-editor-card='true']");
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
      const currentViewport = flowViewportRef.current;
      const currentCard = currentViewport?.querySelector<HTMLElement>("[data-editor-card='true']");
      if (
        currentViewport &&
        currentCard &&
        currentCard.offsetWidth > 0 &&
        currentCard.offsetHeight > 0
      ) {
        const rect = currentViewport.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          setEditorPosition((current) => {
            if (!current) {
              return current;
            }
            const clamped = clampEditorViewportPosition(
              current,
              { width: rect.width, height: rect.height },
              currentCard.offsetWidth,
              currentCard.offsetHeight,
            );
            return Math.abs(current.x - clamped.x) < 0.5 && Math.abs(current.y - clamped.y) < 0.5
              ? current
              : clamped;
          });
        }
      }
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
      refreshConnectorRef.current = null;
      observer.disconnect();
      card?.removeEventListener("animationstart", refreshAfterAnimation);
      card?.removeEventListener("animationend", refreshAfterAnimation);
      card?.removeEventListener("animationcancel", refreshAfterAnimation);
      window.cancelAnimationFrame(frame);
    };
  }, [
    activeId,
    canvasTransform.scale,
    canvasTransform.x,
    canvasTransform.y,
    editorDragging,
    editorPosition?.x,
    editorPosition?.y,
    editorPositionReady,
    editorVisible,
    viewportBounds.height,
    viewportBounds.width,
  ]);

  const handleEditorPositionChange = useCallback((nextPosition: EmbeddedEditorPosition) => {
    const viewport = flowViewportRef.current;
    if (!viewport) {
      setEditorPosition(nextPosition);
      return;
    }
    const viewportRect = viewport.getBoundingClientRect();
    const card = viewport.querySelector<HTMLElement>("[data-editor-card='true']");
    const clamped = clampEditorViewportPosition(
      nextPosition,
      { width: viewportRect.width, height: viewportRect.height },
      card?.offsetWidth || 360,
      card?.offsetHeight || 320,
    );
    setEditorPosition(clamped);
  }, []);

  const openStepForEdit = useCallback(
    (path: StepPath, expressionPath?: ExpressionPath) => {
      if (closeFallbackTimerRef.current !== null) {
        window.clearTimeout(closeFallbackTimerRef.current);
        closeFallbackTimerRef.current = null;
      }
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
        editorDirtyRef.current = false;
        onDirtyChange?.(false);
        setEditorPosition(null);
      }
      const nextExpressionPath = expressionPath ?? null;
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
    },
    [existingPath, idForStep, onDirtyChange, workingSteps],
  );

  const onBlockClick = (path: StepPath, stepId: string, event: ReactMouseEvent<HTMLElement>) => {
    if (suppressClickId.current === stepId) {
      suppressClickId.current = null;
      return false;
    }
    const modifier = event.shiftKey || event.ctrlKey || event.metaKey;
    const anchorEl =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-expression-anchor]")
        : null;
    const clickedExpressionAnchor = anchorEl !== null;
    const sameOpenStep =
      editorVisible && existingPath !== null && pathKey(existingPath) === pathKey(path);

    if (
      editorVisible &&
      !readOnly &&
      editorDirtyRef.current &&
      !(sameOpenStep && clickedExpressionAnchor && !modifier)
    ) {
      const anchorPart = anchorEl?.dataset.expressionAnchor;
      const shiftKey = event.shiftKey;
      const ctrlOrMeta = event.ctrlKey || event.metaKey;
      guardUnsavedChanges(() => {
        if (!modifier && sameOpenStep) {
          closePanel();
          return;
        }
        if (modifier) {
          if (shiftKey && activeId) {
            const activeRangePath = findPathByStepId(workingSteps, activeId, idForStep);
            if (activeRangePath && listKeyForStep(activeRangePath) === listKeyForStep(path)) {
              const list = listAtPath(
                workingSteps,
                path.slice(0, -1),
                path[path.length - 1]?.branch ?? "root",
              );
              const low = Math.min(
                activeRangePath[activeRangePath.length - 1]?.index ?? 0,
                path[path.length - 1]?.index ?? 0,
              );
              const high = Math.max(
                activeRangePath[activeRangePath.length - 1]?.index ?? 0,
                path[path.length - 1]?.index ?? 0,
              );
              setSelectedIds(new Set(list.slice(low, high + 1).map(idForStep)));
            } else {
              setSelectedIds(new Set([stepId]));
            }
          } else if (ctrlOrMeta) {
            setSelectedIds((current) => {
              const next = new Set(current);
              if (next.has(stepId)) {
                next.delete(stepId);
              } else {
                next.add(stepId);
              }
              return next;
            });
          }
          requestSoftCloseEditor();
          setPaletteOpen(false);
          setActiveId(stepId);
          return;
        }
        setSelectedIds(new Set([stepId]));
        openStepForEdit(path, anchorPart ? [anchorPart as ExpressionPath[number]] : undefined);
      });
      return false;
    }

    if (!modifier && sameOpenStep) {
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
    publishFlowInteraction({
      kind: "select",
      surface: "step",
      source: stepId,
      target: pathKey(path) || "root",
    });
    if (modifier) {
      requestSoftCloseEditor();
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
    const gesture = blockGesture.current;
    const dragBaseSteps = dragOriginStepsRef.current ?? workingSteps;
    const excludedOwnerIds =
      gesture?.kind === "move"
        ? collectDescendantStepIds(dragBaseSteps, gesture.selectedIds, idForStep)
        : undefined;
    const currentSourcePath =
      draggingId && gesture?.kind === "move"
        ? (findPathByStepId(renderedSteps, draggingId, idForStep) ?? sourcePath)
        : sourcePath;
    return nativeDropTargetAtPoint(surface, clientX, clientY, currentSourcePath, excludedOwnerIds);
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
      ? [...surface.querySelectorAll<HTMLElement>("[data-script-drop-slot]")].find((slot) =>
          slot.classList.contains("is-drag-target"),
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
      selectedIds: selectedIds.has(stepId) ? new Set(selectedIds) : new Set([stepId]),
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
      const targetPathLabel = `${pathKey(target.pathPrefix) || "root"}:${target.index}`;
      if (gesture.kind === "insert" && gesture.step) {
        const insertion: InsertionTarget = target.anchor
          ? resolveInsertionTargetFromAnchor(dragBaseSteps, target.anchor, idForStep)
          : {
              listOwner: target.pathPrefix.length
                ? idForStep(stepAtPath(dragBaseSteps, target.pathPrefix) as ExtensionScriptStep)
                : null,
              branch: target.branch,
              index: target.index,
            };
        nextSteps = insertStepAtTarget(dragBaseSteps, insertion, gesture.step, idForStep);
        publishFlowInteraction({
          kind: "insert",
          surface: "step",
          source: gesture.step.op,
          target: targetPathLabel,
          pointerId: gesture.pointerId,
        });
      } else {
        if (target.anchor) {
          nextSteps = moveStepsByIds(dragBaseSteps, gesture.selectedIds, target.anchor, idForStep);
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
        }
        publishFlowInteraction({
          kind: "reorder",
          surface: "step",
          source: stepId,
          target: targetPathLabel,
          pointerId: gesture.pointerId,
        });
      }
      onChange?.(nextSteps);
    } else {
      publishFlowInteraction({
        kind: "cancel",
        surface: "step",
        source: stepId,
        pointerId: gesture.pointerId,
      });
    }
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
    setCanvasTransform(canvasTransformRef.current);
    clearActiveDragState();
  };

  const cancelNativeDrag = (event: PointerEvent) => {
    if (blockGesture.current?.pointerId !== event.pointerId) {
      return;
    }
    const stepId = blockGesture.current.nodeId;
    if (blockGesture.current.dragging) {
      publishFlowInteraction({
        kind: "cancel",
        surface: "step",
        source: stepId,
        pointerId: event.pointerId,
      });
    }
    suppressClickId.current = null;
    clearActiveDragState();
  };

  const processDragFrame = () => {
    dragMoveFrameRef.current = null;
    const gesture = blockGesture.current;
    if (!gesture || !gesture.dragging) {
      return;
    }
    let needsAnotherFrame = false;
    const viewport = flowViewportRef.current;
    if (viewport) {
      const rect = viewport.getBoundingClientRect();
      const { x, y } = dragPointerRef.current;
      const inBounds =
        x >= rect.left - EDGE_PAN_ZONE_PX &&
        x <= rect.right + EDGE_PAN_ZONE_PX &&
        y >= rect.top - EDGE_PAN_ZONE_PX &&
        y <= rect.bottom + EDGE_PAN_ZONE_PX;
      if (inBounds) {
        let panX = 0;
        let panY = 0;
        if (x - rect.left < EDGE_PAN_ZONE_PX) {
          panX =
            ((EDGE_PAN_ZONE_PX - Math.max(0, x - rect.left)) / EDGE_PAN_ZONE_PX) *
            EDGE_PAN_MAX_SPEED_PX;
        } else if (rect.right - x < EDGE_PAN_ZONE_PX) {
          panX =
            -((EDGE_PAN_ZONE_PX - Math.max(0, rect.right - x)) / EDGE_PAN_ZONE_PX) *
            EDGE_PAN_MAX_SPEED_PX;
        }
        if (y - rect.top < EDGE_PAN_ZONE_PX) {
          panY =
            ((EDGE_PAN_ZONE_PX - Math.max(0, y - rect.top)) / EDGE_PAN_ZONE_PX) *
            EDGE_PAN_MAX_SPEED_PX;
        } else if (rect.bottom - y < EDGE_PAN_ZONE_PX) {
          panY =
            -((EDGE_PAN_ZONE_PX - Math.max(0, rect.bottom - y)) / EDGE_PAN_ZONE_PX) *
            EDGE_PAN_MAX_SPEED_PX;
        }
        if (Math.abs(panX) >= 0.5 || Math.abs(panY) >= 0.5) {
          hasUserTransformedRef.current = true;
          const nextTransform = clampCurrentCanvasTransform({
            ...canvasTransformRef.current,
            x: canvasTransformRef.current.x + panX,
            y: canvasTransformRef.current.y + panY,
          });
          if (
            Math.abs(nextTransform.x - canvasTransformRef.current.x) > 0.25 ||
            Math.abs(nextTransform.y - canvasTransformRef.current.y) > 0.25
          ) {
            canvasTransformRef.current = nextTransform;
            canvasZoomTargetRef.current = nextTransform;
            paintCanvasTransform(flowSurfaceRef.current, nextTransform);
            needsAnotherFrame = true;
          }
        }
      }
    }

    const target = getNativeDropTarget(
      dragPointerRef.current.x,
      dragPointerRef.current.y,
      gesture.sourcePath,
    );
    const previousTarget = dropTargetRef.current;
    if (!sameDropTarget(previousTarget, target)) {
      dropTargetRef.current = target;
      captureDragLayout();
      setDropTarget(target);
      publishFlowInteraction({
        kind: "drag-over",
        surface: "step",
        source: gesture.nodeId,
        target: target ? `${pathKey(target.pathPrefix) || "root"}:${target.index}` : undefined,
        pointerId: gesture.pointerId,
      });
    }
    updateDragGhostPosition();
    if (needsAnotherFrame && dragMoveFrameRef.current === null) {
      dragMoveFrameRef.current = window.requestAnimationFrame(processDragFrame);
    }
  };

  const scheduleDragMoveFrame = () => {
    if (dragMoveFrameRef.current !== null) {
      return;
    }
    dragMoveFrameRef.current = window.requestAnimationFrame(processDragFrame);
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
    const distance = Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY);
    if (distance < DRAG_START_THRESHOLD && !gesture.dragging) {
      return;
    }
    if (!gesture.dragging) {
      if (editorVisible && !readOnly && editorDirtyRef.current) {
        clearActiveDragState();
        guardUnsavedChanges(() => closePanel());
        return;
      }
      gesture.dragging = true;
      suppressClickId.current = gesture.nodeId;
      setDraggingId(gesture.nodeId);
      setDraggingIds(gesture.kind === "move" ? new Set(gesture.selectedIds) : new Set());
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
        requestSoftCloseEditor();
      }
      publishFlowInteraction({
        kind: "drag-start",
        surface: "step",
        source: gesture.nodeId,
        pointerId: event.pointerId,
      });
    }
    scheduleDragMoveFrame();
  };

  const handleNativePointerUp = (event: PointerEvent) => {
    const gesture = blockGesture.current;
    if (!gesture || gesture.pointerId !== event.pointerId) {
      return;
    }
    if (dragMoveFrameRef.current !== null) {
      window.cancelAnimationFrame(dragMoveFrameRef.current);
      dragMoveFrameRef.current = null;
    }
    if (gesture.dragging) {
      const finalTarget = getNativeDropTarget(event.clientX, event.clientY, gesture.sourcePath);
      dropTargetRef.current = finalTarget;
      setDropTarget(finalTarget);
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
    diagnosticsByStepId,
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
    draggingIds,
    dropTarget,
    dragPlaceholderHeight: draggingId && dragGhostHeight !== null ? dragGhostHeight : null,
    dragPlaceholderWidth: draggingId && dragGhostWidth !== null ? dragGhostWidth : null,
    idForStep,
    onBlockClick,
    onBlockPointerDown,
    insertionTarget: actionHost ? insertionTarget : undefined,
    idForPath: (path) => {
      const step = stepAtPath(renderedSteps, path);
      return step && idForStep(step);
    },
  };

  const beginCanvasPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    const target = event.target as HTMLElement;
    if (
      target.closest(
        "button, input, select, textarea, a, [data-editor-card='true'], .redux-script-node-palette, .redux-script-canvas-controls",
      )
    ) {
      return;
    }
    const startedOnBlank = target.closest("[data-script-step-id]") === null;
    editorContainerRef.current?.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    panRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: canvasTransformRef.current.x,
      originY: canvasTransformRef.current.y,
      moved: false,
      captureTarget: event.currentTarget,
      startedOnBlank,
    };
  };

  const moveCanvasPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) {
      return;
    }
    const dx = event.clientX - pan.startX;
    const dy = event.clientY - pan.startY;
    if (!pan.moved && Math.hypot(dx, dy) >= 3) {
      pan.moved = true;
      hasUserTransformedRef.current = true;
    }
    if (!pan.moved) {
      return;
    }
    const nextTransform = clampCurrentCanvasTransform({
      ...canvasTransformRef.current,
      x: pan.originX + dx,
      y: pan.originY + dy,
    });
    canvasTransformRef.current = nextTransform;
    canvasZoomTargetRef.current = nextTransform;
    paintCanvasTransform(flowSurfaceRef.current, nextTransform);
    refreshConnectorRef.current?.();
  };

  const endCanvasPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    if (pan?.pointerId !== event.pointerId) {
      return;
    }
    if (pan.captureTarget.hasPointerCapture(pan.pointerId)) {
      pan.captureTarget.releasePointerCapture(pan.pointerId);
    }
    panRef.current = null;
    if (pan.moved) {
      setCanvasTransform(canvasTransformRef.current);
      publishFlowInteraction({ kind: "pan", surface: "canvas", pointerId: event.pointerId });
      return;
    }
    if (pan.startedOnBlank) {
      editorContainerRef.current?.focus({ preventScroll: true });
      setPaletteOpen(false);
      setSelectedIds(new Set());
      if (editorVisible) {
        guardUnsavedChanges(() => requestSoftCloseEditor());
      }
    }
  };

  /** Insert a palette Step immediately; configuration belongs to the inserted Step. */
  const beginCreate = (step: ExtensionScriptStep) => {
    if (suppressPaletteClickRef.current) {
      suppressPaletteClickRef.current = false;
      return;
    }
    const performInsert = () => {
      const normalizedStep = deduplicateStepBindings(workingSteps, step);
      const nextSteps = insertStepAtTarget(
        workingSteps,
        insertionTarget,
        normalizedStep,
        idForStep,
      );
      const stepId = idForStep(normalizedStep);
      const insertedPath = findPathByStepId(nextSteps, stepId, idForStep);
      const inlineEditorStep =
        normalizedStep.op === "forEach" && normalizedStep.steps.length === 1
          ? normalizedStep.steps[0]
          : undefined;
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
      editorDirtyRef.current = false;
      onDirtyChange?.(false);
      setPaletteOpen(false);
      setSelectedIds(new Set([editorId]));
      setActiveId(editorId);
      setCurrentStepEditor(editorPath ? { stepId: editorId, stepPath: editorPath } : null);
      setEditorPosition(null);
      setActiveExpressionEditor(null);
    };
    guardUnsavedChanges(performInsert);
  };

  // Replace only the edited target step itself without mutating enclosing loops.
  const panelSteps = (
    nextStep: ExtensionScriptStep,
  ): {
    steps: readonly ExtensionScriptStep[];
    step: ExtensionScriptStep;
  } => ({
    steps: existingPath ? replaceStepAtPath(workingSteps, existingPath, nextStep) : workingSteps,
    step: nextStep,
  });

  const candidateSteps = (nextStep: ExtensionScriptStep) =>
    existingPath ? panelSteps(nextStep).steps : workingSteps;

  // Validate only the edited step and its descendants so unrelated historical errors never deadlock Apply.
  const validateStepDetails = (nextStep: ExtensionScriptStep): StepValidationFeedback => {
    try {
      const nextTree = candidateSteps(nextStep);
      const compiled = compileEditorSteps(nextTree, compileEnvironment);
      const editedStep = existingPath ? stepAtPath(nextTree, existingPath) : undefined;
      const editedPath = editedStep ? compiled.stepPaths.get(editedStep) : undefined;
      const editedKey = editedPath ? compilerPathKey(editedPath) : null;
      const localDiagnostics =
        editedKey !== null
          ? compiled.formattedDiagnostics.filter((item) =>
              diagnosticMatchesStepOrDescendant(item.location.stepId, editedKey),
            )
          : compiled.formattedDiagnostics;
      return {
        valid: localDiagnostics.length === 0,
        diagnostics: localDiagnostics,
        ...(localDiagnostics[0] ? { reason: localDiagnostics[0].message } : {}),
      };
    } catch (error) {
      return {
        valid: false,
        diagnostics: [],
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  };

  const validatePanelStep = (nextStep: ExtensionScriptStep): boolean =>
    validateStepDetails(nextStep).valid;

  const applyPanel = (nextStep: ExtensionScriptStep) => {
    if (readOnly || !validatePanelStep(nextStep)) {
      return;
    }
    if (existingPath) {
      const stepId = currentStepEditor?.stepId ?? activeId;
      const next = panelSteps(nextStep);
      if (stepId) {
        stepIdRegistry.set(next.step, stepId);
      }
      onChange?.(next.steps);
    }
    closePanel();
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
  const activeBindings = activeScope?.bindings ?? [];
  const variableNames = activeScope?.variables ?? [];

  const deleteSelection = () => {
    if (readOnly) {
      return;
    }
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
    if (event.defaultPrevented) {
      return;
    }
    const commandKey = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    const inTextEntry = isScriptTextEntryTarget(event.target);
    const inDialog = isInsideEditorDialog(event.target);

    if (commandKey && !event.altKey && !event.shiftKey && key === "0" && !inTextEntry) {
      event.preventDefault();
      event.stopPropagation();
      resetCanvasZoom();
      return;
    }

    if (inTextEntry) {
      return;
    }

    // Never let undo/redo/delete escape an open step editor card to either the script canvas or main chart.
    if (inDialog) {
      if (
        (commandKey && !event.altKey && (key === "z" || key === "y")) ||
        (!commandKey && (event.key === "Delete" || event.key === "Backspace"))
      ) {
        event.stopPropagation();
      }
      return;
    }

    if (event.key === "Escape") {
      if (paletteOpen) {
        event.preventDefault();
        event.stopPropagation();
        setPaletteOpen(false);
        return;
      }
      if (selectedIds.size > 0 && !editorVisible) {
        event.preventDefault();
        event.stopPropagation();
        setSelectedIds(new Set());
        return;
      }
    }

    // Keep script undo/redo/delete isolated inside the workbench even when stacks are empty.
    if (commandKey && !event.altKey && key === "z") {
      event.preventDefault();
      event.stopPropagation();
      if (!readOnly) {
        if (event.shiftKey) {
          if (canRedo) {
            onRedo?.();
          }
        } else if (canUndo) {
          onUndo?.();
        }
      }
      return;
    }
    if (commandKey && !event.altKey && key === "y") {
      event.preventDefault();
      event.stopPropagation();
      if (!readOnly && canRedo) {
        onRedo?.();
      }
      return;
    }
    if (!commandKey && (event.key === "Delete" || event.key === "Backspace")) {
      event.preventDefault();
      event.stopPropagation();
      if (!readOnly) {
        deleteSelection();
      }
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
      draggingCount={Math.max(1, draggingIds.size)}
      dropTarget={dropTarget}
      dragGhostHeight={dragGhostHeight}
      editorKey={currentStepEditor?.stepId ?? "script-editor"}
      currentStep={currentStep}
      activeBindings={activeBindings}
      targetCandidates={targetCandidates}
      targetCandidatesByEntity={targetCandidatesByEntity}
      parameterNames={parameterNames}
      stepDiagnostics={currentStepDiagnostics}
      validateStepDetails={validateStepDetails}
      activeExpressionPart={activeExpressionEditor?.expressionPath}
      onEditorDirtyChange={handleEditorDirtyChange}
      viewportBounds={viewportBounds}
      variableNames={variableNames}
      variableTypes={activeScope?.variableTypes ?? new Map()}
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
      editorContainerRef={editorContainerRef}
      flowViewportRef={flowViewportRef}
      flowSurfaceRef={flowSurfaceRef}
      unsavedPromptOpen={pendingDiscardAction !== null}
      onKeepEditing={handleKeepEditing}
      onDiscardEdits={handleDiscardEdits}
      onZoomIn={zoomInCanvas}
      onZoomOut={zoomOutCanvas}
      onZoomFit={handleFitView}
      onZoomReset={resetCanvasZoom}
      onCanvasPointerDown={beginCanvasPan}
      onCanvasPointerMove={moveCanvasPan}
      onCanvasPointerUp={endCanvasPan}
      onEdit={openStepForEdit}
      onExpressionFocus={onExpressionFocus}
      onPositionChange={handleEditorPositionChange}
      onDraggingChange={setEditorDragging}
      onCloseEditor={() => guardUnsavedChanges(closePanel)}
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
