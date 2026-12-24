/**
 * Destructive AI writes must receive a one-shot human approval lease before
 * they can commit, while ordinary edits remain direct.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  createDestructiveApprovalGate,
  destructiveIntent,
} from "../../../core/edit/mcp/destructiveApproval.ts";

test("destructiveIntent summarizes every chart delete collection", () => {
  const intent = destructiveIntent({
    lines: { delete: ["line-1"] },
    notes: { delete: ["note-1", "note-2"] },
    events: { delete: ["event-1"] },
    markers: { delete: ["marker-1"] },
    metadata: { name: "unchanged" },
  });

  assert.equal(intent?.totalCount, 5);
  assert.deepEqual(
    intent?.operations.map((operation) => operation.path),
    ["lines.delete", "notes.delete", "events.delete", "markers.delete"],
  );
  assert.equal(destructiveIntent({ metadata: { name: "ordinary edit" } }), null);
});

test("approval is one-shot and bound to the exact request and chart fingerprint", () => {
  let now = 100;
  let nextId = 0;
  const gate = createDestructiveApprovalGate({
    now: () => now,
    leaseMs: 100,
    idFactory: () => `approval-${++nextId}`,
  });
  const request = { notes: { delete: ["note-1"] } };

  const first = gate.check({ request, chartFingerprint: "fp-1", clientId: "session-1" });
  assert.equal(first.allowed, false);
  if (first.allowed) {
    return;
  }
  assert.equal(first.requirement.approvalId, "approval-1");

  const repeated = gate.check({ request, chartFingerprint: "fp-1", clientId: "session-1" });
  assert.equal(repeated.allowed, false);
  if (repeated.allowed) {
    return;
  }
  assert.equal(repeated.requirement.approvalId, "approval-1");

  const approved = gate.check({
    request,
    chartFingerprint: "fp-1",
    clientId: "session-1",
    approvalId: first.requirement.approvalId,
  });
  assert.equal(approved.allowed, true);

  const replayed = gate.check({ request, chartFingerprint: "fp-1", clientId: "session-1" });
  assert.equal(replayed.allowed, false);
  if (replayed.allowed) {
    return;
  }
  assert.equal(replayed.requirement.approvalId, "approval-2");

  const changed = gate.check({
    request: { notes: { delete: ["note-2"] } },
    chartFingerprint: "fp-1",
    clientId: "session-1",
    approvalId: replayed.requirement.approvalId,
  });
  assert.equal(changed.allowed, false);
  if (!changed.allowed) {
    assert.equal(changed.requirement.approvalId, "approval-3");
  }

  now = 250;
  const expired = gate.check({
    request,
    chartFingerprint: "fp-1",
    clientId: "session-1",
    approvalId: "approval-2",
  });
  assert.equal(expired.allowed, false);
  if (!expired.allowed) {
    assert.equal(expired.requirement.approvalId, "approval-4");
  }
});
