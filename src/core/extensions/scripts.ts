/* eslint-disable max-lines -- script registration, execution, parameters, and UI capabilities share one registry. */
/** Extension-owned script registration, parameter resolution, shortcuts, and run history. */
import { ApiProtocolError } from "../contracts/result.ts";
import { chartFingerprint } from "../edit/document/chartRevision.ts";
import { getSelectionSession } from "../edit/selection/api.ts";
import { chart as chartApi, type ChartHandle } from "../api/chart.ts";
import { selection as selectionApi, type SelectionHandle } from "../api/selection.ts";
import {
  transaction as transactionApi,
  type ChartTransactionResult,
  type TransactionHandle,
} from "../api/transaction.ts";
import type { ScriptApi } from "../api/layers.ts";
import { shortcutRegistry } from "../shortcuts/registry.ts";
import type { Shortcut, ShortcutDisposer, ShortcutScope } from "../shortcuts/types.ts";
import type { TrustedExtensionManifest } from "./extensionContract.ts";
import {
  getScriptUiHost,
  getScriptParameterHost,
  requireScriptUiHost,
  type ScriptUiGuideResult,
  type ScriptUiProgressHandle,
  type ScriptUiInputOptions,
  type ScriptUiSelectOptions,
  type ScriptUiCapability,
  type ScriptUiHost,
  type ScriptUiRequest,
  type ScriptUiSource,
  type ParamValue,
} from "./scriptUi.ts";
import {
  defaultValues,
  resolveParameterValues,
  validateParameterValues,
  type ExtensionParameterInput,
  type ExtensionParameterIssue,
  type ExtensionParameterSchema,
  type ExtensionParameterValue,
} from "../scripts/parameters.ts";
import {
  getExtensionUiHost,
  requireExtensionUiHost,
  type ExtensionPanelDefinition,
  type ExtensionOverlayDefinition,
  type ExtensionSidebarDefinition,
  type ExtensionUiCapability,
  type ExtensionUiRequest,
} from "./extensionUi.ts";
import type { ExtensionDisposer } from "./registry.ts";
import type {
  ExtensionDesignCatalog,
  ExtensionDesignEvent,
  ExtensionDesignNode,
  ExtensionDesignPanelDefinition,
} from "./designComponents.ts";
import {
  ExtensionCapabilityError,
  requireExtensionCapability,
  type ExtensionCapability,
} from "./capabilities.ts";
import { gatedSelection } from "./selectionGate.ts";
import {
  createExtensionI18n,
  extensionTextKey,
  resolveExtensionText,
  type ExtensionText,
  type ExtensionTranslations,
} from "../scripts/i18n.ts";
import type { CompileEnvironment } from "../scripts/compiler/compile.ts";
import { declarationsFromExpressionRegistry } from "../scripts/compiler/chartAccess.ts";
import { requiredProgramCapabilities } from "../scripts/compiler/capabilities.ts";
import { compileProgram } from "../scripts/compiler/compile.ts";
import type { Diagnostic } from "../scripts/compiler/diagnostics.ts";
import {
  classifyRuntimeError,
  formatCompilerDiagnostic,
  formatRuntimeFailure,
} from "../scripts/compiler/diagnosticMessages.ts";
import { summarizeRuntimePlan } from "../scripts/compiler/planPreview.ts";
import type { RunProgramOptions } from "../scripts/compiler/runtime.ts";
import { runProgramAsync } from "../scripts/compiler/workerEngine.ts";
import {
  arrayOf,
  BEAT,
  BOOLEAN,
  COLOR,
  entityId,
  NUMBER,
  STRING,
  type Type,
} from "../scripts/compiler/types.ts";
import type { ExtensionParameter } from "../scripts/parameters.ts";
import type { ScriptProgram } from "../scripts/scriptProgram.ts";
import { programFromSteps, stepsFromProgram, StepProgramRefused } from "../scripts/stepProgram.ts";
import {
  requiredStepCapabilities,
  validateStepProgram,
  type ExtensionScriptStep,
} from "../scripts/steps.ts";
import {
  appendScriptRun,
  recentScriptIds,
  subscribeScriptRunHistory,
  type ScriptRunStatus,
} from "./scriptRunHistory.ts";
import { tRaw } from "../../i18n/index.ts";
import { errorMessage } from "../utils/errors.ts";
import {
  normalizeExtensionSoundRequest,
  requireExtensionAudioHost,
  type ExtensionSoundRequest,
} from "./extensionAudio.ts";

export type { ExtensionScriptStep } from "../scripts/steps.ts";

/** Capability-gated editor handles one script can reach. */
export interface ScriptEditorContext {
  readonly selection: SelectionHandle;
  readonly chart: ChartHandle;
  readonly transaction: TransactionHandle;
}

