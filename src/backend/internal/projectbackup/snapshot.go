// Snapshot construction: a consistent read transaction is turned into
// content-addressed project, revision, and preference objects.
package projectbackup

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
)

type projectRow struct {
	ID           string
	Name         string
	Group        string
	Charter      string
	Composer     string
	Level        string
	Background   string
	Thumbnail    string
	Song         string
	NoteCount    int
	EventCount   int
	EditSeconds  int
	Revision     int
	ViewState    json.RawMessage
	AssetFolders json.RawMessage
	CreatedAt    string
	UpdatedAt    string
	ChartHash    string
}

type revisionRow struct {
	ID        string
	ProjectID string
	Label     string
	ChartHash string
	Size      int64
	CreatedAt string
}

// snapshotIndex keeps immutable references and the change key for the last
// published snapshot. The first snapshot after a restart uses the full path;
// later snapshots materialize only projects whose key changed.
type snapshotIndex struct {
	commitID        string
	tree            ObjectRef
	preferences     ObjectRef
	preferencesHash string
	projects        map[string]cachedProject
}

type cachedProject struct {
	changeKey string
	manifest  ObjectRef
	refs      []ObjectRef
	assets    int
	revisions int
}

func projectChangeKey(project projectRow, revisions []revisionRow) string {
	revisionSummary := make([][5]any, 0, len(revisions))
	for _, revision := range revisions {
		revisionSummary = append(revisionSummary, [5]any{
			revision.ID, revision.Label, revision.ChartHash, revision.Size, revision.CreatedAt,
		})
	}
	value, _ := json.Marshal([]any{
		project.ID, project.Name, project.Group, project.Charter,
		project.Composer, project.Level, project.Background, project.Thumbnail, project.Song,
		project.NoteCount, project.EventCount, project.EditSeconds, project.Revision,
		string(project.ViewState), string(project.AssetFolders), project.CreatedAt,
		project.UpdatedAt, project.ChartHash, revisionSummary,
	})
	return string(value)
}

// snapshotLocked builds and publishes one commit. The caller holds s.mu.
func (s *Service) snapshotLocked(ctx context.Context, reason string) (*headResult, error) {
	commit, index, err := s.buildCommit(ctx, reason)
	if err != nil {
		return nil, err
	}
	ref, _, err := s.objects.writeJSON(kindCommit, commit)
	if err != nil {
		return nil, fmt.Errorf("write commit: %w", err)
	}
	if _, err := s.writeRef(ref.Hash); err != nil {
		return nil, fmt.Errorf("write ref: %w", err)
	}
	index.commitID = ref.Hash
	s.snapshotIndex = index
	return &headResult{commitID: ref.Hash, commit: commit}, nil
}

// buildCommit reads the project and returns a commit whose referenced objects
// have already been published.
func (s *Service) buildCommit(ctx context.Context, reason string) (*Commit, *snapshotIndex, error) {
	s.objects.cleanTemp()
	parent := ""
	if head, err := s.readHead(ctx); err == nil && head != nil {
		parent = head.commitID
	}
	if s.snapshotIndex != nil && s.snapshotIndex.commitID == parent {
		return s.buildIncrementalCommit(ctx, reason, parent)
	}
	return s.buildFullCommit(ctx, reason, parent)
}

