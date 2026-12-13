// Store-level tests for workbench script persistence, v7-to-v8 schema migration,
// scope filtering, optimistic version locking, and idempotent batch import.

package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestOpenMigratesPreV8DatabaseWithWorkbenchScriptsTable(t *testing.T) {
	path := filepath.Join(t.TempDir(), "v7.db")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("open v7 db: %v", err)
	}
	const v7Schema = `
CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    grp TEXT NOT NULL DEFAULT 'Default',
    archived INTEGER NOT NULL DEFAULT 0,
    charter TEXT NOT NULL DEFAULT '',
    composer TEXT NOT NULL DEFAULT '',
    level TEXT NOT NULL DEFAULT '',
    note_count INTEGER NOT NULL DEFAULT 0,
    event_count INTEGER NOT NULL DEFAULT 0,
    edit_seconds INTEGER NOT NULL DEFAULT 0,
    chart TEXT NOT NULL DEFAULT '{}',
    chart_index TEXT NOT NULL DEFAULT '',
    size INTEGER NOT NULL DEFAULT 0,
    revision INTEGER NOT NULL DEFAULT 1,
    chart_hash TEXT NOT NULL DEFAULT '',
    view_state TEXT NOT NULL DEFAULT '{}',
    asset_folders TEXT NOT NULL DEFAULT '[]',
    background TEXT NOT NULL DEFAULT '',
    thumbnail TEXT NOT NULL DEFAULT '',
    song TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE revisions (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    label TEXT NOT NULL DEFAULT '',
    chart TEXT NOT NULL DEFAULT '{}',
    chart_index TEXT NOT NULL DEFAULT '',
    size INTEGER NOT NULL DEFAULT 0,
    chart_hash TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);
CREATE TABLE chart_snapshots (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    parent_id TEXT REFERENCES chart_snapshots(id) ON DELETE SET NULL,
    reason TEXT NOT NULL DEFAULT 'auto',
    label TEXT NOT NULL DEFAULT '',
    chart TEXT NOT NULL DEFAULT '{}',
    size INTEGER NOT NULL DEFAULT 0,
    chart_hash TEXT NOT NULL DEFAULT '',
    note_count INTEGER NOT NULL DEFAULT 0,
    event_count INTEGER NOT NULL DEFAULT 0,
    edit_seconds INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);
CREATE TABLE assets (
    hash TEXT PRIMARY KEY,
    size INTEGER NOT NULL,
    bytes BLOB NOT NULL,
    created_at TEXT NOT NULL,
    staged_at TEXT NOT NULL DEFAULT '',
    staged_by TEXT NOT NULL DEFAULT ''
);
INSERT INTO projects (id, name, created_at, updated_at)
VALUES ('proj-1', 'Existing', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
PRAGMA application_id = 1380992338;
PRAGMA user_version = 7;
`
	if _, err := db.Exec(v7Schema); err != nil {
		_ = db.Close()
		t.Fatalf("seed v7 db: %v", err)
	}
	_ = db.Close()

	s, err := Open(path)
	if err != nil {
		t.Fatalf("open migrated store: %v", err)
	}
	defer func() { _ = s.Close() }()

	ctx := context.Background()
	var version int
	if err := s.db.QueryRowContext(ctx, "PRAGMA user_version").Scan(&version); err != nil {
		t.Fatal(err)
	}
	if version != 8 {
		t.Fatalf("user_version = %d, want 8", version)
	}

	var tableCount int
	if err := s.db.QueryRowContext(
		ctx,
		`SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'workbench_scripts'`,
	).Scan(&tableCount); err != nil {
		t.Fatal(err)
	}
	if tableCount != 1 {
		t.Fatalf("workbench_scripts table count = %d, want 1", tableCount)
	}

	var indexCount int
	if err := s.db.QueryRowContext(
		ctx,
		`SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = 'idx_workbench_scripts_scope'`,
	).Scan(&indexCount); err != nil {
		t.Fatal(err)
	}
	if indexCount != 1 {
		t.Fatalf("idx_workbench_scripts_scope index count = %d, want 1", indexCount)
	}

	// Verify existing project survived and workbench scripts work immediately.
	if _, err := s.GetProjectSummary(ctx, "proj-1"); err != nil {
		t.Fatalf("existing project missing after migration: %v", err)
	}
	saved, created, err := s.UpsertWorkbenchScript(ctx, WorkbenchScriptInput{
		ID:      "migrated-script",
		Name:    "Migrated",
		Scope:   WorkbenchScopeGlobal,
		Program: json.RawMessage(`{"steps":[]}`),
	})
	if err != nil || !created || saved.Version != 1 {
		t.Fatalf("upsert after migration = (%#v, %v, %v)", saved, created, err)
	}

	backups, err := filepath.Glob(filepath.Join(filepath.Dir(path), "backups", "pre-migration", "pre-migration-v7-*.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	if len(backups) != 1 {
		t.Fatalf("pre-migration v7 backups = %d, want 1", len(backups))
	}
}

