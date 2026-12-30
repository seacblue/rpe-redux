/** Core script compiler module.
 * Asynchronous non-blocking script execution engine.
 *
 * Runs compiled declarative scripts off the main thread whenever an isolated
 * worker runtime is available (browser/WebView2 Web Worker or Node
 * `worker_threads`), and falls back transparently to cooperative chunked async
 * execution when a program invokes host-bound `expressionRegistry` callbacks or
 * runs in an environment without workers. Both paths honor `AbortSignal` and
 * wall-clock `timeoutMs` preemptively without leaving partial chart mutations.
 */

import type { EditorSession } from "../../edit/session/session.ts";
import { expressionRegistry } from "../expressionRegistry.ts";
import type { Program } from "./ast.ts";
import { programMutatesChart } from "./capabilities.ts";
import { METHOD_TABLE, receiverKeyOf } from "./catalog.ts";
import type { CompileEnvironment } from "./compile.ts";
import { compileProgram } from "./compile.ts";
import type { IrExpression, IrStatement, TypedProgram } from "./ir.ts";
import {
  commitPlanned,
  createExecutionSnapshot,
  runTypedProgramSnapshotChunked,
  type ChartExecutionSnapshot,
  type RunProgramOptions,
  type RunProgramResult,
  type RuntimePlanResult,
} from "./runtime.ts";
import { errorMessage } from "../../utils/errors.ts";

/** Default wall-clock budget for async worker execution when callers omit `timeoutMs`. */
export const DEFAULT_ASYNC_SCRIPT_TIMEOUT_MS = 30_000;

/** Extra diagnostics returned alongside an async execution outcome. */
export interface AsyncExecutionMeta {
  /** Which backend executed the run (`web-worker`, `node-worker`, or `chunked`). */
  readonly backend: "web-worker" | "node-worker" | "chunked";
  readonly durationMs: number;
}

/** Async plan result carrying backend and timing metadata. */
export type AsyncRuntimePlanResult = RuntimePlanResult & {
  readonly execution?: AsyncExecutionMeta;
};

/** Async compile + plan + apply result. */
export type AsyncRunProgramResult = RunProgramResult & {
  readonly execution?: AsyncExecutionMeta;
};

let requestSequence = 0;

