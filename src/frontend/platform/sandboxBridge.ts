/**
 * Resource budgets and handle tables for the Extension sandbox bridge.
 *
 * The iframe may send package-sized values back to the host, and host results
 * may be just as large. Every decoded request, cloned response, and encoded
 * result is bounded by depth, node count, and bytes; exceeding a limit throws a
 * structured `BridgeBudgetError` so the RPC layer can return an error instead of
 * exhausting the host heap. Value handles receive one stable bridge id each and
 * the table clears when the owning sandbox is disposed.
 */
import { ApiProtocolError } from "../../core/contracts/result.ts";
import type { ProjectDocumentHandle } from "../../core/api/project.ts";
import {
  ExtensionMethodRegistrationError,
  lookupCellMethod,
  lookupMethod,
} from "../../core/extensions/methodRegistry.ts";
import type { ValueHandle } from "../../core/state/values.ts";

/** Byte size above which binary payloads cross the bridge as typed-array chunks. */
export const BRIDGE_BINARY_CHUNK_THRESHOLD = 64 * 1024;
/** Maximum byte size of each transferred `Uint8Array` chunk. */
export const BRIDGE_BINARY_CHUNK_SIZE = 512 * 1024;

/** Limits applied to one bridge value traversal. */
export interface BridgeLimits {
  /** Maximum object or array nesting, counting the root as depth zero. */
  readonly depth: number;
  /** Maximum values visited in one traversal. */
  readonly nodes: number;
  /** Maximum estimated bytes retained by one traversal. */
  readonly bytes: number;
  /** Maximum byte size of one binary buffer payload (1x actual byte length). */
  readonly binaryBytes: number;
  /** Maximum length of one non-binary array. */
  readonly arrayLength: number;
  /** Maximum length of one string, in UTF-16 code units. */
  readonly stringLength: number;
}

/** Default per-value limits for both directions of the bridge. */
export const BRIDGE_LIMITS: BridgeLimits = Object.freeze({
  depth: 32,
  nodes: 500_000,
  bytes: 24_000_000,
  binaryBytes: 24_000_000,
  arrayLength: 2_000_000,
  stringLength: 8_000_000,
});

/** Which budget rejected a value. */
export type BridgeBudgetKind = "depth" | "nodes" | "bytes" | "array" | "string";

/**
 * Structured failure raised when one bridge value exceeds its budget.
 *
 * The `code` and `details` fields survive the RPC error envelope, so package
 * code sees `bridge.limit` instead of an opaque string or a failed host.
 */
export class BridgeBudgetError extends Error {
  readonly code = "bridge.limit";
  readonly kind: BridgeBudgetKind;
  readonly limit: number;
  readonly details: Readonly<{ kind: BridgeBudgetKind; limit: number }>;

  /** Build one budget failure for the limit that was crossed. */
  constructor(kind: BridgeBudgetKind, limit: number) {
    super(`Extension bridge ${kind} budget exceeded: ${limit}`);
    this.name = "BridgeBudgetError";
    this.kind = kind;
    this.limit = limit;
    this.details = Object.freeze({ kind, limit });
  }
}

/** Mutable accounting for one traversal; limits stay fixed. */
export interface BridgeBudget {
  readonly limits: BridgeLimits;
  bytes: number;
  nodes: number;
}

/** Create accounting for one traversal, optionally with test-sized limits. */
export function createBridgeBudget(overrides: Partial<BridgeLimits> = {}): BridgeBudget {
  return {
    limits: Object.freeze({ ...BRIDGE_LIMITS, ...overrides }),
    bytes: 0,
    nodes: 0,
  };
}

/** Hooks that let the host restore callbacks while decoding iframe arguments. */
export interface BridgeDecodeHooks {
  /** Rebuild one host callback from its bridge id. */
  callback?(id: number): (...args: unknown[]) => void;
}

/** Hooks that let the host replace handles and disposers before cloning. */
export interface BridgeCloneHooks {
  /** Return a bridge marker for a value handle, or undefined for other objects. */
  valueHandle?(value: unknown): unknown | undefined;
  /** Return a bridge marker for a project document handle, or undefined for other objects. */
  projectDocumentHandle?(value: unknown): unknown | undefined;
  /** Return a bridge marker for a returned disposer, or undefined to drop it. */
  function?(value: (...args: never[]) => unknown): unknown | undefined;
}

/** Charge one visited value. */
function chargeNode(budget: BridgeBudget): void {
  budget.nodes += 1;
  if (budget.nodes > budget.limits.nodes) {
    throw new BridgeBudgetError("nodes", budget.limits.nodes);
  }
}