func TestWorkbenchScriptsCRUDValidationAndOptimisticLocking(t *testing.T) {
	s := testStore(t)
	ctx := context.Background()

	// Empty list returns non-nil slice.
	initial, err := s.ListWorkbenchScripts(ctx, WorkbenchScriptFilter{})
	if err != nil {
		t.Fatalf("initial list: %v", err)
	}
	if initial == nil || len(initial) != 0 {
		t.Fatalf("initial list = %#v, want non-nil empty slice", initial)
	}

	// Missing get/delete report ErrNotFound.
	if _, err := s.GetWorkbenchScript(ctx, "missing"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("get missing = %v, want ErrNotFound", err)
	}
	if err := s.DeleteWorkbenchScript(ctx, "missing"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("delete missing = %v, want ErrNotFound", err)
	}

	// Validation cases.
	invalidCases := []struct {
		name  string
		input WorkbenchScriptInput
	}{
		{"blank id", WorkbenchScriptInput{Name: "A", Scope: WorkbenchScopeGlobal, Program: json.RawMessage(`{}`)}},
		{"blank name", WorkbenchScriptInput{ID: "a", Scope: WorkbenchScopeGlobal, Program: json.RawMessage(`{}`)}},
		{"invalid scope", WorkbenchScriptInput{ID: "a", Name: "A", Scope: "workspace", Program: json.RawMessage(`{}`)}},
		{"project scope without projectId", WorkbenchScriptInput{ID: "a", Name: "A", Scope: WorkbenchScopeProject, Program: json.RawMessage(`{}`)}},
		{"missing program", WorkbenchScriptInput{ID: "a", Name: "A", Scope: WorkbenchScopeGlobal}},
		{"invalid program json", WorkbenchScriptInput{ID: "a", Name: "A", Scope: WorkbenchScopeGlobal, Program: json.RawMessage(`{bad`)}},
		{"non-object program", WorkbenchScriptInput{ID: "a", Name: "A", Scope: WorkbenchScopeGlobal, Program: json.RawMessage(`[]`)}},
		{"invalid parameters json", WorkbenchScriptInput{ID: "a", Name: "A", Scope: WorkbenchScopeGlobal, Program: json.RawMessage(`{}`), Parameters: json.RawMessage(`123`)}},
		{"invalid triggers json", WorkbenchScriptInput{ID: "a", Name: "A", Scope: WorkbenchScopeGlobal, Program: json.RawMessage(`{}`), Triggers: json.RawMessage(`{}`)}},
		{"invalid origin", WorkbenchScriptInput{ID: "a", Name: "A", Scope: WorkbenchScopeGlobal, Program: json.RawMessage(`{}`), Origin: "external"}},
		{"invalid createdAt", WorkbenchScriptInput{ID: "a", Name: "A", Scope: WorkbenchScopeGlobal, Program: json.RawMessage(`{}`), CreatedAt: "not-a-time"}},
		{"invalid updatedAt", WorkbenchScriptInput{ID: "a", Name: "A", Scope: WorkbenchScopeGlobal, Program: json.RawMessage(`{}`), UpdatedAt: "2026-99-99"}},
	}
	for _, tc := range invalidCases {
		if _, _, err := s.UpsertWorkbenchScript(ctx, tc.input); !errors.Is(err, ErrInvalidWorkbenchScript) {
			t.Fatalf("%s: err = %v, want ErrInvalidWorkbenchScript", tc.name, err)
		}
	}

	// Create global script; stray projectId is forced empty and parameters default to [].
	createdScript, created, err := s.UpsertWorkbenchScript(ctx, WorkbenchScriptInput{
		ID:          "script-1",
		Name:        "Wave Generator",
		Description: "Adds sine wave events",
		Scope:       WorkbenchScopeGlobal,
		ProjectID:   "ignored-for-global",
		Folder:      "Effects",
		Program:     json.RawMessage(`{ "steps" : [ {"kind": "notice"} ] }`),
		CreatedAt:   "2026-01-01T00:00:00Z",
		UpdatedAt:   "2026-01-01T00:00:00Z",
	})
	if err != nil {
		t.Fatalf("create script: %v", err)
	}
	if !created {
		t.Fatal("created = false, want true")
	}
	if createdScript.Version != 1 || createdScript.ProjectID != "" {
		t.Fatalf("created script = %#v", createdScript)
	}
	if string(createdScript.Parameters) != "[]" {
		t.Fatalf("default parameters = %s, want []", createdScript.Parameters)
	}
	if string(createdScript.Program) != `{"steps":[{"kind":"notice"}]}` {
		t.Fatalf("compacted program = %s", createdScript.Program)
	}

	fetched, err := s.GetWorkbenchScript(ctx, "script-1")
	if err != nil {
		t.Fatalf("get script: %v", err)
	}
	if !reflect.DeepEqual(fetched, createdScript) {
		t.Fatalf("fetched = %#v, want %#v", fetched, createdScript)
	}

	// Optimistic lock mismatch rejects update without modifying stored row.
	staleVersion := 2
	if _, _, err := s.UpsertWorkbenchScript(ctx, WorkbenchScriptInput{
		ID:              "script-1",
		Name:            "Stale Update",
		Scope:           WorkbenchScopeGlobal,
		Program:         json.RawMessage(`{"steps":[]}`),
		ExpectedVersion: &staleVersion,
	}); err == nil {
		t.Fatal("expected version conflict error")
	} else {
		var conflict *VersionConflictError
		if !errors.As(err, &conflict) || conflict.CurrentVersion != 1 {
			t.Fatalf("err = %v, want VersionConflictError{CurrentVersion: 1}", err)
		}
	}

	// Matching ExpectedVersion updates, bumps version to 2, and preserves created_at.
	expectedVersion := 1
	updated, created, err := s.UpsertWorkbenchScript(ctx, WorkbenchScriptInput{
		ID:              "script-1",
		Name:            "Wave Generator v2",
		Description:     "Updated description",
		Scope:           WorkbenchScopeGlobal,
		Folder:          "Effects/V2",
		Program:         json.RawMessage(`{"steps":[{"kind":"define"}]}`),
		Parameters:      json.RawMessage(`[{"name":"amp","type":"number"}]`),
		ExpectedVersion: &expectedVersion,
		CreatedAt:       "2026-05-05T00:00:00Z", // must be ignored on update
		UpdatedAt:       "2026-02-01T00:00:00Z",
	})
	if err != nil {
		t.Fatalf("update script: %v", err)
	}
	if created {
		t.Fatal("created = true on update, want false")
	}
	if updated.Version != 2 {
		t.Fatalf("updated version = %d, want 2", updated.Version)
	}
	if updated.CreatedAt != "2026-01-01T00:00:00Z" {
		t.Fatalf("createdAt changed to %q, want preserved 2026-01-01T00:00:00Z", updated.CreatedAt)
	}
	if updated.UpdatedAt != "2026-02-01T00:00:00Z" {
		t.Fatalf("updatedAt = %q, want 2026-02-01T00:00:00Z", updated.UpdatedAt)
	}

	// Delete removes the row.
	if err := s.DeleteWorkbenchScript(ctx, "script-1"); err != nil {
		t.Fatalf("delete script: %v", err)
	}
	if _, err := s.GetWorkbenchScript(ctx, "script-1"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("get after delete = %v, want ErrNotFound", err)
	}
}

