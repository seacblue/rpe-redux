// SQLite persistence for declarative workbench scripts: global and project-scoped
// script storage, optimistic version locking, and transactional idempotent import.

package store

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

// Workbench script scope values accepted by the workbench_scripts table.
const (
	// WorkbenchScopeGlobal marks a script shared across all projects.
	WorkbenchScopeGlobal = "global"
	// WorkbenchScopeProject marks a script scoped to one project ID.
	WorkbenchScopeProject = "project"
)

// Workbench script origin values distinguishing human-authored and AI-authored scripts.
const (
	// WorkbenchOriginUser marks a script authored or saved directly by the user.
	WorkbenchOriginUser = "user"
	// WorkbenchOriginAI marks a script persisted through AI / MCP tooling.
	WorkbenchOriginAI = "ai"
)

// Storage bounds preventing oversized payloads or unbounded workbench script growth.
const (
	MaxWorkbenchScriptIDBytes          = 128
	MaxWorkbenchScriptNameBytes        = 256
	MaxWorkbenchScriptDescriptionBytes = 4 * 1024
	MaxWorkbenchScriptProjectIDBytes   = 128
	MaxWorkbenchScriptFolderBytes      = 256
	MaxWorkbenchScriptProgramBytes     = 512 * 1024
	MaxWorkbenchScriptParametersBytes  = 128 * 1024
	MaxWorkbenchScriptTriggersBytes    = 64 * 1024
	MaxWorkbenchScriptTotalBytes       = 768 * 1024
	MaxWorkbenchImportBatchSize        = 500
	MaxWorkbenchScriptsTotalRows       = 2000
	MaxWorkbenchListLimit              = 1000
)

// ErrInvalidWorkbenchScript reports a workbench script payload or filter that
// violates the storage contract.
var ErrInvalidWorkbenchScript = errors.New("invalid workbench script")

// VersionConflictError reports an optimistic-concurrency mismatch when updating
// a workbench script. Callers can reload CurrentVersion before retrying.
type VersionConflictError struct {
	CurrentVersion int
}

// Error reports the script version currently stored in SQLite.
func (e *VersionConflictError) Error() string {
	return fmt.Sprintf("workbench script version changed (%d)", e.CurrentVersion)
}

// WorkbenchScript is one stored declarative script in the workbench_scripts table.
type WorkbenchScript struct {
	ID          string          `json:"id"`
	Name        string          `json:"name"`
	Description string          `json:"description"`
	Scope       string          `json:"scope"`
	ProjectID   string          `json:"projectId"`
	Folder      string          `json:"folder"`
	Program     json.RawMessage `json:"program"`
	Parameters  json.RawMessage `json:"parameters"`
	Triggers    json.RawMessage `json:"triggers"`
	Origin      string          `json:"origin"`
	Version     int             `json:"version"`
	CreatedAt   string          `json:"createdAt"`
	UpdatedAt   string          `json:"updatedAt"`
}

// WorkbenchScriptFilter narrows ListWorkbenchScripts by scope, project ID, and
// optional SQL pagination bounds (Limit, Offset).
//
// Filtering rules:
//   - Scope == "global": returns only global scripts.
//   - Scope == "project": returns project-scoped scripts, narrowed to ProjectID when non-empty.
//   - Scope == "" and ProjectID != "": returns global scripts plus project scripts matching ProjectID.
//   - Both empty: returns all scripts.
type WorkbenchScriptFilter struct {
	Scope     string
	ProjectID string
	Limit     int
	Offset    int
}

// WorkbenchScriptInput carries the caller-supplied fields for creating,
// updating, or importing one workbench script.
type WorkbenchScriptInput struct {
	ID              string
	Name            string
	Description     string
	Scope           string
	ProjectID       string
	Folder          string
	Program         json.RawMessage
	Parameters      json.RawMessage
	Triggers        json.RawMessage
	Origin          string
	ExpectedVersion *int
	Version         int
	CreatedAt       string
	UpdatedAt       string
}