/** Charge estimated retained bytes. */
function chargeBytes(budget: BridgeBudget, bytes: number): void {
  budget.bytes += Math.max(0, bytes);
  if (budget.bytes > budget.limits.bytes) {
    throw new BridgeBudgetError("bytes", budget.limits.bytes);
  }
}

/** Charge one string by its UTF-16 size and per-string length limit. */
function chargeString(budget: BridgeBudget, value: string): void {
  if (value.length > budget.limits.stringLength) {
    throw new BridgeBudgetError("string", budget.limits.stringLength);
  }
  chargeBytes(budget, value.length * 2);
}

/** Charge one array by element count and per-array length. */
function chargeArray(budget: BridgeBudget, length: number): void {
  if (length > budget.limits.arrayLength) {
    throw new BridgeBudgetError("array", budget.limits.arrayLength);
  }
  chargeBytes(budget, length * 8);
}

/**
 * Charge one binary buffer by its exact byte length without hitting `arrayLength`.
 *
 * Audio tracks and illustrations routinely exceed `2_000_000` bytes; charging
 * exact byte length against `binaryBytes` and cumulative `bytes` prevents JS
 * array inflation while still bounding total transfer memory.
 */
function chargeBinary(budget: BridgeBudget, byteLength: number): void {
  if (byteLength > budget.limits.binaryBytes) {
    throw new BridgeBudgetError("bytes", budget.limits.binaryBytes);
  }
  chargeBytes(budget, byteLength);
}

/** Encode one binary view as a legacy `__bytes` array (small) or chunked `Uint8Array`s (large). */
function encodeBinaryPayload(
  bytes: Uint8Array,
  budget: BridgeBudget,
): { __bytes: number[] } | { __bytesChunks: Uint8Array[] } {
  chargeBinary(budget, bytes.byteLength);
  if (bytes.byteLength <= BRIDGE_BINARY_CHUNK_THRESHOLD) {
    return { __bytes: Array.from(bytes) };
  }
  const chunks: Uint8Array[] = [];
  for (let offset = 0; offset < bytes.byteLength; offset += BRIDGE_BINARY_CHUNK_SIZE) {
    chunks.push(bytes.slice(offset, Math.min(bytes.byteLength, offset + BRIDGE_BINARY_CHUNK_SIZE)));
  }
  return { __bytesChunks: chunks };
}

/** Reassemble encoded binary chunks into one contiguous `Uint8Array` under the byte budget. */
function decodeBinaryChunks(chunks: readonly unknown[], budget: BridgeBudget): Uint8Array {
  let total = 0;
  const views: Uint8Array[] = [];
  for (const chunk of chunks) {
    chargeNode(budget);
    let byteLength: number;
    if (chunk instanceof Uint8Array || chunk instanceof ArrayBuffer || ArrayBuffer.isView(chunk)) {
      byteLength = chunk.byteLength;
    } else if (Array.isArray(chunk)) {
      byteLength = chunk.length;
    } else {
      throw new ApiProtocolError("invalid_request", "Extension bridge binary chunk is invalid");
    }
    total += byteLength;
    chargeBinary(budget, byteLength);
    if (total > budget.limits.binaryBytes) {
      throw new BridgeBudgetError("bytes", budget.limits.binaryBytes);
    }
    let view: Uint8Array;
    if (chunk instanceof Uint8Array) {
      view = chunk;
    } else if (chunk instanceof ArrayBuffer) {
      view = new Uint8Array(chunk);
    } else if (ArrayBuffer.isView(chunk)) {
      view = new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    } else {
      view = Uint8Array.from(chunk as number[]);
    }
    views.push(view);
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const view of views) {
    combined.set(view, offset);
    offset += view.byteLength;
  }
  return combined;
}

/**
 * Decode one iframe value under a single cumulative budget.
 *
 * Byte payloads (inline, typed-array, or chunked) become `Uint8Array`, callback
 * markers become host functions, and object keys that could rewrite a prototype
 * are dropped. The budget is shared by every nested value, so many individually
 * small entries cannot add up to an unbounded request.
 */
