/**
 * Synchronizes library asset mutations into the open editor document cache and
 * active collaboration rooms.
 *
 * Keeps the matching logic host-independent so both the document runtime and
 * collaboration runtime can react to AI-initiated `library.addAsset` /
 * `library.removeAsset` writes without coupling `core/api` to React.
 */
import {
  subscribeLibraryAssetMutations,
  type LibraryAssetMutationEvent,
} from "../api/libraryAssetEvents.ts";

/** Target hooks invoked when a library asset mutation matches the open project. */
export interface LibraryAssetSyncTarget {
  /** Active library project id of the currently open editor document. */
  readonly activeProjectId: () => string;
  /** Update the open document's in-memory asset cache on add or replace. */
  readonly adoptAsset?: (
    name: string,
    bytes: Uint8Array,
    options?: { readonly markDirty?: boolean },
  ) => void;
  /** Remove an asset from the open document's in-memory cache. */
  readonly removeAsset?: (name: string, options?: { readonly markDirty?: boolean }) => void;
  /** Notify observers that the open document's asset table changed. */
  readonly bumpAssetRevision?: () => void;
  /** Publish an added/replaced asset into an active collaboration room. */
  readonly uploadRoomAsset?: (name: string, bytes: Uint8Array) => Promise<unknown> | void;
}

/**
 * Apply one library asset mutation event to `target` when its `projectId`
 * matches the currently open editor project. Returns true when handled.
 */
export function applyLibraryAssetMutation(
  event: LibraryAssetMutationEvent,
  target: LibraryAssetSyncTarget,
): boolean {
  const activeId = target.activeProjectId();
  if (!activeId || event.projectId !== activeId) {
    return false;
  }
  if (event.action === "add") {
    if (event.bytes) {
      target.adoptAsset?.(event.name, event.bytes, { markDirty: false });
      target.bumpAssetRevision?.();
      void target.uploadRoomAsset?.(event.name, event.bytes);
      return true;
    }
    target.bumpAssetRevision?.();
    return true;
  }
  target.removeAsset?.(event.name, { markDirty: false });
  target.bumpAssetRevision?.();
  return true;
}

/** Subscribe `target` to project-scoped library asset mutations until disposed. */
export function bindLibraryAssetSync(target: LibraryAssetSyncTarget): () => void {
  return subscribeLibraryAssetMutations((event) => {
    applyLibraryAssetMutation(event, target);
  });
}
