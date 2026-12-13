/**
 * Broadcasts project-scoped library asset mutations to mounted editor surfaces.
 *
 * `core/api/library.ts` talks directly to the local library service; this seam
 * lets the open editor refresh its in-memory asset cache and lets collaboration
 * rooms publish AI-initiated asset changes without coupling `core/api` to React
 * or room transport modules.
 */

/** One completed add or remove operation on a library project's asset table. */
export interface LibraryAssetMutationEvent {
  readonly projectId: string;
  readonly action: "add" | "remove";
  readonly name: string;
  readonly bytes?: Uint8Array;
  readonly contentType?: string;
}

type LibraryAssetMutationListener = (event: LibraryAssetMutationEvent) => void;

const listeners = new Set<LibraryAssetMutationListener>();

/** Subscribe to library asset mutations; returns an idempotent disposer. */
export function subscribeLibraryAssetMutations(listener: LibraryAssetMutationListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Publish one completed library asset mutation without letting observers throw. */
export function emitLibraryAssetMutation(event: LibraryAssetMutationEvent): void {
  const frozen = Object.freeze({ ...event });
  for (const listener of [...listeners]) {
    try {
      listener(frozen);
    } catch (error) {
      console.error("[redux.library] asset mutation listener failed", error);
    }
  }
}
