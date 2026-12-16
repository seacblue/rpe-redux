/**
 * Shared chart-stream contract tests: one JSON fixture pins frame bytes, frame
 * kinds, shared line flags, and the index/summary fields both remaining
 * implementations expose. Go loads the same fixture from this repository.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  ChartFrameDecoder,
  decodeJsonFrame,
  decodeLineFrame,
  decodeLinesFrame,
  encodeChartFrame,
  encodeJsonFrame,
  encodeLineFrame,
  encodeLinesFrame,
} from "../../../core/global/chart/streaming/chartStreamCodec.ts";
import {
  CHART_FRAME,
  LINE_FLAG_INVALID,
  LINE_FLAG_NOISE,
  LINE_FLAG_SHADER,
  LINE_FLAG_STATIC,
  LINE_FLAG_UNBOUNDED,
} from "../../../core/global/chart/streaming/chartStreamTypes.ts";
import { scanChartJson } from "../../../core/global/chart/streaming/chartJsonScanner.ts";
import { buildChartIndex } from "../../../core/global/chart/streaming/chartLineSummary.ts";
import { TempoMap } from "../../../core/global/chart/timing/tempo.ts";

const contract = JSON.parse(
  readFileSync(new URL("../../fixtures/chartStreamContract.json", import.meta.url), "utf8"),
);
const encoder = new TextEncoder();
const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const fromHex = (text) =>
  Uint8Array.from(text.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
const u32 = (value) => {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value, true);
  return bytes;
};
const expectedFramePayload = (vector) => {
  const raw = encoder.encode(vector.payload);
  const prefix =
    vector.encoding === "line"
      ? u32(vector.index)
      : vector.encoding === "lines"
        ? Uint8Array.from([...u32(vector.start), ...u32(vector.count)])
        : new Uint8Array();
  const payload = new Uint8Array(prefix.length + raw.length);
  payload.set(prefix);
  payload.set(raw, prefix.length);
  return payload;
};

test("frame kinds and shared line flags match the contract fixture", () => {
  assert.deepEqual(CHART_FRAME, contract.frameKinds);
  assert.equal(LINE_FLAG_INVALID, contract.lineFlags.invalid);
  assert.equal(LINE_FLAG_UNBOUNDED, contract.lineFlags.unbounded);
  assert.equal(LINE_FLAG_STATIC, contract.lineFlags.static);
  assert.equal(LINE_FLAG_SHADER, contract.lineFlags.shader);
  assert.equal(LINE_FLAG_NOISE, contract.lineFlags.noise);
  assert.equal(
    Object.values(contract.lineFlags).reduce((mask, flag) => mask | flag, 0),
    contract.sharedLineFlagMask,
  );
});

test("shared frame vectors encode to identical bytes and decode with the same fields", () => {
  for (const vector of contract.frames) {
    const kind = contract.frameKinds[vector.kind];
    assert.equal(kind, CHART_FRAME[vector.kind], vector.name);
    const payload = encoder.encode(vector.payload);
    let frame;
    switch (vector.encoding) {
      case "raw":
        frame = encodeChartFrame(kind, payload);
        break;
      case "line":
        frame = encodeLineFrame(vector.index, vector.payload);
        break;
      case "lines":
        frame = encodeLinesFrame(vector.start, vector.count, vector.payload);
        break;
      case "json":
        frame = encodeJsonFrame(kind, JSON.parse(vector.payload));
        break;
      case "error":
        frame = encodeJsonFrame(kind, {
          code: vector.code,
          message: vector.message,
          path: vector.path,
        });
        break;
      default:
        assert.fail(`unknown encoding ${vector.encoding}`);
    }
    assert.equal(hex(frame), vector.frameHex, `${vector.name}: encoded frame differs`);

    const decoder = new ChartFrameDecoder();
    const decoded = decoder.push(frame);
    assert.equal(decoded.length, 1, vector.name);
    assert.equal(decoder.pendingBytes, 0, vector.name);
    assert.equal(decoded[0].kind, kind, vector.name);
    assert.deepEqual(decoded[0].payload, expectedFramePayload(vector), vector.name);
    if (vector.encoding === "line") {
      assert.deepEqual(decodeLineFrame(decoded[0]), {
        index: vector.index,
        raw: vector.payload,
      });
    } else if (vector.encoding === "lines") {
      assert.deepEqual(decodeLinesFrame(decoded[0]), {
        start: vector.start,
        count: vector.count,
        raw: vector.payload,
      });
    } else if (vector.encoding === "json" || vector.encoding === "error") {
      assert.deepEqual(decodeJsonFrame(decoded[0]), JSON.parse(vector.payload), vector.name);
    }
  }
});

test("shared frame vectors decode as one stream at every byte boundary", () => {
  const frames = contract.frames.map((vector) => fromHex(vector.frameHex));
  const stream = new Uint8Array(frames.reduce((total, frame) => total + frame.length, 0));
  let offset = 0;
  for (const frame of frames) {
    stream.set(frame, offset);
    offset += frame.length;
  }
  const assertFrames = (decoded) => {
    assert.equal(decoded.length, contract.frames.length);
    decoded.forEach((frame, index) => {
      const vector = contract.frames[index];
      assert.equal(frame.kind, contract.frameKinds[vector.kind], vector.name);
      assert.deepEqual(frame.payload, expectedFramePayload(vector), vector.name);
    });
  };

  const whole = new ChartFrameDecoder();
  assertFrames(whole.push(stream));
  assert.equal(whole.pendingBytes, 0);

  const split = new ChartFrameDecoder();
  const decoded = [];
  for (const byte of stream) {
    decoded.push(...split.push(new Uint8Array([byte])));
  }
  assertFrames(decoded);
  assert.equal(split.pendingBytes, 0);
});

test("shared index and line-summary vectors match the contract fixture", () => {
  for (const indexCase of contract.indexes) {
    const scan = scanChartJson(indexCase.chart);
    const index = buildChartIndex(scan, new TempoMap(scan.header.BPMList));
    const expected = indexCase.expected;
    assert.equal(index.version, contract.indexVersion, indexCase.name);
    assert.equal(index.headerDigest, expected.headerDigest, indexCase.name);
    assert.deepEqual(index.assetNames, expected.assetNames, indexCase.name);
    assert.equal(index.canonical, expected.canonical, indexCase.name);
    assert.equal(index.totalBytes, expected.totalBytes.utf16, indexCase.name);
    assert.equal(index.lines.length, expected.lines.length, indexCase.name);

    for (const [lineIndex, expectedLine] of expected.lines.entries()) {
      const summary = index.lines[lineIndex];
      const label = `${indexCase.name} line ${lineIndex}`;
      assert.equal(summary.index, expectedLine.index, label);
      assert.equal(summary.noteCount, expectedLine.noteCount, label);
      assert.equal(summary.eventCount, expectedLine.eventCount, label);
      assert.equal(summary.speedEventCount ?? 0, expectedLine.speedEventCount, label);
      assert.equal(summary.startSeconds, expectedLine.startSeconds, label);
      assert.equal(summary.endSeconds, expectedLine.endSeconds, label);
      assert.deepEqual(summary.intervals ?? [], expectedLine.intervals, label);
      assert.equal(summary.digest, expectedLine.digest, label);
      assert.equal(summary.flags & contract.sharedLineFlagMask, expectedLine.flags, label);
      assert.equal(summary.group, expectedLine.group, label);
      assert.equal(summary.father, expectedLine.father, label);
      assert.equal(summary.id ?? null, expectedLine.id, label);

      const range = scan.lineRanges[lineIndex];
      const unitRange = [range.start, range.end - range.start];
      assert.deepEqual(unitRange, expectedLine.sourceRange.utf16, label);
      assert.doesNotThrow(
        () => JSON.parse(indexCase.chart.slice(range.start, range.end)),
        `${label}: source range must slice one JSON value`,
      );
    }
  }
});
