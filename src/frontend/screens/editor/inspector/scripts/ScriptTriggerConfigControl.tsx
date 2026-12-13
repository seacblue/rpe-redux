/**
 * Trigger configuration control and popover for per-script gesture triggers.
 *
 * Persists canonical `ScriptTriggerDefinition[]` values shared with
 * `scriptTriggerRegistry`: standard single-shortcut delegation (no custom
 * gesture trigger), hold-modifier input sequences (`CTRL`/`ALT`/`SHIFT`/`META`
 * with digits or alphanumeric tokens), and key-down/key-up triggers.
 */
import { createPortal } from "react-dom";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  validateScriptTrigger,
  type ScriptKeyTrigger,
  type ScriptKeyTriggerPhase,
  type ScriptModifierSequenceInputKind,
  type ScriptModifierSequenceTrigger,
  type ScriptTriggerDefinition,
  type ScriptTriggerModifier,
} from "../../../../../core/extensions/scriptTriggers.ts";
import { parseShortcut } from "../../../../../core/shortcuts/keys.ts";
import type { Modifier } from "../../../../../core/shortcuts/types.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { CheckboxChip } from "../../../../../design/components/field/CheckboxChip.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Segmented } from "../../../../../design/components/segmented/Segmented.tsx";
import { useOverlayHost } from "../../../../../design/patterns/portalHost.tsx";
import {
  POPOVER_EDGE,
  resolvePopoverLeft,
} from "../../../../../design/patterns/useAnchoredPopover.ts";
import { useTranslation } from "../../../../../i18n/react.ts";
import { registerEscapeHandler } from "../../../../platform/shortcuts/escapeHandlers.ts";
import { setShortcutPopoverOpen } from "../../../settings/shortcuts/recordingState.ts";

/** Visual selector mode inside the script trigger popover. */
export type ScriptTriggerEditorMode = "shortcut" | "modifier-sequence" | "key";

const TRIGGER_MODIFIERS: readonly {
  readonly value: ScriptTriggerModifier;
  readonly label: string;
}[] = [
  { value: "CTRL", label: "Ctrl" },
  { value: "ALT", label: "Alt" },
  { value: "SHIFT", label: "Shift" },
  { value: "META", label: "Meta" },
];

/** Display label for one canonical trigger modifier token. */
function formatTriggerModifier(modifier: Modifier): string {
  switch (modifier) {
    case "MOD":
      return "Mod";
    case "CTRL":
      return "Ctrl";
    case "ALT":
      return "Alt";
    case "SHIFT":
      return "Shift";
    case "META":
      return "Meta";
  }
}

/** Format a canonical `ScriptKeyTrigger` chord into human-readable text. */
export function formatKeyTriggerChord(trigger: ScriptKeyTrigger): string {
  const parts = [...(trigger.modifiers ?? []).map(formatTriggerModifier), trigger.key];
  return parts.join("+");
}

/** Parse a user-entered key or chord string into a validated `ScriptKeyTrigger`. */
export function parseKeyTriggerInput(
  raw: string,
  phase: ScriptKeyTriggerPhase,
  enabled: boolean,
): { readonly ok: true; readonly trigger: ScriptKeyTrigger } | { readonly ok: false } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false };
  }
  const parsed = parseShortcut(trimmed);
  if (!parsed.ok) {
    return { ok: false };
  }
  const modifiers = parsed.shortcut.modifiers ?? [];
  const validated = validateScriptTrigger({
    kind: "key",
    key: parsed.shortcut.key,
    ...(modifiers.length > 0 ? { modifiers } : {}),
    phase,
    enabled,
  });
  if (!validated.ok || validated.trigger.kind !== "key") {
    return { ok: false };
  }
  return { ok: true, trigger: validated.trigger };
}

interface TriggerDraft {
  readonly mode: ScriptTriggerEditorMode;
  readonly modifier: ScriptTriggerModifier;
  readonly inputKind: ScriptModifierSequenceInputKind;
  readonly keyText: string;
  readonly phase: ScriptKeyTriggerPhase;
  readonly enabled: boolean;
}

/** Build a form draft from the script's currently persisted trigger list. */
function draftFromTriggers(triggers: readonly ScriptTriggerDefinition[] | undefined): TriggerDraft {
  const primary = triggers?.[0];
  if (!primary) {
    return {
      mode: "shortcut",
      modifier: "CTRL",
      inputKind: "digits",
      keyText: "",
      phase: "up",
      enabled: false,
    };
  }
  if (primary.kind === "modifier-sequence") {
    return {
      mode: "modifier-sequence",
      modifier: primary.modifier,
      inputKind: primary.inputKind ?? "digits",
      keyText: "",
      phase: "up",
      enabled: primary.enabled !== false,
    };
  }
  return {
    mode: "key",
    modifier: "CTRL",
    inputKind: "digits",
    keyText: formatKeyTriggerChord(primary),
    phase: primary.phase,
    enabled: primary.enabled !== false,
  };
}

