/**
 * End-to-end integration tests against the real Go `redux-service` binary:
 * multi-window WebSocket bridge routing, cancellation propagation, main-port
 * compatibility and destructive-route token auth, DNS-rebinding Host checks,
 * embedded Streamable HTTP MCP 2025-03-26, and `--mcp-stdio` bridging.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { join } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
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

/** Connect one mock editor window over the authenticated subprotocol bridge. */
function openBridge(aiPort, token, instanceId) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(
      `ws://127.0.0.1:${aiPort}/api/cell/bridge?instanceId=${encodeURIComponent(instanceId)}`,
      ["redux-bridge.v1", `redux-auth.${token}`],
    );
    socket.addEventListener("open", () => resolve(socket), { once: true });
    socket.addEventListener("error", () => reject(new Error(`bridge ${instanceId} rejected`)), {
      once: true,
    });
  });
}

/** Wait for the next parsed WS JSON frame matching a predicate. */
function nextWsMessage(socket, predicate, timeoutMs = 5_000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.removeEventListener("message", onMessage);
      reject(new Error("timed out waiting for bridge message"));
    }, timeoutMs);
    const onMessage = (event) => {
      if (typeof event.data !== "string") {
        return;
      }
      const message = JSON.parse(event.data);
      if (!predicate(message)) {
        return;
      }
      clearTimeout(timer);
      socket.removeEventListener("message", onMessage);
      resolve(message);
    };
    socket.addEventListener("message", onMessage);
  });
}

/** Send one raw HTTP request with a custom Host header to test DNS-rebinding defense. */
function rawHttpRequest({ port, path, method = "GET", host }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path,
        method,
        headers: { Host: host },
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          body += chunk;
        });
        res.on("end", () => resolve({ status: res.statusCode, body }));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

const serverBinary = resolveServerBinary();