// WorkbenchImportResult summarizes one transactional workbench script import.
type WorkbenchImportResult struct {
	Imported []WorkbenchScript `json:"imported"`
	Skipped  []string          `json:"skipped"`
	Total    int               `json:"total"`
}

// normalizedWorkbenchScript holds validated fields ready for SQLite writes.
type normalizedWorkbenchScript struct {
	id              string
	name            string
	description     string
	scope           string
	projectID       string
	folder          string
	program         []byte
	parameters      []byte
	triggers        []byte
	origin          string
	expectedVersion *int
	version         int
	createdAt       string
	updatedAt       string
}

const workbenchScriptColumns = `id, name, description, scope, project_id, folder,
    program_json, parameters_json, triggers_json, origin, version, created_at, updated_at`

// normalizeWorkbenchScriptInput validates required fields, size limits, scope
// invariants, RFC3339 timestamps, and JSON payloads before touching SQLite.
func normalizeWorkbenchScriptInput(in WorkbenchScriptInput) (normalizedWorkbenchScript, error) {
	id := strings.TrimSpace(in.ID)
	if id == "" {
		return normalizedWorkbenchScript{}, fmt.Errorf("%w: id is required", ErrInvalidWorkbenchScript)
	}
	if len(id) > MaxWorkbenchScriptIDBytes {
		return normalizedWorkbenchScript{}, fmt.Errorf("%w: id exceeds %d bytes", ErrInvalidWorkbenchScript, MaxWorkbenchScriptIDBytes)
	}
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return normalizedWorkbenchScript{}, fmt.Errorf("%w: name is required", ErrInvalidWorkbenchScript)
	}
	if len(name) > MaxWorkbenchScriptNameBytes {
		return normalizedWorkbenchScript{}, fmt.Errorf("%w: name exceeds %d bytes", ErrInvalidWorkbenchScript, MaxWorkbenchScriptNameBytes)
	}
	if len(in.Description) > MaxWorkbenchScriptDescriptionBytes {
		return normalizedWorkbenchScript{}, fmt.Errorf("%w: description exceeds %d bytes", ErrInvalidWorkbenchScript, MaxWorkbenchScriptDescriptionBytes)
	}
	scope := strings.TrimSpace(in.Scope)
	if scope != WorkbenchScopeGlobal && scope != WorkbenchScopeProject {
		return normalizedWorkbenchScript{}, fmt.Errorf("%w: scope must be global or project", ErrInvalidWorkbenchScript)
	}
	projectID := strings.TrimSpace(in.ProjectID)
	if scope == WorkbenchScopeGlobal {
		projectID = ""
	} else if projectID == "" {
		return normalizedWorkbenchScript{}, fmt.Errorf("%w: projectId is required when scope is project", ErrInvalidWorkbenchScript)
	}
	if len(projectID) > MaxWorkbenchScriptProjectIDBytes {
		return normalizedWorkbenchScript{}, fmt.Errorf("%w: projectId exceeds %d bytes", ErrInvalidWorkbenchScript, MaxWorkbenchScriptProjectIDBytes)
	}
	folder := strings.TrimSpace(in.Folder)
	if len(folder) > MaxWorkbenchScriptFolderBytes {
		return normalizedWorkbenchScript{}, fmt.Errorf("%w: folder exceeds %d bytes", ErrInvalidWorkbenchScript, MaxWorkbenchScriptFolderBytes)
	}
	origin, err := normalizeWorkbenchOrigin(in.Origin)
	if err != nil {
		return normalizedWorkbenchScript{}, err
	}
	if in.ExpectedVersion != nil && *in.ExpectedVersion < 0 {
		return normalizedWorkbenchScript{}, fmt.Errorf("%w: expectedVersion must be non-negative", ErrInvalidWorkbenchScript)
	}
	program, err := normalizeWorkbenchProgram(in.Program)
	if err != nil {
		return normalizedWorkbenchScript{}, err
	}
	parameters, err := normalizeWorkbenchParameters(in.Parameters)
	if err != nil {
		return normalizedWorkbenchScript{}, err
	}
	triggers, err := normalizeWorkbenchTriggers(in.Triggers)
	if err != nil {
		return normalizedWorkbenchScript{}, err
	}
	totalBytes := len(id) + len(name) + len(in.Description) + len(scope) + len(projectID) +
		len(folder) + len(origin) + len(program) + len(parameters) + len(triggers)
	if totalBytes > MaxWorkbenchScriptTotalBytes {
		return normalizedWorkbenchScript{}, fmt.Errorf("%w: script payload exceeds %d bytes", ErrInvalidWorkbenchScript, MaxWorkbenchScriptTotalBytes)
	}
	createdAt, err := normalizeOptionalTimestamp(in.CreatedAt, "createdAt")
	if err != nil {
		return normalizedWorkbenchScript{}, err
	}
	updatedAt, err := normalizeOptionalTimestamp(in.UpdatedAt, "updatedAt")
	if err != nil {
		return normalizedWorkbenchScript{}, err
	}
	return normalizedWorkbenchScript{
		id:              id,
		name:            name,
		description:     in.Description,
		scope:           scope,
		projectID:       projectID,
		folder:          folder,
		program:         program,
		parameters:      parameters,
		triggers:        triggers,
		origin:          origin,
		expectedVersion: in.ExpectedVersion,
		version:         in.Version,
		createdAt:       createdAt,
		updatedAt:       updatedAt,
	}, nil
}

