/**
 * Pure gesture state machine coordinating multi-script hold-modifier sequences,
 * key-down/key-up triggers, live HUD preview publishing, and coexistence with
 * built-in prefix sequences.
 *
 * Ordinary editor and registered shortcuts always run before this dispatcher so
 * standard chords (`Ctrl+C`, `Ctrl+Z`, `Ctrl+Shift+Enter`, etc.) retain first
 * refusal and cancel any in-flight sequence cleanly.
 */
import { shortcutKey } from "../shortcuts/keyMatching.ts";
import {
  MAX_PREFIX_SEQUENCE_TOKENS,
  advancePrefixSequence,
  createPrefixSequenceState,
  type PrefixSequenceState,
} from "../shortcuts/prefixSequence.ts";
import type { ShortcutEventLike } from "../shortcuts/types.ts";
import {
  buildKeyTriggerContext,
  buildModifierSequenceContext,
  isScriptTriggerModifier,
  scriptSequenceTokenOf,
  scriptSequenceTokenText,
  scriptTriggerIdentity,
  scriptTriggerRegistry,
  setActiveSequencePreview,
  type ActiveSequencePreview,
  type CoexistingPrefixSequence,
  type ScriptKeyTrigger,
  type ScriptModifierSequenceInputKind,
  type ScriptTriggerContext,
  type ScriptTriggerEntry,
  type ScriptTriggerModifier,
  type ScriptTriggerRegistry,
} from "./scriptTriggers.ts";

const TRIGGER_MODIFIERS: readonly ScriptTriggerModifier[] = ["CTRL", "ALT", "SHIFT", "META"];
const SEQUENCE_INPUT_KINDS: readonly ScriptModifierSequenceInputKind[] = ["digits", "alphanumeric"];

/** Key identifying one `(modifier, inputKind)` hold-modifier sequence state slot. */
type SequenceSlotKey = `${ScriptTriggerModifier}:${ScriptModifierSequenceInputKind}`;

function slotKey(
  modifier: ScriptTriggerModifier,
  inputKind: ScriptModifierSequenceInputKind,
): SequenceSlotKey {
  return `${modifier}:${inputKind}`;
}

/** Whether a keyboard event holds `modifier` and no other modifier key. */
function onlyModifierHeld(event: ShortcutEventLike, modifier: ScriptTriggerModifier): boolean {
  return (
    Boolean(event.ctrlKey) === (modifier === "CTRL") &&
    Boolean(event.altKey) === (modifier === "ALT") &&
    Boolean(event.shiftKey) === (modifier === "SHIFT") &&
    Boolean(event.metaKey) === (modifier === "META")
  );
}

/** Invocation guard so one script error never halts subsequent trigger delivery. */
function safeInvoke(
  entry: ScriptTriggerEntry,
  context: ScriptTriggerContext,
  onError?: (error: unknown, entry: ScriptTriggerEntry) => void,
): void {
  try {
    const result = entry.invoke(context);
    if (result && typeof (result as PromiseLike<void>).then === "function") {
      void Promise.resolve(result).catch((error: unknown) => {
        if (onError) {
          onError(error, entry);
        } else {
          console.error("[redux.scripts] trigger invocation failed", {
            scriptKey: entry.scriptKey,
            error,
          });
        }
      });
    }
  } catch (error) {
    if (onError) {
      onError(error, entry);
    } else {
      console.error("[redux.scripts] trigger invocation failed", {
        scriptKey: entry.scriptKey,
        error,
      });
    }
  }
}

/** Configuration seams for `ScriptGestureDispatcher`. */
export interface ScriptGestureDispatcherOptions {
  /** Trigger registry to read; defaults to the shared `scriptTriggerRegistry`. */
  readonly registry?: ScriptTriggerRegistry;
  /** Preview sink for the live HUD; defaults to `setActiveSequencePreview`. */
  readonly publishPreview?: (preview: ActiveSequencePreview | null) => void;
  /** Maximum tokens captured per hold-modifier sequence. */
  readonly maxTokens?: number;
  /** Optional error sink when a script trigger callback throws or rejects. */
  readonly onError?: (error: unknown, entry: ScriptTriggerEntry) => void;
}

