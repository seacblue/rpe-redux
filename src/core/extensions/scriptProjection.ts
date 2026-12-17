/** Projects registered scripts into a truthful, read-only block representation. */
import type { ExtensionScriptSnapshot } from "./scripts.ts";
import type { ExtensionScriptStep } from "./steps.ts";

/** Stable identity for a script; list position is deliberately not part of it. */
export interface ScriptSelection {
  readonly owner: string;
  readonly scriptId: string;
}

/** Serialize a stable script identity for DOM keys and selection persistence. */
export function scriptSelectionKey(selection: ScriptSelection): string {
  return `${selection.owner}:${selection.scriptId}`;
}

/** One visual block in the read-only projection. */
export interface ScriptBlockProjection {
  readonly id: string;
  readonly kind: string;
  readonly operation: string;
  readonly value?: unknown;
  readonly children?: readonly ScriptBlockProjection[];
  readonly alternate?: readonly ScriptBlockProjection[];
  readonly confidence: "exact" | "inferred";
}

/** The conversion truth shown by the script workbench. */
export type ScriptProjectionStatus = "exact" | "partial" | "builtin-code";

/** A script projection never claims more certainty than its source allows. */
export interface ScriptProjection {
  readonly selection: ScriptSelection;
  readonly status: ScriptProjectionStatus;
  readonly blocks: readonly ScriptBlockProjection[];
  readonly warnings: readonly ("partial" | "unmapped")[];
  readonly source?: string;
}

/** Input accepted from either the script registry or the recipe registry. */
export interface ScriptProjectionInput extends ScriptSelection {
  readonly steps?: readonly ExtensionScriptStep[];
  readonly source?: string;
}

/** Map one declarative step to a block without evaluating or rewriting it. */
function projectStep(
  step: ExtensionScriptStep,
  index: number,
  path = `${index}`,
): ScriptBlockProjection {
  if (step.op === "if") {
    return {
      id: `${path}:if`,
      kind: "control",
      operation: "if",
      value: step,
      children: Object.freeze(
        step.then.map((child, childIndex) =>
          projectStep(child, childIndex, `${path}.then.${childIndex}`),
        ),
      ),
      ...(step.else
        ? {
            alternate: Object.freeze(
              step.else.map((child, childIndex) =>
                projectStep(child, childIndex, `${path}.else.${childIndex}`),
              ),
            ),
          }
        : {}),
      confidence: "exact",
    };
  }
  if (step.op === "repeat" || step.op === "forEach" || step.op === "for" || step.op === "while") {
    return {
      id: `${path}:${step.op}`,
      kind: "control",
      operation: step.op,
      value: step,
      children: Object.freeze(
        step.steps.map((child, childIndex) =>
          projectStep(child, childIndex, `${path}.${childIndex}`),
        ),
      ),
      confidence: "exact",
    };
  }
  if (step.op === "assign") {
    return {
      id: `${path}:assign`,
      kind: "assign",
      operation: "assign",
      value: step,
      confidence: "exact",
    };
  }
  return {
    id: `${path}:${step.op}`,
    kind: step.op,
    operation: step.op,
    value: step,
    confidence: "exact",
  };
}

/** Project a script while preserving the distinction between declarative Steps and opaque code. */
export function projectScript(input: ScriptProjectionInput): ScriptProjection {
  const selection = { owner: input.owner, scriptId: input.scriptId };
  if (input.steps !== undefined) {
    return Object.freeze({
      selection,
      status: "exact",
      blocks: Object.freeze(input.steps.map((step, index) => projectStep(step, index))),
      warnings: Object.freeze([]),
      ...(input.source ? { source: input.source } : {}),
    });
  }
  // A script without an explicit Steps program is executable code, even when
  // the registry cannot provide its source text. Keep it as one opaque block
  // so the workbench never presents an executable script as an empty state or
  // invents declarative blocks from implementation details.
  const source = input.source ?? "";
  return Object.freeze({
    selection,
    status: "builtin-code",
    blocks: Object.freeze([
      {
        id: "builtin:source",
        kind: "builtin-code",
        operation: "builtin-code",
        ...(source ? { value: source } : {}),
        confidence: "exact" as const,
      },
    ]),
    warnings: Object.freeze([]),
    ...(source ? { source } : {}),
  });
}

/** Convert the registry snapshot shape without letting UI code inspect internals. */
export function projectExtensionScript(script: ExtensionScriptSnapshot): ScriptProjection {
  return projectScript({
    owner: script.owner,
    scriptId: script.scriptId,
    ...(script.steps ? { steps: script.steps } : {}),
    ...(script.source ? { source: script.source } : {}),
  });
}