// normalizeWorkbenchOrigin validates optional provenance, defaulting to "user".
func normalizeWorkbenchOrigin(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return WorkbenchOriginUser, nil
	}
	if trimmed != WorkbenchOriginUser && trimmed != WorkbenchOriginAI {
		return "", fmt.Errorf("%w: origin must be user or ai", ErrInvalidWorkbenchScript)
	}
	return trimmed, nil
}

// normalizeWorkbenchProgram ensures the program payload is a non-null JSON object.
func normalizeWorkbenchProgram(raw json.RawMessage) ([]byte, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return nil, fmt.Errorf("%w: program is required", ErrInvalidWorkbenchScript)
	}
	if len(trimmed) > MaxWorkbenchScriptProgramBytes {
		return nil, fmt.Errorf("%w: program exceeds %d bytes", ErrInvalidWorkbenchScript, MaxWorkbenchScriptProgramBytes)
	}
	if !json.Valid(trimmed) {
		return nil, fmt.Errorf("%w: program must be valid JSON", ErrInvalidWorkbenchScript)
	}
	var object map[string]json.RawMessage
	if err := json.Unmarshal(trimmed, &object); err != nil {
		return nil, fmt.Errorf("%w: program must be a JSON object", ErrInvalidWorkbenchScript)
	}
	var compacted bytes.Buffer
	if err := json.Compact(&compacted, trimmed); err != nil {
		return nil, fmt.Errorf("%w: program could not be encoded", ErrInvalidWorkbenchScript)
	}
	if compacted.Len() > MaxWorkbenchScriptProgramBytes {
		return nil, fmt.Errorf("%w: program exceeds %d bytes", ErrInvalidWorkbenchScript, MaxWorkbenchScriptProgramBytes)
	}
	return compacted.Bytes(), nil
}