/** Detect whether a compiled program references live `expressionRegistry` callbacks. */
export function requiresHostExpressionRegistry(typedProgram: TypedProgram): boolean {
  const registeredMethods = expressionRegistry.snapshot().methods;
  const hasRegisteredMethodForReceiver = (
    method: string,
    receiverKey: string | undefined,
  ): boolean => {
    if (registeredMethods.length === 0) {
      return false;
    }
    return registeredMethods.some((entry) => {
      if (entry.name !== method) {
        return false;
      }
      if (receiverKey === undefined) {
        return true;
      }
      if (entry.receiver === "collection") {
        return receiverKey === "array";
      }
      return entry.receiver === receiverKey;
    });
  };
  const visitExpr = (expr: IrExpression): boolean => {
    switch (expr.kind) {
      case "member":
        return expr.target.kind === "extensionField" || visitExpr(expr.receiver);
      case "index":
        return visitExpr(expr.receiver) || visitExpr(expr.index);
      case "binary":
        return visitExpr(expr.left) || visitExpr(expr.right);
      case "unary":
        return visitExpr(expr.operand);
      case "method": {
        const receiverKey = receiverKeyOf(expr.receiver.type);
        const builtinReceivers = METHOD_TABLE.get(expr.method);
        const builtinHandlesReceiver =
          receiverKey !== undefined &&
          builtinReceivers !== undefined &&
          builtinReceivers.has(receiverKey);
        const needsHost =
          !builtinHandlesReceiver || hasRegisteredMethodForReceiver(expr.method, receiverKey);
        return needsHost || visitExpr(expr.receiver) || expr.args.some(visitExpr);
      }
      case "conditional":
        return visitExpr(expr.condition) || visitExpr(expr.whenTrue) || visitExpr(expr.whenFalse);
      default:
        return false;
    }
  };
  const visitStatements = (statements: readonly IrStatement[]): boolean => {
    for (const statement of statements) {
      switch (statement.op) {
        case "assign":
          if (
            (statement.target.kind === "member" &&
              (statement.target.target.kind === "extensionField" ||
                visitExpr(statement.target.receiver))) ||
            (statement.target.kind === "index" &&
              (visitExpr(statement.target.receiver) || visitExpr(statement.target.index))) ||
            visitExpr(statement.value)
          ) {
            return true;
          }
          break;
        case "define":
        case "set":
          if (visitExpr(statement.value)) {
            return true;
          }
          break;
        case "if":
          if (
            visitExpr(statement.condition) ||
            visitStatements(statement.then.statements) ||
            (statement.otherwise && visitStatements(statement.otherwise.statements))
          ) {
            return true;
          }
          break;
        case "forEach":
          if (visitExpr(statement.source) || visitStatements(statement.body.statements)) {
            return true;
          }
          break;
        case "repeat":
          if (visitExpr(statement.count) || visitStatements(statement.body.statements)) {
            return true;
          }
          break;
        case "create":
          if (statement.fields.some((field) => visitExpr(field.value))) {
            return true;
          }
          break;
        case "update":
          if (visitExpr(statement.id) || statement.fields.some((field) => visitExpr(field.value))) {
            return true;
          }
          break;
        case "delete":
          if (visitExpr(statement.id)) {
            return true;
          }
          break;
        case "move":
        case "clone":
          if (
            visitExpr(statement.id) ||
            (statement.lineId && visitExpr(statement.lineId)) ||
            (statement.lineIndex && visitExpr(statement.lineIndex)) ||
            (statement.eventType && visitExpr(statement.eventType)) ||
            (statement.layer && visitExpr(statement.layer)) ||
            statement.fields.some((field) => visitExpr(field.value))
          ) {
            return true;
          }
          break;
        case "setSelection":
          if (statement.target && visitExpr(statement.target)) {
            return true;
          }
          break;
        case "switchLine":
          if (visitExpr(statement.target)) {
            return true;
          }
          break;
        case "setBpm":
          if (visitExpr(statement.startTime) || (statement.bpm && visitExpr(statement.bpm))) {
            return true;
          }
          break;
        case "lineGroup":
          if (visitExpr(statement.group) || (statement.lines && visitExpr(statement.lines))) {
            return true;
          }
          break;
        case "marker":
          if (
            (statement.id && visitExpr(statement.id)) ||
            (statement.beat && visitExpr(statement.beat)) ||
            (statement.name && visitExpr(statement.name)) ||
            (statement.color && visitExpr(statement.color))
          ) {
            return true;
          }
          break;
        case "batchEdit":
        case "cloneEvents":
          if (visitExpr(statement.target)) {
            return true;
          }
          break;
        case "shaderEvent":
        case "effect":
          if (
            (statement.id && visitExpr(statement.id)) ||
            (statement.shader && visitExpr(statement.shader)) ||
            (statement.line && visitExpr(statement.line)) ||
            (statement.startTime && visitExpr(statement.startTime)) ||
            (statement.endTime && visitExpr(statement.endTime)) ||
            (statement.global && visitExpr(statement.global)) ||
            (statement.order && visitExpr(statement.order)) ||
            statement.vars.some((entry) => visitExpr(entry.value))
          ) {
            return true;
          }
          break;
        case "blockArea":
          if (
            (statement.target && visitExpr(statement.target)) ||
            statement.fields.some((entry) => visitExpr(entry.value)) ||
            (statement.startTime && visitExpr(statement.startTime)) ||
            (statement.endTime && visitExpr(statement.endTime)) ||
            (statement.readyFlash && visitExpr(statement.readyFlash)) ||
            (statement.readyFlashBeats && visitExpr(statement.readyFlashBeats)) ||
            (statement.replace && visitExpr(statement.replace)) ||
            (statement.track && visitExpr(statement.track)) ||
            (statement.mode && visitExpr(statement.mode)) ||
            (statement.startValue && visitExpr(statement.startValue)) ||
            (statement.endValue && visitExpr(statement.endValue)) ||
            (statement.easingType && visitExpr(statement.easingType))
          ) {
            return true;
          }
          break;
        case "goto":
          break;
      }
    }
    return false;
  };
  return (
    visitStatements(typedProgram.statements) ||
    (typedProgram.procedures ?? []).some((procedure) => visitStatements(procedure.statements))
  );
}

/** Resolve the effective wall-clock timeout in milliseconds. */
function effectiveTimeoutMs(options: RunProgramOptions): number {
  const candidate = options.timeoutMs;
  return typeof candidate === "number" && Number.isFinite(candidate) && candidate > 0
    ? candidate
    : DEFAULT_ASYNC_SCRIPT_TIMEOUT_MS;
}

