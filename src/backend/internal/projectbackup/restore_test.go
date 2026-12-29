// Restore regression tests for legacy migrated databases with drifted column
// orders or retired columns such as `projects.archived`.
package projectbackup

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"path/filepath"
	"testing"

	"rperedux/server/internal/store"
)

func seedLegacyDatabaseForRestore(t *testing.T, path string, includeArchived bool) ([]byte, string) {
	t.Helper()
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("open legacy db: %v", err)
	}
	defer db.Close()

	archivedColumn := ""
	archivedInsertCol := ""
	archivedInsertVal := ""
	if includeArchived {
		archivedColumn = "\n    archived INTEGER NOT NULL DEFAULT 0,"
		archivedInsertCol = ", archived"
		archivedInsertVal = ", 0"
	}

	schema := `
CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    grp TEXT NOT NULL DEFAULT 'Default',` + archivedColumn + `
    charter TEXT NOT NULL DEFAULT '',
    composer TEXT NOT NULL DEFAULT '',
    level TEXT NOT NULL DEFAULT '',
    note_count INTEGER NOT NULL DEFAULT 0,
    chart TEXT NOT NULL DEFAULT '{}',
    size INTEGER NOT NULL DEFAULT 0,
    revision INTEGER NOT NULL DEFAULT 1,
    chart_hash TEXT NOT NULL DEFAULT '',
    view_state TEXT NOT NULL DEFAULT '{}',
    asset_folders TEXT NOT NULL DEFAULT '[]',
    background TEXT NOT NULL DEFAULT '',
    song TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE revisions (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    label TEXT NOT NULL DEFAULT '',
    chart TEXT NOT NULL DEFAULT '{}',
    size INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);
CREATE TABLE preferences (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    data TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL
);
CREATE TABLE library_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
CREATE TABLE assets (
    hash TEXT PRIMARY KEY,
    size INTEGER NOT NULL,
    bytes BLOB NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE project_assets (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    hash TEXT NOT NULL REFERENCES assets(hash),
    updated_at TEXT NOT NULL,
    PRIMARY KEY(project_id, name)
);
CREATE TABLE revision_assets (
    revision_id TEXT NOT NULL REFERENCES revisions(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    hash TEXT NOT NULL REFERENCES assets(hash),
    PRIMARY KEY(revision_id, name)
);
`
	if _, err := db.Exec(schema); err != nil {
		t.Fatalf("create legacy schema: %v", err)
	}

	assetBytes := []byte("legacy cover asset bytes")
	assetHash := hashBytes(assetBytes)
	projectChart := `{"META":{"name":"Legacy Chart"},"BPMList":[{"bpm":120,"startTime":[0,0,1]}],"judgeLineList":[]}`
	revisionChart := `{"META":{"name":"Legacy Chart Rev"},"BPMList":[{"bpm":120,"startTime":[0,0,1]}],"judgeLineList":[]}`

	if _, err := db.Exec(`
		INSERT INTO library_meta (key, value) VALUES
			('database_id', 'legacy-db-id-restore'),
			('created_at', '2026-01-01T00:00:00Z'),
			('schema_origin', 'go')`); err != nil {
		t.Fatalf("seed legacy library_meta: %v", err)
	}
	if _, err := db.Exec(`
		INSERT INTO assets (hash, size, bytes, created_at)
		VALUES (?, ?, ?, '2026-01-01T00:00:00Z')`,
		assetHash, len(assetBytes), assetBytes); err != nil {
		t.Fatalf("seed legacy asset: %v", err)
	}
	if _, err := db.Exec(`
		INSERT INTO projects
			(id, name, grp`+archivedInsertCol+`, charter, composer, level, note_count,
			 chart, size, revision, chart_hash, view_state, asset_folders,
			 background, song, created_at, updated_at)
		VALUES ('proj-1', 'Legacy Chart', 'Classic'`+archivedInsertVal+`, 'Charter A', 'Composer A', 'IN Lv.15', 2,
			?, ?, 3, ?, '{"zoom":1}', '["images"]',
			'cover.png', 'song.ogg', '2026-01-02T00:00:00Z', '2026-01-03T00:00:00Z')`,
		projectChart, len(projectChart), hashBytes([]byte(projectChart))); err != nil {
		t.Fatalf("seed legacy project: %v", err)
	}
	if _, err := db.Exec(`
		INSERT INTO project_assets (project_id, name, hash, updated_at)
		VALUES ('proj-1', 'cover.png', ?, '2026-01-03T00:00:00Z')`,
		assetHash); err != nil {
		t.Fatalf("seed legacy project asset: %v", err)
	}
	if _, err := db.Exec(`
		INSERT INTO revisions (id, project_id, label, chart, size, created_at)
		VALUES ('rev-1', 'proj-1', 'snapshot-v1', ?, ?, '2026-01-02T12:00:00Z')`,
		revisionChart, len(revisionChart)); err != nil {
		t.Fatalf("seed legacy revision: %v", err)
	}
	if _, err := db.Exec(`
		INSERT INTO revision_assets (revision_id, name, hash)
		VALUES ('rev-1', 'cover.png', ?)`,
		assetHash); err != nil {
		t.Fatalf("seed legacy revision asset: %v", err)
	}
	if _, err := db.Exec(`PRAGMA user_version = 9`); err != nil {
		t.Fatalf("set legacy user_version: %v", err)
	}
	return assetBytes, assetHash
}

