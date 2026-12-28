/**
 * Shared history-index navigation rules for batch-edit and event-clone forms.
 *
 * Both forms treat the current draft as a synthetic final history entry and
 * restore it when navigating back to that position; earlier entries remain
 * owned by the panel's history store.
 */

/** Callbacks needed to load one history position from either form. */
export interface LoadHistoryOptions<T> {
  readonly index: number;
  readonly currentIndex: number;
  readonly readCurrent: () => T;
  readonly applyCurrent: (value: T) => void;
  readonly selectStoredEntry: (index: number) => void;
}

/**
 * Load a stored history entry or restore the current draft at `currentIndex`.
 *
 * Out-of-range indexes are ignored. Selecting the current position re-applies
 * the latest draft value and clears stored-entry selection; selecting an earlier
 * entry delegates both the selection state and the panel history read.
 */
export function loadHistoryIndex<T>(options: LoadHistoryOptions<T>): void {
  if (options.index < 0 || options.index > options.currentIndex) {
    return;
  }
  if (options.index === options.currentIndex) {
    options.applyCurrent(options.readCurrent());
    return;
  }
  options.selectStoredEntry(options.index);
}
