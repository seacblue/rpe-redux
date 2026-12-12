/**
 * Controlled interop between the declarative script workbench and Agent / MCP
 * callers.
 *
 * Provides static compilation through the real declarative compiler, detached
 * side-effect-free execution previews with structured chart diffs, explicit
 * user-controlled write authorization (`allowScriptWrite`), and a lightweight
 * change-notification bus so external MCP saves refresh open workbench views.
 */
import {
  CODE_CELL_ACCESS_MODE_KEY,
  CODE_CELL_ALLOW_SCRIPT_WRITE_KEY,
  codeCellAccessMode,
  codeExecutionEnabled,
  type CodeCellAccessMode,
} from "../../codecell/enabled.ts";
import { captureAiTransactionPolicySnapshot } from "../aiEditingPolicy.ts";
import { PREFERENCE_SECTIONS, preferences } from "../../state/preferences.ts";
import type { Chart } from "../../global/chart/chart.ts";
import { computeWorkbenchChartDiff, type WorkbenchChartDiffSummary } from "./workbenchChartDiff.ts";
import {
  compileProgram,
  renderPlanPreview,
  requiredProgramCapabilities,
  runTypedProgramAsync,
  summarizeRuntimePlan,
  type CompileEnvironment,
  type Diagnostic,
  type PlanPreviewSummary,
  type Program,
  type Statement,
  type Type,
} from "../../extensions/compiler/index.ts";
import {
  defaultValues,
  resolveParameterValues,
  validateParameterValues,
  type ExtensionParameter,
  type ExtensionParameterIssue,
  type ExtensionParameterSchema,
} from "../../extensions/parameters.ts";
import { parameterType } from "../../extensions/scripts.ts";
import type { ParamValue } from "../../extensions/scriptUi.ts";
import { programFromSteps, StepProgramRefused } from "../../extensions/stepProgram.ts";
import type { ExtensionScriptStep } from "../../extensions/steps.ts";
import { getSelectionSession } from "../selection/api.ts";
import type { EditorSession } from "../session/session.ts";
import {
  normalizePreviewFrameRequest,
  type PreviewFrameImage,
  type PreviewFrameSpec,
} from "../preview/frame.ts";
import { isRecord } from "../../utils/guards.ts";

/** Settings preference key enabling Agent / MCP writes to the workbench script library. */
export const WORKBENCH_SCRIPT_WRITE_SETTING_KEY = CODE_CELL_ALLOW_SCRIPT_WRITE_KEY;

/** Policy hook allowing settings UI or tests to override script-write authorization. */
export type WorkbenchScriptWritePolicyHook = () => boolean;

let scriptWritePolicyHook: WorkbenchScriptWritePolicyHook | null = null;

/** Register a host or test override for the `allowScriptWrite` gate. */
export function setWorkbenchScriptWritePolicyHook(
  hook: WorkbenchScriptWritePolicyHook | null,
): () => void {
  scriptWritePolicyHook = hook;
  return () => {
    if (scriptWritePolicyHook === hook) {
      scriptWritePolicyHook = null;
    }
  };
}

/** Return whether the user currently allows Agent / MCP saves to workbench scripts. */
export function isWorkbenchScriptWriteAllowed(): boolean {
  if (scriptWritePolicyHook) {
    return scriptWritePolicyHook();
  }
  const settings = preferences.read<Record<string, unknown>>(PREFERENCE_SECTIONS.settings, {});
  return settings[WORKBENCH_SCRIPT_WRITE_SETTING_KEY] === true;
}

/** Persist the user's `allowScriptWrite` preference toggle. */
export function setWorkbenchScriptWriteAllowed(enabled: boolean): void {
  const current = preferences.read<Record<string, unknown>>(PREFERENCE_SECTIONS.settings, {});
  preferences.write(PREFERENCE_SECTIONS.settings, {
    ...current,
    [WORKBENCH_SCRIPT_WRITE_SETTING_KEY]: enabled,
  });
}

/** Event delivered when an external client mutates the persisted workbench script store. */
export interface WorkbenchScriptsChangedEvent {
  readonly action: "saved" | "deleted" | "imported" | "changed";
  readonly id?: string;
  readonly script?: unknown;
}

const changeListeners = new Set<(event: WorkbenchScriptsChangedEvent) => void>();