func TestRestoreFromUpgradedLegacyDatabases(t *testing.T) {
	for _, tc := range []struct {
		name            string
		includeArchived bool
	}{
		{name: "with_archived_column", includeArchived: true},
		{name: "drifted_column_order_without_archived", includeArchived: false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			dir := t.TempDir()
			dbPath := filepath.Join(dir, "redux.db")
			assetBytes, assetHash := seedLegacyDatabaseForRestore(t, dbPath, tc.includeArchived)

			live, err := store.Open(dbPath)
			if err != nil {
				t.Fatalf("open upgraded legacy store: %v", err)
			}
			defer live.Close()

			service, err := Open(dbPath, filepath.Join(dir, "project-history"), "test", "go")
			if err != nil {
				t.Fatalf("open backup service: %v", err)
			}
			defer service.Close()

			first, err := service.Snapshot(ctx, "manual")
			if err != nil {
				t.Fatalf("snapshot upgraded legacy db: %v", err)
			}

			// Mutate the live project so restore must replace every project table row.
			if _, err := live.CommitProject(ctx, store.CommitProjectInput{
				ProjectID: "proj-1",
				Chart:     testChart("Mutated"),
				Snapshot:  true,
				Label:     "mutated",
			}); err != nil {
				t.Fatalf("mutate project before restore: %v", err)
			}

			if _, err := service.Restore(ctx, first.ID); err != nil {
				t.Fatalf("restore snapshot into upgraded legacy db: %v", err)
			}

			restored, err := live.GetProject(ctx, "proj-1")
			if err != nil {
				t.Fatalf("read restored project: %v", err)
			}
			if restored.Name != "Legacy Chart" || restored.Group != "Classic" {
				t.Fatalf("restored identity mismatch: name=%q group=%q", restored.Name, restored.Group)
			}
			if restored.Charter != "Charter A" || restored.Composer != "Composer A" || restored.Level != "IN Lv.15" {
				t.Fatalf("restored metadata shifted: charter=%q composer=%q level=%q", restored.Charter, restored.Composer, restored.Level)
			}
			if restored.Background != "cover.png" || restored.Song != "song.ogg" {
				t.Fatalf("restored media fields shifted: background=%q song=%q", restored.Background, restored.Song)
			}
			if restored.CreatedAt != "2026-01-02T00:00:00Z" || restored.UpdatedAt != "2026-01-03T00:00:00Z" {
				t.Fatalf("restored timestamps shifted: created=%q updated=%q", restored.CreatedAt, restored.UpdatedAt)
			}
			if restored.NoteCount != 2 || restored.Revision != 3 {
				t.Fatalf("restored counts shifted: notes=%d revision=%d", restored.NoteCount, restored.Revision)
			}

			rev, err := live.GetRevision(ctx, "rev-1")
			if err != nil {
				t.Fatalf("read restored revision: %v", err)
			}
			if rev.Label != "snapshot-v1" || rev.CreatedAt != "2026-01-02T12:00:00Z" {
				t.Fatalf("restored revision columns shifted: label=%q created=%q", rev.Label, rev.CreatedAt)
			}

			verifyDB, err := sql.Open("sqlite", dbPath)
			if err != nil {
				t.Fatalf("open restored db for meta check: %v", err)
			}
			defer verifyDB.Close()

			var databaseID string
			if err := verifyDB.QueryRow(`SELECT value FROM project_meta WHERE key = 'database_id'`).Scan(&databaseID); err != nil {
				t.Fatalf("read restored database_id: %v", err)
			}
			if databaseID != "legacy-db-id-restore" {
				t.Fatalf("restored database_id = %q, want legacy-db-id-restore", databaseID)
			}

			var restoredAsset []byte
			var stagedAt, stagedBy string
			if err := verifyDB.QueryRow(
				`SELECT bytes, staged_at, staged_by FROM assets WHERE hash = ?`,
				assetHash,
			).Scan(&restoredAsset, &stagedAt, &stagedBy); err != nil {
				t.Fatalf("read restored asset: %v", err)
			}
			if !bytes.Equal(restoredAsset, assetBytes) {
				t.Fatalf("restored asset bytes = %q, want %q", restoredAsset, assetBytes)
			}
			if stagedAt != "" || stagedBy != "" {
				t.Fatalf("restored asset staging fields = (%q, %q), want empty", stagedAt, stagedBy)
			}
		})
	}
}

