/**
 * Owns the chart library handle a plugin sees.
 *
 * A project is one stored chart: `create` writes a new one into the library,
 * `list` returns the summaries the home page draws as cards, and one project's
 * reads and writes live on the handle returned by `scope(id)` or `current`.
 * The library is the editor's source of truth; JSON and PEZ files are import
 * containers, and PEZ is the export container.
 *
 * Every method probes the local service on demand and returns the shared result
 * envelope. Creating a chart, opening one into the editor, and saving a
 * document stay editor operations; this handle only reads and writes the
 * library.
 *
 * Minimal usage:
 * ```js
 * const listed = await redux.library.list({ limit: 5 });
 * if (listed.ok) {
 *   const project = redux.library.scope(listed.value.projects[0].id);
 *   const read = await project.get();
 * }
 * ```
 */
import { t } from "../../i18n/index.ts";
import { editorProjectId } from "../edit/state/publishedValues.ts";
import type {
  LibraryProjectScope,
  LibraryRevisionSummary,
  LocalLibrary,
} from "../global/library/client.ts";
import { localService, localServiceStatus } from "../global/library/service.ts";
import { emitLibraryAssetMutation } from "./libraryAssetEvents.ts";
import { apiCallAsync, availabilityFor, unavailableResult } from "./support.ts";
import type { ApiAvailability, ApiResult } from "./contract.ts";

export type { LibraryRevisionPage } from "../global/library/client.ts";

/** Run one library operation against the connected local service. */
async function libraryCall<T>(
  run: (library: LocalLibrary) => T | Promise<T>,
): Promise<ApiResult<T>> {
  const service = await localService();
  if (!service) {
    return unavailableResult<T>(t("system.library.notRunning"));
  }
  return apiCallAsync(async () => run(service.library));
}

/**
 * Drain one paged library collection into a stable, id-deduplicated array.
 *
 * The catalog can change between pages; duplicate ids are dropped, and a
 * shrinking total ends the walk. `revisionsAll` supplies the server's snapshot
 * token to every later page, so this helper is reserved for collections that
 * have no token contract.
 */
