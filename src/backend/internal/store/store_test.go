// Store-level regression tests for the project's revision token, content
// addressed assets, and garbage collection.
package store

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func testStore(t *testing.T) *Store {
	t.Helper()
	store, err := Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { _ = store.Close() })
	return store
}

func testChart(name string) json.RawMessage {
	return json.RawMessage(`{"META":{"name":"` + name + `"},"BPMList":[{"bpm":120,"startTime":[0,0,1]}],"judgeLineList":[]}`)
}

func createTestProject(t *testing.T, store *Store) *ProjectFull {
	t.Helper()
	project, err := store.CreateProject(context.Background(), CreateProjectInput{
		Name:  "project",
		Chart: testChart("project"),
	})
	if err != nil {
		t.Fatalf("create project: %v", err)
	}
	return project
}

func stage(t *testing.T, store *Store, projectID, name, value string) *Asset {
	t.Helper()
	asset, err := store.StageAsset(context.Background(), projectID, name, []byte(value))
	if err != nil {
		t.Fatalf("stage %s: %v", name, err)
	}
	return asset
}

func TestAssetsAreContentAddressedAndIncremental(t *testing.T) {
	store := testStore(t)
	project := createTestProject(t, store)
	ctx := context.Background()

	bg := stage(t, store, project.ID, "bg.png", "same bytes")
	manifest := []AssetMapping{{Name: bg.Name, Hash: bg.Hash}}
	first, err := store.CommitProject(ctx, CommitProjectInput{
		ProjectID:    project.ID,
		BaseRevision: &project.Revision,
		Chart:        testChart("first"),
		Assets:       &manifest,
	})
	if err != nil {
		t.Fatalf("commit first: %v", err)
	}
	if first.Revision != project.Revision+1 {
		t.Fatalf("revision = %d, want %d", first.Revision, project.Revision+1)
	}

	assets, err := store.ListProjectAssets(ctx, project.ID)
	if err != nil {
		t.Fatalf("list assets: %v", err)
	}
	if len(assets) != 1 || assets[0].Name != "bg.png" {
		t.Fatalf("assets = %#v", assets)
	}

	second, err := store.CommitProject(ctx, CommitProjectInput{
		ProjectID:    project.ID,
		BaseRevision: &first.Revision,
		Chart:        testChart("first"),
		Assets:       &manifest,
	})
	if err != nil {
		t.Fatalf("commit same chart: %v", err)
	}
	if second.Revision != first.Revision {
		t.Fatalf("unchanged commit moved revision %d -> %d", first.Revision, second.Revision)
	}

	other := createTestProject(t, store)
	duplicate := stage(t, store, other.ID, "copy.png", "same bytes")
	if duplicate.Hash != bg.Hash {
		t.Fatalf("identical bytes have different hashes: %s / %s", bg.Hash, duplicate.Hash)
	}
	var blobs int
	if err := store.db.QueryRow(`SELECT COUNT(*) FROM assets`).Scan(&blobs); err != nil {
		t.Fatal(err)
	}
	if blobs != 1 {
		t.Fatalf("asset blobs = %d, want 1", blobs)
	}
}

