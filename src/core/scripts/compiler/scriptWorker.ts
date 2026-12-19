/** Core script compiler module.
 * Browser / WebView2 Web Worker entry point for detached script execution.
 *
 * Receives one structured-cloneable `ChartExecutionSnapshot`, runs the typed IR
 * off the main UI thread via `runTypedProgramSnapshot`, and posts the resulting
 * `RuntimePlanResult` back to the host. Terminating the worker immediately
 * preempts long-running scripts without leaking partial chart edits.
 */

import {
  runTypedProgramSnapshot,
  type ChartExecutionSnapshot,
  type RuntimePlanResult,
} from "./runtime.ts";

/** Request envelope accepted by the browser script worker. */
export interface ScriptWorkerRequest {
  readonly id: number;
  readonly snapshot: ChartExecutionSnapshot;
}

/** Response envelope emitted by the browser script worker. */
export interface ScriptWorkerResponse {
  readonly id: number;
  readonly result: RuntimePlanResult;
}

const workerScope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<ScriptWorkerRequest>) => void) | null;
  postMessage(message: ScriptWorkerResponse): void;
};

workerScope.onmessage = (event: MessageEvent<ScriptWorkerRequest>): void => {
  const { id, snapshot } = event.data;
  const result = runTypedProgramSnapshot(snapshot);
  workerScope.postMessage({ id, result });
};
