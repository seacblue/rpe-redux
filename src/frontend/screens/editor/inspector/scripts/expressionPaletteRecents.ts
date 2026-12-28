/**
 * Persistent most-recently-used order for expression palette insertions.
 *
 * IDs are shared by the inline reference bar and the FX formula palette; an
 * entry that is unavailable in the current scope is simply skipped by the UI.
 */
import { useSyncExternalStore } from "react";

const STORAGE_KEY = "rpe-redux:script-expression-palette-recents:v1";
const RECENT_LIMIT = 8;
const EMPTY: readonly string[] = Object.freeze([]);
const listeners = new Set<() => void>();

let current: readonly string[] | null = null;

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function readStored(): readonly string[] {
  try {
    const raw = storage()?.getItem(STORAGE_KEY);
    if (!raw) {
      return EMPTY;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return EMPTY;
    }
    const unique = [
      ...new Set(parsed.filter((id): id is string => typeof id === "string" && id.length > 0)),
    ];
    return Object.freeze(unique.slice(0, RECENT_LIMIT));
  } catch {
    return EMPTY;
  }
}

function write(ids: readonly string[]): void {
  try {
    const target = storage();
    if (!target) {
      return;
    }
    if (ids.length === 0) {
      target.removeItem(STORAGE_KEY);
    } else {
      target.setItem(STORAGE_KEY, JSON.stringify(ids));
    }
  } catch {
    // Storage is optional UI memory; an unavailable quota never blocks insertion.
  }
}

function notify(): void {
  for (const listener of [...listeners]) {
    listener();
  }
}

/** Current recent IDs, newest first; the array identity is stable between writes. */
export function getRecentExpressionPaletteItems(): readonly string[] {
  if (current === null) {
    current = readStored();
  }
  return current;
}

/** Move one palette item to the front, deduplicate it, and notify every open palette. */
export function rememberExpressionPaletteItem(id: string): void {
  if (!id) {
    return;
  }
  const previous = getRecentExpressionPaletteItems();
  const next = Object.freeze(
    [id, ...previous.filter((entry) => entry !== id)].slice(0, RECENT_LIMIT),
  );
  if (next.length === previous.length && next.every((entry, index) => entry === previous[index])) {
    return;
  }
  current = next;
  write(next);
  notify();
}

/** Clear recent items and persisted state (used when resetting workspace UI memory). */
export function resetExpressionPaletteRecents(): void {
  current = EMPTY;
  write(EMPTY);
  notify();
}

/** Subscribe to recent-list changes for React consumers. */
export function subscribeExpressionPaletteRecents(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** React binding returning the shared recent IDs, newest first. */
export function useExpressionPaletteRecents(): readonly string[] {
  return useSyncExternalStore(
    subscribeExpressionPaletteRecents,
    getRecentExpressionPaletteItems,
    getRecentExpressionPaletteItems,
  );
}
