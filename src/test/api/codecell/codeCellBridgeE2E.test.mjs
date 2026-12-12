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
      activityLog: { begin: () => ({ finish: () => {} }) },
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

      // MCP notifications/cancelled propagates through session-scoped cancel into runCell's AbortSignal.
      const initRes = await fetch(`${aiBase}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
      });
      assert.equal(initRes.status, 200);
      const mcpSessionId = initRes.headers.get("mcp-session-id");
      assert.ok(mcpSessionId);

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
