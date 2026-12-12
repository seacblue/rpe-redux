/**
 * End-to-end integration test wiring the real Go `redux-service` binary directly
 * to the TypeScript `createCodeCellBridge` and `createCodeCellAdapter` modules.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { createCodeCellAdapter } from "../../../core/edit/codecell/adapter.ts";
import { parseCodeCellEndpoint } from "../../../core/edit/codecell/bridgeEndpoint.ts";
import { evaluatePreviewFrameData } from "../../../core/edit/preview/frameData.ts";
import { createCodeCellBridge } from "../../../frontend/platform/codeCellBridge.ts";
import {
  cleanupBuiltBinary,
  resolveServerBinary,
  SAMPLE_PNG_BASE64,
  SAMPLE_PNG_BYTES,
  startServer,
} from "./codeCellTestServer.mjs";

test.after(() => {
  cleanupBuiltBinary();
});

const serverBinary = resolveServerBinary();

test(
  "real Go sidecar integrates directly with createCodeCellBridge and createCodeCellAdapter",
  { skip: !serverBinary, timeout: 30_000 },
  async () => {
    const instance = await startServer(serverBinary);
    const { ready, directory } = instance;
    const aiBase = `http://127.0.0.1:${ready.aiPort}`;
    let hasDoc = true;
    let slowRunStarted = false;
    let resolveCancelled = null;
    let frameDataStarted = false;
    let resolveFrameDataAborted = null;
    const frameDataAbortedPromise = new Promise((resolve) => {
      resolveFrameDataAborted = resolve;
    });
    const activityEntries = [];
    const sampleChart = {
      META: { name: "TS Live Chart", offset: 0 },
      BPMList: [{ startTime: [0, 0, 1], bpm: 120 }],
      judgeLineList: [
        {
          id: "line-main",
          Name: "Main Line",
          eventLayers: [
            {
              moveXEvents: [
                { startTime: [0, 0, 1], endTime: [8, 0, 1], start: 0, end: 0, easingType: 1 },
              ],
              moveYEvents: [
                { startTime: [0, 0, 1], endTime: [8, 0, 1], start: 0, end: 0, easingType: 1 },
              ],
              rotateEvents: [
                { startTime: [0, 0, 1], endTime: [8, 0, 1], start: 0, end: 0, easingType: 1 },
              ],
              alphaEvents: [
                { startTime: [0, 0, 1], endTime: [8, 0, 1], start: 255, end: 255, easingType: 1 },
              ],
              speedEvents: [
                { startTime: [0, 0, 1], endTime: [8, 0, 1], start: 10, end: 10, easingType: 1 },
              ],
            },
          ],
          notes: [
            {
              id: "note-1",
              type: 1,
              startTime: [2, 0, 1],
              endTime: [2, 0, 1],
              positionX: 0,
              above: 1,
              isFake: 0,
              speed: 1,
              alpha: 255,
              size: 1,
              visibleTime: 999999,
            },
          ],
        },
      ],
    };
    const cancelledPromise = new Promise((resolve) => {
      resolveCancelled = resolve;
    });

    const revisions = Object.freeze({
      chartFingerprint: "fp-live",
      diskSnapshot: "disk-live",
      generation: 3,
    });
    const adapter = createCodeCellAdapter({
      state: () => ({ revisions }),
      hasDocument: () => hasDoc,
      enabled: () => true,
      code: {
        run: async (req, signal) => {
          if (req.source === "timeout-case") {
            return {
              ok: false,
              logs: [{ level: "log", text: "partial-log", atMs: 5 }],
              error: { code: "timeout", name: "TimeoutError", message: "timed out" },
              durationMs: 1000,
              startRevisions: revisions,
              endRevisions: revisions,
              capabilities: [],
              truncated: true,
            };
          }
          if (req.source === "too-large-case") {
            return {
              ok: false,
              logs: [],
              error: { code: "too_large", message: "Code cell result exceeds 1000000 bytes" },
              durationMs: 10,
              startRevisions: revisions,
              endRevisions: revisions,
              capabilities: [],
              truncated: true,
            };
          }
          if (req.source === "slow-cancel-case") {
            slowRunStarted = true;
            await new Promise((resolve) => {
              const finish = () => {
                resolveCancelled?.();
                resolve();
              };
              if (signal?.aborted) {
                finish();
                return;
              }
              signal?.addEventListener("abort", finish, { once: true });
            });
            return {
              ok: false,
              logs: [],
              error: { code: "cancelled", name: "AbortError", message: "cancelled" },
              durationMs: 50,
              startRevisions: revisions,
              endRevisions: revisions,
              capabilities: [],
              truncated: false,
            };
          }
          return {
            ok: true,
            value: { echoed: req.args ?? null },
            logs: [],
            durationMs: 2,
            startRevisions: revisions,
            endRevisions: revisions,
            capabilities: [],
            truncated: false,
          };
        },
      },
      frame: async () => ({
        seconds: 1,
        beat: [1, 0, 1],
        beatValue: 1,
        width: 1920,
        height: 1080,
        format: "png",
        mimeType: "image/png",
        quality: 0.92,
        dataUrl: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
        byteLength: SAMPLE_PNG_BYTES.length,
        chartFingerprint: "fp-live",
      }),
      frameData: async (spec, signal) => {
        if (spec.previewId === "slow-cancel") {
          frameDataStarted = true;
          await new Promise((_resolve, reject) => {
            const onAbort = () => {
              resolveFrameDataAborted?.();
              const error = new Error("frameData aborted");
              error.name = "AbortError";
              reject(error);
            };
            if (signal?.aborted) {
              onAbort();
              return;
            }
            signal?.addEventListener("abort", onAbort, { once: true });
          });
        }
        return evaluatePreviewFrameData(spec, { chart: sampleChart, signal });
      },
    });

    const bridge = createCodeCellBridge({
      enabled: () => true,
      origin: () => aiBase,
      instanceId: () => "ts-bridge-win",
      readEndpoint: async () =>
        parseCodeCellEndpoint(readFileSync(join(directory, "codecell-endpoint.json"), "utf8")),
      getApi: () => adapter,
      getGuide: () => "# Live Guide\n\n## Overview\nHello from TS bridge.",
      initialState: {
        hasDocument: true,
        chartName: "TS Live Chart",
        projectId: "proj-ts-1",
        codeEnabled: true,
      },
      isFocused: () => true,
      windowTarget: null,
      documentTarget: null,
      activityLog: {
        begin: (entry) => ({
          finish: (result) => {
            activityEntries.push({ entry, result });
          },
        }),
      },
    });

    try {
      for (let attempt = 0; attempt < 40; attempt += 1) {
        const status = await (await fetch(`${aiBase}/api/cell/status`)).json();
        if (status.connected && status.activeInstanceId === "ts-bridge-win") {
          break;
        }
        await new Promise((r) => setTimeout(r, 25));
      }
      const instances = await (await fetch(`${aiBase}/api/cell/instances`)).json();
      assert.equal(instances.activeInstanceId, "ts-bridge-win");
      assert.equal(instances.instances[0].chartName, "TS Live Chart");

      // Business timeout returns HTTP 200 with structured CodeCellResult + top-level logs.
      const timeoutRes = await fetch(`${aiBase}/api/cell/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source: "timeout-case" }),
      });
      assert.equal(timeoutRes.status, 200);
      const timeoutBody = await timeoutRes.json();
      assert.equal(timeoutBody.ok, false);
      assert.equal(timeoutBody.error.code, "timeout");
      assert.equal(timeoutBody.logs[0].text, "partial-log");

      // Result > 1MB returns HTTP 413 too_large.
      const tooLargeRes = await fetch(`${aiBase}/api/cell/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source: "too-large-case" }),
      });
      assert.equal(tooLargeRes.status, 413);
      assert.equal((await tooLargeRes.json()).error.code, "too_large");

      // 1080p frame succeeds when document is open, and returns 503 when closed.
      const frameOk = await fetch(`${aiBase}/api/cell/frame`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seconds: 1, width: 1920, height: 1080 }),
      });
      assert.equal(frameOk.status, 200);
      assert.equal(frameOk.headers.get("x-redux-frame-width"), "1920");

      hasDoc = false;
      const frameClosed = await fetch(`${aiBase}/api/cell/frame`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seconds: 1 }),
      });
      assert.equal(frameClosed.status, 503);
      assert.equal((await frameClosed.json()).error.code, "unavailable");
      hasDoc = true;

      // Initialize an MCP session for structured frame-data & session-scoped cancellation checks.
      const initRes = await fetch(`${aiBase}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
      });
      assert.equal(initRes.status, 200);
      const mcpSessionId = initRes.headers.get("mcp-session-id");
      assert.ok(mcpSessionId);

      // Structured frame-data route succeeds over HTTP and MCP with real headless evaluation,
      // summarizes large payloads in the activity log, and aborts cleanly on MCP cancel.
      const frameDataOk = await fetch(`${aiBase}/api/cell/frame-data`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seconds: 1, include: ["lines", "notes", "timing"] }),
      });
      assert.equal(frameDataOk.status, 200);
      const frameDataJson = await frameDataOk.json();
      assert.equal(frameDataJson.ok, true);
      assert.deepEqual(frameDataJson.value.viewport, { width: 1350, height: 900 });
      assert.equal(frameDataJson.value.frames.length, 1);
      assert.equal(frameDataJson.value.frames[0].seconds, 1);
      assert.equal(frameDataJson.value.frames[0].bpm, 120);
      assert.equal(frameDataJson.value.frames[0].lines.length, 1);
      assert.equal(frameDataJson.value.frames[0].lines[0].screenX, 0.5);
      assert.equal(frameDataJson.value.frames[0].lines[0].screenY, 0.5);
      assert.equal(frameDataJson.value.frames[0].notes.length, 1);
      assert.equal(frameDataJson.value.frames[0].notes[0].deltaSeconds, 0);
      const lastFrameDataLog = activityEntries
        .filter((item) => item.entry.method === "cell.frameData")
        .at(-1);
      assert.equal(lastFrameDataLog?.result?.value?.frames, "[frame data: 1 frames]");

      const mcpFrameDataRes = await fetch(`${aiBase}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Mcp-Session-Id": mcpSessionId },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "fd-range-1",
          method: "tools/call",
          params: {
            name: "preview_frame_data",
            arguments: {
              fromBeat: [0, 0, 1],
              toBeat: [1, 0, 1],
              stepBeats: [0, 1, 2],
              include: ["timing"],
            },
          },
        }),
      });
      assert.equal(mcpFrameDataRes.status, 200);
      const mcpFrameDataBody = await mcpFrameDataRes.json();
      assert.equal(mcpFrameDataBody.result.isError ?? false, false);
      assert.equal("structuredContent" in mcpFrameDataBody.result, false);
      const parsedMcpFrameData = JSON.parse(mcpFrameDataBody.result.content[0].text);
      assert.deepEqual(
        parsedMcpFrameData.frames.map((frame) => frame.beat),
        [
          [0, 0, 1],
          [0, 1, 2],
          [1, 0, 1],
        ],
      );

      const slowFrameDataCall = fetch(`${aiBase}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Mcp-Session-Id": mcpSessionId },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "cancel-fd-1",
          method: "tools/call",
          params: {
            name: "preview_frame_data",
            arguments: { seconds: 1, previewId: "slow-cancel" },
          },
        }),
      });
      for (let attempt = 0; attempt < 40 && !frameDataStarted; attempt += 1) {
        await new Promise((r) => setTimeout(r, 20));
      }
      assert.equal(frameDataStarted, true, "slow-cancel frameData did not reach adapter");
      const cancelFdNotif = await fetch(`${aiBase}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Mcp-Session-Id": mcpSessionId },
        body: JSON.stringify({
          jsonrpc: "2.0",
          method: "notifications/cancelled",
          params: { requestId: "cancel-fd-1", reason: "user_stop" },
        }),
      });
      assert.equal(cancelFdNotif.status, 202);
      await Promise.all([
        slowFrameDataCall,
        Promise.race([
          frameDataAbortedPromise,
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error("frameData AbortSignal was not aborted")), 2_000),
          ),
        ]),
      ]);

      // MCP notifications/cancelled propagates through session-scoped cancel into runCell's AbortSignal.
      const slowCall = fetch(`${aiBase}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Mcp-Session-Id": mcpSessionId },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "cancel-me-1",
          method: "tools/call",
          params: { name: "codecell_run", arguments: { source: "slow-cancel-case" } },
        }),
      });
      for (let attempt = 0; attempt < 40 && !slowRunStarted; attempt += 1) {
        await new Promise((r) => setTimeout(r, 20));
      }
      assert.equal(slowRunStarted, true, "slow-cancel-case did not reach adapter");
      const cancelNotif = await fetch(`${aiBase}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Mcp-Session-Id": mcpSessionId },
        body: JSON.stringify({
          jsonrpc: "2.0",
          method: "notifications/cancelled",
          params: { requestId: "cancel-me-1", reason: "user_stop" },
        }),
      });
      assert.equal(cancelNotif.status, 202);
      await Promise.all([
        slowCall,
        Promise.race([
          cancelledPromise,
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error("cell.run AbortSignal was not aborted")), 2_000),
          ),
        ]),
      ]);
    } finally {
      bridge.dispose();
      await instance.cleanup();
    }
  },
);
