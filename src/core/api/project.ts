/**
 * Owns the project document-list handle a plugin sees.
 *
 * A Project is the document list: `list` returns Document summaries and a
 * Document handle addresses one file for reads, writes, assets, and revisions.
 * JSON and PEZ files are import
 * containers, and PEZ is the export container.
 *
 * Every method probes the local service on demand and returns the shared result
 * envelope. Creating a chart, opening one into the editor, and saving a
 * document stay editor operations; this handle exposes the document collection.
 *
 * Minimal usage:
 * ```js
 * const listed = await redux.project.list({ limit: 5 });
 * if (listed.ok) {
 *   const document = redux.project.document(listed.value.documents[0].id);
 *   const read = await document.get();
 * }
 * ```
 */
import { t } from "../../i18n/index.ts";
import type {
  DocumentScope,
  DocumentSummary as StoredDocumentSummary,
  DocumentRevisionSummary,
  ProjectDocumentStore,
} from "../global/documentStore/client.ts";
import { localService } from "../global/documentStore/service.ts";
import { emitDocumentAssetMutation } from "./documentAssetEvents.ts";
import { apiCallAsync, unavailableResult } from "./support.ts";
import type { ApiResult } from "./contract.ts";

export type { DocumentRevisionPage } from "../global/documentStore/client.ts";

/** A stored Document summary without the retired archive flag. */
export type DocumentSummary = StoredDocumentSummary;

/** Remove the retired archive field from one legacy storage row at the public seam. */
function publicDocumentSummary(summary: StoredDocumentSummary): DocumentSummary {
  return summary;
}

/** Run one project operation against the connected local service. */
async function projectCall<T>(
  run: (project: ProjectDocumentStore) => T | Promise<T>,
): Promise<ApiResult<T>> {
  const service = await localService();
  if (!service) {
    return unavailableResult<T>(t("system.project.notRunning"));
  }
  return apiCallAsync(async () => run(service.project));
}

/**
 * Drain one paged document collection into a stable, id-deduplicated array.
 *
 * The catalog can change between pages; duplicate ids are dropped, and a
 * shrinking total ends the walk. `revisionsAll` supplies the server's snapshot
 * token to every later page, so this helper is reserved for collections that
 * have no token contract.
 */
export async function collectDocumentPages<T>(
  getPage: (
    offset: number,
    limit: number,
  ) => Promise<{ readonly items: readonly T[]; readonly total: number }>,
  identify: (item: T) => string,
  pageSize: number,
): Promise<readonly T[]> {
  const limit = Math.max(1, Math.min(pageSize, 500));
  const items: T[] = [];
  const seen = new Set<string>();
  let offset = 0;
  for (let page = 0; page < 10_000; page += 1) {
    const result = await getPage(offset, limit);
    if (result.items.length === 0) {
      break;
    }
    for (const item of result.items) {
      const key = identify(item);
      if (!seen.has(key)) {
        seen.add(key);
        items.push(item);
      }
    }
    offset += result.items.length;
    if (offset >= result.total) {
      break;
    }
  }
  return Object.freeze(items);
}

/** One Document handle; every method omits the document id. */
export interface ProjectDocumentHandle {
  readonly id: string;
  get(
    options?: Parameters<ProjectDocumentStore["get"]>[1],
  ): Promise<ApiResult<Awaited<ReturnType<ProjectDocumentStore["get"]>>>>;
  update(
    patch: Parameters<ProjectDocumentStore["update"]>[1],
    options?: Parameters<ProjectDocumentStore["update"]>[2],
  ): Promise<ApiResult<Awaited<ReturnType<ProjectDocumentStore["update"]>>>>;
  remove(
    options?: Parameters<ProjectDocumentStore["remove"]>[1],
  ): Promise<ApiResult<Awaited<ReturnType<ProjectDocumentStore["remove"]>>>>;
  duplicate(
    name: Parameters<ProjectDocumentStore["duplicate"]>[1],
    options?: Parameters<ProjectDocumentStore["duplicate"]>[2],
  ): Promise<ApiResult<Awaited<ReturnType<ProjectDocumentStore["duplicate"]>>>>;
  assets(
    options?: Parameters<ProjectDocumentStore["assets"]>[1],
  ): Promise<ApiResult<Awaited<ReturnType<ProjectDocumentStore["assets"]>>>>;
  asset(
    name: Parameters<ProjectDocumentStore["asset"]>[1],
    options?: Parameters<ProjectDocumentStore["asset"]>[2],
  ): Promise<ApiResult<Awaited<ReturnType<ProjectDocumentStore["asset"]>>>>;
  addAsset(
    name: Parameters<ProjectDocumentStore["addAsset"]>[1],
    bytes: Parameters<ProjectDocumentStore["addAsset"]>[2],
    options?: Parameters<ProjectDocumentStore["addAsset"]>[3],
  ): Promise<ApiResult<Awaited<ReturnType<ProjectDocumentStore["addAsset"]>>>>;
  removeAsset(
    name: Parameters<ProjectDocumentStore["removeAsset"]>[1],
    options?: Parameters<ProjectDocumentStore["removeAsset"]>[2],
  ): Promise<ApiResult<Awaited<ReturnType<ProjectDocumentStore["removeAsset"]>>>>;
  revisions(
    query?: Parameters<ProjectDocumentStore["revisions"]>[1],
    options?: Parameters<ProjectDocumentStore["revisions"]>[2],
  ): Promise<ApiResult<Awaited<ReturnType<ProjectDocumentStore["revisions"]>>>>;
  revisionsAll(
    query?: Omit<
      NonNullable<Parameters<ProjectDocumentStore["revisions"]>[1]>,
      "limit" | "offset" | "snapshotToken"
    >,
    options?: Parameters<ProjectDocumentStore["revisions"]>[2],
  ): Promise<
    ApiResult<{
      readonly revisions: readonly DocumentRevisionSummary[];
      total: number;
      readonly snapshotToken: string;
    }>
  >;
  createRevision(
    input: Parameters<ProjectDocumentStore["createRevision"]>[1],
    options?: Parameters<ProjectDocumentStore["createRevision"]>[2],
  ): Promise<ApiResult<Awaited<ReturnType<ProjectDocumentStore["createRevision"]>>>>;
  revision(
    revisionId: Parameters<ProjectDocumentStore["revision"]>[0],
    options?: Parameters<ProjectDocumentStore["revision"]>[1],
  ): Promise<ApiResult<Awaited<ReturnType<ProjectDocumentStore["revision"]>>>>;
  removeRevision(
    revisionId: Parameters<ProjectDocumentStore["removeRevision"]>[0],
    options?: Parameters<ProjectDocumentStore["removeRevision"]>[1],
  ): Promise<ApiResult<Awaited<ReturnType<ProjectDocumentStore["removeRevision"]>>>>;
}

