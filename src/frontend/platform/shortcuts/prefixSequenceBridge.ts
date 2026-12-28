/**
 * Connects built-in modifier-prefixed shortcut sequences to the keyboard
 * dispatcher and its live HUD preview.
 *
 * The bridge only collects and ranges tokens for a configured shortcut such as
 * judge-line jump; it does not interpret the submitted token sequence.
 */
import { shortcutKey } from "../../../core/shortcuts/keyMatching.ts";
import { normalizeShortcutKey } from "../../../core/shortcuts/keys.ts";
import {
  advancePrefixSequence,
  createPrefixSequenceState,
  MAX_PREFIX_SEQUENCE_TOKENS,
  type PrefixSequenceModifier,
  type PrefixSequenceState,
  type PrefixSequenceSubmission,
  type PrefixSequenceTokenReader,
} from "../../../core/shortcuts/prefixSequence.ts";
import { shortcutRegistry } from "../../../core/shortcuts/registry.ts";
import type { ShortcutEventLike } from "../../../core/shortcuts/types.ts";

/** Configuration for one passive, modifier-led shortcut sequence. */
export interface PrefixSequenceBinding {
  readonly id: string;
  readonly submit: (submission: PrefixSequenceSubmission) => void;
  readonly tokenOf?: PrefixSequenceTokenReader;
}

/** Snapshot published for the live modifier-and-token HUD. */
export interface PrefixSequencePreview {
  readonly modifier: PrefixSequenceModifier;
  readonly tokens: readonly string[];
  readonly text: string;
  readonly overflow: boolean;
}

let activePreview: PrefixSequencePreview | null = null;
const listeners = new Set<() => void>();

function notifyPreview(): void {
  for (const listener of [...listeners]) {
    listener();
  }
}

function publishPreview(next: PrefixSequencePreview | null): void {
  const same =
    activePreview === next ||
    (activePreview !== null &&
      next !== null &&
      activePreview.modifier === next.modifier &&
      activePreview.text === next.text &&
      activePreview.overflow === next.overflow &&
      activePreview.tokens.length === next.tokens.length &&
      activePreview.tokens.every((token, index) => token === next.tokens[index]));
  if (same) {
    return;
  }
  activePreview = next;
  notifyPreview();
}

/** The currently displayed prefix-sequence preview, or null while idle. */
export function getActivePrefixSequencePreview(): PrefixSequencePreview | null {
  return activePreview;
}

/** Subscribe to prefix-sequence preview changes for the HUD. */
export function subscribeActivePrefixSequencePreview(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Clear the shared prefix-sequence preview for tests and teardown. */
export function clearActivePrefixSequencePreview(): void {
  publishPreview(null);
}

/** Publish a preview snapshot directly for HUD tests. */
export function setActivePrefixSequencePreviewForTests(
  preview: PrefixSequencePreview | null,
): void {
  publishPreview(preview);
}

function configuredPrefix(id: string): PrefixSequenceModifier | null {
  const modifiers = new Set<PrefixSequenceModifier>(["CTRL", "ALT", "SHIFT", "META"]);
  return (
    shortcutRegistry
      .bindingsOf(id)
      .map((binding) => normalizeShortcutKey(binding.key))
      .find((key): key is PrefixSequenceModifier => modifiers.has(key as PrefixSequenceModifier)) ??
    null
  );
}

function onlyModifierHeld(event: ShortcutEventLike, modifier: PrefixSequenceModifier): boolean {
  return (
    Boolean(event.ctrlKey) === (modifier === "CTRL") &&
    Boolean(event.altKey) === (modifier === "ALT") &&
    Boolean(event.shiftKey) === (modifier === "SHIFT") &&
    Boolean(event.metaKey) === (modifier === "META")
  );
}

function tokenText(token: string): string {
  return /^(?:DIGIT|NUMPAD)[0-9]$/u.test(token) ? token.slice(-1) : token;
}

/** Stateful keyboard front end for one built-in prefix-sequence shortcut. */
export function createPrefixSequenceBridge(binding: PrefixSequenceBinding) {
  let state: PrefixSequenceState = createPrefixSequenceState();
  let edited = false;

  const syncPreview = (prefix: PrefixSequenceModifier | null): void => {
    if (!prefix || !state.active || state.tokens.length === 0) {
      publishPreview(null);
      return;
    }
    publishPreview({
      modifier: prefix,
      tokens: state.tokens,
      text: state.tokens.map(tokenText).join(""),
      overflow: state.overflow,
    });
  };

  const reset = (): void => {
    state = createPrefixSequenceState();
    edited = false;
  };

  return {
    /** Cancel any active sequence and clear the HUD. */
    cancel(): void {
      reset();
      publishPreview(null);
    },

    /**
     * Consume Escape before ordinary editor cancellation when a typed sequence
     * is in flight.
     */
    handleEscape(event: ShortcutEventLike): boolean {
      if (shortcutKey(event) !== "ESCAPE") {
        return false;
      }
      if (!state.active || state.tokens.length === 0) {
        reset();
        publishPreview(null);
        return false;
      }
      reset();
      publishPreview(null);
      return true;
    },

    /** Feed an unmatched key-down event into the prefix sequence. */
    handleKeyDown(event: ShortcutEventLike): { readonly handled: boolean } {
      if (event.isComposing) {
        reset();
        publishPreview(null);
        return { handled: false };
      }
      const prefix = configuredPrefix(binding.id);
      const pressedKey = shortcutKey(event);
      if (pressedKey === "BACKSPACE" && prefix && onlyModifierHeld(event, prefix)) {
        if (state.active && state.tokens.length > 0) {
          state = {
            active: true,
            tokens: state.tokens.slice(0, -1),
            overflow: false,
          };
          edited = true;
          syncPreview(prefix);
          return { handled: true };
        }
        if (state.active && edited) {
          syncPreview(prefix);
          return { handled: true };
        }
      }
      if (!prefix) {
        reset();
        publishPreview(null);
        return { handled: false };
      }
      const transition = advancePrefixSequence(
        state,
        { type: "keydown", event },
        prefix,
        binding.tokenOf,
        MAX_PREFIX_SEQUENCE_TOKENS,
      );
      state = transition.state;
      if (!state.active || state.tokens.length > 0) {
        edited = false;
      }
      syncPreview(prefix);
      return { handled: transition.handled };
    },

    /** Submit a completed token sequence when its modifier is released. */
    handleKeyUp(event: ShortcutEventLike): { readonly handled: boolean } {
      const prefix = configuredPrefix(binding.id);
      if (!prefix) {
        reset();
        publishPreview(null);
        return { handled: false };
      }
      const transition = advancePrefixSequence(
        state,
        { type: "keyup", event },
        prefix,
        binding.tokenOf,
        MAX_PREFIX_SEQUENCE_TOKENS,
      );
      state = transition.state;
      if (!state.active) {
        edited = false;
      }
      if (transition.submission && transition.submission.kind !== "empty") {
        binding.submit(transition.submission);
      }
      syncPreview(prefix);
      return { handled: false };
    },
  };
}
