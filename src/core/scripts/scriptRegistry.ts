/* eslint-disable max-lines -- program compilation, parameter collection, run history, and shortcut registration share one standalone script registry. */
/**
 * Standalone script registry: registration, validation, execution, run history,
 * and automatic shortcut registration for every script.
 *
 * Scripts are independent of Extensions. Each script owns one whole executable
 * unit (its declarative steps); editing its steps updates the registered program
 * and the shortcut bound to it, while the shared shortcut editor owns bindings.
 */
import { ApiProtocolError } from "../contracts/result.ts";
import type { AiTransactionPolicySnapshot } from "../edit/aiEditingPolicy.ts";
import { chartFingerprint } from "../edit/document/chartRevision.ts";
import { getSelectionSession } from "../edit/selection/api.ts";
import { getSelectedBlockArea } from "../edit/noise/blockAreaSelection.ts";
import type { HistoryEntryOrigin } from "../edit/session/history.ts";
import { shortcutRegistry } from "../shortcuts/registry.ts";
import type { Shortcut, ShortcutDisposer, ShortcutScope } from "../shortcuts/types.ts";
import { getScriptUiHost, getScriptParameterHost, type ParamValue } from "./scriptUi.ts";
import {
  defaultValues,
  resolveParameterValues,
  validateParameterValues,
  type ExtensionParameterInput,
  type ExtensionParameterIssue,
  type ExtensionParameterSchema,
  type ExtensionParameterValue,
} from "./parameters.ts";
import {
  effectiveScriptTranslations,
  extensionTextKey,
  normalizeScriptLanguage,
  normalizeScriptTranslations,
  registerScriptTranslations,
  resolveEffectiveScriptText,
  scriptTranslationOwner,
  type ExtensionCatalog,
  type ExtensionText,
  type ExtensionTranslations,
} from "./i18n.ts";
import { getLanguage, onLanguageChange, type Language } from "../../i18n/index.ts";
import type { CompileEnvironment } from "./compiler/compile.ts";
import { declarationsFromExpressionRegistry } from "./compiler/chartAccess.ts";
import { compileProgram } from "./compiler/compile.ts";
import type { Diagnostic } from "./compiler/diagnostics.ts";
import {
  classifyRuntimeError,
  formatCompilerDiagnostic,
  formatRuntimeFailure,
} from "./compiler/diagnosticMessages.ts";
import { summarizeRuntimePlan } from "./compiler/planPreview.ts";
import type { RunProgramOptions } from "./compiler/runtime.ts";
import { runProgramAsync } from "./compiler/workerEngine.ts";
import {
  arrayOf,
  BEAT,
  BOOLEAN,
  COLOR,
  entityId,
  NUMBER,
  STRING,
  type Type,
} from "./compiler/types.ts";
import type { ExtensionParameter } from "./parameters.ts";
import type { ScriptProgram } from "./scriptProgram.ts";
import { programFromSteps, StepProgramRefused } from "./stepProgram.ts";
import { validateStepProgram, type ExtensionScriptStep } from "./steps.ts";
import {
  appendScriptRun,
  recentScriptIds,
  subscribeScriptRunHistory,
  type ScriptRunStatus,
} from "./scriptRunHistory.ts";
import { tRaw } from "../../i18n/index.ts";
import { errorMessage } from "../utils/errors.ts";

export type { ParamValue } from "./scriptUi.ts";

/** Disposer returned by script registration. */
export type ScriptDisposer = () => void;

/** Shortcut category shared by every registered script. */
export const SCRIPT_SHORTCUT_CATEGORY = "scripts";

/** Stable shortcut id for one script. */
export function scriptShortcutId(id: string): string {
  return `scripts.${id}`;
}

/** Options for one script run; interactive parameter prompts default to enabled. */
export interface ScriptRunOptions {
  readonly interactive?: boolean;
  /** Optional completion hook exposing affected counts without altering `ScriptResult`. */
  readonly onComplete?: (summary: ScriptRunSummary) => void;
  /** Whether runtime or parameter errors emit the default host issue toast. */
  readonly notifyOnError?: boolean;
  /** Test-only override for the script body budget. */
  readonly timeoutMs?: number;
  /** Optional AI write policy snapshot enforced on script chart transactions (MCP runs). */
  readonly aiPolicy?: AiTransactionPolicySnapshot;
  /** Optional history origin attributed to committed edits (MCP runs). */
  readonly origin?: HistoryEntryOrigin;
}

/** Execution metrics delivered to internal callers such as quick-run. */
export interface ScriptRunSummary {
  readonly status: ScriptRunStatus;
  readonly affectedCount: number;
  readonly counts?: {
    readonly lines: number;
    readonly notes: number;
    readonly events: number;
    readonly blockAreas?: number;
  };
}

/** Result of one script invocation; failures carry a readable reason. */
export type ScriptResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string; readonly cancelled?: true };