/** Run one detached snapshot inside a browser/WebView2 Web Worker with hard termination on abort/timeout. */
function runInWebWorker(
  snapshot: ChartExecutionSnapshot,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<RuntimePlanResult> {
  if (signal?.aborted) {
    return Promise.resolve({
      ok: false,
      reason: "Script execution was cancelled",
      code: "cancelled",
    });
  }
  return new Promise<RuntimePlanResult>((resolve, reject) => {
    let settled = false;
    const worker = new Worker(new URL("./scriptWorker.ts", import.meta.url), { type: "module" });
    const id = (requestSequence += 1);

    const cleanup = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      worker.terminate();
    };

    const finish = (result: RuntimePlanResult): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve(result);
    };

    const fail = (error: unknown): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(error);
    };

    const onAbort = (): void => {
      finish({ ok: false, reason: "Script execution was cancelled", code: "cancelled" });
    };

    const timer = setTimeout(() => {
      finish({
        ok: false,
        reason: `scriptTimeout: Script did not finish within ${timeoutMs} ms`,
        code: "timeout",
      });
    }, timeoutMs);

    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) {
      onAbort();
      return;
    }
    worker.onmessage = (
      event: MessageEvent<{ readonly id: number; readonly result: RuntimePlanResult }>,
    ) => {
      if (event.data?.id === id) {
        finish(event.data.result);
      }
    };
    worker.onerror = (event: ErrorEvent) => {
      finish({
        ok: false,
        reason: event.message || "Script worker execution failed",
        code: "generic",
      });
    };
    try {
      worker.postMessage({ id, snapshot });
    } catch (error) {
      fail(error);
    }
  });
}

interface NodeWorkerLike {
  on(
    event: "message",
    listener: (payload: { readonly id: number; readonly result: RuntimePlanResult }) => void,
  ): void;
  on(event: "error", listener: (error: Error) => void): void;
  on(event: "exit", listener: (code: number) => void): void;
  postMessage(message: { readonly id: number; readonly snapshot: ChartExecutionSnapshot }): void;
  terminate(): Promise<number>;
}

interface NodeWorkerOptions {
  readonly execArgv?: string[];
}

interface NodeWorkerThreadsModule {
  readonly Worker: new (filename: URL, options?: NodeWorkerOptions) => NodeWorkerLike;
}

const NODE_WORKER_THREADS = ["node", "worker_threads"].join(":");

/** Run one detached snapshot inside a Node `worker_threads` worker with hard termination on abort/timeout. */
async function runInNodeWorker(
  snapshot: ChartExecutionSnapshot,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<RuntimePlanResult> {
  if (signal?.aborted) {
    return { ok: false, reason: "Script execution was cancelled", code: "cancelled" };
  }
  const mod = (await import(/* @vite-ignore */ NODE_WORKER_THREADS)) as NodeWorkerThreadsModule;
  if (signal?.aborted) {
    return { ok: false, reason: "Script execution was cancelled", code: "cancelled" };
  }
  return new Promise<RuntimePlanResult>((resolve, reject) => {
    let settled = false;
    const worker = new mod.Worker(new URL("./scriptNodeWorker.ts", import.meta.url), {
      execArgv: [],
    });
    const id = (requestSequence += 1);

    const cleanup = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      void worker.terminate();
    };

    const finish = (result: RuntimePlanResult): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve(result);
    };

    const fail = (error: unknown): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(error);
    };

    const onAbort = (): void => {
      finish({ ok: false, reason: "Script execution was cancelled", code: "cancelled" });
    };

    const timer = setTimeout(() => {
      finish({
        ok: false,
        reason: `scriptTimeout: Script did not finish within ${timeoutMs} ms`,
        code: "timeout",
      });
    }, timeoutMs);

    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) {
      onAbort();
      return;
    }
    worker.on("message", (payload) => {
      if (payload?.id === id) {
        finish(payload.result);
      }
    });
    worker.on("error", (error) => {
      finish({
        ok: false,
        reason: errorMessage(error),
        code: "generic",
      });
    });
    worker.on("exit", (exitCode) => {
      if (!settled) {
        finish({
          ok: false,
          reason: `Script worker exited unexpectedly with code ${exitCode}`,
          code: "generic",
        });
      }
    });
    try {
      worker.postMessage({ id, snapshot });
    } catch (error) {
      fail(error);
    }
  });
}

/** Return whether this runtime exposes the browser Web Worker constructor. */
function hasWebWorker(): boolean {
  return typeof globalThis.Worker === "function";
}