/** Subscribe to external workbench script store updates (for example from MCP saves). */
export function subscribeWorkbenchScriptsChanged(
  listener: (event: WorkbenchScriptsChangedEvent) => void,
): () => void {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

/** Broadcast one external workbench script mutation event to mounted UI subscribers. */
export function notifyWorkbenchScriptsChanged(event: WorkbenchScriptsChangedEvent): void {
  for (const listener of [...changeListeners]) {
    try {
      listener(event);
    } catch {
      // One subscriber failing must not prevent other workbench views from refreshing.
    }
  }
}

/** Normalized diagnostic entry returned to Agent and MCP clients. */
export interface WorkbenchDiagnostic {
  readonly severity: "error" | "warning";
  readonly code: string;
  readonly message: string;
  readonly path: readonly (string | number)[];
  readonly stepIndex?: number;
  readonly params?: Readonly<Record<string, unknown>>;
}

/** Input accepted by `compileWorkbenchScript`, `previewWorkbenchScript`, and `authorizeWorkbenchScriptSave`. */
export interface WorkbenchScriptInteropInput {
  readonly id?: string;
  readonly name?: string;
  readonly description?: string;
  readonly scope?: string;
  readonly projectId?: string;
  readonly folder?: string;
  readonly steps?: readonly ExtensionScriptStep[];
  readonly program?: unknown;
  readonly parameters?: unknown;
  readonly source?: string;
  readonly values?: Readonly<Record<string, unknown>>;
  readonly expectedVersion?: number;
  readonly includeFrame?: boolean;
  readonly seconds?: number;
  readonly beat?: unknown;
  readonly width?: number;
  readonly height?: number;
  readonly format?: "png" | "jpeg" | "webp";
  readonly quality?: number;
}

/** Result of statically compiling one declarative workbench script. */
export interface WorkbenchCompileResult {
  readonly ok: boolean;
  readonly canExecute: boolean;
  readonly statementCount: number;
  readonly diagnostics: readonly WorkbenchDiagnostic[];
  readonly capabilities: readonly string[];
  readonly summary: string;
}

export { computeWorkbenchChartDiff, type WorkbenchChartDiffSummary };

/** Result of dry-running a workbench script against a detached chart clone. */
export interface WorkbenchPreviewResult {
  readonly ok: boolean;
  readonly status:
    | "previewed"
    | "unchanged"
    | "compile_error"
    | "invalid_parameters"
    | "runtime_error"
    | "unavailable";
  readonly summary: string;
  readonly affectedCount: number;
  readonly affectedObjectIds: readonly string[];
  readonly changedObjectIds: readonly string[];
  readonly beforeFingerprint?: string;
  readonly afterFingerprint?: string;
  readonly diff?: WorkbenchChartDiffSummary;
  readonly planSummary?: PlanPreviewSummary;
  readonly notices: readonly string[];
  readonly diagnostics: readonly WorkbenchDiagnostic[];
  readonly frame?: PreviewFrameImage;
  readonly reason?: string;
}

/** Authorization outcome checked before MCP persists a script to SQLite. */
export type WorkbenchSaveAuthorizationResult =
  | {
      readonly ok: true;
      readonly authorized: true;
      readonly canExecute: true;
      readonly diagnostics: readonly WorkbenchDiagnostic[];
      readonly capabilities: readonly string[];
      readonly summary: string;
    }
  | {
      readonly ok: false;
      readonly authorized: false;
      readonly canExecute?: false;
      readonly diagnostics?: readonly WorkbenchDiagnostic[];
      readonly capabilities?: readonly string[];
      readonly summary?: string;
      readonly error: {
        readonly code: "disabled" | "capabilityDenied" | "invalid_request" | "compile_error";
        readonly message: string;
        readonly details?: unknown;
      };
    };

/** Convert parameter definitions (schema object or array of named items) into a map. */
function normalizeParameterSchema(raw: unknown): ExtensionParameterSchema | undefined {
  if (!raw) {
    return undefined;
  }
  if (isRecord(raw) && isRecord(raw.parameters)) {
    return raw as unknown as ExtensionParameterSchema;
  }
  if (Array.isArray(raw)) {
    const map: Record<string, ExtensionParameter> = {};
    for (const entry of raw) {
      if (!isRecord(entry) || typeof entry.name !== "string" || !entry.name.trim()) {
        continue;
      }
      if (typeof entry.kind !== "string") {
        continue;
      }
      map[entry.name.trim()] = entry as unknown as ExtensionParameter;
    }
    return Object.keys(map).length > 0 ? { parameters: map } : undefined;
  }
  return undefined;
}

/** Build the compiler environment from optional parameter definitions. */
function compileEnvironmentFor(rawParameters: unknown): {
  readonly environment: CompileEnvironment;
  readonly schema?: ExtensionParameterSchema;
} {
  const schema = normalizeParameterSchema(rawParameters);
  const parameters = new Map<string, Type>();
  for (const [name, parameter] of Object.entries(schema?.parameters ?? {})) {
    parameters.set(name, parameterType(parameter));
  }
  return {
    environment: { declarations: { properties: [], methods: [] }, parameters },
    schema,
  };
}

/** Resolve steps or raw AST statements into a compiler `Program`. */
function resolveProgramInput(
  input: WorkbenchScriptInteropInput,
):
  | { readonly ok: true; readonly program: Program }
  | { readonly ok: false; readonly diagnostic: WorkbenchDiagnostic } {
  const name = input.name?.trim() || input.id?.trim() || "workbench-script";
  const source = typeof input.source === "string" ? input.source : "";

  const directSteps = Array.isArray(input.steps) ? input.steps : null;
  const programRecord = isRecord(input.program) ? input.program : null;
  const programSteps =
    programRecord && Array.isArray(programRecord.steps)
      ? (programRecord.steps as readonly ExtensionScriptStep[])
      : Array.isArray(input.program)
        ? (input.program as readonly ExtensionScriptStep[])
        : null;

  const steps = directSteps ?? programSteps;
  if (steps !== null) {
    try {
      const converted = programFromSteps(steps, {
        source: typeof programRecord?.source === "string" ? programRecord.source : source,
        resolveText: (text) => (typeof text === "string" ? text : text.key),
      });
      return {
        ok: true,
        program: {
          name,
          source: converted.source,
          statements: converted.statements,
        },
      };
    } catch (error) {
      if (error instanceof StepProgramRefused) {
        return {
          ok: false,
          diagnostic: {
            severity: "error",
            code: "step_program_refused",
            message: error.message,
            path: ["steps"],
            params: { operation: error.operation },
          },
        };
      }
      return {
        ok: false,
        diagnostic: {
          severity: "error",
          code: "invalid_steps",
          message: error instanceof Error ? error.message : String(error),
          path: ["steps"],
        },
      };
    }
  }

  if (programRecord && Array.isArray(programRecord.statements)) {
    return {
      ok: true,
      program: {
        name,
        source: typeof programRecord.source === "string" ? programRecord.source : source,
        statements: programRecord.statements as readonly Statement[],
      },
    };
  }

  return {
    ok: false,
    diagnostic: {
      severity: "error",
      code: "missing_program",
      message: "Script must provide declarative steps or program statements",
      path: [],
    },
  };
}

/** Extract a human-readable message and top-level step index from a compiler diagnostic. */
function formatCompilerDiagnostic(entry: Diagnostic): WorkbenchDiagnostic {
  const stepIndex =
    entry.node[0] === "statements" && typeof entry.node[1] === "number" ? entry.node[1] : undefined;
  const paramsSummary = entry.params
    ? Object.entries(entry.params)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => `${key}=${String(value)}`)
        .join(", ")
    : "";
  const location = entry.node.length > 0 ? entry.node.join(".") : "program";
  const message = paramsSummary
    ? `${entry.code} at ${location} (${paramsSummary})`
    : `${entry.code} at ${location}`;
  return {
    severity: "error",
    code: entry.code,
    message,
    path: [...entry.node],
    ...(stepIndex !== undefined ? { stepIndex } : {}),
    ...(entry.params ? { params: entry.params } : {}),
  };
}

