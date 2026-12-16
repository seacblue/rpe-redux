/**
 * Adapter-level checks for the reviewable MCP proposal workflow.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createMcpAdapter } from "../../../core/edit/mcp/adapter.ts";
import { clearActiveMcpProposal, getActiveMcpProposal } from "../../../core/edit/mcp/proposal.ts";
import {
  clearAiProposalRequests,
  getAiProposalRequests,
} from "../../../core/edit/mcp/aiSessions.ts";
import { createChartApi } from "../../../core/edit/chart/api.ts";
import { createChart, createNote } from "../../../core/global/chart/chart.ts";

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

function makeHarness(extras = {}) {
  const calls = { preview: 0, apply: 0, cancel: 0, appliedContext: null, directRequest: null };
  let previewCounter = 0;
  const coordinator = {
    trackPending: () => ({ change: { id: "change-1" }, release: () => {} }),
    submit: async (request) => {
      const decision = await request.run({ kind: "mcp", state: {}, isCurrent: () => true });
      return { ...decision, state: {} };
    },
  };
  const transaction = {
    coordinator,
    apply: async (request, context) => {
      calls.apply += 1;
      calls.directRequest = request;
      calls.appliedContext = { ...context };
      return committed;
    },
    preview: async () => {
      calls.preview += 1;
      previewCounter += 1;
      return {
        status: "previewed",
        previewId: `proposal-${previewCounter}`,
        affectedObjectIds: ["obj-1"],
        issues: [],
        diff: { beatRange: { start: 4, end: 8 }, affectedLineIndices: [0], changed: true },
      };
    },
    applyPreview: async (previewId, context) => {
      calls.apply += 1;
      calls.appliedContext = { previewId, ...context };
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
    validate: () => {
      throw new Error("validate should not be called by proposal.create");
    },
    transaction,
    aiPolicy: () => [],
    writeAllowed: () => true,
    enabled: true,
    ...extras,
  });
  return { adapter, calls };
}

test("proposal.create publishes a reviewable proposal without writing", async () => {
  clearActiveMcpProposal();
  clearAiProposalRequests();
  const { adapter, calls } = makeHarness();
  try {
    const response = await adapter.handle({
      method: "proposal.create",
      params: {
        request: { metadata: { name: "Proposed" } },
        expectedChartFingerprint: "fp-1",
        label: "Rename chart",
        origin: { clientId: "ai-session-1", requestId: "req-1" },
      },
    });
    assert.equal(response.ok, true);
    assert.equal(response.value.proposalId, "proposal-1");
    assert.equal(response.value.status, "previewed");
    assert.equal(calls.preview, 1);
    assert.equal(calls.apply, 0);
    assert.equal(getActiveMcpProposal()?.id, "proposal-1");
    assert.equal(getActiveMcpProposal()?.label, "Rename chart");
    assert.equal(getActiveMcpProposal()?.affectedCount, 1);
    assert.equal(getActiveMcpProposal()?.origin, "ai");
    assert.deepEqual(getActiveMcpProposal()?.beatRange, { start: 4, end: 8 });
    assert.deepEqual(getActiveMcpProposal()?.affectedLineIndices, [0]);
    assert.equal(getAiProposalRequests()[0]?.id, "proposal-1");
    assert.equal(getAiProposalRequests()[0]?.sessionId, "ai-session-1");
    assert.equal(getAiProposalRequests()[0]?.status, "pending");
    assert.deepEqual(getAiProposalRequests()[0]?.sections, ["metadata"]);

    const stale = await adapter.handle({
      method: "proposal.create",
      params: {
        request: { metadata: { name: "Stale" } },
        expectedChartFingerprint: "fp-old",
      },
    });
    assert.equal(stale.ok, false);
    assert.equal(stale.error.code, "conflict");
    assert.equal(calls.preview, 1);
  } finally {
    clearActiveMcpProposal();
    clearAiProposalRequests();
  }
});

test("proposal.accept commits the retained preview with its audit origin", async () => {
  clearActiveMcpProposal();
  clearAiProposalRequests();
  const { adapter, calls } = makeHarness();
  try {
    const created = await adapter.handle({
      method: "proposal.create",
      params: {
        request: { metadata: { name: "Proposed" } },
        expectedChartFingerprint: "fp-1",
        label: "Rename chart",
        origin: { clientId: "ai-session-1", requestId: "req-1" },
      },
    });
    assert.equal(created.ok, true);
    const accepted = await adapter.handle({
      method: "proposal.accept",
      params: { proposalId: "proposal-1" },
    });
    assert.equal(accepted.ok, true);
    assert.equal(accepted.value.status, "committed");
    assert.equal(calls.apply, 1);
    assert.equal(calls.appliedContext.previewId, "proposal-1");
    assert.equal(calls.appliedContext.expectedChartFingerprint, "fp-1");
    assert.equal(calls.appliedContext.origin.kind, "mcp");
    assert.equal(calls.appliedContext.origin.clientId, "ai-session-1");
    assert.equal(calls.appliedContext.origin.requestId, "req-1");
    assert.equal(getActiveMcpProposal(), null);
    assert.equal(getAiProposalRequests()[0]?.status, "accepted");
  } finally {
    clearActiveMcpProposal();
    clearAiProposalRequests();
  }
});

test("proposal.accept sections commits only the selected top-level sections", async () => {
  clearActiveMcpProposal();
  clearAiProposalRequests();
  const { adapter, calls } = makeHarness();
  try {
    const created = await adapter.handle({
      method: "proposal.create",
      params: {
        request: {
          metadata: { name: "Proposed" },
          notes: { insert: [{ note: {} }] },
        },
        expectedChartFingerprint: "fp-1",
        label: "Rename and add note",
        origin: { clientId: "ai-session-1", requestId: "req-1" },
      },
    });
    assert.equal(created.ok, true);
    const accepted = await adapter.handle({
      method: "proposal.accept",
      params: { proposalId: "proposal-1", sections: ["metadata"] },
    });
    assert.equal(accepted.ok, true);
    assert.equal(accepted.value.status, "committed");
    assert.equal(calls.apply, 1);
    assert.deepEqual(calls.directRequest, {
      metadata: { name: "Proposed" },
      label: "Rename and add note (partial)",
    });
    assert.equal(getAiProposalRequests()[0]?.status, "partial");
    assert.deepEqual(getAiProposalRequests()[0]?.acceptedSections, ["metadata"]);
    assert.equal(getActiveMcpProposal(), null);
  } finally {
    clearActiveMcpProposal();
    clearAiProposalRequests();
  }
});

test("proposal.reject cancels the preview and clears the review bar", async () => {
  clearActiveMcpProposal();
  clearAiProposalRequests();
  const { adapter, calls } = makeHarness();
  try {
    await adapter.handle({
      method: "proposal.create",
      params: {
        request: { metadata: { name: "Proposed" } },
        expectedChartFingerprint: "fp-1",
      },
    });
    const rejected = await adapter.handle({
      method: "proposal.reject",
      params: { proposalId: "proposal-1" },
    });
    assert.equal(rejected.ok, true);
    assert.equal(rejected.value.rejected, true);
    assert.equal(calls.cancel, 1);
    assert.equal(calls.apply, 0);
    assert.equal(getActiveMcpProposal(), null);
    assert.equal(getAiProposalRequests()[0]?.status, "rejected");
  } finally {
    clearActiveMcpProposal();
    clearAiProposalRequests();
  }
});

test("chart.transform creates a reviewable proposal from a high-level action", async () => {
  clearActiveMcpProposal();
  clearAiProposalRequests();
  const chart = createChart();
  chart.judgeLineList[0].notes.push(createNote(1, 1, 90), createNote(1, 2, -45));
  const chartApi = createChartApi({ chart: () => chart });
  const { adapter, calls } = makeHarness({ chart: () => chartApi });
  try {
    const response = await adapter.handle({
      method: "chart.transform",
      params: {
        action: "mirror",
        fromBeat: 0,
        toBeat: 4,
        expectedChartFingerprint: "fp-1",
        label: "Mirror intro",
        origin: { clientId: "ai-session-2", requestId: "req-mirror" },
      },
    });
    assert.equal(response.ok, true);
    assert.equal(response.value.proposalId, "proposal-1");
    assert.equal(calls.preview, 1);
    assert.equal(calls.apply, 0);
    assert.equal(getAiProposalRequests()[0]?.label, "Mirror intro");
    assert.equal(getAiProposalRequests()[0]?.sessionId, "ai-session-2");
    assert.deepEqual(getAiProposalRequests()[0]?.sections, ["notes"]);
  } finally {
    clearActiveMcpProposal();
    clearAiProposalRequests();
  }
});
