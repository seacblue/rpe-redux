/**
 * Lightweight zero-dependency TSX loader and interactive React 19 mounting harness
 * for component unit tests running under `node --test`.
 */

import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { transformSync } from "rolldown/experimental";
import React, { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  TestDocument,
  TestElement,
  TestEvent,
  TestHTMLButtonElement,
  TestHTMLDialogElement,
  TestHTMLIFrameElement,
  TestHTMLInputElement,
  TestHTMLSelectElement,
  TestHTMLTextAreaElement,
  TestNode,
} from "./tsxDomNodes.mjs";

let loaderInstalled = false;

/** Install idempotent Node module hooks that transpile `.tsx` and stub style/asset imports. */
export function installTsxLoader() {
  if (loaderInstalled) {
    return;
  }
  loaderInstalled = true;
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (/\.(?:less|css|svg|png|jpe?g|webp|gif|woff2?|ttf)(?:\?.*)?$/iu.test(specifier)) {
        const clean = specifier.replace(/\?.*$/u, "");
        try {
          return nextResolve(clean, context);
        } catch {
          return {
            shortCircuit: true,
            url: `data:text/javascript,export default "";`,
          };
        }
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (/\.(?:less|css)$/iu.test(url)) {
        return {
          shortCircuit: true,
          format: "module",
          source: "export default {};",
        };
      }
      if (/\.(?:svg|png|jpe?g|webp|gif|woff2?|ttf)$/iu.test(url)) {
        return {
          shortCircuit: true,
          format: "module",
          source: `export default ${JSON.stringify(url)};`,
        };
      }
      if (url.startsWith("file:") && /\.tsx$/iu.test(url)) {
        const filePath = fileURLToPath(url);
        const source = readFileSync(filePath, "utf8");
        const transformed = transformSync(filePath, source, {
          lang: "tsx",
          jsx: { runtime: "automatic" },
        });
        return {
          shortCircuit: true,
          format: "module",
          source: transformed.code,
        };
      }
      return nextLoad(url, context);
    },
  });
}

/** Render one React element synchronously to static HTML markup for structural assertions. */
export function renderComponentMarkup(Component, props = {}) {
  return renderToStaticMarkup(React.createElement(Component, props));
}

/**
 * Create an isolated browser-like DOM environment and install it onto globalThis
 * until `cleanup()` is called. Supports React 19 `createRoot` + `act()`.
 */
