/**
 * The common library SQLite schema has one source file consumed by both the
 * Go desktop store and the browser worker; host-only additions stay local.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../../../../src/${path}`, import.meta.url), "utf8");

test("Go store and browser worker consume the shared library schema", () => {
  const schema = read("backend/internal/store/librarySchema.sql");
  for (const table of ["projects", "revisions", "chart_snapshots", "preferences", "assets"]) {
    assert.match(schema, new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\(`));
  }
  assert.doesNotMatch(schema, /CREATE TABLE IF NOT EXISTS app_packages/);
  assert.doesNotMatch(schema, /chart_index/);

  const go = read("backend/internal/store/store.go");
  assert.match(go, /\/\/go:embed librarySchema\.sql/);
  assert.match(go, /schema := librarySchema/);
  assert.doesNotMatch(go, /const schema = `/);

  const worker = read("core/platform/browser/library/db.worker.ts");
  assert.match(worker, /backend\/internal\/store\/librarySchema\.sql\?raw/);
  assert.match(worker, /CREATE TABLE IF NOT EXISTS app_packages/);
  assert.match(worker, /const SCHEMA = `\$\{librarySchema\}/);
  assert.doesNotMatch(worker, /CREATE TABLE IF NOT EXISTS projects/);
});
