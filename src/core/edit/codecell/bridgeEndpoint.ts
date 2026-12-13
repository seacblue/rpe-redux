/**
 * Parses the sidecar's bridge handshake file and builds the WebSocket URL and
 * subprotocol credentials. The token is a per-process credential carried in
 * `Sec-WebSocket-Protocol` rather than a URL query parameter; callers must not
 * log or persist the token.
 */

/** Default loopback WebSocket path exposed by the Go sidecar. */
export const DEFAULT_CODE_CELL_BRIDGE_PATH = "/api/cell/bridge";

/** Negotiated bridge subprotocol version echoed by the Go sidecar. */
export const CODE_CELL_BRIDGE_PROTOCOL = "redux-bridge.v1";

/** Subprotocol prefix that carries the per-process bridge token. */
export const CODE_CELL_BRIDGE_AUTH_PREFIX = "redux-auth.";

/** The JSON record written beside the SQLite database by the Go sidecar. */
export interface CodeCellEndpointFile {
  readonly version: number;
  readonly token: string;
  readonly bridge: string;
}

/** Validated token and bridge path parsed from `codecell-endpoint.json`. */
export interface ParsedCodeCellEndpoint {
  readonly token: string;
  readonly bridge: string;
}

/** Optional path and non-sensitive window identity included in the bridge URL. */
export interface CodeCellBridgeUrlOptions {
  readonly bridgePath?: string;
  readonly instanceId?: string;
}

/** Normalize a bridge pathname so it always starts with a leading slash. */
function normalizeBridgePath(value: unknown): string {
  if (typeof value !== "string") {
    return DEFAULT_CODE_CELL_BRIDGE_PATH;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return DEFAULT_CODE_CELL_BRIDGE_PATH;
  }
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

/**
 * Returns the bridge token and normalized bridge path from an endpoint-file
 * body, or null when the record is malformed or lacks a token.
 */
export function parseCodeCellEndpoint(text: string): ParsedCodeCellEndpoint | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") {
    return null;
  }
  const record = value as { token?: unknown; bridge?: unknown };
  if (typeof record.token !== "string" || !record.token.trim()) {
    return null;
  }
  return Object.freeze({
    token: record.token.trim(),
    bridge: normalizeBridgePath(record.bridge),
  });
}

/** Returns the bridge token from an endpoint-file body, or null when invalid. */
export function parseCodeCellEndpointFile(text: string): string | null {
  return parseCodeCellEndpoint(text)?.token ?? null;
}

/**
 * Returns the WebSocket subprotocol list carrying the bridge version and
 * per-process authentication token via `Sec-WebSocket-Protocol`.
 */
export function codeCellBridgeProtocols(token: string): string[] {
  return [CODE_CELL_BRIDGE_PROTOCOL, `${CODE_CELL_BRIDGE_AUTH_PREFIX}${token}`];
}

/**
 * Builds the loopback WebSocket URL for one server origin without placing any
 * authentication token in the query string.
 */
export function codeCellBridgeUrl(origin: string, options: CodeCellBridgeUrlOptions = {}): string {
  const url = new URL(origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = normalizeBridgePath(options.bridgePath);
  url.search = "";
  url.hash = "";
  const instanceId = typeof options.instanceId === "string" ? options.instanceId.trim() : "";
  if (instanceId) {
    url.search = new URLSearchParams({ instanceId }).toString();
  }
  return url.toString();
}
