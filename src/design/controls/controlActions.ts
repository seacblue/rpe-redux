/**
 * Popup state and operations shared by the design controls: anchor measurement, the
 * single active select/colour popup, and open/close/reposition operations. Native
 * elements stay the value holders.
 */
import { createValue } from "../../core/state/values.ts";
import type { ReactNode } from "react";

export interface PopupAnchor {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  /** Optional viewport box that constrains the portaled popup. */
  boundary?: PopupBoundary;
  /** Optional open modal that owns the control. */
  modal?: PopupBoundary;
  /** Optional stacking policy for a popup that escapes its owning surface. */
  stack?: "above-sidebar" | "below-sidebar";
}
export interface PopupBoundary {
  element: HTMLElement;
  left: number;
  top: number;
  width: number;
  height: number;
}
interface PopupBase {
  seq: number;
  anchor: PopupAnchor;
  element: HTMLElement;
}
export interface SelectPopupState extends PopupBase {
  kind: "select";
  element: HTMLSelectElement;
  /** Optional action area owned by the select and rendered below its options. */
  footer?: ReactNode;
}
export interface ColorPopupState extends PopupBase {
  kind: "color";
  element: HTMLInputElement;
}
export type StepperDirection = "decrease" | "increase";
export type StepperSlot = "outer" | "inner";
export interface StepperPopupState extends PopupBase {
  kind: "stepper";
  element: HTMLButtonElement;
  direction: StepperDirection;
  slot: StepperSlot;
  value: number;
  min?: number;
  max?: number;
  onCommit: (value: number) => void;
}
export type ControlPopupState = SelectPopupState | ColorPopupState | StepperPopupState;
/** The one popup currently attached to a control, if any. */
const popup = createValue<ControlPopupState | null>({ initial: null });
/** Last opened popup, retained after `popup` clears so the host can play its exit motion. */
const retainedPopup = createValue<ControlPopupState | null>({ initial: null });
/** Subscribe to popup changes. */
export const subscribePopup = popup.subscribe;
/** The active control popup, or `null`. */
export const getPopup = popup.get;
/** Subscribe to the last opened popup, including while it is closing. */
export const subscribeRetainedPopup = retainedPopup.subscribe;
/** The active or most recently opened control popup. */
export const getRetainedPopup = retainedPopup.get;
/** Client box of the open dialog that contains `element`, or `null` for the viewport. */
export function popupDialogBoxOf(element: Element): {
  left: number;
  top: number;
  width: number;
  height: number;
} | null {
  const dialog = element.closest("dialog[open]");
  const rect = dialog?.getBoundingClientRect();
  return dialog && rect
    ? { left: rect.left, top: rect.top, width: dialog.clientWidth, height: dialog.clientHeight }
    : null;
}

/**
 * Whether a control popup's anchor is still rendered and visible.
 *
 * A panel can be hidden or unmounted without changing the popup store, so the
 * host and scroll handler both use this check before repositioning or closing.
 */
export function popupAnchorVisible(element: Element): boolean {
  return (
    element.isConnected &&
    element.getClientRects().length > 0 &&
    element.checkVisibility?.({ checkVisibilityCSS: true }) !== false
  );
}