test(
  "multi-window pool, cancellation, main-port /frame, Host guard, and destructive token auth work end-to-end",
  { skip: !serverBinary, timeout: 30_000 },
  async () => {
    const instance = await startServer(serverBinary);
    const { ready, directory } = instance;
    const apiBase = `http://127.0.0.1:${ready.port}`;
    const aiBase = `http://127.0.0.1:${ready.aiPort}`;
    let winA = null;
    let winB = null;
    try {
      // 1. /api/health reports aiPort and runtime-endpoints.json exists with discovery metadata.
      const healthRes = await fetch(`${apiBase}/api/health`);
      assert.equal(healthRes.status, 200);
      const health = await healthRes.json();
      assert.equal(health.aiPort, ready.aiPort);

      const endpointsPath = join(directory, "runtime-endpoints.json");
      assert.equal(existsSync(endpointsPath), true);
      const endpoints = JSON.parse(readFileSync(endpointsPath, "utf8"));
      assert.equal(endpoints.apiPort, ready.port);
      assert.equal(endpoints.aiPort, ready.aiPort);
      assert.equal(endpoints.mcpUrl, `${aiBase}/mcp`);
      assert.equal(typeof endpoints.pid, "number");
      assert.equal(typeof endpoints.startedAt, "string");

      // 2. DNS rebinding Host rejection on both main port and AI port.
      const rebindMain = await rawHttpRequest({
        port: ready.port,
        path: "/api/health",
        host: `attacker.example:${ready.port}`,
      });
      assert.equal(rebindMain.status, 403);
      assert.equal(JSON.parse(rebindMain.body).error.code, "host_denied");

      const rebindAi = await rawHttpRequest({
        port: ready.aiPort,
        path: "/api/cell/status",
        host: `attacker.example:${ready.aiPort}`,
      });
      assert.equal(rebindAi.status, 403);
      assert.equal(JSON.parse(rebindAi.body).error.code, "host_denied");

      // 3. Destructive main-port routes require X-Redux-Preference-Token (query token rejected).
      const prefFile = JSON.parse(
        readFileSync(join(directory, "preferences-endpoint.json"), "utf8"),
      );
      const createdRes = await fetch(`${apiBase}/api/projects`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Redux-Client": "1",
          [prefFile.header]: prefFile.token,
        },
        body: JSON.stringify({
          name: "Auth Guard Chart",
          chart: { META: { name: "Auth Guard Chart" }, BPMList: [], judgeLineList: [] },
        }),
      });
      assert.equal(createdRes.status, 201);
      const { project } = await createdRes.json();

      const unauthDelete = await fetch(`${apiBase}/api/projects/${project.id}`, {
        method: "DELETE",
        headers: { "X-Redux-Client": "1" },
      });
      assert.equal(unauthDelete.status, 401);

      const queryTokenDelete = await fetch(
        `${apiBase}/api/projects/${project.id}?token=${encodeURIComponent(prefFile.token)}`,
        {
          method: "DELETE",
          headers: { "X-Redux-Client": "1" },
        },
      );
      assert.equal(queryTokenDelete.status, 401);

      const authDelete = await fetch(`${apiBase}/api/projects/${project.id}`, {
        method: "DELETE",
        headers: {
          "X-Redux-Client": "1",
          [prefFile.header]: prefFile.token,
        },
      });
      assert.equal(authDelete.status, 200);

      // 4. Multi-window WS bridge coexistence + focus routing + explicit instanceId routing.
      const bridgeFile = JSON.parse(
        readFileSync(join(directory, "codecell-endpoint.json"), "utf8"),
      );
      winA = await openBridge(ready.aiPort, bridgeFile.token, "win-a");
      winB = await openBridge(ready.aiPort, bridgeFile.token, "win-b");

      winA.send(
        JSON.stringify({
          type: "hello",
          instanceId: "win-a",
          chartName: "Chart A",
          hasDocument: true,
          codeEnabled: true,
          focused: true,
        }),
      );
      winB.send(
        JSON.stringify({
          type: "hello",
          instanceId: "win-b",
          chartName: "Chart B",
          hasDocument: true,
          codeEnabled: true,
          focused: false,
        }),
      );
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const res = await fetch(`${aiBase}/api/cell/instances`);
        const body = await res.json();
        const a = body.instances.find((item) => item.instanceId === "win-a");
        const b = body.instances.find((item) => item.instanceId === "win-b");
        if (a?.chartName === "Chart A" && b?.chartName === "Chart B") {
          break;
        }
        await new Promise((r) => setTimeout(r, 25));
      }
      winB.send(JSON.stringify({ type: "focus", focused: true }));

      let instancesBody = null;
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const res = await fetch(`${aiBase}/api/cell/instances`);
        instancesBody = await res.json();
        if (instancesBody.instances.length === 2 && instancesBody.activeInstanceId === "win-b") {
          break;
        }
        await new Promise((r) => setTimeout(r, 25));
      }
      assert.equal(instancesBody.instances.length, 2);
      assert.equal(instancesBody.activeInstanceId, "win-b");
      assert.equal(winA.readyState, WebSocket.OPEN);
      assert.equal(winB.readyState, WebSocket.OPEN);

      // Default run routes to active win-b; explicit instanceId routes to win-a.
      const pendingB = nextWsMessage(winB, (m) => m.type === "request");
      const runBPromise = fetch(`${aiBase}/api/cell/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source: "return 'from-b';" }),
      });
      const reqB = await pendingB;
      winB.send(
        JSON.stringify({
          type: "response",
          id: reqB.id,
          response: { ok: true, value: { ok: true, value: "from-b", logs: [] }, revisions: null },
        }),
      );
      const runBRes = await runBPromise;
      assert.equal(runBRes.status, 200);
      assert.equal((await runBRes.json()).value, "from-b");

      // Main port 47821 /api/cell/frame routes cleanly to explicit win-a!
      const pendingA = nextWsMessage(winA, (m) => m.type === "request");
      const framePromise = fetch(`${apiBase}/api/cell/frame`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seconds: 1, instanceId: "win-a" }),
      });
      const reqA = await pendingA;
      assert.equal(reqA.request.method, "cell.frame");
      assert.equal("instanceId" in reqA.request.params, false);
      winA.send(
        JSON.stringify({
          type: "response",
          id: reqA.id,
          response: {
            ok: true,
            value: {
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
              chartFingerprint: "fp-a",
            },
            revisions: null,
          },
        }),
      );
      const frameRes = await framePromise;
      assert.equal(frameRes.status, 200);
      assert.equal(frameRes.headers.get("content-type"), "image/png");
      assert.deepEqual(Buffer.from(await frameRes.arrayBuffer()), SAMPLE_PNG_BYTES);

      // Main port 47821 AND AI port 47822 /api/cell/frame-data route cleanly, strip instanceId, and guard Host.
      const rebindFrameDataMain = await rawHttpRequest({
        port: ready.port,
        path: "/api/cell/frame-data",
        method: "POST",
        host: `attacker.example:${ready.port}`,
      });
      assert.equal(rebindFrameDataMain.status, 403);
      assert.equal(JSON.parse(rebindFrameDataMain.body).error.code, "host_denied");

      const pendingFrameDataMain = nextWsMessage(winA, (m) => m.type === "request");
      const frameDataMainPromise = fetch(`${apiBase}/api/cell/frame-data`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fromSeconds: 1,
          toSeconds: 2,
          fps: 5,
          include: ["lines", "notes"],
          instanceId: "win-a",
        }),
      });
      const reqFrameDataMain = await pendingFrameDataMain;
      assert.equal(reqFrameDataMain.request.method, "cell.frameData");
      assert.equal("instanceId" in reqFrameDataMain.request.params, false);
      assert.deepEqual(reqFrameDataMain.request.params.include, ["lines", "notes"]);
      winA.send(
        JSON.stringify({
          type: "response",
          id: reqFrameDataMain.id,
          response: {
            ok: true,
            value: {
              chartFingerprint: "fp-a",
              frames: [{ seconds: 1, lines: [{ index: 0 }], notes: [] }],
            },
            revisions: { chartFingerprint: "fp-a", diskSnapshot: null, generation: 1 },
          },
        }),
      );
      const frameDataMainRes = await frameDataMainPromise;
      assert.equal(frameDataMainRes.status, 200);
      const frameDataMainBody = await frameDataMainRes.json();
      assert.equal(frameDataMainBody.ok, true);
      assert.equal(frameDataMainBody.value.chartFingerprint, "fp-a");
      assert.equal(frameDataMainBody.revisions.generation, 1);

      const pendingFrameDataAi = nextWsMessage(winB, (m) => m.type === "request");
      const frameDataAiPromise = fetch(`${aiBase}/api/cell/frame-data`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seconds: 2.5, visibleOnly: true }),
      });
      const reqFrameDataAi = await pendingFrameDataAi;
      assert.equal(reqFrameDataAi.request.method, "cell.frameData");
      winB.send(
        JSON.stringify({
          type: "response",
          id: reqFrameDataAi.id,
          response: {
            ok: true,
            value: { chartFingerprint: "fp-b", frames: [{ seconds: 2.5 }] },
            revisions: null,
          },
        }),
      );
      const frameDataAiRes = await frameDataAiPromise;
      assert.equal(frameDataAiRes.status, 200);
      const frameDataAiBody = await frameDataAiRes.json();
      assert.equal(frameDataAiBody.ok, true);
      assert.equal(frameDataAiBody.value.chartFingerprint, "fp-b");

      // 5. Client disconnect propagates { type: "cancel", id } to the window.
      const pendingCancelReq = nextWsMessage(winB, (m) => m.type === "request");
      const cancelFramePromise = nextWsMessage(winB, (m) => m.type === "cancel");
      const abort = new AbortController();
      const abortedFetch = fetch(`${aiBase}/api/cell/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source: "await new Promise(() => {});" }),
        signal: abort.signal,
      }).catch(() => undefined);
      const reqToCancel = await pendingCancelReq;
      abort.abort();
      const cancelFrame = await cancelFramePromise;
      assert.equal(cancelFrame.type, "cancel");
      assert.equal(cancelFrame.id, reqToCancel.id);
      await abortedFetch;

      // 6. Unified JSON error envelopes: 405, 413 too_large.
      const badMethod = await fetch(`${aiBase}/api/cell/run`, { method: "GET" });
      assert.equal(badMethod.status, 405);
      assert.match(badMethod.headers.get("content-type") ?? "", /application\/json/);
      assert.equal((await badMethod.json()).error.code, "method_not_allowed");

      const pendingTooLarge = nextWsMessage(winB, (m) => m.type === "request");
      const tooLargePromise = fetch(`${aiBase}/api/cell/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source: "return big;" }),
      });
      const reqTooLarge = await pendingTooLarge;
      winB.send(
        JSON.stringify({
          type: "response",
          id: reqTooLarge.id,
          response: {
            ok: false,
            error: { code: "too_large", message: "Code cell result exceeds 1000000 bytes" },
            revisions: null,
          },
        }),
      );
      const tooLargeRes = await tooLargePromise;
      assert.equal(tooLargeRes.status, 413);
      assert.equal((await tooLargeRes.json()).error.code, "too_large");

      // 7. Authenticated POST /api/shutdown stops gracefully and removes runtime-endpoints.json.
      const unauthShutdown = await fetch(`${apiBase}/api/shutdown`, {
        method: "POST",
        headers: { "X-Redux-Client": "1" },
      });
      assert.equal(unauthShutdown.status, 401);

      const exited = new Promise((resolve) => instance.child.once("exit", resolve));
      const shutdownRes = await fetch(`${apiBase}/api/shutdown`, {
        method: "POST",
        headers: {
          "X-Redux-Client": "1",
          [prefFile.header]: prefFile.token,
        },
      });
      assert.equal(shutdownRes.status, 200);
      await exited;
      assert.equal(existsSync(endpointsPath), false);
    } finally {
      winA?.close();
      winB?.close();
      await instance.cleanup();
    }
  },
);

test(
  "embedded MCP 2025-03-26 Streamable HTTP and --mcp-stdio bridge work end-to-end",
  { skip: !serverBinary, timeout: 30_000 },
  async () => {
    const instance = await startServer(serverBinary);
    const { ready, directory } = instance;
    const aiBase = `http://127.0.0.1:${ready.aiPort}`;
    const endpointsPath = join(directory, "runtime-endpoints.json");
    let bridge = null;
    let stdioProc = null;
    try {
      const bridgeFile = JSON.parse(
        readFileSync(join(directory, "codecell-endpoint.json"), "utf8"),
      );
      bridge = await openBridge(ready.aiPort, bridgeFile.token, "mcp-win");
      bridge.send(
        JSON.stringify({
          type: "hello",
          instanceId: "mcp-win",
          chartName: "MCP Demo",
          hasDocument: true,
          codeEnabled: true,
          focused: true,
        }),
      );

      const sampleGuide = [
        "# RPE Redux Guide",
        "",
        "## Quick Start",
        "Use MCP or HTTP.",
        "",
        "## Transactions",
        "Apply atomic chart edits.",
      ].join("\n");
      bridge.addEventListener("message", (event) => {
        if (typeof event.data !== "string") {
          return;
        }
        const message = JSON.parse(event.data);
        if (message.type !== "request") {
          return;
        }
        const method = message.request?.method;
        if (method === "cell.guide") {
          bridge.send(
            JSON.stringify({
              type: "response",
              id: message.id,
              response: { ok: true, value: { text: sampleGuide }, revisions: null },
            }),
          );
        } else if (method === "cell.run") {
          bridge.send(
            JSON.stringify({
              type: "response",
              id: message.id,
              response: {
                ok: true,
                value: { ok: true, value: { notes: 128 }, logs: [] },
                revisions: null,
              },
            }),
          );
        } else if (method === "cell.frame") {
          bridge.send(
            JSON.stringify({
              type: "response",
              id: message.id,
              response: {
                ok: true,
                value: {
                  seconds: 2,
                  beat: [2, 0, 1],
                  beatValue: 2,
                  width: 960,
                  height: 540,
                  format: "png",
                  mimeType: "image/png",
                  quality: 0.92,
                  dataUrl: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
                  byteLength: SAMPLE_PNG_BYTES.length,
                  chartFingerprint: "fp-mcp",
                },
                revisions: null,
              },
            }),
          );
        } else if (method === "cell.frameData") {
          const reqParams = message.request?.params ?? {};
          const largeBlob = reqParams.previewId === "large-stdio" ? "X".repeat(2_500_000) : null;
          bridge.send(
            JSON.stringify({
              type: "response",
              id: message.id,
              response: {
                ok: true,
                value: {
                  chartFingerprint: "fp-mcp",
                  params: reqParams,
                  ...(largeBlob ? { blob: largeBlob } : {}),
                  frames: [
                    {
                      seconds: 2,
                      beat: [2, 0, 1],
                      lines: [{ index: 0, alpha: 255 }],
                      notes: [],
                    },
                  ],
                },
                revisions: null,
              },
            }),
          );
        }
      });

      for (let attempt = 0; attempt < 20; attempt += 1) {
        const res = await fetch(`${aiBase}/api/cell/status`);
        const body = await res.json();
        if (body.connected) {
          break;
        }
        await new Promise((r) => setTimeout(r, 25));
      }

      // 1. Streamable HTTP MCP initialize + initialized.
      const initRes = await fetch(`${aiBase}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "node-e2e", version: "1.0.0" },
          },
        }),
      });
      assert.equal(initRes.status, 200);
      const sessionId = initRes.headers.get("mcp-session-id");
      assert.ok(sessionId);
      const initBody = await initRes.json();
      assert.equal(initBody.result.protocolVersion, "2025-03-26");
      assert.equal(initBody.result.serverInfo.name, "rpe-redux");

      const notifRes = await fetch(`${aiBase}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Mcp-Session-Id": sessionId },
        body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      });
      assert.equal(notifRes.status, 202);

      // 2. resources/read (sectioned guide).
      const readGuideRes = await fetch(`${aiBase}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Mcp-Session-Id": sessionId },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "resources/read",
          params: { uri: "redux://guide/transactions" },
        }),
      });
      const readGuide = await readGuideRes.json();
      assert.match(readGuide.result.contents[0].text, /Apply atomic chart edits/);

      // 3. tools/list & tools/call (codecell_run + preview_frame image content).
      const toolsRes = await fetch(`${aiBase}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Mcp-Session-Id": sessionId },
        body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list" }),
      });
      const toolNames = (await toolsRes.json()).result.tools.map((t) => t.name);
      for (const expected of [
        "codecell_status",
        "codecell_instances",
        "codecell_guide",
        "codecell_run",
        "preview_frame",
        "preview_frame_data",
      ]) {
        assert.ok(toolNames.includes(expected), `missing MCP tool ${expected}`);
      }

      const callRunRes = await fetch(`${aiBase}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Mcp-Session-Id": sessionId },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: { name: "codecell_run", arguments: { source: "return { notes: 128 };" } },
        }),
      });
      const callRun = await callRunRes.json();
      assert.equal(callRun.result.isError ?? false, false);
      assert.match(callRun.result.content[0].text, /128/);

      const callFrameRes = await fetch(`${aiBase}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Mcp-Session-Id": sessionId },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 5,
          method: "tools/call",
          params: { name: "preview_frame", arguments: { beat: [2, 0, 1] } },
        }),
      });
      const callFrame = await callFrameRes.json();
      const imageBlock = callFrame.result.content.find((item) => item.type === "image");
      assert.ok(imageBlock, "preview_frame should return an MCP image block");
      assert.equal(imageBlock.mimeType, "image/png");
      assert.equal(imageBlock.data, SAMPLE_PNG_BASE64);

      const callFrameDataRes = await fetch(`${aiBase}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Mcp-Session-Id": sessionId },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 6,
          method: "tools/call",
          params: {
            name: "preview_frame_data",
            arguments: {
              beat: [2, 0, 1],
              include: ["lines", "notes", "events", "timing"],
              visibleOnly: true,
              instanceId: "mcp-win",
            },
          },
        }),
      });
      const callFrameData = await callFrameDataRes.json();
      assert.equal(callFrameData.result.isError ?? false, false);
      assert.equal(callFrameData.result.content[0].type, "text");
      const frameDataText = JSON.parse(callFrameData.result.content[0].text);
      assert.equal(frameDataText.chartFingerprint, "fp-mcp");
      assert.equal("instanceId" in frameDataText.params, false);
      assert.equal(callFrameData.result.structuredContent.chartFingerprint, "fp-mcp");

      // 4. Real `--mcp-stdio` subprocess bridging stdin/stdout to live /mcp via runtime-endpoints.json.
      stdioProc = spawn(serverBinary, ["--mcp-stdio", "--endpoints-file", endpointsPath], {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
      const lines = createInterface({ input: stdioProc.stdout });
      const nextLine = () =>
        new Promise((resolve, reject) => {
          const onLine = (line) => {
            lines.off("close", onClose);
            resolve(JSON.parse(line));
          };
          const onClose = () => reject(new Error("stdio bridge closed early"));
          lines.once("line", onLine);
          lines.once("close", onClose);
        });

      stdioProc.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: 10,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "stdio-e2e", version: "1.0.0" },
          },
        })}\n`,
      );
      const stdioInit = await nextLine();
      assert.equal(stdioInit.id, 10);
      assert.equal(stdioInit.result.protocolVersion, "2025-03-26");

      stdioProc.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: 11,
          method: "tools/call",
          params: { name: "codecell_status", arguments: {} },
        })}\n`,
      );
      const stdioStatus = await nextLine();
      assert.equal(stdioStatus.id, 11);
      assert.match(stdioStatus.result.content[0].text, /mcp-win/);

      stdioProc.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: 12,
          method: "tools/call",
          params: {
            name: "preview_frame_data",
            arguments: { seconds: 2, include: ["lines", "timing"] },
          },
        })}\n`,
      );
      const stdioFrameData = await nextLine();
      assert.equal(stdioFrameData.id, 12);
      assert.equal(stdioFrameData.result.isError ?? false, false);
      const stdioParsedFrameData = JSON.parse(stdioFrameData.result.content[0].text);
      assert.equal(stdioParsedFrameData.chartFingerprint, "fp-mcp");

      stdioProc.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: 13,
          method: "tools/call",
          params: {
            name: "preview_frame_data",
            arguments: { previewId: "large-stdio", fromSeconds: 0, toSeconds: 30, fps: 60 },
          },
        })}\n`,
      );
      const stdioLargeFrameData = await nextLine();
      assert.equal(stdioLargeFrameData.id, 13);
      assert.equal(stdioLargeFrameData.result.isError ?? false, false);
      const stdioLargeParsed = JSON.parse(stdioLargeFrameData.result.content[0].text);
      assert.equal(stdioLargeParsed.blob.length, 2_500_000);

      stdioProc.stdin.end();
      await new Promise((resolve) => stdioProc.once("exit", resolve));
      stdioProc = null;
    } finally {
      if (stdioProc) {
        stdioProc.kill();
      }
      bridge?.close();
      await instance.cleanup();
    }
  },
);