// normalizeWorkbenchParameters validates the parameter schema as either a JSON
// array (legacy list form) or a JSON object (ExtensionParameterSchema),
// defaulting empty or null input to [].
func normalizeWorkbenchParameters(raw json.RawMessage) ([]byte, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return []byte("[]"), nil
	}
	if len(trimmed) > MaxWorkbenchScriptParametersBytes {
		return nil, fmt.Errorf("%w: parameters exceed %d bytes", ErrInvalidWorkbenchScript, MaxWorkbenchScriptParametersBytes)
	}
	if !json.Valid(trimmed) {
		return nil, fmt.Errorf("%w: parameters must be valid JSON", ErrInvalidWorkbenchScript)
	}
	switch trimmed[0] {
	case '[':
		var list []json.RawMessage
		if err := json.Unmarshal(trimmed, &list); err != nil || list == nil {
			return nil, fmt.Errorf("%w: parameters must be a JSON array or object", ErrInvalidWorkbenchScript)
		}
	case '{':
		var object map[string]json.RawMessage
		if err := json.Unmarshal(trimmed, &object); err != nil || object == nil {
			return nil, fmt.Errorf("%w: parameters must be a JSON array or object", ErrInvalidWorkbenchScript)
		}
	default:
		return nil, fmt.Errorf("%w: parameters must be a JSON array or object", ErrInvalidWorkbenchScript)
	}
	var compacted bytes.Buffer
	if err := json.Compact(&compacted, trimmed); err != nil {
		return nil, fmt.Errorf("%w: parameters could not be encoded", ErrInvalidWorkbenchScript)
	}
	if compacted.Len() > MaxWorkbenchScriptParametersBytes {
		return nil, fmt.Errorf("%w: parameters exceed %d bytes", ErrInvalidWorkbenchScript, MaxWorkbenchScriptParametersBytes)
	}
	return compacted.Bytes(), nil
}

// normalizeWorkbenchTriggers validates the trigger list as a JSON array,
// defaulting empty or null input to [].
func normalizeWorkbenchTriggers(raw json.RawMessage) ([]byte, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return []byte("[]"), nil
	}
	if len(trimmed) > MaxWorkbenchScriptTriggersBytes {
		return nil, fmt.Errorf("%w: triggers exceed %d bytes", ErrInvalidWorkbenchScript, MaxWorkbenchScriptTriggersBytes)
	}
	if !json.Valid(trimmed) {
		return nil, fmt.Errorf("%w: triggers must be valid JSON", ErrInvalidWorkbenchScript)
	}
	var list []json.RawMessage
	if err := json.Unmarshal(trimmed, &list); err != nil || list == nil {
		return nil, fmt.Errorf("%w: triggers must be a JSON array", ErrInvalidWorkbenchScript)
	}
	var compacted bytes.Buffer
	if err := json.Compact(&compacted, trimmed); err != nil {
		return nil, fmt.Errorf("%w: triggers could not be encoded", ErrInvalidWorkbenchScript)
	}
	if compacted.Len() > MaxWorkbenchScriptTriggersBytes {
		return nil, fmt.Errorf("%w: triggers exceed %d bytes", ErrInvalidWorkbenchScript, MaxWorkbenchScriptTriggersBytes)
	}
	return compacted.Bytes(), nil
}

// normalizeOptionalTimestamp strictly validates RFC3339 timestamps and normalizes
// them to UTC so lexical ordering in SQLite agrees with chronological order.
func normalizeOptionalTimestamp(raw, field string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", nil
	}
	parsed, err := time.Parse(time.RFC3339Nano, trimmed)
	if err != nil {
		return "", fmt.Errorf("%w: %s must be a valid RFC3339 timestamp", ErrInvalidWorkbenchScript, field)
	}
	return parsed.UTC().Format(time.RFC3339Nano), nil
}

// compareTimestamps compares two timestamp strings chronologically when both
// parse as RFC3339Nano, falling back to lexical comparison otherwise.
func compareTimestamps(a, b string) int {
	ta, errA := time.Parse(time.RFC3339Nano, strings.TrimSpace(a))
	tb, errB := time.Parse(time.RFC3339Nano, strings.TrimSpace(b))
	if errA == nil && errB == nil {
		if ta.Before(tb) {
			return -1
		}
		if ta.After(tb) {
			return 1
		}
		return 0
	}
	return strings.Compare(strings.TrimSpace(a), strings.TrimSpace(b))
}

