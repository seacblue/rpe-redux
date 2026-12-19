/**
 * Broadcasts project-scoped document store asset mutations to mounted editor surfaces.
 *
 * `core/api/project.ts` talks directly to the local document service; this seam
 * lets the open editor refresh its in-memory asset cache and lets collaboration
 * rooms publish AI-initiated asset changes without coupling `core/api` to React
 * or room transport modules.
 */

/** One completed add or remove operation on a project document store's asset table. */
export interface DocumentAssetMutationEvent {
  readonly projectId: string;
  readonly action: "add" | "remove";
  readonly name: string;
  readonly bytes?: Uint8Array;
  readonly contentType?: string;
}

type DocumentAssetMutationListener = (event: DocumentAssetMutationEvent) => void;

const listeners = new Set<DocumentAssetMutationListener>();

/** Subscribe to document store asset mutations; returns an idempotent disposer. */
export function subscribeDocumentAssetMutations(
  listener: DocumentAssetMutationListener,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Publish one completed document store asset mutation without letting observers throw. */
export function emitDocumentAssetMutation(event: DocumentAssetMutationEvent): void {
  const frozen = Object.freeze({ ...event });
  for (const listener of [...listeners]) {
    try {
      listener(frozen);
    } catch (error) {
      console.error("[redux.project] asset mutation listener failed", error);
    }
  }
}
