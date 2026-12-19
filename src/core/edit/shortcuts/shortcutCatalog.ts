/**
 * The editor's shortcuts, gathered from the modules that implement them.
 *
 * Editing declarations live next to their domain actions. Display-only shortcut
 * declarations are collected here without importing a browser implementation.
 * Matching yields an id for the editor table or a registered definition for
 * shell actions; execution calls that action's own callback.
 *
 * The editor registers them before the first listener binds, so a rebound key is
 * live from the first keystroke.
 */
import { type EditorShortcutContext, type EditorShortcutDefinition } from "./declarations.ts";
import { shortcutRegistry as shortcuts } from "../../shortcuts/registry.ts";
import { SHORTCUT_CATEGORIES } from "../../shortcuts/categories.ts";
import {
  type Shortcut,
  type ShortcutCategory,
  type ShortcutContext,
  type ShortcutDefinition,
  type ShortcutDisposer,
  type ShortcutEventLike,
} from "../../shortcuts/types.ts";
import { matches, shortcutKey } from "../../shortcuts/keyMatching.ts";
import { heldShortcutKeys } from "../../shortcuts/inputKeys.ts";
import { shortcutKeys } from "../../shortcuts/keys.ts";
import { shortcutScopeAvailable, shortcutScopePriority } from "../../shortcuts/scope.ts";
import { historyShortcuts } from "../session/history.ts";
import { selectionShortcuts } from "../selection/control.ts";
import { clipboardShortcuts } from "../clipboard/operations.ts";
import { eventLayerShortcuts, eventShortcuts } from "../events/eventShortcuts.ts";
import { trajectoryShortcuts } from "../events/trajectoryCommands.ts";
import { playbackShortcuts } from "../playback/transport.ts";
import { multiLineShortcuts } from "../multiLine/multiLineEdit.ts";
import { TIMELINE_WHEEL_SHORTCUT_IDS } from "./timelineWheel.ts";

/** Stable id for the passive judge-line prefix gesture. */
export const LINE_JUMP_SHORTCUT_ID = "navigation.line.jump";

/** Stable id for the passive modifier used by curve-note quick generation. */
export const CURVE_QUICK_PICK_SHORTCUT_ID = "editor.curve.quickPick";

/** Ids for the sampling commands owned by the workspace sampler. */
export const SAMPLING_SHORTCUT_IDS = Object.freeze({
  start: "event.sample.start",
  end: "event.sample.end",
  hideGuides: "sampling.hideGuides",
  apply: "sampling.apply",
});

