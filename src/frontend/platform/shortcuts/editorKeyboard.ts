/**
 * The application's keyboard dispatcher.
 *
 * One capture-phase listener evaluates the live context, lets editor commands
 * take first refusal when the editor workspace is active, then falls back to
 * registered app, instrument, workspace, and extension commands. Individual
 * modules declare scopes instead of installing their own window listeners.
 */
import type { ResourceScope } from "../../../core/utils/resourceScope.ts";
import {
  holdsEditorShortcut,
  matchEditorShortcut,
  matchRegisteredShortcut,
} from "../../../core/edit/shortcuts/shortcutCatalog.ts";
import type { EditorShortcutArea } from "../../../core/edit/shortcuts/declarations.ts";
import type { Shortcut } from "../../../core/shortcuts/types.ts";
import { matches, released, shortcutKey } from "../../../core/shortcuts/keyMatching.ts";
import {
  clearShortcutKeys,
  heldShortcutKeys,
  pressShortcutKey,
  releaseShortcutKey,
} from "../../../core/shortcuts/inputKeys.ts";
import type {
  PrefixSequenceModifier,
  PrefixSequenceSubmission,
  PrefixSequenceTokenReader,
} from "../../../core/shortcuts/prefixSequence.ts";
import { normalizeShortcutKey } from "../../../core/shortcuts/keys.ts";
import { createEditorScriptGestureBridge } from "../extensionShortcutBridge.ts";
import { isWindowBlur, releaseShortcutFocus } from "./focus.ts";
import {
  fixedCancelAction,
  resolveEditorShortcutArea,
  runEditorKeyboardAction,
  runEditorShortcutRelease,
  type EditorKeyboardActionDependencies,
  type KeyboardActionEvent,
} from "../../../core/edit/operations/keyboard.ts";
import { shortcutRegistry } from "../../../core/shortcuts/registry.ts";
import { deferPlainZMovement } from "../../../core/edit/timeline/dragPrekey.ts";
import { SHORTCUT_DISPATCHED_EVENT } from "../../../core/shell/shellEventNames.ts";
import { registerCanvasShortcutBindings } from "./canvasShortcuts.ts";
import { registerTransportShortcuts } from "./playbackKeys.ts";
import { readShortcutContext } from "./shortcutContext.ts";
import { claimKey } from "./keyClaims.ts";
import type { CanvasShortcutTarget } from "./canvasShortcuts.ts";
import type { Timeline } from "../../screens/editor/workspace/timeline/surface/timeline.ts";

export interface EditorKeyboardBindingDependencies extends Omit<
  EditorKeyboardActionDependencies,
  "timeline"
> {
  timeline: Pick<
    Timeline,
    "viewport" | "gestures" | "eventTypes" | "addAtCursor" | "cancelPlacement" | "quickPickAtCursor"
  >;
  scope: ResourceScope;
  batchControlsActive: () => boolean;
  /** The curve trajectory surface owns the editor stage. */
  curveModeActive: () => boolean;
  /** The sampling pane owns the workspace and its local apply/cancel keys. */
  samplingActive: () => boolean;
  canvasTarget: (event: Event) => CanvasShortcutTarget | null;
  activeCanvasTarget: () => CanvasShortcutTarget | null;
  clearCanvasTarget: () => void;
  invalidate: () => void;
  /** Hide the line-information overlay when the window loses focus. */
  hideLineInfo: () => void;
  /**
   * Give a live draft first refusal on undo/redo.
   *
   * The curve trajectory editor keeps its own stroke history; without this,
   * Ctrl+Z would also undo the chart underneath it.
   */
  claimDraftShortcut?: (event: KeyboardEvent) => boolean;
  /** Configure one passive prefix sequence handled by the dispatcher. */
  prefixSequenceShortcut: PrefixSequenceShortcutBinding;
}

/** A generic prefix-sequence binding whose result is interpreted by its owner. */
export interface PrefixSequenceShortcutBinding {
  readonly id: string;
  readonly submit: (submission: PrefixSequenceSubmission) => void;
  readonly tokenOf?: PrefixSequenceTokenReader;
}