export async function collectLibraryPages<T>(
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

/** One project's library handle; every method omits the project id. */
export interface LibraryProjectHandle {
  readonly id: string;
  get(
    options?: Parameters<LocalLibrary["get"]>[1],
  ): Promise<ApiResult<Awaited<ReturnType<LocalLibrary["get"]>>>>;
  update(
    patch: Parameters<LocalLibrary["update"]>[1],
    options?: Parameters<LocalLibrary["update"]>[2],
  ): Promise<ApiResult<Awaited<ReturnType<LocalLibrary["update"]>>>>;
  remove(
    options?: Parameters<LocalLibrary["remove"]>[1],
  ): Promise<ApiResult<Awaited<ReturnType<LocalLibrary["remove"]>>>>;
  duplicate(
    name: Parameters<LocalLibrary["duplicate"]>[1],
    options?: Parameters<LocalLibrary["duplicate"]>[2],
  ): Promise<ApiResult<Awaited<ReturnType<LocalLibrary["duplicate"]>>>>;
  assets(
    options?: Parameters<LocalLibrary["assets"]>[1],
  ): Promise<ApiResult<Awaited<ReturnType<LocalLibrary["assets"]>>>>;
  asset(
    name: Parameters<LocalLibrary["asset"]>[1],
    options?: Parameters<LocalLibrary["asset"]>[2],
  ): Promise<ApiResult<Awaited<ReturnType<LocalLibrary["asset"]>>>>;
  addAsset(
    name: Parameters<LocalLibrary["addAsset"]>[1],
    bytes: Parameters<LocalLibrary["addAsset"]>[2],
    options?: Parameters<LocalLibrary["addAsset"]>[3],
  ): Promise<ApiResult<Awaited<ReturnType<LocalLibrary["addAsset"]>>>>;
  removeAsset(
    name: Parameters<LocalLibrary["removeAsset"]>[1],
    options?: Parameters<LocalLibrary["removeAsset"]>[2],
  ): Promise<ApiResult<Awaited<ReturnType<LocalLibrary["removeAsset"]>>>>;
  revisions(
    query?: Parameters<LocalLibrary["revisions"]>[1],
    options?: Parameters<LocalLibrary["revisions"]>[2],
  ): Promise<ApiResult<Awaited<ReturnType<LocalLibrary["revisions"]>>>>;
  revisionsAll(
    query?: Omit<
      NonNullable<Parameters<LocalLibrary["revisions"]>[1]>,
      "limit" | "offset" | "snapshotToken"
    >,
    options?: Parameters<LocalLibrary["revisions"]>[2],
  ): Promise<
    ApiResult<{
      readonly revisions: readonly LibraryRevisionSummary[];
      total: number;
      readonly snapshotToken: string;
    }>
  >;
  createRevision(
    input: Parameters<LocalLibrary["createRevision"]>[1],
    options?: Parameters<LocalLibrary["createRevision"]>[2],
  ): Promise<ApiResult<Awaited<ReturnType<LocalLibrary["createRevision"]>>>>;
  revision(
    revisionId: Parameters<LocalLibrary["revision"]>[0],
    options?: Parameters<LocalLibrary["revision"]>[1],
  ): Promise<ApiResult<Awaited<ReturnType<LocalLibrary["revision"]>>>>;
  removeRevision(
    revisionId: Parameters<LocalLibrary["removeRevision"]>[0],
    options?: Parameters<LocalLibrary["removeRevision"]>[1],
  ): Promise<ApiResult<Awaited<ReturnType<LocalLibrary["removeRevision"]>>>>;
}

/** Build a lazy handle whose operations always target `id`. */
export function libraryProject(id: string): LibraryProjectHandle {
  if (typeof id !== "string" || !id.trim()) {
    throw new RangeError("Library project scope requires a non-empty project id");
  }
  const call = <T>(run: (project: LibraryProjectScope) => T | Promise<T>): Promise<ApiResult<T>> =>
    libraryCall((service) => run(service.scope(id)));
  const handle: LibraryProjectHandle = {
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
        emitLibraryAssetMutation({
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
        emitLibraryAssetMutation({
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
        const revisions = await collectLibraryPages(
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

/** Stored chart projects and their assets exposed to plugins. */
export const library = Object.freeze({
  /** Report whether the local library service is reachable. */
  availability(): ApiAvailability {
    if (localServiceStatus() === "unknown") {
      void localService();
    }
    return availabilityFor(localServiceStatus() === "available", t("system.library.notRunning"));
  },
  /** List project summaries, paged and filtered by the supplied query. */
  list: (...args: Parameters<LocalLibrary["list"]>) =>
    libraryCall((library) => library.list(...args)),
  /** Create a project from a chart value. */
  create: (...args: Parameters<LocalLibrary["create"]>) =>
    libraryCall((library) => library.create(...args)),
  /** Create a project from already serialized chart text. */
  createRaw: (...args: Parameters<LocalLibrary["createRaw"]>) =>
    libraryCall((library) => library.createRaw(...args)),
  /**
   * Bind one project id and return a handle whose methods no longer take an id.
   *
   * The scope resolves the service lazily on every call, like the root handle.
   */
  scope(id: string): LibraryProjectHandle {
    return libraryProject(id);
  },
  /** Handle bound to the library project behind the open document. */
  get current(): LibraryProjectHandle {
    return libraryProject(editorProjectId.get());
  },
});

export type LibraryHandle = typeof library;

export type {
  LibraryAssetSummary,
  LibraryBackupCompactReport,
  LibraryBackupPolicy,
  LibraryBackupStatus,
  LibraryBackupSummary,
  LibraryBackupVerifyReport,
  LibraryProject,
  LibraryProjectSummary,
  LibraryRevision,
  LibraryRevisionSummary,
  ListQuery,
  LocalLibraryError,
  ProjectPatch,
  RequestOptions,
} from "../global/library/client.ts";
