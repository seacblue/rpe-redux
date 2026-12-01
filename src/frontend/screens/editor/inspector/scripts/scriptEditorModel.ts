/** Pure AST list operations shared by the script editor and its regression tests. */
import type { ExtensionScriptStep } from "../../../../../core/extensions/steps.ts";

/** A location inside one of the public control-flow child lists. */
export type ScriptStepPathPart = {
  readonly branch: "root" | "then" | "else" | "steps";
  readonly index: number;
};

/** A path used only during one script-editor session. */
export type ScriptStepPath = readonly ScriptStepPathPart[];

/** A session-only insertion position; it is never serialized into a script. */
export type InsertionTarget = {
  readonly listOwner: string | null;
  readonly branch: ScriptStepPathPart["branch"];
  readonly index: number;
};

/** A point in the editor's unbounded canvas coordinate system. */
export type CanvasPoint = {
  readonly x: number;
  readonly y: number;
};

/** A rectangle in the editor canvas coordinate system used for connector routing. */
export type CanvasRect = CanvasPoint & {
  readonly width: number;
  readonly height: number;
};

/** A rectangle measured in client coordinates. */
export type ClientRectLike = {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
};

/** Return whether the available viewport became smaller in either dimension. */
export function viewportShrank(previous: ClientRectLike | null, next: ClientRectLike): boolean {
  if (!previous) {
    return false;
  }
  return next.width < previous.width - 0.5 || next.height < previous.height - 0.5;
}

/** Geometry for one visible insertion position in the native step graph. */
export type DropSlotGeometry = {
  readonly listKey: string;
  readonly pathPrefix: ScriptStepPath;
  readonly branch: ScriptStepPathPart["branch"];
  readonly index: number;
  readonly rect: ClientRectLike;
  readonly depth: number;
  readonly empty: boolean;
  /** True when this slot is the explicit end boundary of a traversal body. */
  readonly end?: boolean;
};

function pathContains(outer: ScriptStepPath, inner: ScriptStepPath): boolean {
  return (
    outer.length <= inner.length &&
    outer.every(
      (part, index) => part.branch === inner[index]?.branch && part.index === inner[index]?.index,
    )
  );
}

/** Pick the deepest stable insertion slot under a pointer, including empty bodies. */
export function chooseDropSlotGeometry(
  slots: readonly DropSlotGeometry[],
  clientX: number,
  clientY: number,
  sourcePath: ScriptStepPath,
): DropSlotGeometry | null {
  const candidates = slots
    .filter((slot) => {
      if (pathContains(sourcePath, slot.pathPrefix)) {
        return false;
      }
      const horizontal = clientX >= slot.rect.left && clientX <= slot.rect.left + slot.rect.width;
      const verticalPadding = slot.end ? 0 : Math.max(8, Math.min(20, slot.rect.height / 2));
      const vertical =
        clientY >= slot.rect.top - verticalPadding &&
        clientY <= slot.rect.top + slot.rect.height + verticalPadding;
      return horizontal && vertical;
    })
    .map((slot) => {
      const center = slot.rect.top + slot.rect.height / 2;
      return {
        slot,
        distance: Math.abs(clientY - center),
      };
    });
  candidates.sort(
    (left, right) =>
      Number(Boolean(right.slot.end)) - Number(Boolean(left.slot.end)) ||
      left.distance - right.distance ||
      right.slot.depth - left.slot.depth ||
      left.slot.rect.width * left.slot.rect.height - right.slot.rect.width * right.slot.rect.height,
  );
  return candidates[0]?.slot ?? null;
}

/** A session-only position for the embedded node editor. */
export type EmbeddedEditorPosition = CanvasPoint & {
  readonly detached: boolean;
};

/** Convert a client rectangle's top-left point into canvas world coordinates. */
export function clientRectToCanvasPoint(
  rect: ClientRectLike,
  surfaceRect: ClientRectLike,
  scale: number,
): CanvasPoint {
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return {
    x: (rect.left - surfaceRect.left) / safeScale,
    y: (rect.top - surfaceRect.top) / safeScale,
  };
}