/** Outcome of feeding one key event into `ScriptGestureDispatcher`. */
export interface ScriptGestureDispatchResult {
  /** Whether the event was consumed by a script trigger or active sequence. */
  readonly handled: boolean;
  /** Number of script triggers invoked by this event. */
  readonly invokedCount: number;
}

/** Coordinates multi-script gesture triggers and live sequence HUD state. */
export class ScriptGestureDispatcher {
  private readonly registry: ScriptTriggerRegistry;
  private readonly publishPreview: (preview: ActiveSequencePreview | null) => void;
  private readonly maxTokens: number;
  private readonly onError?: (error: unknown, entry: ScriptTriggerEntry) => void;
  private readonly scriptSlots = new Map<SequenceSlotKey, PrefixSequenceState>();
  private readonly editedSlots = new Set<SequenceSlotKey>();
  private readonly armedKeyUp = new Map<
    string,
    ScriptTriggerEntry & { readonly trigger: ScriptKeyTrigger }
  >();
  private lineJumpState: PrefixSequenceState = createPrefixSequenceState();
  private lineJumpEdited = false;
  private lastLineJumpPrefix: ScriptTriggerModifier | null = null;
  private registryUnsubscribe: (() => void) | null = null;

  constructor(options: ScriptGestureDispatcherOptions = {}) {
    this.registry = options.registry ?? scriptTriggerRegistry;
    this.publishPreview = options.publishPreview ?? setActiveSequencePreview;
    this.maxTokens = options.maxTokens ?? MAX_PREFIX_SEQUENCE_TOKENS;
    this.onError = options.onError;
  }

  /** Whether any sequence slot (script or built-in line jump) currently holds typed tokens. */
  hasTypedTokens(): boolean {
    if (this.lineJumpState.active && this.lineJumpState.tokens.length > 0) {
      return true;
    }
    for (const state of this.scriptSlots.values()) {
      if (state.active && state.tokens.length > 0) {
        return true;
      }
    }
    return false;
  }

  /**
   * Handle Escape before normal editor cancel actions when a typed sequence is
   * in flight. Returns `true` when Escape cancelled an active typed sequence.
   */
  handleEscape(event: ShortcutEventLike): boolean {
    if (shortcutKey(event) !== "ESCAPE") {
      return false;
    }
    if (!this.hasTypedTokens()) {
      this.cancelSequencesOnly();
      return false;
    }
    this.cancel();
    return true;
  }

  /** Cancel all in-flight sequences, armed key-up triggers, and clear the HUD. */
  cancel(): void {
    this.armedKeyUp.clear();
    this.cancelSequencesOnly();
  }

  /** Cancel only modifier-sequence states and clear the HUD. */
  cancelSequencesOnly(): void {
    this.lineJumpState = createPrefixSequenceState();
    this.lineJumpEdited = false;
    this.scriptSlots.clear();
    this.editedSlots.clear();
    this.publishPreview(null);
    this.syncRegistrySubscription();
  }

