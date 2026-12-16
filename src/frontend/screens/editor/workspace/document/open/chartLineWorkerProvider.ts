/**
 * Chart-line worker provider shared by plain and archive stream adapters.
 *
 * One worker request represents one line index; concurrent readers share the
 * pending promise, `accept` resolves it from a line frame, and `fail` rejects
 * every outstanding read before new requests are refused.
 */
import type { ChartWorkerResponse } from "../../../../../../core/global/chart/streaming/chartStreamWorkerProtocol.ts";
import type {
  ChartLineProvider,
  ChartLineRead,
} from "../../../../../../core/global/chart/streaming/chartStreamTypes.ts";

/** Surface-specific diagnostics for a closed or aborted worker stream. */
export interface ChartLineWorkerProviderOptions {
  readonly closedMessage: string;
  readonly abortedMessage: string;
}

interface PendingLine {
  readonly promise: Promise<string | ChartLineRead | undefined>;
  resolve(value: string | ChartLineRead | undefined): void;
  reject(error: unknown): void;
}

/** Provider that asks one chart worker for raw lines on demand. */
export class ChartLineWorkerProvider implements ChartLineProvider {
  readonly lineCount: number;
  private readonly worker: Worker;
  private readonly sessionId: number;
  private readonly options: ChartLineWorkerProviderOptions;
  private readonly pending = new Map<number, PendingLine>();
  private closed = false;

  /** Bind the provider to one worker session and its caller-facing messages. */
  constructor(
    worker: Worker,
    sessionId: number,
    lineCount: number,
    options: ChartLineWorkerProviderOptions,
  ) {
    this.worker = worker;
    this.sessionId = sessionId;
    this.lineCount = lineCount;
    this.options = options;
  }

  /** Read one raw line, sharing an in-flight request for the same index. */
  readLine(index: number, signal?: AbortSignal): Promise<string | ChartLineRead | undefined> {
    if (this.closed) {
      return Promise.reject(new Error(this.options.closedMessage));
    }
    const existing = this.pending.get(index);
    if (existing) {
      return existing.promise;
    }
    let resolveLine!: (read: string | ChartLineRead | undefined) => void;
    let rejectLine!: (error: unknown) => void;
    const promise = new Promise<string | ChartLineRead | undefined>((resolve, reject) => {
      resolveLine = resolve;
      rejectLine = reject;
    });
    this.pending.set(index, {
      promise,
      resolve: resolveLine,
      reject: rejectLine,
    });
    if (signal?.aborted) {
      const pending = this.pending.get(index);
      this.pending.delete(index);
      pending?.reject(new DOMException(this.options.abortedMessage, "AbortError"));
      return promise;
    }
    this.worker.postMessage({ id: this.sessionId, kind: "line", index });
    return promise;
  }

  /** Resolve one pending read from a worker line response. */
  accept(message: Extract<ChartWorkerResponse, { kind: "line" }>): void {
    const pending = this.pending.get(message.index);
    if (!pending) {
      return;
    }
    this.pending.delete(message.index);
    pending.resolve(
      message.raw === null ? undefined : { raw: message.raw, valueDigests: message.valueDigests },
    );
  }

  /** Reject every outstanding read and refuse later line requests. */
  fail(error: unknown): void {
    this.closed = true;
    for (const pending of this.pending.values()) {
      pending.reject(error);
    }
    this.pending.clear();
  }

  /** Close the provider and reject in-flight reads with the closed diagnostic. */
  close(): void {
    this.fail(new Error(this.options.closedMessage));
  }
}
