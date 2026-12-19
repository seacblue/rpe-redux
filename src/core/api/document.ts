/**
 * Owns the document lifecycle facade shared by Extensions and smoke clients.
 *
 * The shared facade forwards an explicit export path so development,
 * automation, and the internal document API can choose a target. The Extension
 * capability gate drops that path before a package call reaches this facade.
 * Replacement policy is explicit, and unsaved data is reported as a structured
 * result. Whole-chart reads live on `chart.read(collection)`; this handle owns
 * lifecycle state only.
 */
import { getDocumentApi } from "../edit/document/api.ts";
import { chart as chartApi, type ChartHandle } from "./chart.ts";
import { transaction as transactionApi, type TransactionHandle } from "./transaction.ts";
import { unavailableResult } from "./support.ts";
import type { ApiResult } from "./contract.ts";
import type {
  CreateDocumentOptions,
  DocumentActionOptions,
  DocumentApi,
  DocumentState,
  OpenBytesOptions,
  SaveDocumentOptions,
} from "../edit/document/api.ts";

/** A live handle for the currently mounted document and its chart operations. */
export interface DocumentHandle {
  /** Read the current document state asynchronously across every public boundary. */
  state(): Promise<ApiResult<DocumentState>>;
  /** Read the chart attached to this document. */
  readonly chart: ChartHandle;
  /** Apply transactions to the chart attached to this document. */
  readonly transaction: TransactionHandle;
  /** Save this document through the host document flow. */
  save(options?: SaveDocumentOptions): Promise<ApiResult<DocumentHandle>>;
  /** Close this document after applying the replacement policy. */
  close(options?: DocumentActionOptions): Promise<ApiResult<DocumentHandle>>;
}

/** Backward-compatible name for the live document handle. */
export type DocumentSnapshot = DocumentHandle;

/** The connected document runtime, or null before the editor mounts. */
function api(): DocumentApi | null {
  return getDocumentApi();
}

/** A structured unavailable result for a document call made before mount. */
function unavailable<T>(): Promise<ApiResult<T>> {
  return Promise.resolve(unavailableResult<T>("No editor document runtime connected"));
}

/** Build a live handle without copying the chart into a lifecycle result. */
function documentHandle(): DocumentHandle {
  return Object.freeze({
    state: () => document.state(),
    chart: chartApi,
    transaction: transactionApi,
    save: (options: SaveDocumentOptions = {}) => document.save(options),
    close: (options: DocumentActionOptions = {}) => document.close(options),
  });
}

/** Convert an internal lifecycle result into the live document handle. */
function toHandle(
  result: Promise<ApiResult<{ readonly state: DocumentState }>>,
): Promise<ApiResult<DocumentHandle>> {
  return result.then((outcome) => (outcome.ok ? { ok: true, value: documentHandle() } : outcome));
}

/** Document lifecycle operations exposed to extensions and automation. */
export const document = Object.freeze({
  /** The current document descriptor, committed fingerprint, and dirty state. */
  state(): Promise<ApiResult<DocumentState>> {
    const runtime = api();
    return Promise.resolve(
      runtime
        ? { ok: true, value: runtime.state() }
        : unavailableResult<DocumentState>("No editor document runtime connected"),
    );
  },
  /** Create a document from a new or supplied chart. */
  create(options?: CreateDocumentOptions): Promise<ApiResult<DocumentHandle>> {
    return toHandle(api()?.create(options) ?? unavailable());
  },
  /** Open a chart from an explicit path. */
  openPath(path: string, options?: DocumentActionOptions): Promise<ApiResult<DocumentHandle>> {
    return toHandle(api()?.openPath(path, options) ?? unavailable());
  },
  /** Open a chart from supplied bytes. */
  openBytes(bytes: Uint8Array, options?: OpenBytesOptions): Promise<ApiResult<DocumentHandle>> {
    return toHandle(api()?.openBytes(bytes, options) ?? unavailable());
  },
  /**
   * Save through the host's user-visible flow or an explicit export target.
   *
   * `path` is forwarded for development, automation, and in-process host
   * clients. The Extension capability gate strips it before calling this
   * facade, so a package cannot select a filesystem target.
   */
  save(options: SaveDocumentOptions = {}): Promise<ApiResult<DocumentHandle>> {
    return toHandle(api()?.save(options) ?? unavailable());
  },
  /** Close the document after applying the replacement policy. */
  close(options?: DocumentActionOptions): Promise<ApiResult<DocumentHandle>> {
    return toHandle(api()?.close(options) ?? unavailable());
  },
});

export type {
  CreateDocumentOptions,
  DocumentActionOptions,
  DocumentFormat,
  DocumentReplacePolicy,
  DocumentState,
  DocumentStatus,
  OpenBytesOptions,
  SaveDocumentOptions,
} from "../edit/document/api.ts";
