/** Code Cell endpoint file parsing, subprotocol credentials, and bridge URL construction. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  codeCellBridgeProtocols,
  codeCellBridgeUrl,
  parseCodeCellEndpoint,
  parseCodeCellEndpointFile,
} from "../../../core/edit/codecell/bridgeEndpoint.ts";

test("endpoint parsing accepts only a non-empty token and respects custom bridge paths", () => {
  assert.equal(
    parseCodeCellEndpointFile(JSON.stringify({ version: 1, token: "session-token" })),
    "session-token",
  );
  assert.deepEqual(
    parseCodeCellEndpoint(
      JSON.stringify({ version: 1, token: "session-token", bridge: "/custom/bridge" }),
    ),
    { token: "session-token", bridge: "/custom/bridge" },
  );
  assert.deepEqual(parseCodeCellEndpoint(JSON.stringify({ version: 1, token: "session-token" })), {
    token: "session-token",
    bridge: "/api/cell/bridge",
  });
  assert.equal(parseCodeCellEndpointFile("not json"), null);
  assert.equal(parseCodeCellEndpoint("not json"), null);
  assert.equal(parseCodeCellEndpointFile(JSON.stringify({ version: 1, token: "" })), null);
  assert.equal(parseCodeCellEndpointFile(JSON.stringify({ version: 1, token: 7 })), null);
});

test("bridge URL omits tokens, honors bridgePath, and appends optional instanceId", () => {
  const defaultUrl = codeCellBridgeUrl("http://127.0.0.1:47822");
  assert.equal(defaultUrl, "ws://127.0.0.1:47822/api/cell/bridge");
  assert.equal(new URL(defaultUrl).searchParams.has("token"), false);

  const customUrl = codeCellBridgeUrl("https://127.0.0.1:47822", {
    bridgePath: "custom/cell/ws",
    instanceId: "win-alpha 1",
  });
  assert.equal(customUrl, "wss://127.0.0.1:47822/custom/cell/ws?instanceId=win-alpha+1");
  assert.equal(new URL(customUrl).searchParams.has("token"), false);
});

test("bridge subprotocols carry the version and per-process auth token", () => {
  assert.deepEqual(codeCellBridgeProtocols("secret-token"), [
    "redux-bridge.v1",
    "redux-auth.secret-token",
  ]);
});