export function decodeBridgeArgs(
  value: unknown,
  hooks: BridgeDecodeHooks = {},
  budget: BridgeBudget = createBridgeBudget(),
  depth = 0,
): unknown {
  if (depth > budget.limits.depth) {
    throw new BridgeBudgetError("depth", budget.limits.depth);
  }
  chargeNode(budget);
  if (typeof value === "string") {
    chargeString(budget, value);
    return value;
  }
  if (value instanceof Uint8Array) {
    chargeBinary(budget, value.byteLength);
    return new Uint8Array(value);
  }
  if (value instanceof ArrayBuffer) {
    chargeBinary(budget, value.byteLength);
    return new Uint8Array(value.slice(0));
  }
  if (ArrayBuffer.isView(value)) {
    const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    chargeBinary(budget, bytes.byteLength);
    return new Uint8Array(bytes);
  }
  if (Array.isArray(value)) {
    chargeArray(budget, value.length);
    return value.map((entry) => decodeBridgeArgs(entry, hooks, budget, depth + 1));
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (record.__bytes instanceof Uint8Array) {
      chargeBinary(budget, record.__bytes.byteLength);
      return new Uint8Array(record.__bytes);
    }
    if (Array.isArray(record.__bytes)) {
      const bytes = record.__bytes;
      chargeBinary(budget, bytes.length);
      return Uint8Array.from(bytes as number[]);
    }
    if (Array.isArray(record.__bytesChunks)) {
      return decodeBinaryChunks(record.__bytesChunks, budget);
    }
    if (typeof record.__callback === "number") {
      const callback = hooks.callback?.(record.__callback);
      if (!callback) {
        throw new ApiProtocolError("invalid_request", "Extension bridge callback is not available");
      }
      chargeBytes(budget, 16);
      return callback;
    }
    const decoded: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(record)) {
      if (key === "__proto__") {
        continue;
      }
      chargeString(budget, key);
      chargeBytes(budget, 16);
      decoded[key] = decodeBridgeArgs(entry, hooks, budget, depth + 1);
    }
    return decoded;
  }
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    chargeBytes(budget, 8);
  }
  return value;
}

/**
 * Clone one host value into the structured-clone subset the sandbox accepts.
 *
 * Functions become `undefined` unless a disposer hook supplies a marker,
 * typed arrays become `__bytes`, dates become ISO strings, and every value
 * consumes the same depth/node/byte budget. A cyclic value therefore fails on
 * the depth limit instead of overflowing the host stack.
 */
export function cloneForSandbox(
  value: unknown,
  hooks: BridgeCloneHooks = {},
  budget: BridgeBudget = createBridgeBudget(),
  depth = 0,
): unknown {
  if (depth > budget.limits.depth) {
    throw new BridgeBudgetError("depth", budget.limits.depth);
  }
  chargeNode(budget);
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === "function") {
    const marker = hooks.function?.(value as (...args: never[]) => unknown);
    if (marker === undefined) {
      return undefined;
    }
    chargeBytes(budget, 32);
    return marker;
  }
  if (typeof value !== "object") {
    if (typeof value === "string") {
      chargeString(budget, value);
    } else if (
      typeof value === "number" ||
      typeof value === "boolean" ||
      typeof value === "bigint"
    ) {
      chargeBytes(budget, 8);
    }
    return value;
  }
  const handleMarker = hooks.valueHandle?.(value);
  if (handleMarker !== undefined) {
    chargeBytes(budget, 32);
    return handleMarker;
  }
  const documentStoreMarker = hooks.projectDocumentHandle?.(value);
  if (documentStoreMarker !== undefined) {
    chargeBytes(budget, 32);
    return documentStoreMarker;
  }
  if (value instanceof Uint8Array) {
    return encodeBinaryPayload(value, budget);
  }
  if (value instanceof ArrayBuffer) {
    return encodeBinaryPayload(new Uint8Array(value), budget);
  }
  if (ArrayBuffer.isView(value)) {
    const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    return encodeBinaryPayload(bytes, budget);
  }
  if (Array.isArray(value)) {
    chargeArray(budget, value.length);
    return value.map((entry) => cloneForSandbox(entry, hooks, budget, depth + 1));
  }
  if (value instanceof Date) {
    const iso = value.toISOString();
    chargeString(budget, iso);
    return iso;
  }
  const cloned: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === "__proto__") {
      continue;
    }
    const next = cloneForSandbox(entry, hooks, budget, depth + 1);
    if (next === undefined) {
      continue;
    }
    chargeString(budget, key);
    chargeBytes(budget, 16);
    cloned[key] = next;
  }
  return cloned;
}

/** Encode one host API result under a fresh result budget. */
export function encodeBridgeResult(
  value: unknown,
  hooks: BridgeCloneHooks = {},
  budget: BridgeBudget = createBridgeBudget(),
): unknown {
  return cloneForSandbox(value, hooks, budget);
}

/** A value handle marker returned to the iframe. */
export interface SandboxValueHandleMarker {
  readonly __valueHandle: string;
  readonly id: string;
}

