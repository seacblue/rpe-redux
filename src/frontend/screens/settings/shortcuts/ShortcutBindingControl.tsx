/**
 * Reusable shortcut binding control and capture-modal session shared by the
 * Settings shortcut editor and standalone compact surfaces.
 *
 * Every instance reads and writes the single `shortcutRegistry`, so changes
 * made in standalone controls and in Settings stay bidirectionally synced and
 * share the exact same key-capture state machine (`shortcutCapture.ts`),
 * conflict tooltips, and persistence.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../design/components/button/IconButton.tsx";
import { Icon } from "../../../../design/components/icon/Icon.tsx";
import { KbdParts, ShortcutBindings } from "../../../../design/components/keyboardHint/Kbd.tsx";
import { shortcutStroke } from "../../../../design/components/keyboardHint/shortcutChips.ts";
import { KeyboardCaptureModal } from "../../../../design/components/modal/KeyboardCaptureModal.tsx";
import { reportValidationIssues } from "../../../../design/patterns/validationFeedback.ts";
import { canonicalText, shortcutConflictKey } from "../../../../core/shortcuts/keys.ts";
import { shortcutRegistry as shortcuts } from "../../../../core/shortcuts/registry.ts";
import type { Shortcut, ShortcutView } from "../../../../core/shortcuts/types.ts";
import { useTranslation } from "../../../../i18n/react.ts";
import { setShortcutRecording } from "./recordingState.ts";
import {
  advanceShortcutCapture,
  createShortcutCaptureState,
  isNewNonModifierKeydown,
} from "./shortcutCapture.ts";
import { useShortcuts } from "./useShortcuts.ts";

/** Resolve the localized names of commands that share one binding. */
function conflictLabels(
  ids: readonly string[],
  views: readonly ShortcutView[],
  tRaw: (key: string) => string,
): string[] {
  return ids
    .map((id) => views.find((candidate) => candidate.id === id))
    .filter((candidate): candidate is ShortcutView => candidate !== undefined)
    .map((conflict) => tRaw(conflict.title));
}

/** Shared capture-modal state and actions driving one or many shortcut controls. */
export interface ShortcutCaptureSession {
  readonly recording: string | null;
  readonly recordingOpen: boolean;
  readonly recordingBinding: Shortcut | null;
  readonly bindingIndex: number | null;
  readonly candidatePreview: Shortcut | null;
  readonly pendingShortcut: Shortcut | null;
  readonly recordingTitle: string;
  startRecording(shortcutId: string, index: number | null): void;
  stopRecording(): void;
  saveShortcut(anchor?: HTMLElement | null): void;
  removeBinding(): void;
}

/**
 * Manage the transient capture-modal session for rebinding registered shortcuts.
 *
 * The dialog keeps its last rendered title and preview during exit animation
 * while `recordingOpen` turns false; only keyboard ownership and the capture
 * state machine clear immediately.
 */