func TestWorkbenchScriptsFilteringAndOrdering(t *testing.T) {
	s := testStore(t)
	ctx := context.Background()

	seed := []WorkbenchScriptInput{
		{ID: "g-old", Name: "G Old", Scope: WorkbenchScopeGlobal, Program: json.RawMessage(`{"steps":[]}`), UpdatedAt: "2026-01-01T00:00:00Z"},
		{ID: "g-new", Name: "G New", Scope: WorkbenchScopeGlobal, Program: json.RawMessage(`{"steps":[]}`), UpdatedAt: "2026-01-03T00:00:00Z"},
		{ID: "p1-b", Name: "P1 B", Scope: WorkbenchScopeProject, ProjectID: "proj-1", Program: json.RawMessage(`{"steps":[]}`), UpdatedAt: "2026-01-02T00:00:00Z"},
		{ID: "p1-a", Name: "P1 A", Scope: WorkbenchScopeProject, ProjectID: "proj-1", Program: json.RawMessage(`{"steps":[]}`), UpdatedAt: "2026-01-02T00:00:00Z"},
		{ID: "p2-only", Name: "P2 Only", Scope: WorkbenchScopeProject, ProjectID: "proj-2", Program: json.RawMessage(`{"steps":[]}`), UpdatedAt: "2026-01-04T00:00:00Z"},
	}
	for _, item := range seed {
		if _, _, err := s.UpsertWorkbenchScript(ctx, item); err != nil {
			t.Fatalf("seed %s: %v", item.ID, err)
		}
	}

	ids := func(filter WorkbenchScriptFilter) []string {
		t.Helper()
		list, err := s.ListWorkbenchScripts(ctx, filter)
		if err != nil {
			t.Fatalf("list %#v: %v", filter, err)
		}
		out := make([]string, len(list))
		for i, item := range list {
			out[i] = item.ID
		}
		return out
	}

	if got := ids(WorkbenchScriptFilter{}); !reflect.DeepEqual(got, []string{"p2-only", "g-new", "p1-a", "p1-b", "g-old"}) {
		t.Fatalf("all = %#v", got)
	}
	if got := ids(WorkbenchScriptFilter{Scope: WorkbenchScopeGlobal}); !reflect.DeepEqual(got, []string{"g-new", "g-old"}) {
		t.Fatalf("global = %#v", got)
	}
	if got := ids(WorkbenchScriptFilter{Scope: WorkbenchScopeProject}); !reflect.DeepEqual(got, []string{"p2-only", "p1-a", "p1-b"}) {
		t.Fatalf("project all = %#v", got)
	}
	if got := ids(WorkbenchScriptFilter{Scope: WorkbenchScopeProject, ProjectID: "proj-1"}); !reflect.DeepEqual(got, []string{"p1-a", "p1-b"}) {
		t.Fatalf("project proj-1 = %#v", got)
	}
	if got := ids(WorkbenchScriptFilter{ProjectID: "proj-1"}); !reflect.DeepEqual(got, []string{"g-new", "p1-a", "p1-b", "g-old"}) {
		t.Fatalf("scope empty + proj-1 = %#v", got)
	}
	if _, err := s.ListWorkbenchScripts(ctx, WorkbenchScriptFilter{Scope: "bad"}); !errors.Is(err, ErrInvalidWorkbenchScript) {
		t.Fatalf("invalid filter scope err = %v, want ErrInvalidWorkbenchScript", err)
	}
}