/** Build a lazy Document handle whose operations always target `id`. */
export function projectDocument(id: string): ProjectDocumentHandle {
  if (typeof id !== "string" || !id.trim()) {
    throw new RangeError("Document handle requires a non-empty document id");
  }
  const call = <T>(run: (project: DocumentScope) => T | Promise<T>): Promise<ApiResult<T>> =>
    projectCall((service) => run(service.scope(id)));
  const handle: ProjectDocumentHandle = {
    id,
    get: (options) => call((project) => project.get(options)),
    update: (patch, options) => call((project) => project.update(patch, options)),
    remove: (options) => call((project) => project.remove(options)),
    duplicate: (name, options) => call((project) => project.duplicate(name, options)),
    assets: (options) => call((project) => project.assets(options)),
    asset: (name, options) => call((project) => project.asset(name, options)),
    addAsset: async (name, bytes, options) => {
      const result = await call((project) => project.addAsset(name, bytes, options));
      if (result.ok) {
        const rawPayload: unknown = bytes;
        const rawBytes =
          rawPayload instanceof Uint8Array
            ? rawPayload
            : rawPayload instanceof ArrayBuffer
              ? new Uint8Array(rawPayload)
              : ArrayBuffer.isView(rawPayload)
                ? new Uint8Array(rawPayload.buffer, rawPayload.byteOffset, rawPayload.byteLength)
                : undefined;
        const contentType =
          options &&
          typeof options === "object" &&
          "contentType" in options &&
          typeof (options as { contentType?: unknown }).contentType === "string"
            ? (options as { contentType: string }).contentType
            : undefined;
        emitDocumentAssetMutation({
          projectId: id,
          action: "add",
          name,
          ...(rawBytes ? { bytes: rawBytes } : {}),
          ...(contentType ? { contentType } : {}),
        });
      }
      return result;
    },
    removeAsset: async (name, options) => {
      const result = await call((project) => project.removeAsset(name, options));
      if (result.ok) {
        emitDocumentAssetMutation({
          projectId: id,
          action: "remove",
          name,
        });
      }
      return result;
    },
    revisions: (query, options) => call((project) => project.revisions(query, options)),
    revisionsAll: (query, options) =>
      call(async (project) => {
        let snapshotToken: string | undefined;
        const revisions = await collectDocumentPages(
          async (offset, limit) => {
            const page = await project.revisions(
              {
                ...query,
                offset,
                limit,
                ...(snapshotToken === undefined ? {} : { snapshotToken }),
              },
              options,
            );
            snapshotToken ??= page.snapshotToken;
            return { items: page.revisions, total: page.total };
          },
          (revision) => revision.id,
          200,
        );
        return {
          revisions,
          total: revisions.length,
          snapshotToken: snapshotToken ?? "",
        };
      }),
    createRevision: (input, options) => call((project) => project.createRevision(input, options)),
    revision: (revisionId, options) => call((project) => project.revision(revisionId, options)),
    removeRevision: (revisionId, options) =>
      call((project) => project.removeRevision(revisionId, options)),
  };
  return Object.freeze(handle);
}

/** The Project document list exposed to plugins. */
export const project = Object.freeze({
  /** List Document summaries, paged and filtered by the supplied query. */
  list: async (...args: Parameters<ProjectDocumentStore["list"]>) => {
    const result = await projectCall((project) => project.list(...args));
    if (!result.ok) {
      return result;
    }
    return {
      ok: true as const,
      value: {
        documents: result.value.projects.map(publicDocumentSummary),
        total: result.value.total,
      },
    };
  },
  /** Create a Document from a chart value. */
  create: (...args: Parameters<ProjectDocumentStore["create"]>) =>
    projectCall((project) => project.create(...args)),
  /** Create a Document from already serialized chart text. */
  createRaw: (...args: Parameters<ProjectDocumentStore["createRaw"]>) =>
    projectCall((project) => project.createRaw(...args)),
  /** Bind one Document id without exposing a project scope. */
  document(id: string): ProjectDocumentHandle {
    return projectDocument(id);
  },
});

export type ProjectHandle = typeof project;

export type {
  DocumentAssetSummary,
  DocumentBackupCompactReport,
  DocumentBackupPolicy,
  DocumentBackupStatus,
  DocumentBackupSummary,
  DocumentBackupVerifyReport,
  DocumentRecord,
  DocumentRevision,
  DocumentRevisionSummary,
  ListQuery,
  LocalDocumentError as DocumentError,
  ProjectPatch as DocumentPatch,
  RequestOptions,
} from "../global/documentStore/client.ts";
