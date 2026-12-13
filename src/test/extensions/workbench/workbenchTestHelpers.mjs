/**
 * Shared test doubles and fixture builders for workbench script persistence,
 * security, and preview integration tests.
 */
import { connectChartApi } from "../../../core/edit/chart/api.ts";
import { connectSelectionApi } from "../../../core/edit/selection/api.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { connectTransactionApi } from "../../../core/edit/transaction/service.ts";
import { createChart, createLine } from "../../../core/global/chart/chart.ts";

/** Build a minimal in-memory localStorage double. */
export function memoryKeyValueStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

/** Build a standards-shaped fake IDBFactory backed by an in-memory map. */
export function createFakeIndexedDb(backingMap = new Map()) {
  const schedule = (fn) => queueMicrotask(fn);
  const makeRequest = (execute) => {
    const req = {
      result: undefined,
      error: null,
      onsuccess: null,
      onerror: null,
    };
    schedule(() => {
      try {
        req.result = execute();
        req.onsuccess?.({ target: req });
      } catch (error) {
        req.error = error;
        req.onerror?.({ target: req });
      }
    });
    return req;
  };

  return {
    open() {
      const openReq = {
        result: null,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      };
      const storeNames = new Set();
      const db = {
        objectStoreNames: {
          contains: (name) => storeNames.has(name),
        },
        createObjectStore(name) {
          storeNames.add(name);
          return { createIndex() {} };
        },
        transaction() {
          let pending = 0;
          let aborted = false;
          let completionQueued = false;
          const tx = {
            error: null,
            oncomplete: null,
            onerror: null,
            onabort: null,
            abort() {
              aborted = true;
              schedule(() => tx.onabort?.({ target: tx }));
            },
            objectStore() {
              const maybeComplete = () => {
                if (completionQueued) {
                  return;
                }
                completionQueued = true;
                setTimeout(() => {
                  completionQueued = false;
                  if (pending === 0 && !aborted) {
                    tx.oncomplete?.({ target: tx });
                  }
                }, 0);
              };
              const runOp = (fn) => {
                pending += 1;
                return makeRequest(() => {
                  const result = fn();
                  pending -= 1;
                  if (pending === 0 && !aborted) {
                    maybeComplete();
                  }
                  return result;
                });
              };
              return {
                getAll: () =>
                  runOp(() => [...backingMap.values()].map((item) => structuredClone(item))),
                get: (id) =>
                  runOp(() =>
                    backingMap.has(id) ? structuredClone(backingMap.get(id)) : undefined,
                  ),
                put: (record) =>
                  runOp(() => {
                    backingMap.set(record.id, structuredClone(record));
                    return record.id;
                  }),
                delete: (id) =>
                  runOp(() => {
                    backingMap.delete(id);
                  }),
              };
            },
          };
          return tx;
        },
      };
      schedule(() => {
        openReq.result = db;
        openReq.onupgradeneeded?.({ target: openReq });
        openReq.onsuccess?.({ target: openReq });
      });
      return openReq;
    },
  };
}

/** Build a real chart session with one judge line and selected notes for script execution tests. */
export function createEditableSession() {
  const chart = createChart();
  const line = createLine();
  line.notes = [
    {
      type: 1,
      startTime: [1, 0, 1],
      endTime: [1, 0, 1],
      positionX: 50,
      above: 1,
      isFake: 0,
      speed: 1,
      size: 1,
      yOffset: 0,
      visibleTime: 999999,
      alpha: 255,
    },
    {
      type: 1,
      startTime: [2, 0, 1],
      endTime: [2, 0, 1],
      positionX: -30,
      above: 1,
      isFake: 0,
      speed: 1,
      size: 1,
      yOffset: 0,
      visibleTime: 999999,
      alpha: 255,
    },
  ];
  chart.judgeLineList = [line];
  const session = new EditorSession(chart);
  session.lineIndex = 0;
  session.selection = new Set([0, 1]);
  const disposers = [
    connectChartApi({ session: () => session }),
    connectSelectionApi({ session: () => session }),
    connectTransactionApi({ session: () => session }),
  ];
  return {
    session,
    dispose() {
      for (const dispose of disposers) {
        dispose();
      }
    },
  };
}

/** Build declarative steps offsetting every selected note's `positionX` by `deltaX`. */
export function shiftSelectedNotesSteps(deltaX) {
  return [
    {
      op: "forEach",
      source: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
      binding: "note",
      steps: [
        {
          op: "assign",
          target: {
            kind: "member",
            receiver: { kind: "identifier", name: "note" },
            name: "positionX",
          },
          value: {
            kind: "binary",
            operator: "add",
            left: {
              kind: "member",
              receiver: { kind: "identifier", name: "note" },
              name: "positionX",
            },
            right: deltaX,
          },
        },
      ],
    },
  ];
}

/** Build declarative steps setting every selected note's `positionX` to `valueX`. */
export function setSelectedNotesXSteps(valueX) {
  return [
    {
      op: "forEach",
      source: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
      binding: "note",
      steps: [
        {
          op: "assign",
          target: {
            kind: "member",
            receiver: { kind: "identifier", name: "note" },
            name: "positionX",
          },
          value: valueX,
        },
      ],
    },
  ];
}
