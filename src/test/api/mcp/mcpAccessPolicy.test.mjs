/**
 * Adapter-level checks for MCP access tiers, room gating, proposal cleanup,
 * and undo selector validation.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createMcpAdapter } from "../../../core/edit/mcp/adapter.ts";
import { parseMcpEndpoint, parseMcpEndpointFile } from "../../../core/edit/mcp/bridgeEndpoint.ts";
import { clearActiveMcpProposal, getActiveMcpProposal } from "../../../core/edit/mcp/proposal.ts";
import { clearAiProposalRequests } from "../../../core/edit/mcp/aiSessions.ts";
import { AI_ROOM_BLOCKED_MESSAGE } from "../../../core/mcp/roomGate.ts";
import { collaborationRoom, EMPTY_COLLABORATION_STATE } from "../../../core/collaboration/ui.ts";

const documentState = () => ({
  lifecycle: "open",
  operation: "idle",
  source: "unknown",
  dirty: false,
  name: "fixture.json",
  title: "Fixture",
  path: null,
  format: "memory",
  revisions: { chartFingerprint: "fp-1", diskSnapshot: null, generation: 1 },
});

const committed = {
  status: "committed",
  beforeFingerprint: "fp-1",
  afterFingerprint: "fp-2",
  affectedObjectIds: ["obj-1"],
  issues: [],
  history: null,
  conflict: null,
};

const applyRequest = {
  method: "chart.apply",
  params: {
    request: { metadata: { name: "AI edit" } },
    expectedChartFingerprint: "fp-1",
  },
};

const proposeRequest = {
  method: "proposal.create",
  params: {
    request: { metadata: { name: "AI proposal" } },
    expectedChartFingerprint: "fp-1",
  },
};

function enterRoom() {
  collaborationRoom.set({
    ...EMPTY_COLLABORATION_STATE,
    status: "connected",
    roomId: "ROOM-1",
    memberId: "self",
    hostId: "self",
    role: "host",
  });
}

function leaveRoom() {
  collaborationRoom.set(EMPTY_COLLABORATION_STATE);
}

function makeHarness(extras = {}) {
  const calls = { preview: 0, apply: 0, cancel: 0 };
  const coordinator = {
    trackPending: () => ({ change: { id: "change-1" }, release: () => {} }),
    submit: async (request) => {
      const decision = await request.run({ kind: "mcp", state: {}, isCurrent: () => true });
      return { ...decision, state: {} };
    },
  };
  const transaction = {
    coordinator,
    apply: async () => {
      calls.apply += 1;
      return committed;
    },
    preview: async () => {
      calls.preview += 1;
      return {
        status: "previewed",
        previewId: "proposal-1",
        affectedObjectIds: ["obj-1"],
        issues: [],
        diff: null,
      };
    },
    applyPreview: async () => {
      calls.apply += 1;
      return committed;
    },
    cancelPreview: () => {
      calls.cancel += 1;
      return true;
    },
  };
  const adapter = createMcpAdapter({
    state: documentState,
    hasDocument: () => true,
    validate: () => ({ status: "previewed", affectedObjectIds: [], issues: [] }),
    transaction,
    aiPolicy: () => [],
    writeAllowed: () => true,
    accessMode: () => "write",
    ...extras,
  });
  return { adapter, calls };
}

test.afterEach(() => {
  leaveRoom();
  clearActiveMcpProposal();
  clearAiProposalRequests();
});

test("endpoint file parser exposes the persistent MCP client token beside the bridge token", () => {
  const parsed = parseMcpEndpoint(
    JSON.stringify({
      version: 1,
      token: "bridge-token",
      bridge: "/api/mcp/bridge",
      clientToken: "client-token",
    }),
  );
  assert.equal(parsed?.token, "bridge-token");
  assert.equal(parsed?.bridge, "/api/mcp/bridge");
  assert.equal(parsed?.clientToken, "client-token");
  assert.equal(parseMcpEndpointFile(JSON.stringify({ token: "bridge-token" })), "bridge-token");
  const legacy = parseMcpEndpoint(
    JSON.stringify({ token: "bridge-token", bridge: "/api/mcp/bridge" }),
  );
  assert.equal(legacy?.clientToken, undefined);
  assert.equal(
    parseMcpEndpoint(JSON.stringify({ token: "bridge-token", clientToken: "   " }))?.clientToken,
    undefined,
  );
});

test("read-only access mode refuses applied writes and undo while queueing proposals for review", async () => {
  let mode = "read";
  const { adapter, calls } = makeHarness({ accessMode: () => mode });
  const state = await adapter.handle({ method: "document.state" });
  assert.equal(state.ok, true, "a read-only caller may still inspect the document");

  const applied = await adapter.handle(applyRequest);
  assert.equal(applied.ok, false, "apply must be refused in read mode");
  assert.equal(applied.error.code, "disabled");
  assert.match(applied.error.message ?? "", /read-only/i);
  const proposed = await adapter.handle(proposeRequest);
  assert.equal(proposed.ok, true, "a read-only caller may queue a reviewable proposal");
  assert.equal(calls.preview, 1);
  assert.equal(getActiveMcpProposal()?.id, "proposal-1");
  const undo = await adapter.handle({
    method: "history.undoSelf",
    params: { requestId: "request-1" },
  });
  assert.equal(undo.ok, false);
  assert.equal(undo.error.code, "disabled");
  assert.match(undo.error.message ?? "", /read-only/i);
  assert.equal(calls.apply, 0);

  mode = "write";
  const committed = await adapter.handle(applyRequest);
  assert.equal(committed.ok, true);
  assert.equal(calls.apply, 1);
});

test("access mode off rejects undo and apply, but proposal cleanup stays available", async () => {
  let mode = "write";
  const { adapter, calls } = makeHarness({ accessMode: () => mode });
  const created = await adapter.handle(proposeRequest);
  assert.equal(created.ok, true);
  assert.equal(getActiveMcpProposal()?.id, "proposal-1");

  mode = "off";
  const applied = await adapter.handle(applyRequest);
  assert.equal(applied.ok, false);
  assert.equal(applied.error.code, "disabled");
  const undo = await adapter.handle({
    method: "history.undoSelf",
    params: { clientId: "client-1" },
  });
  assert.equal(undo.ok, false);
  assert.equal(undo.error.code, "disabled");
  const accepted = await adapter.handle({
    method: "proposal.accept",
    params: { proposalId: "proposal-1" },
  });
  assert.equal(accepted.ok, false);
  assert.equal(accepted.error.code, "disabled");
  assert.equal(calls.apply, 0);

  const rejected = await adapter.handle({
    method: "proposal.reject",
    params: { proposalId: "proposal-1" },
  });
  assert.equal(rejected.ok, true);
  assert.equal(rejected.value.rejected, true);
  assert.equal(calls.cancel, 1);
  assert.equal(getActiveMcpProposal(), null);
});

test("the boolean enabled probe remains the fallback consent switch", async () => {
  const disabled = makeHarness({ accessMode: undefined, enabled: false });
  const refused = await disabled.adapter.handle(applyRequest);
  assert.equal(refused.ok, false);
  assert.equal(refused.error.code, "disabled");
  assert.equal(disabled.calls.apply, 0);

  const enabled = makeHarness({ accessMode: undefined, enabled: true });
  const applied = await enabled.adapter.handle(applyRequest);
  assert.equal(applied.ok, true);
  assert.equal(enabled.calls.apply, 1);
});

test("a collaboration room blocks AI writes and proposal creation while reads stay available", async () => {
  const { adapter, calls } = makeHarness();
  const created = await adapter.handle(proposeRequest);
  assert.equal(created.ok, true);

  enterRoom();
  const applied = await adapter.handle(applyRequest);
  assert.equal(applied.ok, false);
  assert.equal(applied.error.code, "disabled");
  assert.equal(applied.error.message, AI_ROOM_BLOCKED_MESSAGE);
  const proposed = await adapter.handle(proposeRequest);
  assert.equal(proposed.ok, false);
  assert.equal(proposed.error.message, AI_ROOM_BLOCKED_MESSAGE);
  const accepted = await adapter.handle({
    method: "proposal.accept",
    params: { proposalId: "proposal-1" },
  });
  assert.equal(accepted.ok, false);
  assert.equal(accepted.error.message, AI_ROOM_BLOCKED_MESSAGE);
  const state = await adapter.handle({ method: "document.state" });
  assert.equal(state.ok, true);

  const rejected = await adapter.handle({
    method: "proposal.reject",
    params: { proposalId: "proposal-1" },
  });
  assert.equal(rejected.ok, true);
  assert.equal(calls.apply, 0);
  assert.equal(calls.preview, 1);
  assert.equal(getActiveMcpProposal(), null);

  leaveRoom();
  const afterLeave = await adapter.handle(applyRequest);
  assert.equal(afterLeave.ok, true);
  assert.equal(calls.apply, 1);
});

test("a room role that refuses writes is rejected without a room gate message", async () => {
  const { adapter, calls } = makeHarness({ writeAllowed: () => false });
  const applied = await adapter.handle(applyRequest);
  assert.equal(applied.ok, false);
  assert.equal(applied.error.code, "rejected");
  assert.match(applied.error.message ?? "", /read-only/i);
  assert.equal(calls.apply, 0);
});

test("proposal.create requires a fingerprint and accept validates its optional recheck", async () => {
  const { adapter, calls } = makeHarness();
  const missing = await adapter.handle({
    method: "proposal.create",
    params: { request: { metadata: { name: "AI proposal" } } },
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.error.code, "invalid_request");
  assert.equal(calls.preview, 0);

  const stale = await adapter.handle({
    method: "proposal.create",
    params: {
      request: { metadata: { name: "AI proposal" } },
      expectedChartFingerprint: "fp-old",
    },
  });
  assert.equal(stale.ok, false);
  assert.equal(stale.error.code, "conflict");

  const created = await adapter.handle(proposeRequest);
  assert.equal(created.ok, true);
  const malformed = await adapter.handle({
    method: "proposal.accept",
    params: { proposalId: "proposal-1", expectedChartFingerprint: 42 },
  });
  assert.equal(malformed.ok, false);
  assert.equal(malformed.error.code, "invalid_request");
  assert.equal(calls.apply, 0);

  const accepted = await adapter.handle({
    method: "proposal.accept",
    params: { proposalId: "proposal-1" },
  });
  assert.equal(accepted.ok, true);
  assert.equal(calls.apply, 1);
});

test("malformed undo selectors are rejected instead of undoing the newest AI edit", async () => {
  const { adapter } = makeHarness();
  for (const params of [
    { requestId: 42 },
    { clientId: "" },
    { clientId: "   " },
    { entryId: 0 },
    { entryId: 1.5 },
    { entryId: "1" },
  ]) {
    const response = await adapter.handle({ method: "history.undoSelf", params });
    assert.equal(response.ok, false, `params ${JSON.stringify(params)} must be rejected`);
    assert.equal(response.error.code, "invalid_request");
  }
});