/** Editor shortcuts that change stage and timeline visibility. */
const viewShortcuts: readonly EditorShortcutDefinition[] = [
  {
    id: "view.togglePreviewOnly",
    category: SHORTCUT_CATEGORIES.editorPlayback.id,
    title: "shortcuts.editor.togglePreviewOnly",
    keywords: "shortcuts.keywords.togglePreviewOnly",
    scope: "editor",
    defaults: [{ key: "SPACE", modifiers: ["CTRL"] }],
  },
  {
    id: "view.previewAudition",
    category: SHORTCUT_CATEGORIES.editorPlayback.id,
    title: "shortcuts.editor.previewAudition",
    keywords: "shortcuts.keywords.previewAudition",
    scope: "editor",
    defaults: [{ key: "T" }],
    hold: true,
  },
  {
    id: "view.previewAuditionStay",
    category: SHORTCUT_CATEGORIES.editorPlayback.id,
    title: "shortcuts.editor.previewAuditionStay",
    keywords: "shortcuts.keywords.previewAuditionStay",
    scope: "editor",
    defaults: [{ key: "U" }],
    hold: true,
  },
  {
    id: "view.resetCamera",
    category: SHORTCUT_CATEGORIES.editorPlayback.id,
    title: "shortcuts.editor.resetCamera",
    keywords: "shortcuts.keywords.resetCamera",
    scope: "editor",
    // F reads as "fit the view"; Ctrl+Shift keeps it beside the left index.
    defaults: [{ key: "F", modifiers: ["CTRL", "SHIFT"] }],
  },
  {
    id: "view.toggleGameUi",
    category: SHORTCUT_CATEGORIES.editorPlayback.id,
    title: "shortcuts.editor.toggleGameUi",
    keywords: "shortcuts.keywords.toggleGameUi",
    scope: "editor",
    defaults: [{ key: "G", modifiers: ["CTRL", "SHIFT"] }],
  },
  {
    id: "view.showLineInfo",
    category: SHORTCUT_CATEGORIES.editorPlayback.id,
    title: "shortcuts.editor.showLineInfo",
    keywords: "shortcuts.keywords.showLineInfo",
    scope: "editor",
    defaults: [{ key: "TAB" }],
  },
];
/** Editor shortcuts that change a live editing mode. */
const interactionShortcuts: readonly EditorShortcutDefinition[] = [
  {
    id: "timeline.toggleSnapX",
    category: SHORTCUT_CATEGORIES.editorEditing.id,
    title: "shortcuts.editor.toggleSnapX",
    keywords: "shortcuts.keywords.toggleSnapX",
    scope: "editor",
    // A fresh install leaves this unbound and toggles horizontal snapping from
    // the timeline control beside the X-axis grid field.
    defaults: [],
  },
  {
    id: "timeline.toggleSnapY",
    category: SHORTCUT_CATEGORIES.editorEditing.id,
    title: "shortcuts.editor.toggleSnapY",
    keywords: "shortcuts.keywords.toggleSnapY",
    scope: "editor",
    // A fresh install leaves this unbound and toggles beat-time snapping from
    // the timeline control beside the beat-division field.
    defaults: [],
  },
];

/**
 * Editor shortcuts that open or close the workspace sampler.
 *
 * The sampler's live surfaces own the key listeners while it is open, so these
 * are passive declarations: the shortcut editor lists and rebinds them, and the
 * overlay matches the registry instead of a literal key.
 */
const samplingShortcuts: readonly EditorShortcutDefinition[] = [
  {
    id: SAMPLING_SHORTCUT_IDS.start,
    category: SHORTCUT_CATEGORIES.sampling.id,
    title: "shortcuts.editor.sampleStart",
    keywords: "shortcuts.keywords.sampleStart",
    scope: "editor",
    // V reads as "pick a value"; Shift selects the other anchor of the event.
    // The selected event is the target, so the pointer's current region does
    // not decide whether the sampler opens.
    defaults: [{ key: "V" }],
    enabledFor: (context) =>
      context.hasEventSelection === true && !context.curveMode && !context.samplingActive,
  },
  {
    id: SAMPLING_SHORTCUT_IDS.end,
    category: SHORTCUT_CATEGORIES.sampling.id,
    title: "shortcuts.editor.sampleEnd",
    keywords: "shortcuts.keywords.sampleEnd",
    scope: "editor",
    defaults: [{ key: "V", modifiers: ["SHIFT"] }],
    enabledFor: (context) =>
      context.hasEventSelection === true && !context.curveMode && !context.samplingActive,
  },
  {
    id: SAMPLING_SHORTCUT_IDS.hideGuides,
    category: SHORTCUT_CATEGORIES.sampling.id,
    title: "shortcuts.editor.samplingHideGuides",
    keywords: "shortcuts.keywords.samplingHideGuides",
    scope: "editor",
    defaults: [{ key: "SHIFT" }],
    passive: true,
  },
  {
    id: SAMPLING_SHORTCUT_IDS.apply,
    category: SHORTCUT_CATEGORIES.sampling.id,
    title: "shortcuts.editor.samplingApply",
    keywords: "shortcuts.keywords.samplingApply",
    scope: "editor",
    defaults: [{ key: "F" }],
    passive: true,
  },
];