  /**
   * Process an unmatched `keydown` event on a valid editor surface.
   *
   * Evaluates key-down triggers first (and arms matching key-up triggers),
   * then advances any active hold-modifier sequences and updates the HUD pill.
   */
  handleKeyDown(
    event: ShortcutEventLike,
    coexisting?: CoexistingPrefixSequence,
    heldKeys: Iterable<string> = [],
  ): ScriptGestureDispatchResult {
    const lineJumpPrefix = coexisting?.prefix ?? null;
    this.lastLineJumpPrefix = lineJumpPrefix;
    if (event.isComposing) {
      this.cancelSequencesOnly();
      return { handled: false, invokedCount: 0 };
    }

    const pressedKey = shortcutKey(event);
    this.disarmBareModifiersOnOtherKey(pressedKey);

    if (event.repeat) {
      // Consume repeated keydowns of active key triggers without re-invoking them.
      if (
        this.registry.matchingKeyEntries(event, "down", heldKeys).length > 0 ||
        (!isScriptTriggerModifier(pressedKey) &&
          (this.registry.matchingKeyEntries(event, "up", heldKeys).length > 0 ||
            this.hasArmedKeyUp(pressedKey)))
      ) {
        return { handled: true, invokedCount: 0 };
      }
    } else {
      // Arm any matching key-up triggers so release order of modifiers cannot drop them.
      const upMatches = this.registry.matchingKeyEntries(event, "up", heldKeys);
      for (const entry of upMatches) {
        const armedKey = `${entry.scriptKey}:${scriptTriggerIdentity(entry.trigger)}`;
        this.armedKeyUp.set(armedKey, entry);
      }

      const downMatches = this.registry.matchingKeyEntries(event, "down", heldKeys);
      if (downMatches.length > 0) {
        this.cancelSequencesOnly();
        for (const entry of downMatches) {
          safeInvoke(entry, buildKeyTriggerContext(entry.trigger), this.onError);
        }
        this.syncRegistrySubscription();
        return { handled: true, invokedCount: downMatches.length };
      }

      if (upMatches.some((entry) => !isScriptTriggerModifier(entry.trigger.key))) {
        this.cancelSequencesOnly();
        this.syncRegistrySubscription();
        return { handled: true, invokedCount: 0 };
      }
    }

    // Backspace edits an active typed sequence while its modifier remains held.
    if (pressedKey === "BACKSPACE" && this.popLastToken(event, lineJumpPrefix)) {
      this.syncPreview(lineJumpPrefix);
      this.syncRegistrySubscription();
      return { handled: true, invokedCount: 0 };
    }

    let handled = false;
    const activeEntries = this.registry.activeModifierSequenceEntries();
    const activeSlots = new Set<SequenceSlotKey>();
    for (const entry of activeEntries) {
      activeSlots.add(slotKey(entry.trigger.modifier, entry.trigger.inputKind ?? "digits"));
    }
    for (const key of [...this.scriptSlots.keys()]) {
      if (!activeSlots.has(key)) {
        this.scriptSlots.delete(key);
        this.editedSlots.delete(key);
      }
    }

    for (const modifier of TRIGGER_MODIFIERS) {
      for (const inputKind of SEQUENCE_INPUT_KINDS) {
        const key = slotKey(modifier, inputKind);
        if (!activeSlots.has(key)) {
          continue;
        }
        const current = this.scriptSlots.get(key) ?? createPrefixSequenceState();
        const transition = advancePrefixSequence(
          current,
          { type: "keydown", event },
          modifier,
          (candidate) => scriptSequenceTokenOf(candidate, inputKind),
          this.maxTokens,
        );
        if (transition.state.active) {
          this.scriptSlots.set(key, transition.state);
          if (transition.state.tokens.length > 0) {
            this.editedSlots.delete(key);
          }
        } else {
          this.scriptSlots.delete(key);
          this.editedSlots.delete(key);
        }
        if (transition.handled) {
          handled = true;
        }
      }
    }

    if (lineJumpPrefix) {
      const transition = advancePrefixSequence(
        this.lineJumpState,
        { type: "keydown", event },
        lineJumpPrefix,
        coexisting?.tokenOf,
        this.maxTokens,
      );
      this.lineJumpState = transition.state;
      if (!transition.state.active || transition.state.tokens.length > 0) {
        this.lineJumpEdited = false;
      }
      if (transition.handled) {
        handled = true;
      }
    } else {
      this.lineJumpState = createPrefixSequenceState();
      this.lineJumpEdited = false;
    }

    this.syncPreview(lineJumpPrefix);
    this.syncRegistrySubscription();
    return { handled, invokedCount: 0 };
  }

