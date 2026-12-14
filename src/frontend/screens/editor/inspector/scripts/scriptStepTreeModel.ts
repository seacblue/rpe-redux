/** Pure script-tree path and insertion operations shared by the workbench. */
import type { ExtensionScriptStep } from "../../../../../core/extensions/steps.ts";
import type { InsertionTarget, ScriptStepPath, ScriptStepPathPart } from "./scriptEditorModel.ts";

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
    targets.push({ listOwner: owner, branch: "else", index: step.else?.length ?? 0 });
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

/** Collect every binding and variable name already declared anywhere in `steps`. */
function collectDeclaredStepNames(
  steps: readonly ExtensionScriptStep[],
  target: Set<string>,
): void {
  for (const step of steps) {
    if (step.op === "create" || step.op === "forEach") {
      if (step.binding.trim()) {
        target.add(step.binding.trim());
      }
    } else if (step.op === "define") {
      if (step.name.trim()) {
        target.add(step.name.trim());
      }
    } else if (step.op === "for") {
      if (step.variable.trim()) {
        target.add(step.variable.trim());
      }
    }
    if (step.op === "if") {
      collectDeclaredStepNames(step.then, target);
      if (step.else) {
        collectDeclaredStepNames(step.else, target);
      }
    } else if (
      step.op === "repeat" ||
      step.op === "forEach" ||
      step.op === "for" ||
      step.op === "while"
    ) {
      collectDeclaredStepNames(step.steps, target);
    }
  }
}

/** Pick the first unused numbered binding name when a create binding collides. */
function nextUniqueBinding(name: string, used: Set<string>): string {
  const trimmed = name.trim() || "newItem";
  if (!used.has(trimmed)) {
    used.add(trimmed);
    return trimmed;
  }
  const base = trimmed.replace(/_\d+$/u, "");
  let index = 2;
  while (used.has(`${base}_${index}`)) {
    index += 1;
  }
  const unique = `${base}_${index}`;
  used.add(unique);
  return unique;
}

/** Rewrite colliding `create` bindings inside an incoming step subtree cleanly. */
function rewriteCollidingCreateBindings(
  step: ExtensionScriptStep,
  used: Set<string>,
): ExtensionScriptStep {
  if (step.op === "create") {
    const binding = nextUniqueBinding(step.binding, used);
    return binding === step.binding ? step : { ...step, binding };
  }
  if (step.op === "if") {
    let changed = false;
    const thenSteps = step.then.map((child) => {
      const next = rewriteCollidingCreateBindings(child, used);
      if (next !== child) {
        changed = true;
      }
      return next;
    });
    const elseSteps = step.else?.map((child) => {
      const next = rewriteCollidingCreateBindings(child, used);
      if (next !== child) {
        changed = true;
      }
      return next;
    });
    if (!changed) {
      return step;
    }
    return {
      ...step,
      then: thenSteps,
      ...(elseSteps !== undefined ? { else: elseSteps } : {}),
    };
  }
  if (step.op === "repeat" || step.op === "forEach" || step.op === "for" || step.op === "while") {
    let changed = false;
    const nextChildren = step.steps.map((child) => {
      const next = rewriteCollidingCreateBindings(child, used);
      if (next !== child) {
        changed = true;
      }
      return next;
    });
    return changed ? { ...step, steps: nextChildren } : step;
  }
  return step;
}

/** Ensure any `create` step inside `incoming` uses a readable non-colliding binding name. */
export function deduplicateStepBindings(
  existingSteps: readonly ExtensionScriptStep[],
  incoming: ExtensionScriptStep,
): ExtensionScriptStep {
  const used = new Set<string>();
  collectDeclaredStepNames(existingSteps, used);
  return rewriteCollidingCreateBindings(incoming, used);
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
  const normalizedStep = deduplicateStepBindings(steps, step);
  return updateListAtPath(steps, ownerPath ?? [], target.branch, (list) => {
    const next = [...list];
    next.splice(Math.max(0, Math.min(target.index, next.length)), 0, normalizedStep);
    return next;
  });
}