/** Editor shortcuts owned by the curve trajectory stage. */
const curveShortcuts: readonly EditorShortcutDefinition[] = [
  {
    id: CURVE_QUICK_PICK_SHORTCUT_ID,
    category: SHORTCUT_CATEGORIES.editorCurve.id,
    title: "shortcuts.editor.curveQuickPick",
    keywords: "shortcuts.keywords.curveQuickPick",
    scope: "editor",
    // The timeline owns the cursor hit test, while the keyboard dispatcher owns
    // the trigger. A key press therefore does not need a second mouse chord.
    defaults: [],
    surface: "timeline",
  },
  {
    id: "editor.curve.delete",
    category: SHORTCUT_CATEGORIES.editorCurve.id,
    title: "shortcuts.editor.curveDelete",
    keywords: "shortcuts.keywords.curveDelete",
    scope: "editor",
    defaults: [{ key: "D" }],
    // D is the curve segment delete while the curve stage is open and the
    // regular object delete otherwise.
    shared: true,
    enabledFor: (context) => context.curveMode === true,
  },
];
/** Wheel-driven line stepping and time seeking, both rebindable. */
const navigationShortcuts: readonly EditorShortcutDefinition[] = [
  {
    id: LINE_JUMP_SHORTCUT_ID,
    category: SHORTCUT_CATEGORIES.editorNavigation.id,
    title: "shortcuts.editor.lineJump",
    keywords: "shortcuts.keywords.lineJump",
    scope: "editor",
    defaults: [{ key: "CTRL" }],
    // The editor keyboard host observes this binding as a prefix and commits on
    // key-up; the ordinary dispatcher must never consume the bare modifier.
    passive: true,
  },
  {
    id: TIMELINE_WHEEL_SHORTCUT_IDS.lineNext,
    category: SHORTCUT_CATEGORIES.editorNavigation.id,
    title: "shortcuts.editor.nextJudgeLine",
    keywords: "shortcuts.keywords.nextJudgeLine",
    scope: "editor",
    // RPE increases the line number on Wheel Down; this direction must match it.
    defaults: [{ key: "WHEELDOWN", modifiers: ["CTRL"] }],
  },
  {
    id: TIMELINE_WHEEL_SHORTCUT_IDS.linePrevious,
    category: SHORTCUT_CATEGORIES.editorNavigation.id,
    title: "shortcuts.editor.previousJudgeLine",
    keywords: "shortcuts.keywords.previousJudgeLine",
    scope: "editor",
    defaults: [{ key: "WHEELUP", modifiers: ["CTRL"] }],
  },
  {
    id: TIMELINE_WHEEL_SHORTCUT_IDS.fastNext,
    category: SHORTCUT_CATEGORIES.editorNavigation.id,
    title: "shortcuts.editor.timelineFastForward",
    keywords: "shortcuts.keywords.timelineFastForward",
    scope: "editor",
    defaults: [{ key: "WHEELUP", modifiers: ["ALT"] }],
  },
  {
    id: TIMELINE_WHEEL_SHORTCUT_IDS.fastPrevious,
    category: SHORTCUT_CATEGORIES.editorNavigation.id,
    title: "shortcuts.editor.timelineFastBackward",
    keywords: "shortcuts.keywords.timelineFastBackward",
    scope: "editor",
    defaults: [{ key: "WHEELDOWN", modifiers: ["ALT"] }],
  },
  {
    id: TIMELINE_WHEEL_SHORTCUT_IDS.timeNext,
    category: SHORTCUT_CATEGORIES.editorNavigation.id,
    title: "shortcuts.editor.timelineForward",
    keywords: "shortcuts.keywords.timelineForward",
    scope: "editor",
    defaults: [{ key: "WHEELUP" }, { key: "WHEELUP", modifiers: ["SHIFT"] }],
  },
  {
    id: TIMELINE_WHEEL_SHORTCUT_IDS.timePrevious,
    category: SHORTCUT_CATEGORIES.editorNavigation.id,
    title: "shortcuts.editor.timelineBackward",
    keywords: "shortcuts.keywords.timelineBackward",
    scope: "editor",
    defaults: [{ key: "WHEELDOWN" }, { key: "WHEELDOWN", modifiers: ["SHIFT"] }],
  },
  {
    id: TIMELINE_WHEEL_SHORTCUT_IDS.zoomIn,
    category: SHORTCUT_CATEGORIES.editorNavigation.id,
    title: "shortcuts.editor.timelineZoomIn",
    keywords: "shortcuts.keywords.timelineZoomIn",
    scope: "editor",
    defaults: [{ key: "WHEELUP", modifiers: ["ALT", "SHIFT"] }],
  },
  {
    id: TIMELINE_WHEEL_SHORTCUT_IDS.zoomOut,
    category: SHORTCUT_CATEGORIES.editorNavigation.id,
    title: "shortcuts.editor.timelineZoomOut",
    keywords: "shortcuts.keywords.timelineZoomOut",
    scope: "editor",
    defaults: [{ key: "WHEELDOWN", modifiers: ["ALT", "SHIFT"] }],
  },
  {
    id: TIMELINE_WHEEL_SHORTCUT_IDS.multiLineLeft,
    category: SHORTCUT_CATEGORIES.editorNavigation.id,
    title: "shortcuts.editor.multiLineScrollLeft",
    keywords: "shortcuts.keywords.multiLineScrollLeft",
    scope: "editor",
    defaults: [{ key: "WHEELUP", modifiers: ["CTRL", "SHIFT"] }],
  },
  {
    id: TIMELINE_WHEEL_SHORTCUT_IDS.multiLineRight,
    category: SHORTCUT_CATEGORIES.editorNavigation.id,
    title: "shortcuts.editor.multiLineScrollRight",
    keywords: "shortcuts.keywords.multiLineScrollRight",
    scope: "editor",
    defaults: [{ key: "WHEELDOWN", modifiers: ["CTRL", "SHIFT"] }],
  },
];
/** The editor's categories, in the order the settings page lists them. */
const EDITOR_CATEGORIES: readonly ShortcutCategory[] = [
  SHORTCUT_CATEGORIES.workspace,
  SHORTCUT_CATEGORIES.editorEditing,
  SHORTCUT_CATEGORIES.editorNotes,
  SHORTCUT_CATEGORIES.editorSelection,
  SHORTCUT_CATEGORIES.editorClipboard,
  SHORTCUT_CATEGORIES.editorNavigation,
  SHORTCUT_CATEGORIES.editorPlayback,
  SHORTCUT_CATEGORIES.editorCurve,
  SHORTCUT_CATEGORIES.sampling,
];

