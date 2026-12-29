/* eslint-disable max-lines -- the v2 schema, row mapping, and SQL operations share one worker transaction surface. */
/**
 * Browser chart-documentStore worker.
 *
 * SQLite WASM runs in a dedicated worker because the OPFS SyncAccessHandle VFS
 * is worker-only. The worker owns one connection, applies the same v2 schema as
 * the Go sidecar, and exposes the documentStore operations the frontend calls.
 */
import sqlite3InitModule, { type Sqlite3Static } from "@sqlite.org/sqlite-wasm";
import sqliteWasmUrl from "@sqlite.org/sqlite-wasm/sqlite3.wasm?url";
import type {
  DocumentAssetSummary,
  DocumentCommitInput,
  DocumentSummary,
  DocumentRevision,
  DocumentRevisionSummary,
} from "../../../global/documentStore/client.ts";
import { extractMeta, type ChartMeta } from "./chartMeta.ts";
import { errorMessage } from "../../../utils/errors.ts";
import documentStoreSchema from "../../../global/documentStore/projectSchema.sql?raw";

const DB_PATH = "/redux.db";
const POOL_DIR = "/rpe-redux-pool";
const POOL_NAME = "rpe-redux-browser";
const LIBRARY_APPLICATION_ID = 1380992338;
// UTC change date (YYYYMMDD) of the browser documentStore layout. Existing plain
// increment values through the last legacy release migrate in place.
const LIBRARY_SCHEMA_VERSION = 20261224;
const LEGACY_LIBRARY_SCHEMA_VERSION = 9;
const FIRST_DATE_SCHEMA_VERSION = 20260101;
const DEFAULT_LIBRARY_GROUP = "Default";
const DOCUMENT_THUMBNAIL_ASSET = "__redux/thumbnail.png";

/** Format a dated schema marker, falling back to the legacy increment form. */
function schemaVersionLabel(version: number): string {
  if (version >= FIRST_DATE_SCHEMA_VERSION && version <= 29991231) {
    const date = String(version).padStart(8, "0");
    return `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`;
  }
  return `v${version}`;
}

/** Reject negative values, newer dated layouts, and unrecognized values beyond the legacy series. */
function schemaVersionTooNew(version: number): boolean {
  if (!Number.isInteger(version) || version < 0) {
    return true;
  }
  if (version <= LEGACY_LIBRARY_SCHEMA_VERSION) {
    return false;
  }
  if (version < FIRST_DATE_SCHEMA_VERSION) {
    return true;
  }
  return version > LIBRARY_SCHEMA_VERSION;
}

const PROJECT_COLUMNS = `id, name, grp, charter, composer, level, background, thumbnail, song,
  note_count, event_count, edit_seconds, revision, view_state, asset_folders, created_at,
  updated_at, size`;

const BROWSER_SCHEMA = `
CREATE TABLE IF NOT EXISTS app_packages (
    kind        TEXT NOT NULL,
    id          TEXT NOT NULL,
    name        TEXT NOT NULL DEFAULT '',
    fingerprint TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    PRIMARY KEY(kind, id)
);
CREATE INDEX IF NOT EXISTS idx_app_packages_kind ON app_packages(kind, name);

CREATE TABLE IF NOT EXISTS app_package_files (
    kind  TEXT NOT NULL,
    id    TEXT NOT NULL,
    name  TEXT NOT NULL,
    bytes BLOB NOT NULL,
    PRIMARY KEY(kind, id, name)
);
`;

const SCHEMA = `${documentStoreSchema}
${BROWSER_SCHEMA}`;

interface Db {
  close(): void;
  exec(sql: string): unknown;
  exec(options: { sql: string; bind?: readonly unknown[] }): unknown;
  selectObject(sql: string, bind?: readonly unknown[]): Record<string, unknown> | undefined;
  selectObjects(sql: string, bind?: readonly unknown[]): Record<string, unknown>[];
  selectValue(sql: string, bind?: readonly unknown[]): unknown;
  dbVfsName(): string;
}

interface Pool {
  OpfsSAHPoolDb: new (name: string) => unknown;
  exportFile(name: string): Uint8Array;
  importDb(name: string, bytes: Uint8Array): number;
  unlink(name: string): boolean;
}

interface Request {
  id: number;
  method: string;
  params?: Record<string, unknown>;
}