func TestRestoreWithoutDatabaseIDKeepsLiveDatabaseIdentity(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "redux.db")
	seedLegacyDatabaseForRestore(t, dbPath, false)

	live, err := store.Open(dbPath)
	if err != nil {
		t.Fatalf("open upgraded legacy store: %v", err)
	}
	defer live.Close()

	service, err := Open(dbPath, filepath.Join(dir, "project-history"), "test", "go")
	if err != nil {
		t.Fatalf("open backup service: %v", err)
	}
	defer service.Close()

	first, err := service.Snapshot(ctx, "manual")
	if err != nil {
		t.Fatalf("snapshot upgraded legacy db: %v", err)
	}
	target, err := service.readCommit(first.ID)
	if err != nil {
		t.Fatalf("read snapshot commit: %v", err)
	}
	raw, err := json.Marshal(target.commit)
	if err != nil {
		t.Fatalf("marshal snapshot commit: %v", err)
	}
	var legacyFields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &legacyFields); err != nil {
		t.Fatalf("decode snapshot commit: %v", err)
	}
	delete(legacyFields, "databaseId")
	legacyRaw, err := json.Marshal(legacyFields)
	if err != nil {
		t.Fatalf("marshal legacy commit: %v", err)
	}
	legacyRef, err := service.objects.write(kindCommit, legacyRaw)
	if err != nil {
		t.Fatalf("write legacy commit: %v", err)
	}
	storedLegacy, err := service.objects.read(kindCommit, legacyRef)
	if err != nil {
		t.Fatalf("read legacy commit: %v", err)
	}
	var legacyCommit Commit
	if err := json.Unmarshal(storedLegacy, &legacyCommit); err != nil {
		t.Fatalf("decode legacy commit: %v", err)
	}
	target.commitID = legacyRef.Hash
	target.commit = &legacyCommit
	service.mu.Lock()
	err = service.restoreCommitLocked(ctx, target)
	service.mu.Unlock()
	if err != nil {
		t.Fatalf("restore snapshot without database id: %v", err)
	}

	verifyDB, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatalf("open restored db for meta check: %v", err)
	}
	defer verifyDB.Close()
	var databaseID string
	if err := verifyDB.QueryRow(
		`SELECT value FROM project_meta WHERE key = 'database_id'`).Scan(&databaseID); err != nil {
		t.Fatalf("read restored database_id: %v", err)
	}
	if databaseID != "legacy-db-id-restore" {
		t.Fatalf("restored database_id = %q, want legacy-db-id-restore", databaseID)
	}
}