export function useShortcutCaptureSession(
  allViews: readonly ShortcutView[],
  fallbackLabel?: string,
): ShortcutCaptureSession {
  const { t, tRaw } = useTranslation();
  const [recording, setRecording] = useState<string | null>(null);
  const [recordingOpen, setRecordingOpen] = useState(false);
  const [recordingBinding, setRecordingBinding] = useState<Shortcut | null>(null);
  const [bindingIndex, setBindingIndex] = useState<number | null>(null);
  const [candidatePreview, setCandidatePreview] = useState<Shortcut | null>(null);
  const [pendingShortcut, setPendingShortcut] = useState<Shortcut | null>(null);
  const captureState = useRef(createShortcutCaptureState());
  const pendingShortcutRef = useRef<Shortcut | null>(null);
  const [recordingToken] = useState<symbol>(() => Symbol("shortcut-capture-session"));
  /** Guards handlers that may still run between closing the dialog and cleanup. */
  const recordingOpenRef = useRef(false);

  const targetRegistered =
    recording !== null && allViews.some((candidate) => candidate.id === recording);
  const effectiveRecordingOpen = recordingOpen && targetRegistered;

  // Release this session's recording lock token only when the active session itself unmounts.
  useEffect(() => {
    return () => {
      if (recordingOpenRef.current) {
        recordingOpenRef.current = false;
        setShortcutRecording(false, recordingToken);
      }
    };
  }, [recordingToken]);

  /** End the capture session while keeping the dialog's last rendered values for exit fade. */
  const stopRecording = useCallback(() => {
    captureState.current = createShortcutCaptureState();
    const wasRecording = recordingOpenRef.current;
    recordingOpenRef.current = false;
    if (wasRecording) {
      setShortcutRecording(false, recordingToken);
    }
    setRecordingOpen(false);
    pendingShortcutRef.current = null;
  }, [recordingToken]);

  /** Begin capturing the next keyboard, pointer, or wheel input for one shortcut slot. */
  const startRecording = useCallback(
    (shortcutId: string, index: number | null) => {
      captureState.current = createShortcutCaptureState();
      recordingOpenRef.current = true;
      setShortcutRecording(true, recordingToken);
      setCandidatePreview(null);
      setPendingShortcut(null);
      pendingShortcutRef.current = null;
      setRecordingBinding(
        index === null ? null : (shortcuts.bindingsOf(shortcutId)[index] ?? null),
      );
      setBindingIndex(index);
      setRecording(shortcutId);
      setRecordingOpen(true);
    },
    [recordingToken],
  );

  /** Write the captured shortcut into its slot, or show why the registry refused it. */
  const saveShortcut = useCallback(
    (anchor?: HTMLElement | null) => {
      if (!effectiveRecordingOpen || recording === null) {
        return;
      }
      const report = (message: string) => {
        const modal = anchor?.closest<HTMLElement>("dialog, [role='dialog']");
        const preview =
          modal?.querySelector<HTMLElement>(".redux-shortcut-recording-preview") ?? anchor ?? null;
        reportValidationIssues(anchor ?? null, [{ control: preview, message }]);
      };
      const shortcut = pendingShortcut;
      if (shortcut === null) {
        if (bindingIndex === null) {
          report(tRaw("shortcuts.error.emptyBinding"));
          return;
        }
        stopRecording();
        return;
      }
      const current = shortcuts.bindingsOf(recording);
      const original = bindingIndex === null ? undefined : current[bindingIndex];
      if (original && canonicalText(original) === canonicalText(shortcut)) {
        stopRecording();
        return;
      }
      const result =
        bindingIndex === null
          ? shortcuts.addBinding(recording, shortcut)
          : shortcuts.replaceBinding(recording, bindingIndex, shortcut);
      if (result.ok) {
        stopRecording();
        return;
      }
      report(tRaw(result.error ?? "shortcuts.error.invalidShortcut"));
    },
    [bindingIndex, effectiveRecordingOpen, pendingShortcut, recording, stopRecording, tRaw],
  );

  // Capture keyboard, pointer, and wheel input while recording is open.
  useEffect(() => {
    if (!effectiveRecordingOpen || recording === null) {
      if (recordingOpenRef.current) {
        captureState.current = createShortcutCaptureState();
        recordingOpenRef.current = false;
        setShortcutRecording(false, recordingToken);
        pendingShortcutRef.current = null;
      }
      return;
    }
    const activeTargetId = recording;
    const unsubscribeTarget = shortcuts.subscribe(() => {
      if (!shortcuts.has(activeTargetId)) {
        stopRecording();
      }
    });
    const fromActions = (target: EventTarget | null): boolean =>
      target instanceof Element && Boolean(target.closest("[data-shortcut-actions]"));
    const commit = (shortcut: Shortcut) => {
      pendingShortcutRef.current = shortcut;
      setPendingShortcut(shortcut);
      setCandidatePreview(shortcut);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (!recordingOpenRef.current) {
        return;
      }
      if (fromActions(event.target) && event.key !== "Escape") {
        return;
      }
      event.stopPropagation();
      event.preventDefault();
      if (isNewNonModifierKeydown(captureState.current, event)) {
        pendingShortcutRef.current = null;
        setPendingShortcut(null);
      }
      const transition = advanceShortcutCapture(captureState.current, {
        type: "keydown",
        event,
      });
      captureState.current = transition.state;
      if (transition.cancelled) {
        stopRecording();
        return;
      }
      if (pendingShortcutRef.current === null) {
        setCandidatePreview(transition.state.preview);
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (!recordingOpenRef.current) {
        return;
      }
      if (fromActions(event.target) && event.key !== "Escape") {
        return;
      }
      event.stopPropagation();
      event.preventDefault();
      const transition = advanceShortcutCapture(captureState.current, {
        type: "keyup",
        event,
      });
      captureState.current = transition.state;
      if (transition.commit && pendingShortcutRef.current === null) {
        commit(transition.commit);
      } else if (pendingShortcutRef.current === null && transition.state.preview) {
        setCandidatePreview(transition.state.preview);
      } else if (pendingShortcutRef.current === null) {
        setCandidatePreview(null);
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!recordingOpenRef.current) {
        return;
      }
      if (fromActions(event.target)) {
        return;
      }
      event.stopPropagation();
      event.preventDefault();
      pendingShortcutRef.current = null;
      setPendingShortcut(null);
      const transition = advanceShortcutCapture(captureState.current, {
        type: "pointerdown",
        event,
      });
      captureState.current = transition.state;
      setCandidatePreview(transition.state.preview);
    };
    const onPointerUp = (event: PointerEvent) => {
      if (!recordingOpenRef.current) {
        return;
      }
      if (!captureState.current.pressedKeys.some((key) => key.startsWith("MOUSE"))) {
        return;
      }
      event.stopPropagation();
      event.preventDefault();
      const transition = advanceShortcutCapture(captureState.current, {
        type: "pointerup",
        event,
      });
      captureState.current = transition.state;
      if (transition.commit) {
        commit(transition.commit);
      } else if (transition.state.preview) {
        setCandidatePreview(transition.state.preview);
      }
    };
    const onWheel = (event: WheelEvent) => {
      if (!recordingOpenRef.current) {
        return;
      }
      if (fromActions(event.target)) {
        return;
      }
      event.stopPropagation();
      event.preventDefault();
      const transition = advanceShortcutCapture(captureState.current, {
        type: "wheel",
        event,
      });
      captureState.current = transition.state;
      if (transition.commit) {
        commit(transition.commit);
      }
    };
    const onWindowBlur = (event: FocusEvent) => {
      if (event.target === window) {
        stopRecording();
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        stopRecording();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("pointerup", onPointerUp, true);
    window.addEventListener("wheel", onWheel, { capture: true, passive: false });
    window.addEventListener("blur", onWindowBlur, true);
    document.addEventListener("visibilitychange", onVisibilityChange, true);
    return () => {
      unsubscribeTarget();
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("pointerup", onPointerUp, true);
      window.removeEventListener("wheel", onWheel, { capture: true });
      window.removeEventListener("blur", onWindowBlur, true);
      document.removeEventListener("visibilitychange", onVisibilityChange, true);
    };
  }, [effectiveRecordingOpen, recording, recordingToken, stopRecording]);

  /** Delete the binding currently being re-recorded. */
  const removeBinding = useCallback(() => {
    if (!effectiveRecordingOpen || recording === null || bindingIndex === null) {
      return;
    }
    shortcuts.removeBinding(recording, bindingIndex);
    stopRecording();
  }, [bindingIndex, effectiveRecordingOpen, recording, stopRecording]);

  const recordingView = recording ? allViews.find((view) => view.id === recording) : null;
  const recordingLabel = recordingView
    ? tRaw(recordingView.title)
    : (fallbackLabel ?? recording ?? "");
  const recordingTitle =
    recording === null
      ? ""
      : bindingIndex === null
        ? t("shortcuts.recordingOverlayAdd", { action: recordingLabel })
        : t("shortcuts.recordingOverlayRebind", { action: recordingLabel });

  return {
    recording,
    recordingOpen: effectiveRecordingOpen,
    recordingBinding,
    bindingIndex,
    candidatePreview,
    pendingShortcut,
    recordingTitle,
    startRecording,
    stopRecording,
    saveShortcut,
    removeBinding,
  };
}

/** Shared capture modal rendered once per list (Settings) or per standalone control. */
export function ShortcutCaptureDialog({ session }: { readonly session: ShortcutCaptureSession }) {
  const { t } = useTranslation();
  return (
    <KeyboardCaptureModal
      open={session.recordingOpen}
      title={session.recordingTitle}
      onCancel={session.stopRecording}
      actionsProps={{ "data-shortcut-actions": "" }}
      actions={
        <>
          {session.bindingIndex !== null && (
            <Button variant="danger" onClick={session.removeBinding}>
              {t("shortcuts.delete")}
            </Button>
          )}
          <Button variant="outlined" onClick={session.stopRecording}>
            {t("shortcuts.cancel")}
          </Button>
          <Button
            variant="solid"
            data-validation-state={
              session.bindingIndex === null && session.pendingShortcut === null
                ? "incomplete"
                : undefined
            }
            onClick={(event) => session.saveShortcut(event.currentTarget)}
          >
            {t("shortcuts.save")}
          </Button>
        </>
      }
    >
      {session.bindingIndex !== null && (
        <div className="redux-shortcut-recording-current">
          <span>{t("shortcuts.currentBindingsLabel")}</span>
          <div className="redux-shortcut-recording-bindings">
            {session.recordingBinding ? (
              <ShortcutBindings bindings={[session.recordingBinding]} />
            ) : (
              <kbd>—</kbd>
            )}
          </div>
        </div>
      )}
      <div className="redux-shortcut-recording-preview" aria-live="polite" aria-atomic="true">
        {session.candidatePreview ? (
          <ShortcutBindings bindings={[session.candidatePreview]} />
        ) : (
          <span aria-hidden="true" />
        )}
      </div>
    </KeyboardCaptureModal>
  );
}

/** Props for the reusable shortcut binding control. */
export interface ShortcutBindingControlProps {
  /** Registered shortcut id in `shortcutRegistry`. */
  readonly shortcutId: string;
  /** Optional fallback title displayed in the capture modal if the shortcut has no title. */
  readonly fallbackLabel?: string;
  /** Compact standalone styling for tight header layouts. */
  readonly compact?: boolean;
  /** Custom label for the empty-state bind button in compact mode. */
  readonly emptyLabel?: string;
  /** Extra CSS classes on the container element. */
  readonly className?: string;
  /**
   * Optional shared capture session owned by a parent list (`ShortcutsSettings`).
   * Omit to let this control host its own capture session and modal dialog.
   */
  readonly captureSession?: ShortcutCaptureSession;
  /** Optional pre-read snapshot of all shortcut views to avoid duplicate subscriptions. */
  readonly allViews?: readonly ShortcutView[];
}

/** Renders the interactive binding chips, add button, and reset action for one shortcut. */
function ShortcutBindingActions({
  shortcutId,
  view,
  allViews,
  compact,
  emptyLabel,
  className,
  session,
}: {
  readonly shortcutId: string;
  readonly view: ShortcutView;
  readonly allViews: readonly ShortcutView[];
  readonly compact: boolean;
  readonly emptyLabel?: string;
  readonly className?: string;
  readonly session: ShortcutCaptureSession;
}) {
  const { t, tRaw } = useTranslation();
  const rootClassName = [
    "redux-shortcut-actions",
    compact ? "redux-shortcut-binding-control is-compact" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={rootClassName} data-shortcut-control={shortcutId}>
      {compact && view.bindings.length === 0 ? (
        <Button
          type="button"
          size="sm"
          variant="outlined"
          className="redux-shortcut-empty-trigger"
          data-shortcut-empty-trigger="true"
          onClick={() => session.startRecording(view.id, null)}
        >
          <Icon name="keyboard" size={14} />
          <span>{emptyLabel ?? t("shortcuts.bindShortcut")}</span>
        </Button>
      ) : (
        <IconButton
          icon="plus"
          size={16}
          className="redux-shortcut-add"
          label={t("shortcuts.addBinding")}
          onClick={() => session.startRecording(view.id, null)}
        />
      )}
      {view.overridden && (
        <IconButton
          icon="undo"
          size={16}
          className="redux-shortcut-reset"
          label={t("shortcuts.resetCommand")}
          title={t("shortcuts.resetCommandShort")}
          onClick={() => {
            shortcuts.resetShortcut(view.id);
            session.stopRecording();
          }}
        />
      )}
      {view.bindings.map((binding, index) => {
        const conflicts = conflictLabels(
          view.bindingConflicts[shortcutConflictKey(binding)] ?? [],
          allViews,
          tRaw,
        );
        const conflictDescription =
          conflicts.length > 0
            ? t("shortcuts.conflictDescription", {
                actions: conflicts.join(t("shortcuts.conflictSeparator")),
              })
            : undefined;
        return (
          <span
            className="redux-shortcut-chip"
            key={canonicalText(binding)}
            data-binding={canonicalText(binding)}
            data-conflict={String(conflicts.length > 0)}
            data-tip-title={conflictDescription ? t("shortcuts.conflictTitle") : undefined}
            data-tip-desc={conflictDescription}
          >
            <Button
              type="button"
              variant="ghost"
              className="redux-shortcut-capture"
              onClick={() => session.startRecording(view.id, index)}
            >
              <KbdParts stroke={shortcutStroke(binding)} />
            </Button>
          </span>
        );
      })}
    </div>
  );
}

/** Standalone wrapper owning its own registry subscription and capture dialog. */
function StandaloneShortcutBindingControl({
  shortcutId,
  fallbackLabel,
  compact = false,
  emptyLabel,
  className,
}: Omit<ShortcutBindingControlProps, "captureSession" | "allViews">) {
  const allViews = useShortcuts();
  const session = useShortcutCaptureSession(allViews, fallbackLabel);
  const view = allViews.find((candidate) => candidate.id === shortcutId);
  if (!view) {
    return null;
  }
  return (
    <>
      <ShortcutBindingActions
        shortcutId={shortcutId}
        view={view}
        allViews={allViews}
        compact={compact}
        emptyLabel={emptyLabel}
        className={className}
        session={session}
      />
      <ShortcutCaptureDialog session={session} />
    </>
  );
}

/** Wrapper subscribing to `shortcutRegistry` when a shared capture session omits `allViews`. */
function SubscribedShortcutBindingActions(
  props: Omit<ShortcutBindingControlProps, "allViews"> & {
    readonly captureSession: ShortcutCaptureSession;
  },
) {
  const views = useShortcuts();
  const view = views.find((candidate) => candidate.id === props.shortcutId);
  if (!view) {
    return null;
  }
  return (
    <ShortcutBindingActions
      shortcutId={props.shortcutId}
      view={view}
      allViews={views}
      compact={props.compact ?? false}
      emptyLabel={props.emptyLabel}
      className={props.className}
      session={props.captureSession}
    />
  );
}

/**
 * Reusable shortcut binding control backed directly by `shortcutRegistry`.
 *
 * Mount `<ShortcutBindingControl shortcutId={...} compact />` anywhere (such as
 * the top-right of a script's edit page) to get full bidirectional sync and the
 * exact same key-capture modal as the Settings shortcut editor.
 */
export function ShortcutBindingControl(props: ShortcutBindingControlProps) {
  const { captureSession, allViews, shortcutId, compact = false, emptyLabel, className } = props;
  if (!captureSession) {
    return (
      <StandaloneShortcutBindingControl
        key={shortcutId}
        shortcutId={shortcutId}
        fallbackLabel={props.fallbackLabel}
        compact={compact}
        emptyLabel={emptyLabel}
        className={className}
      />
    );
  }
  if (!allViews) {
    return (
      <SubscribedShortcutBindingActions
        shortcutId={shortcutId}
        fallbackLabel={props.fallbackLabel}
        compact={compact}
        emptyLabel={emptyLabel}
        className={className}
        captureSession={captureSession}
      />
    );
  }
  const view = allViews.find((candidate) => candidate.id === shortcutId);
  if (!view) {
    return null;
  }
  return (
    <ShortcutBindingActions
      shortcutId={shortcutId}
      view={view}
      allViews={allViews}
      compact={compact}
      emptyLabel={emptyLabel}
      className={className}
      session={captureSession}
    />
  );
}
