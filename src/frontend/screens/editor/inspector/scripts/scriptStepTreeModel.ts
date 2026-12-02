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