func TestAssetReaderStreamsAcrossChunks(t *testing.T) {
	store := testStore(t)
	project := createTestProject(t, store)
	ctx := context.Background()
	payload := bytes.Repeat([]byte("0123456789abcdef"), 50_000)
	asset := stage(t, store, project.ID, "large.bin", string(payload))
	manifest := []AssetMapping{{Name: asset.Name, Hash: asset.Hash}}
	if _, err := store.CommitProject(ctx, CommitProjectInput{
		ProjectID: project.ID,
		Chart:     testChart("large"),
		Assets:    &manifest,
	}); err != nil {
		t.Fatalf("commit: %v", err)
	}

	_, reader, err := store.OpenProjectAsset(ctx, project.ID, "large.bin")
	if err != nil {
		t.Fatalf("open asset: %v", err)
	}
	whole, err := io.ReadAll(reader)
	if err != nil {
		t.Fatalf("read all: %v", err)
	}
	if !bytes.Equal(whole, payload) {
		t.Fatalf("streamed %d bytes, want %d", len(whole), len(payload))
	}

	if _, err := reader.Seek(assetChunkBytes-10, io.SeekStart); err != nil {
		t.Fatalf("seek: %v", err)
	}
	window := make([]byte, 40)
	if _, err := io.ReadFull(reader, window); err != nil {
		t.Fatalf("read window: %v", err)
	}
	start := int64(assetChunkBytes - 10)
	if !bytes.Equal(window, payload[start:start+int64(len(window))]) {
		t.Fatal("range crossing a reader chunk boundary was corrupted")
	}
}

func TestOpenAssetByHashFindsAnExistingBlob(t *testing.T) {
	store := testStore(t)
	project := createTestProject(t, store)
	ctx := context.Background()
	payload := []byte("content addressed bytes")
	asset := stage(t, store, project.ID, "cover.png", string(payload))

	reader, size, err := store.OpenAssetByHash(ctx, asset.Hash)
	if err != nil {
		t.Fatalf("open asset by hash: %v", err)
	}
	if size != int64(len(payload)) {
		t.Fatalf("size = %d, want %d", size, len(payload))
	}
	whole, err := io.ReadAll(reader)
	if err != nil {
		t.Fatalf("read asset by hash: %v", err)
	}
	if !bytes.Equal(whole, payload) {
		t.Fatalf("bytes = %q", whole)
	}
	if _, _, err := store.OpenAssetByHash(ctx, strings.Repeat("0", 64)); !errors.Is(err, ErrNotFound) {
		t.Fatalf("missing hash error = %v", err)
	}
}

func TestProjectSummaryCarriesMediaReferences(t *testing.T) {
	store := testStore(t)
	ctx := context.Background()
	chart := json.RawMessage(`{"META":{"name":"cover","background":"covers/bg.png","song":"audio/track.ogg","charter":"a","composer":"b","level":"c"},"judgeLineList":[]}`)
	project, err := store.CreateProject(ctx, CreateProjectInput{Name: "cover", Chart: chart})
	if err != nil {
		t.Fatalf("create project: %v", err)
	}
	if project.Background != "covers/bg.png" {
		t.Fatalf("background = %q, want covers/bg.png", project.Background)
	}
	if project.Song != "audio/track.ogg" {
		t.Fatalf("song = %q, want audio/track.ogg", project.Song)
	}
	listed, _, err := store.ListProjects(ctx, ListProjectsInput{})
	if err != nil {
		t.Fatalf("list projects: %v", err)
	}
	if len(listed) != 1 || listed[0].Background != "covers/bg.png" ||
		listed[0].Song != "audio/track.ogg" {
		t.Fatalf("listed = %#v", listed)
	}
}

func TestCommitFallsBackToTheOnlyMediaAssets(t *testing.T) {
	store := testStore(t)
	project := createTestProject(t, store)
	ctx := context.Background()
	cover := stage(t, store, project.ID, "cover.png", "image bytes")
	thumbnail := stage(t, store, project.ID, documentThumbnailAsset, "thumbnail bytes")
	track := stage(t, store, project.ID, "track.ogg", "music bytes")
	manifest := []AssetMapping{
		{Name: cover.Name, Hash: cover.Hash},
		{Name: thumbnail.Name, Hash: thumbnail.Hash},
		{Name: track.Name, Hash: track.Hash},
	}
	committed, err := store.CommitProject(ctx, CommitProjectInput{
		ProjectID: project.ID,
		Chart:     testChart("fallback"),
		Assets:    &manifest,
	})
	if err != nil {
		t.Fatalf("commit: %v", err)
	}
	if committed.Background != "cover.png" {
		t.Fatalf("background = %q, want cover.png", committed.Background)
	}
	if committed.Thumbnail != documentThumbnailAsset {
		t.Fatalf("thumbnail = %q, want %q", committed.Thumbnail, documentThumbnailAsset)
	}
	if committed.Song != "track.ogg" {
		t.Fatalf("song = %q, want track.ogg", committed.Song)
	}
}