/** Host UI handles available to one Extension, each checked against its grant. */
export interface ScriptUiContext {
  readonly capabilities: readonly (ScriptUiCapability | ExtensionUiCapability)[];
  notice(message: ExtensionText, options?: Parameters<ScriptUiHost["notice"]>[2]): void;
  playSound(request: ExtensionSoundRequest): void;
  confirm(message: ExtensionText): Promise<boolean>;
  progress(title: ExtensionText, totalSteps?: number): ScriptUiProgressHandle;
  input(options: ScriptInputOptions): Promise<string | null>;
  select(options: ScriptSelectOptions): Promise<string | null>;
  guide(options: ScriptGuideOptions): Promise<ScriptUiGuideResult>;
  registerPanel(definition: ExtensionPanelDefinition): ExtensionDisposer;
  designCatalog(): Promise<ExtensionDesignCatalog>;
  registerDesignPanel(
    definition: Omit<ExtensionDesignPanelDefinition, "onEvent"> & {
      readonly component: ExtensionDesignNode;
      onEvent?(event: ExtensionDesignEvent): void;
    },
  ): ExtensionDisposer;
  registerSidebar(definition: ExtensionSidebarDefinition): ExtensionDisposer;
  registerOverlay(definition: ExtensionOverlayDefinition): ExtensionDisposer;
}

export type { ParamValue } from "./scriptUi.ts";

/** Options for a single-line or multiline text prompt. */
export interface ScriptInputOptions {
  readonly title: ExtensionText;
  readonly description?: ExtensionText;
  readonly defaultValue?: string;
  readonly placeholder?: ExtensionText;
  readonly multiline?: boolean;
  readonly confirmLabel?: ExtensionText;
  readonly cancelLabel?: ExtensionText;
}

export interface ScriptSelectOption {
  readonly value: string;
  readonly label: ExtensionText;
  readonly disabled?: boolean;
}

/** Options for a single-choice selection prompt. */
export interface ScriptSelectOptions {
  readonly title: ExtensionText;
  readonly description?: ExtensionText;
  readonly options: readonly ScriptSelectOption[];
  readonly defaultValue?: string;
  readonly cancelLabel?: ExtensionText;
}

export interface ScriptGuideStep {
  readonly title: ExtensionText;
  readonly description?: ExtensionText;
  readonly input?: ScriptInputOptions;
  readonly select?: ScriptSelectOptions;
}

export interface ScriptGuideOptions {
  readonly title: ExtensionText;
  readonly description?: ExtensionText;
  readonly steps: readonly ScriptGuideStep[];
  readonly previousLabel?: ExtensionText;
  readonly nextLabel?: ExtensionText;
  readonly cancelLabel?: ExtensionText;
  readonly finishLabel?: ExtensionText;
}

/** The context an Extension script receives when it runs. */
export interface ExtensionScriptContext {
  readonly manifest: TrustedExtensionManifest;
  readonly signal: AbortSignal;
  /** Fixed script-layer facade; plugin registration and host administration are absent. */
  readonly api: ScriptApi;
  readonly i18n: ReturnType<typeof createExtensionI18n>;
  readonly editor: ScriptEditorContext;
  readonly params: Readonly<Record<string, ParamValue>>;
  readonly ui: ScriptUiContext;
}

/** A script contribution written as declarative steps or code the package runs. */
export interface ExtensionScriptDefinition {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly icon?: string;
  readonly defaultShortcuts?: readonly Shortcut[];
  /** Where the script shortcut runs; defaults to the editor workspace. */
  readonly shortcutScope?: ShortcutScope;
  readonly parameters?: ExtensionParameterSchema;
  /** Optional author-provided source shown when a code script cannot become blocks. */
  readonly source?: string;
  /**
   * The declarative step vocabulary. Registration validates these steps and
   * converts them into the host-owned program; authors never supply an AST.
   */
  readonly steps?: readonly ExtensionScriptStep[];
  readonly run?: (context: ExtensionScriptContext) => void | Promise<void>;
}

/** The immutable listing entry for one registered script. */
export interface ExtensionScriptSnapshot {
  readonly id: string;
  readonly scriptId: string;
  readonly owner: string;
  readonly manifest: TrustedExtensionManifest;
  readonly label: string;
  readonly description?: string;
  readonly icon?: string;
  readonly parameters?: ExtensionParameterSchema;
  readonly source?: string;
  /** The editor's step view of the program, when the editor can show it. */
  readonly steps?: readonly ExtensionScriptStep[];
}

/** Execution metrics delivered to internal callers such as quick-run. */
export interface ScriptRunSummary {
  readonly status: ScriptRunStatus;
  readonly affectedCount: number;
  readonly counts?: { readonly lines: number; readonly notes: number; readonly events: number };
}

/** The result of one script invocation; failures carry a readable reason. */
export type ExtensionScriptResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string; readonly cancelled?: true };

/** Everything the registry needs to run one registered script. */
interface ScriptRecord {
  readonly definition: ExtensionScriptDefinition;
  /** Host-owned compiled form derived from declarative steps; never author input. */
  readonly program: ScriptProgram | undefined;
  readonly owner: string;
  readonly manifest: TrustedExtensionManifest;
  readonly scriptId: string;
  readonly signal: AbortSignal;
  readonly translations: ExtensionTranslations | undefined;
  /** Capability-gated facade for this package, resolved when a script runs. */
  readonly api: () => ScriptApi;
  readonly onFailure: ((error: unknown, action: string) => void) | undefined;
}

