/**
 * Verifies the curve ghost draws real note skin heads and holds instead of
 * procedural blocks, and that a Hold's head stays on its start anchor.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { drawCurveGhost } from "../../../frontend/screens/editor/workspace/timeline/notes/curveGhostDrawing.ts";

/** A palette with the fields the ghost reads. */
const palette = {
  bottomValue: "#ffffff",
  noteTap: "#111111",
  noteHold: "#222222",
  noteFlick: "#333333",
  noteDrag: "#444444",
  noteFallback: "#555555",
};

/** A beat-to-y projection where larger beats sit higher on screen. */
function vertical(beat) {
  return 1000 - beat * 100;
}

/** A recording 2D context with only the methods the ghost uses. */
function recordingContext() {
  const calls = [];
  const record =
    (name) =>
    (...args) =>
      calls.push({ name, args });
  return {
    calls,
    save: record("save"),
    restore: record("restore"),
    beginPath: record("beginPath"),
    moveTo: record("moveTo"),
    lineTo: record("lineTo"),
    stroke: record("stroke"),
    setLineDash: record("setLineDash"),
    fillRect: record("fillRect"),
    strokeRect: record("strokeRect"),
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 0,
    globalAlpha: 1,
    filter: "none",
  };
}

/** A receiver exposing the ghost's viewport and a recording skin. */
function receiver(notes, skin, noteBatch) {
  return {
    gestures: {
      curveGhost: () => notes,
    },
    cache: {
      palette: () => palette,
    },
    appearance: { skin },
    ...(noteBatch ? { noteBatch } : {}),
    viewport: {
      noteHorizontal: (position) => 200 + position,
      noteWidth: () => 60,
      clampNoteHorizontal: (horizontal) => horizontal,
      vertical,
    },
  };
}

test("the curve ghost packs X through the same batch path as committed notes", () => {
  const positionX = 123.456789;
  const batchCalls = [];
  const noteBatch = {
    addHold: (_skin, _highlight, headX) => {
      batchCalls.push(Number(new Float32Array([headX])[0]));
      return true;
    },
    addHead: () => true,
  };
  const skin = {
    hold: () => {
      throw new Error("curve Hold ghost must not bypass the note batch");
    },
    head: () => {
      throw new Error("curve note ghost must not bypass the note batch");
    },
  };
  const context = recordingContext();

  drawCurveGhost.call(
    receiver([{ type: 2, positionX, startTime: [1, 0, 1], endTime: [2, 0, 1] }], skin, noteBatch),
    context,
  );

  assert.deepEqual(
    batchCalls,
    [Number(new Float32Array([200 + positionX])[0])],
    "curve ghost X must use the same Float32 batch precision as committed notes",
  );
});

test("the ghost renders real skin holds and heads", () => {
  const calls = [];
  const skin = {
    hold: (...args) => {
      calls.push({ kind: "hold", args });
      return true;
    },
    head: (...args) => {
      calls.push({ kind: "head", args });
      return true;
    },
  };
  const notes = [
    {
      type: 2,
      positionX: 0,
      startTime: [1, 0, 1],
      endTime: [1, 1, 4],
    },
    {
      type: 4,
      positionX: 100,
      startTime: [2, 0, 1],
      endTime: [2, 0, 1],
    },
  ];
  const context = recordingContext();

  drawCurveGhost.call(receiver(notes, skin), context);

  assert.equal(calls.length, 2);
  assert.equal(calls[0].kind, "hold");
  assert.equal(calls[0].args[2], 900, "the Hold head stays on the start anchor");
  assert.equal(calls[0].args[3], 875, "the Hold body reaches the end anchor");
  assert.equal(calls[1].kind, "head");
  assert.equal(calls[1].args[3], 800);
  assert.equal(context.filter, "saturate(0.58) brightness(1.12)");
  assert.equal(
    context.calls.filter((call) => call.name === "fillRect").length,
    0,
    "no procedural note blocks are painted when the skin is available",
  );
});

test("a missing skin falls back to translucent geometry", () => {
  const notes = [
    {
      type: 2,
      positionX: 0,
      startTime: [1, 0, 1],
      endTime: [1, 1, 4],
    },
  ];
  const context = recordingContext();

  drawCurveGhost.call(receiver(notes, null), context);

  const fills = context.calls.filter((call) => call.name === "fillRect");
  assert.ok(fills.length >= 2, "the body and the start cap are drawn");
  assert.equal(fills[0].args[1], 875, "the body begins at the later end beat");
  assert.equal(fills[1].args[1], 897, "the cap sits on the start anchor");
});