/** One standalone script definition. Steps are the whole executable script. */
export interface ScriptDefinition {
  readonly id: string;
  /** Display text; object keys live in this script's own translation catalogs. */
  readonly label: ExtensionText;
  readonly description?: ExtensionText;
  /** Script-local catalogs keyed by bare string ids. */
  readonly translations?: ExtensionTranslations;
  /** Catalog used first when another language has no entry; defaults to English. */
  readonly sourceLanguage?: Language;
  /** Bare catalog id behind the display name, when the label is keyed. */
  readonly nameKey?: string;
  /** Bare catalog id behind the description, when the description is keyed. */
  readonly descriptionKey?: string;
  readonly icon?: string;
  readonly defaultShortcuts?: readonly Shortcut[];
  /** Where the script shortcut runs; defaults to the editor workspace. */
  readonly shortcutScope?: ShortcutScope;
  readonly parameters?: ExtensionParameterSchema;
  /** Optional whole-script source text kept beside the Steps authoring model. */
  readonly source?: string;
  /** Declarative steps; registration validates them and owns the compiled program. */
  readonly steps: readonly ExtensionScriptStep[];
  /** Folder identity for a local script, so the workbench tree can group it. */
  readonly folderId?: string;
  /** Whether the script ships with the application. */
  readonly builtin?: boolean;
}

/** Options accepted by `scriptRegistry.register`. */
export interface ScriptRegisterOptions {
  /** Cancellation signal; aborting unregisters the script's shortcut and running instances. */
  readonly signal?: AbortSignal;
  /** Resolve one localized text value for the compiled program. */
  readonly resolveText?: (text: ExtensionText) => string;
  /** Whether the script registers its own command in the shortcut editor. */
  readonly shortcut?: boolean;
}

/** Immutable listing entry for one registered script. */
export interface ScriptSnapshot {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  /** Raw author-provided catalogs for the i18n editor (fallback is computed on read). */
  readonly translations?: ExtensionTranslations;
  readonly sourceLanguage: Language;
  readonly nameKey?: string;
  readonly descriptionKey?: string;
  readonly icon?: string;
  readonly parameters?: ExtensionParameterSchema;
  readonly source?: string;
  readonly steps: readonly ExtensionScriptStep[];
  readonly defaultShortcuts: readonly Shortcut[];
  readonly shortcutScope: ShortcutScope;
  /** Stable command id shown in Settings → Shortcuts. */
  readonly shortcutId: string;
  readonly folderId?: string;
  readonly builtin?: boolean;
}

/** Definition after translation references have been projected to host catalog ids. */
type RegisteredScriptDefinition = Omit<ScriptDefinition, "label" | "description"> & {
  readonly label: string;
  readonly description?: string;
};

const records = new Map<string, ScriptRecord>();
const listeners = new Set<() => void>();
const rememberedParameters = new Map<string, Readonly<Record<string, ExtensionParameterInput>>>();
let shortcutCategoryDispose: ShortcutDisposer | null = null;
let snapshot: readonly ScriptSnapshot[] = Object.freeze([]);
let recentSnapshot: readonly ScriptSnapshot[] = Object.freeze([]);

/** Everything the registry needs to run one registered script. */
interface ScriptRecord {
  readonly definition: RegisteredScriptDefinition;
  /** Host-owned compiled form derived from declarative steps; never author input. */
  program: ScriptProgram;
  readonly signal: AbortSignal;
  readonly translations: ExtensionTranslations | undefined;
  readonly sourceLanguage: Language;
  readonly effective: Readonly<Record<Language, ExtensionCatalog>>;
  readonly owner: string;
  readonly resolveText: (text: ExtensionText) => string;
}

/** The fixed owner label used in run history for standalone scripts. */
const SCRIPT_HISTORY_OWNER = "scripts";

/** Compile environment for one script's declared parameters. */
function environmentFor(definition: ScriptDefinition): CompileEnvironment {
  const parameters = new Map<string, Type>();
  for (const [name, parameter] of Object.entries(definition.parameters?.parameters ?? {})) {
    parameters.set(name, parameterType(parameter as ExtensionParameter));
  }
  return { declarations: declarationsFromExpressionRegistry(), parameters };
}

/** The declared type of one parameter, from the kind the script author chose. */
export function parameterType(parameter: ExtensionParameter): Type {
  switch (parameter.kind) {
    case "number":
      return NUMBER;
    case "beat":
      return BEAT;
    case "boolean":
      return BOOLEAN;
    case "color":
      return COLOR;
    case "text":
    case "select":
      return STRING;
    case "judgeLine": {
      const multiple =
        parameter.multiple === true ||
        (typeof parameter.count === "number" &&
          Number.isInteger(parameter.count) &&
          parameter.count > 1);
      return multiple ? arrayOf(entityId("line")) : entityId("line");
    }
    case "blockArea":
      return parameter.multiple === true ? arrayOf(NUMBER) : NUMBER;
    default:
      return { kind: "unknown", reason: "the caller supplies this value" };
  }
}

/** Error carrying the first structured compiler diagnostic when a script fails to compile. */
class ScriptCompileError extends Error {
  readonly diagnostic: Diagnostic | undefined;

