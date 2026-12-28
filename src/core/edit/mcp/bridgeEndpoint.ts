/**
 * Parses the sidecar's bridge handshake file and builds the WebSocket URL and
 * subprotocol credentials. The token is a per-process credential carried in
 * `Sec-WebSocket-Protocol` rather than a URL query parameter; callers must not
 * log or persist the token.
 */

/** Default loopback WebSocket path exposed by the Go sidecar. */
export const DEFAULT_MCP_BRIDGE_PATH = "/api/mcp/bridge";

/** Negotiated bridge subprotocol version echoed by the Go sidecar. */
export const MCP_BRIDGE_PROTOCOL = "redux-bridge.v1";

/** Subprotocol prefix that carries the per-process bridge token. */
export const MCP_BRIDGE_AUTH_PREFIX = "redux-auth.";

/** The JSON record written beside the SQLite database by the Go sidecar. */
export interface McpEndpointFile {
  readonly version: number;
  readonly token: string;
  readonly bridge: string;
  /** Persistent external MCP client credential written beside the bridge token. */
  readonly clientToken?: string;
}

/** Validated bridge token, bridge path, and optional external client token. */
export interface ParsedMcpEndpoint {
  readonly token: string;
  readonly bridge: string;
  readonly clientToken?: string;
}

/** Optional path and non-sensitive window identity included in the bridge URL. */
export interface McpBridgeUrlOptions {
  readonly bridgePath?: string;
  readonly instanceId?: string;
}

/** Normalize a bridge pathname so it always starts with a leading slash. */
function normalizeBridgePath(value: unknown): string {
  if (typeof value !== "string") {
    return DEFAULT_MCP_BRIDGE_PATH;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return DEFAULT_MCP_BRIDGE_PATH;
  }
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

/**
 * Returns the bridge token and normalized bridge path from an endpoint-file
 * body, or null when the record is malformed or lacks a token.
 */
export function parseMcpEndpoint(text: string): ParsedMcpEndpoint | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") {
    return null;
  }
  const record = value as { token?: unknown; bridge?: unknown; clientToken?: unknown };
  if (typeof record.token !== "string" || !record.token.trim()) {
    return null;
  }
  const clientToken =
    typeof record.clientToken === "string" && record.clientToken.trim()
      ? record.clientToken.trim()
      : undefined;
  return Object.freeze({
    token: record.token.trim(),
    bridge: normalizeBridgePath(record.bridge),
    ...(clientToken ? { clientToken } : {}),
  });
}

/** Returns the bridge token from an endpoint-file body, or null when invalid. */
export function parseMcpEndpointFile(text: string): string | null {
  return parseMcpEndpoint(text)?.token ?? null;
}

/**
 * Returns the WebSocket subprotocol list carrying the bridge version and
 * per-process authentication token via `Sec-WebSocket-Protocol`.
 */
export function mcpBridgeProtocols(token: string): string[] {
  return [MCP_BRIDGE_PROTOCOL, `${MCP_BRIDGE_AUTH_PREFIX}${token}`];
}

/**
 * Builds the loopback WebSocket URL for one server origin without placing any
 * authentication token in the query string.
 */
export function mcpBridgeUrl(origin: string, options: McpBridgeUrlOptions = {}): string {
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