// buildFullCommit is the safe baseline used for the first snapshot in a
// process. It also seeds the in-process incremental index.
func (s *Service) buildFullCommit(ctx context.Context, reason, parent string) (*Commit, *snapshotIndex, error) {
	tx, err := s.readDB.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, nil, fmt.Errorf("begin project read: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	databaseID := s.databaseID(ctx, tx)
	preferencesRaw := s.preferences(ctx, tx)
	portable, err := portablePreferences(preferencesRaw)
	if err != nil {
		return nil, nil, err
	}
	preferencesRef, _, err := s.objects.writeJSON(kindPreferences, json.RawMessage(portable))
	if err != nil {
		return nil, nil, fmt.Errorf("write preferences: %w", err)
	}

	projects, err := s.projectRows(ctx, tx)
	if err != nil {
		return nil, nil, err
	}
	projectAssets, err := s.projectAssetMap(ctx, tx)
	if err != nil {
		return nil, nil, err
	}
	revisions, err := s.revisionRows(ctx, tx)
	if err != nil {
		return nil, nil, err
	}
	revisionAssets, err := s.revisionAssetMap(ctx, tx)
	if err != nil {
		return nil, nil, err
	}

	seen := make(map[string]int64)
	stats := SnapshotStats{Projects: len(projects)}
	add := func(ref ObjectRef) {
		key := ref.Hash
		if _, ok := seen[key]; !ok {
			seen[key] = ref.Size
			stats.Objects++
			stats.RawBytes += ref.Size
		}
	}
	add(preferencesRef)

	byProjectRevisionRows := make(map[string][]revisionRow)
	byProjectRevisions := make(map[string][]RevisionRecord)
	byProjectRefs := make(map[string][]ObjectRef)
	for _, revision := range revisions {
		byProjectRevisionRows[revision.ProjectID] = append(byProjectRevisionRows[revision.ProjectID], revision)
		chart, err := s.revisionChart(ctx, tx, revision)
		if err != nil {
			return nil, nil, err
		}
		add(chart)
		assets := make([]AssetRef, 0, len(revisionAssets[revision.ID]))
		for _, asset := range revisionAssets[revision.ID] {
			ref, err := s.assetRef(ctx, tx, asset.Hash)
			if err != nil {
				return nil, nil, err
			}
			add(ref)
			assets = append(assets, AssetRef{
				Name:     asset.Name,
				Hash:     ref.Hash,
				Encoding: ref.Encoding,
				Size:     ref.Size,
			})
		}
		byProjectRevisions[revision.ProjectID] = append(byProjectRevisions[revision.ProjectID], RevisionRecord{
			ID:        revision.ID,
			Label:     revision.Label,
			CreatedAt: revision.CreatedAt,
			Size:      revision.Size,
			Chart:     chart,
			Assets:    assets,
		})
		byProjectRefs[revision.ProjectID] = append(byProjectRefs[revision.ProjectID], chart)
		for _, asset := range assets {
			byProjectRefs[revision.ProjectID] = append(byProjectRefs[revision.ProjectID], ObjectRef{
				Hash: asset.Hash, Encoding: asset.Encoding, Size: asset.Size,
			})
		}
		stats.Revisions++
	}

	tree := Tree{Format: TreeFormat, Version: 1, Projects: make([]TreeItem, 0, len(projects))}
	index := &snapshotIndex{
		preferences:     preferencesRef,
		preferencesHash: hashBytes(portable),
		projects:        make(map[string]cachedProject, len(projects)),
	}
	for _, project := range projects {
		chart, err := s.projectChart(ctx, tx, project)
		if err != nil {
			return nil, nil, err
		}
		projectRefs := append([]ObjectRef{}, byProjectRefs[project.ID]...)
		projectRefs = append(projectRefs, chart)
		add(chart)
		assets := make([]AssetRef, 0, len(projectAssets[project.ID]))
		for _, asset := range projectAssets[project.ID] {
			ref, err := s.assetRef(ctx, tx, asset.Hash)
			if err != nil {
				return nil, nil, err
			}
			add(ref)
			assets = append(assets, AssetRef{
				Name:     asset.Name,
				Hash:     ref.Hash,
				Encoding: ref.Encoding,
				Size:     ref.Size,
			})
			projectRefs = append(projectRefs, ref)
			stats.Assets++
		}
		revisionSet := RevisionSet{
			Format:    RevisionsFormat,
			Version:   1,
			ProjectID: project.ID,
			Revisions: byProjectRevisions[project.ID],
		}
		if revisionSet.Revisions == nil {
			revisionSet.Revisions = []RevisionRecord{}
		}
		revisionsRef, _, err := s.objects.writeJSON(kindRevisions, revisionSet)
		if err != nil {
			return nil, nil, fmt.Errorf("write revisions for %s: %w", project.ID, err)
		}
		projectRefs = append(projectRefs, revisionsRef)
		add(revisionsRef)
		manifest := ProjectManifest{
			Format:       ProjectFormat,
			Version:      1,
			ID:           project.ID,
			Name:         project.Name,
			Group:        project.Group,
			Charter:      project.Charter,
			Composer:     project.Composer,
			Level:        project.Level,
			Background:   project.Background,
			Thumbnail:    project.Thumbnail,
			Song:         project.Song,
			NoteCount:    project.NoteCount,
			EventCount:   project.EventCount,
			EditSeconds:  project.EditSeconds,
			Revision:     project.Revision,
			ViewState:    validJSON(project.ViewState, "{}"),
			AssetFolders: validJSON(project.AssetFolders, "[]"),
			CreatedAt:    project.CreatedAt,
			UpdatedAt:    project.UpdatedAt,
			Chart:        chart,
			Assets:       assets,
			Revisions:    revisionsRef,
		}
		if manifest.Assets == nil {
			manifest.Assets = []AssetRef{}
		}
		manifestRef, _, err := s.objects.writeJSON(kindProject, manifest)
		if err != nil {
			return nil, nil, fmt.Errorf("write project %s: %w", project.ID, err)
		}
		projectRefs = append(projectRefs, manifestRef)
		index.projects[project.ID] = cachedProject{
			changeKey: projectChangeKey(project, byProjectRevisionRows[project.ID]),
			manifest:  manifestRef,
			refs:      projectRefs,
			assets:    len(assets),
			revisions: len(byProjectRevisions[project.ID]),
		}
		add(manifestRef)
		tree.Projects = append(tree.Projects, TreeItem{ID: project.ID, Manifest: manifestRef})
	}
	sort.Slice(tree.Projects, func(left, right int) bool {
		return tree.Projects[left].ID < tree.Projects[right].ID
	})
	treeRef, _, err := s.objects.writeJSON(kindTree, tree)
	if err != nil {
		return nil, nil, fmt.Errorf("write tree: %w", err)
	}
	index.tree = treeRef
	add(treeRef)

	commit := &Commit{
		Format:           CommitFormat,
		Version:          1,
		Parent:           parent,
		Reason:           reason,
		CreatedAt:        now(),
		SchemaVersion:    SchemaVersion,
		AppVersion:       s.appVersion,
		SourceHost:       s.sourceHost,
		DatabaseID:       databaseID,
		PreferencePolicy: PreferencePolicy,
		Tree:             treeRef,
		Preferences:      preferencesRef,
		Stats:            stats,
	}
	if err := tx.Commit(); err != nil {
		return nil, nil, fmt.Errorf("commit project read: %w", err)
	}
	commit.Stats = snapshotStats(index, treeRef, preferencesRef)
	return commit, index, nil
}

// buildIncrementalCommit reuses immutable project objects whose store change
// key is unchanged. The live project listing is still read so additions and
// deletions remain visible, but chart bytes, assets, revisions, and JSON
// manifests are touched only for changed projects.
func (s *Service) buildIncrementalCommit(ctx context.Context, reason, parent string) (*Commit, *snapshotIndex, error) {
	previous := s.snapshotIndex
	tx, err := s.readDB.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, nil, fmt.Errorf("begin incremental project read: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	databaseID := s.databaseID(ctx, tx)
	portable, err := portablePreferences(s.preferences(ctx, tx))
	if err != nil {
		return nil, nil, err
	}
	preferencesRef := previous.preferences
	if hashBytes(portable) != previous.preferencesHash {
		preferencesRef, _, err = s.objects.writeJSON(kindPreferences, json.RawMessage(portable))
		if err != nil {
			return nil, nil, fmt.Errorf("write preferences: %w", err)
		}
	}

	projects, err := s.projectRows(ctx, tx)
	if err != nil {
		return nil, nil, err
	}
	allRevisions, err := s.revisionRows(ctx, tx)
	if err != nil {
		return nil, nil, err
	}
	byProjectRevisionRows := make(map[string][]revisionRow)
	for _, revision := range allRevisions {
		byProjectRevisionRows[revision.ProjectID] = append(byProjectRevisionRows[revision.ProjectID], revision)
	}
	changed := make(map[string]bool)
	for _, project := range projects {
		old, ok := previous.projects[project.ID]
		changed[project.ID] = !ok || old.changeKey != projectChangeKey(project, byProjectRevisionRows[project.ID])
	}
	changedIDs := make([]string, 0)
	for _, project := range projects {
		if changed[project.ID] {
			changedIDs = append(changedIDs, project.ID)
		}
	}

	next := &snapshotIndex{
		preferences:     preferencesRef,
		preferencesHash: hashBytes(portable),
		projects:        make(map[string]cachedProject, len(projects)),
	}
	for _, project := range projects {
		if old, ok := previous.projects[project.ID]; ok && !changed[project.ID] {
			next.projects[project.ID] = old
		}
	}

	projectAssets := make(map[string][]assetMapping)
	byProjectRevisions := make(map[string][]RevisionRecord)
	byProjectRefs := make(map[string][]ObjectRef)
	if len(changedIDs) > 0 {
		projectAssets, err = s.projectAssetMapForProjects(ctx, tx, changedIDs)
		if err != nil {
			return nil, nil, err
		}
		revisions, err := s.revisionRowsForProjects(ctx, tx, changedIDs)
		if err != nil {
			return nil, nil, err
		}
		revisionIDs := make([]string, 0, len(revisions))
		for _, revision := range revisions {
			revisionIDs = append(revisionIDs, revision.ID)
		}
		revisionAssets, err := s.revisionAssetMapForRevisions(ctx, tx, revisionIDs)
		if err != nil {
			return nil, nil, err
		}
		for _, revision := range revisions {
			chart, err := s.revisionChart(ctx, tx, revision)
			if err != nil {
				return nil, nil, err
			}
			byProjectRefs[revision.ProjectID] = append(byProjectRefs[revision.ProjectID], chart)
			assets := make([]AssetRef, 0, len(revisionAssets[revision.ID]))
			for _, asset := range revisionAssets[revision.ID] {
				ref, err := s.assetRef(ctx, tx, asset.Hash)
				if err != nil {
					return nil, nil, err
				}
				assets = append(assets, AssetRef{Name: asset.Name, Hash: ref.Hash, Encoding: ref.Encoding, Size: ref.Size})
				byProjectRefs[revision.ProjectID] = append(byProjectRefs[revision.ProjectID], ref)
			}
			byProjectRevisions[revision.ProjectID] = append(byProjectRevisions[revision.ProjectID], RevisionRecord{
				ID: revision.ID, Label: revision.Label, CreatedAt: revision.CreatedAt,
				Size: revision.Size, Chart: chart, Assets: assets,
			})
		}
	}

	for _, project := range projects {
		if !changed[project.ID] {
			continue
		}
		chart, err := s.projectChart(ctx, tx, project)
		if err != nil {
			return nil, nil, err
		}
		refs := append([]ObjectRef{}, byProjectRefs[project.ID]...)
		refs = append(refs, chart)
		assets := make([]AssetRef, 0, len(projectAssets[project.ID]))
		for _, asset := range projectAssets[project.ID] {
			ref, err := s.assetRef(ctx, tx, asset.Hash)
			if err != nil {
				return nil, nil, err
			}
			assets = append(assets, AssetRef{Name: asset.Name, Hash: ref.Hash, Encoding: ref.Encoding, Size: ref.Size})
			refs = append(refs, ref)
		}
		revisionSet := RevisionSet{
			Format: RevisionsFormat, Version: 1, ProjectID: project.ID,
			Revisions: byProjectRevisions[project.ID],
		}
		if revisionSet.Revisions == nil {
			revisionSet.Revisions = []RevisionRecord{}
		}
		revisionsRef, _, err := s.objects.writeJSON(kindRevisions, revisionSet)
		if err != nil {
			return nil, nil, fmt.Errorf("write revisions for %s: %w", project.ID, err)
		}
		refs = append(refs, revisionsRef)
		manifest := ProjectManifest{
			Format: ProjectFormat, Version: 1, ID: project.ID, Name: project.Name,
			Group: project.Group, Charter: project.Charter,
			Composer: project.Composer, Level: project.Level, Background: project.Background,
			Thumbnail: project.Thumbnail,
			Song:      project.Song, NoteCount: project.NoteCount, EventCount: project.EventCount,
			EditSeconds: project.EditSeconds, Revision: project.Revision,
			ViewState: validJSON(project.ViewState, "{}"), AssetFolders: validJSON(project.AssetFolders, "[]"),
			CreatedAt: project.CreatedAt, UpdatedAt: project.UpdatedAt, Chart: chart,
			Assets: assets, Revisions: revisionsRef,
		}
		manifestRef, _, err := s.objects.writeJSON(kindProject, manifest)
		if err != nil {
			return nil, nil, fmt.Errorf("write project %s: %w", project.ID, err)
		}
		refs = append(refs, manifestRef)
		next.projects[project.ID] = cachedProject{
			changeKey: projectChangeKey(project, byProjectRevisionRows[project.ID]),
			manifest:  manifestRef, refs: refs, assets: len(assets),
			revisions: len(byProjectRevisions[project.ID]),
		}
	}

	tree := Tree{Format: TreeFormat, Version: 1, Projects: make([]TreeItem, 0, len(projects))}
	for _, project := range projects {
		tree.Projects = append(tree.Projects, TreeItem{ID: project.ID, Manifest: next.projects[project.ID].manifest})
	}
	treeChanged := len(changedIDs) > 0 || len(previous.projects) != len(projects)
	treeRef := previous.tree
	if treeChanged {
		treeRef, _, err = s.objects.writeJSON(kindTree, tree)
		if err != nil {
			return nil, nil, fmt.Errorf("write incremental tree: %w", err)
		}
	}
	next.tree = treeRef
	if err := tx.Commit(); err != nil {
		return nil, nil, fmt.Errorf("commit incremental project read: %w", err)
	}
	commit := &Commit{
		Format: CommitFormat, Version: 1, Parent: parent, Reason: reason, CreatedAt: now(),
		SchemaVersion: SchemaVersion, AppVersion: s.appVersion, SourceHost: s.sourceHost,
		DatabaseID: databaseID, PreferencePolicy: PreferencePolicy, Tree: treeRef,
		Preferences: preferencesRef, Stats: snapshotStats(next, treeRef, preferencesRef),
	}
	return commit, next, nil
}

func snapshotStats(index *snapshotIndex, tree, preferences ObjectRef) SnapshotStats {
	stats := SnapshotStats{Projects: len(index.projects)}
	refs := map[string]ObjectRef{tree.Hash: tree, preferences.Hash: preferences}
	for _, project := range index.projects {
		stats.Assets += project.assets
		stats.Revisions += project.revisions
		for _, ref := range project.refs {
			refs[ref.Hash] = ref
		}
	}
	for hash, ref := range refs {
		if hash == "" {
			continue
		}
		stats.Objects++
		stats.RawBytes += ref.Size
	}
	return stats
}

func (s *Service) databaseID(ctx context.Context, tx *sql.Tx) string {
	var value string
	_ = tx.QueryRowContext(ctx,
		`SELECT value FROM project_meta WHERE key = 'database_id'`).Scan(&value)
	return value
}

func (s *Service) preferences(ctx context.Context, tx *sql.Tx) []byte {
	var raw string
	err := tx.QueryRowContext(ctx, `SELECT data FROM preferences WHERE id = 1`).Scan(&raw)
	if err != nil || raw == "" {
		return []byte("{}")
	}
	return []byte(raw)
}

func (s *Service) projectRows(ctx context.Context, tx *sql.Tx) ([]projectRow, error) {
	rows, err := tx.QueryContext(ctx, `
        SELECT id, name, grp, charter, composer, level, background, thumbnail, song,
               note_count, event_count, edit_seconds, revision, view_state, asset_folders,
               created_at, updated_at, chart_hash
          FROM projects ORDER BY id`)
	if err != nil {
		return nil, fmt.Errorf("list projects for snapshot: %w", err)
	}
	defer rows.Close()
	out := make([]projectRow, 0)
	for rows.Next() {
		var project projectRow
		var viewState, assetFolders string
		if err := rows.Scan(&project.ID, &project.Name, &project.Group,
			&project.Charter, &project.Composer, &project.Level, &project.Background,
			&project.Thumbnail, &project.Song, &project.NoteCount, &project.EventCount, &project.EditSeconds,
			&project.Revision, &viewState, &assetFolders, &project.CreatedAt,
			&project.UpdatedAt, &project.ChartHash); err != nil {
			return nil, fmt.Errorf("scan project for snapshot: %w", err)
		}
		project.ViewState = json.RawMessage(viewState)
		project.AssetFolders = json.RawMessage(assetFolders)
		out = append(out, project)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate projects for snapshot: %w", err)
	}
	return out, nil
}

type assetMapping struct {
	Name string
	Hash string
}

func (s *Service) projectAssetMap(ctx context.Context, tx *sql.Tx) (map[string][]assetMapping, error) {
	rows, err := tx.QueryContext(ctx,
		`SELECT project_id, name, hash FROM project_assets ORDER BY project_id, name`)
	if err != nil {
		return nil, fmt.Errorf("list project assets for snapshot: %w", err)
	}
	defer rows.Close()
	out := make(map[string][]assetMapping)
	for rows.Next() {
		var projectID string
		var asset assetMapping
		if err := rows.Scan(&projectID, &asset.Name, &asset.Hash); err != nil {
			return nil, fmt.Errorf("scan project asset for snapshot: %w", err)
		}
		out[projectID] = append(out[projectID], asset)
	}
	return out, rows.Err()
}

func (s *Service) projectAssetMapForProjects(ctx context.Context, tx *sql.Tx, ids []string) (map[string][]assetMapping, error) {
	out := make(map[string][]assetMapping, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	rows, err := tx.QueryContext(ctx,
		`SELECT project_id, name, hash FROM project_assets WHERE project_id IN (`+placeholders(len(ids))+`) ORDER BY project_id, name`,
		stringArgs(ids)...)
	if err != nil {
		return nil, fmt.Errorf("list changed project assets for snapshot: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var projectID string
		var asset assetMapping
		if err := rows.Scan(&projectID, &asset.Name, &asset.Hash); err != nil {
			return nil, fmt.Errorf("scan changed project asset for snapshot: %w", err)
		}
		out[projectID] = append(out[projectID], asset)
	}
	return out, rows.Err()
}

func (s *Service) revisionRows(ctx context.Context, tx *sql.Tx) ([]revisionRow, error) {
	rows, err := tx.QueryContext(ctx, `
        SELECT id, project_id, label, chart_hash, size, created_at
          FROM revisions ORDER BY project_id, created_at, id`)
	if err != nil {
		return nil, fmt.Errorf("list revisions for snapshot: %w", err)
	}
	defer rows.Close()
	out := make([]revisionRow, 0)
	for rows.Next() {
		var revision revisionRow
		if err := rows.Scan(&revision.ID, &revision.ProjectID, &revision.Label,
			&revision.ChartHash, &revision.Size, &revision.CreatedAt); err != nil {
			return nil, fmt.Errorf("scan revision for snapshot: %w", err)
		}
		out = append(out, revision)
	}
	return out, rows.Err()
}

func (s *Service) revisionRowsForProjects(ctx context.Context, tx *sql.Tx, ids []string) ([]revisionRow, error) {
	if len(ids) == 0 {
		return []revisionRow{}, nil
	}
	rows, err := tx.QueryContext(ctx, `
        SELECT id, project_id, label, chart_hash, size, created_at
          FROM revisions WHERE project_id IN (`+placeholders(len(ids))+`)
          ORDER BY project_id, created_at, id`, stringArgs(ids)...)
	if err != nil {
		return nil, fmt.Errorf("list changed revisions for snapshot: %w", err)
	}
	defer rows.Close()
	out := make([]revisionRow, 0)
	for rows.Next() {
		var revision revisionRow
		if err := rows.Scan(&revision.ID, &revision.ProjectID, &revision.Label,
			&revision.ChartHash, &revision.Size, &revision.CreatedAt); err != nil {
			return nil, fmt.Errorf("scan changed revision for snapshot: %w", err)
		}
		out = append(out, revision)
	}
	return out, rows.Err()
}

func (s *Service) revisionAssetMap(ctx context.Context, tx *sql.Tx) (map[string][]assetMapping, error) {
	rows, err := tx.QueryContext(ctx,
		`SELECT revision_id, name, hash FROM revision_assets ORDER BY revision_id, name`)
	if err != nil {
		return nil, fmt.Errorf("list revision assets for snapshot: %w", err)
	}
	defer rows.Close()
	out := make(map[string][]assetMapping)
	for rows.Next() {
		var revisionID string
		var asset assetMapping
		if err := rows.Scan(&revisionID, &asset.Name, &asset.Hash); err != nil {
			return nil, fmt.Errorf("scan revision asset for snapshot: %w", err)
		}
		out[revisionID] = append(out[revisionID], asset)
	}
	return out, rows.Err()
}

func (s *Service) revisionAssetMapForRevisions(ctx context.Context, tx *sql.Tx, ids []string) (map[string][]assetMapping, error) {
	out := make(map[string][]assetMapping, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	rows, err := tx.QueryContext(ctx,
		`SELECT revision_id, name, hash FROM revision_assets WHERE revision_id IN (`+placeholders(len(ids))+`) ORDER BY revision_id, name`,
		stringArgs(ids)...)
	if err != nil {
		return nil, fmt.Errorf("list changed revision assets for snapshot: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var revisionID string
		var asset assetMapping
		if err := rows.Scan(&revisionID, &asset.Name, &asset.Hash); err != nil {
			return nil, fmt.Errorf("scan changed revision asset for snapshot: %w", err)
		}
		out[revisionID] = append(out[revisionID], asset)
	}
	return out, rows.Err()
}

func placeholders(count int) string {
	return strings.TrimSuffix(strings.Repeat("?,", count), ",")
}

func stringArgs(values []string) []any {
	args := make([]any, len(values))
	for index, value := range values {
		args[index] = value
	}
	return args
}

func (s *Service) projectChart(ctx context.Context, tx *sql.Tx, project projectRow) (ObjectRef, error) {
	if validObjectName(project.ChartHash) {
		if ref, ok := readExisting(s.objects.objectPath(kindChart, project.ChartHash), project.ChartHash); ok {
			return ref, nil
		}
	}
	var chart string
	if err := tx.QueryRowContext(ctx, `SELECT chart FROM projects WHERE id = ?`, project.ID).Scan(&chart); err != nil {
		return ObjectRef{}, fmt.Errorf("read chart for %s: %w", project.ID, err)
	}
	return s.objects.write(kindChart, []byte(chart))
}

func (s *Service) revisionChart(ctx context.Context, tx *sql.Tx, revision revisionRow) (ObjectRef, error) {
	if validObjectName(revision.ChartHash) {
		if ref, ok := readExisting(s.objects.objectPath(kindChart, revision.ChartHash), revision.ChartHash); ok {
			return ref, nil
		}
	}
	var chart string
	if err := tx.QueryRowContext(ctx, `SELECT chart FROM revisions WHERE id = ?`, revision.ID).Scan(&chart); err != nil {
		return ObjectRef{}, fmt.Errorf("read chart for revision %s: %w", revision.ID, err)
	}
	return s.objects.write(kindChart, []byte(chart))
}

func (s *Service) assetRef(ctx context.Context, tx *sql.Tx, hash string) (ObjectRef, error) {
	if validObjectName(hash) {
		if ref, ok := readExisting(s.objects.objectPath(kindAsset, hash), hash); ok {
			return ref, nil
		}
	}
	var bytes []byte
	if err := tx.QueryRowContext(ctx, `SELECT bytes FROM assets WHERE hash = ?`, hash).Scan(&bytes); err != nil {
		return ObjectRef{}, fmt.Errorf("read asset %s: %w", hash, err)
	}
	return s.objects.write(kindAsset, bytes)
}

func validJSON(value json.RawMessage, fallback string) json.RawMessage {
	if len(value) == 0 || !json.Valid(value) {
		return json.RawMessage(fallback)
	}
	return value
}