test("non-Hold ghosts ignore inverted, stale, missing, and poisoned endTime without mutation", () => {
  let endReads = 0;
  const invertedTap = { type: 1, positionX: -50, startTime: [3, 0, 1], endTime: [1, 0, 1] };
  const staleFlick = { type: 3, positionX: 0, startTime: [4, 0, 1], endTime: [12, 0, 1] };
  const missingDrag = { type: 4, positionX: 50, startTime: [5, 0, 1] };
  const poisonedTap = { type: 1, positionX: 100, startTime: [6, 0, 1] };
  Object.defineProperty(poisonedTap, "endTime", {
    configurable: true,
    get() {
      endReads += 1;
      throw new Error("non-Hold endTime must not be read");
    },
  });
  const notes = [invertedTap, staleFlick, missingDrag, poisonedTap];

  const skinCalls = [];
  const skin = {
    hold: (...args) => {
      skinCalls.push({ kind: "hold", args });
      return true;
    },
    head: (...args) => {
      skinCalls.push({ kind: "head", args });
      return true;
    },
  };
  const skinContext = recordingContext();
  drawCurveGhost.call(receiver(notes, skin), skinContext);

  assert.equal(endReads, 0);
  assert.equal(skinCalls.length, 4);
  assert.deepEqual(
    skinCalls.map((call) => [call.kind, call.args[1], call.args[3]]),
    [
      ["head", 1, vertical(3)],
      ["head", 3, vertical(4)],
      ["head", 4, vertical(5)],
      ["head", 1, vertical(6)],
    ],
  );
  assert.deepEqual(
    skinContext.calls
      .filter((call) => call.name === "moveTo" || call.name === "lineTo")
      .map((call) => call.args[1]),
    [vertical(3), vertical(4), vertical(5), vertical(6)],
  );

  const fallbackContext = recordingContext();
  drawCurveGhost.call(receiver(notes, null), fallbackContext);
  assert.equal(endReads, 0);
  assert.equal(fallbackContext.calls.filter((call) => call.name === "fillRect").length, 4);
  assert.deepEqual(invertedTap.endTime, [1, 0, 1]);
  assert.deepEqual(staleFlick.endTime, [12, 0, 1]);
});

test("reversed Hold ghosts are omitted while zero-length and string-typed Holds render cleanly", () => {
  const reversedHold = { type: 2, positionX: 0, startTime: [4, 0, 1], endTime: [2, 0, 1] };
  const stringReversed = { type: "2", positionX: 20, startTime: [5, 0, 1], endTime: [1, 0, 1] };
  const onlyReversedContext = recordingContext();
  const calls = [];
  const skin = {
    hold: (...args) => {
      calls.push({ kind: "hold", args });
      return true;
    },
    head: (...args) => {
      calls.push({ kind: "head", args });
      return true;
    },
  };
  drawCurveGhost.call(receiver([reversedHold, stringReversed], skin), onlyReversedContext);
  assert.equal(calls.length, 0);
  assert.equal(onlyReversedContext.calls.length, 0, "returns before context.save()");

  const zeroHold = { type: 2, positionX: 0, startTime: [3, 0, 1], endTime: [3, 0, 1] };
  const stringHold = { type: "2", positionX: 50, startTime: [2, 0, 1], endTime: [4, 0, 1] };
  const invertedTap = { type: 1, positionX: 100, startTime: [1, 0, 1], endTime: [0, 0, 1] };
  const mixed = [invertedTap, reversedHold, zeroHold, stringHold];
  const mixedContext = recordingContext();
  drawCurveGhost.call(receiver(mixed, skin), mixedContext);

  assert.deepEqual(
    calls.map((call) => [call.kind, call.args[2], call.args[3]]),
    [
      ["hold", vertical(3), vertical(3)],
      ["hold", vertical(2), vertical(4)],
      ["head", 200 + 100, vertical(1)],
    ],
    "valid and zero-length Holds paint before Tap heads while reversed Hold is dropped",
  );

  // Zero-length Hold and string Hold fallback without a skin.
  const zeroFallback = recordingContext();
  drawCurveGhost.call(receiver([zeroHold], null), zeroFallback);
  const zeroFills = zeroFallback.calls.filter((call) => call.name === "fillRect");
  assert.equal(zeroFills.length, 1, "zero-length Hold skips zero-height body rect and draws cap");
  assert.ok(zeroFills[0].args.every(Number.isFinite));

  const stringFallback = recordingContext();
  drawCurveGhost.call(receiver([stringHold], null), stringFallback);
  assert.equal(stringFallback.fillStyle, palette.noteHold);
  assert.equal(stringFallback.calls.filter((call) => call.name === "fillRect").length, 2);
});