func TestListProjectsSortsByRequestedField(t *testing.T) {
	store := testStore(t)
	ctx := context.Background()
	create := func(name, composer, charter, created, updated string) {
		t.Helper()
		project, err := store.CreateProject(ctx, CreateProjectInput{
			Name:  name,
			Chart: json.RawMessage(`{"META":{"name":"` + name + `","composer":"` + composer + `","charter":"` + charter + `"},"judgeLineList":[]}`),
		})
		if err != nil {
			t.Fatalf("create %s: %v", name, err)
		}
		if _, err := store.db.Exec(
			`UPDATE projects SET created_at = ?, updated_at = ? WHERE id = ?`,
			created, updated, project.ID,
		); err != nil {
			t.Fatalf("stamp %s: %v", name, err)
		}
	}
	create("Alpha", "Zed", "Mia", "2026-01-01T00:00:00Z", "2026-01-03T00:00:00Z")
	create("Beta", "Amy", "Zoe", "2026-01-03T00:00:00Z", "2026-01-01T00:00:00Z")
	create("Gamma", "Mia", "Amy", "2026-01-02T00:00:00Z", "2026-01-02T00:00:00Z")

	names := func(sort, direction string) []string {
		t.Helper()
		projects, _, err := store.ListProjects(ctx, ListProjectsInput{Sort: sort, Direction: direction})
		if err != nil {
			t.Fatalf("list %s %s: %v", sort, direction, err)
		}
		out := make([]string, len(projects))
		for index, project := range projects {
			out[index] = project.Name
		}
		return out
	}

	if got := names("updated", "desc"); !reflect.DeepEqual(got, []string{"Alpha", "Gamma", "Beta"}) {
		t.Fatalf("updated desc = %#v", got)
	}
	if got := names("created", "desc"); !reflect.DeepEqual(got, []string{"Beta", "Gamma", "Alpha"}) {
		t.Fatalf("created desc = %#v", got)
	}
	if got := names("name", "asc"); !reflect.DeepEqual(got, []string{"Alpha", "Beta", "Gamma"}) {
		t.Fatalf("name asc = %#v", got)
	}
	if got := names("composer", "asc"); !reflect.DeepEqual(got, []string{"Beta", "Gamma", "Alpha"}) {
		t.Fatalf("composer asc = %#v", got)
	}
	if got := names("charter", "asc"); !reflect.DeepEqual(got, []string{"Gamma", "Alpha", "Beta"}) {
		t.Fatalf("charter asc = %#v", got)
	}
}

func TestCommitRejectsStaleRevision(t *testing.T) {
	store := testStore(t)
	project := createTestProject(t, store)
	ctx := context.Background()
	base := project.Revision + 1
	_, err := store.CommitProject(ctx, CommitProjectInput{
		ProjectID:    project.ID,
		BaseRevision: &base,
		Chart:        testChart("stale"),
	})
	var conflict *RevisionConflictError
	if !errors.As(err, &conflict) {
		t.Fatalf("error = %v, want RevisionConflictError", err)
	}
	if conflict.CurrentRevision != project.Revision {
		t.Fatalf("current revision = %d, want %d", conflict.CurrentRevision, project.Revision)
	}
}

