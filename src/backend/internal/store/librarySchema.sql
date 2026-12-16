-- Canonical SQLite library schema shared by the Go store and the browser worker.
-- Host-specific tables/columns live in the embedding language, not here.

CREATE TABLE IF NOT EXISTS projects (
    id            TEXT PRIMARY KEY,
    name          TEXT NOT NULL,
    grp           TEXT NOT NULL DEFAULT 'Default',
    archived      INTEGER NOT NULL DEFAULT 0,
    charter       TEXT NOT NULL DEFAULT '',
    composer      TEXT NOT NULL DEFAULT '',
    level         TEXT NOT NULL DEFAULT '',
    note_count    INTEGER NOT NULL DEFAULT 0,
    event_count   INTEGER NOT NULL DEFAULT 0,
    edit_seconds  INTEGER NOT NULL DEFAULT 0,
    chart         TEXT NOT NULL DEFAULT '{}',
    size          INTEGER NOT NULL DEFAULT 0,
    revision      INTEGER NOT NULL DEFAULT 1,
    chart_hash    TEXT NOT NULL DEFAULT '',
    view_state    TEXT NOT NULL DEFAULT '{}',
    asset_folders TEXT NOT NULL DEFAULT '[]',
    background    TEXT NOT NULL DEFAULT '',
    thumbnail     TEXT NOT NULL DEFAULT '',
    song          TEXT NOT NULL DEFAULT '',
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_projects_updated_at ON projects(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_projects_archived   ON projects(archived);

CREATE TABLE IF NOT EXISTS revisions (
    id         TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    label      TEXT NOT NULL DEFAULT '',
    chart      TEXT NOT NULL DEFAULT '{}',
    size       INTEGER NOT NULL DEFAULT 0,
    chart_hash TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_revisions_project ON revisions(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS chart_snapshots (
    id          TEXT PRIMARY KEY,
    project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    parent_id   TEXT REFERENCES chart_snapshots(id) ON DELETE SET NULL,
    reason      TEXT NOT NULL DEFAULT 'auto',
    label       TEXT NOT NULL DEFAULT '',
    chart       TEXT NOT NULL DEFAULT '{}',
    size        INTEGER NOT NULL DEFAULT 0,
    chart_hash  TEXT NOT NULL DEFAULT '',
    note_count  INTEGER NOT NULL DEFAULT 0,
    event_count INTEGER NOT NULL DEFAULT 0,
    edit_seconds INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chart_snapshots_project
    ON chart_snapshots(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_chart_snapshots_parent ON chart_snapshots(parent_id);

CREATE TABLE IF NOT EXISTS chart_snapshot_heads (
    project_id  TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    snapshot_id TEXT REFERENCES chart_snapshots(id) ON DELETE SET NULL,
    updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chart_snapshot_assets (
    snapshot_id TEXT NOT NULL REFERENCES chart_snapshots(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    hash        TEXT NOT NULL REFERENCES assets(hash),
    PRIMARY KEY(snapshot_id, name)
);
CREATE INDEX IF NOT EXISTS idx_chart_snapshot_assets_hash
    ON chart_snapshot_assets(hash);

CREATE TABLE IF NOT EXISTS preferences (
    id         INTEGER PRIMARY KEY CHECK (id = 1),
    data       TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS library_meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS assets (
    hash       TEXT PRIMARY KEY,
    size       INTEGER NOT NULL,
    bytes      BLOB NOT NULL,
    created_at TEXT NOT NULL,
    staged_at  TEXT NOT NULL DEFAULT '',
    staged_by  TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS project_assets (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    hash       TEXT NOT NULL REFERENCES assets(hash),
    updated_at TEXT NOT NULL,
    PRIMARY KEY(project_id, name)
);
CREATE INDEX IF NOT EXISTS idx_project_assets_hash ON project_assets(hash);

CREATE TABLE IF NOT EXISTS revision_assets (
    revision_id TEXT NOT NULL REFERENCES revisions(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    hash        TEXT NOT NULL REFERENCES assets(hash),
    PRIMARY KEY(revision_id, name)
);
CREATE INDEX IF NOT EXISTS idx_revision_assets_hash ON revision_assets(hash);
