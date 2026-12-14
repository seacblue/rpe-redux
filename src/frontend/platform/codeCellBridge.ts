/**
 * Editor Code Cell WebSocket bridge.
 *
 * The Go sidecar accepts local Code Cell and MCP requests and forwards them to
 * this WebSocket pool keyed by window `instanceId`. The bridge authenticates
 * with the per-process token over `Sec-WebSocket-Protocol` (never a URL query),
 * reports focus and document state, propagates cancellation and disconnects to
 * in-flight cell and frame work, and reconnects with bounded exponential
 * backoff. It runs in both desktop hosts and the browser development loop.
 */
import { invoke } from "@tauri-apps/api/core";
import {
  codeCellAccessMode,
  codeExecutionEnabled,
  type CodeCellAccessMode,
} from "../../core/codecell/enabled.ts";
import { codeCellActivity, type CodeCellActivityLog } from "../../core/edit/codecell/activity.ts";
import { getCodeCellApi, type MountedCodeCellApi } from "../../core/edit/codecell/api.ts";
import {
  codeCellBridgeProtocols,
  codeCellBridgeUrl,
  DEFAULT_CODE_CELL_BRIDGE_PATH,
  parseCodeCellEndpoint,
  type ParsedCodeCellEndpoint,
} from "../../core/edit/codecell/bridgeEndpoint.ts";
import { getCodeCellGuide } from "../../core/edit/codecell/guide.ts";
import {
  authorizeWorkbenchScriptSave,
  compileWorkbenchScript,
  notifyWorkbenchScriptsChanged,
  type WorkbenchScriptInteropInput,
} from "../../core/edit/codecell/workbenchScriptInterop.ts";
import { aiServiceOrigin } from "../../core/global/library/client.ts";
import { currentInstanceId } from "../../core/global/library/instances.ts";
import { browserDevRuntime } from "../../core/platform/browser/devRuntime.ts";
import { isDesktop } from "../../core/platform/environment.ts";
import { browserDevPorts } from "../../core/platform/runtimePorts.ts";
import { PREFERENCE_SECTIONS, preferences } from "../../core/state/preferences.ts";
import { isRecord } from "../../core/utils/guards.ts";

const INITIAL_RECONNECT_MS = 1_000;
const MAX_RECONNECT_MS = 15_000;
const SOCKET_OPEN = 1;
const DEFAULT_INSTANCE_LABEL = "RPE Redux";

/** Document and consent state reported to the sidecar's multi-window pool. */
export interface CodeCellBridgeState {
  readonly hasDocument: boolean;
  readonly chartName: string;
  readonly projectId: string | null;
  readonly codeEnabled: boolean;
}

/** Partial update applied to the bridge's reported window state. */
export type CodeCellBridgeStateUpdate = Partial<CodeCellBridgeState>;

/** Minimal WebSocket surface required by the bridge; tests supply a lightweight fake. */
export interface CodeCellBridgeSocket {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: "open", listener: () => void): void;
  addEventListener(type: "close", listener: () => void): void;
  addEventListener(type: "error", listener: () => void): void;
  addEventListener(type: "message", listener: (event: { readonly data: unknown }) => void): void;
}

