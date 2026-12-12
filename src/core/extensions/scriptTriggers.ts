/**
 * Host-independent declarative script trigger vocabulary, registry, live HUD
 * sequence preview state, and pure gesture dispatcher.
 *
 * Scripts optionally declare gesture triggers without changing the legacy
 * script schema: omitting `triggers` yields an empty list and preserves
 * existing manual and shortcut execution unchanged.
 */
import { matches, shortcutKey } from "../shortcuts/keyMatching.ts";
import { isPointerKey, normalizeShortcutKey, shortcutIssue } from "../shortcuts/keys.ts";
import type {
  PrefixSequenceModifier,
  PrefixSequenceSubmission,
  PrefixSequenceTokenReader,
} from "../shortcuts/prefixSequence.ts";
import type { Modifier, ShortcutEventLike } from "../shortcuts/types.ts";

/** Bare modifier keys that may anchor a hold-modifier input sequence trigger. */
export type ScriptTriggerModifier = PrefixSequenceModifier;

/** Modifier token alias exposed alongside script trigger definitions. */
export type ShortcutModifier = Modifier;

/** Character vocabulary accepted while a modifier sequence is held. */
export type ScriptModifierSequenceInputKind = "digits" | "alphanumeric";

/** Key lifecycle edge that fires a declarative key trigger. */
export type ScriptKeyTriggerPhase = "down" | "up";

/** Hold a modifier, type a token sequence, then release the modifier to invoke a script. */
export interface ScriptModifierSequenceTrigger {
  readonly kind: "modifier-sequence";
  readonly modifier: ScriptTriggerModifier;
  readonly inputKind?: ScriptModifierSequenceInputKind;
  readonly enabled?: boolean;
}

/** Invoke a script on key-down or key-up of a specific key + modifier chord. */
export interface ScriptKeyTrigger {
  readonly kind: "key";
  readonly key: string;
  readonly modifiers?: readonly ShortcutModifier[];
  readonly phase: ScriptKeyTriggerPhase;
  readonly enabled?: boolean;
}

/** Declarative event-style trigger attached to a script definition. */
export type ScriptTriggerDefinition = ScriptModifierSequenceTrigger | ScriptKeyTrigger;

/** Runtime payload delivered when a hold-modifier sequence trigger fires. */
export interface ScriptModifierSequenceTriggerContext {
  readonly kind: "modifier-sequence";
  readonly modifier: ScriptTriggerModifier;
  readonly text: string;
  readonly number: number | null;
  readonly tokens: readonly string[];
  readonly key?: undefined;
  readonly modifiers?: undefined;
  readonly phase?: undefined;
}

/** Runtime payload delivered when a key-down or key-up trigger fires. */
export interface ScriptKeyTriggerContext {
  readonly kind: "key";
  readonly key: string;
  readonly modifiers: readonly ShortcutModifier[];
  readonly phase: ScriptKeyTriggerPhase;
  readonly modifier?: undefined;
  readonly text?: undefined;
  readonly number?: undefined;
  readonly tokens?: undefined;
}

/** Runtime payload describing the gesture that invoked a script. */
export type ScriptTriggerContext = ScriptModifierSequenceTriggerContext | ScriptKeyTriggerContext;

/** Validation outcome for one raw script trigger declaration. */
export type ScriptTriggerValidationResult =
  | { readonly ok: true; readonly trigger: ScriptTriggerDefinition }
  | { readonly ok: false; readonly reason: string };

/** Registration payload for a script's active triggers. */
export interface ScriptTriggerRegistrationOptions {
  /** Localized or literal label shown in the sequence HUD pill. */
  readonly label?: string;
  /** Raw or typed trigger definitions; undefined/empty clears registrations. */
  readonly triggers?: readonly ScriptTriggerDefinition[] | unknown;
  /** Callback executed when one of the script's triggers fires. */
  readonly invoke: (context: ScriptTriggerContext) => void | Promise<void>;
  /** Dynamic availability guard (e.g. package abort signal). */
  readonly enabled?: () => boolean;
  /** Optional target script key whose built-in triggers are suppressed while this override is active. */
  readonly overrides?: string;
}