// scanWorkbenchScript scans one workbench_scripts row into a WorkbenchScript.
func scanWorkbenchScript(scanner interface{ Scan(dest ...any) error }) (WorkbenchScript, error) {
	var (
		script         WorkbenchScript
		programJSON    string
		parametersJSON string
		triggersJSON   string
	)
	if err := scanner.Scan(
		&script.ID,
		&script.Name,
		&script.Description,
		&script.Scope,
		&script.ProjectID,
		&script.Folder,
		&programJSON,
		&parametersJSON,
		&triggersJSON,
		&script.Origin,
		&script.Version,
		&script.CreatedAt,
		&script.UpdatedAt,
	); err != nil {
		return WorkbenchScript{}, err
	}
	script.Program = json.RawMessage(programJSON)
	if strings.TrimSpace(parametersJSON) == "" {
		script.Parameters = json.RawMessage("[]")
	} else {
		script.Parameters = json.RawMessage(parametersJSON)
	}
	if strings.TrimSpace(triggersJSON) == "" {
		script.Triggers = json.RawMessage("[]")
	} else {
		script.Triggers = json.RawMessage(triggersJSON)
	}
	if strings.TrimSpace(script.Origin) == "" {
		script.Origin = WorkbenchOriginUser
	}
	return script, nil
}

// ListWorkbenchScripts returns stored workbench scripts matching filter,
// ordered newest-updated first with ID as a deterministic tiebreaker.
func (s *Store) ListWorkbenchScripts(ctx context.Context, filter WorkbenchScriptFilter) ([]WorkbenchScript, error) {
	scope := strings.TrimSpace(filter.Scope)
	projectID := strings.TrimSpace(filter.ProjectID)
	if filter.Limit < 0 || filter.Limit > MaxWorkbenchListLimit {
		return nil, fmt.Errorf("%w: limit must be between 0 and %d", ErrInvalidWorkbenchScript, MaxWorkbenchListLimit)
	}
	if filter.Offset < 0 {
		return nil, fmt.Errorf("%w: offset must be non-negative", ErrInvalidWorkbenchScript)
	}

	var (
		query string
		args  []any
	)
	switch scope {
	case "":
		if projectID != "" {
			query = `SELECT ` + workbenchScriptColumns + `
				FROM workbench_scripts
				WHERE scope = 'global' OR (scope = 'project' AND project_id = ?)
				ORDER BY updated_at DESC, id ASC`
			args = []any{projectID}
		} else {
			query = `SELECT ` + workbenchScriptColumns + `
				FROM workbench_scripts
				ORDER BY updated_at DESC, id ASC`
		}
	case WorkbenchScopeGlobal:
		query = `SELECT ` + workbenchScriptColumns + `
			FROM workbench_scripts
			WHERE scope = 'global'
			ORDER BY updated_at DESC, id ASC`
	case WorkbenchScopeProject:
		if projectID != "" {
			query = `SELECT ` + workbenchScriptColumns + `
				FROM workbench_scripts
				WHERE scope = 'project' AND project_id = ?
				ORDER BY updated_at DESC, id ASC`
			args = []any{projectID}
		} else {
			query = `SELECT ` + workbenchScriptColumns + `
				FROM workbench_scripts
				WHERE scope = 'project'
				ORDER BY updated_at DESC, id ASC`
		}
	default:
		return nil, fmt.Errorf("%w: scope must be global or project", ErrInvalidWorkbenchScript)
	}

	if filter.Limit > 0 {
		query += ` LIMIT ? OFFSET ?`
		args = append(args, filter.Limit, filter.Offset)
	} else if filter.Offset > 0 {
		query += ` LIMIT ? OFFSET ?`
		args = append(args, MaxWorkbenchScriptsTotalRows, filter.Offset)
	}

	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("list workbench scripts: %w", err)
	}
	defer func() { _ = rows.Close() }()

	scripts := make([]WorkbenchScript, 0)
	for rows.Next() {
		script, err := scanWorkbenchScript(rows)
		if err != nil {
			return nil, fmt.Errorf("scan workbench script: %w", err)
		}
		scripts = append(scripts, script)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate workbench scripts: %w", err)
	}
	return scripts, nil
}