/** Return whether this runtime is Node.js capable of spawning `worker_threads`. */
function isNodeRuntime(): boolean {
  const runtimeProcess = (
    globalThis as { readonly process?: { readonly versions?: { readonly node?: unknown } } }
  ).process;
  return typeof runtimeProcess?.versions?.node === "string";
}

/**
 * Execute one detached snapshot asynchronously, choosing Web Worker, Node Worker,
 * or cooperative chunked execution according to environment and `executionMode`.
 */
export async function runTypedProgramSnapshotAsync(
  snapshot: ChartExecutionSnapshot,
  options: Pick<
    RunProgramOptions,
    "signal" | "timeoutMs" | "executionMode" | "validateTransaction"
  > = {},
): Promise<AsyncRuntimePlanResult> {
  const startedAt = Date.now();
  const timeoutMs = effectiveTimeoutMs(options);
  const mode = options.executionMode ?? "auto";
  const mustStayOnHost =
    Boolean(options.validateTransaction) || requiresHostExpressionRegistry(snapshot.typedProgram);

  if (mode !== "chunked" && !mustStayOnHost) {
    if (hasWebWorker()) {
      try {
        const result = await runInWebWorker(snapshot, timeoutMs, options.signal);
        return {
          ...result,
          execution: Object.freeze({
            backend: "web-worker",
            durationMs: Math.max(0, Date.now() - startedAt),
          }),
        };
      } catch {
        // Fall through to chunked async execution if Worker startup is blocked by host CSP.
      }
    } else if (isNodeRuntime()) {
      try {
        const result = await runInNodeWorker(snapshot, timeoutMs, options.signal);
        return {
          ...result,
          execution: Object.freeze({
            backend: "node-worker",
            durationMs: Math.max(0, Date.now() - startedAt),
          }),
        };
      } catch {
        // Fall through to chunked async execution when worker_threads cannot load the entry module.
      }
    }
  }

  const result = await runTypedProgramSnapshotChunked(snapshot, {
    signal: options.signal,
    timeoutMs,
    ...(options.validateTransaction ? { validateTransaction: options.validateTransaction } : {}),
  });
  return {
    ...result,
    execution: Object.freeze({
      backend: "chunked",
      durationMs: Math.max(0, Date.now() - startedAt),
    }),
  };
}

/** Plan one already-compiled program asynchronously without blocking the UI thread. */
export async function runTypedProgramAsync(
  session: EditorSession | null,
  typedProgram: TypedProgram,
  options: RunProgramOptions = {},
): Promise<AsyncRuntimePlanResult> {
  if (!session) {
    return { ok: false, reason: "Editor runtime is unavailable", code: "unavailable" };
  }
  if (session.readOnly && programMutatesChart(typedProgram)) {
    return { ok: false, reason: "Editor is read-only", code: "readOnly" };
  }
  if (options.signal?.aborted) {
    return { ok: false, reason: "Script execution was cancelled", code: "cancelled" };
  }
  const snapshot = createExecutionSnapshot(session, typedProgram, options);
  return runTypedProgramSnapshotAsync(snapshot, options);
}

/** Compile and asynchronously plan one program against an editor session. */
export async function executeProgramAsync(
  session: EditorSession | null,
  program: Program,
  environment: CompileEnvironment,
  options: RunProgramOptions = {},
): Promise<AsyncRuntimePlanResult> {
  if (!session) {
    return { ok: false, reason: "Editor runtime is unavailable", code: "unavailable" };
  }
  const compiled = compileProgram(program, environment);
  if (!compiled.canExecute || !compiled.typedProgram) {
    const [first] = compiled.diagnostics;
    const node = first?.node.join("/") ?? "<program>";
    return {
      ok: false,
      reason: first
        ? `Script has an error at ${node || "<program>"}: ${first.code}`
        : "Script could not be compiled",
      code: first?.code,
      ...(first ? { diagnostic: first } : {}),
    };
  }
  return runTypedProgramAsync(session, compiled.typedProgram, options);
}

/** Compile, asynchronously plan off-thread, and commit one program as one history entry. */
export async function runProgramAsync(
  session: EditorSession | null,
  program: Program,
  environment: CompileEnvironment,
  options: RunProgramOptions = {},
): Promise<AsyncRunProgramResult> {
  const planned = await executeProgramAsync(session, program, environment, options);
  if (!planned.ok) {
    return planned;
  }
  const committed = commitPlanned(session, planned.plan, options);
  return { ...committed, execution: planned.execution };
}
