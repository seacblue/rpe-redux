/**
 * Host-neutral cache for the runtime ports used by frontend clients.
 *
 * Active process ports (`getRuntimePorts`) stay pinned to the running session
 * after startup so editing port preferences for the next launch never breaks
 * live `serverOrigin()`, `aiServiceOrigin()`, or WebSocket bridge connections.
 */

import { browserDevRuntime } from "./browser/devRuntime.ts";

/** Loopback ports shared between the frontend, local service, AI bridge, and room server. */
export interface RuntimePorts {
  frontendPort: number;
  backendPort: number;
  aiPort: number;
  /** Loopback port of the embedded collaboration room server. */
  collabPort: number;
}

/** Product default ports used when no host or development override is present. */
export const DEFAULT_RUNTIME_PORTS: RuntimePorts = Object.freeze({
  frontendPort: 4173,
  backendPort: 47821,
  aiPort: 47822,
  collabPort: 47830,
});

const injected = browserDevRuntime()?.ports;

let active: RuntimePorts = injected
  ? Object.freeze({ ...DEFAULT_RUNTIME_PORTS, ...injected })
  : DEFAULT_RUNTIME_PORTS;

let configured: RuntimePorts = active;

/** Read the active ports bound to the currently running process. */
export function getRuntimePorts(): RuntimePorts {
  return active;
}

/** Read the next-launch port configuration edited through Settings. */
export function getConfiguredRuntimePorts(): RuntimePorts {
  return configured;
}

/** Whether the browser development server supplied the worktree's fixed ports. */
export function browserDevPorts(): boolean {
  return browserDevRuntime() !== null;
}

/** Adopt the active native configuration at startup before constructing local service clients. */
export function setRuntimePorts(next: RuntimePorts): RuntimePorts {
  active = Object.freeze({ ...next });
  configured = active;
  return active;
}

/** Update the next-launch port configuration without changing the running process's active ports. */
export function setConfiguredRuntimePorts(next: RuntimePorts): RuntimePorts {
  configured = Object.freeze({ ...next });
  return configured;
}