/** Host-side table of value handles exposed to one sandbox instance. */
export interface SandboxValueHandleTable {
  /** Return the stable marker for a handle, registering it on first use. */
  encode(handle: ValueHandle<unknown>): SandboxValueHandleMarker;
  /** Resolve a marker issued by this sandbox, or throw when it is unknown. */
  require(id: unknown): ValueHandle<unknown>;
  /** Forget one marker; returns whether it was registered. */
  release(id: unknown): boolean;
  /** Forget every marker; the value registry itself is not modified. */
  clear(): void;
}

/** Build the value-handle table for one sandbox, using its id source. */
export function createSandboxValueHandleTable(nextId: () => number): SandboxValueHandleTable {
  const byBridgeId = new Map<string, ValueHandle<unknown>>();
  const byValueId = new Map<string, string>();
  return {
    encode(handle) {
      let bridgeId = byValueId.get(handle.id);
      if (bridgeId === undefined) {
        bridgeId = `value:${nextId()}`;
        byValueId.set(handle.id, bridgeId);
        byBridgeId.set(bridgeId, handle);
      }
      return { __valueHandle: bridgeId, id: handle.id };
    },
    require(id) {
      const handle = byBridgeId.get(String(id));
      if (!handle) {
        throw new ApiProtocolError("invalid_request", "Extension value handle is not available");
      }
      return handle;
    },
    release(id) {
      const bridgeId = String(id);
      const handle = byBridgeId.get(bridgeId);
      if (!handle) {
        return false;
      }
      byBridgeId.delete(bridgeId);
      byValueId.delete(handle.id);
      return true;
    },
    clear() {
      byBridgeId.clear();
      byValueId.clear();
    },
  };
}

export {
  SANDBOX_MAX_CONCURRENT_REQUESTS,
  buildSandboxInputEvent,
  createSandboxMessageDispatcher,
  handleSandboxRpcFrame,
  recordModalSurfaceEventValue,
  registerSandboxProgressHandle,
  type SandboxInboundEnvelope,
  type SandboxInputEventPayload,
  type SandboxMessageDispatcher,
  type SandboxMessageDispatcherOptions,
  type SandboxProgressEntry,
  type SandboxProgressHandle,
  type SandboxRpcHandlers,
} from "./sandboxRuntimeSupport.ts";

/** Keys that must never be traversed when resolving a bridged API path. */
const BLOCKED_API_KEYS = new Set(["__proto__", "constructor", "prototype", "then", "toJSON"]);

/** Callable method names permitted across a bridged `ProjectDocumentHandle`. */
export const LIBRARY_PROJECT_BRIDGE_METHODS: ReadonlySet<string> = new Set([
  "get",
  "update",
  "remove",
  "duplicate",
  "assets",
  "asset",
  "addAsset",
  "removeAsset",
  "revisions",
  "revisionsAll",
  "createRevision",
  "revision",
  "removeRevision",
]);

/** A project document handle marker returned across the sandbox bridge. */
export interface SandboxProjectDocumentHandleMarker {
  readonly __projectDocumentHandle: string;
  readonly id: string;
}

/** Host-side table of project document handles exposed to one sandbox instance. */
export interface SandboxProjectDocumentHandleTable {
  /** Return the stable marker for a project handle, registering it on first use. */
  encode(handle: ProjectDocumentHandle): SandboxProjectDocumentHandleMarker;
  /** Resolve a marker issued by this sandbox, or throw when it is unknown. */
  require(id: unknown): ProjectDocumentHandle;
  /** Forget one marker; returns whether it was registered. */
  release(id: unknown): boolean;
  /** Forget every marker when the owning sandbox disposes. */
  clear(): void;
}

/** Whether a host return value is a project-scoped `ProjectDocumentHandle`. */
export function isProjectDocumentHandle(value: unknown): value is ProjectDocumentHandle {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === "string" &&
    typeof candidate.get === "function" &&
    typeof candidate.assets === "function" &&
    typeof candidate.asset === "function" &&
    typeof candidate.addAsset === "function" &&
    typeof candidate.removeAsset === "function" &&
    typeof candidate.revisions === "function" &&
    typeof candidate.revisionsAll === "function" &&
    typeof candidate.revision === "function"
  );
}