interface OwnerShortcutGroup {
  readonly categoryId: string;
  readonly dispose: () => void;
  count: number;
}

const records = new Map<string, ScriptRecord>();
const listeners = new Set<() => void>();
const ownerGroups = new Map<string, OwnerShortcutGroup>();
const rememberedParameters = new Map<string, Readonly<Record<string, ExtensionParameterInput>>>();
let nextCategoryOrder = 900;
let snapshot: readonly ExtensionScriptSnapshot[] = Object.freeze([]);
let recentSnapshot: readonly ExtensionScriptSnapshot[] = Object.freeze([]);

/** Registry key for one owner script. */
function scriptKey(owner: string, id: string): string {
  return `${owner}:${id}`;
}

/**
 * The compile environment a script runs in: its declared parameters, typed.
 *
 * A parameter kind is the contract a program is checked against, so this is the
 * only place a parameter becomes a type. A judge-line or expression parameter
 * cannot be typed by the language, so it stays dynamic and the program may read
 * it without a check.
 */
function environmentFor(definition: ScriptDefinitionForCompile): CompileEnvironment {
  const parameters = new Map<string, Type>();
  for (const [name, parameter] of Object.entries(definition.parameters?.parameters ?? {})) {
    parameters.set(name, parameterType(parameter as ExtensionParameter));
  }
  return { declarations: declarationsFromExpressionRegistry(), parameters };
}

/** The declared type of one parameter, from the kind the package chose. */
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