/** Stable identity for one physical input across its down and up events. */
function inputIdentity(event: KeyboardEvent | PointerEvent): string {
  return ("code" in event ? event.code : "") || shortcutKey(event);
}

/** Track a key or mouse button as held before shortcut matching reads it. */
function trackInputDown(event: KeyboardEvent | PointerEvent): void {
  const token = shortcutKey(event);
  if (token.startsWith("MOUSE") || !["CTRL", "ALT", "SHIFT", "META"].includes(token)) {
    pressShortcutKey(inputIdentity(event), token);
  }
}

/** Release one physical input after its key-up or pointer-up. */
function trackInputUp(event: KeyboardEvent | PointerEvent): void {
  releaseShortcutKey(inputIdentity(event));
}

/** Resolve the configured bare modifier for one prefix-sequence shortcut. */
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

/** Registers the one keyboard dispatcher and its pointer/wheel canvas routing. */
export function registerEditorKeyboardBindings(deps: EditorKeyboardBindingDependencies): void {
  const gestureBridge = createEditorScriptGestureBridge();
  deps.scope.add(() => gestureBridge.cancel());
  const keyboardDeps: EditorKeyboardActionDependencies = {
    ...deps,
    timeline: {
      get division() {
        return deps.timeline.viewport.division;
      },
      get gridCount() {
        return deps.timeline.viewport.gridCount;
      },
      get eventTypes() {
        return deps.timeline.eventTypes;
      },
      quickPickAtCursor: () => deps.timeline.quickPickAtCursor(),
      get eventInteraction() {
        return deps.timeline.gestures.eventInteraction;
      },
      addAtCursor: (type) => deps.timeline.addAtCursor(type),
      cancelPlacement: () => deps.timeline.cancelPlacement(),
    },
  };

  const runShortcut = (id: string, input: unknown): void => {
    const invocation = input as {
      event: KeyboardActionEvent;
      area?: Parameters<typeof runEditorKeyboardAction>[2];
    };
    const registered = shortcutRegistry.definition(id);
    if (registered?.run) {
      void registered.run(invocation);
      return;
    }
    void runEditorKeyboardAction(
      invocation.event,
      id,
      invocation.area ?? deps.getSession().focus,
      keyboardDeps,
    );
  };

  /** Editor actions that are active until their starting key is released. */
  const heldShortcuts: { id: string; binding: Shortcut; area: EditorShortcutArea }[] = [];
  /**
   * A plain Z tap waiting for key-up.
   *
   * Holding Z must not nudge a Hold while it is only being armed as the drag
   * prekey. A pointer-down cancels the pending tap; releasing Z without a
   * pointer gesture runs the original movement action once.
   */
  let deferredZ: {
    readonly physical: string;
    readonly action: string;
    readonly area: EditorShortcutArea;
    readonly repeated: boolean;
  } | null = null;

  /** End held actions, optionally only the one whose key released. */
  const releaseHeldShortcuts = (event?: KeyboardEvent): void => {
    for (const held of [...heldShortcuts]) {
      if (event && !released(event, held.binding)) {
        continue;
      }
      const index = heldShortcuts.indexOf(held);
      if (index >= 0) {
        heldShortcuts.splice(index, 1);
      }
      runEditorShortcutRelease(held.id, keyboardDeps);
    }
  };
  deps.scope.add(() => releaseHeldShortcuts());

  registerTransportShortcuts({
    scope: deps.scope,
    hideLineInfo: deps.hideLineInfo,
  });

  deps.scope.listen(
    window,
    "keydown",
    (event) => {
      const context = readShortcutContext(event.target);
      if (context.capturing || context.modal === "urgent") {
        // The recorder and urgent dialogs own their input; a key they capture
        // must not leak into the next chord the editor sees.
        clearShortcutKeys();
        gestureBridge.cancel();
        return;
      }
      trackInputDown(event);
      const target = event.target as HTMLElement | null;
      if (
        context.modal === "none" &&
        (claimKey(event, context) || deps.claimDraftShortcut?.(event))
      ) {
        gestureBridge.cancel();
        event.preventDefault();
        return;
      }
      if (
        context.documentOpen &&
        !context.atHome &&
        context.modal === "none" &&
        !context.textEntry &&
        context.surface === null &&
        gestureBridge.handleEscape(event)
      ) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }

      let area: EditorShortcutArea = "notes";
      let editorAction: string | undefined;
      let surface: Parameters<typeof matchEditorShortcut>[1]["surface"];
      if (context.documentOpen && context.modal === "none") {
        const { timeline } = deps;
        const session = deps.getSession();
        const eventCanvas = deps.canvasTarget(event);
        const activeCanvas = deps.activeCanvasTarget();
        const canvas = eventCanvas ?? activeCanvas;
        area = resolveEditorShortcutArea(
          eventCanvas?.area,
          timeline.gestures.hoverArea,
          activeCanvas?.area,
          session.focus,
        );
        surface = timeline.gestures.hoverArea ? "timeline" : canvas?.surface;
        const hasMultiSelection =
          [...(session.multiLineSelection?.values() ?? [])].some((values) => values.size) ||
          [...(session.multiEventSelection?.values() ?? [])].some((values) => values.size);
        const hasSelection = Boolean(
          session.selection.size || session.eventSelection.size || hasMultiSelection,
        );
        const hasEventSelection = Boolean(
          session.eventSelection.size ||
          [...(session.multiEventSelection?.values() ?? [])].some((values) => values.size),
        );
        const hasPendingPlacement = Boolean(
          timeline.gestures.pendingHold || timeline.gestures.eventInteraction.pending,
        );
        const samplingActive = deps.samplingActive();
        const curveMode = deps.curveModeActive();
        const fixedCancel =
          !context.textEntry && context.surface === null && !context.atHome
            ? fixedCancelAction(event, {
                hasPendingPlacement,
                hasSelection,
                samplingActive,
                curveMode,
                batchActive: deps.batchControlsActive(),
              })
            : undefined;
        editorAction =
          fixedCancel ??
          matchEditorShortcut(
            event,
            {
              area,
              hasSelection,
              hasPendingPlacement,
              hasEventSelection,
              samplingActive,
              surface,
              curveMode,
            },
            context,
          );
      }
      const registered = editorAction ? undefined : matchRegisteredShortcut(event, context);
      const scope = editorAction
        ? (shortcutRegistry.definition(editorAction)?.scope ?? "editor")
        : (registered?.scope ?? "editor");
      if (
        context.modal === "none" &&
        deps.batchControlsActive() &&
        scope !== "app" &&
        scope !== "instrument"
      ) {
        gestureBridge.cancel();
        event.preventDefault();
        return;
      }
      const shortcutId = editorAction ?? registered?.id ?? "";
      if (shortcutId) {
        gestureBridge.cancel();
      } else if (
        context.documentOpen &&
        !context.atHome &&
        context.modal === "none" &&
        !context.textEntry &&
        context.surface === null
      ) {
        const gesture = gestureBridge.handleKeyDown(
          event,
          {
            prefix: configuredPrefix(deps.prefixSequenceShortcut.id),
            tokenOf: deps.prefixSequenceShortcut.tokenOf,
            submit: deps.prefixSequenceShortcut.submit,
          },
          heldShortcutKeys(),
        );
        if (gesture.handled) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
      } else {
        gestureBridge.cancel();
      }
      if (shortcutId) {
        window.dispatchEvent(new Event(SHORTCUT_DISPATCHED_EVENT));
      }
      if (editorAction && !event.repeat && holdsEditorShortcut(editorAction)) {
        const binding = shortcutRegistry
          .bindingsOf(editorAction)
          .find((candidate) => matches(event, candidate));
        if (binding && !heldShortcuts.some((held) => held.id === editorAction)) {
          heldShortcuts.push({ id: editorAction, binding, area });
        }
      }
      // Z doubles as the drag prekey. Do not commit its movement action on
      // key-down: wait for key-up, and let a pointer-down cancel the tap.
      if (editorAction && deferPlainZMovement(editorAction, event)) {
        deferredZ = {
          physical: inputIdentity(event),
          action: editorAction,
          area,
          repeated: event.repeat || false,
        };
        event.preventDefault();
        return;
      }
      if (editorAction) {
        deferredZ = null;
      }
      if (
        shortcutId ||
        (!context.textEntry &&
          context.surface !== "menu" &&
          context.surface !== "dialog" &&
          ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key))
      ) {
        releaseShortcutFocus(target);
      }
      const input = {
        event: event as KeyboardActionEvent,
        area,
        surface,
      };
      if (registered?.run) {
        event.preventDefault();
        event.stopPropagation();
        void registered.run(input);
      } else if (editorAction) {
        void runEditorKeyboardAction(input.event, editorAction, area, keyboardDeps);
      }
    },
    true,
  );
  deps.scope.listen(
    window,
    "keyup",
    (event) => {
      trackInputUp(event);
      releaseHeldShortcuts(event);
      if (deferredZ && deferredZ.physical === inputIdentity(event)) {
        const pending = deferredZ;
        deferredZ = null;
        const context = readShortcutContext(event.target);
        if (
          !pending.repeated &&
          !context.capturing &&
          context.modal === "none" &&
          !context.textEntry &&
          context.surface === null
        ) {
          void runEditorKeyboardAction(
            event as KeyboardActionEvent,
            pending.action,
            pending.area,
            keyboardDeps,
          );
        }
      }
      if (
        deps.timeline.gestures.clipboardMode?.keepTime ||
        deps.timeline.gestures.clipboardMode?.mirror
      ) {
        deps.timeline.gestures.clipboardMode = {};
        deps.invalidate();
      }
      const context = readShortcutContext(event.target);
      if (
        context.capturing ||
        context.modal !== "none" ||
        context.atHome ||
        !context.documentOpen ||
        context.textEntry ||
        context.surface !== null
      ) {
        gestureBridge.cancel();
        return;
      }
      const gesture = gestureBridge.handleKeyUp(event, {
        prefix: configuredPrefix(deps.prefixSequenceShortcut.id),
        tokenOf: deps.prefixSequenceShortcut.tokenOf,
        submit: deps.prefixSequenceShortcut.submit,
      });
      if (gesture.handled) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    true,
  );
  deps.scope.listen(
    window,
    "blur",
    (event) => {
      // Capture-phase focus events also reach the window for child elements.
      // Only the window itself losing focus should cancel held input.
      if (!isWindowBlur(event.target, window)) {
        return;
      }
      clearShortcutKeys();
      releaseHeldShortcuts();
      deferredZ = null;
      gestureBridge.cancel();
    },
    true,
  );
  deps.scope.listen(
    document,
    "visibilitychange",
    () => {
      if (document.visibilityState === "hidden") {
        deferredZ = null;
        clearShortcutKeys();
        gestureBridge.cancel();
      }
    },
    true,
  );
  // Held pointer buttons are tracked before the canvas matcher runs, so a
  // right-click can complete `E+MOUSE2` and a keyboard trigger can see a held
  // button. Pointer-up and pointer-cancel release the same physical identity.
  deps.scope.listen(
    window,
    "pointerdown",
    (event) => {
      deferredZ = null;
      gestureBridge.cancelSequencesOnly();
      const context = readShortcutContext(event.target);
      if (context.capturing || context.modal === "urgent") {
        clearShortcutKeys();
        return;
      }
      trackInputDown(event);
    },
    true,
  );
  deps.scope.listen(window, "pointerup", (event) => trackInputUp(event), true);
  deps.scope.listen(window, "pointercancel", (event) => trackInputUp(event), true);
  // Wheel chords (Ctrl+Wheel line switch, Alt+Wheel scrub, Ctrl+Shift+Wheel multi-line)
  // cancel any in-flight hold-modifier digit sequence so releasing the modifier later
  // never submits stale digits.
  deps.scope.listen(
    window,
    "wheel",
    () => {
      gestureBridge.cancelSequencesOnly();
    },
    { capture: true, passive: true },
  );
  registerCanvasShortcutBindings({
    scope: deps.scope,
    batchControlsActive: deps.batchControlsActive,
    getSession: deps.getSession,
    canvasTarget: deps.canvasTarget,
    clearCanvasTarget: deps.clearCanvasTarget,
    runShortcut,
  });
}
