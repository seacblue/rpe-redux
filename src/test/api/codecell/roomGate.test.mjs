/**
 * Collaboration rooms are a human-only surface: AI runs, Workbench requests, and
 * frame captures are refused immediately, the first refusal raises one warning,
 * and no AI presence is published into the room.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createCodeCellAdapter } from "../../../core/edit/codecell/adapter.ts";
import { CodeCellRuntime } from "../../../core/codecell/runtime.ts";
import { AI_ROOM_BLOCKED_MESSAGE } from "../../../core/codecell/roomGate.ts";
import { subscribeCodeCellRuntimeEvents } from "../../../core/codecell/runtimeEvents.ts";
import { collaborationRoom, EMPTY_COLLABORATION_STATE } from "../../../core/collaboration/ui.ts";
import { installAiRoomGuard } from "../../../frontend/platform/aiRoomGuard.ts";

const revisions = Object.freeze({
  chartFingerprint: "chart-1",
  diskSnapshot: "disk-1",
  generation: 1,
});

function enterRoom(roomId = "ROOM-1") {
  collaborationRoom.set({
    ...EMPTY_COLLABORATION_STATE,
    status: "connected",
    roomId,
    memberId: "self",
    hostId: "self",
    role: "host",
  });
}

function leaveRoom() {
  collaborationRoom.set(EMPTY_COLLABORATION_STATE);
}

test.afterEach(() => {
  leaveRoom();
});

test("a code cell is refused before any sandbox starts while a room is open", async () => {
  enterRoom();
  let factoryCalls = 0;
  let started = 0;
  const events = [];
  const stop = subscribeCodeCellRuntimeEvents((event) => {
    if (event.type === "roomBlocked") {
      events.push(event);
    }
    if (event.type === "start") {
      started += 1;
    }
  });
  const runtime = new CodeCellRuntime({
    accessMode: () => "write",
    enabled: () => true,
    revisions: () => revisions,
    // The room gate runs before any facade access; after leaving, the runtime
    // reaches the injected factory, so a permissive facade stub keeps the
    // pre-sandbox setup working without mounting an editor.
    api: () => new Proxy({}, { get: () => new Proxy(() => ({}), { get: () => () => ({}) }) }),
    sandboxFactory: () => {
      factoryCalls += 1;
      throw new Error("sandbox must not start in a room");
    },
  });
  try {
    for (const profile of ["read", "write"]) {
      const result = await runtime.run({ source: "return 1;", profile });
      assert.equal(result.ok, false);
      assert.equal(result.error.code, "disabled");
      assert.equal(result.error.message, AI_ROOM_BLOCKED_MESSAGE);
      assert.equal(runtime.isRunning(), false);
    }
    assert.equal(factoryCalls, 0);
    assert.equal(started, 0);
    assert.equal(events.length, 2);
    assert.equal(events[0].action, "cell.run");

    leaveRoom();
    const afterLeave = await runtime.run({ source: "return 1;", profile: "write" });
    // Execution is allowed again; the injected factory throws by design.
    assert.notEqual(afterLeave.error?.code, "disabled");
    assert.equal(factoryCalls, 1);
  } finally {
    stop();
  }
});

test("workbench requests and frame capture are refused in a room while guide reads stay available", async () => {
  const adapter = createCodeCellAdapter({
    state: () => ({ revisions }),
    enabled: () => true,
    code: {
      run: async () => {
        throw new Error("a room must refuse before the runtime is reached");
      },
    },
  });
  enterRoom();
  for (const request of [
    { method: "workbench.compile", params: { steps: [] } },
    { method: "workbench.authorizeSave", params: {} },
    { method: "workbench.preview", params: { steps: [] } },
    { method: "cell.frame", params: { seconds: 1 } },
    { method: "cell.frameData", params: { seconds: 1 } },
  ]) {
    const response = await adapter.handle(request);
    assert.equal(response.ok, false, `${request.method} must be refused`);
    assert.equal(response.error.code, "disabled");
    assert.equal(response.error.message, AI_ROOM_BLOCKED_MESSAGE);
  }
  // Read-only metadata remains inspectable.
  const guide = await adapter.handle({ method: "cell.guide" });
  assert.equal(guide.ok, true);

  leaveRoom();
  const afterLeave = await adapter.handle({
    method: "workbench.compile",
    params: { steps: [] },
  });
  assert.equal(afterLeave.ok, true);
});

test("the first blocked AI attempt warns once per room session and re-arms after leaving", async () => {
  enterRoom();
  const toasts = [];
  const dispose = installAiRoomGuard({
    toast: (message, level) => toasts.push({ message, level }),
  });
  const runtime = new CodeCellRuntime({
    accessMode: () => "write",
    enabled: () => true,
    revisions: () => revisions,
  });
  try {
    const first = await runtime.run({ source: "return 1;" });
    const second = await runtime.run({ source: "return 2;" });
    assert.equal(first.error.code, "disabled");
    assert.equal(second.error.code, "disabled");
    assert.equal(toasts.length, 1, "only the first blocked attempt warns");
    assert.equal(toasts[0].level, "warning");
    assert.match(toasts[0].message, /AI/);

    leaveRoom();
    enterRoom();
    const third = await runtime.run({ source: "return 3;" });
    assert.equal(third.error.code, "disabled");
    assert.equal(toasts.length, 2, "a new room session warns again");
  } finally {
    dispose();
    leaveRoom();
  }
});