/** Compile one program against its manifest, refusing a program that cannot run. */
function compileForRun(
  program: ScriptProgram,
  definition: ScriptDefinitionForCompile,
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

/** The capabilities one program uses, checked against what its manifest declares. */
function requireProgramCapabilities(
  program: ScriptProgram,
  manifest: TrustedExtensionManifest,
  definition: ScriptDefinitionForCompile,
): void {
  const result = compileForRun(program, definition);
  if (!result.ok) {
    throw new ScriptCompileError(result.reason, result.diagnostic);
  }
  const granted = new Set(manifest.capabilities ?? []);
  const typed = result.compiled.typedProgram;
  if (!typed) {
    return;
  }
  for (const requirement of requiredProgramCapabilities(typed)) {
    requireExtensionCapability(granted, requirement.capability, requirement.action);
  }
}

/** The parts of a script definition a compilation needs. */
type ScriptDefinitionForCompile = Pick<ExtensionScriptDefinition, "id" | "parameters">;

/** Host-qualified shortcut id for one owner script. */
function scriptId(owner: string, id: string): string {
  return `extension.${owner}.script.${id}`;
}

/** Former shortcut id whose stored bindings migrate to the Extension id. */
function legacyScriptId(owner: string, id: string): string {
  return `mod.${owner}.script.${id}`;
}

/** Build the request origin shown by host UI. */
function sourceOf(
  manifest: TrustedExtensionManifest,
  translations: ExtensionTranslations | undefined,
): ScriptUiSource {
  return {
    id: manifest.id,
    name: resolveExtensionText(manifest.id, translations, { key: "name" }),
  };
}

/** Resolve live editor handles; individual calls report unavailable runtimes via ApiResult. */
function editor(): ScriptEditorContext {
  return {
    selection: selectionApi,
    chart: chartApi,
    transaction: transactionApi,
  };
}

/** Notify script listeners over a copy of the subscriber set. */
function notify(): void {
  for (const listener of [...listeners]) {
    listener();
  }
}

/** The step view of a declarative program, or an empty object when it has none. */
function stepProjectionOf(program: ScriptProgram): { steps?: readonly ExtensionScriptStep[] } {
  const steps = stepsFromProgram(program);
  return steps === undefined ? {} : { steps };
}

/** Rebuild the full and recent-first listings from registered records. */
function refreshSnapshot(): void {
  snapshot = Object.freeze(
    [...records.values()].map((record) =>
      Object.freeze({
        id: scriptKey(record.owner, record.definition.id),
        scriptId: record.scriptId,
        owner: record.owner,
        manifest: record.manifest,
        label: extensionTextKey(record.owner, record.definition.label),
        ...(record.definition.description
          ? { description: extensionTextKey(record.owner, record.definition.description) }
          : {}),
        ...(record.definition.icon ? { icon: record.definition.icon } : {}),
        ...(record.definition.parameters ? { parameters: record.definition.parameters } : {}),
        ...(record.definition.source || typeof record.definition.run === "function"
          ? { source: record.definition.source ?? record.definition.run?.toString() }
          : {}),
        ...(record.program ? stepProjectionOf(record.program) : {}),
      }),
    ),
  );
  const recency = new Map(recentScriptIds().map((id, index) => [id, index]));
  recentSnapshot = Object.freeze(
    [...snapshot].sort(
      (left, right) =>
        (recency.get(left.id) ?? recency.size) - (recency.get(right.id) ?? recency.size),
    ),
  );
}

subscribeScriptRunHistory(() => {
  refreshSnapshot();
  notify();
});

/**
 * Build the UI handles for one package.
 *
 * `granted` is the manifest's capability set; each method checks its own
 * capability before reaching the host adapter.
 */
export function createExtensionUiContext(
  manifest: TrustedExtensionManifest,
  translations: ExtensionTranslations | undefined,
  signal: AbortSignal,
  granted: ReadonlySet<ExtensionCapability> = new Set(),
): ScriptUiContext {
  const requireCapability = (capability: ExtensionCapability, action: string): void => {
    requireExtensionCapability(granted, capability, action);
  };
  const source = sourceOf(manifest, translations);
  const request: ScriptUiRequest = { source, signal };
  const surfaceRequest: ExtensionUiRequest = { source, signal };
  const soundTimes: number[] = [];
  const capabilities = [
    ...(getScriptUiHost()?.capabilities ?? []),
    ...(getExtensionUiHost()?.capabilities ?? []),
  ];
  const resolveInput = (options: ScriptInputOptions): ScriptUiInputOptions => ({
    title: resolveExtensionText(manifest.id, translations, options.title),
    ...(options.description === undefined
      ? {}
      : { description: resolveExtensionText(manifest.id, translations, options.description) }),
    ...(options.defaultValue === undefined ? {} : { defaultValue: options.defaultValue }),
    ...(options.placeholder === undefined
      ? {}
      : { placeholder: resolveExtensionText(manifest.id, translations, options.placeholder) }),
    ...(options.multiline === undefined ? {} : { multiline: options.multiline }),
    ...(options.confirmLabel === undefined
      ? {}
      : { confirmLabel: resolveExtensionText(manifest.id, translations, options.confirmLabel) }),
    ...(options.cancelLabel === undefined
      ? {}
      : { cancelLabel: resolveExtensionText(manifest.id, translations, options.cancelLabel) }),
  });
  const resolveSelect = (options: ScriptSelectOptions): ScriptUiSelectOptions => ({
    title: resolveExtensionText(manifest.id, translations, options.title),
    ...(options.description === undefined
      ? {}
      : { description: resolveExtensionText(manifest.id, translations, options.description) }),
    options: options.options.map((option) => ({
      value: option.value,
      label: resolveExtensionText(manifest.id, translations, option.label),
      ...(option.disabled === undefined ? {} : { disabled: option.disabled }),
    })),
    ...(options.defaultValue === undefined ? {} : { defaultValue: options.defaultValue }),
    ...(options.cancelLabel === undefined
      ? {}
      : { cancelLabel: resolveExtensionText(manifest.id, translations, options.cancelLabel) }),
  });
  return {
    capabilities,
    notice: (message, options) => {
      requireCapability("ui.notice", "ui.notice");
      return requireScriptUiHost("notice").notice(
        request,
        resolveExtensionText(manifest.id, translations, message),
        options,
      );
    },
    playSound: (rawRequest) => {
      requireCapability("audio.play", "ui.playSound");
      const request = normalizeExtensionSoundRequest(rawRequest);
      const host = requireExtensionAudioHost();
      const now = Date.now();
      while (soundTimes.length && now - soundTimes[0] >= 1_000) {
        soundTimes.shift();
      }
      if (soundTimes.length >= 12) {
        return;
      }
      soundTimes.push(now);
      host.playSound(request);
    },
    confirm: (message) => {
      requireCapability("ui.dialog", "ui.confirm");
      return requireScriptUiHost("confirm").confirm(
        request,
        resolveExtensionText(manifest.id, translations, message),
      );
    },
    progress: (title, totalSteps) => {
      requireCapability("ui.notice", "ui.progress");
      return requireScriptUiHost("progress").progress(
        request,
        resolveExtensionText(manifest.id, translations, title),
        totalSteps,
      );
    },
    input: (options) => {
      requireCapability("ui.dialog", "ui.input");
      return requireScriptUiHost("input").input(request, resolveInput(options));
    },
    select: (options) => {
      requireCapability("ui.dialog", "ui.select");
      return requireScriptUiHost("select").select(request, resolveSelect(options));
    },
    guide: (options) => {
      requireCapability("ui.dialog", "ui.guide");
      return requireScriptUiHost("guide").guide(request, {
        title: resolveExtensionText(manifest.id, translations, options.title),
        ...(options.description === undefined
          ? {}
          : { description: resolveExtensionText(manifest.id, translations, options.description) }),
        steps: options.steps.map((step) => ({
          title: resolveExtensionText(manifest.id, translations, step.title),
          ...(step.description === undefined
            ? {}
            : { description: resolveExtensionText(manifest.id, translations, step.description) }),
          ...(step.input === undefined ? {} : { input: resolveInput(step.input) }),
          ...(step.select === undefined ? {} : { select: resolveSelect(step.select) }),
        })),
        ...(options.previousLabel === undefined
          ? {}
          : {
              previousLabel: resolveExtensionText(manifest.id, translations, options.previousLabel),
            }),
        ...(options.nextLabel === undefined
          ? {}
          : { nextLabel: resolveExtensionText(manifest.id, translations, options.nextLabel) }),
        ...(options.cancelLabel === undefined
          ? {}
          : { cancelLabel: resolveExtensionText(manifest.id, translations, options.cancelLabel) }),
        ...(options.finishLabel === undefined
          ? {}
          : { finishLabel: resolveExtensionText(manifest.id, translations, options.finishLabel) }),
      });
    },
    registerPanel: (definition) => {
      requireCapability("ui.panel", "ui.registerPanel");
      return requireExtensionUiHost("panel").registerPanel(surfaceRequest, definition);
    },
    designCatalog: async () => {
      requireCapability("ui.panel", "ui.designCatalog");
      return requireExtensionUiHost("panel").designCatalog();
    },
    registerDesignPanel: (definition) => {
      requireCapability("ui.panel", "ui.registerDesignPanel");
      return requireExtensionUiHost("panel").registerDesignPanel(surfaceRequest, definition);
    },
    registerSidebar: (definition) => {
      requireCapability("ui.sidebar", "ui.registerSidebar");
      return requireExtensionUiHost("sidebar").registerSidebar(surfaceRequest, definition);
    },
    registerOverlay: (definition) => {
      requireCapability("ui.overlay", "ui.registerOverlay");
      return requireExtensionUiHost("overlay").registerOverlay(surfaceRequest, definition);
    },
  };
}

/** Create or reuse the shortcut category shared by one owner's scripts. */
function registerOwnerGroup(owner: string, manifest: TrustedExtensionManifest): OwnerShortcutGroup {
  const existing = ownerGroups.get(owner);
  if (existing) {
    existing.count += 1;
    return existing;
  }
  const registration = shortcutRegistry.registerCategory({
    id: `extension.${owner}`,
    title: extensionTextKey(owner, { key: "category" }),
    order: nextCategoryOrder++,
  });
  const group = { categoryId: registration.id, dispose: registration.dispose, count: 1 };
  ownerGroups.set(owner, group);
  return group;
}

/** Drop one owner-group reference; the last release disposes the category. */
function releaseOwnerGroup(owner: string): void {
  const group = ownerGroups.get(owner);
  if (!group) {
    return;
  }
  group.count -= 1;
  if (group.count <= 0) {
    group.dispose();
    ownerGroups.delete(owner);
  }
}

/** Build the gated script context, including editor and UI handles. */
function contextFor(
  record: ScriptRecord,
  params: Readonly<Record<string, ParamValue>>,
  onTransactionResult?: (result: ChartTransactionResult) => void,
): ExtensionScriptContext {
  const currentEditor = editor();
  const granted = new Set(record.manifest.capabilities ?? []);
  const requireCapability = (capability: ExtensionCapability, action: string): void => {
    requireExtensionCapability(granted, capability, action);
  };
  const trackedTransaction: TransactionHandle = onTransactionResult
    ? Object.freeze({
        ...currentEditor.transaction,
        write: Object.freeze({
          ...currentEditor.transaction.write,
          apply: (input: Parameters<TransactionHandle["write"]["apply"]>[0]) => {
            const applied = currentEditor.transaction.write.apply(input);
            if (applied.ok) {
              onTransactionResult(applied.value);
            }
            return applied;
          },
        }),
      })
    : currentEditor.transaction;
  const gatedEditor: ScriptEditorContext = {
    get selection() {
      if (!granted.has("selection.read") && !granted.has("selection.write")) {
        throw new ExtensionCapabilityError("selection.read", "editor.selection");
      }
      return gatedSelection(currentEditor.selection, granted);
    },
    get chart() {
      requireCapability("chart.read", "editor.chart");
      return currentEditor.chart;
    },
    get transaction() {
      requireCapability("chart.read", "editor.transaction");
      return trackedTransaction;
    },
  };
  return {
    manifest: record.manifest,
    signal: record.signal,
    api: record.api(),
    editor: gatedEditor,
    params,
    i18n: createExtensionI18n(record.owner, record.translations),
    ui: createExtensionUiContext(
      record.manifest,
      record.translations,
      record.signal,
      new Set(record.manifest.capabilities ?? []),
    ),
  };
}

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

/** Validate raw values, then resolve judge-line picks and freeze both maps. */
function collectParameterValues(
  schema: ExtensionParameterSchema,
  raw: Readonly<Record<string, unknown>>,
  lineCount: number,
): CollectedParameterValues {
  const validated = validateParameterValues(schema, raw, { lineCount });
  if (!validated.ok) {
    return validated;
  }
  const resolved = resolveParameterValues(schema, validated.values, { lineCount });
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
  return `Invalid parameter "${issue.key}": ${resolveExtensionText(
    record.owner,
    record.translations,
    issue.message,
  )}`;
}

let runHistoryFailureNotified = false;

/** Deliver a host-owned script failure warning without requiring package `ui.notice`. */
function notifyHostScriptIssue(
  record: ScriptRecord,
  message: string,
  level: "warning" | "error",
): void {
  try {
    getScriptUiHost()?.notice(
      { source: sourceOf(record.manifest, record.translations), signal: record.signal },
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
  readonly counts?: { readonly lines: number; readonly notes: number; readonly events: number };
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
      owner: record.owner,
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

/** Options for one script invocation; interactive prompts default to enabled. */
export interface ScriptRunOptions {
  readonly interactive?: boolean;
  /** Optional completion hook exposing affected counts without altering `ExtensionScriptResult`. */
  readonly onComplete?: (summary: ScriptRunSummary) => void;
  /** Whether runtime/parameter errors emit the default host issue toast (defaults to `true`). */
  readonly notifyOnError?: boolean;
  /**
   * Test-only override for the script body budget.
   *
   * The override exists so tests can observe a timeout without waiting for the
   * default. It never changes the budget callers get when they omit options.
   */
  readonly timeoutMs?: number;
}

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

/** Rejection used when the package was unloaded or disabled while its script ran. */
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

/**
 * Run one script body under a wall-clock budget.
 *
 * The timer is cleared as soon as the body settles. Aborting the package signal
 * rejects with `ScriptCancelledError`, so unloading an Extension during a run
 * settles the call without reporting a timeout.
 */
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

/**
 * Resolve explicit, remembered, or interactively collected parameters.
 *
 * The returned raw values are always the inputs a retry would prefill.
 */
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

  if (explicitValues !== undefined) {
    const rawValues = Object.freeze({ ...explicitValues });
    const collected = collectParameterValues(schema, explicitValues, lineCount);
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
    const collected = collectParameterValues(schema, initial, lineCount);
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
    const collected = collectParameterValues(schema, initial, lineCount);
    return collected.ok
      ? { ok: true, values: collected.values, rawValues: initial }
      : {
          ok: false,
          reason: invalidParameterReason(record, collected.issues[0]),
          rawValues: initial,
        };
  }

  const collected = await host.collect(record.owner, record.definition.id, schema, initial);
  if (collected === null) {
    return {
      ok: false,
      cancelled: true,
      reason: "Parameter collection was cancelled",
      rawValues: initial,
    };
  }
  const result = collectParameterValues(schema, collected, lineCount);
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

/**
 * Read one authored definition into the shape the registry stores.
 *
 * A definition that declares steps is converted exactly once, here: the program is
 * the form every later stage sees, so the compiler, the runtime, and the recipe view
 * never learn the step vocabulary exists. Conversion refuses a step the language
 * cannot express instead of running a different script than the author wrote.
 */
function withProgram(
  definition: ExtensionScriptDefinition,
  owner: string,
  translations: ExtensionTranslations | undefined,
): { readonly definition: ExtensionScriptDefinition; readonly program?: ScriptProgram } {
  if (definition.steps === undefined) {
    return { definition };
  }
  try {
    const program = programFromSteps(definition.steps, {
      source: definition.source ?? "",
      resolveText: (text) => resolveExtensionText(owner, translations, text),
    });
    return { definition, program };
  } catch (error) {
    if (error instanceof StepProgramRefused) {
      throw new ApiProtocolError(
        "invalid_request",
        `Extension script ${definition.id}: ${error.message}`,
        { cause: error },
      );
    }
    throw error;
  }
}

/** Application-wide script registry keyed by owner-qualified script id. */
export const scriptRegistry = {
  /**
   * Register one script and its shortcut category.
   *
   * Throws for invalid ids, duplicate registrations, or a definition that
   * provides neither `run` nor `steps`.
   */
  register(
    owner: string,
    manifest: TrustedExtensionManifest,
    authored: ExtensionScriptDefinition,
    signal: AbortSignal,
    translations: ExtensionTranslations | undefined,
    api: () => ScriptApi,
    onFailure?: (error: unknown, action: string) => void,
  ): ExtensionDisposer {
    const { definition, program } = withProgram(authored, owner, translations);
    if (!definition || typeof definition.id !== "string" || !definition.id.trim()) {
      throw new ApiProtocolError("invalid_request", "Extension script id must be non-empty");
    }
    if (typeof definition.run !== "function" && program === undefined) {
      throw new ApiProtocolError(
        "invalid_request",
        `Extension script must provide run or steps: ${definition.id}`,
      );
    }
    if (typeof definition.run === "function" && program !== undefined) {
      throw new ApiProtocolError(
        "invalid_request",
        `Extension script cannot provide both run and steps: ${definition.id}`,
      );
    }
    if (
      definition.parameters !== undefined &&
      (!definition.parameters ||
        typeof definition.parameters !== "object" ||
        !definition.parameters.parameters ||
        typeof definition.parameters.parameters !== "object")
    ) {
      throw new ApiProtocolError(
        "invalid_request",
        `Extension script parameter schema is invalid: ${definition.id}`,
      );
    }
    const key = scriptKey(owner, definition.id);
    if (records.has(key)) {
      throw new ApiProtocolError(
        "invalid_request",
        `Extension script id is already registered: ${key}`,
      );
    }
    if (program !== undefined) {
      requireProgramCapabilities(program, manifest, definition);
    }
    const group = registerOwnerGroup(owner, manifest);
    const id = scriptId(owner, definition.id);
    const record: ScriptRecord = {
      definition,
      program,
      owner,
      manifest,
      scriptId: id,
      signal,
      translations,
      api,
      onFailure,
    };
    let shortcutDispose: ShortcutDisposer | undefined;
    try {
      shortcutDispose = shortcutRegistry.registerShortcut({
        id,
        category: group.categoryId,
        title: extensionTextKey(owner, definition.label),
        defaults: [...(definition.defaultShortcuts ?? [])],
        legacyStorageKey: legacyScriptId(owner, definition.id),
        scope: definition.shortcutScope ?? "editor",
        run: () => {
          void scriptRegistry.run(key);
        },
        enabled: () => !signal.aborted,
      });
      records.set(key, record);
      refreshSnapshot();
      notify();
    } catch (error) {
      shortcutDispose?.();
      releaseOwnerGroup(owner);
      throw error;
    }
    let active = true;
    return () => {
      if (!active) {
        return;
      }
      active = false;
      records.delete(key);
      rememberedParameters.delete(key);
      refreshSnapshot();
      shortcutDispose?.();
      releaseOwnerGroup(owner);
      notify();
    };
  },

  /**
   * Run one registered script; failures resolve with a readable reason.
   *
   * The script body (code runner or declarative steps) is limited to
   * `SCRIPT_RUN_TIMEOUT_MS`; an overrun fails with a reason prefixed
   * `scriptTimeout`. Aborting the package signal cancels the run without
   * consuming the failure budget. Chart-affecting executions share one lane so
   * a second invocation cannot commit a plan made from an older chart snapshot.
   */
  async run(
    key: string,
    values?: Readonly<Record<string, unknown>>,
    options: ScriptRunOptions = {},
  ): Promise<ExtensionScriptResult> {
    const record = records.get(key);
    if (!record) {
      return { ok: false, reason: "Script is not registered" };
    }
    const granted = new Set(record.manifest.capabilities ?? []);
    let rawValues: Readonly<Record<string, unknown>> = values ?? Object.freeze({});
    let failedAffectedCount = 0;
    let failedDiagnosticCode: string | undefined;
    let failedDiagnostic: Diagnostic | undefined;
    const runStartedAt = Date.now();
    try {
      const params = await resolveParameters(key, record, values, options.interactive !== false);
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
          { readonly lines: number; readonly notes: number; readonly events: number } | undefined;
        const timeoutMs = scriptRunTimeoutMs(options);
        const executionController = new AbortController();
        const abortExecution = (): void => executionController.abort();
        record.signal.addEventListener("abort", abortExecution, { once: true });
        // The budget covers the script body and the declarative step plan. It
        // starts after parameter prompts because a dialog legitimately waits for
        // the user.
        try {
          await withScriptTimeout(
            async () => {
              const program = record.program;
              if (program !== undefined) {
                requireProgramCapabilities(program, record.manifest, record.definition);
                const session = getSelectionSession();
                const beforeChart = session?.chart;
                const runOptions: RunProgramOptions = {
                  params: params.values,
                  label: record.definition.label,
                  signal: executionController.signal,
                  timeoutMs,
                  metadata: {
                    recipe: {
                      id: key,
                      name: record.definition.label,
                      version: Number.parseInt(record.manifest.version, 10) || 1,
                      params: params.values,
                    },
                  },
                  onNotice: (message) =>
                    createExtensionUiContext(
                      record.manifest,
                      record.translations,
                      record.signal,
                      granted,
                    ).notice(message),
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
                    throw new ScriptCancelledError(key);
                  }
                  if (result.code === "timeout") {
                    throw new ScriptTimeoutError(key, timeoutMs);
                  }
                  throw new ApiProtocolError("invalid_request", result.reason);
                }
                status = result.status;
                affectedCount = result.plan.affectedObjectIds.length;
                if (beforeChart) {
                  const summary = summarizeRuntimePlan(beforeChart, result.plan);
                  runCounts = {
                    lines: summary.lines.added + summary.lines.updated + summary.lines.deleted,
                    notes: summary.notes.added + summary.notes.updated + summary.notes.deleted,
                    events: summary.events.added + summary.events.updated + summary.events.deleted,
                  };
                }
              } else {
                const affectedIds = new Set<string>();
                let sawTransaction = false;
                await record.definition.run?.(
                  contextFor(record, params.values, (txResult) => {
                    sawTransaction = true;
                    if (txResult.status === "committed") {
                      for (const objectId of txResult.affectedObjectIds) {
                        affectedIds.add(objectId);
                      }
                    }
                  }),
                );
                if (affectedIds.size > 0) {
                  affectedCount = affectedIds.size;
                  status = "committed";
                } else if (sawTransaction) {
                  status = "unchanged";
                }
              }
            },
            timeoutMs,
            record.signal,
            key,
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
        // Unloading or disabling the package is not a script failure, so it
        // neither consumes the failure budget nor writes a failed run record.
        return { ok: false, cancelled: true, reason: error.message };
      }
      const reason = errorMessage(error);
      if (error instanceof ScriptCompileError && error.diagnostic && !failedDiagnostic) {
        failedDiagnostic = error.diagnostic;
        failedDiagnosticCode ??= error.diagnostic.code;
      }
      const diagnosticCode = failedDiagnosticCode ?? classifyRuntimeError(reason);
      record.onFailure?.(error, `script.${record.definition.id}`);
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
  list(): readonly ExtensionScriptSnapshot[] {
    return snapshot;
  },

  /** Registered scripts ordered by most recent run. */
  listRecentFirst(): readonly ExtensionScriptSnapshot[] {
    return recentSnapshot;
  },

  /** Owner-qualified ids ordered by most recent run. */
  recentIds(): readonly string[] {
    return recentScriptIds();
  },
  /** Observe registration and recency changes. */
  subscribe(listener: () => void): ExtensionDisposer {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  /** Whether a host-qualified shortcut id belongs to a registered script. */
  hasScript(scriptId: string): boolean {
    return [...records.values()].some((record) => record.scriptId === scriptId);
  },
};

/** Fixed owner for declarative scripts registered from the local MCP bridge. */
export const TEMPORARY_SCRIPT_OWNER = "mcp.temporary";

const MAX_TEMPORARY_SCRIPTS = 8;
const temporaryScripts = new Map<string, { dispose: () => void; controller: AbortController }>();
let nextTemporaryScript = 0;

/** One declarative-only script registered for the local MCP session. */
export interface TemporaryScriptDefinition {
  readonly id?: string;
  readonly label: string;
  readonly description?: string;
  readonly parameters?: ExtensionParameterSchema;
  readonly steps: readonly ExtensionScriptStep[];
}

/** Stable MCP summary key of one temporary script, independent of its local id. */
export function temporaryScriptKey(id: string): string {
  return `${TEMPORARY_SCRIPT_OWNER}:${scriptId(TEMPORARY_SCRIPT_OWNER, id)}`;
}

/**
 * Register or replace one in-memory declarative script for MCP callers.
 *
 * Author-supplied AST programs and executable `run` callbacks are rejected by
 * construction; the script receives only the capabilities its validated steps
 * need. The caller owns its lifetime through `clearTemporaryScripts`.
 */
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
  const id = definition.id ?? `temp.${++nextTemporaryScript}`;
  const previous = temporaryScripts.get(id);
  if (previous) {
    previous.dispose();
    temporaryScripts.delete(id);
  } else if (temporaryScripts.size >= MAX_TEMPORARY_SCRIPTS) {
    const oldest = temporaryScripts.keys().next().value as string | undefined;
    if (oldest !== undefined) {
      temporaryScripts.get(oldest)?.dispose();
      temporaryScripts.delete(oldest);
    }
  }
  const capabilities = new Set<ExtensionCapability>(["scripts"]);
  for (const requirement of requiredStepCapabilities(definition.steps)) {
    capabilities.add(requirement.capability);
  }
  const manifest: TrustedExtensionManifest = {
    id: TEMPORARY_SCRIPT_OWNER,
    name: "MCP temporary scripts",
    version: "1.0.0",
    kind: "data-only",
    engines: { "rpe-redux": 1 },
    capabilities: [...capabilities],
  };
  const controller = new AbortController();
  const dispose = scriptRegistry.register(
    TEMPORARY_SCRIPT_OWNER,
    manifest,
    {
      id,
      label: definition.label,
      ...(definition.description === undefined ? {} : { description: definition.description }),
      ...(definition.parameters === undefined ? {} : { parameters: definition.parameters }),
      steps: definition.steps,
    },
    controller.signal,
    undefined,
    () => {
      throw new ApiProtocolError("unsupported", "Temporary scripts are declarative only");
    },
  );
  temporaryScripts.set(id, {
    controller,
    dispose: () => {
      controller.abort();
      dispose();
    },
  });
  return {
    key: temporaryScriptKey(id),
    id,
    label: definition.label,
    steps: definition.steps,
  };
}

/** Dispose one temporary script, or all of them when no selector is supplied. */
export function clearTemporaryScripts(selector?: string): number {
  const target = selector?.trim();
  let cleared = 0;
  for (const [id, record] of [...temporaryScripts]) {
    const matches =
      target === undefined ||
      target === "" ||
      target === id ||
      target === temporaryScriptKey(id) ||
      target === `${TEMPORARY_SCRIPT_OWNER}:${id}`;
    if (matches) {
      record.dispose();
      temporaryScripts.delete(id);
      cleared += 1;
    }
  }
  return cleared;
}
