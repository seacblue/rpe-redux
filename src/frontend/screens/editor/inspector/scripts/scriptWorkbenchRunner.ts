/**
 * Execution helpers for running both registered extension scripts and
 * workbench-local declarative step scripts from list rows, triggers, or the edit header.
 */
import { captureAiTransactionPolicySnapshot } from "../../../../../core/edit/aiEditingPolicy.ts";
import { chartFingerprint } from "../../../../../core/edit/document/chartRevision.ts";
import { getSelectionSession } from "../../../../../core/edit/selection/api.ts";
import type { WorkbenchScriptOrigin } from "../../../../../core/global/library/workbenchScripts.ts";
import type { ActiveWorkbenchScriptRunOutcome } from "../../../../../core/extensions/activeWorkbenchScript.ts";
import {
  classifyRuntimeError,
  formatRuntimeFailure,
} from "../../../../../core/extensions/compiler/diagnosticMessages.ts";
import { summarizeRuntimePlan } from "../../../../../core/extensions/compiler/planPreview.ts";
import { runProgramAsync } from "../../../../../core/extensions/compiler/workerEngine.ts";
import { compileEnvironmentForEditor } from "../../../../../core/extensions/editorProgram.ts";
import { resolveExtensionText } from "../../../../../core/extensions/i18n.ts";
import {
  defaultValues,
  type ExtensionParameterSchema,
} from "../../../../../core/extensions/parameters.ts";
import { appendScriptRun } from "../../../../../core/extensions/scriptRunHistory.ts";
import type { ScriptTriggerContext } from "../../../../../core/extensions/scriptTriggers.ts";
import { getScriptUiHost } from "../../../../../core/extensions/scriptUi.ts";
import {
  scriptRegistry,
  type ExtensionScriptSnapshot,
  type ScriptRunSummary,
} from "../../../../../core/extensions/scripts.ts";
import {
  programFromSteps,
  StepProgramRefused,
} from "../../../../../core/extensions/stepProgram.ts";
import type { ExtensionScriptStep } from "../../../../../core/extensions/steps.ts";
import { rememberedOrDefaultParameterValues, requestParameterValues } from "./ParameterForm.tsx";

/** Read the owner-local script id used by parameter memory and run history. */
export function localScriptId(script: ExtensionScriptSnapshot): string {
  const prefix = `${script.owner}:`;
  return script.id.startsWith(prefix) ? script.id.slice(prefix.length) : script.id;
}

/** Run one registered extension script, collecting declared parameters when required. */
export async function runRegisteredScript({
  script,
  title,
  programOverrideSteps,
  trigger,
  interactive = true,
  notifyOnError = true,
  onComplete,
}: {
  readonly script: ExtensionScriptSnapshot;
  readonly title: string;
  readonly programOverrideSteps?: readonly ExtensionScriptStep[];
  readonly trigger?: ScriptTriggerContext;
  readonly interactive?: boolean;
  readonly notifyOnError?: boolean;
  readonly onComplete?: (summary: ScriptRunSummary) => void;
}): Promise<ActiveWorkbenchScriptRunOutcome> {
  let programOverride: ReturnType<typeof programFromSteps> | undefined;
  if (programOverrideSteps !== undefined) {
    try {
      programOverride = programFromSteps(programOverrideSteps);
    } catch (error) {
      const reason =
        error instanceof StepProgramRefused || error instanceof Error
          ? error.message
          : String(error);
      const diagnosticCode = classifyRuntimeError(reason);
      appendScriptRun({
        owner: script.owner,
        scriptId: localScriptId(script),
        params: {},
        affectedCount: 0,
        status: "failed",
        error: reason,
        diagnosticCode,
        durationMs: 0,
      });
      if (notifyOnError) {
        try {
          getScriptUiHost()?.notice(
            {
              source: { id: script.owner, name: script.manifest.name || script.owner },
              signal: new AbortController().signal,
            },
            formatRuntimeFailure(reason, diagnosticCode),
            { level: "error", timeoutMs: 8000 },
          );
        } catch {
          // Missing UI host does not alter execution status.
        }
      }
      return { ok: false, reason };
    }
  }
  let summary: ScriptRunSummary | undefined;
  const options = {
    interactive,
    notifyOnError,
    ...(programOverride ? { programOverride } : {}),
    ...(trigger ? { trigger } : {}),
    onComplete: (recorded: ScriptRunSummary) => {
      summary = recorded;
      onComplete?.(recorded);
    },
  };
  if (!script.parameters) {
    const result = await scriptRegistry.run(script.id, undefined, options);
    return result.ok
      ? {
          ok: true,
          ...(summary ? { affectedCount: summary.affectedCount, status: summary.status } : {}),
        }
      : result;
  }
  const scriptId = localScriptId(script);
  const values = interactive
    ? await requestParameterValues({
        owner: script.owner,
        scriptId,
        schema: script.parameters,
        translations: script.manifest.translations,
        initialValues: rememberedOrDefaultParameterValues(
          script.owner,
          scriptId,
          script.parameters,
        ),
        title,
      })
    : rememberedOrDefaultParameterValues(script.owner, scriptId, script.parameters);
  if (!values) {
    return { ok: false, cancelled: true, reason: "Parameter collection was cancelled" };
  }
  const result = await scriptRegistry.run(script.id, values, options);
  return result.ok
    ? {
        ok: true,
        ...(summary ? { affectedCount: summary.affectedCount, status: summary.status } : {}),
      }
    : result;
}