func TestDuplicateAndDeleteKeepTheBlobStoreConsistent(t *testing.T) {
	store := testStore(t)
	project := createTestProject(t, store)
	ctx := context.Background()
	asset := stage(t, store, project.ID, "song.mp3", "music bytes")
	manifest := []AssetMapping{{Name: asset.Name, Hash: asset.Hash}}
	updated, err := store.CommitProject(ctx, CommitProjectInput{
		ProjectID: project.ID,
		Chart:     testChart("song"),
		Assets:    &manifest,
		Snapshot:  true,
		Label:     "snapshot",
	})
	if err != nil {
		t.Fatalf("commit: %v", err)
	}

	copyProject, err := store.DuplicateProject(ctx, project.ID, "copy")
	if err != nil {
		t.Fatalf("duplicate: %v", err)
	}
	copied, err := store.ListProjectAssets(ctx, copyProject.ID)
	if err != nil || len(copied) != 1 || copied[0].Hash != asset.Hash {
		t.Fatalf("copied assets = %#v, err = %v", copied, err)
	}
	if copyProject.Revision != 1 {
		t.Fatalf("copy revision = %d, want 1", copyProject.Revision)
	}

	if err := store.DeleteProject(ctx, copyProject.ID); err != nil {
		t.Fatalf("delete copy: %v", err)
	}
	// The original project and its revision still reference the blob.
	var blobs int
	if err := store.db.QueryRow(`SELECT COUNT(*) FROM assets`).Scan(&blobs); err != nil {
		t.Fatal(err)
	}
	if blobs != 1 {
		t.Fatalf("blobs after copy delete = %d, want 1", blobs)
	}

	if err := store.DeleteProject(ctx, updated.ID); err != nil {
		t.Fatalf("delete original: %v", err)
	}
	if err := store.db.QueryRow(`SELECT COUNT(*) FROM assets`).Scan(&blobs); err != nil {
		t.Fatal(err)
	}
	if blobs != 0 {
		t.Fatalf("blobs after deleting both projects = %d, want 0", blobs)
	}
}

// legacyProject writes the pre-v2 project layout without an application id or
// schema version. It leaves the revision chart hash column absent.
func legacyProject(t *testing.T, path string) {
	t.Helper()
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("open legacy database: %v", err)
	}
	defer db.Close()
	const schema = `
CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    grp TEXT NOT NULL DEFAULT '',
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
INSERT INTO projects (id, name, created_at, updated_at)
VALUES ('project', 'legacy', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
INSERT INTO revisions (id, project_id, label, chart, size, created_at)
VALUES ('revision', 'project', 'v1', '{}', 2, '2026-01-01T00:00:00Z');
PRAGMA user_version = 1;
`
	if _, err := db.Exec(schema); err != nil {
		t.Fatalf("create legacy database: %v", err)
	}
}

