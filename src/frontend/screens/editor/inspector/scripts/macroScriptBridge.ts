/**
 * Connects the persistent macro recorder to the currently mounted script flow.
 * The recorder stays independent from the script editor; this seam only carries
 * a completed recording to the editor that owns the insertion cursor.
 */
import type { MacroRecorderStep } from "../../../../../core/edit/session/macroRecorder.ts";
import type { ExtensionScriptStep } from "../../../../../core/scripts/steps.ts";

export interface MacroScriptInsertionRequest {
  readonly steps: readonly MacroRecorderStep[];
}

export interface MacroScriptInsertionResult {
  readonly ok: boolean;
  readonly insertedCount?: number;
  readonly skippedCount?: number;
  readonly reason?: string;
}

/** A script destination that survives while the compact inspector is mounted. */
export interface MacroScriptInsertionContext {
  readonly scriptId: string;
  insert(
    steps: readonly MacroRecorderStep[],
    currentSteps?: readonly ExtensionScriptStep[],
  ): {
    readonly steps: readonly ExtensionScriptStep[];
    readonly skippedCount: number;
    readonly insertedCount: number;
  };
}

export type MacroScriptInsertionHandler = (
  request: MacroScriptInsertionRequest,
) => MacroScriptInsertionResult | Promise<MacroScriptInsertionResult>;

let activeHandler: MacroScriptInsertionHandler | null = null;
let activeContext: MacroScriptInsertionContext | null = null;

/** Register the active script editor as the destination for completed recordings. */
export function registerMacroScriptInsertionHandler(
  handler: MacroScriptInsertionHandler,
): () => void {
  activeHandler = handler;
  return () => {
    if (activeHandler === handler) {
      activeHandler = null;
    }
  };
}

/** Remember the insertion cursor before recording collapses the script canvas. */
export function setMacroScriptInsertionContext(context: MacroScriptInsertionContext): void {
  activeContext = context;
}

/** Read the insertion cursor captured by the last script canvas. */
export function getMacroScriptInsertionContext(): MacroScriptInsertionContext | null {
  return activeContext;
}

/** Forget a completed recording destination without disturbing recorder history. */
export function clearMacroScriptInsertionContext(): void {
  activeContext = null;
}

/** Deliver a completed recording to the active script editor, when one exists. */
export async function insertMacroIntoActiveScript(
  request: MacroScriptInsertionRequest,
): Promise<MacroScriptInsertionResult> {
  if (!activeHandler) {
    return { ok: false, reason: "No editable script insertion target is active" };
  }
  return await activeHandler(request);
}
