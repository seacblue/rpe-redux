/** Adapts serialized Step child collections to the editor's generic list model. */

import type { ExtensionScriptStep } from "../../../../../core/scripts/steps.ts";
import type { ScriptChildListId } from "./scriptEditorTypes.ts";

/** One ordered child list exposed by a Step to the editor. */
export type ScriptChildList = {
  readonly id: ScriptChildListId;
  readonly steps: readonly ExtensionScriptStep[];
};

/** Return every child list a Step exposes, without leaking storage fields to drag logic. */
export function childListsOf(step: ExtensionScriptStep): readonly ScriptChildList[] {
  if (step.op === "if") {
    const lists: ScriptChildList[] = [{ id: "then", steps: step.then }];
    if (step.else !== undefined) {
      lists.push({ id: "else", steps: step.else });
    }
    return lists;
  }
  if (step.op === "repeat" || step.op === "forEach" || step.op === "for" || step.op === "while") {
    return [{ id: "steps", steps: step.steps }];
  }
  return [];
}

/** Read one child list by its opaque editor identifier. */
export function childListOf(
  step: ExtensionScriptStep,
  childListId: ScriptChildListId,
): readonly ExtensionScriptStep[] | undefined {
  return childListsOf(step).find((list) => list.id === childListId)?.steps;
}

/** Return the only child-list identity exposed by a step, when it has one. */
export function onlyChildListId(step: ExtensionScriptStep): ScriptChildListId | undefined {
  const lists = childListsOf(step);
  return lists.length === 1 ? lists[0]?.id : undefined;
}

/** Return whether an insertion target is the body list of a loop-like step. */
export function isLoopBodyChildList(
  step: ExtensionScriptStep,
  childListId: ScriptChildListId,
): boolean {
  return (
    (step.op === "repeat" || step.op === "forEach" || step.op === "for" || step.op === "while") &&
    onlyChildListId(step) === childListId
  );
}

/** Replace one child list while preserving the serialized Step shape. */
export function replaceChildList(
  step: ExtensionScriptStep,
  childListId: ScriptChildListId,
  steps: readonly ExtensionScriptStep[],
): ExtensionScriptStep {
  if (step.op === "if" && (childListId === "then" || childListId === "else")) {
    return childListId === "then" ? { ...step, then: steps } : { ...step, else: steps };
  }
  if (
    (step.op === "repeat" || step.op === "forEach" || step.op === "for" || step.op === "while") &&
    childListId === "steps"
  ) {
    return { ...step, steps };
  }
  return step;
}
