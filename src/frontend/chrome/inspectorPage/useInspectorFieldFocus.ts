/**
 * Keeps Inspector keyboard focus on its editable fields.
 *
 * The Inspector keeps inactive panes mounted for fast route changes, so this
 * hook discovers fields from the visible DOM rather than from React children.
 * It owns only the shared focus policy; individual panes still own values,
 * commits, and any local keyboard surface inside a field.
 */
import {
  useCallback,
  useLayoutEffect,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react";

const INSPECTOR_FIELD_SELECTOR = "input, select, textarea, [contenteditable='true']";
const NON_VALUE_INPUT_TYPES = new Set(["hidden", "button", "submit", "reset", "image", "file"]);
const LOCAL_KEYBOARD_SURFACE_SELECTOR =
  "[data-redux-local-shortcuts='true'], [data-editor-card='true'], [role='dialog'], [role='alertdialog'], .redux-script-canvas, .redux-script-node-palette, .redux-script-canvas-controls";

/** Whether an element is inside a pane or control that owns its own keyboard loop. */
function isLocalKeyboardSurface(element: Element): boolean {
  return element.closest(LOCAL_KEYBOARD_SURFACE_SELECTOR) !== null;
}

/** Whether the field is disabled, read-only, hidden, or explicitly removed from tab order. */
function isUnavailableField(element: HTMLElement): boolean {
  if (
    element.closest("[hidden], [inert], [aria-hidden='true']") !== null ||
    element.getAttribute("tabindex") === "-1" ||
    element.getAttribute("aria-disabled") === "true"
  ) {
    return true;
  }
  const tagName = element.tagName.toLowerCase();
  if (tagName === "input") {
    const input = element as HTMLInputElement;
    return (
      NON_VALUE_INPUT_TYPES.has(input.type.toLowerCase()) ||
      input.disabled ||
      input.readOnly ||
      input.hasAttribute("readonly")
    );
  }
  if (tagName === "select") {
    return (element as HTMLSelectElement).disabled;
  }
  if (tagName === "textarea") {
    const textarea = element as HTMLTextAreaElement;
    return textarea.disabled || textarea.readOnly || textarea.hasAttribute("readonly");
  }
  return element.getAttribute("contenteditable") === "false";
}

/** Return editable fields in their DOM/tab order, excluding hidden mounted panes. */
export function readInspectorFields(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(INSPECTOR_FIELD_SELECTOR)).filter(
    (element) => !isUnavailableField(element) && !isLocalKeyboardSurface(element),
  );
}

/** Whether focus may be moved automatically without interrupting an Inspector control. */
function mayAutofocus(root: HTMLElement): boolean {
  const active = document.activeElement;
  const activeElement = active instanceof Element ? active : null;
  return (
    active === null ||
    active === document.body ||
    active === document.documentElement ||
    active === root ||
    !root.contains(active) ||
    activeElement?.closest(".inspector-navigation-item") !== null
  );
}

/** Select the complete value of a text-like field after it receives focus. */
export function selectInspectorFieldValue(field: HTMLElement): void {
  const tagName = field.tagName.toLowerCase();
  if (tagName === "input") {
    const input = field as HTMLInputElement;
    const type = input.type.toLowerCase();
    if (!["text", "search", "url", "tel", "email", "password", "number"].includes(type)) {
      return;
    }
    if (type === "number") {
      // Chromium does not expose selection APIs for number inputs. The same
      // temporary text conversion used by the shared input primitive lets the
      // browser remember the full selection when the original type returns.
      input.type = "text";
      input.setSelectionRange(0, input.value.length);
      input.type = "number";
      return;
    }
    if (typeof input.select === "function") {
      input.select();
      return;
    }
    input.setSelectionRange(0, input.value.length);
    return;
  }
  if (tagName === "textarea") {
    const textarea = field as HTMLTextAreaElement;
    if (typeof textarea.select === "function") {
      textarea.select();
      return;
    }
    textarea.setSelectionRange(0, textarea.value.length);
  }
}

/** Focus one Inspector field without changing the scroll position. */
export function focusInspectorField(field: HTMLElement, selectValue = true): void {
  field.focus({ preventScroll: true });
  if (selectValue) {
    selectInspectorFieldValue(field);
  }
}