  constructor(message: string, diagnostic?: Diagnostic) {
    super(message);
    this.name = "ScriptCompileError";
    this.diagnostic = diagnostic;
  }
}

/** Compile one script program, refusing a program that cannot run. */
function compileForRun(
  program: ScriptProgram,
  definition: ScriptDefinition,
):
  | { readonly ok: true; readonly compiled: ReturnType<typeof compileProgram> }
  | { readonly ok: false; readonly reason: string; readonly diagnostic?: Diagnostic } {
  const compiled = compileProgram(
    { name: definition.id, source: program.source, statements: program.statements },
    environmentFor(definition),
  );
  if (!compiled.canExecute || !compiled.typedProgram) {
    const [first] = compiled.diagnostics;
    const node = first?.node.join("/") ?? "<program>";
    return {
      ok: false,
      reason: `Script ${definition.id} does not compile at ${node}: ${first?.code ?? "unknown"}`,
      ...(first ? { diagnostic: first } : {}),
    };
  }
  return { ok: true, compiled };
}

/** Register the shared script shortcut category once. */
function ensureShortcutCategory(): void {
  if (shortcutCategoryDispose) {
    return;
  }
  const registration = shortcutRegistry.registerCategory({
    id: SCRIPT_SHORTCUT_CATEGORY,
    title: "shortcuts.category.scripts",
    order: 900,
  });
  shortcutCategoryDispose = registration.dispose;
}

/** Notify every subscriber of a registry change. */
function notify(): void {
  for (const listener of [...listeners]) {
    listener();
  }
}

/** The step view of a declarative program, or an empty array when unavailable. */
function stepsOfProgram(
  _program: ScriptProgram,
  definition: ScriptDefinition,
): readonly ExtensionScriptStep[] {
  return definition.steps;
}

/** Rebuild the immutable listings from registered records. */
function refreshSnapshot(): void {
  snapshot = Object.freeze(
    [...records.values()].map((record) => {
      const { definition, program } = record;
      return Object.freeze({
        id: definition.id,
        label: definition.label,
        ...(definition.description ? { description: definition.description } : {}),
        ...(record.translations === undefined ? {} : { translations: record.translations }),
        sourceLanguage: record.sourceLanguage,
        ...(record.definition.nameKey === undefined ? {} : { nameKey: record.definition.nameKey }),
        ...(record.definition.descriptionKey === undefined
          ? {}
          : { descriptionKey: record.definition.descriptionKey }),
        ...(definition.icon ? { icon: definition.icon } : {}),
        ...(definition.parameters ? { parameters: definition.parameters } : {}),
        ...(definition.source === undefined ? {} : { source: definition.source }),
        steps: stepsOfProgram(program, definition),
        defaultShortcuts: Object.freeze([...(definition.defaultShortcuts ?? [])]),
        shortcutScope: definition.shortcutScope ?? "editor",
        shortcutId: scriptShortcutId(definition.id),
        ...(definition.folderId === undefined ? {} : { folderId: definition.folderId }),
        ...(definition.builtin === undefined ? {} : { builtin: definition.builtin }),
      });
    }),
  );
  const recency = new Map(recentScriptIds().map((id, index) => [id, index]));
  recentSnapshot = Object.freeze(
    [...snapshot].sort(
      (left, right) =>
        (recency.get(`${SCRIPT_HISTORY_OWNER}:${left.id}`) ?? recency.size) -
        (recency.get(`${SCRIPT_HISTORY_OWNER}:${right.id}`) ?? recency.size),
    ),
  );
}

subscribeScriptRunHistory(() => {
  refreshSnapshot();
  notify();
});

/** Recompile registered programs in the newly active UI language. */
function rebuildLocalizedPrograms(): void {
  let rebuilt = false;
  for (const record of records.values()) {
    try {
      record.program = programFromSteps(record.definition.steps, {
        source: record.definition.source ?? "",
        resolveText: (text) => resolveEffectiveScriptText(record.effective, text, getLanguage()),
      });
      rebuilt = true;
    } catch (error) {
      console.warn("[redux.scripts] could not rebuild localized program", {
        id: record.definition.id,
        error,
      });
    }
  }
  if (rebuilt) {
    refreshSnapshot();
    notify();
  }
}

onLanguageChange((language) => {
  void language;
  rebuildLocalizedPrograms();
});

/** Freeze a resolved parameter map, copying any array values. */
function frozenValues(
  values: Readonly<Record<string, ExtensionParameterValue>>,
): Readonly<Record<string, ParamValue>> {
  return Object.freeze(
    Object.fromEntries(
      Object.entries(values).map(([key, value]) => [
        key,
        Array.isArray(value) ? Object.freeze([...value]) : value,
      ]),
    ),
  );
}

/** Freeze a shallow copy of submitted parameter inputs. */
function frozenInputs(
  values: Readonly<Record<string, ExtensionParameterInput>>,
): Readonly<Record<string, ExtensionParameterInput>> {
  return Object.freeze({ ...values });
}

