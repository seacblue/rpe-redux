/**
 * The browser SQLite documentStore does not own whole-documentStore backups.
 *
 * The Go service is the only backup implementation; DocumentStore reports the
 * missing capability explicitly with or without a worker, while SQLite
 * download and import stay available.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { LocalDocumentError } from "../../../core/global/documentStore/client.ts";
import { DocumentStore } from "../../../core/platform/browser/documentStore/documentStore.ts";

const BACKUP_METHODS = [
  ["backupStatus", []],
  ["backupSnapshot", ["manual"]],
  ["backupHistory", [{ limit: 10 }]],
  ["backupRestore", ["commit-id"]],
  ["backupVerify", ["commit-id"]],
  ["backupCompact", [5]],
];

/** Build a browser documentStore instance without opening its worker or leader election. */
function documentStoreDouble(extra = {}) {
  return Object.assign(Object.create(DocumentStore.prototype), extra);
}

/** Assert the explicit capability error for one backup call. */
async function assertBackupUnavailable(documentStore, method, args, label) {
  await assert.rejects(
    documentStore[method](...args),
    (error) => {
      assert.ok(error instanceof LocalDocumentError, `${label}: expected LocalDocumentError`);
      assert.equal(error.code, "backup_unavailable", `${label}: unexpected error code`);
      assert.equal(error.status, 501, `${label}: unexpected HTTP-style status`);
      assert.match(error.message, /unavailable in the browser documentStore/);
      return true;
    },
    `${method} must reject without a worker`,
  );
}

test("browser backup methods reject explicitly without a worker", async () => {
  const documentStore = documentStoreDouble();
  assert.equal(typeof documentStore.exportDatabase, "function");
  assert.equal(typeof documentStore.importDatabase, "function");
  for (const [method, args] of BACKUP_METHODS) {
    await assertBackupUnavailable(documentStore, method, args, `${method} without worker`);
  }
});

test("browser backup methods never dispatch to an attached worker", async () => {
  let dispatches = 0;
  const documentStore = documentStoreDouble({
    worker: {
      postMessage() {
        dispatches += 1;
      },
    },
    result() {
      dispatches += 1;
      throw new Error("backup calls must not dispatch to the worker");
    },
  });
  for (const [method, args] of BACKUP_METHODS) {
    await assertBackupUnavailable(documentStore, method, args, `${method} with worker`);
  }
  assert.equal(dispatches, 0);
});
