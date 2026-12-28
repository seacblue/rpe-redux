/**
 * Minimal browser-compatible DOM nodes, CSS selector matching, and bubbling event
 * primitives for React 19 component interaction tests under `node --test`.
 */

/** Match one simple selector token (`tag#id.class[attr=val]`) against an element. */
function matchesSimpleSelector(element, selector) {
  const trimmed = selector.trim();
  if (!trimmed || element.nodeType !== 1) {
    return false;
  }
  const tagMatch = trimmed.match(/^[a-zA-Z][a-zA-Z0-9-]*/u);
  if (tagMatch && element.tagName.toLowerCase() !== tagMatch[0].toLowerCase()) {
    return false;
  }
  for (const [, id] of trimmed.matchAll(/#([a-zA-Z0-9_-]+)/gu)) {
    if (element.id !== id) {
      return false;
    }
  }
  for (const [, className] of trimmed.matchAll(/\.([a-zA-Z0-9_-]+)/gu)) {
    if (!element.classList.contains(className)) {
      return false;
    }
  }
  const attrPattern = /\[([^\]=]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/gu;
  for (const [, name, dq, sq, bare] of trimmed.matchAll(attrPattern)) {
    const key = name.trim();
    if (!element.hasAttribute(key)) {
      return false;
    }
    const expected = dq ?? sq ?? bare;
    if (expected !== undefined && element.getAttribute(key) !== expected) {
      return false;
    }
  }
  return true;
}

/** Match a comma-separated list of descendant and direct-child CSS selectors. */
export function matchesSelector(element, selectorList) {
  for (const raw of selectorList.split(",")) {
    const tokens = raw.trim().split(/\s+/u).filter(Boolean);
    if (tokens.length === 0 || !matchesSimpleSelector(element, tokens[tokens.length - 1])) {
      continue;
    }
    let cursor = element.parentNode;
    let index = tokens.length - 2;
    let directChild = false;
    while (index >= 0 && cursor) {
      if (tokens[index] === ">") {
        directChild = true;
        index -= 1;
        continue;
      }
      if (matchesSimpleSelector(cursor, tokens[index])) {
        index -= 1;
        directChild = false;
      } else if (directChild) {
        break;
      }
      cursor = cursor.parentNode;
    }
    if (index < 0) {
      return true;
    }
  }
  return false;
}

/** Lightweight DOM event supporting capture, bubbling, and propagation cancellation. */
export class TestEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.bubbles = Boolean(init.bubbles);
    this.cancelable = Boolean(init.cancelable);
    this.defaultPrevented = false;
    this.cancelBubble = false;
    this.immediateStopped = false;
    this.target = null;
    this.currentTarget = null;
    this.eventPhase = 0;
    this.timeStamp = Date.now();
    Object.assign(this, init);
  }
  preventDefault() {
    if (this.cancelable) {
      this.defaultPrevented = true;
    }
  }
  stopPropagation() {
    this.cancelBubble = true;
  }
  stopImmediatePropagation() {
    this.cancelBubble = true;
    this.immediateStopped = true;
  }
}

