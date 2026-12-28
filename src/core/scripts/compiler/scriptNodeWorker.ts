/** Core script compiler module.
 * Node `worker_threads` entry point for isolated off-thread script execution.
 *
 * Mirrors `scriptWorker.ts` for Node-hosted tests and headless automation so
 * timeouts and `AbortSignal` cancellations can terminate CPU-bound scripts
 * preemptively outside the main event loop.
 */

import {
  runTypedProgramSnapshot,
  type ChartExecutionSnapshot,
  type RuntimePlanResult,
} from "./runtime.ts";

interface NodeParentPort {
  on(
    event: "message",
    listener: (payload: { readonly id: number; readonly snapshot: ChartExecutionSnapshot }) => void,
  ): void;
  postMessage(message: { readonly id: number; readonly result: RuntimePlanResult }): void;
}

const NODE_WORKER_THREADS = ["node", "worker_threads"].join(":");

const mod = (await import(/* @vite-ignore */ NODE_WORKER_THREADS)) as {
  parentPort?: NodeParentPort | null;
};
const port = mod.parentPort;
if (port) {
  port.on("message", ({ id, snapshot }) => {
    const result = runTypedProgramSnapshot(snapshot);
    port.postMessage({ id, result });
  });
}
