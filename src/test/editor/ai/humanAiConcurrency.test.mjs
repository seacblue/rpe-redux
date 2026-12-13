/**
 * Human-AI concurrency and collaboration safety tests:
 * - single-player same-line selection/drag remapping by stable object id
 * - single-player AI selective rollback + non-conflicting redoStack preservation/rebase
 * - pre-commit collaboration lock verification across chart, line, and object scopes
 * - collaboration `originKind` wire propagation and remote AI origin preservation
 * - `HistoryPanel` single-player AI rollback affordance and toast error surfacing
 * - library asset mutation cache refresh and room upload synchronization
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { transformSync } from "rolldown/experimental";

const tsxHooks = registerHooks({
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && url.endsWith(".tsx")) {
      const filename = fileURLToPath(url);
      const source = readFileSync(filename, "utf8");
      const transformed = transformSync(filename, source, {
        lang: "tsx",
        jsx: { runtime: "automatic" },
      });
      return { format: "module", source: transformed.code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

test.after(() => {
  tsxHooks.deregister();
});

const { CODE_CELL_HISTORY_ORIGIN } = await import("../../../core/codecell/contract.ts");
const { emitLibraryAssetMutation } = await import("../../../core/api/libraryAssetEvents.ts");
const { diffCharts } = await import("../../../core/collaboration/changes.ts");
const { CollaborationClient } = await import("../../../core/collaboration/client.ts");
const { bindLibraryAssetSync } = await import("../../../core/collaboration/libraryAssetSync.ts");
const { bindCollaborationLockChecker } = await import("../../../core/collaboration/lockCheck.ts");
const { CollaborationRooms } = await import("../../../core/collaboration/room.ts");
const { connectSelectionApi } = await import("../../../core/edit/selection/api.ts");
const { checkSessionCollaborationLocks } =
  await import("../../../core/edit/session/collaborationLockSeam.ts");
const { selectiveUndo } = await import("../../../core/edit/session/selectiveUndo.ts");
const { EditorSession } = await import("../../../core/edit/session/session.ts");
const { createChart, createLine } = await import("../../../core/global/chart/chart.ts");
const { createChartObjectId } = await import("../../../core/global/chart/identity.ts");
const { t } = await import("../../../i18n/index.ts");
const { ToastHost } = await import("../../../design/patterns/ToastHost.tsx");
const { EditorRuntimeProvider } =
  await import("../../../frontend/screens/editor/workspace/runtime/composition/EditorRuntime.tsx");
const { HistoryPanel, notifySelectiveUndoFailure } =
  await import("../../../frontend/screens/editor/inspector/history/HistoryPanel.tsx");

function makeNote(id, beat, positionX = 0) {
  return {
    id,
    type: 1,
    startTime: [beat, 0, 1],
    endTime: [beat, 0, 1],
    positionX,
    above: 1,
    isFake: 0,
    speed: 1,
    alpha: 255,
    size: 1,
    visibleTime: 999999,
    yOffset: 0,
  };
}

function makeEvent(id, startBeat, endBeat, start = 0, end = 0) {
  return {
    id,
    startTime: [startBeat, 0, 1],
    endTime: [endBeat, 0, 1],
    start,
    end,
    easingType: 1,
    easingLeft: 0,
    easingRight: 1,
    bezier: 0,
    bezierPoints: [0, 0, 1, 1],
    linkgroup: 0,
  };
}

function createFakeSocket() {
  const listeners = new Map();
  const sent = [];
  const socket = {
    sent,
    binaryType: "arraybuffer",
    send(data) {
      sent.push(typeof data === "string" ? JSON.parse(data) : data);
    },
    close() {},
    addEventListener(type, listener) {
      const group = listeners.get(type) ?? new Set();
      group.add(listener);
      listeners.set(type, group);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    emit(type, event = {}) {
      for (const listener of [...(listeners.get(type) ?? [])]) {
        listener(event);
      }
    },
  };
  return socket;
}

function withStubbedAnimationFrame(run) {
  const hadRaf = "requestAnimationFrame" in globalThis;
  const previousRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = () => 0;
  try {
    return run();
  } finally {
    if (hadRaf) {
      globalThis.requestAnimationFrame = previousRaf;
    } else {
      delete globalThis.requestAnimationFrame;
    }
  }
}

test("same-line AI edits remap active note and event selections by stable id without breaking human inserts", () => {
  const n0Id = createChartObjectId();
  const n1Id = createChartObjectId();
  const n2Id = createChartObjectId();
  const e0Id = createChartObjectId();
  const e1Id = createChartObjectId();
  const e2Id = createChartObjectId();
  const humanNewId = createChartObjectId();
  const chart = createChart();
  chart.judgeLineList[0].notes = [
    makeNote(n0Id, 0, -100),
    makeNote(n1Id, 1, 0),
    makeNote(n2Id, 2, 100),
  ];
  chart.judgeLineList[0].numOfNotes = 3;
  chart.judgeLineList[0].eventLayers[0].moveXEvents = [
    makeEvent(e0Id, 0, 1, 0, 10),
    makeEvent(e1Id, 1, 2, 10, 20),
    makeEvent(e2Id, 2, 3, 20, 30),
  ];
  const session = new EditorSession(chart);
  session.selection = new Set([2]);
  session.eventSelection = new Set(["moveXEvents:2"]);

  // AI deletes preceding n0 and e0 on the active line; selection must stay on n2 & e2.
  const next = structuredClone(session.chart);
  next.judgeLineList[0].notes.splice(0, 1);
  next.judgeLineList[0].numOfNotes = next.judgeLineList[0].notes.length;
  next.judgeLineList[0].eventLayers[0].moveXEvents.splice(0, 1);
  assert.equal(
    session.commitChart("AI trim prefix", next, session.selectionState(), {
      affectedObjectIds: [n0Id, e0Id],
      origin: { kind: CODE_CELL_HISTORY_ORIGIN, requestId: "run-remap-1" },
    }),
    true,
  );
  assert.deepEqual([...session.selection], [1]);
  assert.equal(session.chart.judgeLineList[0].notes[1].id, n2Id);
  assert.deepEqual([...session.eventSelection], ["moveXEvents:1"]);
  assert.equal(session.chart.judgeLineList[0].eventLayers[0].moveXEvents[1].id, e2Id);

  // AI deletes the selected note n2 itself; selection must become empty instead of jumping to n1.
  const withoutSelected = structuredClone(session.chart);
  withoutSelected.judgeLineList[0].notes = withoutSelected.judgeLineList[0].notes.filter(
    (note) => note.id !== n2Id,
  );
  withoutSelected.judgeLineList[0].numOfNotes = withoutSelected.judgeLineList[0].notes.length;
  assert.equal(
    session.commitChart("AI delete selected", withoutSelected, session.selectionState(), {
      affectedObjectIds: [n2Id],
      origin: { kind: CODE_CELL_HISTORY_ORIGIN, requestId: "run-remap-2" },
    }),
    true,
  );
  assert.deepEqual([...session.selection], []);

  // Human insertNotesAt explicitly pre-authoring selection on the new note must stay intact.
  const inserted = session.insertNotesAt(0, [makeNote(humanNewId, 4, 50)], "Insert note");
  assert.equal(inserted, true);
  assert.equal(session.selection.size, 1);
  const selectedIndex = [...session.selection][0];
  const selectedNote = session.chart.judgeLineList[0].notes[selectedIndex];
  assert.equal(selectedNote.positionX, 50);
  assert.deepEqual(selectedNote.startTime, [4, 0, 1]);
});

test("AI commits and single-player AI selective rollback preserve and rebase non-conflicting redoStack", () => {
  const noteAId = createChartObjectId();
  const noteBId = createChartObjectId();
  const noteCId = createChartObjectId();
  const chart = createChart();
  chart.judgeLineList[0].notes = [
    makeNote(noteAId, 1, 0),
    makeNote(noteBId, 2, 0),
    makeNote(noteCId, 3, 0),
  ];
  chart.judgeLineList[0].numOfNotes = 3;
  const session = new EditorSession(chart);

  // Human moves note-a to x=150, then undoes so redoStack holds note-a -> 150.
  const humanEditA = structuredClone(session.chart);
  humanEditA.judgeLineList[0].notes[0].positionX = 150;
  assert.equal(
    session.commitChart("Move note A", humanEditA, session.selectionState(), {
      affectedObjectIds: [noteAId],
    }),
    true,
  );
  assert.equal(session.travel("undo"), true);
  assert.equal(session.history.redoStack.length, 1);

  // Disjoint AI edit updates note-b -> 240; human's non-conflicting redo on note-a must survive.
  const aiEditB = structuredClone(session.chart);
  aiEditB.judgeLineList[0].notes[1].positionX = 240;
  assert.equal(
    session.commitChart("AI move note B", aiEditB, session.selectionState(), {
      affectedObjectIds: [noteBId],
      origin: { kind: CODE_CELL_HISTORY_ORIGIN, requestId: "ai-redo-1" },
    }),
    true,
  );
  const aiEntryId = session.history.undoStack.at(-1).id;
  assert.equal(session.history.redoStack.length, 1);

  // Redo applies human's note-a edit cleanly over AI's note-b edit.
  assert.equal(session.travel("redo"), true);
  assert.equal(session.chart.judgeLineList[0].notes[0].positionX, 150);
  assert.equal(session.chart.judgeLineList[0].notes[1].positionX, 240);

  // Undo human's note-a edit again so redoStack holds note-a -> 150, then selectively undo AI edit B.
  assert.equal(session.travel("undo"), true);
  assert.equal(session.history.redoStack.length, 1);
  const rolledBack = selectiveUndo(session, aiEntryId, "Revert AI move note B");
  assert.equal(rolledBack.status, "committed");
  assert.equal(session.chart.judgeLineList[0].notes[1].positionX, 0);
  assert.equal(
    session.history.undoStack.find((entry) => entry.id === aiEntryId)?.origin?.compensated,
    true,
  );
  // Non-conflicting redo entry on note-a must STILL survive single-player AI selective rollback!
  assert.equal(session.history.redoStack.length, 1);
  assert.equal(session.travel("redo"), true);
  assert.equal(session.chart.judgeLineList[0].notes[0].positionX, 150);
  assert.equal(session.chart.judgeLineList[0].notes[1].positionX, 0);

  // Conflicting AI edit on the same field drops the conflicting redo entry cleanly.
  assert.equal(session.travel("undo"), true);
  assert.equal(session.history.redoStack.length, 1);
  const aiConflictA = structuredClone(session.chart);
  aiConflictA.judgeLineList[0].notes[0].positionX = -300;
  assert.equal(
    session.commitChart("AI overwrite note A", aiConflictA, session.selectionState(), {
      affectedObjectIds: [noteAId],
      origin: { kind: CODE_CELL_HISTORY_ORIGIN, requestId: "ai-redo-2" },
    }),
    true,
  );
  assert.equal(session.history.redoStack.length, 0);
});

test("bindCollaborationLockChecker blocks peer chart, line, and object locks while allowing disjoint edits", () => {
  const note0Id = createChartObjectId();
  const note1Id = createChartObjectId();
  const ev0Id = createChartObjectId();
  const noteL1Id = createChartObjectId();
  const chart = createChart();
  chart.judgeLineList.push(createLine("Line 2"));
  chart.judgeLineList[0].notes = [makeNote(note0Id, 1, 0), makeNote(note1Id, 2, 0)];
  chart.judgeLineList[0].numOfNotes = 2;
  chart.judgeLineList[0].eventLayers[0].moveXEvents = [makeEvent(ev0Id, 0, 1, 0, 10)];
  chart.judgeLineList[1].notes = [makeNote(noteL1Id, 1, 0)];
  chart.judgeLineList[1].numOfNotes = 1;
  const line0Id = chart.judgeLineList[0].id;
  const session = new EditorSession(chart);

  const now = 10_000;
  let roomState = {
    roomId: "ROOM-1",
    memberId: "self",
    locks: [],
  };
  const dispose = bindCollaborationLockChecker(
    session,
    () => roomState,
    () => now,
  );
  try {
    const editNote0 = structuredClone(chart);
    editNote0.judgeLineList[0].notes[0].positionX = 80;
    const editNote1 = structuredClone(chart);
    editNote1.judgeLineList[0].notes[1].positionX = 80;
    const editEvent0 = structuredClone(chart);
    editEvent0.judgeLineList[0].eventLayers[0].moveXEvents[0].end = 99;
    const editLine1 = structuredClone(chart);
    editLine1.judgeLineList[1].notes[0].positionX = 40;
    const editBpm = structuredClone(chart);
    editBpm.BPMList[0].bpm = 180;

    // Peer holds object lock on note-0: blocks note-0 and chart-wide BPM edit, allows note-1.
    roomState = {
      roomId: "ROOM-1",
      memberId: "self",
      locks: [{ id: `obj:${note0Id}`, ownerId: "peer-1", scope: "object", expiresAt: now + 5000 }],
    };
    assert.equal(checkSessionCollaborationLocks(session, chart, editNote0, [note0Id]).length, 1);
    assert.equal(checkSessionCollaborationLocks(session, chart, editNote1, [note1Id]).length, 0);
    assert.equal(checkSessionCollaborationLocks(session, chart, editBpm, []).length, 1);

    // Peer holds object lock on nested event ev-0: blocks event edit.
    roomState = {
      roomId: "ROOM-1",
      memberId: "self",
      locks: [{ id: `obj:${ev0Id}`, ownerId: "peer-1", scope: "object", expiresAt: now + 5000 }],
    };
    assert.equal(checkSessionCollaborationLocks(session, chart, editEvent0, [ev0Id]).length, 1);

    // Peer holds line lock on line 0: blocks line 0 note edits, allows line 1 edits.
    roomState = {
      roomId: "ROOM-1",
      memberId: "self",
      locks: [{ id: `line:${line0Id}`, ownerId: "peer-1", scope: "line", expiresAt: now + 5000 }],
    };
    assert.equal(checkSessionCollaborationLocks(session, chart, editNote1, [note1Id]).length, 1);
    assert.equal(checkSessionCollaborationLocks(session, chart, editLine1, [noteL1Id]).length, 0);

    // Peer holds chart lock: blocks every edit.
    roomState = {
      roomId: "ROOM-1",
      memberId: "self",
      locks: [{ id: "chart", ownerId: "peer-1", scope: "chart", expiresAt: now + 5000 }],
    };
    assert.equal(checkSessionCollaborationLocks(session, chart, editLine1, [noteL1Id]).length, 1);

    // Own lock and expired peer lock do not block.
    roomState = {
      roomId: "ROOM-1",
      memberId: "self",
      locks: [
        { id: `obj:${note0Id}`, ownerId: "self", scope: "object", expiresAt: now + 5000 },
        { id: "chart", ownerId: "peer-1", scope: "chart", expiresAt: now - 1 },
      ],
    };
    assert.equal(checkSessionCollaborationLocks(session, chart, editNote0, [note0Id]).length, 0);

    // Outside a room never blocks.
    roomState = {
      roomId: "",
      memberId: "self",
      locks: [{ id: "chart", ownerId: "peer-1", scope: "chart", expiresAt: now + 5000 }],
    };
    assert.equal(checkSessionCollaborationLocks(session, chart, editNote0, [note0Id]).length, 0);
  } finally {
    dispose();
  }
});

test("collaboration wire carries originKind and preserves remote AI origin without local undo", () => {
  const socket = createFakeSocket();
  const committedReceived = [];
  const client = new CollaborationClient({
    socketFactory: () => socket,
    reconnect: false,
    onCommitted: (message) => committedReceived.push(message),
  });
  try {
    const baseChart = createChart();
    client.connect("ws://127.0.0.1:47830");
    socket.emit("open");
    socket.emit("message", {
      data: JSON.stringify({
        type: "welcome",
        roomId: "ROOM-AI",
        invite: "password123",
        memberId: "host-1",
        hostId: "host-1",
        role: "host",
        revision: 1,
        chart: baseChart,
        fingerprint: "fp-init",
        members: [],
        presence: [],
        assets: [],
        locks: [],
        resumeToken: "tok-1",
      }),
    });

    const nextChart = structuredClone(baseChart);
    nextChart.META.name = "AI Renamed";
    const changes = diffCharts(baseChart, nextChart);
    client.sendTransaction({
      label: "AI rename",
      changes,
      affectedObjectIds: [],
      transactionId: "tx-ai-1",
      originKind: CODE_CELL_HISTORY_ORIGIN,
    });
    const sentTx = socket.sent.find((frame) => frame.type === "transaction");
    assert.ok(sentTx);
    assert.equal(sentTx.originKind, CODE_CELL_HISTORY_ORIGIN);

    // Server room authority also preserves originKind.
    const rooms = new CollaborationRooms();
    const created = rooms.create({ name: "Host", color: "#77b7ff" }, baseChart, "fp-init");
    assert.equal(created.ok, true);
    const roomCommit = rooms.commit(
      created.value.member.id,
      "tx-ai-1",
      "AI rename",
      changes,
      undefined,
      [],
      undefined,
      CODE_CELL_HISTORY_ORIGIN,
    );
    assert.equal(roomCommit.ok, true);
    assert.equal(roomCommit.value.originKind, CODE_CELL_HISTORY_ORIGIN);

    // Client receives committed message from peer with originKind="code-cell".
    socket.emit("message", {
      data: JSON.stringify({
        type: "committed",
        revision: 2,
        transactionId: "tx-peer-ai",
        actorId: "peer-2",
        label: "Peer AI edit",
        changes,
        originKind: CODE_CELL_HISTORY_ORIGIN,
        fingerprint: "fp-2",
      }),
    });
    assert.equal(committedReceived.length, 1);
    assert.equal(committedReceived[0].originKind, CODE_CELL_HISTORY_ORIGIN);

    // Applying to local session preserves origin.kind="code-cell" + origin.remote=true.
    const session = new EditorSession(baseChart);
    session.setCollaborationAccess(true, false);
    session.setCollaborationActor("host-1");
    assert.equal(
      session.commitRemoteChart("Peer AI edit", nextChart, {
        clientId: "peer-2",
        requestId: "tx-peer-ai",
        kind: committedReceived[0].originKind,
      }),
      true,
    );
    const entry = session.history.undoStack.at(-1);
    assert.equal(entry.origin?.kind, CODE_CELL_HISTORY_ORIGIN);
    assert.equal(entry.origin?.remote, true);
    // Remote AI entry cannot be undone linearly or via selectiveUndo by another peer.
    assert.equal(session.travel("undo"), false);
    assert.equal(selectiveUndo(session, entry.id, "Revert").status, "unavailable");
  } finally {
    client.dispose();
  }
});

test("HistoryPanel renders single-player AI rollback action, blocks remote rollback, and toasts failures", () => {
  const aiNoteId = createChartObjectId();
  const chart = createChart();
  const session = new EditorSession(chart);
  const disconnect = connectSelectionApi({ session: () => session });
  try {
    const afterAi = structuredClone(session.chart);
    afterAi.judgeLineList[0].notes.push(makeNote(aiNoteId, 1, 50));
    afterAi.judgeLineList[0].numOfNotes = 1;
    assert.equal(
      session.commitChart("AI pattern", afterAi, session.selectionState(), {
        affectedObjectIds: [aiNoteId],
        origin: { kind: CODE_CELL_HISTORY_ORIGIN, requestId: "hp-run-1" },
      }),
      true,
    );
    const aiEntryId = session.history.undoStack.at(-1).id;

    const renderPanel = () =>
      renderToStaticMarkup(
        createElement(EditorRuntimeProvider, { runtime: null }, createElement(HistoryPanel)),
      );

    // Single-player: AI row exposes targeted selective-undo-ai button.
    const singleMarkup = renderPanel();
    assert.match(singleMarkup, /data-action="selective-undo-ai"/);
    assert.ok(singleMarkup.includes(t("workspace.history.codeCell")));

    // After compensation, shows compensated badge and hides selective-undo-ai button.
    assert.equal(selectiveUndo(session, aiEntryId, "Revert AI").status, "committed");
    const afterCompMarkup = renderPanel();
    assert.doesNotMatch(afterCompMarkup, /data-action="selective-undo-ai"/);
    assert.ok(afterCompMarkup.includes(t("workspace.history.compensated")));

    // Collaborative remote AI entry must not expose local revert or selective-undo-ai buttons.
    session.setCollaborationAccess(true, false);
    session.setCollaborationActor("self-1");
    const remoteNext = structuredClone(session.chart);
    remoteNext.META.name = "Remote AI";
    assert.equal(
      session.commitRemoteChart("Remote AI change", remoteNext, {
        clientId: "peer-1",
        requestId: "tx-remote-ai",
        kind: CODE_CELL_HISTORY_ORIGIN,
      }),
      true,
    );
    const collabMarkup = renderPanel();
    assert.ok(collabMarkup.includes("Remote AI change"));
    // The remote AI entry has no revert button scoped to it (only own non-compensated entries may revert).
    assert.doesNotMatch(collabMarkup, /data-action="selective-undo-ai"/);

    // Explicit toast feedback on conflict / unavailable / rejected selective undo outcomes.
    withStubbedAnimationFrame(() => {
      notifySelectiveUndoFailure(
        { status: "conflict", paths: ["/judgeLineList/$l0/notes/$n1"] },
        t,
      );
      const toastMarkup = renderToStaticMarkup(createElement(ToastHost));
      assert.ok(toastMarkup.includes("/judgeLineList/$l0/notes/$n1"));
    });
  } finally {
    disconnect();
  }
});

test("bindLibraryAssetSync refreshes open document cache and triggers room asset upload", () => {
  const adopted = [];
  const removed = [];
  const uploaded = [];
  let revisions = 0;

  const dispose = bindLibraryAssetSync({
    activeProjectId: () => "proj-open",
    adoptAsset: (name, bytes, options) => adopted.push({ name, size: bytes.byteLength, options }),
    removeAsset: (name, options) => removed.push({ name, options }),
    bumpAssetRevision: () => {
      revisions += 1;
    },
    uploadRoomAsset: (name, bytes) => {
      uploaded.push({ name, size: bytes.byteLength });
    },
  });
  try {
    const payload = new Uint8Array([1, 2, 3, 4]);
    // Unrelated project mutations are ignored.
    emitLibraryAssetMutation({
      projectId: "proj-other",
      action: "add",
      name: "ignored.png",
      bytes: payload,
    });
    assert.equal(adopted.length, 0);
    assert.equal(uploaded.length, 0);
    assert.equal(revisions, 0);

    // Matching project add refreshes cache without dirtying local save, bumps revision, and uploads.
    emitLibraryAssetMutation({
      projectId: "proj-open",
      action: "add",
      name: "fx.png",
      bytes: payload,
      contentType: "image/png",
    });
    assert.deepEqual(adopted, [{ name: "fx.png", size: 4, options: { markDirty: false } }]);
    assert.deepEqual(uploaded, [{ name: "fx.png", size: 4 }]);
    assert.equal(revisions, 1);

    // Matching project remove evicts cache and bumps revision.
    emitLibraryAssetMutation({
      projectId: "proj-open",
      action: "remove",
      name: "fx.png",
    });
    assert.deepEqual(removed, [{ name: "fx.png", options: { markDirty: false } }]);
    assert.equal(revisions, 2);
  } finally {
    dispose();
  }
});