/** Statically compile a declarative workbench script with the real compiler. */
export function compileWorkbenchScript(input: WorkbenchScriptInteropInput): WorkbenchCompileResult {
  const resolved = resolveProgramInput(input);
  if (!resolved.ok) {
    return {
      ok: false,
      canExecute: false,
      statementCount: 0,
      diagnostics: [resolved.diagnostic],
      capabilities: [],
      summary: resolved.diagnostic.message,
    };
  }
  const { environment } = compileEnvironmentFor(input.parameters);
  const compiled = compileProgram(resolved.program, environment);
  const diagnostics = compiled.diagnostics.map(formatCompilerDiagnostic);
  const capabilities = compiled.typedProgram
    ? requiredProgramCapabilities(compiled.typedProgram).map((entry) => entry.capability)
    : [];
  const errorCount = diagnostics.filter((item) => item.severity === "error").length;
  const statementCount = resolved.program.statements.length;
  const summary = compiled.canExecute
    ? `Compiled ${statementCount} statement(s) cleanly (${capabilities.length} capability grant(s)).`
    : `Compilation failed with ${errorCount || diagnostics.length} diagnostic(s).`;

  return {
    ok: compiled.canExecute,
    canExecute: compiled.canExecute,
    statementCount,
    diagnostics,
    capabilities,
    summary,
  };
}

