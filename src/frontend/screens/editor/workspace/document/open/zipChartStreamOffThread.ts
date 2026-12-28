/**
 * Connects the archive chart worker to ChartDocument so compressed chart JSON
 * never crosses the UI thread as a large byte buffer.
 */
import { ChartDocument } from "../../../../../../core/global/chart/streaming/chartDocument.ts";
import type { ChartWorkerResponse } from "../../../../../../core/global/chart/streaming/chartStreamWorkerProtocol.ts";
import {
  PAGED_DOCUMENT_MAX_BYTES,
  PAGED_DOCUMENT_MAX_LINES,
  type ChartHeader,
  type ChartIndex,
} from "../../../../../../core/global/chart/streaming/chartStreamTypes.ts";
import { readZip } from "../../../../../../core/utils/zip.ts";
import type { ArchiveReader } from "../../../../../../core/global/document/pez.ts";
import { openChartDocumentFromBytes } from "./chartStreamOffThread.ts";
import type { ChartLineRevisionSeed } from "../../../../../../core/global/chart/chartRevisionSeed.ts";
import { ChartLineWorkerProvider } from "./chartLineWorkerProvider.ts";

type ArchiveLimits = Omit<
  Parameters<ArchiveReader>[1],
  "onProgress" | "onEntryName" | "entryFilter"
>;

/** Open one archive entry through the fused archive/index worker. */
export async function openChartDocumentFromArchive(
  source: ArrayBuffer,
  limits: ArchiveLimits,
  name: string,
): Promise<{ chartDocument: ChartDocument; dispose(): void }> {
  if (typeof Worker === "undefined") {
    const files = await readZip(source, { ...limits, only: [name] });
    const bytes = files.get(name);
    if (!bytes) {
      throw new Error(`Chart entry is missing: ${name}`);
    }
    return openChartDocumentFromBytes(bytes, name);
  }
  let worker: Worker;
  try {
    worker = new Worker(new URL("./zipChartStreamWorker.ts", import.meta.url), {
      type: "module",
    });
  } catch {
    const files = await readZip(source, { ...limits, only: [name] });
    const bytes = files.get(name);
    if (!bytes) {
      throw new Error(`Chart entry is missing: ${name}`);
    }
    return openChartDocumentFromBytes(bytes, name);
  }
  const sessionId = 0;
  let header: ChartHeader | null = null;
  let index: ChartIndex | null = null;
  let provider: ChartLineWorkerProvider | null = null;
  let document: ChartDocument | null = null;
  let fingerprintsDone = false;
  const pendingSeeds: Array<{
    start: number;
    seeds: readonly ChartLineRevisionSeed[];
  }> = [];
  let settleOpen: { resolve(): void; reject(error: unknown): void } | null = null;
  const opened = new Promise<void>((resolve, reject) => {
    settleOpen = { resolve, reject };
  });
  worker.onmessage = (event: MessageEvent<ChartWorkerResponse>) => {
    const message = event.data;
    if (message.kind === "header") {
      header = message.header;
    } else if (message.kind === "index") {
      index = message.index;
    } else if (message.kind === "fingerprints") {
      if (document) {
        message.seeds.forEach((seed, offset) =>
          document?.applyFingerprintSeed(message.start + offset, seed),
        );
      } else {
        pendingSeeds.push({ start: message.start, seeds: message.seeds });
      }
    } else if (message.kind === "fingerprints-done") {
      fingerprintsDone = true;
      document?.completeFingerprintHydration();
    } else if (message.kind === "fingerprint-lines") {
      // The archive worker hashes its own slices; raw fingerprint handoff is
      // exclusive to the plain chart stream adapter.
    } else if (message.kind === "line") {
      provider?.accept(message);
    } else {
      const error = new Error(message.message);
      provider?.fail(error);
      settleOpen?.reject(error);
      settleOpen = null;
    }
    if (header && index && !provider) {
      provider = new ChartLineWorkerProvider(worker, sessionId, index.lines.length, {
        closedMessage: "Chart archive stream is closed",
        abortedMessage: "Chart archive stream aborted",
      });
      settleOpen?.resolve();
      settleOpen = null;
    }
  };
  worker.onerror = (event) => {
    const error = event.error instanceof Error ? event.error : new Error(String(event.message));
    provider?.fail(error);
    settleOpen?.reject(error);
    settleOpen = null;
  };
  const requestSource = source.slice(0);
  worker.postMessage({ id: sessionId, kind: "open", buffer: requestSource, name, limits }, [
    requestSource,
  ]);
  try {
    await opened;
  } catch (error) {
    worker.terminate();
    throw error;
  }
  if (!header || !index || !provider) {
    worker.terminate();
    throw new Error(`Chart archive stream did not produce a header for ${name}`);
  }
  document = new ChartDocument({
    header,
    index,
    provider,
    maxCachedLines: PAGED_DOCUMENT_MAX_LINES,
    maxCachedBytes: PAGED_DOCUMENT_MAX_BYTES,
  });
  for (const batch of pendingSeeds) {
    batch.seeds.forEach((seed, offset) =>
      document?.applyFingerprintSeed(batch.start + offset, seed),
    );
  }
  if (fingerprintsDone) {
    document.completeFingerprintHydration();
  }
  const openedDocument = document;
  let fingerprintsRequested = false;
  // Archive charts also start the digest pass once the document is installed.
  // The load waits for it before the first frame, so the editor opens writable.
  openedDocument.startFingerprintHydration = () => {
    if (fingerprintsRequested) {
      return;
    }
    fingerprintsRequested = true;
    worker.postMessage({ id: sessionId, kind: "fingerprints" });
  };
  const dispose = () => {
    provider?.close();
    worker.postMessage({ id: sessionId, kind: "close" });
    worker.terminate();
  };
  openedDocument.dispose = dispose;
  return { chartDocument: openedDocument, dispose };
}