// GetWorkbenchScript loads one workbench script by ID or returns ErrNotFound.
func (s *Store) GetWorkbenchScript(ctx context.Context, id string) (WorkbenchScript, error) {
	id = strings.TrimSpace(id)
	if id == "" {
		return WorkbenchScript{}, ErrNotFound
	}
	row := s.db.QueryRowContext(
		ctx,
		`SELECT `+workbenchScriptColumns+` FROM workbench_scripts WHERE id = ?`,
		id,
	)
	script, err := scanWorkbenchScript(row)
	if errors.Is(err, sql.ErrNoRows) {
		return WorkbenchScript{}, ErrNotFound
	}
	if err != nil {
		return WorkbenchScript{}, fmt.Errorf("get workbench script %q: %w", id, err)
	}
	return script, nil
}

// UpsertWorkbenchScript creates or updates one workbench script.
//
// Creating a new script assigns version 1 (rejecting ExpectedVersion > 0 with
// *VersionConflictError{CurrentVersion: 0} so deleted rows are never silently
// resurrected). Updating an existing script checks ExpectedVersion when
// provided (returning *VersionConflictError on mismatch), increments version by
// 1, and preserves the original created_at timestamp. The boolean return value
// reports whether the row was newly created.
func (s *Store) UpsertWorkbenchScript(ctx context.Context, input WorkbenchScriptInput) (WorkbenchScript, bool, error) {
	norm, err := normalizeWorkbenchScriptInput(input)
	if err != nil {
		return WorkbenchScript{}, false, err
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return WorkbenchScript{}, false, fmt.Errorf("begin workbench script upsert: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	var (
		existingVersion   int
		existingCreatedAt string
	)
	err = tx.QueryRowContext(
		ctx,
		`SELECT version, created_at FROM workbench_scripts WHERE id = ?`,
		norm.id,
	).Scan(&existingVersion, &existingCreatedAt)

	now := nowString()
	var (
		created   bool
		version   int
		createdAt string
		updatedAt string
	)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		if norm.expectedVersion != nil && *norm.expectedVersion > 0 {
			return WorkbenchScript{}, false, &VersionConflictError{CurrentVersion: 0}
		}
		var totalRows int
		if countErr := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM workbench_scripts`).Scan(&totalRows); countErr != nil {
			return WorkbenchScript{}, false, fmt.Errorf("count workbench scripts: %w", countErr)
		}
		if totalRows >= MaxWorkbenchScriptsTotalRows {
			return WorkbenchScript{}, false, fmt.Errorf("%w: workbench script limit (%d) reached", ErrInvalidWorkbenchScript, MaxWorkbenchScriptsTotalRows)
		}
		created = true
		version = 1
		createdAt = norm.createdAt
		if createdAt == "" {
			createdAt = now
		}
		updatedAt = norm.updatedAt
		if updatedAt == "" {
			updatedAt = now
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO workbench_scripts (
				id, name, description, scope, project_id, folder,
				program_json, parameters_json, triggers_json, origin, version, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			norm.id, norm.name, norm.description, norm.scope, norm.projectID, norm.folder,
			string(norm.program), string(norm.parameters), string(norm.triggers), norm.origin, version, createdAt, updatedAt,
		); err != nil {
			return WorkbenchScript{}, false, fmt.Errorf("insert workbench script %q: %w", norm.id, err)
		}
	case err != nil:
		return WorkbenchScript{}, false, fmt.Errorf("load workbench script %q: %w", norm.id, err)
	default:
		if norm.expectedVersion != nil && *norm.expectedVersion != existingVersion {
			return WorkbenchScript{}, false, &VersionConflictError{CurrentVersion: existingVersion}
		}
		created = false
		version = existingVersion + 1
		createdAt = existingCreatedAt
		updatedAt = norm.updatedAt
		if updatedAt == "" {
			updatedAt = now
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE workbench_scripts
			SET name = ?, description = ?, scope = ?, project_id = ?, folder = ?,
			    program_json = ?, parameters_json = ?, triggers_json = ?, origin = ?, version = ?, updated_at = ?
			WHERE id = ?`,
			norm.name, norm.description, norm.scope, norm.projectID, norm.folder,
			string(norm.program), string(norm.parameters), string(norm.triggers), norm.origin, version, updatedAt, norm.id,
		); err != nil {
			return WorkbenchScript{}, false, fmt.Errorf("update workbench script %q: %w", norm.id, err)
		}
	}

	if err := tx.Commit(); err != nil {
		return WorkbenchScript{}, false, fmt.Errorf("commit workbench script %q: %w", norm.id, err)
	}

	return WorkbenchScript{
		ID:          norm.id,
		Name:        norm.name,
		Description: norm.description,
		Scope:       norm.scope,
		ProjectID:   norm.projectID,
		Folder:      norm.folder,
		Program:     json.RawMessage(append([]byte(nil), norm.program...)),
		Parameters:  json.RawMessage(append([]byte(nil), norm.parameters...)),
		Triggers:    json.RawMessage(append([]byte(nil), norm.triggers...)),
		Origin:      norm.origin,
		Version:     version,
		CreatedAt:   createdAt,
		UpdatedAt:   updatedAt,
	}, created, nil
}