/** Base DOM node implementing tree links and listener dispatch. */
export class TestNode {
  constructor(nodeType, ownerDocument) {
    this.nodeType = nodeType;
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.childNodes = [];
    this._listeners = new Map();
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get lastChild() {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }
  get nextSibling() {
    if (!this.parentNode) {
      return null;
    }
    const index = this.parentNode.childNodes.indexOf(this);
    return index >= 0 ? (this.parentNode.childNodes[index + 1] ?? null) : null;
  }
  get previousSibling() {
    if (!this.parentNode) {
      return null;
    }
    const index = this.parentNode.childNodes.indexOf(this);
    return index > 0 ? (this.parentNode.childNodes[index - 1] ?? null) : null;
  }
  get isConnected() {
    let cursor = this;
    while (cursor) {
      if (cursor === this.ownerDocument) {
        return true;
      }
      cursor = cursor.parentNode;
    }
    return false;
  }
  appendChild(child) {
    if (child.parentNode) {
      child.parentNode.removeChild(child);
    }
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  insertBefore(child, reference) {
    if (!reference) {
      return this.appendChild(child);
    }
    if (child.parentNode) {
      child.parentNode.removeChild(child);
    }
    const index = this.childNodes.indexOf(reference);
    if (index < 0) {
      return this.appendChild(child);
    }
    child.parentNode = this;
    this.childNodes.splice(index, 0, child);
    return child;
  }
  removeChild(child) {
    const index = this.childNodes.indexOf(child);
    if (index >= 0) {
      this.childNodes.splice(index, 1);
      child.parentNode = null;
    }
    return child;
  }
  contains(other) {
    let cursor = other;
    while (cursor) {
      if (cursor === this) {
        return true;
      }
      cursor = cursor.parentNode;
    }
    return false;
  }
  addEventListener(type, listener, options) {
    const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
    const list = this._listeners.get(type) ?? [];
    if (!list.some((item) => item.listener === listener && item.capture === capture)) {
      list.push({ listener, capture, once: typeof options === "object" && Boolean(options?.once) });
      this._listeners.set(type, list);
    }
  }
  removeEventListener(type, listener, options) {
    const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
    const list = this._listeners.get(type);
    if (list) {
      this._listeners.set(
        type,
        list.filter((item) => !(item.listener === listener && item.capture === capture)),
      );
    }
  }
  dispatchEvent(event) {
    event.target = this;
    const path = [];
    let cursor = this;
    while (cursor) {
      path.push(cursor);
      cursor = cursor.parentNode;
    }
    if (this.ownerDocument?.defaultView) {
      path.push(this.ownerDocument.defaultView);
    }
    const invoke = (target, capturePhase) => {
      for (const entry of [...(target._listeners?.get(event.type) ?? [])]) {
        if (entry.capture !== capturePhase) {
          continue;
        }
        event.currentTarget = target;
        if (entry.once) {
          target.removeEventListener(event.type, entry.listener, entry.capture);
        }
        if (typeof entry.listener === "function") {
          entry.listener.call(target, event);
        } else if (entry.listener && typeof entry.listener.handleEvent === "function") {
          entry.listener.handleEvent(event);
        }
        if (event.immediateStopped) {
          break;
        }
      }
    };
    for (let i = path.length - 1; i > 0; i -= 1) {
      event.eventPhase = 1;
      invoke(path[i], true);
      if (event.cancelBubble) {
        return !event.defaultPrevented;
      }
    }
    event.eventPhase = 2;
    invoke(this, true);
    if (!event.immediateStopped) {
      invoke(this, false);
    }
    if (event.bubbles && !event.cancelBubble) {
      for (let i = 1; i < path.length; i += 1) {
        event.eventPhase = 3;
        invoke(path[i], false);
        if (event.cancelBubble) {
          break;
        }
      }
    }
    return !event.defaultPrevented;
  }
}

/** DOM text node. */
export class TestTextNode extends TestNode {
  constructor(text, ownerDocument) {
    super(3, ownerDocument);
    this._data = String(text);
  }
  get nodeValue() {
    return this._data;
  }
  set nodeValue(value) {
    this._data = String(value);
  }
  get data() {
    return this._data;
  }
  set data(value) {
    this._data = String(value);
  }
  get textContent() {
    return this._data;
  }
  set textContent(value) {
    this._data = String(value);
  }
}

/** DOM comment node used by React portals and hydration markers. */
export class TestCommentNode extends TestNode {
  constructor(text, ownerDocument) {
    super(8, ownerDocument);
    this.data = String(text);
  }
}

/** DOM element implementing attributes, focus, style, geometry, and selector queries. */
export class TestElement extends TestNode {
  constructor(tagName, ownerDocument, namespaceURI = "http://www.w3.org/1999/xhtml") {
    super(1, ownerDocument);
    this.tagName = tagName.toUpperCase();
    this.nodeName = this.tagName;
    this.localName = tagName.toLowerCase();
    this.namespaceURI = namespaceURI;
    this._attributes = new Map();
    this._value = "";
    this._checked = false;
    this.disabled = false;
    this.inert = false;
    this.tabIndex = -1;
    this.isContentEditable = false;
    this.oninput = null;
    this.onchange = null;
    this.onkeydown = null;
    this.onkeyup = null;
    this.onclick = null;
    this.onpointerdown = null;
    this.onpointermove = null;
    this.onpointerup = null;
    this.onwheel = null;
    this.onfocus = null;
    this.onblur = null;
    this.onanimationend = null;
    this._rect = { left: 0, top: 0, width: 120, height: 32, right: 120, bottom: 32, x: 0, y: 0 };
    const styleStore = new Map();
    this.style = new Proxy(
      {
        setProperty(name, value) {
          styleStore.set(name, String(value));
        },
        removeProperty(name) {
          styleStore.delete(name);
        },
        getPropertyValue(name) {
          return styleStore.get(name) ?? "";
        },
      },
      {
        get(target, prop) {
          return prop in target ? target[prop] : (styleStore.get(String(prop)) ?? "");
        },
        set(_target, prop, value) {
          if (value === "" || value === null || value === undefined) {
            styleStore.delete(String(prop));
          } else {
            styleStore.set(String(prop), String(value));
          }
          return true;
        },
      },
    );
    const self = this;
    this.classList = {
      add(...names) {
        const set = new Set(self.className.split(/\s+/u).filter(Boolean));
        names.filter(Boolean).forEach((name) => set.add(name));
        self.className = [...set].join(" ");
      },
      remove(...names) {
        const set = new Set(self.className.split(/\s+/u).filter(Boolean));
        names.forEach((name) => set.delete(name));
        self.className = [...set].join(" ");
      },
      contains(name) {
        return self.className.split(/\s+/u).includes(name);
      },
      toggle(name, force) {
        const next = force === undefined ? !this.contains(name) : Boolean(force);
        if (next) {
          this.add(name);
        } else {
          this.remove(name);
        }
        return next;
      },
    };
    this.dataset = new Proxy(
      {},
      {
        get(_target, prop) {
          const attr = `data-${String(prop).replace(/[A-Z]/gu, (m) => `-${m.toLowerCase()}`)}`;
          return self._attributes.get(attr);
        },
        set(_target, prop, value) {
          const attr = `data-${String(prop).replace(/[A-Z]/gu, (m) => `-${m.toLowerCase()}`)}`;
          self.setAttribute(attr, String(value));
          return true;
        },
      },
    );
  }
  get id() {
    return this._attributes.get("id") ?? "";
  }
  set id(value) {
    this.setAttribute("id", String(value));
  }
  get className() {
    return this._attributes.get("class") ?? "";
  }
  set className(value) {
    this._attributes.set("class", String(value));
  }
  get type() {
    return this._attributes.get("type") ?? (this.tagName === "INPUT" ? "text" : "");
  }
  set type(value) {
    this.setAttribute("type", String(value));
  }
  get value() {
    return this._value;
  }
  set value(next) {
    this._value = next === null || next === undefined ? "" : String(next);
  }
  get defaultValue() {
    return this._attributes.get("value") ?? "";
  }
  set defaultValue(next) {
    this._attributes.set("value", String(next));
    if (!this._value) {
      this._value = String(next);
    }
  }
  get valueAsNumber() {
    return this._value.trim() === "" ? Number.NaN : Number(this._value);
  }
  get checked() {
    return this._checked;
  }
  set checked(next) {
    this._checked = Boolean(next);
  }
  get defaultChecked() {
    return this.hasAttribute("checked");
  }
  set defaultChecked(next) {
    if (next) {
      this.setAttribute("checked", "");
    } else {
      this.removeAttribute("checked");
    }
  }
  get validity() {
    const min = this.getAttribute("min");
    const max = this.getAttribute("max");
    if (this.type === "number" || this.type === "range") {
      const parsed = Number(this._value);
      const validNum = this._value.trim() !== "" && Number.isFinite(parsed);
      const aboveMin = min === null || min === "" || (validNum && parsed >= Number(min));
      const belowMax = max === null || max === "" || (validNum && parsed <= Number(max));
      return { valid: validNum && aboveMin && belowMax };
    }
    return { valid: true };
  }
  get children() {
    return this.childNodes.filter((node) => node.nodeType === 1);
  }
  get textContent() {
    return this.childNodes.map((node) => node.textContent ?? "").join("");
  }
  set textContent(value) {
    this.childNodes = [];
    if (value !== "" && value !== null && value !== undefined) {
      this.appendChild(new TestTextNode(String(value), this.ownerDocument));
    }
  }
  get innerHTML() {
    return this.textContent;
  }
  set innerHTML(value) {
    this.textContent = value;
  }
  get selectionStart() {
    return this._selectionStart ?? this._value.length;
  }
  set selectionStart(value) {
    this._selectionStart = value;
  }
  get selectionEnd() {
    return this._selectionEnd ?? this._value.length;
  }
  set selectionEnd(value) {
    this._selectionEnd = value;
  }
  setSelectionRange(start, end) {
    this._selectionStart = start;
    this._selectionEnd = end;
  }
  setAttribute(name, value) {
    const key = String(name);
    const val = String(value);
    this._attributes.set(key, val);
    if (key === "disabled") {
      this.disabled = true;
    } else if (key === "inert") {
      this.inert = true;
    } else if (key === "tabindex") {
      this.tabIndex = Number(val);
    } else if (
      key === "value" &&
      (this.tagName === "INPUT" || this.tagName === "TEXTAREA" || this.tagName === "OPTION")
    ) {
      this._value = val;
    }
  }
  setAttributeNS(_ns, name, value) {
    this.setAttribute(name, value);
  }
  getAttribute(name) {
    const key = String(name);
    if ((key === "disabled" && this.disabled) || (key === "inert" && this.inert)) {
      return "";
    }
    return this._attributes.has(key) ? this._attributes.get(key) : null;
  }
  hasAttribute(name) {
    const key = String(name);
    return (
      (key === "disabled" && this.disabled) ||
      (key === "inert" && this.inert) ||
      this._attributes.has(key)
    );
  }
  removeAttribute(name) {
    const key = String(name);
    this._attributes.delete(key);
    if (key === "disabled") {
      this.disabled = false;
    } else if (key === "inert") {
      this.inert = false;
    }
  }
  matches(selector) {
    return matchesSelector(this, selector);
  }
  closest(selector) {
    let cursor = this;
    while (cursor && cursor.nodeType === 1) {
      if (matchesSelector(cursor, selector)) {
        return cursor;
      }
      cursor = cursor.parentNode;
    }
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 1) {
          if (matchesSelector(child, selector)) {
            out.push(child);
          }
          walk(child);
        }
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  getBoundingClientRect() {
    return { ...this._rect };
  }
  getClientRects() {
    return this.isConnected ? [this.getBoundingClientRect()] : [];
  }
  setBoundingClientRect(rect) {
    this._rect = {
      left: rect.left ?? 0,
      top: rect.top ?? 0,
      width: rect.width ?? 0,
      height: rect.height ?? 0,
      right: (rect.left ?? 0) + (rect.width ?? 0),
      bottom: (rect.top ?? 0) + (rect.height ?? 0),
      x: rect.left ?? 0,
      y: rect.top ?? 0,
    };
  }
  focus() {
    if (!this.ownerDocument) {
      return;
    }
    const previous = this.ownerDocument.activeElement;
    if (previous && previous !== this) {
      previous.dispatchEvent(new TestEvent("blur", { bubbles: false }));
    }
    this.ownerDocument.activeElement = this;
    this.dispatchEvent(new TestEvent("focus", { bubbles: false }));
    this.dispatchEvent(new TestEvent("focusin", { bubbles: true }));
  }
  blur() {
    if (this.ownerDocument?.activeElement === this) {
      this.ownerDocument.activeElement = this.ownerDocument.body;
      this.dispatchEvent(new TestEvent("blur", { bubbles: false }));
      this.dispatchEvent(new TestEvent("focusout", { bubbles: true }));
    }
  }
  click() {
    if (!this.disabled) {
      if (this.tagName === "INPUT" && this.type === "checkbox") {
        this._checked = !this._checked;
      }
      this.dispatchEvent(new TestEvent("click", { bubbles: true, cancelable: true, button: 0 }));
    }
  }
  show() {
    this.open = true;
    this.setAttribute("open", "");
  }
  showModal() {
    this.open = true;
    this.setAttribute("open", "");
  }
  close() {
    this.open = false;
    this.removeAttribute("open");
  }
  setPointerCapture() {}
  releasePointerCapture() {}
  hasPointerCapture() {
    return false;
  }
  scrollIntoView() {}
  cloneNode(deep = false) {
    const clone = new TestElement(this.localName, this.ownerDocument, this.namespaceURI);
    for (const [key, val] of this._attributes.entries()) {
      clone._attributes.set(key, val);
    }
    if (deep) {
      for (const child of this.childNodes) {
        if (child.nodeType === 3) {
          clone.appendChild(new TestTextNode(child.data, this.ownerDocument));
        } else if (child.nodeType === 1) {
          clone.appendChild(child.cloneNode(true));
        }
      }
    }
    return clone;
  }
}

export class TestHTMLIFrameElement extends TestElement {}
export class TestHTMLInputElement extends TestElement {
  get value() {
    return super.value;
  }
  set value(next) {
    super.value = next;
  }
  get checked() {
    return super.checked;
  }
  set checked(next) {
    super.checked = next;
  }
}
export class TestHTMLTextAreaElement extends TestElement {
  get value() {
    return super.value;
  }
  set value(next) {
    super.value = next;
  }
}
export class TestHTMLSelectElement extends TestElement {
  get value() {
    return super.value;
  }
  set value(next) {
    super.value = next;
  }
  get options() {
    return this.querySelectorAll("option");
  }
  get selectedIndex() {
    return this.options.findIndex((option) => option.value === this.value);
  }
}
export class TestHTMLButtonElement extends TestElement {}
export class TestHTMLDialogElement extends TestElement {}

function elementClassForTag(tagName) {
  switch (tagName.toLowerCase()) {
    case "iframe":
      return TestHTMLIFrameElement;
    case "input":
      return TestHTMLInputElement;
    case "textarea":
      return TestHTMLTextAreaElement;
    case "select":
      return TestHTMLSelectElement;
    case "button":
      return TestHTMLButtonElement;
    case "dialog":
      return TestHTMLDialogElement;
    default:
      return TestElement;
  }
}

/** Root DOM document for one isolated component test. */
export class TestDocument extends TestNode {
  constructor() {
    super(9, null);
    this.ownerDocument = this;
    this.nodeName = "#document";
    this.documentElement = new TestElement("html", this);
    this.head = new TestElement("head", this);
    this.body = new TestElement("body", this);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
    this.appendChild(this.documentElement);
    this.activeElement = this.body;
    this.defaultView = null;
    this.oninput = null;
    this.onchange = null;
    this.onkeydown = null;
    this.onkeyup = null;
    this.onclick = null;
    this.onpointerdown = null;
    this.onpointermove = null;
    this.onpointerup = null;
    this.onwheel = null;
  }
  createElement(tag) {
    const Ctor = elementClassForTag(tag);
    return new Ctor(tag, this);
  }
  createElementNS(ns, tag) {
    return new TestElement(tag, this, ns);
  }
  createTextNode(text) {
    return new TestTextNode(text, this);
  }
  createComment(text) {
    return new TestCommentNode(text, this);
  }
  getElementById(id) {
    return this.body.querySelector(`#${id}`);
  }
  querySelector(selector) {
    return this.documentElement.querySelector(selector);
  }
  querySelectorAll(selector) {
    return this.documentElement.querySelectorAll(selector);
  }
  createEvent() {
    return new TestEvent("event");
  }
}