/** Minimal event target used for window focus/blur subscriptions. */
export interface CodeCellBridgeWindowTarget {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

/** Minimal document target used for visibility and focus queries. */
export interface CodeCellBridgeDocumentTarget {
  readonly visibilityState?: string;
  hasFocus?: () => boolean;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

/** Injectable host seams for constructing a testable bridge instance. */
export interface CodeCellBridgeDeps {
  readonly enabled?: () => boolean;
  /** Checks whether Code Cells are enabled in Settings (used for unmounted workbench requests). */
  readonly codeEnabled?: () => boolean;
  /** Checks the user's AI access mode ceiling (used for unmounted workbench save authorization). */
  readonly accessMode?: () => CodeCellAccessMode;
  readonly origin?: () => string;
  readonly instanceId?: () => string;
  readonly label?: string;
  readonly readEndpoint?: (origin: string) => Promise<ParsedCodeCellEndpoint | null>;
  readonly createWebSocket?: (url: string, protocols: readonly string[]) => CodeCellBridgeSocket;
  readonly getApi?: () => MountedCodeCellApi | null;
  readonly getGuide?: () => string;
  readonly activityLog?: Pick<CodeCellActivityLog, "begin">;
  readonly initialState?: CodeCellBridgeStateUpdate;
  readonly isFocused?: () => boolean;
  readonly windowTarget?: CodeCellBridgeWindowTarget | null;
  readonly documentTarget?: CodeCellBridgeDocumentTarget | null;
  readonly initialRetryMs?: number;
  readonly maxRetryMs?: number;
  readonly setTimeout?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimeout?: (handle: ReturnType<typeof setTimeout>) => void;
}

/** Lifecycle handle for one active bridge instance. */
export interface CodeCellBridgeHandle {
  /** Close the live socket, stop reconnects, and detach all listeners. */
  dispose(): void;
  /** Push updated document or consent metadata to the sidecar pool. */
  updateState(patch: CodeCellBridgeStateUpdate): void;
}

interface InFlightRequest {
  readonly socket: CodeCellBridgeSocket;
  readonly method: unknown;
  readonly abortController: AbortController;
  cancelled: boolean;
  disconnected: boolean;
}

let latestBridgeState: CodeCellBridgeState = {
  hasDocument: false,
  chartName: "",
  projectId: null,
  codeEnabled: false,
};

const activeBridges = new Set<CodeCellBridgeHandle>();

/**
 * Keep frame and structured frame-data responses readable in the activity pane
 * without retaining megabytes of base64 image or per-frame geometry payloads.
 * The HTTP and MCP callers still receive the full response.
 */
function activityResponse(method: unknown, response: unknown): unknown {
  if (!isRecord(response) || !isRecord(response.value)) {
    return response;
  }
  if (method === "cell.frame") {
    const dataUrl = response.value.dataUrl;
    if (typeof dataUrl !== "string") {
      return response;
    }
    return {
      ...response,
      value: {
        ...response.value,
        dataUrl: `[image data: ${dataUrl.length} characters]`,
      },
    };
  }
  if (method === "cell.frameData") {
    const frames = response.value.frames;
    if (!Array.isArray(frames)) {
      return response;
    }
    return {
      ...response,
      value: {
        ...response.value,
        frameCount: frames.length,
        frames: `[frame data: ${frames.length} frames]`,
      },
    };
  }
  return response;
}

/** Normalize a bridge path returned by the sidecar or dev runtime. */
function normalizePath(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) {
    return DEFAULT_CODE_CELL_BRIDGE_PATH;
  }
  const trimmed = value.trim();
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

/** Reads the sidecar's bridge token and path for desktop or browser development hosts. */
async function readBridgeEndpoint(origin: string): Promise<ParsedCodeCellEndpoint | null> {
  if (!isDesktop()) {
    const dev = browserDevRuntime();
    if (!dev?.codeCellToken || !dev.codeCellToken.trim()) {
      return null;
    }
    return Object.freeze({
      token: dev.codeCellToken.trim(),
      bridge: normalizePath(dev.codeCellBridgePath),
    });
  }
  try {
    const response = await fetch(`${origin}/api/cell/endpoint`, { cache: "no-store" });
    if (!response.ok) {
      return null;
    }
    const payload = (await response.json()) as { path?: unknown; bridge?: unknown };
    if (typeof payload.path !== "string" || !payload.path) {
      return null;
    }
    const raw = await invoke<ArrayBuffer | number[]>("read_picked_file", { path: payload.path });
    const bytes = raw instanceof ArrayBuffer ? new Uint8Array(raw) : Uint8Array.from(raw);
    const parsed = parseCodeCellEndpoint(new TextDecoder().decode(bytes));
    if (!parsed) {
      return null;
    }
    if (
      parsed.bridge === DEFAULT_CODE_CELL_BRIDGE_PATH &&
      typeof payload.bridge === "string" &&
      payload.bridge.trim()
    ) {
      return Object.freeze({
        token: parsed.token,
        bridge: normalizePath(payload.bridge),
      });
    }
    return parsed;
  } catch {
    return null;
  }
}

/** Whether a response envelope already indicates cancellation or failure. */
function isCancelledOrFailedResponse(response: unknown): boolean {
  if (!isRecord(response)) {
    return false;
  }
  if (response.ok === false) {
    return true;
  }
  if (isRecord(response.value) && response.value.ok === false) {
    return true;
  }
  return false;
}

/**
 * Create one Code Cell WebSocket bridge with injectable host seams.
 *
 * Production callers use `installCodeCellBridge()`, which wires the singleton
 * runtime, preferences watcher, and shared state notifications onto this factory.
 */
export function createCodeCellBridge(deps: CodeCellBridgeDeps = {}): CodeCellBridgeHandle {
  const bridgeEnabled = deps.enabled ?? (() => isDesktop() || browserDevPorts());
  if (!bridgeEnabled()) {
    return {
      dispose: () => {},
      updateState: () => {},
    };
  }

  const resolveOrigin = deps.origin ?? aiServiceOrigin;
  const resolveInstanceId = deps.instanceId ?? currentInstanceId;
  const label = deps.label ?? DEFAULT_INSTANCE_LABEL;
  const readEndpoint = deps.readEndpoint ?? readBridgeEndpoint;
  const createWebSocket: (url: string, protocols: readonly string[]) => CodeCellBridgeSocket =
    deps.createWebSocket ??
    ((url: string, protocols: readonly string[]) => new WebSocket(url, [...protocols]));
  const getApi = deps.getApi ?? getCodeCellApi;
  const isCodeEnabled = deps.codeEnabled ?? codeExecutionEnabled;
  const getAccessMode = deps.accessMode ?? (deps.codeEnabled ? undefined : codeCellAccessMode);
  const getGuide = deps.getGuide ?? getCodeCellGuide;
  const activityLog = deps.activityLog ?? codeCellActivity;
  const initialRetryMs = Math.max(1, deps.initialRetryMs ?? INITIAL_RECONNECT_MS);
  const maxRetryMs = Math.max(initialRetryMs, deps.maxRetryMs ?? MAX_RECONNECT_MS);
  const scheduleTimeout =
    deps.setTimeout ?? ((fn: () => void, ms: number) => globalThis.setTimeout(fn, ms));
  const cancelTimeout =
    deps.clearTimeout ??
    ((handle: ReturnType<typeof setTimeout>) => globalThis.clearTimeout(handle));
  const windowTarget =
    deps.windowTarget !== undefined
      ? deps.windowTarget
      : typeof window !== "undefined"
        ? window
        : null;
  const documentTarget =
    deps.documentTarget !== undefined
      ? deps.documentTarget
      : typeof document !== "undefined"
        ? document
        : null;

  let state: CodeCellBridgeState = {
    hasDocument: deps.initialState?.hasDocument ?? false,
    chartName: deps.initialState?.chartName ?? "",
    projectId: deps.initialState?.projectId ?? null,
    codeEnabled: deps.initialState?.codeEnabled ?? false,
  };

  const computeFocused = (): boolean => {
    if (deps.isFocused) {
      return deps.isFocused();
    }
    if (!documentTarget) {
      return true;
    }
    const visible = documentTarget.visibilityState !== "hidden";
    const focused =
      typeof documentTarget.hasFocus === "function" ? documentTarget.hasFocus() : true;
    return visible && focused;
  };

  const instanceId = resolveInstanceId();
  let disposed = false;
  let socket: CodeCellBridgeSocket | null = null;
  let connecting = false;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let reconnectAttempt = 0;
  let currentFocused = computeFocused();
  let lastSentFocus: boolean | null = null;
  const inFlight = new Map<string, InFlightRequest>();

  /** Send one JSON frame on a live socket, ignoring closed-socket races. */
  const sendFrame = (target: CodeCellBridgeSocket | null, payload: unknown): boolean => {
    if (!target || target.readyState !== SOCKET_OPEN) {
      return false;
    }
    try {
      target.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  };

  /** Emit a focus update when the window's active state changes. */
  const publishFocus = (focused: boolean): void => {
    currentFocused = focused;
    if (disposed || !socket || socket.readyState !== SOCKET_OPEN) {
      return;
    }
    if (lastSentFocus === focused) {
      return;
    }
    if (sendFrame(socket, { type: "focus", instanceId, focused })) {
      lastSentFocus = focused;
    }
  };

  const onWindowFocus = (): void => {
    publishFocus(documentTarget ? documentTarget.visibilityState !== "hidden" : true);
  };
  const onWindowBlur = (): void => {
    publishFocus(false);
  };
  const onVisibilityChange = (): void => {
    publishFocus(computeFocused());
  };

  windowTarget?.addEventListener("focus", onWindowFocus);
  windowTarget?.addEventListener("blur", onWindowBlur);
  documentTarget?.addEventListener("visibilitychange", onVisibilityChange);

  /** Cancel every in-flight request that belongs to a closed socket. */
  const cancelSocketRequests = (target: CodeCellBridgeSocket): void => {
    for (const entry of inFlight.values()) {
      if (entry.socket !== target) {
        continue;
      }
      entry.disconnected = true;
      entry.abortController.abort();
    }
  };

  /** Drops any scheduled reconnect. */
  const clearRetry = (): void => {
    if (retry !== null) {
      cancelTimeout(retry);
      retry = null;
    }
  };

  /** Schedules one reconnect attempt with bounded exponential backoff. */
  const schedule = (): void => {
    if (disposed || retry !== null) {
      return;
    }
    const delay = Math.min(maxRetryMs, initialRetryMs * 2 ** reconnectAttempt);
    reconnectAttempt += 1;
    retry = scheduleTimeout(() => {
      retry = null;
      void connect();
    }, delay);
  };

  /** Handles one inbound request, cancel, or broadcast event frame on `current`. */
  const handleMessage = async (data: string, current: CodeCellBridgeSocket): Promise<void> => {
    let message: {
      readonly type?: string;
      readonly id?: string;
      readonly request?: unknown;
      readonly event?: string;
      readonly payload?: unknown;
    };
    try {
      message = JSON.parse(data) as typeof message;
    } catch {
      return;
    }
    if (message.type === "event") {
      if (message.event === "workbench_scripts.changed") {
        const payload = isRecord(message.payload) ? message.payload : {};
        const action =
          payload.action === "saved" ||
          payload.action === "deleted" ||
          payload.action === "imported"
            ? payload.action
            : "changed";
        notifyWorkbenchScriptsChanged({
          action,
          ...(typeof payload.id === "string" ? { id: payload.id } : {}),
          ...(payload.script !== undefined ? { script: payload.script } : {}),
        });
      }
      return;
    }
    if (message.type === "cancel" && typeof message.id === "string") {
      const entry = inFlight.get(message.id);
      if (!entry || entry.socket !== current) {
        return;
      }
      entry.cancelled = true;
      entry.abortController.abort();
      return;
    }
    if (message.type !== "request" || typeof message.id !== "string") {
      return;
    }
    const request = message.request;
    const method =
      request && typeof request === "object" && "method" in request
        ? (request as { method?: unknown }).method
        : null;
    const abortController = new AbortController();
    const entry: InFlightRequest = {
      socket: current,
      method,
      abortController,
      cancelled: false,
      disconnected: false,
    };
    inFlight.set(message.id, entry);
    const activity = activityLog.begin(request);
    let response: unknown;
    try {
      if (method === "cell.guide") {
        // The guide is readable before a chart mounts so clients can discover the API.
        response = {
          ok: true,
          value: { text: getGuide() },
          revisions: { chartFingerprint: null, diskSnapshot: null, generation: 0 },
        };
      } else {
        const api = getApi();
        if (!api) {
          if (method === "workbench.compile") {
            if (!isCodeEnabled()) {
              response = {
                ok: false,
                error: {
                  code: "disabled",
                  message: "Code execution is disabled in Settings",
                },
                revisions: null,
              };
            } else {
              const params = isRecord(request) ? request.params : undefined;
              response = isRecord(params)
                ? {
                    ok: true,
                    value: compileWorkbenchScript(params as WorkbenchScriptInteropInput),
                    revisions: null,
                  }
                : {
                    ok: false,
                    error: {
                      code: "invalid_request",
                      message: "workbench.compile requires an object payload",
                    },
                    revisions: null,
                  };
            }
          } else if (method === "workbench.authorizeSave") {
            const params = isRecord(request) ? request.params : undefined;
            if (!isRecord(params)) {
              response = {
                ok: false,
                error: {
                  code: "invalid_request",
                  message: "workbench.authorizeSave requires an object payload",
                },
                revisions: null,
              };
            } else {
              const auth = authorizeWorkbenchScriptSave(params as WorkbenchScriptInteropInput, {
                codeEnabled: isCodeEnabled,
                ...(getAccessMode ? { accessMode: getAccessMode } : {}),
              });
              response = auth.ok
                ? { ok: true, value: auth, revisions: null }
                : { ok: false, error: auth.error, revisions: null };
            }
          } else {
            response = {
              ok: false,
              error: { code: "unavailable", message: "No editor chart runtime is mounted" },
              revisions: null,
            };
          }
        } else {
          response = await api.handle(request, abortController.signal);
        }
      }
    } catch (error) {
      const aborted = entry.cancelled || (error instanceof Error && error.name === "AbortError");
      response = {
        ok: false,
        error: {
          code: aborted ? "cancelled" : "failed",
          message: error instanceof Error ? error.message : String(error),
        },
        revisions: null,
      };
    } finally {
      inFlight.delete(message.id);
    }

    const undeliverable = current !== socket || current.readyState !== SOCKET_OPEN;
    if (entry.cancelled) {
      const loggedResponse = isCancelledOrFailedResponse(response)
        ? activityResponse(method, response)
        : {
            ok: false,
            error: { code: "cancelled", message: "Request was cancelled" },
            revisions: null,
          };
      activity.finish(loggedResponse);
      return;
    }
    if (entry.disconnected || undeliverable) {
      const loggedResponse = isCancelledOrFailedResponse(response)
        ? activityResponse(method, response)
        : {
            ok: false,
            error: {
              code: "disconnected",
              message: "Bridge disconnected before response could be delivered",
            },
            revisions: null,
          };
      activity.finish(loggedResponse);
      return;
    }
    activity.finish(activityResponse(method, response));
    sendFrame(current, { type: "response", id: message.id, response });
  };

  /** Opens one socket unless a connection is already live; reconnects on close. */
  const connect = async (): Promise<void> => {
    if (disposed || connecting || socket) {
      return;
    }
    connecting = true;
    try {
      if (disposed) {
        connecting = false;
        return;
      }
      const origin = resolveOrigin();
      const endpoint = await readEndpoint(origin);
      if (disposed || !endpoint) {
        connecting = false;
        schedule();
        return;
      }
      const url = codeCellBridgeUrl(origin, {
        bridgePath: endpoint.bridge,
        instanceId,
      });
      const current = createWebSocket(url, codeCellBridgeProtocols(endpoint.token));
      socket = current;
      current.addEventListener("open", () => {
        if (disposed || socket !== current) {
          return;
        }
        connecting = false;
        reconnectAttempt = 0;
        currentFocused = computeFocused();
        lastSentFocus = currentFocused;
        sendFrame(current, {
          type: "hello",
          instanceId,
          label,
          focused: currentFocused,
          hasDocument: state.hasDocument,
          chartName: state.chartName,
          projectId: state.projectId,
          codeEnabled: state.codeEnabled,
        });
      });
      current.addEventListener("message", (event) => {
        if (typeof event.data === "string") {
          void handleMessage(event.data, current);
        }
      });
      current.addEventListener("close", () => {
        cancelSocketRequests(current);
        if (socket === current) {
          socket = null;
        }
        lastSentFocus = null;
        connecting = false;
        schedule();
      });
      current.addEventListener("error", () => {
        current.close();
      });
    } catch {
      connecting = false;
      schedule();
    }
  };

  void connect();

  return {
    updateState(patch: CodeCellBridgeStateUpdate): void {
      state = {
        ...state,
        ...patch,
      };
      if (disposed || !socket || socket.readyState !== SOCKET_OPEN) {
        return;
      }
      sendFrame(socket, {
        type: "state",
        instanceId,
        hasDocument: state.hasDocument,
        chartName: state.chartName,
        projectId: state.projectId,
        codeEnabled: state.codeEnabled,
      });
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      windowTarget?.removeEventListener("focus", onWindowFocus);
      windowTarget?.removeEventListener("blur", onWindowBlur);
      documentTarget?.removeEventListener("visibilitychange", onVisibilityChange);
      clearRetry();
      connecting = false;
      const current = socket;
      socket = null;
      lastSentFocus = null;
      if (current) {
        cancelSocketRequests(current);
        current.close(1000, "bridge-disposed");
      }
    },
  };
}

/**
 * Notify every installed editor bridge that the active document or consent
 * state changed. The latest snapshot is retained for subsequent reconnects.
 */
export function notifyCodeCellBridgeState(patch: CodeCellBridgeStateUpdate): void {
  latestBridgeState = {
    ...latestBridgeState,
    ...patch,
  };
  for (const bridge of [...activeBridges]) {
    bridge.updateState(patch);
  }
}

/** Connects the editor bridge to the sidecar socket; returns a disposer that closes it. */
export function installCodeCellBridge(): () => void {
  latestBridgeState = {
    ...latestBridgeState,
    codeEnabled: codeExecutionEnabled(),
  };
  const bridge = createCodeCellBridge({ initialState: latestBridgeState });
  activeBridges.add(bridge);
  const stopWatchingSettings = preferences.subscribe(PREFERENCE_SECTIONS.settings, () => {
    notifyCodeCellBridgeState({ codeEnabled: codeExecutionEnabled() });
  });
  return () => {
    stopWatchingSettings();
    activeBridges.delete(bridge);
    bridge.dispose();
  };
}