// ------------------------------------------------------------------ shortcuts

/** `Save` writes the document this module saves. */
export const documentShortcuts: readonly EditorShortcutDefinition[] = [
  {
    id: "document.save",
    category: SHORTCUT_CATEGORIES.file.id,
    title: "shortcuts.editor.save",
    defaults: [{ key: "S", modifiers: ["CTRL"] }],
    scope: "app",
    when: (context) => context.documentOpen,
  },
];

/** Every editor shortcut, in the order the settings page lists them. */
export const EDITOR_SHORTCUTS: readonly EditorShortcutDefinition[] = [
  ...documentShortcuts,
  ...historyShortcuts,
  ...selectionShortcuts,
  ...eventLayerShortcuts,
  ...eventShortcuts,
  ...samplingShortcuts,
  ...trajectoryShortcuts,
  ...curveShortcuts,
  ...clipboardShortcuts,
  ...navigationShortcuts,
  ...playbackShortcuts,
  ...viewShortcuts,
  ...interactionShortcuts,
  ...multiLineShortcuts,
];
const EDITOR_SHORTCUT_IDS = new Set(EDITOR_SHORTCUTS.map((shortcut) => shortcut.id));

/** Registers the editor's categories and shortcuts; the editor calls this before it mounts. */
export function registerEditorShortcuts(): ShortcutDisposer {
  // The categories are created here, through the shortcut API, and the ids it
  // returns are what the declarations are registered with — a declaration only
  // names the category it belongs to. A toolbar action may have registered the
  // same category first (both surfaces share the playback/view label), so an
  // existing category is reused instead of being registered twice.
  const categoryIds = new Map<string, string>();
  const registrations: { dispose: ShortcutDisposer }[] = [];
  for (const category of EDITOR_CATEGORIES) {
    if (shortcuts.hasCategory(category.id)) {
      categoryIds.set(category.id, category.id);
      continue;
    }
    const registration = shortcuts.registerCategory({ ...category });
    categoryIds.set(category.id, registration.id);
    registrations.push(registration);
  }
  const disposers = EDITOR_SHORTCUTS.map((shortcut) =>
    shortcuts.registerShortcut(registryDefinition(shortcut, categoryIds)),
  );
  return () => {
    for (const dispose of disposers) {
      dispose();
    }
    for (const registration of registrations) {
      registration.dispose();
    }
  };
}