// DeleteWorkbenchScript removes one workbench script by ID or returns ErrNotFound.
func (s *Store) DeleteWorkbenchScript(ctx context.Context, id string) error {
	id = strings.TrimSpace(id)
	if id == "" {
		return ErrNotFound
	}
	result, err := s.db.ExecContext(ctx, `DELETE FROM workbench_scripts WHERE id = ?`, id)
	if err != nil {
		return fmt.Errorf("delete workbench script %q: %w", id, err)
	}
	affected, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("check deleted workbench script %q: %w", id, err)
	}
	if affected == 0 {
		return ErrNotFound
	}
	return nil
}

// ImportWorkbenchScripts imports a batch of workbench scripts in a single
// transaction without overwriting newer or equal rows.
//
// Existing rows are preserved (and their IDs recorded in Skipped) whenever the
// incoming entry does not have a positive version, has a lower or equal version,
// or has an equal or older updatedAt timestamp. Re-running the same import batch
// is idempotent.
func (s *Store) ImportWorkbenchScripts(ctx context.Context, inputs []WorkbenchScriptInput) (WorkbenchImportResult, error) {
	if len(inputs) > MaxWorkbenchImportBatchSize {
		return WorkbenchImportResult{}, fmt.Errorf("%w: import batch exceeds %d scripts", ErrInvalidWorkbenchScript, MaxWorkbenchImportBatchSize)
	}
	result := WorkbenchImportResult{
		Imported: make([]WorkbenchScript, 0),
		Skipped:  make([]string, 0),
		Total:    len(inputs),
	}
	if len(inputs) == 0 {
		return result, nil
	}

	normalized := make([]normalizedWorkbenchScript, len(inputs))
	for i, input := range inputs {
		norm, err := normalizeWorkbenchScriptInput(input)
		if err != nil {
			return WorkbenchImportResult{}, fmt.Errorf("import script[%d]: %w", i, err)
		}
		normalized[i] = norm
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return WorkbenchImportResult{}, fmt.Errorf("begin workbench script import: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	var totalRows int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM workbench_scripts`).Scan(&totalRows); err != nil {
		return WorkbenchImportResult{}, fmt.Errorf("count workbench scripts: %w", err)
	}

	now := nowString()
	for _, norm := range normalized {
		var (
			existingVersion   int
			existingCreatedAt string
			existingUpdatedAt string
		)
		err := tx.QueryRowContext(
			ctx,
			`SELECT version, created_at, updated_at FROM workbench_scripts WHERE id = ?`,
			norm.id,
		).Scan(&existingVersion, &existingCreatedAt, &existingUpdatedAt)

		switch {
		case errors.Is(err, sql.ErrNoRows):
			if totalRows >= MaxWorkbenchScriptsTotalRows {
				return WorkbenchImportResult{}, fmt.Errorf("%w: workbench script limit (%d) reached", ErrInvalidWorkbenchScript, MaxWorkbenchScriptsTotalRows)
			}
			version := norm.version
			if version <= 0 {
				version = 1
			}
			createdAt := norm.createdAt
			if createdAt == "" {
				createdAt = now
			}
			updatedAt := norm.updatedAt
			if updatedAt == "" {
				updatedAt = createdAt
			}
			if _, err := tx.ExecContext(ctx, `
				INSERT INTO workbench_scripts (
					id, name, description, scope, project_id, folder,
					program_json, parameters_json, triggers_json, origin, version, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				norm.id, norm.name, norm.description, norm.scope, norm.projectID, norm.folder,
				string(norm.program), string(norm.parameters), string(norm.triggers), norm.origin, version, createdAt, updatedAt,
			); err != nil {
				return WorkbenchImportResult{}, fmt.Errorf("insert imported workbench script %q: %w", norm.id, err)
			}
			totalRows++
			result.Imported = append(result.Imported, WorkbenchScript{
				ID:          norm.id,
				Name:        norm.name,
				Description: norm.description,
				Scope:       norm.scope,
				ProjectID:   norm.projectID,
				Folder:      norm.folder,
				Program:     json.RawMessage(append([]byte(nil), norm.program...)),
				Parameters:  json.RawMessage(append([]byte(nil), norm.parameters...)),
				Triggers:    json.RawMessage(append([]byte(nil), norm.triggers...)),
				Origin:      norm.origin,
				Version:     version,
				CreatedAt:   createdAt,
				UpdatedAt:   updatedAt,
			})
		case err != nil:
			return WorkbenchImportResult{}, fmt.Errorf("inspect existing workbench script %q: %w", norm.id, err)
		default:
			if shouldSkipWorkbenchImport(existingVersion, existingUpdatedAt, norm.version, norm.updatedAt) {
				result.Skipped = append(result.Skipped, norm.id)
				continue
			}
			version := norm.version
			updatedAt := norm.updatedAt
			if updatedAt == "" {
				updatedAt = now
			}
			if _, err := tx.ExecContext(ctx, `
				UPDATE workbench_scripts
				SET name = ?, description = ?, scope = ?, project_id = ?, folder = ?,
				    program_json = ?, parameters_json = ?, triggers_json = ?, origin = ?, version = ?, updated_at = ?
				WHERE id = ?`,
				norm.name, norm.description, norm.scope, norm.projectID, norm.folder,
				string(norm.program), string(norm.parameters), string(norm.triggers), norm.origin, version, updatedAt, norm.id,
			); err != nil {
				return WorkbenchImportResult{}, fmt.Errorf("update imported workbench script %q: %w", norm.id, err)
			}
			result.Imported = append(result.Imported, WorkbenchScript{
				ID:          norm.id,
				Name:        norm.name,
				Description: norm.description,
				Scope:       norm.scope,
				ProjectID:   norm.projectID,
				Folder:      norm.folder,
				Program:     json.RawMessage(append([]byte(nil), norm.program...)),
				Parameters:  json.RawMessage(append([]byte(nil), norm.parameters...)),
				Triggers:    json.RawMessage(append([]byte(nil), norm.triggers...)),
				Origin:      norm.origin,
				Version:     version,
				CreatedAt:   existingCreatedAt,
				UpdatedAt:   updatedAt,
			})
		}
	}

	if err := tx.Commit(); err != nil {
		return WorkbenchImportResult{}, fmt.Errorf("commit workbench script import: %w", err)
	}
	return result, nil
}

// shouldSkipWorkbenchImport reports whether an existing stored row must be kept
// rather than overwritten by an imported entry. Matches the TypeScript local
// store contract: existing rows with equal or higher version, or equal or newer
// updatedAt timestamp, are preserved.
func shouldSkipWorkbenchImport(existingVersion int, existingUpdatedAt string, incomingVersion int, incomingUpdatedAt string) bool {
	if incomingVersion <= 0 {
		return true
	}
	if existingVersion >= incomingVersion {
		return true
	}
	if incomingUpdatedAt != "" && compareTimestamps(existingUpdatedAt, incomingUpdatedAt) >= 0 {
		return true
	}
	return false
}