/** Place an embedded editor to the right of a CFG node and any supplied obstacles. */
export function positionEditorBesideNode(
  nodeRect: ClientRectLike,
  surfaceRect: ClientRectLike,
  scale: number,
  gap = 32,
  obstacleRects: readonly ClientRectLike[] = [],
): EmbeddedEditorPosition {
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const right = Math.max(
    nodeRect.left + nodeRect.width,
    ...obstacleRects.map((rect) => rect.left + rect.width),
  );
  const point = clientRectToCanvasPoint(
    { left: right, top: nodeRect.top, width: 0, height: 0 },
    surfaceRect,
    safeScale,
  );
  return {
    x: point.x + gap,
    y: point.y,
    detached: false,
  };
}

/** Stack the connected card below its node when both cannot fit side by side. */
export function positionEditorInViewport(
  preferred: EmbeddedEditorPosition,
  node: ClientRectLike,
  surface: ClientRectLike,
  viewport: ClientRectLike,
  cardWidth: number,
  scale: number,
): EmbeddedEditorPosition {
  const rightSpace = viewport.left + viewport.width - (surface.left + preferred.x * scale);
  if (rightSpace >= cardWidth * scale + 16) {
    return preferred;
  }
  const left = Math.max(
    viewport.left + 16,
    Math.min(node.left, viewport.left + viewport.width - cardWidth * scale - 16),
  );
  const point = clientRectToCanvasPoint(
    {
      left,
      top: node.top + node.height + 24,
      width: 0,
      height: 0,
    },
    surface,
    scale,
  );
  return { ...point, detached: false };
}

/** Build a smooth connector that routes above or below visible Step rectangles. */
export function editorConnectorPath(
  start: CanvasPoint,
  end: CanvasPoint,
  bend = 72,
  obstacles: readonly CanvasRect[] = [],
): string {
  const directMinX = Math.min(start.x, end.x);
  const directMaxX = Math.max(start.x, end.x);
  const directMinY = Math.min(start.y, end.y);
  const directMaxY = Math.max(start.y, end.y);
  const blocked = obstacles.some(
    (rect) =>
      rect.x <= directMaxX &&
      rect.x + rect.width >= directMinX &&
      rect.y <= directMaxY &&
      rect.y + rect.height >= directMinY,
  );
  if (!blocked) {
    const controlOffset = Math.max(24, Math.min(Math.abs(end.x - start.x) * 0.5, bend));
    return `M ${start.x} ${start.y} C ${start.x + controlOffset} ${start.y}, ${end.x - controlOffset} ${end.y}, ${end.x} ${end.y}`;
  }
  const clearance = 24;
  const upperRoute = Math.min(
    ...obstacles
      .filter((rect) => rect.x <= directMaxX && rect.x + rect.width >= directMinX)
      .map((rect) => rect.y - clearance),
    directMinY - clearance,
  );
  const routeY = upperRoute < Math.min(start.y, end.y) ? upperRoute : directMaxY + clearance;
  const midpoint = (start.x + end.x) / 2;
  return `M ${start.x} ${start.y} C ${start.x} ${routeY}, ${midpoint} ${routeY}, ${midpoint} ${routeY} C ${midpoint} ${routeY}, ${end.x} ${routeY}, ${end.x} ${end.y}`;
}

function childrenOf(
  step: ExtensionScriptStep,
  branch: ScriptStepPathPart["branch"],
): readonly ExtensionScriptStep[] | undefined {
  if (step.op === "if" && (branch === "then" || branch === "else")) {
    return branch === "then" ? step.then : (step.else ?? []);
  }
  if (
    (step.op === "repeat" || step.op === "forEach" || step.op === "for" || step.op === "while") &&
    branch === "steps"
  ) {
    return step.steps;
  }
  return undefined;
}

function stepAtPath(
  steps: readonly ExtensionScriptStep[],
  path: ScriptStepPath,
): ExtensionScriptStep | undefined {
  const [head, ...tail] = path;
  if (!head || head.branch !== "root") {
    return undefined;
  }
  const step = steps[head.index];
  if (!step || tail.length === 0) {
    return step;
  }
  const children = childrenOf(step, tail[0].branch);
  return children
    ? stepAtPath(
        children,
        tail.map((part, index) => (index === 0 ? { ...part, branch: "root" } : part)),
      )
    : undefined;
}

function replaceChildren(
  step: ExtensionScriptStep,
  branch: ScriptStepPathPart["branch"],
  children: readonly ExtensionScriptStep[],
): ExtensionScriptStep {
  if (step.op === "if" && (branch === "then" || branch === "else")) {
    return branch === "then" ? { ...step, then: children } : { ...step, else: children };
  }
  if (
    (step.op === "repeat" || step.op === "forEach" || step.op === "for" || step.op === "while") &&
    branch === "steps"
  ) {
    return { ...step, steps: children };
  }
  return step;
}

