/** Pure helpers for yellow procedure blocks kept beside the red main flow. */
import type { ExtensionScriptStep, ProcedureStep } from "../../../../../core/scripts/steps.ts";

export interface ScriptProcedureChoice {
  readonly id: string;
  readonly name: string;
}

/** The independent root trees that make up one visual script. */
export interface ScriptRootFlows {
  readonly main: readonly Exclude<ExtensionScriptStep, { readonly op: "procedure" }>[];
  readonly procedures: readonly {
    readonly step: ProcedureStep;
    /** Index in the normalized persisted root sequence for editing callbacks. */
    readonly index: number;
  }[];
}

/** Return whether a step declares a yellow procedure block. */
export function isProcedureStep(step: ExtensionScriptStep): step is ProcedureStep {
  return step.op === "procedure";
}

/** Keep the executable main statements before all procedure declarations. */
export function normalizeRootSteps(
  steps: readonly ExtensionScriptStep[],
): readonly ExtensionScriptStep[] {
  const main: Array<Exclude<ExtensionScriptStep, { readonly op: "procedure" }>> = [];
  const procedures: ExtensionScriptStep[] = [];
  for (const step of steps) {
    (isProcedureStep(step) ? procedures : main).push(step);
  }
  if (main.length === 0 || procedures.length === 0) {
    return steps;
  }
  const alreadyOrdered = steps.slice(main.length).every(isProcedureStep);
  return alreadyOrdered ? steps : [...main, ...procedures];
}

/** Split a normalized root sequence without treating procedures as main-flow Steps. */
export function splitRootFlows(steps: readonly ExtensionScriptStep[]): ScriptRootFlows {
  const main: Array<Exclude<ExtensionScriptStep, { readonly op: "procedure" }>> = [];
  const procedures: Array<{ readonly step: ProcedureStep; readonly index: number }> = [];
  steps.forEach((step, index) => {
    if (isProcedureStep(step)) {
      procedures.push({ step, index });
    } else {
      main.push(step);
    }
  });
  return { main, procedures };
}

/** Return all top-level yellow procedures in display order. */
export function procedureChoices(
  steps: readonly ExtensionScriptStep[],
): readonly ScriptProcedureChoice[] {
  return splitRootFlows(steps).procedures.map(({ step }) => ({ id: step.id, name: step.name }));
}

/** Build one fresh yellow procedure with a stable id and a short random name. */
export function createProcedureStep(
  existing: readonly ScriptProcedureChoice[],
  label: (code: string) => string,
  random: () => number = Math.random,
): ProcedureStep {
  const used = new Set(existing.map((item) => item.id));
  let id = `procedure-${random().toString(36).slice(2, 8)}${random().toString(36).slice(2, 6)}`;
  let collision = 0;
  while (used.has(id)) {
    collision += 1;
    id = `procedure-${random().toString(36).slice(2, 8)}${random().toString(36).slice(2, 6)}${collision.toString(36)}`;
  }
  const code = Math.floor(random() * 0xffff)
    .toString(16)
    .toUpperCase()
    .padStart(4, "0");
  return { op: "procedure", id, name: label(code), steps: [] };
}

/** Change only the editable display name of one procedure; goto ids stay stable. */
export function renameProcedureStep(
  steps: readonly ExtensionScriptStep[],
  id: string,
  name: string,
): readonly ExtensionScriptStep[] {
  let changed = false;
  const next = steps.map((step) => {
    if (step.op !== "procedure" || step.id !== id || step.name === name) {
      return step;
    }
    changed = true;
    return { ...step, name };
  });
  return changed ? next : steps;
}

/** Append a recorded yellow procedure without changing any executable main step. */
export function appendRecordedProcedure(
  steps: readonly ExtensionScriptStep[],
  procedure: ProcedureStep,
): readonly ExtensionScriptStep[] {
  return normalizeRootSteps([...steps, procedure]);
}