  /**
   * Process a `keyup` event on a valid editor surface.
   *
   * Submits completed hold-modifier sequences, dispatches armed key-up
   * triggers, and clears the HUD pill once no typed sequence remains active.
   */
  handleKeyUp(
    event: ShortcutEventLike,
    coexisting?: CoexistingPrefixSequence,
  ): ScriptGestureDispatchResult {
    let invokedCount = 0;
    let scriptConsumedLineJumpModifier: ScriptTriggerModifier | null = null;
    const releasedKey = shortcutKey(event);
    const lineJumpPrefix = coexisting?.prefix ?? null;
    this.lastLineJumpPrefix = lineJumpPrefix;

    const activeEntries = this.registry.activeModifierSequenceEntries();
    for (const modifier of TRIGGER_MODIFIERS) {
      for (const inputKind of SEQUENCE_INPUT_KINDS) {
        const key = slotKey(modifier, inputKind);
        const current = this.scriptSlots.get(key);
        if (!current) {
          continue;
        }
        const transition = advancePrefixSequence(
          current,
          { type: "keyup", event },
          modifier,
          (candidate) => scriptSequenceTokenOf(candidate, inputKind),
          this.maxTokens,
        );
        if (transition.state.active) {
          this.scriptSlots.set(key, transition.state);
        } else {
          this.scriptSlots.delete(key);
          this.editedSlots.delete(key);
        }
        if (transition.submission?.kind === "tokens") {
          const matchingEntries = activeEntries.filter(
            (entry) =>
              entry.trigger.modifier === modifier &&
              (entry.trigger.inputKind ?? "digits") === inputKind,
          );
          if (matchingEntries.length > 0) {
            if (inputKind === "digits") {
              scriptConsumedLineJumpModifier = modifier;
            }
            const context = buildModifierSequenceContext(modifier, transition.submission.tokens);
            for (const entry of matchingEntries) {
              safeInvoke(entry, context, this.onError);
              invokedCount += 1;
            }
          }
        }
      }
    }

    if (lineJumpPrefix) {
      const transition = advancePrefixSequence(
        this.lineJumpState,
        { type: "keyup", event },
        lineJumpPrefix,
        coexisting?.tokenOf,
        this.maxTokens,
      );
      this.lineJumpState = transition.state;
      if (!transition.state.active) {
        this.lineJumpEdited = false;
      }
      if (
        transition.submission &&
        transition.submission.kind !== "empty" &&
        scriptConsumedLineJumpModifier !== lineJumpPrefix
      ) {
        coexisting?.submit(transition.submission);
      }
    } else {
      this.lineJumpState = createPrefixSequenceState();
      this.lineJumpEdited = false;
    }

    // Deliver only key-up triggers that were armed by an unconsumed keydown on this surface.
    const liveEntries = this.registry.list();
    for (const [armedKey, entry] of [...this.armedKeyUp.entries()]) {
      if (entry.trigger.key !== releasedKey) {
        continue;
      }
      this.armedKeyUp.delete(armedKey);
      const stillRegistered = liveEntries.some(
        (candidate) =>
          candidate.scriptKey === entry.scriptKey &&
          scriptTriggerIdentity(candidate.trigger) === scriptTriggerIdentity(entry.trigger) &&
          candidate.trigger.enabled !== false &&
          candidate.enabled?.() !== false,
      );
      if (!stillRegistered) {
        continue;
      }
      safeInvoke(entry, buildKeyTriggerContext(entry.trigger), this.onError);
      invokedCount += 1;
    }

    this.syncPreview(lineJumpPrefix);
    this.syncRegistrySubscription();
    return { handled: invokedCount > 0, invokedCount };
  }

  /** Disarm bare-modifier key-up triggers as soon as another key is pressed alongside them. */
  private disarmBareModifiersOnOtherKey(pressedKey: string): void {
    for (const [armedKey, entry] of [...this.armedKeyUp.entries()]) {
      if (isScriptTriggerModifier(entry.trigger.key) && entry.trigger.key !== pressedKey) {
        this.armedKeyUp.delete(armedKey);
      }
    }
  }

  /** Whether any armed key-up trigger currently waits for `key` to release. */
  private hasArmedKeyUp(key: string): boolean {
    for (const entry of this.armedKeyUp.values()) {
      if (entry.trigger.key === key) {
        return true;
      }
    }
    return false;
  }

  /** Keep a lazy registry subscription only while gesture state is in flight. */
  private syncRegistrySubscription(): void {
    const needsSubscription = this.scriptSlots.size > 0 || this.armedKeyUp.size > 0;
    if (needsSubscription && !this.registryUnsubscribe) {
      this.registryUnsubscribe = this.registry.subscribe(() => this.reconcileWithRegistry());
    } else if (!needsSubscription && this.registryUnsubscribe) {
      this.registryUnsubscribe();
      this.registryUnsubscribe = null;
    }
  }