/** Build the project-document handle table for one sandbox, using its id source. */
export function createSandboxProjectDocumentHandleTable(
  nextId: () => number,
): SandboxProjectDocumentHandleTable {
  const byBridgeId = new Map<string, ProjectDocumentHandle>();
  const byHandle = new Map<ProjectDocumentHandle, string>();
  return {
    encode(handle) {
      let bridgeId = byHandle.get(handle);
      if (bridgeId === undefined) {
        bridgeId = `project-document:${nextId()}`;
        byHandle.set(handle, bridgeId);
        byBridgeId.set(bridgeId, handle);
      }
      return { __projectDocumentHandle: bridgeId, id: handle.id };
    },
    require(id) {
      const handle = byBridgeId.get(String(id));
      if (!handle) {
        throw new ApiProtocolError(
          "invalid_request",
          "Extension project document handle is not available",
        );
      }
      return handle;
    },
    release(id) {
      const bridgeId = String(id);
      const handle = byBridgeId.get(bridgeId);
      if (!handle) {
        return false;
      }
      byBridgeId.delete(bridgeId);
      byHandle.delete(handle);
      return true;
    },
    clear() {
      byBridgeId.clear();
      byHandle.clear();
    },
  };
}

/** Resolved target object and method for one bridged `api.call` path. */
export interface ResolvedSandboxApiCall {
  readonly target: object;
  readonly method: (...args: unknown[]) => unknown;
  readonly label: string;
}

/**
 * Resolve one bridged API path against the host facade and method registry.
 *
 * Package and MCP sandboxes validate against their respective registry views.
 * Both views include the same `extension.*` namespace and the complete preview
 * read surface; MCP no longer widens the package method registry.
 */
export function resolveSandboxApiPath(
  api: unknown,
  path: unknown,
  cellMode: boolean,
): ResolvedSandboxApiCall {
  if (!Array.isArray(path) || !path.length || path.length > 8) {
    throw new ApiProtocolError("invalid_request", "Extension API path is invalid");
  }
  if (path.some((part) => typeof part !== "string" || BLOCKED_API_KEYS.has(part))) {
    throw new ApiProtocolError("invalid_request", "Extension API path is invalid");
  }
  let target: unknown = api;
  for (const part of path.slice(0, -1)) {
    if (!target || (typeof target !== "object" && typeof target !== "function")) {
      throw new ApiProtocolError(
        "invalid_request",
        `Extension API handle is unavailable: ${path.join(".")}`,
      );
    }
    target = (target as Record<string, unknown>)[part];
  }
  if (!target || (typeof target !== "object" && typeof target !== "function")) {
    throw new ApiProtocolError(
      "invalid_request",
      `Extension API handle is unavailable: ${path.join(".")}`,
    );
  }
  const methodName = path[path.length - 1];
  const method = (target as Record<string, unknown>)[methodName];
  if (typeof method !== "function") {
    throw new ApiProtocolError(
      "invalid_request",
      `Extension API member is not callable: ${path.join(".")}`,
    );
  }
  const handleName = path.length === 1 ? "" : (path[0] as string);
  const member = path.length === 1 ? methodName : path.slice(1).join(".");
  const entry = cellMode ? lookupCellMethod(handleName, member) : lookupMethod(handleName, member);
  if (!entry) {
    throw new ExtensionMethodRegistrationError(path.join("."));
  }
  return {
    target: target as object,
    method: method as (...args: unknown[]) => unknown,
    label: path.join("."),
  };
}

/**
 * Dispatch one `projectDocument.call` RPC against a registered project handle.
 *
 * Enforces both the static method whitelist and the `project.document` registry
 * entry so bridged project handles can never invoke arbitrary host properties;
 * per-method capabilities stay enforced by `projectDocumentView`.
 */
export async function dispatchProjectDocumentBridgeCall(
  table: SandboxProjectDocumentHandleTable,
  args: readonly unknown[],
  decodeArgs: (value: unknown) => unknown,
  encodeResult: (value: unknown) => unknown,
): Promise<unknown> {
  const [bridgeId, rawMethod, rawCallArgs] = args;
  const methodName = typeof rawMethod === "string" ? rawMethod : "";
  if (!LIBRARY_PROJECT_BRIDGE_METHODS.has(methodName) || !lookupMethod("project", "document")) {
    throw new ExtensionMethodRegistrationError(`project.document.${methodName || "<invalid>"}`);
  }
  const handle = table.require(bridgeId);
  const fn = (handle as unknown as Record<string, unknown>)[methodName];
  if (typeof fn !== "function") {
    throw new ApiProtocolError(
      "invalid_request",
      `Extension project document member is not callable: ${methodName}`,
    );
  }
  const decoded = Array.isArray(rawCallArgs) ? (decodeArgs(rawCallArgs) as unknown[]) : [];
  const result = await (fn as (...callArgs: unknown[]) => unknown).apply(handle, decoded);
  return encodeResult(result);
}
