/**
 * Host-independent seam for exporting converted macro steps to the script workbench.
 *
 * The workbench surface registers its handler at mount time, keeping core macro
 * recording decoupled from frontend script storage and navigation.
 */
import type { ExtensionScriptStep } from "../../extensions/steps.ts";

/** Input payload passed when exporting a macro into a workbench declarative script. */
export interface MacroToWorkbenchInput {
  readonly name: string;
  readonly description?: string;
  readonly steps: readonly ExtensionScriptStep[];
  readonly openWorkbench?: boolean;
}

/** Outcome returned by the registered script workbench export handler. */
export interface MacroToWorkbenchResult {
  readonly ok: boolean;
  readonly scriptId?: string;
  readonly reason?: string;
}

/** Handler installed by the workbench surface to accept exported macro scripts. */
export type MacroToWorkbenchHandler = (
  input: MacroToWorkbenchInput,
) => MacroToWorkbenchResult | Promise<MacroToWorkbenchResult>;

let activeHandler: MacroToWorkbenchHandler | null = null;

/** Registers the handler that receives exported macro scripts; returns its disposer. */
export function registerMacroToWorkbenchHandler(handler: MacroToWorkbenchHandler): () => void {
  activeHandler = handler;
  return () => {
    if (activeHandler === handler) {
      activeHandler = null;
    }
  };
}

/** Sends converted macro steps to the registered workbench handler, if present. */
export async function exportMacroToWorkbenchScript(
  input: MacroToWorkbenchInput,
): Promise<MacroToWorkbenchResult> {
  if (!activeHandler) {
    return { ok: false, reason: "Script workbench export handler is not registered" };
  }
  return await activeHandler(input);
}
