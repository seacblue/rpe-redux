/**
 * The browser SQLite library does not own whole-library backups.
 *
 * The Go service is the only backup implementation; BrowserLibrary reports the
 * missing capability explicitly with or without a worker, while SQLite
 * download and import stay available.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { LocalLibraryError } from "../../../core/global/library/client.ts";
import { BrowserLibrary } from "../../../core/platform/browser/library/browserLibrary.ts";

const BACKUP_METHODS = [
  ["backupStatus", []],
  ["backupSnapshot", ["manual"]],
  ["backupHistory", [{ limit: 10 }]],
  ["backupRestore", ["commit-id"]],
  ["backupVerify", ["commit-id"]],
  ["backupCompact", [5]],
];

/** Build a browser library instance without opening its worker or leader election. */
function libraryDouble(extra = {}) {
  return Object.assign(Object.create(BrowserLibrary.prototype), extra);
}

/** Assert the explicit capability error for one backup call. */
async function assertBackupUnavailable(library, method, args, label) {
  await assert.rejects(
    library[method](...args),
    (error) => {
      assert.ok(error instanceof LocalLibraryError, `${label}: expected LocalLibraryError`);
      assert.equal(error.code, "backup_unavailable", `${label}: unexpected error code`);
      assert.equal(error.status, 501, `${label}: unexpected HTTP-style status`);
      assert.match(error.message, /unavailable in the browser library/);
      return true;
    },
    `${method} must reject without a worker`,
  );
}

test("browser backup methods reject explicitly without a worker", async () => {
  const library = libraryDouble();
  assert.equal(typeof library.exportDatabase, "function");
  assert.equal(typeof library.importDatabase, "function");
  for (const [method, args] of BACKUP_METHODS) {
    await assertBackupUnavailable(library, method, args, `${method} without worker`);
  }
});

test("browser backup methods never dispatch to an attached worker", async () => {
  let dispatches = 0;
  const library = libraryDouble({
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
    await assertBackupUnavailable(library, method, args, `${method} with worker`);
  }
  assert.equal(dispatches, 0);
});

test("the browser worker retains SQLite export/import but no backup store or timer", () => {
  const workerSource = readFileSync(
    fileURLToPath(new URL("../../../core/platform/browser/library/db.worker.ts", import.meta.url)),
    "utf8",
  );
  for (const removed of [
    "BACKUP_",
    "backupStatus",
    "backupSnapshot",
    "backupHistory",
    "backupRestore",
    "backupVerify",
    "backupCompact",
    "markBackupDirty",
    "notifyBackup",
    "maybeRunBackup",
    "refreshBackupPolicy",
    "startBackupLoop",
  ]) {
    assert.ok(!workerSource.includes(removed), `worker still contains ${removed}`);
  }
  for (const retained of [
    "let operationTail",
    "function runExclusive",
    "let recoveryError",
    "async function copyBeforeMigration",
    "function prunePreMigrationCopies",
    "async function migrateSchema",
    '["export", exportDb]',
    '["import", importDb]',
  ]) {
    assert.ok(workerSource.includes(retained), `worker lost ${retained}`);
  }
});
