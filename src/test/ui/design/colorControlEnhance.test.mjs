/**
 * Document-level colour control enhancement: associated-label resolution,
 * nested interactive exclusion, primary-button interception, and keyboard
 * suppression while another control popup is active.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import {
  closeControlPopup,
  getPopup,
  openControlSelect,
} from "../../../design/controls/controlActions.ts";
import { colorFromTarget, installControls } from "../../../design/controls/enhance.ts";

class StubNode {
  constructor() {
    this.parentElement = null;
    this.children = [];
  }

  appendChild(child) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  contains(node) {
    let current = node;
    while (current) {
      if (current === this) {
        return true;
      }
      current = current.parentElement;
    }
    return false;
  }
}

class StubElement extends StubNode {
  constructor(tagName, attrs = {}) {
    super();
    this.tagName = tagName.toUpperCase();
    this.attrs = { ...attrs };
    this.dataset = {};
    this.focused = 0;
    this.isConnected = true;
    this._matchesDisabled = Boolean(attrs.matchesDisabled);
  }

  matches(selector) {
    const parts = selector.split(",").map((part) => part.trim());
    return parts.some((part) => this.#matchesSingle(part));
  }

  #matchesSingle(selector) {
    if (selector === ":disabled") {
      return Boolean(this.disabled) || this._matchesDisabled;
    }
    if (selector === 'input[type="color"]') {
      return this instanceof StubInputElement && this.type === "color";
    }
    if (selector === "label") {
      return this instanceof StubLabelElement;
    }
    if (selector === "select") {
      return this instanceof StubSelectElement;
    }
    if (selector === "a[href]") {
      return this.tagName === "A" && Boolean(this.attrs.href);
    }
    if (selector === '[contenteditable]:not([contenteditable="false"])') {
      return Object.hasOwn(this.attrs, "contenteditable") && this.attrs.contenteditable !== "false";
    }
    if (selector === "[inert]") {
      return Boolean(this.attrs.inert);
    }
    if (selector === ".redux-control-popup") {
      return Boolean(this.attrs.isPopup);
    }
    if (selector === "[data-control-popup-boundary]" || selector === "dialog[open]") {
      return false;
    }
    return this.tagName.toLowerCase() === selector.toLowerCase();
  }

  closest(selector) {
    let current = this;
    while (current) {
      if (current instanceof StubElement && current.matches(selector)) {
        return current;
      }
      current = current.parentElement;
    }
    return null;
  }

  getBoundingClientRect() {
    return { left: 10, top: 20, right: 90, bottom: 54, width: 80, height: 34 };
  }

  focus() {
    this.focused += 1;
  }
}

class StubSvgElement extends StubElement {
  constructor(tagName = "svg", attrs = {}) {
    super(tagName, attrs);
  }
}

class StubHtmlElement extends StubElement {}

class StubInputElement extends StubHtmlElement {
  constructor({ type = "color", disabled = false, matchesDisabled = false } = {}) {
    super("input", { matchesDisabled });
    this.type = type;
    this.disabled = disabled;
  }
}

class StubSelectElement extends StubHtmlElement {
  constructor({ disabled = false } = {}) {
    super("select");
    this.disabled = disabled;
    this.multiple = false;
    this.size = 1;
  }
}

class StubLabelElement extends StubHtmlElement {
  constructor(control = null) {
    super("label");
    this.control = control;
  }
}

class StubTextNode extends StubNode {}

const savedGlobals = {};
const globalKeys = [
  "Element",
  "HTMLElement",
  "HTMLInputElement",
  "HTMLLabelElement",
  "HTMLSelectElement",
  "document",
  "window",
];

let docListeners;
let winListeners;
let uninstall = null;

function createEvent(type, { target, button = 0, key = "", defaultPrevented = false } = {}) {
  return {
    type,
    target,
    button,
    key,
    defaultPrevented,
    propagationStopped: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopPropagation() {
      this.propagationStopped = true;
    },
  };
}

function dispatchDocument(type, options) {
  const event = createEvent(type, options);
  for (const listener of docListeners.get(type) ?? []) {
    listener(event);
  }
  return event;
}

beforeEach(() => {
  docListeners = new Map();
  winListeners = new Map();
  for (const key of globalKeys) {
    savedGlobals[key] = Object.getOwnPropertyDescriptor(globalThis, key);
  }
  Object.assign(globalThis, {
    Element: StubElement,
    HTMLElement: StubHtmlElement,
    HTMLInputElement: StubInputElement,
    HTMLLabelElement: StubLabelElement,
    HTMLSelectElement: StubSelectElement,
    document: {
      addEventListener(type, fn) {
        if (!docListeners.has(type)) {
          docListeners.set(type, new Set());
        }
        docListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        docListeners.get(type)?.delete(fn);
      },
    },
    window: {
      addEventListener(type, fn) {
        if (!winListeners.has(type)) {
          winListeners.set(type, new Set());
        }
        winListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        winListeners.get(type)?.delete(fn);
      },
    },
  });
});

afterEach(() => {
  uninstall?.();
  uninstall = null;
  closeControlPopup();
  for (const key of globalKeys) {
    if (savedGlobals[key]) {
      Object.defineProperty(globalThis, key, savedGlobals[key]);
    } else {
      delete globalThis[key];
    }
  }
});

test("colorFromTarget resolves direct color inputs, associated labels, and non-HTML descendants while excluding nested interactive controls", () => {
  const color = new StubInputElement({ type: "color" });
  const text = new StubInputElement({ type: "text" });
  const htmlForLabel = new StubLabelElement(color);
  const labelSpan = htmlForLabel.appendChild(new StubHtmlElement("span"));
  const labelIcon = htmlForLabel.appendChild(new StubSvgElement("svg"));

  const wrappingLabel = new StubLabelElement(color);
  const wrapSpan = wrappingLabel.appendChild(new StubHtmlElement("span"));
  const nestedButton = wrappingLabel.appendChild(new StubHtmlElement("button"));
  const nestedButtonIcon = nestedButton.appendChild(new StubSvgElement("svg"));
  const nestedLink = wrappingLabel.appendChild(new StubHtmlElement("a", { href: "#help" }));
  const inertAnchor = wrappingLabel.appendChild(new StubHtmlElement("a"));
  const nestedEditable = wrappingLabel.appendChild(
    new StubHtmlElement("div", { contenteditable: "" }),
  );
  const nestedSelect = wrappingLabel.appendChild(new StubSelectElement());
  const nestedText = wrappingLabel.appendChild(new StubInputElement({ type: "text" }));
  wrappingLabel.appendChild(color);

  const outerButton = new StubHtmlElement("button");
  const labelInsideOuterButton = outerButton.appendChild(new StubLabelElement(color));

  const textLabel = new StubLabelElement(text);

  assert.equal(colorFromTarget(color), color);
  assert.equal(colorFromTarget(text), null);
  assert.equal(colorFromTarget(null), null);
  assert.equal(colorFromTarget(htmlForLabel), color);
  assert.equal(colorFromTarget(labelSpan), color);
  assert.equal(colorFromTarget(labelIcon), color);
  assert.equal(colorFromTarget(wrappingLabel), color);
  assert.equal(colorFromTarget(wrapSpan), color);
  assert.equal(colorFromTarget(inertAnchor), color);
  assert.equal(colorFromTarget(labelInsideOuterButton), color);
  assert.equal(colorFromTarget(nestedButton), null);
  assert.equal(colorFromTarget(nestedButtonIcon), null);
  assert.equal(colorFromTarget(nestedLink), null);
  assert.equal(colorFromTarget(nestedEditable), null);
  assert.equal(colorFromTarget(nestedSelect), null);
  assert.equal(colorFromTarget(nestedText), null);
  assert.equal(colorFromTarget(textLabel), null);
});

test("clicking an associated label opens and toggles the custom colour picker without leaking to the native dialog", () => {
  uninstall = installControls();
  const color = new StubInputElement({ type: "color" });
  const label = new StubLabelElement(color);
  const icon = label.appendChild(new StubSvgElement("svg"));

  const down1 = dispatchDocument("mousedown", { target: icon, button: 0 });
  assert.equal(down1.defaultPrevented, true);
  assert.equal(getPopup(), null);

  const click1 = dispatchDocument("click", { target: icon, button: 0 });
  assert.equal(click1.defaultPrevented, true);
  assert.equal(click1.propagationStopped, true);
  assert.equal(getPopup()?.kind, "color");
  assert.equal(getPopup()?.element, color);

  // Second press on the same label keeps the popup alive on mousedown and toggles it closed on click.
  const down2 = dispatchDocument("mousedown", { target: label, button: 0 });
  assert.equal(down2.defaultPrevented, true);
  assert.equal(getPopup()?.element, color);

  const click2 = dispatchDocument("click", { target: label, button: 0 });
  assert.equal(click2.defaultPrevented, true);
  assert.equal(click2.propagationStopped, true);
  assert.equal(getPopup(), null);
  assert.equal(color.focused, 1);
});

test("disabled, inert, secondary-button, text-node, and nested-button targets are never hijacked", () => {
  uninstall = installControls();
  const activeColor = new StubInputElement({ type: "color" });
  const activeLabel = new StubLabelElement(activeColor);
  const nestedButton = activeLabel.appendChild(new StubHtmlElement("button"));

  const disabledColor = new StubInputElement({ type: "color", disabled: true });
  const disabledLabel = new StubLabelElement(disabledColor);

  const fieldsetDisabledColor = new StubInputElement({ type: "color", matchesDisabled: true });
  const fieldsetDisabledLabel = new StubLabelElement(fieldsetDisabledColor);

  const inertContainer = new StubHtmlElement("div", { inert: true });
  const inertColor = inertContainer.appendChild(new StubInputElement({ type: "color" }));
  const inertLabel = new StubLabelElement(inertColor);

  for (const target of [nestedButton, disabledLabel, fieldsetDisabledLabel, inertLabel]) {
    const down = dispatchDocument("mousedown", { target, button: 0 });
    const click = dispatchDocument("click", { target, button: 0 });
    assert.equal(down.defaultPrevented, false);
    assert.equal(click.defaultPrevented, false);
    assert.equal(click.propagationStopped, false);
    assert.equal(getPopup(), null);
  }

  // Open a popup, then verify secondary mouse button and already-prevented clicks are ignored.
  const preventedClick = dispatchDocument("click", {
    target: activeLabel,
    button: 0,
    defaultPrevented: true,
  });
  assert.equal(preventedClick.propagationStopped, false);
  assert.equal(getPopup(), null);

  const secondaryClick = dispatchDocument("click", { target: activeLabel, button: 2 });
  assert.equal(secondaryClick.defaultPrevented, false);
  assert.equal(secondaryClick.propagationStopped, false);
  assert.equal(getPopup(), null);

  dispatchDocument("click", { target: activeLabel, button: 0 });
  assert.equal(getPopup()?.element, activeColor);
  const rightDown = dispatchDocument("mousedown", { target: activeLabel, button: 2 });
  assert.equal(rightDown.defaultPrevented, false);
  assert.equal(getPopup(), null);

  // Disabled, inert, and already-prevented keydown events are ignored too.
  for (const target of [disabledColor, fieldsetDisabledColor, inertColor]) {
    const keyEvent = dispatchDocument("keydown", { target, key: "Enter" });
    assert.equal(keyEvent.defaultPrevented, false);
    assert.equal(getPopup(), null);
  }
  dispatchDocument("keydown", { target: activeColor, key: "Enter", defaultPrevented: true });
  assert.equal(getPopup(), null);

  // Non-Element targets such as TextNodes are safely ignored.
  const textNode = new StubTextNode();
  assert.doesNotThrow(() => {
    dispatchDocument("mousedown", { target: textNode, button: 0 });
    dispatchDocument("click", { target: textNode, button: 0 });
    dispatchDocument("keydown", { target: textNode, key: "Enter" });
  });
});

test("installControls is idempotent and uninstall removes document listeners", () => {
  const firstUninstall = installControls();
  const duplicateUninstall = installControls();
  const color = new StubInputElement({ type: "color" });
  const label = new StubLabelElement(color);

  // Removing a duplicate no-op handle must not tear down the active listeners.
  duplicateUninstall();
  dispatchDocument("click", { target: label, button: 0 });
  assert.equal(getPopup()?.element, color);

  firstUninstall();
  assert.equal(getPopup(), null);
  assert.equal(docListeners.get("mousedown")?.size ?? 0, 0);
  assert.equal(docListeners.get("click")?.size ?? 0, 0);
  assert.equal(docListeners.get("keydown")?.size ?? 0, 0);
});

test("Enter and Space on a colour input prevent the native dialog even when another popup is open", () => {
  uninstall = installControls();
  const select = new StubSelectElement();
  const colorA = new StubInputElement({ type: "color" });
  const colorB = new StubInputElement({ type: "color" });

  // Case 1: a select popup is open while focus triggers Enter/Space on a colour input.
  openControlSelect(select);
  assert.equal(getPopup()?.kind, "select");

  const enterOverSelect = dispatchDocument("keydown", { target: colorA, key: "Enter" });
  assert.equal(enterOverSelect.defaultPrevented, true);
  assert.equal(getPopup()?.kind, "select");
  assert.equal(getPopup()?.element, select);

  const spaceOverSelect = dispatchDocument("keydown", { target: colorA, key: " " });
  assert.equal(spaceOverSelect.defaultPrevented, true);
  assert.equal(getPopup()?.kind, "select");
  assert.equal(getPopup()?.element, select);

  // Case 2: colorA popup is open while focus triggers Enter/Space on colorB.
  closeControlPopup();
  const openA = dispatchDocument("keydown", { target: colorA, key: "Enter" });
  assert.equal(openA.defaultPrevented, true);
  assert.equal(getPopup()?.kind, "color");
  assert.equal(getPopup()?.element, colorA);

  const spaceOnOtherColor = dispatchDocument("keydown", { target: colorB, key: " " });
  assert.equal(spaceOnOtherColor.defaultPrevented, true);
  assert.equal(getPopup()?.kind, "color");
  assert.equal(getPopup()?.element, colorA);

  // Case 3: pressing Space on the active colour input itself toggles it closed.
  const closeA = dispatchDocument("keydown", { target: colorA, key: " " });
  assert.equal(closeA.defaultPrevented, true);
  assert.equal(getPopup(), null);
  assert.equal(colorA.focused, 1);

  // Case 4: clicking another colour's label switches smoothly without closing early on mousedown.
  const labelB = new StubLabelElement(colorB);
  dispatchDocument("keydown", { target: colorA, key: "Enter" });
  assert.equal(getPopup()?.element, colorA);
  const switchDown = dispatchDocument("mousedown", { target: labelB, button: 0 });
  assert.equal(switchDown.defaultPrevented, true);
  assert.equal(getPopup()?.element, colorA);
  const switchClick = dispatchDocument("click", { target: labelB, button: 0 });
  assert.equal(switchClick.defaultPrevented, true);
  assert.equal(getPopup()?.element, colorB);
});