/** Flattened entry exposed by `scriptTriggerRegistry` for dispatch and inspection. */
export interface ScriptTriggerEntry {
  readonly scriptKey: string;
  readonly label: string;
  readonly trigger: ScriptTriggerDefinition;
  readonly invoke: (context: ScriptTriggerContext) => void | Promise<void>;
  readonly enabled?: () => boolean;
}

/** Live preview state rendered by the floating sequence HUD pill. */
export interface ActiveSequencePreview {
  readonly modifier: ScriptTriggerModifier;
  readonly tokens: readonly string[];
  readonly text: string;
  readonly source: "script" | "line-jump" | "both";
  readonly labels: readonly string[];
  readonly overflow: boolean;
}

/** Built-in prefix-sequence binding coexisting with script modifier sequences. */
export interface CoexistingPrefixSequence {
  readonly prefix: ScriptTriggerModifier | null;
  readonly tokenOf?: PrefixSequenceTokenReader;
  readonly submit: (submission: PrefixSequenceSubmission) => void;
}

const TRIGGER_MODIFIERS: readonly ScriptTriggerModifier[] = ["CTRL", "ALT", "SHIFT", "META"];
const TRIGGER_MODIFIER_SET = new Set<string>(TRIGGER_MODIFIERS);
const MODIFIER_ORDER: readonly ShortcutModifier[] = ["CTRL", "ALT", "SHIFT", "META", "MOD"];
const MODIFIER_SET = new Set<string>(MODIFIER_ORDER);

/** Return whether `value` is a valid hold-modifier token (`CTRL`, `ALT`, `SHIFT`, or `META`). */
export function isScriptTriggerModifier(value: unknown): value is ScriptTriggerModifier {
  return typeof value === "string" && TRIGGER_MODIFIER_SET.has(normalizeShortcutKey(value));
}

/** Build a stable deduplication key for a normalized trigger definition. */
export function scriptTriggerIdentity(trigger: ScriptTriggerDefinition): string {
  if (trigger.kind === "modifier-sequence") {
    return `seq:${trigger.modifier}:${trigger.inputKind ?? "digits"}:${trigger.enabled !== false}`;
  }
  const modifiers = (trigger.modifiers ?? []).join("+");
  return `key:${trigger.phase}:${modifiers}:${trigger.key}:${trigger.enabled !== false}`;
}

/** Validate one raw trigger object, returning a normalized frozen trigger or an English reason. */
export function validateScriptTrigger(raw: unknown): ScriptTriggerValidationResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, reason: "Trigger definition must be an object" };
  }
  const candidate = raw as Record<string, unknown>;
  const enabled = candidate.enabled !== false;

  if (candidate.kind === "modifier-sequence") {
    if (typeof candidate.modifier !== "string") {
      return { ok: false, reason: "Modifier-sequence trigger requires a modifier" };
    }
    const modifier = normalizeShortcutKey(candidate.modifier);
    if (!TRIGGER_MODIFIER_SET.has(modifier)) {
      return { ok: false, reason: `Unsupported trigger modifier: ${candidate.modifier}` };
    }
    if (
      candidate.inputKind !== undefined &&
      candidate.inputKind !== "digits" &&
      candidate.inputKind !== "alphanumeric"
    ) {
      return {
        ok: false,
        reason: `Unsupported modifier-sequence inputKind: ${String(candidate.inputKind)}`,
      };
    }
    const inputKind: ScriptModifierSequenceInputKind =
      candidate.inputKind === "alphanumeric" ? "alphanumeric" : "digits";
    return {
      ok: true,
      trigger: Object.freeze({
        kind: "modifier-sequence",
        modifier: modifier as ScriptTriggerModifier,
        inputKind,
        enabled,
      }),
    };
  }

  if (candidate.kind === "key") {
    if (candidate.phase !== "down" && candidate.phase !== "up") {
      return { ok: false, reason: 'Key trigger phase must be "down" or "up"' };
    }
    if (typeof candidate.key !== "string" || !candidate.key.trim()) {
      return { ok: false, reason: "Key trigger requires a non-empty key" };
    }
    const key = normalizeShortcutKey(candidate.key);
    let modifiers: ShortcutModifier[] = [];
    if (candidate.modifiers !== undefined) {
      if (!Array.isArray(candidate.modifiers)) {
        return { ok: false, reason: "Key trigger modifiers must be an array" };
      }
      const seen = new Set<ShortcutModifier>();
      for (const entry of candidate.modifiers) {
        if (typeof entry !== "string") {
          return { ok: false, reason: "Key trigger modifiers must be strings" };
        }
        const normalized = normalizeShortcutKey(entry);
        if (!MODIFIER_SET.has(normalized)) {
          return { ok: false, reason: `Unsupported key trigger modifier: ${entry}` };
        }
        seen.add(normalized as ShortcutModifier);
      }
      modifiers = MODIFIER_ORDER.filter((token) => seen.has(token));
    }
    const issue = shortcutIssue({ key, modifiers });
    if (issue) {
      return { ok: false, reason: `Invalid key trigger binding (${issue})` };
    }
    if (isPointerKey(key)) {
      return { ok: false, reason: "Key trigger does not support pointer or wheel keys" };
    }
    return {
      ok: true,
      trigger: Object.freeze({
        kind: "key",
        key,
        modifiers: Object.freeze(modifiers),
        phase: candidate.phase,
        enabled,
      }),
    };
  }

  return { ok: false, reason: `Unsupported trigger kind: ${String(candidate.kind)}` };
}

