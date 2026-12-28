/**
 * Holds a post-update launch request until the Help surface registers its
 * modal opener. The update store starts before the lazily loaded shell does.
 */
import type { UpdateApplied } from "./updateStore.ts";

type Opener = (updated: UpdateApplied) => void;
let launch: Opener | null = null;
let pending: UpdateApplied | null = null;

/** Register the post-update surface opener; returns its disposer. */
export function bindPostUpdateLauncher(opener: Opener): () => void {
  launch = opener;
  if (pending) {
    const updated = pending;
    pending = null;
    opener(updated);
  }
  return () => {
    if (launch === opener) {
      launch = null;
    }
  };
}

/** Ask the shell to present the post-update introduction or brief notice. */
export function requestPostUpdateIntro(updated: UpdateApplied): void {
  if (launch) {
    launch(updated);
    return;
  }
  pending = updated;
}
