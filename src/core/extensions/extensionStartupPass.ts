/**
 * Coalesces one Extension startup lifecycle pass and exposes its active state.
 *
 * The loader has two entry points that share the same in-flight pass: the normal
 * startup scan and the explicit safe-mode exit. Keeping this small state machine
 * independent of Vite and the browser makes the re-entrancy contract observable
 * in a focused unit test.
 */

/** The lifecycle seam used by the Extension loader. */
export interface ExtensionStartupPassRunner {
  /** Whether a pass has started and has not reached its finalizer yet. */
  isActive(): boolean;
  /** The currently shared pass, or `null` after it has settled. */
  current(): Promise<void> | null;
  /** Start one pass, or return the existing pass for a re-entrant caller. */
  run(task: () => Promise<void>): Promise<void>;
}

/** Create an isolated in-flight pass runner for one host lifecycle. */
export function createExtensionStartupPassRunner(): ExtensionStartupPassRunner {
  let active = false;
  let inFlight: Promise<void> | null = null;

  return {
    isActive: () => active,
    current: () => inFlight,
    run(task) {
      if (inFlight || active) {
        return inFlight ?? Promise.resolve();
      }
      active = true;
      const pass = Promise.resolve().then(task);
      const tracked = pass.finally(() => {
        active = false;
        if (inFlight === tracked) {
          inFlight = null;
        }
      });
      inFlight = tracked;
      return tracked;
    },
  };
}
