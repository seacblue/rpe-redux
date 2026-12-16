/** Shared pointer lifecycle for judge-line marquee lists. */
import assert from "node:assert/strict";
import test from "node:test";
import { createListMarqueeController } from "../../../frontend/screens/editor/lineSelection/useListMarquee.ts";

/** Build a pointer-down event with overrides for threshold and modifier tests. */
function pointerStart(overrides = {}) {
  return {
    button: 0,
    clientX: 10,
    clientY: 108,
    pointerId: 1,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    prevented: 0,
    preventDefault() {
      this.prevented += 1;
    },
    ...overrides,
  };
}

/** Install deterministic animation-frame, timer, and window listeners for one test. */
function withMarqueeEnvironment(run) {
  const previousWindow = globalThis.window;
  const previousRequest = globalThis.requestAnimationFrame;
  const previousCancel = globalThis.cancelAnimationFrame;
  let nextFrame = 1;
  let nextTimer = 1;
  const frames = new Map();
  const timers = new Map();
  const listeners = new Map();
  const fakeWindow = {
    addEventListener(type, listener) {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    setTimeout(callback, delay) {
      const id = nextTimer++;
      timers.set(id, { callback, delay });
      return id;
    },
  };
  globalThis.window = fakeWindow;
  globalThis.requestAnimationFrame = (callback) => {
    const id = nextFrame++;
    frames.set(id, callback);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    frames.delete(id);
  };
  try {
    return run({ frames, timers, listeners });
  } finally {
    if (previousWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = previousWindow;
    }
    if (previousRequest === undefined) {
      delete globalThis.requestAnimationFrame;
    } else {
      globalThis.requestAnimationFrame = previousRequest;
    }
    if (previousCancel === undefined) {
      delete globalThis.cancelAnimationFrame;
    } else {
      globalThis.cancelAnimationFrame = previousCancel;
    }
  }
}

/** Run the currently queued animation frame. */
function runNextFrame(env) {
  const next = env.frames.entries().next().value;
  if (!next) {
    return false;
  }
  const [id, callback] = next;
  env.frames.delete(id);
  callback(0);
  return true;
}

/** Fire every pending timeout, including the marquee's click-suppression reset. */
function runTimers(env) {
  const pending = [...env.timers.values()];
  env.timers.clear();
  for (const timer of pending) {
    timer.callback();
  }
}

/** Dispatch one window pointer event to the listeners installed by the controller. */
function emit(env, type, event) {
  for (const listener of [...(env.listeners.get(type) ?? [])]) {
    listener(event);
  }
}

/** Count every currently registered window listener across all event types. */
function listenerCount(env) {
  let count = 0;
  for (const set of env.listeners.values()) {
    count += set.size;
  }
  return count;
}

/** Build one scrolling list, rows, and observable callbacks for a controller test. */
function createHarness(env, { rowTops = [0, 20, 40], listHeight = 100, scrollHeight = 240 } = {}) {
  const listTop = 100;
  let scrollTop = 0;
  const list = {
    clientLeft: 0,
    clientTop: 0,
    clientHeight: listHeight,
    scrollHeight,
    get scrollTop() {
      return scrollTop;
    },
    set scrollTop(value) {
      scrollTop = value;
    },
    getBoundingClientRect() {
      return {
        left: 0,
        top: listTop,
        width: 200,
        height: listHeight,
        right: 200,
        bottom: listTop + listHeight,
      };
    },
  };
  const rows = new Map(
    rowTops.map((top, offset) => {
      const index = offset + 1;
      return [
        index,
        {
          dataset: { lineIndex: String(index) },
          getBoundingClientRect() {
            const viewportTop = listTop + top - scrollTop;
            return {
              left: 5,
              top: viewportTop,
              width: 190,
              height: 20,
              right: 195,
              bottom: viewportTop + 20,
            };
          },
        },
      ];
    }),
  );
  const snapshots = [];
  const previews = [];
  const clicks = [];
  const controller = createListMarqueeController({
    container: () => list,
    rows: () => rows.values(),
    onChange: (snapshot) => {
      snapshots.push(snapshot);
    },
  });
  const handlers = {
    onPreview(preview, modifiers) {
      previews.push({
        selection: [...preview.selection],
        focus: preview.focus,
        mode: preview.mode,
        lines: [...preview.lines],
        modifiers: { ...modifiers },
      });
    },
    onClick(index, modifiers) {
      clicks.push({ index, modifiers: { ...modifiers } });
    },
  };
  return { list, controller, handlers, snapshots, previews, clicks };
}

test("a sub-threshold press becomes one click and suppresses the click for 80 ms", () => {
  withMarqueeEnvironment((env) => {
    const harness = createHarness(env);
    const start = pointerStart();
    assert.equal(harness.controller.begin(start, 1, new Set([1]), harness.handlers), true);
    assert.equal(start.prevented, 1);
    assert.equal(listenerCount(env), 4);
    assert.deepEqual([...harness.snapshots.at(-1).preview], [1]);
    assert.deepEqual([...harness.snapshots.at(-1).touched], [1]);

    emit(env, "pointermove", { pointerId: 1, clientX: 12, clientY: 108 });
    emit(env, "pointermove", { pointerId: 1, clientX: 13, clientY: 108 });
    assert.equal(env.frames.size, 1);
    assert.equal(runNextFrame(env), true);

    emit(env, "pointerup", { pointerId: 1, clientX: 13, clientY: 108 });
    assert.deepEqual(harness.previews, []);
    assert.deepEqual(harness.clicks, [
      {
        index: 1,
        modifiers: { ctrlKey: false, metaKey: false, shiftKey: false },
      },
    ]);
    assert.equal(harness.controller.isClickSuppressed(), true);
    assert.equal(env.frames.size, 0);
    assert.equal(listenerCount(env), 0);
    assert.equal(harness.snapshots.at(-1).rect, null);
    assert.equal(harness.snapshots.at(-1).preview, null);
    assert.equal(harness.snapshots.at(-1).touched, null);
    const timer = [...env.timers.values()][0];
    assert.equal(timer?.delay, 80);
    runTimers(env);
    assert.equal(harness.controller.isClickSuppressed(), false);
  });
});

test("edge dragging auto-scrolls by frame, stops at the middle, and commits the release once", () => {
  withMarqueeEnvironment((env) => {
    const harness = createHarness(env, {
      rowTops: [0, 20, 40, 60],
      scrollHeight: 240,
    });
    harness.controller.begin(pointerStart(), 1, new Set([1]), harness.handlers);

    emit(env, "pointermove", { pointerId: 1, clientX: 10, clientY: 193 });
    emit(env, "pointermove", { pointerId: 1, clientX: 10, clientY: 195 });
    assert.equal(env.frames.size, 1);
    assert.equal(harness.list.scrollTop, 0);

    assert.equal(runNextFrame(env), true);
    assert.equal(harness.list.scrollTop, 14);
    assert.deepEqual([...harness.snapshots.at(-1).preview], [1, 2, 3, 4]);
    assert.deepEqual(harness.snapshots.at(-1).rect, {
      left: 10,
      top: 8,
      width: 1,
      height: 101,
    });
    assert.equal(env.frames.size, 1);

    assert.equal(runNextFrame(env), true);
    assert.equal(harness.list.scrollTop, 28);
    assert.equal(env.frames.size, 1);

    emit(env, "pointermove", { pointerId: 1, clientX: 10, clientY: 130 });
    assert.equal(env.frames.size, 1);
    assert.equal(runNextFrame(env), true);
    assert.equal(harness.list.scrollTop, 28);
    assert.equal(env.frames.size, 0);
    assert.deepEqual([...harness.snapshots.at(-1).touched], [1, 2, 3]);

    emit(env, "pointerup", { pointerId: 1, clientX: 10, clientY: 130 });
    assert.deepEqual(harness.clicks, []);
    assert.deepEqual(harness.previews, [
      {
        selection: [1, 2, 3],
        focus: 3,
        mode: "replace",
        lines: [1, 2, 3],
        modifiers: { ctrlKey: false, metaKey: false, shiftKey: false },
      },
    ]);
    assert.equal(env.frames.size, 0);
    assert.equal(listenerCount(env), 0);
    assert.equal(harness.snapshots.at(-1).rect, null);
    assert.equal(harness.controller.consumeSuppressedClick(), true);
    assert.equal(harness.controller.consumeSuppressedClick(), false);
  });
});

test("foreign pointer ids are ignored and cancel or blur clears the gesture", () => {
  withMarqueeEnvironment((env) => {
    const harness = createHarness(env);
    const rightButton = pointerStart({ button: 2 });
    assert.equal(harness.controller.begin(rightButton, 1, new Set([1]), harness.handlers), false);
    assert.equal(rightButton.prevented, 0);
    assert.equal(listenerCount(env), 0);
    assert.equal(harness.snapshots.length, 0);

    harness.controller.begin(pointerStart({ pointerId: 7 }), 1, new Set([1]), harness.handlers);
    assert.equal(listenerCount(env), 4);
    emit(env, "pointermove", { pointerId: 8, clientX: 80, clientY: 190 });
    assert.equal(env.frames.size, 0);
    emit(env, "pointerup", { pointerId: 8, clientX: 80, clientY: 190 });
    assert.deepEqual(harness.previews, []);
    assert.deepEqual(harness.clicks, []);
    assert.equal(listenerCount(env), 4);

    emit(env, "pointercancel", { pointerId: 7 });
    assert.equal(listenerCount(env), 0);
    assert.equal(harness.snapshots.at(-1).rect, null);
    assert.equal(harness.snapshots.at(-1).preview, null);

    harness.controller.begin(pointerStart({ pointerId: 9 }), 1, new Set([1]), harness.handlers);
    emit(env, "blur", {});
    assert.equal(listenerCount(env), 0);
    assert.equal(env.frames.size, 0);
    assert.deepEqual(harness.previews, []);
    assert.deepEqual(harness.clicks, []);
  });
});