function updateListAtPath(
  steps: readonly ExtensionScriptStep[],
  pathPrefix: ScriptStepPath,
  branch: ScriptStepPathPart["branch"],
  update: (list: readonly ExtensionScriptStep[]) => readonly ExtensionScriptStep[],
): readonly ExtensionScriptStep[] {
  if (pathPrefix.length === 0) {
    return branch === "root" ? update(steps) : steps;
  }
  const [head, ...tail] = pathPrefix;
  if (!head || head.index < 0 || head.index >= steps.length) {
    return steps;
  }
  const current = steps[head.index];
  if (tail.length === 0) {
    const children = childrenOf(current, branch);
    if (!children) {
      return steps;
    }
    const next = [...steps];
    next[head.index] = replaceChildren(current, branch, update(children));
    return next;
  }
  const childBranch = tail[0]?.branch;
  if (!childBranch) {
    return steps;
  }
  const children = childrenOf(current, childBranch);
  if (!children) {
    return steps;
  }
  const next = [...steps];
  next[head.index] = replaceChildren(
    current,
    childBranch,
    updateListAtPath(children, tail, branch, update),
  );
  return next;
}

function findPathByStepId(
  steps: readonly ExtensionScriptStep[],
  stepId: string,
  idForStep: (step: ExtensionScriptStep) => string,
  pathPrefix: ScriptStepPath = [],
  branch: ScriptStepPathPart["branch"] = "root",
): ScriptStepPath | null {
  for (const [index, step] of steps.entries()) {
    const path = [...pathPrefix, { branch, index }] as const;
    if (idForStep(step) === stepId) {
      return path;
    }
    for (const childBranch of ["then", "else", "steps"] as const) {
      const children = childrenOf(step, childBranch);
      if (children) {
        const found = findPathByStepId(children, stepId, idForStep, path, childBranch);
        if (found) {
          return found;
        }
      }
    }
  }
  return null;
}

/** Resolve the list that owns a node so insertion never depends on stale indexes. */
export function insertionTargetAfter(
  steps: readonly ExtensionScriptStep[],
  path: ScriptStepPath,
  idForStep: (step: ExtensionScriptStep) => string,
): InsertionTarget {
  const last = path[path.length - 1];
  const parentPath = path.slice(0, -1);
  const parent = parentPath.length > 0 ? stepAtPath(steps, parentPath) : undefined;
  return {
    listOwner: parent ? idForStep(parent) : null,
    branch: last?.branch ?? "root",
    index: (last?.index ?? -1) + 1,
  };
}

/** Return the legal body slots exposed by a control-flow node. */
export function insertionTargetsForStep(
  steps: readonly ExtensionScriptStep[],
  path: ScriptStepPath,
  idForStep: (step: ExtensionScriptStep) => string,
): readonly InsertionTarget[] {
  const step = stepAtPath(steps, path);
  if (!step) {
    return [insertionTargetAfter(steps, path, idForStep)];
  }
  const after = insertionTargetAfter(steps, path, idForStep);
  const owner = idForStep(step);
  const targets: InsertionTarget[] = [after];
  if (step.op === "if") {
    targets.push({ listOwner: owner, branch: "then", index: step.then.length });
    if (step.else !== undefined) {
      targets.push({ listOwner: owner, branch: "else", index: step.else.length });
    }
  } else if (
    step.op === "repeat" ||
    step.op === "forEach" ||
    step.op === "for" ||
    step.op === "while"
  ) {
    targets.push({ listOwner: owner, branch: "steps", index: step.steps.length });
  }
  return targets;
}

/** Insert one new step into a session-only list target. */
export function insertStepAtTarget(
  steps: readonly ExtensionScriptStep[],
  target: InsertionTarget,
  step: ExtensionScriptStep,
  idForStep: (step: ExtensionScriptStep) => string,
): readonly ExtensionScriptStep[] {
  const ownerPath = target.listOwner ? findPathByStepId(steps, target.listOwner, idForStep) : [];
  if (target.listOwner && !ownerPath) {
    return steps;
  }
  return updateListAtPath(steps, ownerPath ?? [], target.branch, (list) => {
    const next = [...list];
    next.splice(Math.max(0, Math.min(target.index, next.length)), 0, step);
    return next;
  });
}