export async function createInteractiveDom({ reducedMotion = false } = {}) {
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    HTMLIFrameElement: globalThis.HTMLIFrameElement,
    HTMLInputElement: globalThis.HTMLInputElement,
    HTMLTextAreaElement: globalThis.HTMLTextAreaElement,
    HTMLSelectElement: globalThis.HTMLSelectElement,
    HTMLButtonElement: globalThis.HTMLButtonElement,
    HTMLDialogElement: globalThis.HTMLDialogElement,
    SVGElement: globalThis.SVGElement,
    Element: globalThis.Element,
    Node: globalThis.Node,
    Event: globalThis.Event,
    CustomEvent: globalThis.CustomEvent,
    MouseEvent: globalThis.MouseEvent,
    KeyboardEvent: globalThis.KeyboardEvent,
    PointerEvent: globalThis.PointerEvent,
    ResizeObserver: globalThis.ResizeObserver,
    MutationObserver: globalThis.MutationObserver,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    getComputedStyle: globalThis.getComputedStyle,
    matchMedia: globalThis.matchMedia,
    localStorage: globalThis.localStorage,
    IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT,
  };

  const doc = new TestDocument();
  const winListeners = new Map();
  let rafId = 0;
  const rafTimers = new Map();
  const localStorageMap = new Map();

  const win = {
    document: doc,
    innerWidth: 1280,
    innerHeight: 720,
    devicePixelRatio: 1,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    navigator: globalThis.navigator ?? { userAgent: "node-test", platform: "Win32" },
    location: { href: "http://localhost/", origin: "http://localhost", pathname: "/" },
    HTMLElement: TestElement,
    HTMLIFrameElement: TestHTMLIFrameElement,
    HTMLInputElement: TestHTMLInputElement,
    HTMLTextAreaElement: TestHTMLTextAreaElement,
    HTMLSelectElement: TestHTMLSelectElement,
    HTMLButtonElement: TestHTMLButtonElement,
    HTMLDialogElement: TestHTMLDialogElement,
    SVGElement: TestElement,
    Element: TestElement,
    Node: TestNode,
    Event: TestEvent,
    CustomEvent: TestEvent,
    MouseEvent: TestEvent,
    KeyboardEvent: TestEvent,
    PointerEvent: TestEvent,
    localStorage: {
      getItem: (k) => (localStorageMap.has(k) ? localStorageMap.get(k) : null),
      setItem: (k, v) => localStorageMap.set(k, String(v)),
      removeItem: (k) => localStorageMap.delete(k),
      clear: () => localStorageMap.clear(),
    },
    matchMedia: (query) => ({
      matches: reducedMotion && query.includes("prefers-reduced-motion"),
      media: query,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }),
    getComputedStyle: () => ({
      fontSize: "16px",
      getPropertyValue: () => "",
    }),
    requestAnimationFrame(cb) {
      rafId += 1;
      const id = rafId;
      const timer = setTimeout(() => {
        rafTimers.delete(id);
        cb(Date.now());
      }, 0);
      rafTimers.set(id, timer);
      return id;
    },
    cancelAnimationFrame(id) {
      const timer = rafTimers.get(id);
      if (timer) {
        clearTimeout(timer);
        rafTimers.delete(id);
      }
    },
    _listeners: winListeners,
    addEventListener(type, listener, options) {
      const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
      const list = winListeners.get(type) ?? [];
      list.push({ listener, capture, once: typeof options === "object" && Boolean(options?.once) });
      winListeners.set(type, list);
    },
    removeEventListener(type, listener, options) {
      const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
      const list = winListeners.get(type);
      if (list) {
        winListeners.set(
          type,
          list.filter((item) => !(item.listener === listener && item.capture === capture)),
        );
      }
    },
    dispatchEvent(event) {
      for (const entry of [...(winListeners.get(event.type) ?? [])]) {
        event.currentTarget = win;
        if (typeof entry.listener === "function") {
          entry.listener.call(win, event);
        }
      }
      return !event.defaultPrevented;
    },
  };
  doc.defaultView = win;

  class TestResizeObserver {
    constructor(callback) {
      this.callback = callback;
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  class TestMutationObserver {
    constructor(callback) {
      this.callback = callback;
    }
    observe() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  }

  globalThis.window = win;
  globalThis.document = doc;
  globalThis.HTMLElement = TestElement;
  globalThis.HTMLIFrameElement = TestHTMLIFrameElement;
  globalThis.HTMLInputElement = TestHTMLInputElement;
  globalThis.HTMLTextAreaElement = TestHTMLTextAreaElement;
  globalThis.HTMLSelectElement = TestHTMLSelectElement;
  globalThis.HTMLButtonElement = TestHTMLButtonElement;
  globalThis.HTMLDialogElement = TestHTMLDialogElement;
  globalThis.SVGElement = TestElement;
  globalThis.Element = TestElement;
  globalThis.Node = TestNode;
  globalThis.Event = TestEvent;
  globalThis.CustomEvent = TestEvent;
  globalThis.MouseEvent = TestEvent;
  globalThis.KeyboardEvent = TestEvent;
  globalThis.PointerEvent = TestEvent;
  globalThis.ResizeObserver = TestResizeObserver;
  globalThis.MutationObserver = TestMutationObserver;
  globalThis.requestAnimationFrame = win.requestAnimationFrame;
  globalThis.cancelAnimationFrame = win.cancelAnimationFrame;
  globalThis.getComputedStyle = win.getComputedStyle;
  globalThis.matchMedia = win.matchMedia;
  globalThis.localStorage = win.localStorage;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import("react-dom/client");
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  let root = null;

  return {
    window: win,
    document: doc,
    container,
    TestEvent,
    async render(element) {
      await act(async () => {
        if (!root) {
          root = createRoot(container);
        }
        root.render(element);
      });
    },
    async act(fn) {
      await act(async () => {
        await fn();
      });
    },
    /** Change a React-controlled input/textarea/select value and fire input + change events. */
    async setInputValue(element, nextValue) {
      await act(async () => {
        const prevValue = element.value;
        const proto = Object.getPrototypeOf(element);
        const descriptor =
          Object.getOwnPropertyDescriptor(proto, "value") ??
          Object.getOwnPropertyDescriptor(TestElement.prototype, "value");
        if (descriptor?.set) {
          descriptor.set.call(element, nextValue);
        } else {
          element.value = nextValue;
        }
        if (element._valueTracker && typeof element._valueTracker.setValue === "function") {
          element._valueTracker.setValue(prevValue);
        }
        element.dispatchEvent(new TestEvent("input", { bubbles: true, cancelable: true }));
        element.dispatchEvent(new TestEvent("change", { bubbles: true, cancelable: true }));
      });
    },
    async cleanup() {
      for (const timer of rafTimers.values()) {
        clearTimeout(timer);
      }
      rafTimers.clear();
      if (root) {
        await act(async () => {
          root.unmount();
        });
        root = null;
      }
      for (const [key, value] of Object.entries(prev)) {
        if (value === undefined) {
          delete globalThis[key];
        } else {
          globalThis[key] = value;
        }
      }
    },
  };
}