/** Current chart line count when the schema has a judge-line parameter, else 0. */
function currentJudgeLineCount(schema: ExtensionParameterSchema): number {
  return Object.values(schema.parameters).some((parameter) => parameter.kind === "judgeLine")
    ? (getSelectionSession()?.chart.judgeLineList?.length ?? 0)
    : 0;
}

/** Validated values plus the unmodified inputs kept for the next prompt. */
type CollectedParameterValues =
  | {
      readonly ok: true;
      readonly values: Readonly<Record<string, ParamValue>>;
      readonly inputs: Readonly<Record<string, ExtensionParameterInput>>;
    }
  | { readonly ok: false; readonly issues: readonly ExtensionParameterIssue[] };

/** Current chart noise-area count and active selection indices when a schema has a blockArea parameter. */
function currentBlockAreaContext(schema: ExtensionParameterSchema): {
  readonly blockAreaCount: number;
  readonly selectedBlockAreaIndices: readonly number[];
} {
  if (!Object.values(schema.parameters).some((parameter) => parameter.kind === "blockArea")) {
    return { blockAreaCount: 0, selectedBlockAreaIndices: [] };
  }
  const session = getSelectionSession();
  const blockAreaCount = session?.chart.blockAreaList?.length ?? 0;
  const active = session ? getSelectedBlockArea(session.chart) : null;
  const selectedBlockAreaIndices =
    session && session.multiLineNoiseIndices.length > 0
      ? session.multiLineNoiseIndices
      : active
        ? [active.index]
        : [];
  return { blockAreaCount, selectedBlockAreaIndices };
}

/** Validate raw values, then resolve judge-line/block-area picks and freeze both maps. */
function collectParameterValues(
  schema: ExtensionParameterSchema,
  raw: Readonly<Record<string, unknown>>,
  lineCount: number,
  blockAreaCount = 0,
  selectedBlockAreaIndices: readonly number[] = [],
): CollectedParameterValues {
  const validated = validateParameterValues(schema, raw, { lineCount, blockAreaCount });
  if (!validated.ok) {
    return validated;
  }
  const resolved = resolveParameterValues(schema, validated.values, {
    lineCount,
    blockAreaCount,
    selectedBlockAreaIndices,
  });
  if (!resolved.ok) {
    return resolved;
  }
  return {
    ok: true,
    values: frozenValues(resolved.values),
    inputs: frozenInputs(validated.values),
  };
}

/** Format the first validation issue as a readable run reason. */
function invalidParameterReason(
  record: ScriptRecord,
  issue: { readonly key: string; readonly message: ExtensionText },
): string {
  return `Invalid parameter "${issue.key}": ${record.resolveText(issue.message)}`;
}

let runHistoryFailureNotified = false;

/** Deliver a host-owned script failure warning without requiring package UI permission. */
function notifyHostScriptIssue(
  record: ScriptRecord,
  message: string,
  level: "warning" | "error",
): void {
  try {
    getScriptUiHost()?.notice(
      {
        source: { id: SCRIPT_HISTORY_OWNER, name: "Scripts" },
        signal: record.signal,
      },
      message,
      { level, timeoutMs: 8000 },
    );
  } catch {
    // A missing UI host must not change the script result.
  }
}

/** Warn once that the run log could not be saved; missing UI must not fail the script. */
function reportRunHistoryFailure(record: ScriptRecord): void {
  if (runHistoryFailureNotified) {
    return;
  }
  runHistoryFailureNotified = true;
  notifyHostScriptIssue(record, tRaw("extensions.runLog.saveFailed"), "warning");
}

/** Metadata recorded alongside one script run history entry. */
interface RunRecordDetails {
  readonly chartId?: string;
  readonly chartName?: string;
  readonly error?: string;
  readonly diagnosticCode?: string;
  readonly durationMs?: number;
  readonly counts?: {
    readonly lines: number;
    readonly notes: number;
    readonly events: number;
    readonly blockAreas?: number;
  };
}

/** Persist a run record for every script invocation, including parameterless scripts. */
function recordRun(
  record: ScriptRecord,
  params: Readonly<Record<string, unknown>>,
  status: ScriptRunStatus,
  affectedCount: number,
  details: RunRecordDetails = {},
): void {
  const declaredParams = record.definition.parameters
    ? Object.fromEntries(
        Object.keys(record.definition.parameters.parameters)
          .filter((key) => Object.hasOwn(params, key))
          .map((key) => [key, params[key]]),
      )
    : {};
  const session = getSelectionSession();
  const metaId =
    typeof session?.chart.META?.id === "string" && session.chart.META.id.trim()
      ? session.chart.META.id.trim()
      : undefined;
  const chartId =
    details.chartId ?? metaId ?? (session ? chartFingerprint(session.chart) : undefined);
  const chartName =
    details.chartName ??
    (typeof session?.chart.META?.name === "string" ? session.chart.META.name : undefined);
  if (
    !appendScriptRun({
      owner: SCRIPT_HISTORY_OWNER,
      scriptId: record.definition.id,
      params: declaredParams,
      affectedCount,
      status,
      ...(chartId ? { chartId } : {}),
      ...(chartName ? { chartName } : {}),
      ...(details.error ? { error: details.error } : {}),
      ...(details.diagnosticCode ? { diagnosticCode: details.diagnosticCode } : {}),
      ...(details.durationMs !== undefined ? { durationMs: details.durationMs } : {}),
      ...(details.counts ? { counts: details.counts } : {}),
    })
  ) {
    reportRunHistoryFailure(record);
  }
}