/** Measure an element as a viewport-relative popup anchor. */
export function popupAnchorOf(element: Element): PopupAnchor {
  const box = element.getBoundingClientRect();
  const boundaryElement = element.closest<HTMLElement>("[data-control-popup-boundary]");
  const boundaryBox = boundaryElement?.getBoundingClientRect();
  const boundaryMode = boundaryElement?.dataset.controlPopupBoundary;
  const stack = boundaryElement?.dataset.controlPopupStack;
  const modalElement = element.closest<HTMLDialogElement>("dialog[open]");
  const modalBox = modalElement?.getBoundingClientRect();
  return {
    left: box.left,
    top: box.top,
    right: box.right,
    bottom: box.bottom,
    width: box.width,
    height: box.height,
    ...(stack === "above-sidebar" || stack === "below-sidebar" ? { stack } : {}),
    ...(modalElement && modalBox
      ? {
          modal: {
            element: modalElement,
            left: modalBox.left,
            top: modalBox.top,
            width: modalBox.width,
            height: modalBox.height,
          },
        }
      : {}),
    ...(boundaryElement && boundaryBox && boundaryMode === "clip"
      ? {
          boundary: {
            element: boundaryElement,
            left: boundaryBox.left,
            top: boundaryBox.top,
            width: boundaryBox.width,
            height: boundaryBox.height,
          },
        }
      : {}),
  };
}
/** Publish the active control popup and retain it for the host's exit pass. */
export function openPopup(next: ControlPopupState): void {
  retainedPopup.set(next);
  popup.set(next);
}
/** Clear the active popup without moving focus. */
export function closePopup(): void {
  if (popup.get()) {
    popup.set(null);
  }
}

/** Whether a native select can use the custom single-choice popup. */
export function editableSelect(select: HTMLSelectElement): boolean {
  return !select.disabled && !select.multiple && select.size <= 1 && !select.closest("[inert]");
}

/** Opens the React popup while retaining the native select as its value owner. */
export function openControlSelect(select: HTMLSelectElement, footer?: ReactNode): void {
  const current = getPopup();
  if (current?.kind === "select" && current.element === select) {
    closeControlPopup();
    return;
  }
  closeControlPopup();
  openPopup({
    kind: "select",
    seq: openPopupSequence++,
    element: select,
    anchor: popupAnchorOf(select),
    ...(footer === undefined ? {} : { footer }),
  });
}

/** Opens the colour control's React picker instead of the platform dialog. */
export function openControlColor(input: HTMLInputElement): void {
  closeControlPopup();
  openPopup({
    kind: "color",
    seq: openPopupSequence++,
    element: input,
    anchor: popupAnchorOf(input),
  });
}

/** Opens the step value editor for one of an input's pointer buttons. */
export function openControlStepper(
  button: HTMLButtonElement,
  direction: StepperDirection,
  slot: StepperSlot,
  value: number,
  min: number | undefined,
  max: number | undefined,
  onCommit: (value: number) => void,
): void {
  closeControlPopup();
  openPopup({
    kind: "stepper",
    seq: openPopupSequence++,
    element: button,
    anchor: popupAnchorOf(button),
    direction,
    slot,
    value,
    min,
    max,
    onCommit,
  });
}

/**
 * Toggles the colour picker for one native colour input.
 *
 * A second activation closes the open picker and returns focus to the input.
 * Reopening the same control would replace the popup snapshot and replay its
 * enter animation.
 */
export function toggleControlColor(input: HTMLInputElement): void {
  const current = getPopup();
  if (current?.kind === "color" && current.element === input) {
    closeControlPopup(true);
    return;
  }
  openControlColor(input);
}

/**
 * Handle the shared Escape contract for an open control popup.
 *
 * Returns `true` when the event was Escape and has been consumed, so callers
 * can keep their own key handling while sharing dismissal and focus restore.
 */
export function handleControlPopupEscape(event: KeyboardEvent): boolean {
  if (event.key !== "Escape") {
    return false;
  }
  event.preventDefault();
  closeControlPopup(true);
  return true;
}

/** Closes the active panel and optionally returns focus to its native control. */
export function closeControlPopup(restoreFocus = false): void {
  const popup = getPopup();
  if (!popup) {
    return;
  }
  closePopup();
  if (restoreFocus) {
    popup.element.focus({ preventScroll: true });
  }
}

/** Keeps an open panel aligned with its control during viewport movement. */
export function repositionControlPopup(): void {
  const popup = getPopup();
  if (!popup) {
    return;
  }
  if (!popupAnchorVisible(popup.element)) {
    closeControlPopup();
    return;
  }
  openPopup({ ...popup, anchor: popupAnchorOf(popup.element) });
}

let openPopupSequence = 0;