  /** Drop stale active slots or armed key-up entries if their owning script unregisters. */
  private reconcileWithRegistry(): void {
    const activeEntries = this.registry.activeModifierSequenceEntries();
    const activeSlots = new Set<SequenceSlotKey>();
    for (const entry of activeEntries) {
      activeSlots.add(slotKey(entry.trigger.modifier, entry.trigger.inputKind ?? "digits"));
    }
    for (const key of [...this.scriptSlots.keys()]) {
      if (!activeSlots.has(key)) {
        this.scriptSlots.delete(key);
        this.editedSlots.delete(key);
      }
    }
    const liveIds = new Set(
      this.registry
        .list()
        .filter((entry) => entry.trigger.enabled !== false && entry.enabled?.() !== false)
        .map((entry) => `${entry.scriptKey}:${scriptTriggerIdentity(entry.trigger)}`),
    );
    for (const armedKey of [...this.armedKeyUp.keys()]) {
      if (!liveIds.has(armedKey)) {
        this.armedKeyUp.delete(armedKey);
      }
    }
    this.syncPreview(this.lastLineJumpPrefix);
    this.syncRegistrySubscription();
  }

  /** Pop the trailing token from active slots whose modifier is currently held. */
  private popLastToken(
    event: ShortcutEventLike,
    lineJumpPrefix: ScriptTriggerModifier | null,
  ): boolean {
    let edited = false;
    for (const modifier of TRIGGER_MODIFIERS) {
      if (!onlyModifierHeld(event, modifier)) {
        continue;
      }
      for (const inputKind of SEQUENCE_INPUT_KINDS) {
        const key = slotKey(modifier, inputKind);
        const state = this.scriptSlots.get(key);
        if (state && state.active && state.tokens.length > 0) {
          this.scriptSlots.set(key, {
            active: true,
            tokens: state.tokens.slice(0, -1),
            overflow: false,
          });
          this.editedSlots.add(key);
          edited = true;
        } else if (state && state.active && this.editedSlots.has(key)) {
          // Keep an already-edited sequence alive on trailing or repeated Backspace.
          edited = true;
        }
      }
      if (
        lineJumpPrefix === modifier &&
        this.lineJumpState.active &&
        this.lineJumpState.tokens.length > 0
      ) {
        this.lineJumpState = {
          active: true,
          tokens: this.lineJumpState.tokens.slice(0, -1),
          overflow: false,
        };
        this.lineJumpEdited = true;
        edited = true;
      } else if (lineJumpPrefix === modifier && this.lineJumpState.active && this.lineJumpEdited) {
        edited = true;
      }
    }
    return edited;
  }

  /** Publish or clear the live HUD preview based on currently typed tokens. */
  private syncPreview(lineJumpPrefix: ScriptTriggerModifier | null): void {
    const activeEntries = this.registry.activeModifierSequenceEntries();
    for (const modifier of TRIGGER_MODIFIERS) {
      const alpha = this.scriptSlots.get(slotKey(modifier, "alphanumeric"));
      const digits = this.scriptSlots.get(slotKey(modifier, "digits"));
      const scriptState =
        alpha && alpha.active && alpha.tokens.length > 0
          ? alpha
          : digits && digits.active && digits.tokens.length > 0
            ? digits
            : null;
      const lineJumpActive =
        lineJumpPrefix === modifier &&
        this.lineJumpState.active &&
        this.lineJumpState.tokens.length > 0;

      if (!scriptState && !lineJumpActive) {
        continue;
      }

      const tokens = scriptState ? scriptState.tokens : this.lineJumpState.tokens;
      const overflow =
        (scriptState?.overflow ?? false) || (lineJumpActive ? this.lineJumpState.overflow : false);
      const matchingLabels: string[] = [];
      if (scriptState) {
        for (const entry of activeEntries) {
          if (entry.trigger.modifier !== modifier) {
            continue;
          }
          const kind = entry.trigger.inputKind ?? "digits";
          const slot = this.scriptSlots.get(slotKey(modifier, kind));
          if (slot && slot.active && slot.tokens.length > 0) {
            if (!matchingLabels.includes(entry.label)) {
              matchingLabels.push(entry.label);
            }
          }
        }
      }
      const source: ActiveSequencePreview["source"] =
        scriptState && lineJumpActive ? "both" : scriptState ? "script" : "line-jump";
      this.publishPreview({
        modifier,
        tokens,
        text: tokens.map(scriptSequenceTokenText).join(""),
        source,
        labels: matchingLabels,
        overflow,
      });
      return;
    }
    this.publishPreview(null);
  }
}