/**
 * The registry's shape: the declared category key resolved to the id the API
 * returned, and `enabledFor` left with the editor's own matcher.
 */
function registryDefinition(
  shortcut: EditorShortcutDefinition,
  categoryIds: ReadonlyMap<string, string>,
): ShortcutDefinition {
  const definition: ShortcutDefinition = {
    id: shortcut.id,
    category: categoryIds.get(shortcut.category) ?? shortcut.category,
    title: shortcut.title,
    defaults: shortcut.defaults,
    scope: shortcut.scope,
  };
  if (shortcut.keywords) {
    definition.keywords = shortcut.keywords;
  }
  if (shortcut.shared) {
    definition.shared = shortcut.shared;
  }
  if (shortcut.passive) {
    definition.passive = shortcut.passive;
  }
  if (shortcut.when) {
    definition.when = shortcut.when;
  }
  return definition;
}

/** One editor binding that names a particular trigger key. */
interface EditorCandidate {
  readonly shortcut: EditorShortcutDefinition;
  readonly binding: Shortcut;
  readonly keyCount: number;
}

let editorIndexVersion = -1;
let editorIndex: ReadonlyMap<string, readonly EditorCandidate[]> = new Map();

/**
 * Editor bindings that can answer one trigger key.
 *
 * The editor table is static, but the profile is not: the index is rebuilt only
 * when the registry version changes, so a key press examines the handful of
 * bindings that name its key instead of every declaration.
 */
function editorCandidates(eventKey: string): readonly EditorCandidate[] {
  const version = shortcuts.getVersion();
  if (version !== editorIndexVersion) {
    const next = new Map<string, EditorCandidate[]>();
    for (const shortcut of EDITOR_SHORTCUTS) {
      for (const binding of shortcuts.bindingsOf(shortcut.id)) {
        const keys = shortcutKeys(binding);
        for (const key of keys) {
          const list = next.get(key);
          const candidate: EditorCandidate = {
            shortcut,
            binding,
            keyCount: keys.length,
          };
          if (list) {
            list.push(candidate);
          } else {
            next.set(key, [candidate]);
          }
        }
      }
    }
    editorIndex = next;
    editorIndexVersion = version;
  }
  return editorIndex.get(eventKey) ?? [];
}

/**
 * The editor action `event` triggers, or `undefined`.
 *
 * The declaration's scope and `when` rule are evaluated first, then the editor's
 * own surface/selection predicate. A longer held-key chord wins over a shorter
 * binding; declaration order breaks a tie. Every binding the user gave the
 * command counts — not just the default one.
 */
export function matchEditorShortcut(
  event: ShortcutEventLike,
  context: EditorShortcutContext,
  shortcutContext: ShortcutContext,
): string | undefined {
  const held = heldShortcutKeys();
  let winner: { id: string; keyCount: number } | undefined;
  for (const { shortcut, binding, keyCount } of editorCandidates(shortcutKey(event))) {
    if (shortcut.passive) {
      continue;
    }
    if (!shortcutScopeAvailable(shortcut.scope, shortcutContext)) {
      continue;
    }
    if (!(shortcut.when?.(shortcutContext) ?? true)) {
      continue;
    }
    if (shortcut.surface && shortcut.surface !== context.surface) {
      continue;
    }
    if (!(shortcut.enabledFor?.(context) ?? true)) {
      continue;
    }
    if (!matches(event, binding, held)) {
      continue;
    }
    if (!winner || keyCount > winner.keyCount) {
      winner = { id: shortcut.id, keyCount };
    }
  }
  return winner?.id;
}

