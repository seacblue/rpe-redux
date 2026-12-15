/* eslint-disable max-lines -- the runtime owns the one-shot cell lifecycle, consent, room gate, and result contract. */
/**
 * Runs one AI-authored code cell in the shared Extension sandbox.
 *
 * The runtime owns the one-shot lifecycle that `ExtensionRuntime` deliberately does
 * not: a synthetic cell identity, a fixed capability profile, a fresh iframe,
 * and an execution budget. It reuses the capability gate, the sandbox factory,
 * and the public Redux facade rather than introducing a second execution or
 * consent system. It keeps no run history; only a committed proposal reaches
 * the normal Edit history.
 */
import { appMajorVersion, BUILD_APP_VERSION } from "../platform/buildInfo.ts";
import type { ReduxApi } from "../api/index.ts";
import { randomToken } from "../collaboration/digest.ts";
import { revisionConflicts } from "../contracts/revisions.ts";
import { gateExtensionApi } from "../extensions/capabilityGate.ts";
import { requireExtensionApi } from "../extensions/extensionApi.ts";
import { ExtensionScope } from "../extensions/extensionRuntimeSupport.ts";
import { clearRecipePlans } from "../extensions/recipePlans.ts";
import type { ExtensionCapability } from "../extensions/capabilities.ts";
import type { MaterializedExtensionManifest } from "../extensions/extensionContract.ts";
import { PREFERENCE_SECTIONS, preferences } from "../state/preferences.ts";
import { collaborationActive } from "../collaboration/ui.ts";
import type {
  ExtensionSandboxFactory,
  ExtensionSandboxHost,
  SandboxCellError,
  SandboxCellResult,
} from "../extensions/sandbox.ts";
import {
  codeCellAccessMode,
  codeCellAllowAssetMutation,
  codeCellAllowLineDeletion,
  type CodeCellAccessMode,
} from "./enabled.ts";
import { createCodeCellHostContext } from "./hostContext.ts";
import { codeCellCapabilities, isCodeCellProfile } from "./profiles.ts";
import { AI_ROOM_BLOCKED_MESSAGE, aiRoomBlocked, reportAiRoomBlock } from "./roomGate.ts";
import { releaseCodeCellApi, restrictCodeCellApi } from "./restrictedApi.ts";
import type {
  CodeCellError,
  CodeCellErrorCode,
  CodeCellLog,
  CodeCellProfile,
  CodeCellRequest,
  CodeCellResult,
  CodeCellRevisions,
} from "./contract.ts";
import {
  emitCodeCellRuntimeEvent,
  type CodeCellActiveRun,
  type CodeCellAssetChange,
  type CodeCellTransactionRecord,
} from "./runtimeEvents.ts";

const MAX_SOURCE_BYTES = 100_000;
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_TIMEOUT_MS = 20_000;
const MAX_RESULT_BYTES = 1_000_000;
/** The wrapper puts the submitted source on line 2; errors are shifted back. */
const CELL_SOURCE_LINE_OFFSET = 1;
const textEncoder = new TextEncoder();
const EMPTY_REVISIONS: CodeCellRevisions = Object.freeze({
  chartFingerprint: null,
  diskSnapshot: null,
  generation: 0,
});

/**
 * Wrap a submitted function body in the module entry the sandbox loads.
 *
 * The body runs in a module-scope `run` function, so it can see `redux` and
 * `input` but not the host context. `sourceURL` gives stack traces a stable
 * name; `CELL_SOURCE_LINE_OFFSET` removes the wrapper's first line.
 */
export function buildCodeCellSource(source: string, id: string): string {
  return [
    "const run = async (redux, input) => {",
    source,
    "};",
    "export default { async activate(context) { return await run(context.api, context.input); } };",
    `//# sourceURL=redux-cell-${id}.js`,
  ].join("\n");
}