/**
 * Normalize one raw trigger definition, returning `null` for invalid or legacy
 * values instead of throwing.
 */
export function normalizeScriptTrigger(raw: unknown): ScriptTriggerDefinition | null {
  const result = validateScriptTrigger(raw);
  return result.ok ? result.trigger : null;
}

/**
 * Normalize a script's optional `triggers` field.
 *
 * Legacy scripts that omit `triggers` or supply non-array values resolve to an
 * empty frozen array without error.
 */
export function normalizeScriptTriggers(raw: unknown): readonly ScriptTriggerDefinition[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return Object.freeze([]);
  }
  const seen = new Set<string>();
  const normalized: ScriptTriggerDefinition[] = [];
  for (const item of raw) {
    const trigger = normalizeScriptTrigger(item);
    if (!trigger) {
      continue;
    }
    const identity = scriptTriggerIdentity(trigger);
    if (seen.has(identity)) {
      continue;
    }
    seen.add(identity);
    normalized.push(trigger);
  }
  return Object.freeze(normalized);
}

/** Extract a sequence token from a keyboard event according to `inputKind`. */
export function scriptSequenceTokenOf(
  event: ShortcutEventLike,
  inputKind: ScriptModifierSequenceInputKind = "digits",
): string | null {
  const key = shortcutKey(event);
  if (/^(?:DIGIT|NUMPAD)[0-9]$/.test(key)) {
    return key;
  }
  if (inputKind === "alphanumeric") {
    if (/^[A-Z]$/.test(key)) {
      return key;
    }
    // Physical letter code fallback keeps Alt+letter working on macOS and non-Latin layouts.
    const code = event.code ?? "";
    if (/^Key[A-Z]$/.test(code)) {
      return code.slice(3);
    }
  }
  return null;
}

/** Render a physical sequence token (e.g. `DIGIT1`, `NUMPAD2`, `A`) to its character text. */
export function scriptSequenceTokenText(token: string): string {
  if (/^(?:DIGIT|NUMPAD)[0-9]$/.test(token)) {
    return token.slice(-1);
  }
  return token;
}

/** Build an immutable runtime context for a completed hold-modifier sequence. */
export function buildModifierSequenceContext(
  modifier: ScriptTriggerModifier,
  tokens: readonly string[],
): ScriptModifierSequenceTriggerContext {
  const text = tokens.map(scriptSequenceTokenText).join("");
  const parsedNumber = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  const number = Number.isSafeInteger(parsedNumber) ? parsedNumber : null;
  return Object.freeze({
    kind: "modifier-sequence",
    modifier,
    text,
    number,
    tokens: Object.freeze([...tokens]),
  });
}