func TestImportWorkbenchScriptsIsTransactionalAndIdempotent(t *testing.T) {
	s := testStore(t)
	ctx := context.Background()

	batch := []WorkbenchScriptInput{
		{
			ID:        "imp-1",
			Name:      "First",
			Scope:     WorkbenchScopeGlobal,
			Program:   json.RawMessage(`{"steps":[{"kind":"a"}]}`),
			Version:   2,
			CreatedAt: "2026-01-01T00:00:00Z",
			UpdatedAt: "2026-01-02T00:00:00Z",
		},
		{
			ID:        "imp-2",
			Name:      "Legacy No Version",
			Scope:     WorkbenchScopeProject,
			ProjectID: "proj-x",
			Program:   json.RawMessage(`{"steps":[{"kind":"b"}]}`),
		},
	}

	first, err := s.ImportWorkbenchScripts(ctx, batch)
	if err != nil {
		t.Fatalf("first import: %v", err)
	}
	if first.Total != 2 || len(first.Imported) != 2 || len(first.Skipped) != 0 {
		t.Fatalf("first import result = %#v", first)
	}

	// Re-importing the exact same batch skips everything idempotently.
	second, err := s.ImportWorkbenchScripts(ctx, batch)
	if err != nil {
		t.Fatalf("second import: %v", err)
	}
	if second.Total != 2 || len(second.Imported) != 0 || !reflect.DeepEqual(second.Skipped, []string{"imp-1", "imp-2"}) {
		t.Fatalf("second import result = %#v", second)
	}

	// Never overwrite higher stored version OR newer stored updatedAt OR zero incoming version.
	staleAttempts := []WorkbenchScriptInput{
		{
			ID:        "imp-1",
			Name:      "Lower Version Newer Time",
			Scope:     WorkbenchScopeGlobal,
			Program:   json.RawMessage(`{"steps":[{"kind":"stale"}]}`),
			Version:   1,
			UpdatedAt: "2026-02-01T00:00:00Z",
		},
		{
			ID:        "imp-1",
			Name:      "Higher Version Older Time",
			Scope:     WorkbenchScopeGlobal,
			Program:   json.RawMessage(`{"steps":[{"kind":"stale"}]}`),
			Version:   5,
			UpdatedAt: "2026-01-01T00:00:00Z",
		},
		{
			ID:        "imp-1",
			Name:      "Zero Version",
			Scope:     WorkbenchScopeGlobal,
			Program:   json.RawMessage(`{"steps":[{"kind":"stale"}]}`),
			Version:   0,
			UpdatedAt: "2026-03-01T00:00:00Z",
		},
	}
	staleRes, err := s.ImportWorkbenchScripts(ctx, staleAttempts)
	if err != nil {
		t.Fatalf("stale import: %v", err)
	}
	if len(staleRes.Imported) != 0 || len(staleRes.Skipped) != 3 {
		t.Fatalf("stale import result = %#v", staleRes)
	}
	still, err := s.GetWorkbenchScript(ctx, "imp-1")
	if err != nil || still.Name != "First" || still.Version != 2 {
		t.Fatalf("imp-1 was unexpectedly overwritten: %#v, %v", still, err)
	}

	// Strictly newer version and timestamp updates the existing row while preserving created_at.
	newerRes, err := s.ImportWorkbenchScripts(ctx, []WorkbenchScriptInput{
		{
			ID:        "imp-1",
			Name:      "Upgraded",
			Scope:     WorkbenchScopeGlobal,
			Program:   json.RawMessage(`{"steps":[{"kind":"upgraded"}]}`),
			Version:   3,
			CreatedAt: "2026-05-05T00:00:00Z",
			UpdatedAt: "2026-01-05T00:00:00Z",
		},
	})
	if err != nil {
		t.Fatalf("newer import: %v", err)
	}
	if len(newerRes.Imported) != 1 || newerRes.Imported[0].Name != "Upgraded" ||
		newerRes.Imported[0].Version != 3 || newerRes.Imported[0].CreatedAt != "2026-01-01T00:00:00Z" {
		t.Fatalf("newer import result = %#v", newerRes)
	}

	// An invalid entry aborts the entire batch transactionally.
	_, err = s.ImportWorkbenchScripts(ctx, []WorkbenchScriptInput{
		{
			ID:      "imp-rollback",
			Name:    "Should Rollback",
			Scope:   WorkbenchScopeGlobal,
			Program: json.RawMessage(`{"steps":[]}`),
		},
		{
			ID:      "imp-bad",
			Name:    "Broken",
			Scope:   WorkbenchScopeProject,
			Program: json.RawMessage(`{"steps":[]}`), // missing projectId
		},
	})
	if !errors.Is(err, ErrInvalidWorkbenchScript) {
		t.Fatalf("invalid batch err = %v, want ErrInvalidWorkbenchScript", err)
	}
	if _, err := s.GetWorkbenchScript(ctx, "imp-rollback"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("imp-rollback leaked past failed batch: %v", err)
	}
}