/** Rank a sandbox failure so callers can retry or report it deliberately. */
function classifyCellError(error: SandboxCellError): CodeCellErrorCode {
  switch (error.code) {
    case "capabilityDenied":
      return "capabilityDenied";
    case "stale_read":
      return "stale_read";
    case "timeout":
      return "timeout";
    case "cancelled":
      return "cancelled";
    case "syntax":
      return "syntax";
    case "disabled":
      return "disabled";
    case "result_too_large":
    case "too_large":
      return "too_large";
    case "unserializable_result":
      return "runtime";
    default:
      break;
  }
  const name = error.name ?? "";
  const message = error.message ?? "";
  if (name === "TimeoutError") {
    return "timeout";
  }
  if (name === "AbortError") {
    return "cancelled";
  }
  if (name === "SyntaxError") {
    return "syntax";
  }
  if (message.includes("capability") || message.includes("Capability")) {
    return "capabilityDenied";
  }
  return "exception";
}

/**
 * Shift stack lines from the wrapper module back to the submitted source.
 *
 * Messages and stacks are rewritten to `redux-cell.js`; `line` and `column`
 * point into the submitted source when a matching frame is found.
 */
export function adjustCodeCellError(error: SandboxCellError | undefined): CodeCellError {
  if (!error) {
    return { code: "exception", message: "Code cell failed" };
  }
  const message = error.message || "Code cell failed";
  const stack = error.stack;
  const pattern = /redux-cell-[^\s:)]+\.js:(\d+):(\d+)/;
  const match = pattern.exec(stack ?? message);
  const adjust = (text: string): string =>
    text.replace(
      /redux-cell-[^\s:)]+\.js:(\d+):(\d+)/g,
      (_whole, line: string, column: string) =>
        `redux-cell.js:${Math.max(1, Number(line) - CELL_SOURCE_LINE_OFFSET)}:${column}`,
    );
  return {
    code: classifyCellError(error),
    ...(error.name ? { name: error.name } : {}),
    message: adjust(message),
    ...(stack ? { stack: adjust(stack) } : {}),
    ...(match
      ? {
          line: Math.max(1, Number(match[1]) - CELL_SOURCE_LINE_OFFSET),
          column: Number(match[2]),
        }
      : {}),
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Clamp a caller budget to 1-20 seconds; non-finite input uses the 10 s default. */
function clampTimeout(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_TIMEOUT_MS;
  }
  return Math.min(MAX_TIMEOUT_MS, Math.max(1_000, Math.round(value)));
}