/** Whether an editor action stays active until its key is released. */
export function holdsEditorShortcut(id: string): boolean {
  return EDITOR_SHORTCUTS.some((shortcut) => shortcut.id === id && shortcut.hold === true);
}

/** Match one passive editor gesture without dispatching it as a command. */
export function matchesEditorShortcut(
  id: string,
  event: ShortcutEventLike,
  context: EditorShortcutContext,
  shortcutContext: ShortcutContext,
): boolean {
  const shortcut = EDITOR_SHORTCUTS.find((candidate) => candidate.id === id);
  if (!shortcut || !shortcutScopeAvailable(shortcut.scope, shortcutContext)) {
    return false;
  }
  if (!(shortcut.when?.(shortcutContext) ?? true)) {
    return false;
  }
  if (shortcut.surface && shortcut.surface !== context.surface) {
    return false;
  }
  if (!(shortcut.enabledFor?.(context) ?? true)) {
    return false;
  }
  const held = heldShortcutKeys();
  return shortcuts.bindingsOf(id).some((binding) => matches(event, binding, held));
}

/**
 * Match a passive modifier binding while a pointer gesture is in progress.
 *
 * A bare modifier normally matches its own keyboard event. Pointer gestures
 * need the same binding to be evaluated against the click, so this helper
 * retries the configured bare modifier as the synthetic trigger while keeping
 * the pointer's modifier state and the editor scope checks intact.
 */
export function matchesEditorModifierShortcut(
  id: string,
  event: ShortcutEventLike,
  context: EditorShortcutContext,
  shortcutContext: ShortcutContext,
): boolean {
  if (matchesEditorShortcut(id, event, context, shortcutContext)) {
    return true;
  }
  return ["Control", "Alt", "Shift", "Meta"].some((key) =>
    matchesEditorShortcut(id, { ...event, key }, context, shortcutContext),
  );
}

/**
 * Matches a registered shell/extension shortcut after the editor-specific table
 * has had first refusal. The returned definition carries its own direct runner.
 *
 * Candidate scopes are filtered by the live context and the most specific scope
 * wins; inside one scope a longer held-key chord wins, then registration order.
 */
export function matchRegisteredShortcut(
  event: ShortcutEventLike,
  context: ShortcutContext,
): ShortcutDefinition | undefined {
  const held = heldShortcutKeys();
  let winner: { definition: ShortcutDefinition; priority: number; keyCount: number } | undefined;
  for (const view of shortcuts.viewsForEventKey(shortcutKey(event))) {
    if (EDITOR_SHORTCUT_IDS.has(view.id)) {
      continue;
    }
    const definition = shortcuts.definition(view.id);
    if (!definition || definition.passive || definition.enabled?.() === false) {
      continue;
    }
    const scope = definition.scope;
    if (!shortcutScopeAvailable(scope, context)) {
      continue;
    }
    if (!(definition.when?.(context) ?? true)) {
      continue;
    }
    for (const binding of view.bindings) {
      if (!matches(event, binding, held)) {
        continue;
      }
      const priority = shortcutScopePriority(scope);
      const keyCount = shortcutKeys(binding).length;
      if (
        !winner ||
        priority > winner.priority ||
        (priority === winner.priority && keyCount > winner.keyCount)
      ) {
        winner = { definition, priority, keyCount };
      }
    }
  }
  return winner?.definition;
}

/**
 * The main binding of one editor action, for the handlers that check a single
 * key. `undefined` means the action is not registered — handlers skip the event
 * rather than treating it as unmatched text.
 */
export function editorShortcut(action: string): Shortcut | undefined {
  return shortcuts.primaryOf(action);
}
