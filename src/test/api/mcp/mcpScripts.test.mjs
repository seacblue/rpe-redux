/**
 * MCP script bridge coverage: declarative temporary registration, AST/run
 * rejection, read-mode run gating, and cleanup.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createMcpAdapter } from "../../../core/edit/mcp/adapter.ts";
import { clearTemporaryScripts } from "../../../core/extensions/scripts.ts";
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

function makeAdapter(accessMode = "read") {
  return createMcpAdapter({
    state: documentState,
    hasDocument: () => true,
    validate: () => ({ status: "previewed", affectedObjectIds: [], issues: [] }),
    transaction: {},
    aiPolicy: () => [],
    writeAllowed: () => true,
    accessMode: () => accessMode,
  });
}

test.afterEach(() => {
  collaborationRoom.set(EMPTY_COLLABORATION_STATE);
  clearTemporaryScripts();
});

test("MCP registers declarative temporary scripts and rejects program or run", async () => {
  const adapter = makeAdapter("read");
  const invalidProgram = await adapter.handle({
    method: "scripts.registerTemporary",
    params: {
      definition: { id: "ast", label: "AST", steps: [], program: { statements: [] } },
    },
  });
  assert.equal(invalidProgram.ok, false);
  assert.match(invalidProgram.error.message, /program and run are not accepted/);

  const invalidRun = await adapter.handle({
    method: "scripts.registerTemporary",
    params: { definition: { id: "code", label: "Code", steps: [], run: "() => {}" } },
  });
  assert.equal(invalidRun.ok, false);

  const registered = await adapter.handle({
    method: "scripts.registerTemporary",
    params: {
      definition: {
        id: "temp-notice",
        label: "Temporary notice",
        steps: [{ op: "notice", message: "hello" }],
      },
    },
  });
  assert.equal(registered.ok, true, JSON.stringify(registered));
  const key = registered.value.script.key;
  const listed = await adapter.handle({ method: "scripts.extensions" });
  const entry = listed.value.scripts.find((script) => script.key === key);
  assert.equal(entry.owner, "mcp.temporary");
  assert.equal("program" in entry, false);

  const run = await adapter.handle({
    method: "scripts.runExtension",
    params: { key, values: {} },
  });
  assert.equal(run.ok, false);
  assert.match(run.error.message, /read-only/);

  const cleared = await adapter.handle({ method: "scripts.clearTemporary", params: { key } });
  assert.equal(cleared.value.cleared, 1);
});