/** Resolved values plus the raw values used to remember the prompt state. */
type ParameterResolution =
  | {
      readonly ok: true;
      readonly values: Readonly<Record<string, ParamValue>>;
      readonly rawValues: Readonly<Record<string, unknown>>;
    }
  | {
      readonly ok: false;
      readonly reason: string;
      readonly rawValues: Readonly<Record<string, unknown>>;
      readonly cancelled?: true;
    };

/** Default wall-clock budget for one script body; interactive prompts are excluded. */
export const SCRIPT_RUN_TIMEOUT_MS = 30_000;

/** Stable error code reported when a script body exceeds its budget. */
const SCRIPT_TIMEOUT_CODE = "scriptTimeout";

let scriptExecutionTail: Promise<void> = Promise.resolve();

/** Reserve the single chart execution lane and return its release callback. */
async function acquireScriptExecutionSlot(): Promise<() => void> {
  const previous = scriptExecutionTail;
  let release!: () => void;
  scriptExecutionTail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  return release;
}

/** Rejection used when a script is unloaded while it runs. */
class ScriptCancelledError extends Error {
  readonly code = "scriptCancelled";

  constructor(scriptId: string) {
    super(`Script "${scriptId}" was cancelled`);
    this.name = "ScriptCancelledError";
  }
}

/** Budget failure whose message starts with the stable `scriptTimeout` code. */
class ScriptTimeoutError extends Error {
  readonly code = SCRIPT_TIMEOUT_CODE;

  constructor(scriptId: string, timeoutMs: number) {
    super(`${SCRIPT_TIMEOUT_CODE}: Script "${scriptId}" did not finish within ${timeoutMs} ms`);
    this.name = "ScriptTimeoutError";
  }
}

/** Resolve the effective budget, falling back to the default for invalid overrides. */
function scriptRunTimeoutMs(options: ScriptRunOptions): number {
  const override = options.timeoutMs;
  return typeof override === "number" && Number.isFinite(override) && override > 0
    ? override
    : SCRIPT_RUN_TIMEOUT_MS;
}

/** Run one script body under a wall-clock budget. */
function withScriptTimeout<T>(
  body: () => T | Promise<T>,
  timeoutMs: number,
  signal: AbortSignal,
  scriptId: string,
): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(new ScriptCancelledError(scriptId));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const settle = (action: () => void): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      action();
    };
    const onAbort = (): void => settle(() => reject(new ScriptCancelledError(scriptId)));
    const timer = setTimeout(
      () => settle(() => reject(new ScriptTimeoutError(scriptId, timeoutMs))),
      timeoutMs,
    );
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      Promise.resolve(body()).then(
        (value) => settle(() => resolve(value)),
        (error: unknown) => settle(() => reject(error)),
      );
    } catch (error) {
      settle(() => reject(error));
    }
  });
}

/** Resolve explicit, remembered, or interactively collected parameters. */
async function resolveParameters(
  key: string,
  record: ScriptRecord,
  explicitValues: Readonly<Record<string, unknown>> | undefined,
  interactive = true,
): Promise<ParameterResolution> {
  const schema = record.definition.parameters;
  if (!schema) {
    return { ok: true, values: Object.freeze({}), rawValues: Object.freeze({}) };
  }
  const lineCount = currentJudgeLineCount(schema);
  const { blockAreaCount, selectedBlockAreaIndices } = currentBlockAreaContext(schema);

  if (explicitValues !== undefined) {
    const rawValues = Object.freeze({ ...explicitValues });
    const collected = collectParameterValues(
      schema,
      explicitValues,
      lineCount,
      blockAreaCount,
      selectedBlockAreaIndices,
    );
    if (!collected.ok) {
      return {
        ok: false,
        reason: invalidParameterReason(record, collected.issues[0]),
        rawValues,
      };
    }
    rememberedParameters.set(key, collected.inputs);
    return { ok: true, values: collected.values, rawValues };
  }

  const initial = rememberedParameters.get(key) ?? frozenInputs(defaultValues(schema));
  if (!interactive) {
    const collected = collectParameterValues(
      schema,
      initial,
      lineCount,
      blockAreaCount,
      selectedBlockAreaIndices,
    );
    return collected.ok
      ? { ok: true, values: collected.values, rawValues: initial }
      : {
          ok: false,
          reason: invalidParameterReason(record, collected.issues[0]),
          rawValues: initial,
        };
  }
  const host = getScriptParameterHost();
  if (!host) {
    const collected = collectParameterValues(
      schema,
      initial,
      lineCount,
      blockAreaCount,
      selectedBlockAreaIndices,
    );
    return collected.ok
      ? { ok: true, values: collected.values, rawValues: initial }
      : {
          ok: false,
          reason: invalidParameterReason(record, collected.issues[0]),
          rawValues: initial,
        };
  }

  const collected = await host.collect(SCRIPT_HISTORY_OWNER, record.definition.id, schema, initial);
  if (collected === null) {
    return {
      ok: false,
      cancelled: true,
      reason: "Parameter collection was cancelled",
      rawValues: initial,
    };
  }
  const result = collectParameterValues(
    schema,
    collected,
    lineCount,
    blockAreaCount,
    selectedBlockAreaIndices,
  );
  if (!result.ok) {
    return {
      ok: false,
      reason: invalidParameterReason(record, result.issues[0]),
      rawValues: Object.freeze({ ...collected }),
    };
  }
  rememberedParameters.set(key, result.inputs);
  return { ok: true, values: result.values, rawValues: Object.freeze({ ...collected }) };
}