func TestWorkbenchScriptsSchemaCompatHardeningCascadeAndPagination(t *testing.T) {
	s := testStore(t)
	ctx := context.Background()

	// 1. Object parameters (ExtensionParameterSchema), triggers array, and AI origin round-trip.
	saved, created, err := s.UpsertWorkbenchScript(ctx, WorkbenchScriptInput{
		ID:         "schema-470",
		Name:       "Schema Compat",
		Scope:      WorkbenchScopeGlobal,
		Program:    json.RawMessage(`{"steps":[{"kind":"notice"}]}`),
		Parameters: json.RawMessage(`{"type":"object","properties":{"amp":{"type":"number"}}}`),
		Triggers:   json.RawMessage(`[{"kind":"manual"}]`),
		Origin:     WorkbenchOriginAI,
	})
	if err != nil || !created {
		t.Fatalf("create schema-compat script = (%#v, %v, %v)", saved, created, err)
	}
	if string(saved.Parameters) != `{"type":"object","properties":{"amp":{"type":"number"}}}` {
		t.Fatalf("object parameters = %s", saved.Parameters)
	}
	if string(saved.Triggers) != `[{"kind":"manual"}]` {
		t.Fatalf("triggers = %s", saved.Triggers)
	}
	if saved.Origin != WorkbenchOriginAI {
		t.Fatalf("origin = %q, want %q", saved.Origin, WorkbenchOriginAI)
	}

	// 2. expectedVersion > 0 on a missing/deleted row returns VersionConflictError{CurrentVersion: 0}
	// instead of silently resurrecting it as version 1; negative expectedVersion is rejected.
	missingVer := 2
	if _, _, err := s.UpsertWorkbenchScript(ctx, WorkbenchScriptInput{
		ID:              "never-existed",
		Name:            "Should Not Resurrect",
		Scope:           WorkbenchScopeGlobal,
		Program:         json.RawMessage(`{"steps":[]}`),
		ExpectedVersion: &missingVer,
	}); err == nil {
		t.Fatal("expected version conflict for missing row with expectedVersion > 0")
	} else {
		var conflict *VersionConflictError
		if !errors.As(err, &conflict) || conflict.CurrentVersion != 0 {
			t.Fatalf("err = %v, want VersionConflictError{CurrentVersion: 0}", err)
		}
	}
	if _, err := s.GetWorkbenchScript(ctx, "never-existed"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("missing row was resurrected: %v", err)
	}

	negVer := -1
	if _, _, err := s.UpsertWorkbenchScript(ctx, WorkbenchScriptInput{
		ID:              "neg-ver",
		Name:            "Neg",
		Scope:           WorkbenchScopeGlobal,
		Program:         json.RawMessage(`{"steps":[]}`),
		ExpectedVersion: &negVer,
	}); !errors.Is(err, ErrInvalidWorkbenchScript) {
		t.Fatalf("negative expectedVersion err = %v, want ErrInvalidWorkbenchScript", err)
	}

	// 3. Field and batch size caps are enforced.
	if _, _, err := s.UpsertWorkbenchScript(ctx, WorkbenchScriptInput{
		ID:      "too-long-name",
		Name:    strings.Repeat("a", MaxWorkbenchScriptNameBytes+1),
		Scope:   WorkbenchScopeGlobal,
		Program: json.RawMessage(`{"steps":[]}`),
	}); !errors.Is(err, ErrInvalidWorkbenchScript) {
		t.Fatalf("oversized name err = %v, want ErrInvalidWorkbenchScript", err)
	}
	oversizedBatch := make([]WorkbenchScriptInput, MaxWorkbenchImportBatchSize+1)
	for i := range oversizedBatch {
		oversizedBatch[i] = WorkbenchScriptInput{
			ID:      "b",
			Name:    "B",
			Scope:   WorkbenchScopeGlobal,
			Program: json.RawMessage(`{"steps":[]}`),
		}
	}
	if _, err := s.ImportWorkbenchScripts(ctx, oversizedBatch); !errors.Is(err, ErrInvalidWorkbenchScript) {
		t.Fatalf("oversized batch err = %v, want ErrInvalidWorkbenchScript", err)
	}

	// 4. Same-version import with newer timestamp is skipped (consistent >= rule with TS).
	if _, err := s.ImportWorkbenchScripts(ctx, []WorkbenchScriptInput{{
		ID:        "same-ver",
		Name:      "Initial",
		Scope:     WorkbenchScopeGlobal,
		Program:   json.RawMessage(`{"steps":[]}`),
		Version:   2,
		CreatedAt: "2026-01-01T00:00:00Z",
		UpdatedAt: "2026-01-01T00:00:00Z",
	}}); err != nil {
		t.Fatal(err)
	}
	sameVerRes, err := s.ImportWorkbenchScripts(ctx, []WorkbenchScriptInput{{
		ID:        "same-ver",
		Name:      "Should Skip",
		Scope:     WorkbenchScopeGlobal,
		Program:   json.RawMessage(`{"steps":[{"kind":"x"}]}`),
		Version:   2,
		UpdatedAt: "2026-06-01T00:00:00Z",
	}})
	if err != nil {
		t.Fatal(err)
	}
	if len(sameVerRes.Imported) != 0 || !reflect.DeepEqual(sameVerRes.Skipped, []string{"same-ver"}) {
		t.Fatalf("same-version import result = %#v, want skipped", sameVerRes)
	}

	// 5. Pagination (limit + offset) works and negative values are rejected.
	paged, err := s.ListWorkbenchScripts(ctx, WorkbenchScriptFilter{Limit: 1, Offset: 1})
	if err != nil || len(paged) != 1 {
		t.Fatalf("paged list = (%#v, %v), want 1 item", paged, err)
	}
	if _, err := s.ListWorkbenchScripts(ctx, WorkbenchScriptFilter{Limit: -1}); !errors.Is(err, ErrInvalidWorkbenchScript) {
		t.Fatalf("negative limit err = %v, want ErrInvalidWorkbenchScript", err)
	}
	if _, err := s.ListWorkbenchScripts(ctx, WorkbenchScriptFilter{Offset: -1}); !errors.Is(err, ErrInvalidWorkbenchScript) {
		t.Fatalf("negative offset err = %v, want ErrInvalidWorkbenchScript", err)
	}

	// 6. DeleteProject cascades project-scoped scripts while keeping global and other projects' scripts.
	projA, err := s.CreateProject(ctx, CreateProjectInput{
		Name:  "Project A",
		Chart: json.RawMessage(`{"META":{"name":"A"},"BPMList":[],"judgeLineList":[]}`),
	})
	if err != nil {
		t.Fatal(err)
	}
	projB, err := s.CreateProject(ctx, CreateProjectInput{
		Name:  "Project B",
		Chart: json.RawMessage(`{"META":{"name":"B"},"BPMList":[],"judgeLineList":[]}`),
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, sc := range []WorkbenchScriptInput{
		{ID: "cascade-a", Name: "A Script", Scope: WorkbenchScopeProject, ProjectID: projA.ID, Program: json.RawMessage(`{"steps":[]}`)},
		{ID: "keep-b", Name: "B Script", Scope: WorkbenchScopeProject, ProjectID: projB.ID, Program: json.RawMessage(`{"steps":[]}`)},
		{ID: "keep-global", Name: "G Script", Scope: WorkbenchScopeGlobal, Program: json.RawMessage(`{"steps":[]}`)},
	} {
		if _, _, err := s.UpsertWorkbenchScript(ctx, sc); err != nil {
			t.Fatalf("seed %s: %v", sc.ID, err)
		}
	}
	if err := s.DeleteProject(ctx, projA.ID); err != nil {
		t.Fatalf("delete projA: %v", err)
	}
	if _, err := s.GetWorkbenchScript(ctx, "cascade-a"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("cascade-a survived project delete: %v", err)
	}
	if _, err := s.GetWorkbenchScript(ctx, "keep-b"); err != nil {
		t.Fatalf("keep-b unexpectedly removed: %v", err)
	}
	if _, err := s.GetWorkbenchScript(ctx, "keep-global"); err != nil {
		t.Fatalf("keep-global unexpectedly removed: %v", err)
	}
}

func TestOpenAdditivelyMigratesEarlyV8WorkbenchScriptsColumns(t *testing.T) {
	path := filepath.Join(t.TempDir(), "early-v8.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	_ = s.Close()

	// Replace workbench_scripts with an earlier v8 table lacking triggers_json and origin.
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	const legacyV8 = `
DROP TABLE workbench_scripts;
CREATE TABLE workbench_scripts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    scope TEXT NOT NULL CHECK (scope IN ('global', 'project')),
    project_id TEXT NOT NULL DEFAULT '',
    folder TEXT NOT NULL DEFAULT '',
    program_json TEXT NOT NULL,
    parameters_json TEXT NOT NULL DEFAULT '[]',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
INSERT INTO workbench_scripts (id, name, scope, project_id, folder, program_json, parameters_json, version, created_at, updated_at)
VALUES ('legacy-row', 'Legacy', 'global', '', '', '{"steps":[]}', '[]', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
`
	if _, err := db.Exec(legacyV8); err != nil {
		_ = db.Close()
		t.Fatalf("downgrade workbench_scripts table: %v", err)
	}
	_ = db.Close()

	reopened, err := Open(path)
	if err != nil {
		t.Fatalf("reopen early-v8 db: %v", err)
	}
	defer func() { _ = reopened.Close() }()

	got, err := reopened.GetWorkbenchScript(context.Background(), "legacy-row")
	if err != nil {
		t.Fatalf("get legacy row after additive migration: %v", err)
	}
	if string(got.Triggers) != "[]" || got.Origin != WorkbenchOriginUser {
		t.Fatalf("legacy row defaults = (triggers=%s, origin=%q), want ([], user)", got.Triggers, got.Origin)
	}
}