/** Serialized UTF-8 size; unserializable values report infinity so the limit fails closed. */
function jsonByteLength(value: unknown): number {
  try {
    return textEncoder.encode(JSON.stringify(value) ?? "").byteLength;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/** Host seams and defaults accepted by one runtime. */
export interface CodeCellRuntimeOptions {
  /** The frontend iframe factory; set by the application entry point. */
  sandboxFactory?: ExtensionSandboxFactory | null;
  /** Defaults to the mounted public facade. */
  api?: () => ReduxApi;
  /** Defaults to the `code-execution-enabled` setting. */
  enabled?: () => boolean;
  /** Defaults to `codeCellAccessMode()` (`off | read | write`). */
  accessMode?: () => CodeCellAccessMode;
  /** Defaults to `codeCellAllowLineDeletion()`. */
  allowLineDeletion?: () => boolean;
  /** Defaults to `codeCellAllowAssetMutation()`. */
  allowAssetMutation?: () => boolean;
  /** Defaults to the shared collaboration room state; a room blocks all AI runs. */
  roomActive?: () => boolean;
  /** Subscribes to room open/close; defaults to the shared collaboration state. */
  watchRoom?: (listener: () => void) => () => void;
  /** Subscribes to consent changes; defaults to the settings preference section. */
  watchEnabled?: (listener: () => void) => () => void;
  /** Defaults to an empty revision; the editor mount connects the real one. */
  revisions?: () => CodeCellRevisions;
  /** Clock used for durations; defaults to `Date.now`. */
  now?: () => number;
  /** Receives failures that must not fail the cell, such as cleanup errors. */
  reportFailure?: (error: unknown, action: string) => void;
}

/** Owns the mounted code-cell lifecycle and its single running state. */
export class CodeCellRuntime {
  private sandboxFactory: ExtensionSandboxFactory | null;
  private readonly apiProvider: () => ReduxApi;
  private readonly enabledProvider: (() => boolean) | null;
  private readonly accessModeProvider: (() => CodeCellAccessMode) | null;
  private readonly allowLineDeletionProvider: () => boolean;
  private readonly allowAssetMutationProvider: () => boolean;
  private readonly roomActiveProvider: () => boolean;
  private readonly watchRoom: (listener: () => void) => () => void;
  private readonly enabledWatcher: (listener: () => void) => () => void;
  private readonly defaultRevisions: (() => CodeCellRevisions) | null;
  private revisionsProvider: (() => CodeCellRevisions) | null;
  private readonly now: () => number;
  private readonly reportFailure: (error: unknown, action: string) => void;
  private readonly listeners = new Set<() => void>();
  private active = false;
  private activeRun: {
    sandbox: ExtensionSandboxHost | null;
    cancelRequested: boolean;
    info: CodeCellActiveRun | null;
  } | null = null;

  /** Create a runtime with optional host seams; defaults bind the mounted facade and setting. */
  constructor(options: CodeCellRuntimeOptions = {}) {
    this.sandboxFactory = options.sandboxFactory ?? null;
    this.apiProvider = options.api ?? requireExtensionApi;
    this.enabledProvider = options.enabled ?? null;
    this.accessModeProvider = options.accessMode ?? null;
    this.allowLineDeletionProvider = options.allowLineDeletion ?? codeCellAllowLineDeletion;
    this.allowAssetMutationProvider = options.allowAssetMutation ?? codeCellAllowAssetMutation;
    this.roomActiveProvider = options.roomActive ?? aiRoomBlocked;
    this.watchRoom = options.watchRoom ?? ((listener) => collaborationActive.subscribe(listener));
    this.enabledWatcher =
      options.watchEnabled ??
      ((listener) => preferences.subscribe(PREFERENCE_SECTIONS.settings, listener));
    this.defaultRevisions = options.revisions ?? null;
    this.revisionsProvider = this.defaultRevisions;
    this.now = options.now ?? Date.now;
    const reportFailure =
      options.reportFailure ??
      ((error, action) => console.error(`[redux.codecell] ${action}`, error));
    this.reportFailure = (error, action) => {
      try {
        reportFailure(error, action);
      } catch {
        // Diagnostic reporting must never break lifecycle cleanup or listeners.
      }
    };
  }

  /** Attach the frontend-owned iframe factory; cells share the Extension sandbox. */
  setSandboxFactory(factory: ExtensionSandboxFactory | null): void {
    this.sandboxFactory = factory;
  }

  /**
   * Bind the mounted document's revision snapshot.
   *
   * The returned disposer restores the constructor default only while this
   * provider is still the connected one.
   */
  connectRevisions(provider: () => CodeCellRevisions): () => void {
    const token = provider;
    this.revisionsProvider = provider;
    return () => {
      if (this.revisionsProvider === token) {
        this.revisionsProvider = this.defaultRevisions;
      }
    };
  }

  /** Observe the running state for hosts that gate their own controls. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Whether a cell currently owns the sandbox. */
  isRunning(): boolean {
    return this.active;
  }

  /** Metadata for the active code-cell run, or null when idle. */
  activeRunInfo(): CodeCellActiveRun | null {
    return this.activeRun?.info ?? null;
  }

  /** Stop the active cell; the run resolves with a `cancelled` result. */
  cancel(): void {
    const run = this.activeRun;
    if (!run) {
      return;
    }
    this.cancelRun(run);
  }

  /** Stop one specific run handle without affecting any other concurrent or later run. */
  private cancelRun(run: { sandbox: ExtensionSandboxHost | null; cancelRequested: boolean }): void {
    if (this.activeRun !== run) {
      return;
    }
    run.cancelRequested = true;
    try {
      run.sandbox?.dispose();
    } catch (error) {
      this.reportFailure(error, "cell.cancel");
    }
  }

  /** Execute one cell; code and runtime failures resolve as a result object. */
  async run(request: CodeCellRequest, signal?: AbortSignal): Promise<CodeCellResult> {
    const failure = (
      code: CodeCellErrorCode,
      message: string,
      startRevisions: CodeCellRevisions = EMPTY_REVISIONS,
      endRevisions: CodeCellRevisions = startRevisions,
      capabilities: readonly ExtensionCapability[] = [],
      extra: Partial<CodeCellError> = {},
      logs: readonly CodeCellLog[] = [],
      durationMs = 0,
      id?: string,
      transactions?: readonly CodeCellTransactionRecord[],
      assetChanges?: readonly CodeCellAssetChange[],
    ): CodeCellResult =>
      Object.freeze({
        ...(id ? { id } : {}),
        ok: false,
        logs,
        error: Object.freeze({ code, message, ...extra }),
        durationMs,
        startRevisions,
        endRevisions,
        capabilities,
        truncated: false,
        ...(transactions ? { transactions } : {}),
        ...(assetChanges ? { assetChanges } : {}),
      });

    if (this.isRoomBlocked()) {
      reportAiRoomBlock("cell.run");
      return failure("disabled", AI_ROOM_BLOCKED_MESSAGE);
    }
    const mode = this.readAccessMode();
    if (mode === "off") {
      return failure("disabled", "Code execution is disabled");
    }
    if (
      !request ||
      typeof request !== "object" ||
      typeof request.source !== "string" ||
      !request.source.trim()
    ) {
      return failure("invalid_request", "Code cell source must be a non-empty string");
    }
    const requestedProfile = request.profile;
    if (requestedProfile !== undefined && !isCodeCellProfile(requestedProfile)) {
      return failure("invalid_request", `Unknown code cell profile: ${String(requestedProfile)}`);
    }
    if (requestedProfile === "write" && mode === "read") {
      return failure(
        "capabilityDenied",
        "Code cell write profile is disabled while AI access mode is read-only",
      );
    }
    const profile: CodeCellProfile = requestedProfile ?? (mode === "read" ? "read" : "write");
    const capabilities = codeCellCapabilities(profile, {
      allowAssetMutation: this.isAssetMutationAllowed(),
    });
    const source = request.source;
    if (textEncoder.encode(source).byteLength > MAX_SOURCE_BYTES) {
      return failure("invalid_request", `Code cell source exceeds ${MAX_SOURCE_BYTES} bytes`);
    }
    if (!this.revisionsProvider) {
      return failure(
        "runtime",
        "No editor document is mounted",
        EMPTY_REVISIONS,
        EMPTY_REVISIONS,
        capabilities,
      );
    }
    let startRevisions: CodeCellRevisions;
    try {
      startRevisions = this.readRevisions();
    } catch (error) {
      this.reportFailure(error, "cell.revisions");
      return failure(
        "runtime",
        `Code cell revision is unavailable: ${errorMessage(error)}`,
        EMPTY_REVISIONS,
        EMPTY_REVISIONS,
        capabilities,
      );
    }
    const conflicts = revisionConflicts(request.expected, startRevisions);
    if (conflicts.length) {
      return failure(
        "stale_read",
        `Code cell base revision is stale: ${conflicts.join(", ")}`,
        startRevisions,
        startRevisions,
        capabilities,
      );
    }
    if (signal?.aborted) {
      return failure(
        "cancelled",
        "Code cell was cancelled",
        startRevisions,
        startRevisions,
        capabilities,
      );
    }
    if (this.active) {
      return failure(
        "busy",
        "A code cell is already running",
        startRevisions,
        startRevisions,
        capabilities,
      );
    }
    const factory = this.sandboxFactory;
    if (!factory) {
      return failure(
        "runtime",
        "Code cell sandbox is unavailable",
        startRevisions,
        startRevisions,
        capabilities,
      );
    }
    let api: ReduxApi;
    try {
      api = this.apiProvider();
    } catch (error) {
      return failure("runtime", errorMessage(error), startRevisions, startRevisions, capabilities);
    }

    const cellId = randomToken(8);
    const manifest: MaterializedExtensionManifest = Object.freeze({
      id: `cell.${cellId}`,
      name: "Code cell",
      version: "0.0.0",
      kind: "extension",
      engines: { "rpe-redux": appMajorVersion(BUILD_APP_VERSION) },
      capabilities,
    });
    const timeoutMs = clampTimeout(request.timeoutMs);
    const scope = new ExtensionScope();
    let sandbox: ExtensionSandboxHost | null = null;
    let restrictedApi: ReduxApi | null = null;
    let stopWatching = (): void => {};
    let stopRoomWatch = (): void => {};
    let result: CodeCellResult | undefined;
    const capturedLogs: CodeCellLog[] = [];
    const transactions: CodeCellTransactionRecord[] = [];
    const assetChanges: CodeCellAssetChange[] = [];
    const startedAt = this.now();
    const runState = {
      sandbox: null as ExtensionSandboxHost | null,
      cancelRequested: false,
      info: Object.freeze({ id: cellId, profile, startedAt }),
    };
    const onAbort = (): void => {
      this.cancelRun(runState);
    };
    this.active = true;
    this.activeRun = runState;
    emitCodeCellRuntimeEvent({ type: "start", run: runState.info, source });
    try {
      this.publish();
      if (signal?.aborted) {
        this.cancelRun(runState);
      } else {
        signal?.addEventListener("abort", onAbort, { once: true });
      }
      try {
        stopWatching = this.enabledWatcher(() => {
          const nextMode = this.readAccessMode();
          if (nextMode === "off" || (profile === "write" && nextMode === "read")) {
            this.cancelRun(runState);
          }
        });
      } catch (error) {
        this.reportFailure(error, "cell.enabledWatch");
      }
      try {
        stopRoomWatch = this.watchRoom(() => {
          if (this.isRoomBlocked()) {
            this.cancelRun(runState);
          }
        });
      } catch (error) {
        this.reportFailure(error, "cell.roomWatch");
      }
      if (!this.isModePermitted(profile)) {
        this.cancelRun(runState);
      }
      const gated = gateExtensionApi(api, new Set(capabilities), manifest.id);
      restrictedApi = restrictCodeCellApi(gated, {
        requestId: cellId,
        capabilities,
        baseRevisions: startRevisions,
        currentRevisions: () => {
          if (!this.revisionsProvider) {
            throw new Error("No editor document is mounted");
          }
          return this.revisionsProvider();
        },
        enabled: () => this.isModePermitted(profile),
        allowLineDeletion: () => this.isLineDeletionAllowed(),
        allowAssetMutation: () => this.isAssetMutationAllowed(),
        onTransaction: (record) => {
          transactions.push(record);
          emitCodeCellRuntimeEvent({ type: "transaction", runId: cellId, record });
        },
        onAssetChange: (change) => {
          assetChanges.push(change);
          emitCodeCellRuntimeEvent({ type: "asset", runId: cellId, change });
        },
        reportFailure: (error, action) => this.reportFailure(error, action),
      });
      const context = createCodeCellHostContext(manifest, restrictedApi, scope);
      sandbox = factory({
        mode: "cell",
        manifest,
        translations: undefined,
        source: buildCodeCellSource(source, cellId),
        context,
        reportFailure: (error, action) => this.reportFailure(error, action),
        input: request.args,
        timeoutMs,
        onCellLog: (entry) => {
          capturedLogs.push(entry);
          emitCodeCellRuntimeEvent({ type: "log", runId: cellId, log: entry });
        },
      });
      runState.sandbox = sandbox;
      if (runState.cancelRequested) {
        sandbox.dispose();
        throw new Error("Code cell was cancelled");
      }
      await sandbox.start();
      if (runState.cancelRequested) {
        throw new Error("Code cell was cancelled");
      }
      if (!this.isModePermitted(profile)) {
        this.cancelRun(runState);
        throw new Error("Code execution is disabled");
      }
      const outcome = await (sandbox.runCell?.() ??
        Promise.resolve<SandboxCellResult>({
          ok: false,
          logs: [],
          error: { name: "Error", message: "Code cell result channel is unavailable" },
          durationMs: 0,
          truncated: false,
        }));
      const durationMs = Math.max(0, Math.round(outcome.durationMs || this.now() - startedAt));
      const finalLogs =
        outcome.logs && outcome.logs.length > 0 ? outcome.logs : Object.freeze([...capturedLogs]);
      const frozenTransactions = Object.freeze([...transactions]);
      const frozenAssetChanges = Object.freeze([...assetChanges]);
      let endRevisions: CodeCellRevisions;
      try {
        endRevisions = this.readRevisions();
      } catch (error) {
        this.reportFailure(error, "cell.revisions");
        result = failure(
          "runtime",
          `Code cell revision is unavailable: ${errorMessage(error)}`,
          startRevisions,
          startRevisions,
          capabilities,
          {},
          finalLogs,
          durationMs,
          cellId,
          frozenTransactions,
          frozenAssetChanges,
        );
        return result;
      }
      const outcomeError = outcome.ok ? undefined : adjustCodeCellError(outcome.error);
      const tooLarge =
        outcome.ok &&
        outcome.value !== undefined &&
        jsonByteLength(outcome.value) > MAX_RESULT_BYTES;
      const error =
        outcomeError ??
        (tooLarge
          ? {
              code: "too_large" as const,
              message: `Code cell result exceeds ${MAX_RESULT_BYTES} bytes`,
            }
          : undefined);
      const ok = outcome.ok === true && error === undefined;
      result = Object.freeze({
        id: cellId,
        ok,
        ...(ok && outcome.value !== undefined ? { value: outcome.value } : {}),
        logs: finalLogs,
        ...(error ? { error } : {}),
        durationMs,
        startRevisions,
        endRevisions,
        capabilities,
        truncated: outcome.truncated === true || tooLarge,
        transactions: frozenTransactions,
        assetChanges: frozenAssetChanges,
      });
    } catch (error) {
      let endRevisions = startRevisions;
      try {
        endRevisions = this.readRevisions();
      } catch (revisionError) {
        this.reportFailure(revisionError, "cell.revisions");
      }
      const durationMs = Math.max(0, Math.round(this.now() - startedAt));
      const frozenLogs = Object.freeze([...capturedLogs]);
      const frozenTransactions = Object.freeze([...transactions]);
      const frozenAssetChanges = Object.freeze([...assetChanges]);
      const failRun = (code: CodeCellErrorCode, message: string): CodeCellResult =>
        failure(
          code,
          message,
          startRevisions,
          endRevisions,
          capabilities,
          {},
          frozenLogs,
          durationMs,
          cellId,
          frozenTransactions,
          frozenAssetChanges,
        );
      if (runState.cancelRequested) {
        result = failRun("cancelled", "Code cell was cancelled");
      } else if (!this.isModePermitted(profile)) {
        result = failRun("disabled", "Code execution was disabled");
      } else {
        const name = error instanceof Error ? error.name : "";
        const code: CodeCellErrorCode =
          name === "AbortError" ? "cancelled" : name === "TimeoutError" ? "timeout" : "runtime";
        result = failRun(code, errorMessage(error));
      }
    } finally {
      signal?.removeEventListener("abort", onAbort);
      try {
        stopWatching();
      } catch (error) {
        this.reportFailure(error, "cell.enabledWatch");
      }
      try {
        stopRoomWatch();
      } catch (error) {
        this.reportFailure(error, "cell.roomWatch");
      }
      try {
        sandbox?.dispose();
      } catch (error) {
        this.reportFailure(error, "cell.dispose");
      }
      if (restrictedApi) {
        try {
          releaseCodeCellApi(restrictedApi);
        } catch (error) {
          this.reportFailure(error, "cell.previewRelease");
        }
      }
      try {
        clearRecipePlans(manifest.id);
      } catch (error) {
        this.reportFailure(error, "cell.recipeCleanup");
      }
      try {
        scope.dispose();
      } catch (error) {
        this.reportFailure(error, "cell.cleanup");
      }
      if (this.activeRun === runState) {
        this.activeRun = null;
      }
      this.active = false;
      try {
        this.publish();
      } catch (error) {
        this.reportFailure(error, "cell.listener");
      }
      if (result) {
        emitCodeCellRuntimeEvent({
          type: "finish",
          runId: cellId,
          result,
          transactions: Object.freeze([...transactions]),
          assetChanges: Object.freeze([...assetChanges]),
        });
      }
    }
    return result;
  }

  /** Read the connected revision snapshot; a failure must abort the write path. */
  private readRevisions(): CodeCellRevisions {
    if (!this.revisionsProvider) {
      throw new Error("No editor document is mounted");
    }
    return this.revisionsProvider();
  }

  /** Read the effective access mode ceiling, treating a throwing provider as disabled. */
  private readAccessMode(): CodeCellAccessMode {
    try {
      if (this.enabledProvider && !this.enabledProvider()) {
        return "off";
      }
      if (this.accessModeProvider) {
        const mode = this.accessModeProvider();
        return mode === "off" || mode === "read" || mode === "write" ? mode : "off";
      }
      if (this.enabledProvider) {
        return "write";
      }
      return codeCellAccessMode();
    } catch (error) {
      this.reportFailure(error, "cell.enabled");
      return "off";
    }
  }

  /** True when `profile` remains permitted by the active access mode. */
  private isModePermitted(profile: CodeCellProfile): boolean {
    if (this.isRoomBlocked()) {
      return false;
    }
    const mode = this.readAccessMode();
    if (mode === "off") {
      return false;
    }
    return profile === "read" || mode === "write";
  }

  /** Whether a room currently refuses AI execution, failing closed when unreadable. */
  private isRoomBlocked(): boolean {
    try {
      return this.roomActiveProvider() === true;
    } catch (error) {
      this.reportFailure(error, "cell.roomActive");
      return true;
    }
  }

  /** Read the line-deletion switch safely, failing closed when unreadable. */
  private isLineDeletionAllowed(): boolean {
    try {
      return this.allowLineDeletionProvider() === true;
    } catch (error) {
      this.reportFailure(error, "cell.allowLineDeletion");
      return false;
    }
  }

  /** Read the asset-mutation switch safely, failing closed when unreadable. */
  private isAssetMutationAllowed(): boolean {
    try {
      return this.allowAssetMutationProvider() === true;
    } catch (error) {
      this.reportFailure(error, "cell.allowAssetMutation");
      return false;
    }
  }

  /** Notify subscribers over a copy, so unsubscribing during a pass is safe. */
  private publish(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch (error) {
        // A host surface observer must not strand the run in its busy state or
        // prevent other observers from updating.
        try {
          this.reportFailure(error, "cell.listener");
        } catch {
          // Failure reporting is diagnostic; it must never escape a publish.
        }
      }
    }
  }
}

/** The application-wide runtime; the editor mount binds its revision source. */
export const codeCellRuntime = new CodeCellRuntime();

/**
 * Install the debug/automation-only code-cell facade.
 *
 * Release builds never expose it; the sandbox and Code Cell bridge remain the product
 * surfaces. It mirrors `window.redux`'s development contract so the smoke suite
 * exercises the real iframe.
 */
export function installCodeCellApi(target: Window): void {
  const debugBuild =
    import.meta.env?.DEV === true ||
    (globalThis as { __REDUX_TEST_API__?: unknown }).__REDUX_TEST_API__ === true;
  if (!debugBuild || Object.hasOwn(target, "reduxCodeCell")) {
    return;
  }
  Object.defineProperty(target, "reduxCodeCell", {
    configurable: false,
    enumerable: true,
    writable: false,
    value: Object.freeze({
      run: (request: CodeCellRequest) => codeCellRuntime.run(request),
    }),
  });
}

declare global {
  interface Window {
    reduxCodeCell?: {
      run(request: CodeCellRequest): Promise<CodeCellResult>;
    };
  }
}
