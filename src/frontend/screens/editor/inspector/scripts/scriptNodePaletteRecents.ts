/** Persist the most-recently-used visual script-node identities for the palette. */
import { useSyncExternalStore } from "react";

const STORAGE_KEY = "rpe-redux:script-node-palette-recents:v1";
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
    // Palette memory is optional; storage failures must never block insertion.
  }
}

function notify(): void {
  for (const listener of [...listeners]) {
    listener();
  }
}

/** Return recent node IDs in newest-first order. */
export function getRecentScriptNodePaletteItems(): readonly string[] {
  if (current === null) {
    current = readStored();
  }
  return current;
}

/** Move one node identity to the front of the recent list. */
export function rememberScriptNodePaletteItem(id: string): void {
  if (!id) {
    return;
  }
  const previous = getRecentScriptNodePaletteItems();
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

/** Clear the persisted palette history when workspace UI memory is reset. */
export function resetScriptNodePaletteRecents(): void {
  current = EMPTY;
  write(EMPTY);
  notify();
}

/** Subscribe to palette history changes for open React palettes. */
export function subscribeScriptNodePaletteRecents(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** React binding returning the persisted palette history. */
export function useScriptNodePaletteRecents(): readonly string[] {
  return useSyncExternalStore(
    subscribeScriptNodePaletteRecents,
    getRecentScriptNodePaletteItems,
    getRecentScriptNodePaletteItems,
  );
}
