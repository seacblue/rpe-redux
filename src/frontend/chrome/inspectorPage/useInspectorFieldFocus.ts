/**
 * Keeps Inspector keyboard focus on its interactive controls.
 *
 * The Inspector keeps inactive panes mounted for fast route changes, so this
 * hook discovers controls from the visible DOM rather than from React children.
 * It owns only the shared focus policy; individual panes still own values,
 * commits, and any local keyboard surface inside a field.
 */
import {
  useCallback,
  useLayoutEffect,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react";

const INSPECTOR_FOCUS_TARGET_SELECTOR =
  "button, input, select, textarea, a[href], [contenteditable='true'], [tabindex], [data-inspector-focus-scope='true']";
const INSPECTOR_FOCUS_SCOPE_SELECTOR = "[data-inspector-focus-scope='true']";
const INSPECTOR_LIST_SURFACE_SELECTOR = "[data-redux-listbox='true'], [role='tree']";
const INSPECTOR_AUTO_FOCUS_ATTRIBUTE = "data-inspector-auto-focus";
const INSPECTOR_AUTO_FOCUS_SELECTOR = `[${INSPECTOR_AUTO_FOCUS_ATTRIBUTE}="true"]`;
const NON_FOCUSABLE_INPUT_TYPES = new Set(["hidden"]);
const LOCAL_KEYBOARD_SURFACE_SELECTOR =
  "[data-redux-local-shortcuts='true'], [data-editor-card='true'], [role='dialog'], [role='alertdialog'], .redux-script-canvas, .redux-script-node-palette, .redux-script-canvas-controls";
const INSPECTOR_CHROME_SELECTOR =
  ".inspector-status, .inspector-navigation, .inspector-navigation-item";

/** Whether an element is inside a pane or control that owns its own keyboard loop. */
function isLocalKeyboardSurface(element: Element): boolean {
  return element.closest(LOCAL_KEYBOARD_SURFACE_SELECTOR) !== null;
}

/** Whether an element is the outer Tab-level boundary of one Inspector page. */
function isInspectorFocusScope(element: Element): boolean {
  return element.matches(INSPECTOR_FOCUS_SCOPE_SELECTOR);
}

/** Remove the temporary visual marker from every Inspector target. */
function clearInspectorAutoFocus(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>(INSPECTOR_AUTO_FOCUS_SELECTOR).forEach((element) => {
    element.removeAttribute(INSPECTOR_AUTO_FOCUS_ATTRIBUTE);
  });
}

/** Mark the target that an Inspector route selected automatically. */
function markInspectorAutoFocus(field: HTMLElement): void {
  const root = field.closest<HTMLElement>(".inspector");
  if (root) {
    clearInspectorAutoFocus(root);
  }
  field.setAttribute(INSPECTOR_AUTO_FOCUS_ATTRIBUTE, "true");
}

/** Whether the control is unavailable or outside the pane's body focus order. */
function isUnavailableFocusTarget(element: HTMLElement): boolean {
  const style = getComputedStyle(element);
  if (
    element.closest("[hidden], [inert], [aria-hidden='true']") !== null ||
    element.closest(INSPECTOR_CHROME_SELECTOR) !== null ||
    element.getAttribute("tabindex") === "-1" ||
    element.getAttribute("aria-disabled") === "true" ||
    element.matches(":disabled") ||
    element.hasAttribute("readonly") ||
    style.display === "none" ||
    style.visibility === "hidden" ||
    element.getClientRects().length === 0
  ) {
    return true;
  }
  const tagName = element.tagName.toLowerCase();
  if (tagName === "input") {
    const input = element as HTMLInputElement;
    return NON_FOCUSABLE_INPUT_TYPES.has(input.type.toLowerCase());
  }
  return element.getAttribute("contenteditable") === "false";
}

/** Return available Inspector controls in their DOM/tab order. */
export function readInspectorFocusTargets(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(INSPECTOR_FOCUS_TARGET_SELECTOR)).filter(
    (element) => {
      if (isUnavailableFocusTarget(element) || isLocalKeyboardSurface(element)) {
        return false;
      }
      const scope = element.closest(INSPECTOR_FOCUS_SCOPE_SELECTOR);
      // A page is one outer target. Its descendants become available after the
      // page receives Enter/Space, so they do not flatten the Inspector Tab path.
      return scope === null || scope === element;
    },
  );
}

/** Return usable controls inside a page scope, keeping nested scopes atomic. */
function readInspectorScopeTargets(scope: HTMLElement): HTMLElement[] {
  const targets = Array.from(
    scope.querySelectorAll<HTMLElement>(INSPECTOR_FOCUS_TARGET_SELECTOR),
  ).filter((element) => {
    if (isUnavailableFocusTarget(element) || isLocalKeyboardSurface(element)) {
      return false;
    }
    const owner = element.closest(INSPECTOR_FOCUS_SCOPE_SELECTOR);
    return owner === null || owner === scope || owner === element;
  });
  // A page header usually contains a back/navigation action. Entering a page
  // should open its editing surface first, while the header action stays
  // reachable through native reverse traversal from the first body control.
  const bodyTargets = targets.filter((element) => element.closest("header") === null);
  return bodyTargets.length > 0 ? bodyTargets : targets;
}

