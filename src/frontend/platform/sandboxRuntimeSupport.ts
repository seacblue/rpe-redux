/**
 * Event formatting, RPC frame settlement, progress registration, and bounded
 * inbound message dispatch helpers shared by the Extension sandbox adapter.
 *
 * Kept separate from the resource-budget and handle-table primitives in
 * `sandboxBridge.ts` so both modules stay focused and unit-testable without
 * instantiating an iframe.
 */

/** Input event payload emitted by a host-rendered sandbox form control. */
export interface SandboxInputEventPayload {
  readonly nodeId: string;
  readonly kind: "input" | "change";
  readonly value: string;
  readonly checked?: boolean;
}

/**
 * Build the UI event for an `<input>` element without leaking a spurious
 * `checked: false` property on non-checkable controls.
 */
export function buildSandboxInputEvent(
  nodeId: string,
  type: string,
  value: string,
  checked: boolean,
): SandboxInputEventPayload {
  const isCheckable = type === "checkbox" || type === "radio";
  return {
    nodeId,
    kind: isCheckable ? "change" : "input",
    value,
    ...(isCheckable ? { checked } : {}),
  };
}

/**
 * Record one input or change event into a modal surface's collected value map.
 *
 * Boolean `checked` values apply only when explicitly provided by checkable
 * controls; text, number, slider, and select controls keep their string value.
 */
export function recordModalSurfaceEventValue(
  values: Record<string, string | boolean>,
  event: {
    readonly nodeId: string;
    readonly kind: string;
    readonly value?: string;
    readonly checked?: boolean;
  },
): void {
  if (event.kind === "input" || event.kind === "change") {
    values[event.nodeId] = typeof event.checked === "boolean" ? event.checked : (event.value ?? "");
  }
}

/** Callbacks used to process one inbound sandbox `rpc` frame without aborting activation. */
export interface SandboxRpcHandlers {
  handleRpc(message: {
    readonly id?: unknown;
    readonly method?: string;
  }): Promise<unknown> | unknown;
  respond(id: number, ok: boolean, value?: unknown, error?: Error): void;
  toError(error: unknown): Error;
}

/**
 * Execute one inbound sandbox RPC frame and always return its settled result to
 * the caller so package code can handle expected rejections with `try/catch`
 * even during `activate()`.
 */
export async function handleSandboxRpcFrame(
  message: { readonly id?: unknown; readonly method?: string },
  handlers: SandboxRpcHandlers,
): Promise<void> {
  const id = Number(message.id);
  try {
    const result = await handlers.handleRpc(message);
    handlers.respond(id, true, result);
  } catch (error) {
    handlers.respond(id, false, undefined, handlers.toError(error));
  }
}

/** Host-side entry tracked for one live `ui.progress` handle. */
export interface SandboxProgressEntry {
  update(message: string, options?: unknown): void;
  close(): void;
}

/** Minimal progress handle shape needed to track cancellation without leaks. */
export interface SandboxProgressHandle {
  readonly signal: AbortSignal;
  update(message: string, options?: unknown): void;
  close(): void;
}

/**
 * Register a `ui.progress` handle in the sandbox map and wire its abort signal.
 *
 * When the handle is already aborted on creation, notify cancellation
 * immediately without inserting a stale entry into `progress`.
 */
export function registerSandboxProgressHandle(
  progress: Map<string, SandboxProgressEntry>,
  id: string,
  handle: SandboxProgressHandle,
  onCancel?: () => void,
): string {
  if (handle.signal.aborted) {
    onCancel?.();
    return id;
  }
  const onAbort = () => {
    progress.delete(id);
    onCancel?.();
  };
  progress.set(id, {
    update: (message, options) => handle.update(message, options),
    close: () => {
      handle.signal.removeEventListener("abort", onAbort);
      handle.close();
    },
  });
  handle.signal.addEventListener("abort", onAbort, { once: true });
  return id;
}

/** Maximum number of concurrent inbound `rpc` or `notify` frames per sandbox. */
export const SANDBOX_MAX_CONCURRENT_REQUESTS = 64;

/** Minimal envelope inspected by the sandbox inbound frame dispatcher. */
export interface SandboxInboundEnvelope {
  readonly id?: unknown;
  readonly type?: string;
  readonly method?: string;
}

/** Hooks driving bounded concurrent inbound dispatch for one sandbox port. */
export interface SandboxMessageDispatcherOptions<TMessage extends SandboxInboundEnvelope> {
  /** Upper bound on simultaneously in-flight `rpc` and `notify` frames. */
  readonly maxConcurrentRequests?: number;
  /** Returns true once the sandbox has been disposed. */
  isDisposed(): boolean;
  /** Runs the message handler for one accepted frame. */
  handleMessage(message: TMessage): Promise<void> | void;
  /** Rejects an inbound `rpc` or `notify` frame when the concurrency limit is full. */
  rejectBackpressure(message: TMessage, limit: number): void;
  /** Reports an unexpected handler error while the sandbox is still live. */
  reportFailure(error: unknown, action: string): void;
}

/** Bounded inbound frame dispatcher for a sandbox `MessagePort`. */
export interface SandboxMessageDispatcher<TMessage extends SandboxInboundEnvelope> {
  /** Accept one port frame, enforcing disposal and inbound request backpressure. */
  receive(message: TMessage): void;
  /** Current number of active inbound `rpc`/`notify` frames. */
  inFlight(): number;
}

/**
 * Create a bounded concurrent dispatcher for inbound sandbox port frames.
 *
 * Reply and control frames (`loaded`, `*-result`, `cell-*`, `failure`,
 * `dispose-handle`) bypass the request cap so nested host-to-sandbox callbacks
 * can settle while blocking host dialogs are open. Inbound `rpc` and `notify`
 * frames share a fixed concurrency ceiling and fail fast once full.
 */
export function createSandboxMessageDispatcher<TMessage extends SandboxInboundEnvelope>(
  options: SandboxMessageDispatcherOptions<TMessage>,
): SandboxMessageDispatcher<TMessage> {
  const limit = Math.max(1, options.maxConcurrentRequests ?? SANDBOX_MAX_CONCURRENT_REQUESTS);
  let activeRequests = 0;

  return {
    receive(message) {
      if (options.isDisposed()) {
        return;
      }
      const isInboundRequest =
        message !== null &&
        typeof message === "object" &&
        (message.type === "rpc" || message.type === "notify");
      if (isInboundRequest) {
        if (activeRequests >= limit) {
          options.rejectBackpressure(message, limit);
          return;
        }
        activeRequests += 1;
        void Promise.resolve()
          .then(() => (options.isDisposed() ? undefined : options.handleMessage(message)))
          .catch((error) => {
            if (!options.isDisposed()) {
              options.reportFailure(error, "sandbox.message");
            }
          })
          .finally(() => {
            activeRequests -= 1;
          });
        return;
      }
      void Promise.resolve()
        .then(() => (options.isDisposed() ? undefined : options.handleMessage(message)))
        .catch((error) => {
          if (!options.isDisposed()) {
            options.reportFailure(error, "sandbox.message");
          }
        });
    },
    inFlight() {
      return activeRequests;
    },
  };
}