test("curve ghost tolerates sparse arrays, prototype pollution, and non-array or malformed items", () => {
  const sparseBeat = [2, 0, 1];
  delete sparseBeat[1];
  const validTap = { type: 1, positionX: 0, startTime: [2, 0, 1], endTime: [1, 0, 1] };
  const malformedTap = { type: 1, positionX: 10, startTime: sparseBeat };
  const sparseGhost = [];
  sparseGhost[0] = validTap;
  sparseGhost[2] = null;
  sparseGhost[3] = undefined;
  sparseGhost[4] = 42;
  sparseGhost[5] = malformedTap;

  Object.defineProperty(Array.prototype, 1, {
    value: { type: 1, positionX: 99, startTime: [9, 0, 1] },
    configurable: true,
    writable: true,
  });
  try {
    const context = recordingContext();
    drawCurveGhost.call(receiver(sparseGhost, null), context);
    assert.equal(context.calls.filter((call) => call.name === "fillRect").length, 1);

    const nonArrayContext = recordingContext();
    drawCurveGhost.call(receiver({ length: 1 }, null), nonArrayContext);
    assert.equal(nonArrayContext.calls.length, 0);
  } finally {
    delete Array.prototype[1];
  }
});

test("curve ghost snapshots beat tuples once, skips non-finite positionX, and always restores context", () => {
  let startReads = 0;
  let endReads = 0;
  let startDenom = 2;
  const statefulStart = [2, 1, 2];
  Object.defineProperty(statefulStart, 2, {
    configurable: true,
    enumerable: true,
    get() {
      startReads += 1;
      return startDenom--;
    },
  });
  let endDenom = 2;
  const statefulEnd = [4, 1, 2];
  Object.defineProperty(statefulEnd, 2, {
    configurable: true,
    enumerable: true,
    get() {
      endReads += 1;
      return endDenom--;
    },
  });
  const statefulHold = { type: 2, positionX: 40, startTime: statefulStart, endTime: statefulEnd };
  const nanPosTap = { type: 1, positionX: Number.NaN, startTime: [1, 0, 1] };
  const infPosTap = { type: 1, positionX: Number.POSITIVE_INFINITY, startTime: [3, 0, 1] };

  const skinCalls = [];
  const skin = {
    hold: (...args) => {
      skinCalls.push({ kind: "hold", args });
      return true;
    },
    head: (...args) => {
      skinCalls.push({ kind: "head", args });
      return true;
    },
  };
  const context = recordingContext();
  drawCurveGhost.call(receiver([nanPosTap, statefulHold, infPosTap], skin), context);

  assert.equal(startReads, 1, "startTime denominator is read exactly once");
  assert.equal(endReads, 1, "Hold endTime denominator is read exactly once");
  assert.equal(skinCalls.length, 1, "only the finite-positionX Hold renders");
  assert.equal(skinCalls[0].args[2], vertical(2.5));
  assert.equal(skinCalls[0].args[3], vertical(4.5));
  const pathMoves = context.calls.filter(
    (call) => call.name === "moveTo" || call.name === "lineTo",
  );
  assert.deepEqual(
    pathMoves.map((call) => call.args),
    [[240, vertical(2.5)]],
  );
  assert.equal(
    context.calls.filter((call) => call.name === "save").length,
    context.calls.filter((call) => call.name === "restore").length,
  );

  // Even when a viewport callback throws inside the draw block, context.restore() still runs.
  const throwingContext = recordingContext();
  const throwingReceiver = receiver([{ type: 1, positionX: 0, startTime: [1, 0, 1] }], null);
  throwingReceiver.viewport.vertical = () => {
    throw new Error("boom");
  };
  assert.throws(() => drawCurveGhost.call(throwingReceiver, throwingContext), /boom/u);
  assert.equal(throwingContext.calls.filter((call) => call.name === "save").length, 1);
  assert.equal(
    throwingContext.calls.filter((call) => call.name === "restore").length,
    1,
    "try/finally prevents leaking context.save() on draw error",
  );
});