export interface InspectorFieldFocusOptions {
  /** Ref for the Inspector root element. */
  rootRef: RefObject<HTMLElement | null>;
  /** Changes when the Inspector route/surface opens or changes. */
  scopeKey: string;
  /** Disable the shared behavior while the Inspector is unavailable. */
  disabled?: boolean;
}

export interface InspectorFieldFocusHandlers {
  /** Captures Tab only inside the Inspector field surface. */
  onKeyDownCapture(event: ReactKeyboardEvent<HTMLElement>): void;
}

/** Install initial focus, DOM-change refocusing, and Inspector-local Tab navigation. */
export function useInspectorFieldFocus({
  rootRef,
  scopeKey,
  disabled = false,
}: InspectorFieldFocusOptions): InspectorFieldFocusHandlers {
  const focusFieldAt = useCallback((root: HTMLElement, index: number) => {
    const fields = readInspectorFields(root);
    const field = fields[index];
    if (!field) {
      return false;
    }
    focusInspectorField(field);
    return true;
  }, []);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || disabled || root.hidden) {
      return undefined;
    }
    let firstField = readInspectorFields(root)[0] ?? null;
    if (firstField && mayAutofocus(root)) {
      focusInspectorField(firstField);
    }
    let focusFrame = 0;
    let pointerInteraction = false;
    const cancelFocusFrame = () => {
      if (focusFrame !== 0) {
        window.cancelAnimationFrame(focusFrame);
        focusFrame = 0;
      }
    };
    const scheduleFocus = (field: HTMLElement) => {
      cancelFocusFrame();
      focusFrame = window.requestAnimationFrame(() => {
        focusFrame = 0;
        if (field === firstField && !pointerInteraction && !root.hidden && mayAutofocus(root)) {
          focusInspectorField(field);
        }
      });
    };
    const observer =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(() => {
            const nextFirst = readInspectorFields(root)[0] ?? null;
            if (nextFirst === firstField) {
              return;
            }
            firstField = nextFirst;
            if (nextFirst) {
              scheduleFocus(nextFirst);
            }
          });
    observer?.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: [
        "aria-disabled",
        "aria-hidden",
        "disabled",
        "hidden",
        "inert",
        "readonly",
        "tabindex",
      ],
    });
    // A DOM refresh can schedule the first field for the next animation frame.
    // Cancel that pending autofocus as soon as the user begins interacting with
    // the Inspector, otherwise a pointer press on a later field can be followed
    // by a stale refocus of the first field before the browser completes click.
    const markPointerInteraction = () => {
      pointerInteraction = true;
      cancelFocusFrame();
    };
    const finishPointerInteraction = () => {
      pointerInteraction = false;
    };
    const cancelPendingAutofocus = () => {
      cancelFocusFrame();
    };
    root.addEventListener("pointerdown", markPointerInteraction, true);
    root.addEventListener("mousedown", markPointerInteraction, true);
    root.addEventListener("click", finishPointerInteraction, true);
    root.addEventListener("pointercancel", finishPointerInteraction, true);
    root.addEventListener("focusin", cancelPendingAutofocus, true);
    return () => {
      observer?.disconnect();
      cancelFocusFrame();
      root.removeEventListener("pointerdown", markPointerInteraction, true);
      root.removeEventListener("mousedown", markPointerInteraction, true);
      root.removeEventListener("click", finishPointerInteraction, true);
      root.removeEventListener("pointercancel", finishPointerInteraction, true);
      root.removeEventListener("focusin", cancelPendingAutofocus, true);
    };
  }, [disabled, rootRef, scopeKey]);

  const onKeyDownCapture = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      if (disabled || event.key !== "Tab" || event.defaultPrevented) {
        return;
      }
      const root = rootRef.current;
      const target = event.target;
      if (!root || !(target instanceof Element) || !root.contains(target)) {
        return;
      }
      if (
        isLocalKeyboardSurface(target) ||
        target.closest(".inspector-status, [aria-expanded='true']") !== null
      ) {
        return;
      }
      const fields = readInspectorFields(root);
      if (fields.length === 0) {
        return;
      }
      const current = fields.findIndex((field) => field === target || field.contains(target));
      const direction = event.shiftKey ? -1 : 1;
      const nextIndex =
        current < 0
          ? event.shiftKey
            ? fields.length - 1
            : 0
          : (current + direction + fields.length) % fields.length;
      event.preventDefault();
      focusFieldAt(root, nextIndex);
    },
    [disabled, focusFieldAt, rootRef],
  );

  return { onKeyDownCapture };
}