/** Execute one workbench-local, template, or recipe declarative step script against the active chart. */
export async function runDeclarativeStepsScript({
  owner,
  scriptId,
  label,
  steps,
  parameters,
  origin,
  trigger,
  interactive = true,
  notifyOnError = true,
}: {
  readonly owner: string;
  readonly scriptId: string;
  readonly label: string;
  readonly steps: readonly ExtensionScriptStep[];
  readonly parameters?: ExtensionParameterSchema;
  /** Provenance distinguishing AI-authored scripts so AI editing policy and audit tags apply. */
  readonly origin?: WorkbenchScriptOrigin;
  readonly trigger?: ScriptTriggerContext;
  readonly interactive?: boolean;
  readonly notifyOnError?: boolean;
}): Promise<ActiveWorkbenchScriptRunOutcome> {
  const startedAt = Date.now();
  const session = getSelectionSession();
  const beforeChart = session?.chart;
  const metaId =
    typeof beforeChart?.META?.id === "string" && beforeChart.META.id.trim()
      ? beforeChart.META.id.trim()
      : undefined;
  const chartId = metaId ?? (session ? chartFingerprint(session.chart) : undefined);
  const chartName = typeof beforeChart?.META?.name === "string" ? beforeChart.META.name : undefined;
  const controller = new AbortController();
  const source = { id: owner, name: label };

  const notify = (message: string, level: "info" | "warning" | "error" = "info"): void => {
    try {
      getScriptUiHost()?.notice({ source, signal: controller.signal }, message, {
        level,
        timeoutMs: level === "error" ? 8000 : 4000,
      });
    } catch {
      // Missing UI host does not alter execution status.
    }
  };

  let paramValues: Readonly<Record<string, unknown>> = {};
  if (parameters && Object.keys(parameters.parameters).length > 0) {
    if (interactive) {
      const collected = await requestParameterValues({
        owner,
        scriptId,
        schema: parameters,
        initialValues: rememberedOrDefaultParameterValues(owner, scriptId, parameters),
        title: label,
      });
      if (!collected) {
        return { ok: false, cancelled: true, reason: "Parameter collection was cancelled" };
      }
      paramValues = collected;
    } else {
      paramValues = defaultValues(parameters);
    }
  }

  try {
    const program = programFromSteps(steps);
    const isAiAuthored = origin === "ai";
    const result = await runProgramAsync(
      session,
      {
        name: label,
        source: program.source,
        statements: program.statements,
      },
      compileEnvironmentForEditor(parameters),
      {
        params: paramValues as Record<string, never>,
        ...(trigger ? { trigger } : {}),
        label,
        signal: controller.signal,
        ...(isAiAuthored
          ? {
              aiPolicy: captureAiTransactionPolicySnapshot(),
              metadata: {
                origin: {
                  kind: "ai-workbench-script",
                  requestId: scriptId,
                },
              },
            }
          : {}),
        onNotice: (message) => notify(resolveExtensionText(owner, undefined, message), "info"),
      },
    );
    const durationMs = Date.now() - startedAt;
    if (!result.ok) {
      const diagnosticCode = result.code ?? classifyRuntimeError(result.reason);
      appendScriptRun({
        owner,
        scriptId,
        params: paramValues,
        affectedCount: result.plan?.affectedObjectIds.length ?? 0,
        status: "failed",
        error: result.reason,
        diagnosticCode,
        durationMs,
        ...(chartId ? { chartId } : {}),
        ...(chartName ? { chartName } : {}),
      });
      if (notifyOnError) {
        notify(formatRuntimeFailure(result.reason, diagnosticCode), "error");
      }
      return { ok: false, reason: result.reason };
    }
    const affectedCount = result.plan.affectedObjectIds.length;
    const counts = beforeChart
      ? (() => {
          const summary = summarizeRuntimePlan(beforeChart, result.plan);
          return {
            lines: summary.lines.added + summary.lines.updated + summary.lines.deleted,
            notes: summary.notes.added + summary.notes.updated + summary.notes.deleted,
            events: summary.events.added + summary.events.updated + summary.events.deleted,
          };
        })()
      : undefined;
    appendScriptRun({
      owner,
      scriptId,
      params: paramValues,
      affectedCount,
      status: result.status,
      durationMs,
      ...(chartId ? { chartId } : {}),
      ...(chartName ? { chartName } : {}),
      ...(counts ? { counts } : {}),
    });
    return { ok: true, affectedCount, status: result.status };
  } catch (error) {
    const reason =
      error instanceof StepProgramRefused || error instanceof Error ? error.message : String(error);
    const diagnosticCode = classifyRuntimeError(reason);
    appendScriptRun({
      owner,
      scriptId,
      params: paramValues,
      affectedCount: 0,
      status: "failed",
      error: reason,
      diagnosticCode,
      durationMs: Date.now() - startedAt,
      ...(chartId ? { chartId } : {}),
      ...(chartName ? { chartName } : {}),
    });
    if (notifyOnError) {
      notify(formatRuntimeFailure(reason, diagnosticCode), "error");
    }
    return { ok: false, reason };
  }
}