/** Resolve the control that route activation should enter without flattening the outer Tab path. */
function readInspectorEntryTarget(
  surfaceRoot: HTMLElement,
  outerTarget: HTMLElement | null,
): HTMLElement | null {
  const listSurface = Array.from(
    surfaceRoot.querySelectorAll<HTMLElement>(INSPECTOR_LIST_SURFACE_SELECTOR),
  ).find((element) => !isUnavailableFocusTarget(element) && !isLocalKeyboardSurface(element));
  if (listSurface) {
    return listSurface;
  }
  if (!outerTarget) {
    return null;
  }
  if (!isInspectorFocusScope(outerTarget)) {
    return outerTarget;
  }
  return readInspectorScopeTargets(outerTarget)[0] ?? null;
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
    activeElement?.closest("[hidden], [inert]") !== null ||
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
export function focusInspectorField(
  field: HTMLElement,
  selectValue = true,
  showAutoFocus = false,
): void {
  field.focus({ preventScroll: true });
  if (selectValue) {
    selectInspectorFieldValue(field);
  }
  if (showAutoFocus) {
    markInspectorAutoFocus(field);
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
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || disabled || root.hidden) {
      return undefined;
    }
    let firstScopeTarget = readInspectorFocusTargets(root)[0] ?? null;
    let firstTarget = readInspectorEntryTarget(root, firstScopeTarget);
    if (firstTarget && mayAutofocus(root)) {
      focusInspectorField(firstTarget, true, true);
    }
    let focusFrame = 0;
    let pointerInteraction = false;
    const cancelFocusFrame = () => {
      if (focusFrame !== 0) {
        window.cancelAnimationFrame(focusFrame);
        focusFrame = 0;
      }
    };
    const scheduleFocus = (target: HTMLElement) => {
      cancelFocusFrame();
      focusFrame = window.requestAnimationFrame(() => {
        focusFrame = 0;
        if (target === firstTarget && !pointerInteraction && !root.hidden && mayAutofocus(root)) {
          focusInspectorField(target, true, true);
        }
      });
    };
    const observer =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(() => {
            const nextScopeTarget = readInspectorFocusTargets(root)[0] ?? null;
            if (nextScopeTarget === firstScopeTarget) {
              return;
            }
            firstScopeTarget = nextScopeTarget;
            firstTarget = readInspectorEntryTarget(root, nextScopeTarget);
            if (firstTarget) {
              scheduleFocus(firstTarget);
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
      clearInspectorAutoFocus(root);
    };
    const finishPointerInteraction = () => {
      pointerInteraction = false;
    };
    const cancelPendingAutofocus = () => {
      cancelFocusFrame();
      clearInspectorAutoFocus(root);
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
      if (disabled || event.defaultPrevented) {
        return;
      }
      const root =
        event.currentTarget instanceof HTMLElement ? event.currentTarget : rootRef.current;
      const target = event.target;
      if (!root || !(target instanceof Element) || !root.contains(target)) {
        return;
      }
      if (isLocalKeyboardSurface(target) || target.closest(INSPECTOR_CHROME_SELECTOR) !== null) {
        return;
      }
      const scope = target.closest(INSPECTOR_FOCUS_SCOPE_SELECTOR);
      // Once inside a page, its controls own their own Tab order. This keeps
      // native form traversal and listbox roving keys intact.
      if (scope && scope !== target) {
        return;
      }
      if (isInspectorFocusScope(target) && (event.key === "Enter" || event.key === " ")) {
        const firstTarget = readInspectorEntryTarget(target as HTMLElement, target as HTMLElement);
        if (firstTarget) {
          event.preventDefault();
          focusInspectorField(firstTarget, false);
        }
        return;
      }
      if (event.key !== "Tab") {
        return;
      }
      const targets = readInspectorFocusTargets(root);
      if (targets.length === 0) {
        return;
      }
      const current = targets.findIndex(
        (candidate) => candidate === target || candidate.contains(target),
      );
      const direction = event.shiftKey ? -1 : 1;
      const nextIndex =
        current < 0
          ? event.shiftKey
            ? targets.length - 1
            : 0
          : (current + direction + targets.length) % targets.length;
      const nextTarget = targets[nextIndex];
      if (!nextTarget) {
        return;
      }
      event.preventDefault();
      focusInspectorField(nextTarget);
    },
    [disabled, rootRef],
  );

  return { onKeyDownCapture };
}
