/**
 * Synchronizes document store asset mutations into the open editor document cache and
 * active collaboration rooms.
 *
 * Keeps the matching logic host-independent so both the document runtime and
 * collaboration runtime can react to AI-initiated `project.document.addAsset` /
 * `project.document.removeAsset` writes without coupling `core/api` to React.
 */
import {
  subscribeDocumentAssetMutations,
  type DocumentAssetMutationEvent,
} from "../api/documentAssetEvents.ts";

/** Target hooks invoked when a document store asset mutation matches the open project. */
export interface DocumentAssetSyncTarget {
  /** Active project document store id of the currently open editor document. */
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
 * Apply one document store asset mutation event to `target` when its `projectId`
 * matches the currently open editor project. Returns true when handled.
 */
export function applyDocumentAssetMutation(
  event: DocumentAssetMutationEvent,
  target: DocumentAssetSyncTarget,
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

/** Subscribe `target` to project-scoped document store asset mutations until disposed. */
export function bindDocumentAssetSync(target: DocumentAssetSyncTarget): () => void {
  return subscribeDocumentAssetMutations((event) => {
    applyDocumentAssetMutation(event, target);
  });
}
