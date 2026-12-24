/** Adapter-level checks for the destructive AI confirmation gate. */
import assert from "node:assert/strict";
import test from "node:test";
import { createMcpAdapter } from "../../../core/edit/mcp/adapter.ts";
import { clearActiveMcpProposal } from "../../../core/edit/mcp/proposal.ts";
import { clearAiProposalRequests } from "../../../core/edit/mcp/aiSessions.ts";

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
  affectedObjectIds: ["note-1"],
  issues: [],
  history: null,
  conflict: null,
};

function makeHarness() {
  const calls = { apply: 0, preview: 0, applyPreview: 0 };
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
        affectedObjectIds: ["note-1"],
        issues: [],
        diff: null,
      };
    },
    applyPreview: async () => {
      calls.applyPreview += 1;
      return committed;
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
  });
  return { adapter, calls };
}

test.afterEach(() => {
  clearActiveMcpProposal();
  clearAiProposalRequests();
});

test("direct deletion is rejected once, then the approved exact retry commits", async () => {
  const { adapter, calls } = makeHarness();
  const request = {
    method: "chart.apply",
    params: {
      request: { notes: { delete: ["note-1"] } },
      expectedChartFingerprint: "fp-1",
      origin: { clientId: "session-1", requestId: "request-1" },
    },
  };

  const rejected = await adapter.handle(request);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.error?.code, "human_confirmation_required");
  assert.equal(calls.apply, 0);
  const approvalId = rejected.error?.details?.approvalId;
  assert.equal(typeof approvalId, "string");

  const approved = await adapter.handle({
    ...request,
    params: { ...request.params, humanApprovalId: approvalId },
  });
  assert.equal(approved.ok, true);
  assert.equal(calls.apply, 1);

  const replayed = await adapter.handle(request);
  assert.equal(replayed.ok, false);
  assert.equal(replayed.error?.code, "human_confirmation_required");
  assert.equal(calls.apply, 1);
});

test("proposal acceptance uses the same destructive gate", async () => {
  const { adapter, calls } = makeHarness();
  const proposal = await adapter.handle({
    method: "proposal.create",
    params: {
      request: { notes: { delete: ["note-1"] } },
      expectedChartFingerprint: "fp-1",
      origin: { clientId: "session-1" },
    },
  });
  assert.equal(proposal.ok, true);
  if (!proposal.ok) {
    return;
  }

  const proposalId = proposal.value.proposalId;
  const rejected = await adapter.handle({
    method: "proposal.accept",
    params: { proposalId, origin: { clientId: "session-1" } },
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.error?.code, "human_confirmation_required");
  assert.equal(calls.applyPreview, 0);
  const approvalId = rejected.error?.details?.approvalId;
  assert.equal(typeof approvalId, "string");

  const approved = await adapter.handle({
    method: "proposal.accept",
    params: { proposalId, origin: { clientId: "session-1" }, humanApprovalId: approvalId },
  });
  assert.equal(approved.ok, true);
  assert.equal(calls.applyPreview, 1);
});