/** Props for the trigger configuration button and popover in the edit header. */
export interface ScriptTriggerConfigControlProps {
  readonly scriptKey: string;
  readonly triggers?: readonly ScriptTriggerDefinition[];
  readonly onChange: (next: readonly ScriptTriggerDefinition[]) => void;
  readonly onOpenChange?: (open: boolean) => void;
  readonly disabled?: boolean;
}

/** Header button and anchored popover for configuring hold-sequence & key down/up triggers. */
export function ScriptTriggerConfigControl({
  scriptKey: _scriptKey,
  triggers,
  onChange,
  onOpenChange,
  disabled = false,
}: ScriptTriggerConfigControlProps) {
  const { t } = useTranslation();
  const baseId = useId();
  const overlayHost = useOverlayHost();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const toggleRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [popoverToken] = useState<symbol>(() => Symbol("script-trigger-popover"));
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<TriggerDraft>(() => draftFromTriggers(triggers));
  const [popoverCoords, setPopoverCoords] = useState<{
    readonly left: number;
    readonly top: number;
    readonly maxHeight: number;
  }>({ left: POPOVER_EDGE, top: POPOVER_EDGE, maxHeight: 420 });

  const primary = triggers?.[0];
  const tailTriggers = triggers && triggers.length > 1 ? triggers.slice(1) : [];
  const hasActiveTrigger = Boolean(primary && primary.enabled !== false);

  const openPopover = () => {
    setDraft(draftFromTriggers(triggers));
    setOpen(true);
    setShortcutPopoverOpen(true, popoverToken);
    onOpenChange?.(true);
  };

  const closePopover = useCallback(() => {
    setOpen(false);
    setShortcutPopoverOpen(false, popoverToken);
    onOpenChange?.(false);
  }, [onOpenChange, popoverToken]);

  useEffect(
    () => () => {
      setShortcutPopoverOpen(false, popoverToken);
      onOpenChange?.(false);
    },
    [onOpenChange, popoverToken],
  );

  // Register Escape dismissal on the shared LIFO Escape stack while open.
  useEffect(() => {
    if (!open) {
      return undefined;
    }
    return registerEscapeHandler(() => {
      closePopover();
      toggleRef.current?.focus({ preventScroll: true });
      return true;
    });
  }, [closePopover, open]);

  // Dismiss on outside clicks while treating both the trigger anchor and portaled popover as inside.
  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) {
        return;
      }
      if (rootRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      closePopover();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [closePopover, open]);

  // Clamp the portaled popover within the viewport so Save/Clear actions remain reachable in short windows.
  useLayoutEffect(() => {
    if (!open) {
      return undefined;
    }
    const placePopover = () => {
      const anchor = toggleRef.current ?? rootRef.current;
      if (!anchor || typeof window === "undefined") {
        return;
      }
      const viewportWidth = window.innerWidth || 1024;
      const viewportHeight = window.innerHeight || 768;
      const anchorRect = anchor.getBoundingClientRect();
      const panelWidth =
        popoverRef.current?.offsetWidth || Math.min(432, Math.max(240, viewportWidth - 24));
      const measuredHeight = popoverRef.current?.offsetHeight || 320;
      const gap = 6;
      const left = resolvePopoverLeft(anchorRect.right, panelWidth, viewportWidth, "end");
      const maxViewportHeight = Math.max(120, viewportHeight - POPOVER_EDGE * 2);
      const belowTop = anchorRect.bottom + gap;
      const spaceBelow = viewportHeight - belowTop - POPOVER_EDGE;
      const spaceAbove = anchorRect.top - gap - POPOVER_EDGE;

      let top: number;
      let maxHeight: number;
      if (measuredHeight <= spaceBelow || spaceBelow >= spaceAbove) {
        if (spaceBelow >= 160) {
          top = Math.min(
            Math.max(belowTop, POPOVER_EDGE),
            Math.max(POPOVER_EDGE, viewportHeight - POPOVER_EDGE - 120),
          );
          maxHeight = Math.max(
            120,
            Math.min(maxViewportHeight, viewportHeight - top - POPOVER_EDGE),
          );
        } else {
          // Very short window: anchor to the top viewport margin so the full height is usable.
          top = POPOVER_EDGE;
          maxHeight = maxViewportHeight;
        }
      } else {
        maxHeight = Math.max(120, Math.min(maxViewportHeight, spaceAbove));
        const usedHeight = Math.min(measuredHeight, maxHeight);
        top = Math.max(POPOVER_EDGE, anchorRect.top - gap - usedHeight);
      }

      setPopoverCoords((previous) =>
        previous.left === left && previous.top === top && previous.maxHeight === maxHeight
          ? previous
          : { left, top, maxHeight },
      );
    };
    placePopover();
    window.addEventListener("resize", placePopover);
    window.addEventListener("scroll", placePopover, true);
    return () => {
      window.removeEventListener("resize", placePopover);
      window.removeEventListener("scroll", placePopover, true);
    };
  }, [draft.mode, open]);

  const summaryLabel = (() => {
    if (!hasActiveTrigger || !primary) {
      return t("workspace.scripts.studio.trigger.button");
    }
    if (primary.kind === "modifier-sequence") {
      const sequenceLabel = t(
        primary.inputKind === "alphanumeric"
          ? "workspace.scripts.studio.trigger.inputKind.alphanumeric"
          : "workspace.scripts.studio.trigger.inputKind.digits",
      );
      return t("workspace.scripts.studio.trigger.summary.holdSequence", {
        modifiers: formatTriggerModifier(primary.modifier),
        sequence: sequenceLabel,
      });
    }
    return t(
      primary.phase === "down"
        ? "workspace.scripts.studio.trigger.summary.keydown"
        : "workspace.scripts.studio.trigger.summary.keyup",
      { key: formatKeyTriggerChord(primary) },
    );
  })();

  const parsedKeyTrigger =
    draft.mode === "key" ? parseKeyTriggerInput(draft.keyText, draft.phase, draft.enabled) : null;
  const keyInvalid =
    draft.mode === "key" && draft.keyText.trim().length > 0 && !parsedKeyTrigger?.ok;
  const canSave =
    draft.mode === "shortcut" ||
    draft.mode === "modifier-sequence" ||
    (draft.mode === "key" && Boolean(parsedKeyTrigger?.ok));

  const handleSave = () => {
    if (!canSave) {
      return;
    }
    if (draft.mode === "shortcut") {
      onChange(tailTriggers);
      closePopover();
      return;
    }
    if (draft.mode === "modifier-sequence") {
      const next: ScriptModifierSequenceTrigger = {
        kind: "modifier-sequence",
        modifier: draft.modifier,
        inputKind: draft.inputKind,
        enabled: draft.enabled,
      };
      onChange([next, ...tailTriggers]);
      closePopover();
      return;
    }
    if (parsedKeyTrigger?.ok) {
      onChange([parsedKeyTrigger.trigger, ...tailTriggers]);
      closePopover();
    }
  };

  const handleClear = () => {
    onChange([]);
    setDraft(draftFromTriggers(undefined));
    closePopover();
  };

  const portalHost = overlayHost ?? (typeof document !== "undefined" ? document.body : null);

  const popoverSurface = open ? (
    <div
      ref={popoverRef}
      className="redux-script-trigger-popover"
      role="dialog"
      aria-label={t("workspace.scripts.studio.trigger.title")}
      data-script-trigger-popover="true"
      style={{
        left: popoverCoords.left,
        top: popoverCoords.top,
        maxHeight: popoverCoords.maxHeight,
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault();
          event.stopPropagation();
          closePopover();
          toggleRef.current?.focus({ preventScroll: true });
        }
      }}
    >
      <div className="redux-script-trigger-popover-header">
        <strong>{t("workspace.scripts.studio.trigger.title")}</strong>
        <IconButton
          icon="close"
          size="small"
          variant="plain"
          label={t("common.action.close")}
          onClick={closePopover}
        />
      </div>
      <div className="redux-script-trigger-popover-body">
        <Segmented<ScriptTriggerEditorMode>
          className="redux-script-trigger-mode-segmented"
          ariaLabel={t("workspace.scripts.studio.trigger.modeLabel")}
          value={draft.mode}
          options={[
            {
              value: "shortcut",
              label: t("workspace.scripts.studio.trigger.mode.shortcut"),
            },
            {
              value: "modifier-sequence",
              label: t("workspace.scripts.studio.trigger.mode.holdSequence"),
            },
            {
              value: "key",
              label: t("workspace.scripts.studio.trigger.mode.keyEdge"),
            },
          ]}
          onChange={(mode) =>
            setDraft((previous) => ({
              ...previous,
              mode,
              enabled: mode !== "shortcut",
            }))
          }
        />

        {draft.mode === "shortcut" && (
          <p className="redux-script-trigger-hint">
            {t("workspace.scripts.studio.trigger.shortcutHint")}
          </p>
        )}

        {draft.mode === "modifier-sequence" && (
          <div className="redux-script-trigger-section">
            <Segmented<ScriptTriggerModifier>
              label={t("workspace.scripts.studio.trigger.modifiers")}
              value={draft.modifier}
              options={TRIGGER_MODIFIERS.map((entry) => ({
                value: entry.value,
                label: entry.label,
              }))}
              onChange={(modifier) =>
                setDraft((previous) => ({ ...previous, modifier, enabled: true }))
              }
            />
            <Segmented<ScriptModifierSequenceInputKind>
              label={t("workspace.scripts.studio.trigger.inputKind")}
              value={draft.inputKind}
              options={[
                {
                  value: "digits",
                  label: t("workspace.scripts.studio.trigger.inputKind.digits"),
                },
                {
                  value: "alphanumeric",
                  label: t("workspace.scripts.studio.trigger.inputKind.alphanumeric"),
                },
              ]}
              onChange={(inputKind) =>
                setDraft((previous) => ({ ...previous, inputKind, enabled: true }))
              }
            />
            <small className="redux-script-trigger-hint">
              {t("workspace.scripts.studio.trigger.inputKindHint")}
            </small>
          </div>
        )}

        {draft.mode === "key" && (
          <div className="redux-script-trigger-section">
            <label className="redux-script-trigger-field">
              <span className="redux-script-trigger-field-label">
                {t("workspace.scripts.studio.trigger.edgeKey")}
              </span>
              <Input
                type="text"
                value={draft.keyText}
                placeholder={t("workspace.scripts.studio.trigger.edgeKeyPlaceholder")}
                onChange={(event) => {
                  const nextKeyText = event.currentTarget.value;
                  setDraft((previous) => ({
                    ...previous,
                    keyText: nextKeyText,
                    enabled: true,
                  }));
                }}
              />
              {keyInvalid && (
                <small className="redux-script-trigger-hint">
                  {t("workspace.scripts.studio.trigger.invalidKey")}
                </small>
              )}
            </label>
            <Segmented<ScriptKeyTriggerPhase>
              label={t("workspace.scripts.studio.trigger.edge")}
              value={draft.phase}
              options={[
                {
                  value: "down",
                  label: t("workspace.scripts.studio.trigger.edge.keydown"),
                },
                {
                  value: "up",
                  label: t("workspace.scripts.studio.trigger.edge.keyup"),
                },
              ]}
              onChange={(phase) => setDraft((previous) => ({ ...previous, phase }))}
            />
          </div>
        )}

        {draft.mode !== "shortcut" && (
          <CheckboxChip
            id={`${baseId}-enabled`}
            label={t("workspace.scripts.studio.trigger.enabled")}
            checked={draft.enabled}
            onChange={(enabled) => setDraft((previous) => ({ ...previous, enabled }))}
          />
        )}
      </div>
      <div className="redux-script-trigger-popover-footer">
        <Button type="button" size="sm" variant="plain" onClick={handleClear}>
          {t("workspace.scripts.studio.trigger.clear")}
        </Button>
        <div className="redux-script-trigger-popover-footer-actions">
          <Button type="button" size="sm" variant="outlined" onClick={closePopover}>
            {t("common.action.cancel")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="solid"
            disabled={!canSave}
            data-script-trigger-save="true"
            onClick={handleSave}
          >
            {t("workspace.scripts.studio.editor.apply")}
          </Button>
        </div>
      </div>
    </div>
  ) : null;

  return (
    <div
      ref={rootRef}
      className="redux-script-trigger-control"
      data-script-trigger-slot="true"
      data-trigger-active={hasActiveTrigger ? "true" : "false"}
    >
      <Button
        ref={toggleRef}
        type="button"
        size="sm"
        variant="outlined"
        className={`redux-script-trigger-button${hasActiveTrigger ? " is-active" : ""}`}
        data-script-trigger-toggle="true"
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => (open ? closePopover() : openPopover())}
      >
        <Icon name="sliders" size={14} />
        <span className="redux-script-trigger-summary">{summaryLabel}</span>
      </Button>
      {popoverSurface && (portalHost ? createPortal(popoverSurface, portalHost) : popoverSurface)}
    </div>
  );
}