/** Build an immutable runtime context for a key-down or key-up trigger invocation. */
export function buildKeyTriggerContext(trigger: ScriptKeyTrigger): ScriptKeyTriggerContext {
  return Object.freeze({
    kind: "key",
    key: trigger.key,
    modifiers: Object.freeze([...(trigger.modifiers ?? [])]),
    phase: trigger.phase,
  });
}

interface StoredScriptTriggerRecord {
  readonly scriptKey: string;
  readonly label: string;
  readonly triggers: readonly ScriptTriggerDefinition[];
  readonly invoke: (context: ScriptTriggerContext) => void | Promise<void>;
  readonly enabled?: () => boolean;
  readonly overrides?: string;
}

/** Maps registered scripts to their active declarative gesture triggers. */
export class ScriptTriggerRegistry {
  private readonly records = new Map<string, StoredScriptTriggerRecord>();
  private readonly listeners = new Set<() => void>();
  private snapshot: readonly ScriptTriggerEntry[] = Object.freeze([]);

  /**
   * Register or replace the declarative triggers owned by `scriptKey`.
   *
   * Passing an empty or invalid trigger list removes any previous registration
   * for `scriptKey` and returns a no-op disposer.
   */
  register(scriptKey: string, options: ScriptTriggerRegistrationOptions): () => void {
    const key = scriptKey.trim();
    if (!key) {
      throw new Error("Script trigger registration requires a non-empty scriptKey");
    }
    const triggers = normalizeScriptTriggers(options.triggers);
    if (triggers.length === 0) {
      if (this.records.delete(key)) {
        this.publish();
      }
      return () => undefined;
    }
    const overrideTarget = options.overrides?.trim();
    const record: StoredScriptTriggerRecord = {
      scriptKey: key,
      label: options.label?.trim() || key,
      triggers,
      invoke: options.invoke,
      ...(options.enabled ? { enabled: options.enabled } : {}),
      ...(overrideTarget ? { overrides: overrideTarget } : {}),
    };
    this.records.set(key, record);
    this.publish();
    let active = true;
    return () => {
      if (!active) {
        return;
      }
      active = false;
      if (this.records.get(key) === record) {
        this.records.delete(key);
        this.publish();
      }
    };
  }

  /** Remove all triggers owned by `scriptKey`. */
  unregister(scriptKey: string): void {
    const key = scriptKey.trim();
    if (this.records.delete(key)) {
      this.publish();
    }
  }

  /** Remove every registered script trigger; primarily used for test isolation. */
  clear(): void {
    if (this.records.size === 0) {
      return;
    }
    this.records.clear();
    this.publish();
  }

  /** Return all currently registered trigger entries in registration order. */
  list(): readonly ScriptTriggerEntry[] {
    return this.snapshot;
  }

  /** Return normalized triggers registered for one script key. */
  listByScript(scriptKey: string): readonly ScriptTriggerDefinition[] {
    return this.records.get(scriptKey.trim())?.triggers ?? Object.freeze([]);
  }

  /** Return enabled hold-modifier sequence entries, optionally filtered by modifier. */
  activeModifierSequenceEntries(
    modifier?: ScriptTriggerModifier,
  ): readonly (ScriptTriggerEntry & { readonly trigger: ScriptModifierSequenceTrigger })[] {
    const result: (ScriptTriggerEntry & { readonly trigger: ScriptModifierSequenceTrigger })[] = [];
    for (const entry of this.snapshot) {
      if (
        entry.trigger.kind === "modifier-sequence" &&
        entry.trigger.enabled !== false &&
        entry.enabled?.() !== false &&
        (modifier === undefined || entry.trigger.modifier === modifier)
      ) {
        result.push(
          entry as ScriptTriggerEntry & { readonly trigger: ScriptModifierSequenceTrigger },
        );
      }
    }
    return result;
  }

  /** Whether any enabled script listens for a hold-modifier sequence on `modifier`. */
  hasActiveModifierSequence(modifier: ScriptTriggerModifier): boolean {
    return this.activeModifierSequenceEntries(modifier).length > 0;
  }