/** Read one authored definition into the compiled shape the registry stores. */
function withProgram(
  definition: RegisteredScriptDefinition,
  resolveText: (text: ExtensionText) => string,
): { readonly definition: RegisteredScriptDefinition; readonly program: ScriptProgram } {
  try {
    const program = programFromSteps(definition.steps, {
      source: definition.source ?? "",
      resolveText,
    });
    return { definition, program };
  } catch (error) {
    if (error instanceof StepProgramRefused) {
      throw new ApiProtocolError("invalid_request", `Script ${definition.id}: ${error.message}`, {
        cause: error,
      });
    }
    throw error;
  }
}

/** Application-wide standalone script registry. */
export const scriptRegistry = {
  /**
   * Register one standalone script and its shortcut entry.
   *
   * Duplicate ids and invalid step programs are rejected before the script
   * becomes visible to the workbench or the shortcut editor.
   */
  register(authored: ScriptDefinition, options: ScriptRegisterOptions = {}): ScriptDisposer {
    const id = authored.id.trim();
    if (!id) {
      throw new ApiProtocolError("invalid_request", "Script id must be non-empty");
    }
    if (records.has(id)) {
      throw new ApiProtocolError("invalid_request", `Script id is already registered: ${id}`);
    }
    const translations = normalizeScriptTranslations(authored.translations);
    const sourceLanguage = normalizeScriptLanguage(authored.sourceLanguage) ?? "en";
    const owner = scriptTranslationOwner(id, authored.builtin === true);
    const effective = effectiveScriptTranslations(translations, sourceLanguage);
    const resolveText =
      options.resolveText ??
      ((text: ExtensionText) => resolveEffectiveScriptText(effective, text, getLanguage()));
    const { label: _label, description: authoredDescription, ...remaining } = authored;
    const description =
      authoredDescription === undefined ? undefined : extensionTextKey(owner, authoredDescription);
    const normalizedDefinition: RegisteredScriptDefinition = {
      ...remaining,
      id,
      label: extensionTextKey(owner, authored.label),
      ...(description === undefined ? {} : { description }),
      ...(authored.nameKey === undefined ? {} : { nameKey: authored.nameKey }),
      ...(authored.descriptionKey === undefined ? {} : { descriptionKey: authored.descriptionKey }),
      ...(translations === undefined ? {} : { translations }),
      sourceLanguage,
    };
    const { definition, program } = withProgram(normalizedDefinition, resolveText);
    const signal = options.signal ?? new AbortController().signal;
    let shortcutDispose: ShortcutDisposer | undefined;
    let translationsDispose: ScriptDisposer | undefined;
    let active = true;
    const record: ScriptRecord = {
      definition,
      program,
      signal,
      translations,
      sourceLanguage,
      effective,
      owner,
      resolveText: (text) => resolveText(text),
    };
    const unregister = (): void => {
      if (!active) {
        return;
      }
      active = false;
      records.delete(id);
      rememberedParameters.delete(id);
      shortcutDispose?.();
      translationsDispose?.();
      refreshSnapshot();
      notify();
    };
    try {
      if (
        translations !== undefined ||
        typeof authored.label !== "string" ||
        (authored.description !== undefined && typeof authored.description !== "string")
      ) {
        translationsDispose = registerScriptTranslations(owner, translations, sourceLanguage);
      }
      if (options.shortcut !== false) {
        ensureShortcutCategory();
        shortcutDispose = shortcutRegistry.registerShortcut({
          id: scriptShortcutId(id),
          category: SCRIPT_SHORTCUT_CATEGORY,
          title: definition.label,
          defaults: [...(definition.defaultShortcuts ?? [])],
          scope: definition.shortcutScope ?? "editor",
          run: () => {
            void scriptRegistry.run(id);
          },
          enabled: () => active && !signal.aborted,
        });
      }
      signal.addEventListener("abort", unregister, { once: true });
      records.set(id, record);
      refreshSnapshot();
      notify();
    } catch (error) {
      shortcutDispose?.();
      translationsDispose?.();
      throw error;
    }
    return unregister;
  },

  /**
   * Execute one registered whole script, including parameter collection and
   * run-history recording. Failures resolve with a readable reason.
   */
  async run(
    id: string,
    values?: Readonly<Record<string, unknown>>,
    options: ScriptRunOptions = {},
  ): Promise<ScriptResult> {
    const record = records.get(id);
    if (!record) {
      return { ok: false, reason: "Script is not registered" };
    }
    let rawValues: Readonly<Record<string, unknown>> = values ?? Object.freeze({});
    let failedAffectedCount = 0;
    let failedDiagnosticCode: string | undefined;
    let failedDiagnostic: Diagnostic | undefined;
    const runStartedAt = Date.now();
    try {
      const params = await resolveParameters(id, record, values, options.interactive !== false);
      rawValues = params.rawValues;
      if (!params.ok) {
        if (params.cancelled) {
          return { ok: false, cancelled: true, reason: params.reason };
        }
        recordRun(record, rawValues, "failed", 0, {
          error: params.reason,
          durationMs: Date.now() - runStartedAt,
        });
        if (options.notifyOnError !== false) {
          notifyHostScriptIssue(record, params.reason, "error");
        }
        return params;
      }
      const releaseExecutionSlot = await acquireScriptExecutionSlot();
      try {
        let status: ScriptRunStatus = "committed";
        let affectedCount = 0;
        let runCounts:
          | {
              readonly lines: number;
              readonly notes: number;
              readonly events: number;
              readonly blockAreas?: number;
            }
          | undefined;
        const timeoutMs = scriptRunTimeoutMs(options);
        const executionController = new AbortController();
        const abortExecution = (): void => executionController.abort();
        record.signal.addEventListener("abort", abortExecution, { once: true });
        try {
          await withScriptTimeout(
            async () => {
              const program = record.program;
              const compiled = compileForRun(program, record.definition);
              if (!compiled.ok) {
                throw new ScriptCompileError(compiled.reason, compiled.diagnostic);
              }
              const session = getSelectionSession();
              const beforeChart = session?.chart;
              const runOptions: RunProgramOptions = {
                params: params.values,
                signal: executionController.signal,
                timeoutMs,
                ...(options.aiPolicy ? { aiPolicy: options.aiPolicy } : {}),
                metadata: {
                  ...(options.origin ? { origin: options.origin } : {}),
                  recipe: {
                    id,
                    name: record.definition.label,
                    version: 1,
                    params: params.values,
                  },
                },
                onNotice: (message) =>
                  getScriptUiHost()?.notice(
                    {
                      source: { id: SCRIPT_HISTORY_OWNER, name: "Scripts" },
                      signal: record.signal,
                    },
                    record.resolveText(message),
                    { level: "info" },
                  ),
              };
              const result = await runProgramAsync(
                session,
                {
                  name: record.definition.id,
                  source: program.source,
                  statements: program.statements,
                },
                environmentFor(record.definition),
                runOptions,
              );
              if (!result.ok) {
                failedAffectedCount = result.plan?.affectedObjectIds.length ?? 0;
                failedDiagnosticCode = result.code;
                failedDiagnostic = result.diagnostic;
                if (result.code === "cancelled") {
                  throw new ScriptCancelledError(id);
                }
                if (result.code === "timeout") {
                  throw new ScriptTimeoutError(id, timeoutMs);
                }
                throw new ApiProtocolError("invalid_request", result.reason);
              }
              status = result.status;
              affectedCount = result.plan.affectedObjectIds.length;
              if (beforeChart) {
                const summary = summarizeRuntimePlan(beforeChart, result.plan);
                const blockAreasDelta = summary.blockAreas
                  ? summary.blockAreas.added +
                    summary.blockAreas.updated +
                    summary.blockAreas.deleted
                  : 0;
                runCounts = {
                  lines: summary.lines.added + summary.lines.updated + summary.lines.deleted,
                  notes: summary.notes.added + summary.notes.updated + summary.notes.deleted,
                  events: summary.events.added + summary.events.updated + summary.events.deleted,
                  ...(blockAreasDelta > 0 ? { blockAreas: blockAreasDelta } : {}),
                };
              }
            },
            timeoutMs,
            record.signal,
            id,
          );
        } finally {
          executionController.abort();
          record.signal.removeEventListener("abort", abortExecution);
        }
        recordRun(record, rawValues, status, affectedCount, {
          durationMs: Date.now() - runStartedAt,
          ...(runCounts ? { counts: runCounts } : {}),
        });
        options.onComplete?.({
          status,
          affectedCount,
          ...(runCounts ? { counts: runCounts } : {}),
        });
        return { ok: true };
      } finally {
        releaseExecutionSlot();
      }
    } catch (error) {
      if (error instanceof ScriptCancelledError) {
        return { ok: false, cancelled: true, reason: error.message };
      }
      const reason = errorMessage(error);
      if (error instanceof ScriptCompileError && error.diagnostic && !failedDiagnostic) {
        failedDiagnostic = error.diagnostic;
        failedDiagnosticCode ??= error.diagnostic.code;
      }
      const diagnosticCode = failedDiagnosticCode ?? classifyRuntimeError(reason);
      recordRun(record, rawValues, "failed", failedAffectedCount, {
        error: reason,
        diagnosticCode,
        durationMs: Date.now() - runStartedAt,
      });
      if (options.notifyOnError !== false) {
        const localized = failedDiagnostic
          ? formatCompilerDiagnostic(failedDiagnostic).message
          : failedDiagnosticCode && failedDiagnosticCode.includes(".")
            ? formatCompilerDiagnostic({
                code: failedDiagnosticCode as Parameters<
                  typeof formatCompilerDiagnostic
                >[0]["code"],
                range: { start: 0, end: 0 },
                node: [],
                params: {},
              }).message
            : formatRuntimeFailure(reason, failedDiagnosticCode);
        notifyHostScriptIssue(record, localized || reason, "error");
      }
      return { ok: false, reason };
    }
  },

  /** Every registered script in registration order. */
  list(): readonly ScriptSnapshot[] {
    return snapshot;
  },

  /** Registered scripts ordered by most recent run. */
  listRecentFirst(): readonly ScriptSnapshot[] {
    return recentSnapshot;
  },

  /** Stable history keys ordered by most recent run. */
  recentIds(): readonly string[] {
    return recentScriptIds();
  },

  /** Observe registration, unregistration, and recency changes. */
  subscribe(listener: () => void): ScriptDisposer {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  /** Whether a script id is currently registered. */
  hasScript(id: string): boolean {
    return records.has(id);
  },
};

/** Fixed id prefix for declarative scripts registered from the local MCP bridge. */
export const TEMPORARY_SCRIPT_OWNER = "mcp.temporary";

const MAX_TEMPORARY_SCRIPTS = 8;
const temporaryScripts = new Map<string, { dispose: () => void }>();
let nextTemporaryScript = 0;

/** One declarative-only script registered for the local MCP session. */
export interface TemporaryScriptDefinition {
  readonly id?: string;
  readonly label: string;
  readonly description?: string;
  readonly parameters?: ExtensionParameterSchema;
  readonly steps: readonly ExtensionScriptStep[];
}

/** Stable registry key of one temporary MCP script. */
export function temporaryScriptKey(id: string): string {
  return `${TEMPORARY_SCRIPT_OWNER}.${id}`;
}

/** Register or replace one in-memory declarative script for MCP callers. */
export function registerTemporaryScript(definition: TemporaryScriptDefinition): {
  readonly key: string;
  readonly id: string;
  readonly label: string;
  readonly steps: readonly ExtensionScriptStep[];
} {
  if (!definition.label.trim()) {
    throw new ApiProtocolError("invalid_request", "Temporary script label must not be empty");
  }
  if (definition.id !== undefined && !/^[a-z][a-z0-9._-]{0,63}$/.test(definition.id)) {
    throw new ApiProtocolError(
      "invalid_request",
      "Temporary script id must use lowercase letters, digits, dots, hyphens, or underscores",
    );
  }
  const issue = validateStepProgram(definition.steps);
  if (issue) {
    throw new ApiProtocolError("invalid_request", `Temporary script has invalid steps: ${issue}`);
  }
  const localId = definition.id ?? `temp.${++nextTemporaryScript}`;
  const previous = temporaryScripts.get(localId);
  if (previous) {
    previous.dispose();
    temporaryScripts.delete(localId);
  } else if (temporaryScripts.size >= MAX_TEMPORARY_SCRIPTS) {
    const oldest = temporaryScripts.keys().next().value as string | undefined;
    if (oldest !== undefined) {
      temporaryScripts.get(oldest)?.dispose();
      temporaryScripts.delete(oldest);
    }
  }
  const key = temporaryScriptKey(localId);
  const dispose = scriptRegistry.register(
    {
      id: key,
      label: definition.label,
      ...(definition.description === undefined ? {} : { description: definition.description }),
      ...(definition.parameters === undefined ? {} : { parameters: definition.parameters }),
      steps: definition.steps,
    },
    { shortcut: false },
  );
  temporaryScripts.set(localId, { dispose });
  return { key, id: localId, label: definition.label, steps: definition.steps };
}

/** Dispose one temporary script, or all of them when no selector is supplied. */
export function clearTemporaryScripts(selector?: string): number {
  const target = selector?.trim();
  let cleared = 0;
  for (const [localId, record] of [...temporaryScripts]) {
    const key = temporaryScriptKey(localId);
    const matches = target === undefined || target === "" || target === localId || target === key;
    if (matches) {
      record.dispose();
      temporaryScripts.delete(localId);
      cleared += 1;
    }
  }
  return cleared;
}