func TestOpenMigratesLegacySchemaAndStampsIdentity(t *testing.T) {
	path := filepath.Join(t.TempDir(), "legacy.db")
	legacyProject(t, path)
	store, err := Open(path)
	if err != nil {
		t.Fatalf("open migrated store: %v", err)
	}
	defer store.Close()
	ctx := context.Background()

	var application, version int
	if err := store.db.QueryRowContext(ctx, "PRAGMA application_id").Scan(&application); err != nil {
		t.Fatal(err)
	}
	if application != applicationID {
		t.Fatalf("application id = %d, want %d", application, applicationID)
	}
	if err := store.db.QueryRowContext(ctx, "PRAGMA user_version").Scan(&version); err != nil {
		t.Fatal(err)
	}
	if version != schemaVersion {
		t.Fatalf("user version = %d, want %d", version, schemaVersion)
	}
	var hashColumns int
	if err := store.db.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM pragma_table_info('revisions') WHERE name = 'chart_hash'`).
		Scan(&hashColumns); err != nil {
		t.Fatal(err)
	}
	if hashColumns != 1 {
		t.Fatal("revisions.chart_hash was not added")
	}
	var eventColumns int
	if err := store.db.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM pragma_table_info('projects') WHERE name = 'event_count'`).
		Scan(&eventColumns); err != nil {
		t.Fatal(err)
	}
	if eventColumns != 1 {
		t.Fatal("projects.event_count was not added")
	}
	var databaseID string
	if err := store.db.QueryRowContext(ctx,
		`SELECT value FROM project_meta WHERE key = 'database_id'`).Scan(&databaseID); err != nil {
		t.Fatalf("read database id: %v", err)
	}
	if databaseID == "" {
		t.Fatal("database id is empty")
	}
	var revisions int
	if err := store.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM revisions`).Scan(&revisions); err != nil {
		t.Fatal(err)
	}
	if revisions != 1 {
		t.Fatalf("revisions = %d, want 1", revisions)
	}
	copies, err := filepath.Glob(filepath.Join(filepath.Dir(path), "backups", "pre-migration",
		"pre-migration-v1-*.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	if len(copies) != 1 {
		t.Fatalf("pre-migration copies = %d, want 1", len(copies))
	}
}

func TestOpenRejectsForeignApplicationAndNewerSchema(t *testing.T) {
	foreign := filepath.Join(t.TempDir(), "foreign.db")
	db, err := sql.Open("sqlite", foreign)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`PRAGMA application_id = 12345`); err != nil {
		t.Fatal(err)
	}
	db.Close()
	if _, err := Open(foreign); !errors.Is(err, ErrProjectDatabaseNotRecognized) {
		t.Fatalf("foreign database error = %v, want ErrProjectDatabaseNotRecognized", err)
	}

	newer := filepath.Join(t.TempDir(), "newer.db")
	db, err = sql.Open("sqlite", newer)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`PRAGMA application_id = 1380992338`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`PRAGMA user_version = 99`); err != nil {
		t.Fatal(err)
	}
	db.Close()
	if _, err := Open(newer); !errors.Is(err, ErrProjectSchemaTooNew) {
		t.Fatalf("newer database error = %v, want ErrProjectSchemaTooNew", err)
	}
}

func TestOpenRejectsNewerDatedSchemaAndMigratesLegacyIncrement(t *testing.T) {
	path := filepath.Join(t.TempDir(), "future.db")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(fmt.Sprintf(
		`PRAGMA application_id = %d; PRAGMA user_version = %d`,
		applicationID, schemaVersion+1,
	)); err != nil {
		_ = db.Close()
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := Open(path); !errors.Is(err, ErrProjectSchemaTooNew) {
		t.Fatalf("future dated database error = %v, want ErrProjectSchemaTooNew", err)
	}

	legacy := filepath.Join(t.TempDir(), "legacy-v9.db")
	db, err = sql.Open("sqlite", legacy)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(fmt.Sprintf(
		`PRAGMA application_id = %d; PRAGMA user_version = %d`,
		applicationID, legacySchemaVersion,
	)); err != nil {
		_ = db.Close()
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	store, err := Open(legacy)
	if err != nil {
		t.Fatalf("open legacy v9 database: %v", err)
	}
	defer store.Close()
	var version int
	if err := store.db.QueryRow(`PRAGMA user_version`).Scan(&version); err != nil {
		t.Fatal(err)
	}
	if version != schemaVersion {
		t.Fatalf("migrated user version = %d, want dated %d", version, schemaVersion)
	}
}

func TestDatedSchemaVersionCompatibility(t *testing.T) {
	if schemaVersion < firstDateSchemaVersion || schemaVersion > 29991231 {
		t.Fatalf("schema version %d is not a YYYYMMDD date", schemaVersion)
	}
	if got := schemaVersionLabel(20261217); got != "2026-12-17" {
		t.Fatalf("date label = %q, want 2026-12-17", got)
	}
	if got := schemaVersionLabel(legacySchemaVersion); got != "v9" {
		t.Fatalf("legacy label = %q, want v9", got)
	}
	for _, tc := range []struct {
		version int
		tooNew  bool
	}{
		{-20261224, true},
		{-1, true},
		{0, false},
		{legacySchemaVersion, false},
		{legacySchemaVersion + 1, true},
		{schemaVersion, false},
		{schemaVersion + 1, true},
	} {
		if got := schemaVersionTooNew(tc.version); got != tc.tooNew {
			t.Fatalf("schemaVersionTooNew(%d) = %v, want %v", tc.version, got, tc.tooNew)
		}
	}
}

func TestCreateRevisionStoresChartHash(t *testing.T) {
	store := testStore(t)
	project := createTestProject(t, store)
	ctx := context.Background()
	chart := testChart("revision")
	revision, err := store.CreateRevision(ctx, CreateRevisionInput{
		ProjectID: project.ID,
		Chart:     chart,
		Label:     "v1",
	})
	if err != nil {
		t.Fatalf("create revision: %v", err)
	}
	var hash string
	if err := store.db.QueryRowContext(ctx,
		`SELECT chart_hash FROM revisions WHERE id = ?`, revision.ID).Scan(&hash); err != nil {
		t.Fatal(err)
	}
	if hash != sha256Hex(chart) {
		t.Fatalf("revision hash = %q, want %q", hash, sha256Hex(chart))
	}
}

func TestListRevisionsPagesNewestFirst(t *testing.T) {
	store := testStore(t)
	project := createTestProject(t, store)
	ctx := context.Background()
	for index := 0; index < 5; index++ {
		if _, err := store.CreateRevision(ctx, CreateRevisionInput{
			ProjectID: project.ID,
			Chart:     testChart("revision"),
			Label:     fmt.Sprintf("v%d", index),
		}); err != nil {
			t.Fatalf("create revision %d: %v", index, err)
		}
	}

	total, err := store.CountRevisions(ctx, project.ID)
	if err != nil {
		t.Fatalf("count revisions: %v", err)
	}
	if total != 5 {
		t.Fatalf("revision total = %d, want 5", total)
	}

	first, err := store.ListRevisions(ctx, project.ID, 2, 0)
	if err != nil {
		t.Fatalf("list first page: %v", err)
	}
	second, err := store.ListRevisions(ctx, project.ID, 2, 2)
	if err != nil {
		t.Fatalf("list second page: %v", err)
	}
	if len(first) != 2 || len(second) != 2 {
		t.Fatalf("page lengths = %d, %d, want 2, 2", len(first), len(second))
	}
	if first[0].Label != "v4" || first[1].Label != "v3" {
		t.Fatalf("first page labels = %q, %q, want v4, v3", first[0].Label, first[1].Label)
	}
	if second[0].Label != "v2" || second[1].Label != "v1" {
		t.Fatalf("second page labels = %q, %q, want v2, v1", second[0].Label, second[1].Label)
	}
}

func TestExtractMetaCountsNotesAndEvents(t *testing.T) {
	chart := json.RawMessage(`{
        "META": {"charter": "charter", "composer": "composer", "level": "15"},
        "judgeLineList": [
            {"notes": [{}, {}, {}], "moveXEvents": [{}, {}], "alphaEvents": [{}]},
            {"notes": [{}], "speedEvents": [{}, {}, {}]}
        ]
    }`)
	meta := extractMeta(chart)
	if meta.NoteCount != 4 {
		t.Fatalf("note count = %d, want 4", meta.NoteCount)
	}
	if meta.EventCount != 6 {
		t.Fatalf("event count = %d, want 6", meta.EventCount)
	}
}

func TestCommitAccumulatesEditSeconds(t *testing.T) {
	store := testStore(t)
	project := createTestProject(t, store)
	ctx := context.Background()
	chart := testChart("edit-seconds")
	for _, seconds := range []int{61, 59} {
		if _, err := store.CommitProject(ctx, CommitProjectInput{
			ProjectID:   project.ID,
			Chart:       chart,
			EditSeconds: seconds,
		}); err != nil {
			t.Fatalf("commit edit seconds: %v", err)
		}
	}
	summary, err := store.GetProjectSummary(ctx, project.ID)
	if err != nil {
		t.Fatal(err)
	}
	if summary.EditSeconds != 120 {
		t.Fatalf("edit seconds = %d, want 120", summary.EditSeconds)
	}
	if summary.Revision != project.Revision+1 {
		t.Fatalf("revision = %d, want %d", summary.Revision, project.Revision+1)
	}
}

// A v8 project must lose the retired workbench_scripts table when it opens.
func TestOpenDropsRetiredWorkbenchScriptsTable(t *testing.T) {
	path := filepath.Join(t.TempDir(), "legacy-workbench.db")
	first, err := Open(path)
	if err != nil {
		t.Fatalf("create project: %v", err)
	}
	if err := first.Close(); err != nil {
		t.Fatalf("close project: %v", err)
	}
	raw, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("open raw project: %v", err)
	}
	if _, err := raw.Exec(`CREATE TABLE workbench_scripts (id TEXT PRIMARY KEY); PRAGMA user_version = 8;`); err != nil {
		_ = raw.Close()
		t.Fatalf("create legacy table: %v", err)
	}
	if err := raw.Close(); err != nil {
		t.Fatalf("close raw project: %v", err)
	}
	store, err := Open(path)
	if err != nil {
		t.Fatalf("migrate project: %v", err)
	}
	defer store.Close()
	var count int
	if err := store.db.QueryRow(
		`SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'workbench_scripts'`,
	).Scan(&count); err != nil {
		t.Fatalf("inspect migrated project: %v", err)
	}
	if count != 0 {
		t.Fatalf("retired workbench_scripts table still exists")
	}
}

func TestOpenRejectsNegativeSchemaVersion(t *testing.T) {
	path := filepath.Join(t.TempDir(), "negative-version.db")
	raw, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("open raw db: %v", err)
	}
	if _, err := raw.Exec(fmt.Sprintf(
		`PRAGMA application_id = %d; PRAGMA user_version = -1`,
		applicationID,
	)); err != nil {
		_ = raw.Close()
		t.Fatalf("set negative user_version: %v", err)
	}
	if err := raw.Close(); err != nil {
		t.Fatalf("close raw db: %v", err)
	}
	if _, err := Open(path); !errors.Is(err, ErrProjectSchemaTooNew) {
		t.Fatalf("negative schema version error = %v, want ErrProjectSchemaTooNew", err)
	}
}

func TestOpenCopiesLegacyLibraryMetaIdempotently(t *testing.T) {
	path := filepath.Join(t.TempDir(), "legacy-meta.db")
	legacyProject(t, path)
	raw, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("open legacy db: %v", err)
	}
	if _, err := raw.Exec(`
		CREATE TABLE library_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
		INSERT INTO library_meta (key, value) VALUES
			('database_id', 'inherited-legacy-db-id'),
			('created_at', '2025-11-01T00:00:00Z'),
			('schema_origin', 'browser');
	`); err != nil {
		_ = raw.Close()
		t.Fatalf("seed library_meta: %v", err)
	}
	if err := raw.Close(); err != nil {
		t.Fatalf("close legacy db: %v", err)
	}

	first, err := Open(path)
	if err != nil {
		t.Fatalf("open migrated store: %v", err)
	}
	ctx := context.Background()
	readMeta := func(s *Store, key string) string {
		var value string
		if err := s.db.QueryRowContext(ctx, `SELECT value FROM project_meta WHERE key = ?`, key).Scan(&value); err != nil {
			t.Fatalf("read project_meta[%s]: %v", key, err)
		}
		return value
	}
	if got := readMeta(first, "database_id"); got != "inherited-legacy-db-id" {
		t.Fatalf("database_id = %q, want inherited-legacy-db-id", got)
	}
	if got := readMeta(first, "created_at"); got != "2025-11-01T00:00:00Z" {
		t.Fatalf("created_at = %q, want 2025-11-01T00:00:00Z", got)
	}
	if got := readMeta(first, "schema_origin"); got != "browser" {
		t.Fatalf("schema_origin = %q, want browser", got)
	}

	// Overwrite database_id with a non-empty value and blank created_at, then
	// reopen: existing non-empty values must stay intact while blank ones backfill.
	if _, err := first.db.ExecContext(ctx, `
		UPDATE project_meta SET value = 'kept-live-db-id' WHERE key = 'database_id';
		UPDATE project_meta SET value = '   ' WHERE key = 'created_at';
	`); err != nil {
		t.Fatalf("adjust project_meta: %v", err)
	}
	if err := first.Close(); err != nil {
		t.Fatalf("close first store: %v", err)
	}

	second, err := Open(path)
	if err != nil {
		t.Fatalf("reopen migrated store: %v", err)
	}
	defer second.Close()
	if got := readMeta(second, "database_id"); got != "kept-live-db-id" {
		t.Fatalf("database_id after reopen = %q, want kept-live-db-id", got)
	}
	if got := readMeta(second, "created_at"); got != "2025-11-01T00:00:00Z" {
		t.Fatalf("created_at after reopen = %q, want 2025-11-01T00:00:00Z", got)
	}
}

func TestPrunePreMigrationBackupsSortsByTimestampAndMtime(t *testing.T) {
	dir := t.TempDir()
	files := []struct {
		name  string
		mtime time.Time
	}{
		// Missing timestamp with date-like suffix must fall back to mtime (oldest here), not "24".
		{name: "pre-migration-2026-12-24.sqlite", mtime: time.Unix(1730000000, 0)},
		{name: "pre-migration-v9-1730000001000000000.sqlite", mtime: time.Unix(1730000001, 0)},
		{name: "pre-migration-v10-1730000002000000000.sqlite", mtime: time.Unix(1730000002, 0)},
		{name: "pre-migration-2026-12-17-1730000003000000000.sqlite", mtime: time.Unix(1730000003, 0)},
		{name: "pre-migration-2026-12-24-1730000004000000000.sqlite", mtime: time.Unix(1730000004, 0)},
		// Unparseable timestamp falls back to file mtime (newest here).
		{name: "pre-migration-custom.sqlite", mtime: time.Unix(1730000005, 0)},
		// Unrelated files are left alone.
		{name: "notes.txt", mtime: time.Unix(10, 0)},
	}
	for _, item := range files {
		full := filepath.Join(dir, item.name)
		if err := os.WriteFile(full, []byte("x"), 0o644); err != nil {
			t.Fatalf("write %s: %v", item.name, err)
		}
		if err := os.Chtimes(full, item.mtime, item.mtime); err != nil {
			t.Fatalf("chtimes %s: %v", item.name, err)
		}
	}

	prunePreMigrationBackups(dir, 3)

	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("readdir: %v", err)
	}
	kept := make(map[string]bool, len(entries))
	for _, entry := range entries {
		kept[entry.Name()] = true
	}
	for _, want := range []string{
		"pre-migration-2026-12-17-1730000003000000000.sqlite",
		"pre-migration-2026-12-24-1730000004000000000.sqlite",
		"pre-migration-custom.sqlite",
		"notes.txt",
	} {
		if !kept[want] {
			t.Fatalf("expected %s to be kept; kept=%v", want, kept)
		}
	}
	for _, dropped := range []string{
		"pre-migration-2026-12-24.sqlite",
		"pre-migration-v9-1730000001000000000.sqlite",
		"pre-migration-v10-1730000002000000000.sqlite",
	} {
		if kept[dropped] {
			t.Fatalf("expected legacy older backup %s to be pruned; kept=%v", dropped, kept)
		}
	}
}