/** Optional host dependencies injected when previewing a script. */
export interface WorkbenchPreviewOptions {
  readonly session?: EditorSession | null;
  /** Renders a frame from the detached preview plan's chart rather than the unmodified live chart. */
  readonly captureFrameForChart?: (
    chart: Chart,
    spec: PreviewFrameSpec,
    signal?: AbortSignal,
  ) => Promise<PreviewFrameImage>;
  /** Legacy or test frame capture hook; receives the detached `plan.chart` as its third argument. */
  readonly captureFrame?: (
    spec: PreviewFrameSpec,
    signal?: AbortSignal,
    chart?: Chart,
  ) => Promise<PreviewFrameImage>;
  readonly signal?: AbortSignal;
  /** Enforce AI editing policy restrictions during preview (defaults to true). */
  readonly enforceAiPolicy?: boolean;
}

/** Build a failed detached preview envelope with empty impact counts. */
function previewFailure(
  status: Exclude<WorkbenchPreviewResult["status"], "previewed" | "unchanged">,
  reason: string,
  diagnostics: readonly WorkbenchDiagnostic[] = [],
  summary = reason,
): WorkbenchPreviewResult {
  return {
    ok: false,
    status,
    summary,
    affectedCount: 0,
    affectedObjectIds: [],
    changedObjectIds: [],
    notices: [],
    diagnostics,
    reason,
  };
}

/**
 * Execute a declarative workbench script against a detached chart plan without
 * mutating the open chart, returning structured impact statistics and an
 * optional rendered preview frame.
 */