/** The dedicated-worker surface this module uses without pulling in webworker lib types. */
interface WorkerScope {
  onmessage: ((event: MessageEvent<Request>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

const scope = self as unknown as WorkerScope;

class DbError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "DbError";
    this.code = code;
  }
}

let sqlite3: Sqlite3Static | null = null;
let pool: Pool | null = null;
let db: Db | null = null;

function nowString(): string {
  return new Date().toISOString();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

const IMAGE_ASSET = /\.(?:png|jpe?g|webp|gif|bmp|avif)$/iu;
const AUDIO_ASSET = /\.(?:mp3|ogg|wav|m4a|flac|aac|opus|weba|webm)$/iu;

function chartBackground(meta: ChartMeta, assets: readonly { name: string }[]): string {
  if (meta.background) {
    return meta.background;
  }
  return (
    assets.find((asset) => asset.name !== DOCUMENT_THUMBNAIL_ASSET && IMAGE_ASSET.test(asset.name))
      ?.name ?? ""
  );
}

function chartSong(meta: ChartMeta, assets: readonly { name: string }[]): string {
  if (meta.song) {
    return meta.song;
  }
  return assets.find((asset) => AUDIO_ASSET.test(asset.name))?.name ?? "";
}

function cleanAssetName(name: unknown): string {
  if (typeof name !== "string") {
    throw new DbError("invalid_asset_name", "asset name must be a string");
  }
  const clean = name.trim().replaceAll("\\", "/");
  if (!clean || clean.length > 512) {
    throw new DbError("invalid_asset_name", "asset name must be 1..512 characters");
  }
  if (clean.startsWith("/")) {
    throw new DbError("invalid_asset_name", "asset name must be relative");
  }
  for (const part of clean.split("/")) {
    if (!part || part === "." || part === "..") {
      throw new DbError(
        "invalid_asset_name",
        "asset name must not contain empty, . or .. segments",
      );
    }
    for (const character of part) {
      const code = character.codePointAt(0) ?? 0;
      if (code < 0x20 || code === 0x7f) {
        throw new DbError("invalid_asset_name", "asset name must not contain control characters");
      }
    }
  }
  return clean;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  const source = new Uint8Array(bytes).buffer;
  const digest = await crypto.subtle.digest("SHA-256", source);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function requireDb(): Db {
  if (!db) {
    throw new DbError("not_ready", "the browser documentStore is not open");
  }
  return db;
}

function summary(row: Record<string, unknown>): DocumentSummary {
  const viewState = parseJson(row.view_state, undefined);
  const assetFolders = parseJson(row.asset_folders, undefined);
  return {
    id: String(row.id),
    name: String(row.name),
    group: normalizeProjectGroup(String(row.grp ?? "")),

    charter: String(row.charter ?? ""),
    composer: String(row.composer ?? ""),
    level: String(row.level ?? ""),
    ...(String(row.background ?? "") ? { background: String(row.background) } : {}),
    ...(String(row.thumbnail ?? "") ? { thumbnail: String(row.thumbnail) } : {}),
    ...(String(row.song ?? "") ? { song: String(row.song) } : {}),
    noteCount: Number(row.note_count ?? 0),
    eventCount: Number(row.event_count ?? 0),
    editSeconds: Number(row.edit_seconds ?? 0),
    revision: Number(row.revision ?? 1),
    createdAt: String(row.created_at ?? ""),
    updatedAt: String(row.updated_at ?? ""),
    size: Number(row.size ?? 0),
    ...(isRecord(viewState) ? { viewState } : {}),
    ...(Array.isArray(assetFolders) &&
    assetFolders.every((entry): entry is string => typeof entry === "string")
      ? { assetFolders }
      : {}),
  };
}

/** Trims a browser-documentStore group and supplies the canonical default. */
function normalizeProjectGroup(group: string): string {
  return group.trim() || DEFAULT_LIBRARY_GROUP;
}

function parseJson(value: unknown, fallback: unknown): unknown {
  if (typeof value !== "string") {
    return fallback;
  }
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return fallback;
  }
}

function projectRow(id: string): Record<string, unknown> {
  const row = requireDb().selectObject(
    `SELECT ${PROJECT_COLUMNS}, chart FROM projects WHERE id = ?`,
    [id],
  );
  if (!row) {
    throw new DbError("not_found", "project not found");
  }
  return row;
}

function projectSummary(id: string): DocumentSummary {
  return summary(projectRow(id));
}

function run(sql: string, bind?: readonly unknown[]): void {
  if (bind) {
    requireDb().exec({ sql, bind });
    return;
  }
  requireDb().exec(sql);
}

/** Add one additive column when an older documentStore lacks it. */
function ensureColumn(table: string, name: string, ddl: string): void {
  const count = Number(
    requireDb().selectValue(`SELECT COUNT(*) FROM pragma_table_info('${table}') WHERE name = ?`, [
      name,
    ]),
  );
  if (!count) {
    run(ddl);
  }
}

const PRE_MIGRATION_STAMP =
  /^pre-migration-(?:v-?\d+|\d{4}-\d{2}-\d{2})-(\d+)(?:-[0-9a-f]{8})?\.sqlite$/iu;

/** Extract a comparable millisecond timestamp from a pre-migration copy filename, or null. */
function preMigrationCopyTimestamp(name: string): number | null {
  const match = PRE_MIGRATION_STAMP.exec(name);
  if (!match) {
    return null;
  }
  const raw = match[1];
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return null;
  }
  return raw.length >= 16 ? Math.floor(parsed / 1e6) : parsed;
}

/** Keep the newest pre-migration copies by timestamp/mtime and remove older ones. */
async function prunePreMigrationCopies(
  directory: FileSystemDirectoryHandle,
  keep: number,
): Promise<void> {
  const entries: Array<{ name: string; timestamp: number }> = [];
  for await (const [name, handle] of directory.entries()) {
    if (handle.kind !== "file") {
      continue;
    }
    if (!name.startsWith("pre-migration-") || !name.endsWith(".sqlite")) {
      continue;
    }
    let timestamp = preMigrationCopyTimestamp(name);
    if (timestamp === null) {
      try {
        const file = await (handle as FileSystemFileHandle).getFile();
        timestamp = Number.isFinite(file.lastModified) ? file.lastModified : 0;
      } catch {
        timestamp = 0;
      }
    }
    entries.push({ name, timestamp });
  }
  entries.sort((left, right) => {
    if (left.timestamp !== right.timestamp) {
      return left.timestamp - right.timestamp;
    }
    return left.name < right.name ? -1 : left.name > right.name ? 1 : 0;
  });
  const limit = Math.max(0, keep);
  for (const entry of entries.slice(0, Math.max(0, entries.length - limit))) {
    await directory.removeEntry(entry.name);
  }
}

/**
 * Copy a pre-v2 documentStore to OPFS before any additive migration runs.
 *
 * The copy is a standalone SQLite file outside the database pool, so a failed
 * migration cannot damage the only rollback copy.
 */
async function copyBeforeMigration(version: number): Promise<void> {
  if (version >= LIBRARY_SCHEMA_VERSION) {
    return;
  }
  const hasProjects = Number(
    requireDb().selectValue(
      "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'projects'",
    ),
  );
  if (!hasProjects) {
    return;
  }
  if (!pool) {
    throw new DbError("not_ready", "the browser documentStore is not open");
  }
  const stamp = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
  const versionName = schemaVersionLabel(version);
  const poolName = `/pre-migration-${versionName}-${stamp}.db`;
  const fileName = `pre-migration-${versionName}-${stamp}.sqlite`;
  try {
    run(`VACUUM INTO '${poolName}'`);
    const bytes = pool.exportFile(poolName);
    const root = await navigator.storage.getDirectory();
    const history = await root.getDirectoryHandle("documentStore-history", {
      create: true,
    });
    const directory = await history.getDirectoryHandle("pre-migration", {
      create: true,
    });
    const file = await directory.getFileHandle(fileName, { create: true });
    const writable = await file.createWritable();
    await writable.write(new Uint8Array(bytes).buffer as ArrayBuffer);
    await writable.close();
    await prunePreMigrationCopies(directory, 3);
  } catch (error) {
    throw new DbError("pre_migration_backup_failed", errorMessage(error));
  } finally {
    pool.unlink(poolName);
  }
}

/**
 * Create the current schema and migrate a v0/v1 browser documentStore additively.
 *
 * The application id is the file-level ownership marker; a foreign or newer
 * database is rejected before any table is changed.
 */
async function migrateSchema(): Promise<void> {
  const application = Number(requireDb().selectValue("PRAGMA application_id")) || 0;
  if (application !== 0 && application !== LIBRARY_APPLICATION_ID) {
    throw new DbError(
      "documentStore_not_recognized",
      "the database is not an RPE Redux documentStore",
    );
  }
  const version = Number(requireDb().selectValue("PRAGMA user_version")) || 0;
  if (schemaVersionTooNew(version)) {
    throw new DbError(
      "documentStore_schema_too_new",
      `documentStore schema ${schemaVersionLabel(version)} is newer than supported ${schemaVersionLabel(LIBRARY_SCHEMA_VERSION)}`,
    );
  }
  await copyBeforeMigration(version);
  run("BEGIN IMMEDIATE");
  try {
    run(SCHEMA);
    run(`DROP TABLE IF EXISTS workbench_scripts`);
    const hasStagedAt =
      Number(
        requireDb().selectValue(
          `SELECT COUNT(*) FROM pragma_table_info('assets') WHERE name = 'staged_at'`,
        ),
      ) > 0;
    ensureColumn(
      "assets",
      "staged_at",
      "ALTER TABLE assets ADD COLUMN staged_at TEXT NOT NULL DEFAULT ''",
    );
    ensureColumn(
      "assets",
      "staged_by",
      "ALTER TABLE assets ADD COLUMN staged_by TEXT NOT NULL DEFAULT ''",
    );
    if (!hasStagedAt) {
      run(`
        UPDATE assets SET staged_at = created_at
        WHERE staged_at = ''
          AND hash NOT IN (SELECT hash FROM project_assets)
          AND hash NOT IN (SELECT hash FROM revision_assets)`);
    }
    ensureColumn(
      "revisions",
      "chart_hash",
      "ALTER TABLE revisions ADD COLUMN chart_hash TEXT NOT NULL DEFAULT ''",
    );
    run(`UPDATE projects SET grp = ? WHERE trim(grp) = ''`, [DEFAULT_LIBRARY_GROUP]);
    const hasEventCount =
      Number(
        requireDb().selectValue(
          `SELECT COUNT(*) FROM pragma_table_info('projects') WHERE name = 'event_count'`,
        ),
      ) > 0;
    ensureColumn(
      "projects",
      "event_count",
      "ALTER TABLE projects ADD COLUMN event_count INTEGER NOT NULL DEFAULT 0",
    );
    if (!hasEventCount) {
      for (const row of requireDb().selectObjects(`SELECT id, chart FROM projects`)) {
        const meta = extractMeta(parseJson(row.chart, {}));
        run(`UPDATE projects SET event_count = ? WHERE id = ?`, [meta.eventCount, String(row.id)]);
      }
    }
    ensureColumn(
      "projects",
      "edit_seconds",
      "ALTER TABLE projects ADD COLUMN edit_seconds INTEGER NOT NULL DEFAULT 0",
    );
    ensureColumn(
      "projects",
      "thumbnail",
      "ALTER TABLE projects ADD COLUMN thumbnail TEXT NOT NULL DEFAULT ''",
    );
    // A backup records the charting time it represents; rows written before the
    // column existed read back as zero instead of a guessed value.
    ensureColumn(
      "chart_snapshots",
      "edit_seconds",
      "ALTER TABLE chart_snapshots ADD COLUMN edit_seconds INTEGER NOT NULL DEFAULT 0",
    );
    const hasLegacyMeta =
      Number(
        requireDb().selectValue(
          `SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'library_meta'`,
        ),
      ) > 0;
    if (hasLegacyMeta) {
      const legacyColumns = Number(
        requireDb().selectValue(
          `SELECT COUNT(*) FROM pragma_table_info('library_meta') WHERE name IN ('key', 'value')`,
        ),
      );
      if (legacyColumns === 2) {
        run(`
          INSERT INTO project_meta (key, value)
          SELECT key, value FROM library_meta
          WHERE key IN ('database_id', 'created_at', 'schema_origin')
            AND trim(value) != ''
          ON CONFLICT(key) DO UPDATE SET value = excluded.value
          WHERE trim(project_meta.value) = ''`);
      }
    }
    const now = nowString();
    run(`INSERT OR IGNORE INTO project_meta (key, value) VALUES ('database_id', ?)`, [
      crypto.randomUUID(),
    ]);
    run(`INSERT OR IGNORE INTO project_meta (key, value) VALUES ('created_at', ?)`, [now]);
    run(`INSERT OR IGNORE INTO project_meta (key, value) VALUES ('schema_origin', 'browser')`);
    run(`PRAGMA application_id = ${LIBRARY_APPLICATION_ID}`);
    run(`PRAGMA user_version = ${LIBRARY_SCHEMA_VERSION}`);
    run("COMMIT");
  } catch (error) {
    try {
      run("ROLLBACK");
    } catch {
      /* transaction may already be rolled back */
    }
    throw error;
  }
}

let recoveryError = "";
let operationTail: Promise<unknown> = Promise.resolve();

/** Serialize worker operations on the single SQLite connection. */
function runExclusive<T>(task: () => T | Promise<T>): Promise<T> {
  const next = operationTail.then(task, task);
  operationTail = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

async function init(): Promise<Record<string, unknown>> {
  const initModule = sqlite3InitModule as unknown as (options: {
    locateFile: (path: string) => string;
  }) => Promise<Sqlite3Static>;
  sqlite3 = await initModule({ locateFile: () => sqliteWasmUrl });
  pool = (await sqlite3.installOpfsSAHPoolVfs({
    name: POOL_NAME,
    directory: POOL_DIR,
    initialCapacity: 10,
  })) as unknown as Pool;
  try {
    db = new pool.OpfsSAHPoolDb(DB_PATH) as unknown as Db;
    run("PRAGMA foreign_keys = ON");
    run("PRAGMA synchronous = FULL");
    await migrateSchema();
  } catch (error) {
    // Keep the worker alive in recovery mode: the existing settings restore
    // button can replace a corrupt live database with a .sqlite file.
    try {
      db?.close();
    } catch {
      /* already closed */
    }
    db = null;
    recoveryError = errorMessage(error);
  }
  return {
    sqliteVersion: sqlite3.version.libVersion,
    applicationId: db ? requireDb().selectValue("PRAGMA application_id") : null,
    userVersion: db ? requireDb().selectValue("PRAGMA user_version") : null,
    vfs: db ? requireDb().dbVfsName() : null,
    path: DB_PATH,
    recovery: db === null,
    error: recoveryError,
  };
}

async function list(params: Record<string, unknown>): Promise<Record<string, unknown>> {
  const query = isRecord(params.query) ? params.query : params;
  const rows = requireDb().selectObjects(`SELECT ${PROJECT_COLUMNS} FROM projects`);
  let projects = rows.map(summary);
  const search = typeof query.search === "string" ? query.search.trim().toLowerCase() : "";
  if (search) {
    projects = projects.filter((project) =>
      [project.name, project.charter, project.composer, project.level].some((value) =>
        value.toLowerCase().includes(search),
      ),
    );
  }
  if (typeof query.group === "string" && query.group.trim()) {
    projects = projects.filter((project) => project.group === query.group);
  }
  const sort = typeof query.sort === "string" ? query.sort : "updated";
  const direction = query.direction === "asc" ? 1 : -1;
  const field =
    sort === "name"
      ? (project: DocumentSummary) => project.name
      : sort === "composer"
        ? (project: DocumentSummary) => project.composer
        : sort === "charter"
          ? (project: DocumentSummary) => project.charter
          : sort === "created"
            ? (project: DocumentSummary) => project.createdAt
            : (project: DocumentSummary) => project.updatedAt;
  // The id tie-breaker keeps offset paging stable when the sort field matches.
  projects.sort((left, right) => {
    const byField = field(left).localeCompare(field(right));
    return byField === 0 ? right.id.localeCompare(left.id) : byField * direction;
  });
  const total = projects.length;
  const limit =
    typeof query.limit === "number" && query.limit > 0 ? Math.min(500, query.limit) : 100;
  const offset = typeof query.offset === "number" && query.offset > 0 ? query.offset : 0;
  return { projects: projects.slice(offset, offset + limit), total };
}

function get(params: Record<string, unknown>): Record<string, unknown> {
  const id = stringParam(params, "id");
  const row = projectRow(id);
  return {
    project: {
      ...summary(row),
      chart: parseJson(row.chart, {}),
    },
  };
}

async function create(params: Record<string, unknown>): Promise<Record<string, unknown>> {
  const name = stringParam(params, "name").trim();
  if (!name) {
    throw new DbError("invalid_request", "name must not be blank");
  }
  const group = normalizeProjectGroup(typeof params.group === "string" ? params.group : "");
  const chartJson =
    typeof params.chartJson === "string" ? params.chartJson : JSON.stringify(params.chart ?? {});
  const chart = parseJson(chartJson, null);
  if (chart === null) {
    throw new DbError("invalid_request", "chart must be valid JSON");
  }
  const meta = extractMeta(chart);
  const id = crypto.randomUUID();
  const now = nowString();
  const hash = await sha256Hex(chartJson);
  run(
    `INSERT INTO projects
      (id, name, grp, charter, composer, level, background, thumbnail, song, note_count,
       event_count, chart, size, revision, chart_hash, view_state, asset_folders, created_at,
       updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, '{}', '[]', ?, ?)`,
    [
      id,
      name,
      group,
      meta.charter,
      meta.composer,
      meta.level,
      meta.background,
      "",
      meta.song,
      meta.noteCount,
      meta.eventCount,
      chartJson,
      chartJson.length,
      hash,
      now,
      now,
    ],
  );
  return { document: projectSummary(id) };
}

async function update(params: Record<string, unknown>): Promise<Record<string, unknown>> {
  const id = stringParam(params, "id");
  const patch = isRecord(params.patch) ? params.patch : {};
  projectRow(id);
  const sets: string[] = [];
  const bind: unknown[] = [];
  if (typeof patch.name === "string") {
    const name = patch.name.trim();
    if (!name) {
      throw new DbError("invalid_request", "name must not be blank");
    }
    sets.push("name = ?");
    bind.push(name);
  }
  if (typeof patch.group === "string") {
    sets.push("grp = ?");
    bind.push(normalizeProjectGroup(patch.group));
  }
  if (patch.chart !== undefined) {
    const chartJson = JSON.stringify(patch.chart);
    const meta = extractMeta(patch.chart);
    sets.push(
      "chart = ?",
      "size = ?",
      "charter = ?",
      "composer = ?",
      "level = ?",
      "background = ?",
      "song = ?",
      "note_count = ?",
      "event_count = ?",
      "chart_hash = ?",
      "revision = revision + 1",
    );
    bind.push(
      chartJson,
      chartJson.length,
      meta.charter,
      meta.composer,
      meta.level,
      meta.background,
      meta.song,
      meta.noteCount,
      meta.eventCount,
      await sha256Hex(chartJson),
    );
  }
  if (sets.length === 0) {
    throw new DbError("invalid_request", "no fields to update");
  }
  sets.push("updated_at = ?");
  bind.push(nowString(), id);
  run(`UPDATE projects SET ${sets.join(", ")} WHERE id = ?`, bind);
  return { document: projectSummary(id) };
}

function remove(params: Record<string, unknown>): Record<string, unknown> {
  const id = stringParam(params, "id");
  projectRow(id);
  run("DELETE FROM projects WHERE id = ?", [id]);
  return { deleted: true };
}

function duplicate(params: Record<string, unknown>): Record<string, unknown> {
  const id = stringParam(params, "id");
  const name = stringParam(params, "name").trim();
  if (!name) {
    throw new DbError("invalid_request", "name must not be blank");
  }
  projectRow(id);
  const target = crypto.randomUUID();
  const now = nowString();
  run(
    `INSERT INTO projects
      (id, name, grp, charter, composer, level, background, thumbnail, song, note_count,
       event_count, chart, size, revision, chart_hash, view_state, asset_folders, created_at,
       updated_at)
      SELECT ?, ?, grp, charter, composer, level, background, thumbnail, song, note_count,
             event_count, chart, size, 1, chart_hash, view_state, asset_folders, ?, ?
        FROM projects WHERE id = ?`,
    [target, name, now, now, id],
  );
  run(
    `INSERT INTO project_assets (project_id, name, hash, updated_at)
      SELECT ?, name, hash, ? FROM project_assets WHERE project_id = ?`,
    [target, now, id],
  );
  return { document: projectSummary(target) };
}

function assets(params: Record<string, unknown>): Record<string, unknown> {
  const id = stringParam(params, "id");
  const rows = requireDb().selectObjects(
    `SELECT pa.name, a.hash, a.size
       FROM project_assets pa
       JOIN assets a ON a.hash = pa.hash
      WHERE pa.project_id = ?
      ORDER BY pa.name`,
    [id],
  );
  const manifest: DocumentAssetSummary[] = rows.map((row) => ({
    name: String(row.name),
    hash: String(row.hash),
    size: Number(row.size),
  }));
  return { assets: manifest };
}

// ------------------------------------------------------ application packages
// Web-only storage for skins, themes, and Extensions. They share the browser
// SQLite file so exports carry them; the desktop host keeps the same packages in
// external app-data folders instead of these tables.

/** Read a package kind, which is a short stable namespace such as `skin`. */
function packageKind(params: Record<string, unknown>): string {
  const kind = stringParam(params, "kind");
  if (!/^[a-z][a-z0-9_-]{0,31}$/.test(kind)) {
    throw new DbError("invalid_request", "invalid package kind");
  }
  return kind;
}

/** Read a package id, which is a non-empty opaque key. */
function packageId(params: Record<string, unknown>): string {
  const id = stringParam(params, "id").trim();
  if (!id || id.length > 200) {
    throw new DbError("invalid_request", "invalid package id");
  }
  return id;
}

/** Reject relative paths that could escape a package root. */
function packageFileName(value: unknown): string {
  if (
    typeof value !== "string" ||
    !value ||
    value.startsWith("/") ||
    value.includes("\\") ||
    value.includes("\0") ||
    value.split("/").some((part) => !part || part === "." || part === "..")
  ) {
    throw new DbError("invalid_request", "invalid package file name");
  }
  return value;
}

/** Decode one file entry and reject empty or ambiguous names. */
function packageFiles(value: unknown): Array<{ name: string; bytes: Uint8Array }> {
  if (!Array.isArray(value) || value.length === 0) {
    throw new DbError("invalid_request", "package requires files");
  }
  const names = new Set<string>();
  return value.map((entry) => {
    if (!isRecord(entry)) {
      throw new DbError("invalid_request", "package file must be an object");
    }
    const name = packageFileName(entry.name);
    if (names.has(name)) {
      throw new DbError("invalid_request", `duplicate package file: ${name}`);
    }
    names.add(name);
    const bytes =
      entry.bytes instanceof Uint8Array
        ? entry.bytes
        : entry.bytes instanceof ArrayBuffer
          ? new Uint8Array(entry.bytes)
          : null;
    if (!bytes) {
      throw new DbError("invalid_request", `package file has no bytes: ${name}`);
    }
    return { name, bytes };
  });
}

/** List installed packages of one kind. */
function packageList(params: Record<string, unknown>): Record<string, unknown> {
  const kind = packageKind(params);
  const rows = requireDb().selectObjects(
    `SELECT id, name, fingerprint, created_at, updated_at
       FROM app_packages
      WHERE kind = ?
      ORDER BY created_at, rowid`,
    [kind],
  );
  return {
    packages: rows.map((row) => ({
      id: String(row.id),
      name: String(row.name ?? ""),
      fingerprint: String(row.fingerprint ?? ""),
      createdAt: String(row.created_at ?? ""),
      updatedAt: String(row.updated_at ?? ""),
    })),
  };
}

/** Read one package and all of its file bytes. */
function packageRead(params: Record<string, unknown>): Record<string, unknown> {
  const kind = packageKind(params);
  const id = packageId(params);
  const row = requireDb().selectObject(
    `SELECT id, name, fingerprint, created_at, updated_at FROM app_packages WHERE kind = ? AND id = ?`,
    [kind, id],
  );
  if (!row) {
    throw new DbError("not_found", "package not found");
  }
  const files = requireDb().selectObjects(
    `SELECT name, bytes FROM app_package_files WHERE kind = ? AND id = ? ORDER BY name`,
    [kind, id],
  );
  return {
    package: {
      id: String(row.id),
      name: String(row.name ?? ""),
      fingerprint: String(row.fingerprint ?? ""),
      createdAt: String(row.created_at ?? ""),
      updatedAt: String(row.updated_at ?? ""),
      files: files.map((file) => ({
        name: String(file.name),
        bytes: file.bytes,
      })),
    },
  };
}

/** Replace one package and its file set in a single transaction. */
function packageInstall(params: Record<string, unknown>): Record<string, unknown> {
  const kind = packageKind(params);
  const id = packageId(params);
  const name = stringParam(params, "name");
  const fingerprint = stringParam(params, "fingerprint");
  const files = packageFiles(params.files);
  const now = nowString();
  run("BEGIN IMMEDIATE");
  try {
    run(
      `INSERT INTO app_packages (kind, id, name, fingerprint, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(kind, id) DO UPDATE SET
         name = excluded.name,
         fingerprint = excluded.fingerprint,
         updated_at = excluded.updated_at`,
      [kind, id, name, fingerprint, now, now],
    );
    run(`DELETE FROM app_package_files WHERE kind = ? AND id = ?`, [kind, id]);
    for (const file of files) {
      run(`INSERT INTO app_package_files (kind, id, name, bytes) VALUES (?, ?, ?, ?)`, [
        kind,
        id,
        file.name,
        file.bytes,
      ]);
    }
    run("COMMIT");
  } catch (error) {
    run("ROLLBACK");
    throw error;
  }
  return { ok: true, id };
}

/** Delete one package and every file it owns. */
function packageRemove(params: Record<string, unknown>): Record<string, unknown> {
  const kind = packageKind(params);
  const id = packageId(params);
  const row = requireDb().selectObject(`SELECT id FROM app_packages WHERE kind = ? AND id = ?`, [
    kind,
    id,
  ]);
  run("BEGIN IMMEDIATE");
  try {
    run(`DELETE FROM app_package_files WHERE kind = ? AND id = ?`, [kind, id]);
    run(`DELETE FROM app_packages WHERE kind = ? AND id = ?`, [kind, id]);
    run("COMMIT");
  } catch (error) {
    run("ROLLBACK");
    throw error;
  }
  return { removed: Boolean(row) };
}

async function stageAsset(params: Record<string, unknown>): Promise<Record<string, unknown>> {
  const id = stringParam(params, "id");
  const name = cleanAssetName(params.name);
  const bytes = bytesParam(params, "bytes");
  if (!bytes.byteLength) {
    throw new DbError("invalid_request", "asset must not be empty");
  }
  projectRow(id);
  const hash = await sha256HexBytes(bytes);
  const now = nowString();
  run(
    `INSERT OR IGNORE INTO assets (hash, size, bytes, created_at, staged_at, staged_by)
      VALUES (?, ?, ?, ?, ?, ?)`,
    [hash, bytes.byteLength, bytes, now, now, id],
  );
  run(`UPDATE assets SET staged_at = ?, staged_by = ? WHERE hash = ?`, [now, id, hash]);
  return { asset: { name, hash, size: bytes.byteLength }, staged: true };
}

function asset(params: Record<string, unknown>): Uint8Array {
  const id = stringParam(params, "id");
  const name = cleanAssetName(params.name);
  const row = requireDb().selectObject(
    `SELECT a.bytes
       FROM project_assets pa
       JOIN assets a ON a.hash = pa.hash
      WHERE pa.project_id = ? AND pa.name = ?`,
    [id, name],
  );
  if (!row || !(row.bytes instanceof Uint8Array)) {
    throw new DbError("not_found", "asset not found");
  }
  return row.bytes;
}

async function commit(params: Record<string, unknown>): Promise<Record<string, unknown>> {
  const id = stringParam(params, "id");
  const input = params.input as DocumentCommitInput | undefined;
  if (!input || typeof input.chartJson !== "string") {
    throw new DbError("invalid_request", "commit requires chartJson");
  }
  const current = projectRow(id);
  const currentRevision = Number(current.revision ?? 1);
  if (input.baseRevision !== undefined && input.baseRevision !== currentRevision) {
    throw new DbError("revision_conflict", "the project revision changed");
  }
  const chart = parseJson(input.chartJson, null);
  if (chart === null) {
    throw new DbError("invalid_request", "chart must be valid JSON");
  }
  const meta = extractMeta(chart);
  const hash = await sha256Hex(input.chartJson);
  const nextName =
    typeof input.name === "string" && input.name.trim() ? input.name.trim() : String(current.name);
  const nextView = input.viewState ? JSON.stringify(input.viewState) : String(current.view_state);
  const nextFolders = input.assetFolders
    ? JSON.stringify(input.assetFolders)
    : String(current.asset_folders);
  const nextBackground =
    meta.background ||
    (input.assets ? chartBackground(meta, input.assets) : String(current.background ?? ""));
  const nextThumbnail = input.assets
    ? input.assets.some((asset) => asset.name === DOCUMENT_THUMBNAIL_ASSET)
      ? DOCUMENT_THUMBNAIL_ASSET
      : ""
    : String(current.thumbnail ?? "");
  const nextSong =
    meta.song || (input.assets ? chartSong(meta, input.assets) : String(current.song ?? ""));
  const editSeconds = Math.max(0, Math.floor(Number(input.editSeconds ?? 0)));

  if (input.assets) {
    const currentManifest = assets({ id }) as { assets: DocumentAssetSummary[] };
    const changed =
      currentManifest.assets.length !== input.assets.length ||
      input.assets.some(
        (entry) =>
          !currentManifest.assets.some(
            (currentEntry) => currentEntry.name === entry.name && currentEntry.hash === entry.hash,
          ),
      );
    if (
      !changed &&
      input.chartJson === String(current.chart) &&
      nextName === String(current.name) &&
      nextThumbnail === String(current.thumbnail ?? "") &&
      nextView === String(current.view_state) &&
      nextFolders === String(current.asset_folders)
    ) {
      if (editSeconds > 0) {
        run(`UPDATE projects SET edit_seconds = edit_seconds + ? WHERE id = ?`, [editSeconds, id]);
      }
      return { document: projectSummary(id) };
    }
  }

  run("BEGIN IMMEDIATE");
  try {
    if (input.assets) {
      run("DELETE FROM project_assets WHERE project_id = ?", [id]);
      for (const entry of input.assets) {
        const name = cleanAssetName(entry.name);
        const exists = requireDb().selectValue("SELECT COUNT(*) FROM assets WHERE hash = ?", [
          entry.hash,
        ]);
        if (!exists) {
          throw new DbError("invalid_request", `asset ${name} references an unknown blob`);
        }
        run(
          `INSERT INTO project_assets (project_id, name, hash, updated_at)
           VALUES (?, ?, ?, ?)`,
          [id, name, entry.hash, nowString()],
        );
      }
    }
    run(
      `UPDATE projects
          SET name = ?, chart = ?, size = ?, charter = ?, composer = ?, level = ?,
              background = ?, thumbnail = ?, song = ?, note_count = ?, event_count = ?,
              edit_seconds = edit_seconds + ?, chart_hash = ?, revision = ?,
              view_state = ?, asset_folders = ?, updated_at = ?
        WHERE id = ?`,
      [
        nextName,
        input.chartJson,
        input.chartJson.length,
        meta.charter,
        meta.composer,
        meta.level,
        nextBackground,
        nextThumbnail,
        nextSong,
        meta.noteCount,
        meta.eventCount,
        editSeconds,
        hash,
        currentRevision + 1,
        nextView,
        nextFolders,
        nowString(),
        id,
      ],
    );
    if (input.snapshot) {
      const revisionId = crypto.randomUUID();
      const label = input.label?.trim() || "revision";
      run(
        `INSERT INTO revisions (id, project_id, label, chart, size, chart_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [revisionId, id, label, input.chartJson, input.chartJson.length, hash, nowString()],
      );
      if (input.assets) {
        for (const entry of input.assets) {
          run(`INSERT INTO revision_assets (revision_id, name, hash) VALUES (?, ?, ?)`, [
            revisionId,
            cleanAssetName(entry.name),
            entry.hash,
          ]);
        }
      }
    }
    run("COMMIT");
  } catch (error) {
    try {
      run("ROLLBACK");
    } catch {
      /* the transaction may already be gone */
    }
    throw error;
  }
  return { document: projectSummary(id) };
}

/** Snapshot reasons the service accepts; anything else is an automatic backup. */
const SNAPSHOT_REASONS = new Set(["auto", "restore", "manual"]);

/** Snapshot summary columns, matching the Go service's projection. */
const SNAPSHOT_COLUMNS = `id, project_id, COALESCE(parent_id, '') AS parent_id, reason, label,
  created_at, size, note_count, event_count, edit_seconds`;

/** A project's charting time, for a node that records the work it replaces. */
function projectEditSeconds(projectId: string): number {
  return Number(
    requireDb().selectValue(`SELECT edit_seconds FROM projects WHERE id = ?`, [projectId]) ?? 0,
  );
}

/** Rows a project head points at, or an empty string when it has none. */
function snapshotHead(projectId: string): string {
  const row = requireDb().selectObject(
    `SELECT COALESCE(snapshot_id, '') AS snapshot_id
       FROM chart_snapshot_heads WHERE project_id = ?`,
    [projectId],
  );
  return row ? String(row.snapshot_id ?? "") : "";
}

/** One snapshot summary row in the shared camelCase shape. */
function snapshotSummary(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    parentId: String(row.parent_id ?? ""),
    reason: String(row.reason ?? "auto"),
    label: String(row.label ?? ""),
    createdAt: String(row.created_at ?? ""),
    size: Number(row.size ?? 0),
    noteCount: Number(row.note_count ?? 0),
    eventCount: Number(row.event_count ?? 0),
    editSeconds: Number(row.edit_seconds ?? 0),
  };
}

/** Keep only the newest nodes of one project. */
function pruneSnapshots(projectId: string, retain: number): void {
  if (retain <= 0) {
    return;
  }
  run(
    `DELETE FROM chart_snapshots
      WHERE project_id = ?1
        AND id NOT IN (
          SELECT id FROM chart_snapshots
           WHERE project_id = ?1
           ORDER BY created_at DESC, rowid DESC
           LIMIT ?2
        )`,
    [projectId, retain],
  );
}

/** List a project's snapshot tree, newest first, with its head. */
function snapshots(params: Record<string, unknown>): Record<string, unknown> {
  const id = stringParam(params, "id");
  const limit =
    typeof params.limit === "number" && params.limit > 0 ? Math.min(500, params.limit) : 100;
  projectRow(id);
  const rows = requireDb().selectObjects(
    `SELECT ${SNAPSHOT_COLUMNS} FROM chart_snapshots
      WHERE project_id = ?
      ORDER BY created_at DESC, rowid DESC
      LIMIT ?`,
    [id, limit],
  );
  return {
    snapshots: rows.map(snapshotSummary),
    headId: snapshotHead(id),
  };
}

/** Read one snapshot with its chart payload. */
function snapshot(params: Record<string, unknown>): Record<string, unknown> {
  const id = stringParam(params, "id");
  const row = requireDb().selectObject(
    `SELECT ${SNAPSHOT_COLUMNS}, chart FROM chart_snapshots WHERE id = ?`,
    [id],
  );
  if (!row) {
    throw new DbError("not_found", "snapshot not found");
  }
  return {
    snapshot: { ...snapshotSummary(row), chart: parseJson(row.chart, {}) },
  };
}

/** Append one node, optionally advancing the head, and prune the project. */
async function createSnapshot(params: Record<string, unknown>): Promise<Record<string, unknown>> {
  const id = stringParam(params, "id");
  const chartJson = stringParam(params, "chartJson");
  const chart = parseJson(chartJson, null);
  if (!isRecord(chart)) {
    throw new DbError("invalid_request", "chart must be a JSON object");
  }
  const hash = await sha256Hex(chartJson);
  const meta = extractMeta(chart);
  // Verifies the project exists and yields the manifest copied onto the node.
  projectRow(id);
  const reason =
    typeof params.reason === "string" && SNAPSHOT_REASONS.has(params.reason)
      ? params.reason
      : "auto";
  const parent = typeof params.parentId === "string" ? params.parentId.trim() : "";
  const snapshotId = crypto.randomUUID();
  const now = nowString();
  const advanceHead = params.advanceHead === true;
  const retain =
    typeof params.retain === "number" && params.retain > 0 ? Math.trunc(params.retain) : 0;
  // An omitted parent continues the project head, which is the branch the
  // editor is working on.
  const parentId = parent || snapshotHead(id);
  if (parentId) {
    const owner = requireDb().selectObject(`SELECT project_id FROM chart_snapshots WHERE id = ?`, [
      parentId,
    ]);
    if (!owner) {
      throw new DbError("not_found", "snapshot parent not found");
    }
    if (String(owner.project_id) !== id) {
      throw new DbError("invalid_request", "snapshot parent belongs to another project");
    }
  }

  // An automatic backup of the head's own content adds nothing and would push
  // real history out of the retention window, so it returns that node instead of
  // appending a copy. A manual capture always stores what the user was seeing.
  if (reason === "auto" && parentId && parentId === snapshotHead(id)) {
    const existing = requireDb().selectObject(
      `SELECT chart_hash FROM chart_snapshots WHERE id = ?`,
      [parentId],
    );
    if (existing && String(existing.chart_hash) === hash) {
      const currentManifest = (assets({ id }) as { assets: DocumentAssetSummary[] }).assets;
      const recorded = requireDb().selectObjects(
        `SELECT name, hash FROM chart_snapshot_assets WHERE snapshot_id = ? ORDER BY name`,
        [parentId],
      );
      const same =
        currentManifest.length === recorded.length &&
        currentManifest.every((entry) =>
          recorded.some(
            (row) => String(row.name) === entry.name && String(row.hash) === entry.hash,
          ),
        );
      if (same) {
        return snapshot({ id: parentId });
      }
    }
  }

  run("BEGIN IMMEDIATE");
  try {
    run(
      `INSERT INTO chart_snapshots
          (id, project_id, parent_id, reason, label, chart, size, chart_hash,
           note_count, event_count, edit_seconds, created_at)
       VALUES (?, ?, NULLIF(?, ''), ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        snapshotId,
        id,
        parentId,
        reason,
        typeof params.label === "string" ? params.label.trim() : "",
        chartJson,
        chartJson.length,
        hash,
        meta.noteCount,
        meta.eventCount,
        Math.max(0, Math.floor(Number(params.editSeconds ?? 0))),
        now,
      ],
    );
    const manifest = assets({ id }) as { assets: DocumentAssetSummary[] };
    for (const entry of manifest.assets) {
      run(`INSERT INTO chart_snapshot_assets (snapshot_id, name, hash) VALUES (?, ?, ?)`, [
        snapshotId,
        cleanAssetName(entry.name),
        entry.hash,
      ]);
    }
    if (advanceHead) {
      run(
        `INSERT INTO chart_snapshot_heads (project_id, snapshot_id, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(project_id) DO UPDATE SET
           snapshot_id = excluded.snapshot_id, updated_at = excluded.updated_at`,
        [id, snapshotId, now],
      );
    }
    pruneSnapshots(id, retain);
    run("COMMIT");
  } catch (error) {
    try {
      run("ROLLBACK");
    } catch {
      /* the transaction may already be gone */
    }
    throw error;
  }
  return {
    snapshot: {
      id: snapshotId,
      projectId: id,
      parentId,
      reason,
      label: typeof params.label === "string" ? params.label.trim() : "",
      createdAt: now,
      size: chartJson.length,
      noteCount: meta.noteCount,
      eventCount: meta.eventCount,
    },
  };
}

/** Remove one node; children keep their rows and lose the parent link. */
function removeSnapshot(params: Record<string, unknown>): Record<string, unknown> {
  const id = stringParam(params, "id");
  const exists = requireDb().selectValue(`SELECT COUNT(*) FROM chart_snapshots WHERE id = ?`, [id]);
  if (!exists) {
    throw new DbError("not_found", "snapshot not found");
  }
  run(`DELETE FROM chart_snapshots WHERE id = ?`, [id]);
  return { deleted: true };
}

/** Apply one node as the project chart, recording the chart it replaces. */
async function restoreSnapshot(params: Record<string, unknown>): Promise<Record<string, unknown>> {
  const snapshotId = stringParam(params, "id");
  const target = requireDb().selectObject(
    `SELECT ${SNAPSHOT_COLUMNS}, chart FROM chart_snapshots WHERE id = ?`,
    [snapshotId],
  );
  if (!target) {
    throw new DbError("not_found", "snapshot not found");
  }
  const projectId = String(target.project_id);
  const current = projectRow(projectId);
  const restoredJson = String(target.chart);
  const hash = await sha256Hex(restoredJson);
  const meta = extractMeta(parseJson(restoredJson, {}));
  const now = nowString();

  run("BEGIN IMMEDIATE");
  try {
    const currentChart = String(current.chart);
    if ((await sha256Hex(currentChart)) !== hash) {
      const preId = crypto.randomUUID();
      const preMeta = extractMeta(parseJson(currentChart, {}));
      run(
        `INSERT INTO chart_snapshots
            (id, project_id, parent_id, reason, label, chart, size, chart_hash,
             note_count, event_count, edit_seconds, created_at)
         VALUES (?, ?, NULLIF(?, ''), 'restore', '', ?, ?, ?, ?, ?, ?, ?)`,
        [
          preId,
          projectId,
          snapshotHead(projectId),
          currentChart,
          currentChart.length,
          await sha256Hex(currentChart),
          preMeta.noteCount,
          preMeta.eventCount,
          Number(projectEditSeconds(projectId)),
          now,
        ],
      );
      const manifest = assets({ id: projectId }) as {
        assets: DocumentAssetSummary[];
      };
      for (const entry of manifest.assets) {
        run(`INSERT INTO chart_snapshot_assets (snapshot_id, name, hash) VALUES (?, ?, ?)`, [
          preId,
          entry.name,
          entry.hash,
        ]);
      }
    }
    run(
      `UPDATE projects
          SET chart = ?, size = ?, chart_hash = ?, revision = ?,
              charter = ?, composer = ?, level = ?,
              note_count = ?, event_count = ?, updated_at = ?
        WHERE id = ?`,
      [
        restoredJson,
        restoredJson.length,
        hash,
        Number(current.revision ?? 1) + 1,
        meta.charter,
        meta.composer,
        meta.level,
        meta.noteCount,
        meta.eventCount,
        now,
        projectId,
      ],
    );
    // The restored chart's assets become the manifest; names the snapshot never
    // recorded belong to the chart being replaced.
    run(`DELETE FROM project_assets WHERE project_id = ?`, [projectId]);
    const snapshotAssets = requireDb().selectObjects(
      `SELECT name, hash FROM chart_snapshot_assets WHERE snapshot_id = ? ORDER BY name`,
      [snapshotId],
    );
    for (const entry of snapshotAssets) {
      run(`INSERT INTO project_assets (project_id, name, hash, updated_at) VALUES (?, ?, ?, ?)`, [
        projectId,
        String(entry.name),
        String(entry.hash),
        now,
      ]);
    }
    // A restore forks: the next backup continues from the node just applied,
    // and restoring the recorded node returns to the branch that was left.
    run(
      `INSERT INTO chart_snapshot_heads (project_id, snapshot_id, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(project_id) DO UPDATE SET
         snapshot_id = excluded.snapshot_id, updated_at = excluded.updated_at`,
      [projectId, snapshotId, now],
    );
    run("COMMIT");
  } catch (error) {
    try {
      run("ROLLBACK");
    } catch {
      /* the transaction may already be gone */
    }
    throw error;
  }
  return {
    snapshot: snapshotSummary(target),
    document: projectSummary(projectId),
  };
}

interface WorkerRevisionSnapshot {
  projectId: string;
  expiresAt: number;
  revisions: DocumentRevisionSummary[];
}

const revisionSnapshots = new Map<string, WorkerRevisionSnapshot>();
const REVISION_SNAPSHOT_TTL_MS = 5 * 60_000;
const MAX_REVISION_SNAPSHOTS = 32;

/** Drop expired revision snapshots before a page or a new token. */
function pruneRevisionSnapshots(now = Date.now()): void {
  for (const [token, snapshot] of revisionSnapshots) {
    if (now > snapshot.expiresAt) {
      revisionSnapshots.delete(token);
    }
  }
  while (revisionSnapshots.size >= MAX_REVISION_SNAPSHOTS) {
    const oldest = revisionSnapshots.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    revisionSnapshots.delete(oldest);
  }
}

/** Materialize one ordered revision list for a consistent token. */
function revisionSnapshotRows(projectId: string): DocumentRevisionSummary[] {
  return requireDb()
    .selectObjects(
      `SELECT id, project_id, label, size, created_at
         FROM revisions
        WHERE project_id = ?
        ORDER BY created_at DESC, rowid DESC`,
      [projectId],
    )
    .map((row) => ({
      id: String(row.id),
      projectId: String(row.project_id),
      label: String(row.label ?? ""),
      createdAt: String(row.created_at ?? ""),
      size: Number(row.size ?? 0),
    }));
}

function revisions(params: Record<string, unknown>): Record<string, unknown> {
  const id = stringParam(params, "id");
  const limit =
    typeof params.limit === "number" && params.limit > 0 ? Math.min(200, params.limit) : 50;
  const offset = typeof params.offset === "number" && params.offset > 0 ? params.offset : 0;
  const requestedToken =
    typeof params.snapshotToken === "string" && params.snapshotToken ? params.snapshotToken : "";
  pruneRevisionSnapshots();
  let token = requestedToken;
  let all: DocumentRevisionSummary[];
  if (token) {
    const snapshot = revisionSnapshots.get(token);
    if (!snapshot || snapshot.projectId !== id || Date.now() > snapshot.expiresAt) {
      throw new DbError("snapshot_expired", "the revision snapshot expired; reload the list");
    }
    all = snapshot.revisions;
  } else {
    all = revisionSnapshotRows(id);
    if (all.length > 10_000) {
      throw new DbError(
        "snapshot_too_large",
        "the project has too many revisions for one snapshot",
      );
    }
    token = crypto.randomUUID();
    revisionSnapshots.set(token, {
      projectId: id,
      expiresAt: Date.now() + REVISION_SNAPSHOT_TTL_MS,
      revisions: all,
    });
  }
  const result = all.slice(offset, offset + limit);
  return { revisions: result, total: all.length, snapshotToken: token };
}

async function createRevision(params: Record<string, unknown>): Promise<Record<string, unknown>> {
  const id = stringParam(params, "id");
  const label = typeof params.label === "string" ? params.label : "";
  const chart = params.chart ?? {};
  const chartJson = JSON.stringify(chart);
  const chartHash = await sha256Hex(chartJson);
  const revisionId = crypto.randomUUID();
  const now = nowString();
  projectRow(id);
  run(
    `INSERT INTO revisions (id, project_id, label, chart, size, chart_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [revisionId, id, label, chartJson, chartJson.length, chartHash, now],
  );
  const manifest = assets({ id }) as { assets: DocumentAssetSummary[] };
  for (const entry of manifest.assets) {
    run(`INSERT INTO revision_assets (revision_id, name, hash) VALUES (?, ?, ?)`, [
      revisionId,
      entry.name,
      entry.hash,
    ]);
  }
  return {
    revision: {
      id: revisionId,
      projectId: id,
      label,
      createdAt: now,
      size: chartJson.length,
      chart,
    },
  };
}

function revision(params: Record<string, unknown>): Record<string, unknown> {
  const id = stringParam(params, "id");
  const row = requireDb().selectObject(
    `SELECT id, project_id, label, size, created_at, chart FROM revisions WHERE id = ?`,
    [id],
  );
  if (!row) {
    throw new DbError("not_found", "revision not found");
  }
  const result: DocumentRevision = {
    id: String(row.id),
    projectId: String(row.project_id),
    label: String(row.label ?? ""),
    createdAt: String(row.created_at ?? ""),
    size: Number(row.size ?? 0),
    chart: parseJson(row.chart, {}),
  };
  return { revision: result };
}

function removeRevision(params: Record<string, unknown>): Record<string, unknown> {
  const id = stringParam(params, "id");
  const exists = requireDb().selectValue("SELECT COUNT(*) FROM revisions WHERE id = ?", [id]);
  if (!exists) {
    throw new DbError("not_found", "revision not found");
  }
  run("DELETE FROM revisions WHERE id = ?", [id]);
  return { deleted: true };
}

function preferences(): Record<string, unknown> {
  const row = requireDb().selectObject("SELECT data FROM preferences WHERE id = 1");
  return { values: row ? parseJson(row.data, {}) : {} };
}

async function savePreferences(params: Record<string, unknown>): Promise<Record<string, unknown>> {
  const values = isRecord(params.values) ? params.values : {};
  run(
    `INSERT INTO preferences (id, data, updated_at) VALUES (1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
    [JSON.stringify(values), nowString()],
  );
  return { values };
}

function checkpoint(): Record<string, unknown> {
  return { ok: true };
}

function stats(): Record<string, unknown> {
  return {
    integrity: requireDb().selectValue("PRAGMA integrity_check"),
    applicationId: requireDb().selectValue("PRAGMA application_id"),
    userVersion: requireDb().selectValue("PRAGMA user_version"),
    projects: requireDb().selectValue("SELECT COUNT(*) FROM projects"),
    revisions: requireDb().selectValue("SELECT COUNT(*) FROM revisions"),
    assets: requireDb().selectValue("SELECT COUNT(*) FROM assets"),
    pageCount: requireDb().selectValue("PRAGMA page_count"),
    pageSize: requireDb().selectValue("PRAGMA page_size"),
    vfs: requireDb().dbVfsName(),
    path: DB_PATH,
  };
}

function exportDb(): Uint8Array {
  if (!pool) {
    throw new DbError("not_ready", "the browser documentStore is not open");
  }
  const backup = `/backup-${Date.now()}.db`;
  run(`VACUUM INTO '${backup}'`);
  const bytes = pool.exportFile(backup);
  pool.unlink(backup);
  return bytes.slice();
}

async function importDb(params: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (!pool) {
    throw new DbError("not_ready", "the browser documentStore is not open");
  }
  const bytes = bytesParam(params, "bytes");
  const backupName = `/restore-${Date.now()}.db`;
  let previous: Uint8Array | null = null;
  if (db) {
    run(`VACUUM INTO '${backupName}'`);
    previous = pool.exportFile(backupName);
    db.close();
    db = null;
  }
  try {
    pool.importDb(DB_PATH, bytes);
    db = new pool.OpfsSAHPoolDb(DB_PATH) as unknown as Db;
    run("PRAGMA foreign_keys = ON");
    run("PRAGMA synchronous = FULL");
    if (requireDb().selectValue("PRAGMA integrity_check") !== "ok") {
      throw new DbError("invalid_backup", "backup failed the SQLite integrity check");
    }
    const hasProjects = requireDb().selectValue(
      "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'projects'",
    );
    if (!hasProjects) {
      throw new DbError("invalid_backup", "backup is not an RPE Redux documentStore");
    }
    await migrateSchema();
    recoveryError = "";
  } catch (error) {
    if (db) {
      db.close();
      db = null;
    }
    if (previous) {
      try {
        pool.importDb(DB_PATH, previous);
        db = new pool.OpfsSAHPoolDb(DB_PATH) as unknown as Db;
        run("PRAGMA foreign_keys = ON");
        run("PRAGMA synchronous = FULL");
        recoveryError = "";
      } catch {
        db = null;
      }
    }
    if (db === null) {
      recoveryError = errorMessage(error);
    }
    pool.unlink(backupName);
    throw error;
  }
  pool.unlink(backupName);
  return { ok: true };
}

function stringParam(params: Record<string, unknown>, key: string): string {
  const value = params[key];
  if (typeof value !== "string") {
    throw new DbError("invalid_request", `${key} must be a string`);
  }
  return value;
}

function bytesParam(params: Record<string, unknown>, key: string): Uint8Array {
  const value = params[key];
  if (value instanceof Uint8Array) {
    return value;
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }
  throw new DbError("invalid_request", `${key} must be bytes`);
}

/** Dispatch one worker RPC through a closed method vocabulary. */
async function dispatchRequest(
  method: string,
  params: Record<string, unknown>,
): Promise<Record<string, unknown> | Uint8Array> {
  switch (method) {
    case "init":
      return init();
    case "list":
      return list(params);
    case "get":
      return get(params);
    case "create":
      return create(params);
    case "update":
      return update(params);
    case "remove":
      return remove(params);
    case "duplicate":
      return duplicate(params);
    case "assets":
      return assets(params);
    case "stageAsset":
      return stageAsset(params);
    case "asset":
      return asset(params);
    case "packageList":
      return packageList(params);
    case "packageRead":
      return packageRead(params);
    case "packageInstall":
      return packageInstall(params);
    case "packageRemove":
      return packageRemove(params);
    case "commit":
      return commit(params);
    case "revisions":
      return revisions(params);
    case "createRevision":
      return createRevision(params);
    case "revision":
      return revision(params);
    case "removeRevision":
      return removeRevision(params);
    case "snapshots":
      return snapshots(params);
    case "createSnapshot":
      return createSnapshot(params);
    case "snapshot":
      return snapshot(params);
    case "removeSnapshot":
      return removeSnapshot(params);
    case "restoreSnapshot":
      return restoreSnapshot(params);
    case "preferences":
      return preferences();
    case "savePreferences":
      return savePreferences(params);
    case "checkpoint":
      return checkpoint();
    case "stats":
      return stats();
    case "export":
      return exportDb();
    case "import":
      return importDb(params);
    default:
      throw new DbError("unsupported", `unknown method: ${method}`);
  }
}

scope.onmessage = async (event: MessageEvent<Request>) => {
  const request = event.data;
  const requestId = typeof request?.id === "number" ? request.id : -1;
  try {
    const method = typeof request?.method === "string" ? request.method : "";
    const params = isRecord(request?.params) ? request.params : {};
    const result = await runExclusive(() => dispatchRequest(method, params));
    if (method === "asset") {
      const bytes = result as Uint8Array;
      const buffer = new Uint8Array(bytes).buffer as ArrayBuffer;
      scope.postMessage({ id: requestId, ok: true, bytes: buffer }, [buffer]);
      return;
    }
    if (method === "export") {
      const bytes = result as Uint8Array;
      const buffer = new Uint8Array(bytes).buffer as ArrayBuffer;
      scope.postMessage(
        {
          id: requestId,
          ok: true,
          result: { size: bytes.byteLength },
          bytes: buffer,
        },
        [buffer],
      );
      return;
    }
    scope.postMessage({ id: requestId, ok: true, result });
  } catch (error) {
    const code = error instanceof DbError ? error.code : "browser_documentStore_error";
    const message = errorMessage(error);
    scope.postMessage({ id: requestId, ok: false, error: { code, message } });
  }
};
