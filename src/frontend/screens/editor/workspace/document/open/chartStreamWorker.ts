/**
 * Worker entry for chart streaming: scans one JSON source, builds the line
 * index off the UI thread, and serves raw line slices on demand. It never keeps
 * a parsed chart object graph.
 */
import {
  chartLineWorkerText,
  openChartLineWorkerSession,
  type ChartLineWorkerSession,
} from "../../../../../../core/global/chart/streaming/chartLineWorkerSession.ts";
import type {
  ChartWorkerRequest,
  ChartWorkerResponse,
} from "../../../../../../core/global/chart/streaming/chartStreamWorkerProtocol.ts";
import type { ChartLineRange } from "../../../../../../core/global/chart/streaming/chartStreamTypes.ts";
import { errorMessage } from "../../../../../../core/utils/errors.ts";

/** Worker scope typed for the stream request/response protocol. */
const workerScope = globalThis as typeof globalThis & {
  onmessage: ((event: MessageEvent<ChartWorkerRequest>) => void) | null;
  postMessage(message: ChartWorkerResponse): void;
  close(): void;
};

let session: ChartLineWorkerSession | null = null;
let pendingChunks: Uint8Array[] = [];
let pendingBytes = 0;
let fingerprintsStarted = false;
/** Resolves the fingerprint handoff after the host's pool drained one batch. */
let nextFingerprintBatch: (() => void) | null = null;
/** Match the native document host's chart ceiling. */
const MAX_STREAM_BYTES = 512 * 1024 * 1024;
/** Lines per fingerprint handoff; one dense line may fill a batch alone. */
const FINGERPRINT_BATCH_LINES = 8;
/** Raw source bytes per fingerprint handoff. */
const FINGERPRINT_BATCH_BYTES = 2 * 1024 * 1024;

/** Send one worker response. */
function reply(message: ChartWorkerResponse): void {
  workerScope.postMessage(message);
}

/** Open one source and publish its header and index. */
function openSource(request: Extract<ChartWorkerRequest, { kind: "open" }>): void {
  pendingChunks = [];
  pendingBytes = 0;
  fingerprintsStarted = false;
  nextFingerprintBatch = null;
  if (request.bytes) {
    pendingChunks.push(new Uint8Array(request.bytes));
    pendingBytes = request.bytes.byteLength;
  }
}

/**
 * Hand raw line sources to the fingerprint pool.
 *
 * The stream worker deliberately performs no hashing: a single dense line can
 * take long enough to stall every line request queued behind it. The host fans
 * these batches out across workers and applies the returned seeds.
 */
async function fingerprintSource(
  id: number,
  text: string,
  ranges: readonly ChartLineRange[],
): Promise<void> {
  let start = 0;
  while (start < ranges.length) {
    const raws: (string | null)[] = [];
    let bytes = 0;
    while (
      start + raws.length < ranges.length &&
      raws.length < FINGERPRINT_BATCH_LINES &&
      (raws.length === 0 || bytes < FINGERPRINT_BATCH_BYTES)
    ) {
      const range = ranges[start + raws.length];
      const raw = range ? text.slice(range.start, range.end) : null;
      raws.push(raw);
      bytes += raw?.length ?? 0;
    }
    reply({ id, kind: "fingerprint-lines", start, raws });
    start += raws.length;
    // One batch in flight bounds copied raw text and lets line reads overtake
    // the digest pass. The host acknowledges after every hash in the batch.
    await new Promise<void>((resolve) => {
      nextFingerprintBatch = resolve;
    });
  }
  reply({ id, kind: "fingerprints-done" });
}

/** Concatenate the received chunks and publish a lightweight index first. */
async function finishSource(
  request: Extract<ChartWorkerRequest, { kind: "finish" }>,
): Promise<void> {
  try {
    const bytes = new Uint8Array(pendingBytes);
    let offset = 0;
    for (const chunk of pendingChunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    pendingChunks = [];
    pendingBytes = 0;
    const text = new TextDecoder().decode(bytes);
    const opened = openChartLineWorkerSession(request.id, text);
    session = opened.session;
    reply({
      id: request.id,
      kind: "header",
      header: opened.header,
    });
    reply({ id: request.id, kind: "index", index: opened.index });
  } catch (error) {
    session = null;
    reply({
      id: request.id,
      kind: "error",
      message: errorMessage(error),
    });
  }
}

/** Start semantic fingerprint hydration after initial line requests are queued. */
function startFingerprintSource(id: number): void {
  if (fingerprintsStarted || !session || session.id !== id) {
    return;
  }
  fingerprintsStarted = true;
  void fingerprintSource(id, session.text, session.ranges);
}

/** Serve one raw line slice. */
function readLine(request: Extract<ChartWorkerRequest, { kind: "line" }>): void {
  const raw = chartLineWorkerText(session, request.id, request.index);
  reply({
    id: request.id,
    kind: "line",
    index: request.index,
    raw,
  });
}

workerScope.onmessage = (event) => {
  const request = event.data;
  if (request.kind === "open") {
    openSource(request);
    return;
  }
  if (request.kind === "append") {
    const chunk = new Uint8Array(request.chunk);
    if (pendingBytes + chunk.length > MAX_STREAM_BYTES) {
      pendingChunks = [];
      pendingBytes = 0;
      reply({ id: request.id, kind: "error", message: "chart_too_large" });
      return;
    }
    pendingChunks.push(chunk);
    pendingBytes += chunk.length;
    return;
  }
  if (request.kind === "finish") {
    void finishSource(request);
    return;
  }
  if (request.kind === "fingerprints") {
    startFingerprintSource(request.id);
    return;
  }
  if (request.kind === "fingerprint-next") {
    const resolve = nextFingerprintBatch;
    nextFingerprintBatch = null;
    resolve?.();
    return;
  }
  if (request.kind === "line") {
    readLine(request);
    return;
  }
  session = null;
  pendingChunks = [];
  pendingBytes = 0;
  workerScope.close();
};