export async function previewWorkbenchScript(
  input: WorkbenchScriptInteropInput,
  options: WorkbenchPreviewOptions = {},
): Promise<WorkbenchPreviewResult> {
  if (options.signal?.aborted) {
    return previewFailure("runtime_error", "Preview was cancelled", [], "Preview was cancelled.");
  }
  const resolved = resolveProgramInput(input);
  if (!resolved.ok) {
    return previewFailure("compile_error", resolved.diagnostic.message, [resolved.diagnostic]);
  }

  const session = options.session !== undefined ? options.session : getSelectionSession();
  if (!session) {
    return previewFailure(
      "unavailable",
      "No chart document is open",
      [],
      "No chart document is open for preview.",
    );
  }

  const { environment, schema } = compileEnvironmentFor(input.parameters);
  const compiled = compileProgram(resolved.program, environment);
  const diagnostics = compiled.diagnostics.map(formatCompilerDiagnostic);
  if (!compiled.canExecute || !compiled.typedProgram) {
    const reason = diagnostics[0]?.message ?? "Script failed compilation";
    return previewFailure("compile_error", reason, diagnostics);
  }

  let resolvedParams: Readonly<Record<string, ParamValue>> = {};
  if (input.values !== undefined && !isRecord(input.values)) {
    const reason = "Parameter values must be an object";
    return previewFailure("invalid_parameters", reason, [
      ...diagnostics,
      { severity: "error", code: "invalid_parameters", message: reason, path: ["values"] },
    ]);
  }
  if (schema) {
    const lineCount = session.chart.judgeLineList?.length ?? 0;
    const rawInputs = {
      ...defaultValues(schema),
      ...(input.values ?? {}),
    };
    const formatIssue = (issue: ExtensionParameterIssue): WorkbenchDiagnostic => {
      const msgText =
        typeof issue.message === "string"
          ? issue.message
          : typeof issue.message === "object" && issue.message !== null && "key" in issue.message
            ? String(issue.message.key)
            : "Invalid script parameter value";
      return {
        severity: "error",
        code: "invalid_parameters",
        message: `${issue.key}: ${msgText}`,
        path: ["values", issue.key],
      };
    };
    const validated = validateParameterValues(schema, rawInputs, { lineCount });
    if (!validated.ok) {
      const paramDiagnostics = validated.issues.map(formatIssue);
      const reason = paramDiagnostics[0]?.message ?? "Invalid script parameter values";
      return previewFailure("invalid_parameters", reason, [...diagnostics, ...paramDiagnostics]);
    }
    const resolvedValues = resolveParameterValues(schema, validated.values, { lineCount });
    if (!resolvedValues.ok) {
      const paramDiagnostics = resolvedValues.issues.map(formatIssue);
      const reason = paramDiagnostics[0]?.message ?? "Invalid script parameter values";
      return previewFailure("invalid_parameters", reason, [...diagnostics, ...paramDiagnostics]);
    }
    resolvedParams = resolvedValues.values;
  }

  const enforceAiPolicy = options.enforceAiPolicy !== false;
  const planResult = await runTypedProgramAsync(session, compiled.typedProgram, {
    params: resolvedParams,
    signal: options.signal,
    ...(enforceAiPolicy ? { aiPolicy: captureAiTransactionPolicySnapshot() } : {}),
  });
  if (options.signal?.aborted || (!planResult.ok && planResult.code === "cancelled")) {
    return previewFailure(
      "runtime_error",
      "Preview was cancelled",
      diagnostics,
      "Preview was cancelled.",
    );
  }
  if (!planResult.ok) {
    return previewFailure("runtime_error", planResult.reason, diagnostics);
  }

  const { plan } = planResult;
  const planSummary = summarizeRuntimePlan(session.chart, plan);
  const diff = computeWorkbenchChartDiff(session.chart, plan.chart);
  const changed = planSummary.changed || diff.changed;
  const notices = plan.notices.map((entry) => (typeof entry === "string" ? entry : entry.key));

  let frame: PreviewFrameImage | undefined;
  if (input.includeFrame && !options.signal?.aborted) {
    const hasChartCapture = Boolean(options.captureFrameForChart || options.captureFrame);
    if (hasChartCapture) {
      try {
        const explicitTime = input.seconds !== undefined || input.beat !== undefined;
        const explicitSpec = explicitTime
          ? normalizePreviewFrameRequest({
              ...(input.seconds !== undefined ? { seconds: input.seconds } : {}),
              ...(input.beat !== undefined ? { beat: input.beat } : {}),
              ...(input.width !== undefined ? { width: input.width } : {}),
              ...(input.height !== undefined ? { height: input.height } : {}),
              ...(input.format !== undefined ? { format: input.format } : {}),
              ...(input.quality !== undefined ? { quality: input.quality } : {}),
            })
          : null;
        const rendered = await renderPlanPreview(session.chart, plan, {
          ...(explicitSpec?.seconds !== null && explicitSpec?.seconds !== undefined
            ? { seconds: [explicitSpec.seconds] }
            : explicitSpec?.beat
              ? { beats: [explicitSpec.beat] }
              : {}),
          maxFrames: 1,
          ...(explicitSpec
            ? {
                width: explicitSpec.width,
                height: explicitSpec.height,
                format: explicitSpec.format,
                quality: explicitSpec.quality,
              }
            : {
                ...(input.width !== undefined ? { width: input.width } : {}),
                ...(input.height !== undefined ? { height: input.height } : {}),
                ...(input.format !== undefined ? { format: input.format } : {}),
                ...(input.quality !== undefined ? { quality: input.quality } : {}),
              }),
          signal: options.signal,
          renderFrame: async (chart, request, signal) => {
            try {
              const spec = normalizePreviewFrameRequest(request);
              const image = options.captureFrameForChart
                ? await options.captureFrameForChart(chart, spec, signal)
                : await options.captureFrame!(spec, signal, chart);
              return { ok: true, value: image };
            } catch (error) {
              return {
                ok: false,
                error: { message: error instanceof Error ? error.message : String(error) },
              };
            }
          },
        });
        if (rendered.cancelled || options.signal?.aborted) {
          return previewFailure(
            "runtime_error",
            "Preview was cancelled",
            diagnostics,
            "Preview was cancelled.",
          );
        }
        frame = rendered.frames[0];
      } catch {
        // Frame capture is best-effort and never obscures the detached diff statistics.
      }
    }
  }

  const summary = changed
    ? `Preview affects ${plan.affectedObjectIds.length} object(s) (notes +${diff.notesAdded}/-${diff.notesRemoved}/~${diff.notesModified}, events +${diff.eventsAdded}/-${diff.eventsRemoved}, lines +${diff.linesAdded}/-${diff.linesRemoved}).`
    : "Preview produced no chart changes.";

  return {
    ok: true,
    status: changed ? "previewed" : "unchanged",
    summary,
    affectedCount: plan.affectedObjectIds.length,
    affectedObjectIds: [...plan.affectedObjectIds],
    changedObjectIds: [...plan.changedObjectIds],
    beforeFingerprint: plan.beforeFingerprint,
    afterFingerprint: plan.afterFingerprint,
    diff,
    planSummary,
    notices,
    diagnostics,
    ...(frame ? { frame } : {}),
  };
}

