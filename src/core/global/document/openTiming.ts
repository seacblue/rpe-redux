/**
 * Optional timing probe for document-open stages.
 *
 * The browser benchmark installs the global callback; production leaves it
 * absent, so the report is a no-op and callers retain their normal open path.
 */

/** Report one open-stage duration in milliseconds to the optional benchmark probe. */
export function reportOpenTiming(stage: string, durationMs: number): void {
  const probe = (
    globalThis as typeof globalThis & {
      __reduxDocumentLoadTimingProbe?: (sample: { stage: string; durationMs: number }) => void;
    }
  ).__reduxDocumentLoadTimingProbe;
  probe?.({ stage, durationMs });
}