  /** Return enabled key triggers matching `event` on `phase`. */
  matchingKeyEntries(
    event: ShortcutEventLike,
    phase: ScriptKeyTriggerPhase,
    heldKeys: Iterable<string> = [],
  ): readonly (ScriptTriggerEntry & { readonly trigger: ScriptKeyTrigger })[] {
    const result: (ScriptTriggerEntry & { readonly trigger: ScriptKeyTrigger })[] = [];
    for (const entry of this.snapshot) {
      if (
        entry.trigger.kind !== "key" ||
        entry.trigger.enabled === false ||
        entry.trigger.phase !== phase ||
        entry.enabled?.() === false
      ) {
        continue;
      }
      if (
        matches(event, { key: entry.trigger.key, modifiers: entry.trigger.modifiers }, heldKeys)
      ) {
        result.push(entry as ScriptTriggerEntry & { readonly trigger: ScriptKeyTrigger });
      }
    }
    return result;
  }

  /** Subscribe to trigger registry changes. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Current snapshot for React's `useSyncExternalStore`. */
  getSnapshot = (): readonly ScriptTriggerEntry[] => this.snapshot;

  /** Rebuild the flattened snapshot and notify listeners, suppressing overridden built-in keys. */
  private publish(): void {
    const overriddenKeys = new Set<string>();
    for (const record of this.records.values()) {
      if (record.overrides && record.enabled?.() !== false) {
        overriddenKeys.add(record.overrides);
      }
    }
    const entries: ScriptTriggerEntry[] = [];
    for (const record of this.records.values()) {
      if (overriddenKeys.has(record.scriptKey)) {
        continue;
      }
      for (const trigger of record.triggers) {
        entries.push(
          Object.freeze({
            scriptKey: record.scriptKey,
            label: record.label,
            trigger,
            invoke: record.invoke,
            ...(record.enabled ? { enabled: record.enabled } : {}),
          }),
        );
      }
    }
    this.snapshot = Object.freeze(entries);
    for (const listener of [...this.listeners]) {
      listener();
    }
  }
}

/** Application-wide registry mapping scripts to their declarative triggers. */
export const scriptTriggerRegistry = new ScriptTriggerRegistry();

// ------------------------------------------------ live sequence preview store

let activeSequencePreview: ActiveSequencePreview | null = null;
const previewListeners = new Set<() => void>();

/** Compare two preview snapshots for structural equality to avoid noisy re-renders. */
function samePreview(
  left: ActiveSequencePreview | null,
  right: ActiveSequencePreview | null,
): boolean {
  if (left === right) {
    return true;
  }
  if (!left || !right) {
    return false;
  }
  return (
    left.modifier === right.modifier &&
    left.text === right.text &&
    left.source === right.source &&
    left.overflow === right.overflow &&
    left.tokens.length === right.tokens.length &&
    left.tokens.every((token, index) => token === right.tokens[index]) &&
    left.labels.length === right.labels.length &&
    left.labels.every((label, index) => label === right.labels[index])
  );
}

/** Publish the live modifier-sequence HUD state, or `null` to hide it. */
export function setActiveSequencePreview(preview: ActiveSequencePreview | null): void {
  const next =
    preview === null
      ? null
      : Object.freeze({
          modifier: preview.modifier,
          tokens: Object.freeze([...preview.tokens]),
          text: preview.text,
          source: preview.source,
          labels: Object.freeze([...preview.labels]),
          overflow: preview.overflow,
        });
  if (samePreview(activeSequencePreview, next)) {
    return;
  }
  activeSequencePreview = next;
  for (const listener of [...previewListeners]) {
    listener();
  }
}

/** Hide the live modifier-sequence HUD pill. */
export function clearActiveSequencePreview(): void {
  setActiveSequencePreview(null);
}

/** Read the current live modifier-sequence HUD snapshot. */
export function getActiveSequencePreview(): ActiveSequencePreview | null {
  return activeSequencePreview;
}

/** Subscribe to live modifier-sequence HUD preview updates. */
export function subscribeActiveSequencePreview(listener: () => void): () => void {
  previewListeners.add(listener);
  return () => previewListeners.delete(listener);
}