/** Resolve the effective AI access mode ceiling for a script-save authorization check. */
function resolveSaveAccessMode(options: {
  readonly codeEnabled?: () => boolean;
  readonly accessMode?: () => CodeCellAccessMode;
}): CodeCellAccessMode {
  if (options.accessMode) {
    return options.accessMode();
  }
  if (options.codeEnabled) {
    const settings = preferences.read<Record<string, unknown>>(PREFERENCE_SECTIONS.settings, {});
    const rawMode = settings[CODE_CELL_ACCESS_MODE_KEY];
    if (rawMode === "off" || rawMode === "read" || rawMode === "write") {
      return rawMode;
    }
    return "write";
  }
  return codeCellAccessMode();
}

/**
 * Authorize an Agent / MCP request to save a script into the workbench library.
 *
 * Rejects with `disabled` when Code Cells are off, `capabilityDenied` when the
 * access mode is not `"write"` or `allowScriptWrite` has not been explicitly
 * granted by the user, and `compile_error` when static compilation does not
 * produce an executable script.
 */
export function authorizeWorkbenchScriptSave(
  input: WorkbenchScriptInteropInput,
  options: {
    readonly codeEnabled?: () => boolean;
    readonly accessMode?: () => CodeCellAccessMode;
    readonly allowScriptWrite?: () => boolean;
  } = {},
): WorkbenchSaveAuthorizationResult {
  const codeEnabled = options.codeEnabled ?? codeExecutionEnabled;
  if (!codeEnabled()) {
    return {
      ok: false,
      authorized: false,
      error: {
        code: "disabled",
        message: "Code execution is disabled in Settings",
      },
    };
  }
  const accessMode = resolveSaveAccessMode(options);
  if (accessMode === "off") {
    return {
      ok: false,
      authorized: false,
      error: {
        code: "disabled",
        message: "Code execution is disabled in Settings",
      },
    };
  }
  if (accessMode !== "write") {
    return {
      ok: false,
      authorized: false,
      error: {
        code: "capabilityDenied",
        message:
          "Code execution is in read-only mode. Switch AI access mode to write in Settings to let agents save scripts.",
      },
    };
  }
  const writeAllowed = options.allowScriptWrite ?? isWorkbenchScriptWriteAllowed;
  if (!writeAllowed()) {
    return {
      ok: false,
      authorized: false,
      error: {
        code: "capabilityDenied",
        message:
          "Workbench script writes are disabled. Enable allowScriptWrite in Settings to let agents save scripts.",
      },
    };
  }
  if (typeof input.name !== "string" || !input.name.trim()) {
    return {
      ok: false,
      authorized: false,
      error: {
        code: "invalid_request",
        message: "Workbench script name must be a non-empty string",
      },
    };
  }
  if (input.scope !== undefined && input.scope !== "global" && input.scope !== "project") {
    return {
      ok: false,
      authorized: false,
      error: {
        code: "invalid_request",
        message: `Invalid script scope: ${String(input.scope)}`,
      },
    };
  }
  if (input.scope === "project" && (!input.projectId || !input.projectId.trim())) {
    return {
      ok: false,
      authorized: false,
      error: {
        code: "invalid_request",
        message: "Project-scoped scripts require projectId",
      },
    };
  }

  const compiled = compileWorkbenchScript(input);
  if (!compiled.canExecute) {
    return {
      ok: false,
      authorized: false,
      canExecute: false,
      diagnostics: compiled.diagnostics,
      capabilities: compiled.capabilities,
      summary: compiled.summary,
      error: {
        code: "compile_error",
        message: compiled.summary,
        details: {
          canExecute: false,
          diagnostics: compiled.diagnostics,
          capabilities: compiled.capabilities,
        },
      },
    };
  }
  return {
    ok: true,
    authorized: true,
    canExecute: true,
    diagnostics: compiled.diagnostics,
    capabilities: compiled.capabilities,
    summary: compiled.summary,
  };
}
