/**
 * Document-level compatibility listeners for native controls: replacing the OS
 * colour dialog, dismissing design-system popups, and repositioning them on
 * viewport changes. React control wrappers own their local behavior.
 */
import {
  closeControlPopup,
  editableSelect,
  getPopup,
  repositionControlPopup,
  toggleControlColor,
} from "./controlActions.ts";

const LABEL_INTERACTIVE_SELECTOR =
  'a[href], button, input, select, textarea, summary, [contenteditable]:not([contenteditable="false"])';

/** The select a target belongs to, resolving through an associated label. */
function selectFromTarget(target: Element | null): HTMLSelectElement | null {
  const direct = target?.closest("select");
  if (direct instanceof HTMLSelectElement) {
    return direct;
  }
  const label = target?.closest("label");
  return label instanceof HTMLLabelElement && label.control instanceof HTMLSelectElement
    ? label.control
    : null;
}

/**
 * The native colour input a target belongs to, resolving through an associated
 * label while ignoring other interactive descendants nested inside that label.
 */
export function colorFromTarget(target: Element | null): HTMLInputElement | null {
  const direct = target?.closest('input[type="color"]');
  if (direct instanceof HTMLInputElement) {
    return direct;
  }
  const label = target?.closest("label");
  if (!(label instanceof HTMLLabelElement)) {
    return null;
  }
  const control = label.control;
  if (!(control instanceof HTMLInputElement) || control.type !== "color") {
    return null;
  }
  const interactive = target?.closest(LABEL_INTERACTIVE_SELECTOR);
  if (interactive && interactive !== control && label.contains(interactive)) {
    return null;
  }
  return control;
}

/** Whether a native colour input can be activated by the user. */
function editableColor(input: HTMLInputElement): boolean {
  return !input.disabled && !input.closest("[inert]") && input.matches?.(":disabled") !== true;
}

/** The flag guarding one-time installation of the document listeners. */
let installed = false;

/**
 * Installs only document-level fallbacks: native color-dialog replacement,
 * popup dismissal, and viewport repositioning. Select components own label
 * activation through their associated-label refs.
 * Inputs own their presentation and wheel behavior through the React `Input`
 * component; selects own keyboard behavior through the React `Select` wrapper.
 */
export function installControls(): () => void {
  if (installed) {
    return () => {};
  }
  installed = true;

  const onMouseDown = (event: MouseEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    // The React Select wrapper handles the actual activation. Skip generic
    // dismissal here so a click on an already-open select can still toggle it.
    const select = selectFromTarget(target);
    if (select && editableSelect(select)) {
      return;
    }
    const color = colorFromTarget(target);
    if (color && editableColor(color) && (event.button ?? 0) === 0) {
      // Suppress the platform dialog on primary press; the click handler owns
      // the open/close decision so a second activation can toggle the React picker.
      event.preventDefault();
      return;
    }
    if (!target?.closest(".redux-control-popup")) {
      closeControlPopup();
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented) {
      return;
    }
    const target = event.target instanceof Element ? event.target : null;
    const color = target?.closest('input[type="color"]');
    if (
      color instanceof HTMLInputElement &&
      editableColor(color) &&
      ["Enter", " "].includes(event.key)
    ) {
      const current = getPopup();
      if (current && (current.kind !== "color" || current.element !== color)) {
        // Keep the platform colour dialog suppressed even while another popup
        // owns the keyboard interaction.
        event.preventDefault();
        return;
      }
      event.preventDefault();
      toggleControlColor(color);
    }
  };

  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || (event.button ?? 0) !== 0) {
      return;
    }
    const target = event.target instanceof Element ? event.target : null;
    const color = colorFromTarget(target);
    if (color && editableColor(color)) {
      // Cancelling mousedown is not sufficient in WebView2: the native color
      // dialog can still be dispatched by the subsequent click default action,
      // including synthetic clicks forwarded from an associated label.
      event.preventDefault();
      event.stopPropagation();
      toggleControlColor(color);
    }
  };

  document.addEventListener("mousedown", onMouseDown, true);
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("click", onClick, true);
  window.addEventListener("resize", repositionControlPopup);
  window.addEventListener("scroll", repositionControlPopup, true);

  return () => {
    installed = false;
    document.removeEventListener("mousedown", onMouseDown, true);
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("click", onClick, true);
    window.removeEventListener("resize", repositionControlPopup);
    window.removeEventListener("scroll", repositionControlPopup, true);
    closeControlPopup();
  };
}
