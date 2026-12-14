// HTTP handlers for the SQLite-backed workbench script catalog: listing,
// fetching, authenticated upsert with optimistic locking, deletion, and
// idempotent batch import.

package httpapi

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"rperedux/server/internal/store"
)

// workbenchScriptPayload is the JSON request body accepted by PUT
// /api/workbench-scripts/{id} and by each element of POST
// /api/workbench-scripts/import.
type workbenchScriptPayload struct {
	ID              string          `json:"id"`
	Name            string          `json:"name"`
	Description     string          `json:"description"`
	Scope           string          `json:"scope"`
	ProjectID       string          `json:"projectId"`
	Folder          string          `json:"folder"`
	Program         json.RawMessage `json:"program"`
	ProgramJSON     *string         `json:"programJson"`
	Steps           json.RawMessage `json:"steps"`
	Parameters      json.RawMessage `json:"parameters"`
	ParametersJSON  *string         `json:"parametersJson"`
	Triggers        json.RawMessage `json:"triggers"`
	TriggersJSON    *string         `json:"triggersJson"`
	Origin          string          `json:"origin"`
	ExpectedVersion *int            `json:"expectedVersion"`
	Version         int             `json:"version"`
	CreatedAt       string          `json:"createdAt"`
	UpdatedAt       string          `json:"updatedAt"`
}

// importWorkbenchScriptsRequest is the POST /api/workbench-scripts/import body.
type importWorkbenchScriptsRequest struct {
	Scripts []workbenchScriptPayload `json:"scripts"`
}

// resolveWorkbenchProgram accepts `program` (JSON object), `programJson`
// (serialized JSON object string), or `steps` (JSON array wrapped into
// {"steps":[...]}).
func resolveWorkbenchProgram(req workbenchScriptPayload) (json.RawMessage, error) {
	if trimmed := bytes.TrimSpace(req.Program); len(trimmed) > 0 && !bytes.Equal(trimmed, []byte("null")) {
		return trimmed, nil
	}
	if req.ProgramJSON != nil && strings.TrimSpace(*req.ProgramJSON) != "" {
		return json.RawMessage(strings.TrimSpace(*req.ProgramJSON)), nil
	}
	if trimmed := bytes.TrimSpace(req.Steps); len(trimmed) > 0 && !bytes.Equal(trimmed, []byte("null")) {
		if !json.Valid(trimmed) {
			return nil, errors.New("steps must be valid JSON")
		}
		var steps []json.RawMessage
		if err := json.Unmarshal(trimmed, &steps); err != nil {
			return nil, errors.New("steps must be a JSON array")
		}
		var compacted bytes.Buffer
		if err := json.Compact(&compacted, trimmed); err != nil {
			return nil, errors.New("steps could not be encoded")
		}
		wrapped, err := json.Marshal(map[string]json.RawMessage{
			"steps": json.RawMessage(compacted.Bytes()),
		})
		if err != nil {
			return nil, errors.New("steps could not be wrapped into program")
		}
		return json.RawMessage(wrapped), nil
	}
	return nil, errors.New("program or steps is required")
}

// resolveWorkbenchParameters accepts `parameters` (JSON array or
// ExtensionParameterSchema object) or `parametersJson` (serialized JSON string),
// defaulting to [].
func resolveWorkbenchParameters(req workbenchScriptPayload) json.RawMessage {
	if trimmed := bytes.TrimSpace(req.Parameters); len(trimmed) > 0 && !bytes.Equal(trimmed, []byte("null")) {
		return trimmed
	}
	if req.ParametersJSON != nil && strings.TrimSpace(*req.ParametersJSON) != "" {
		return json.RawMessage(strings.TrimSpace(*req.ParametersJSON))
	}
	return json.RawMessage("[]")
}

// resolveWorkbenchTriggers accepts `triggers` (JSON array) or `triggersJson`
// (serialized JSON array string), defaulting to [].
func resolveWorkbenchTriggers(req workbenchScriptPayload) json.RawMessage {
	if trimmed := bytes.TrimSpace(req.Triggers); len(trimmed) > 0 && !bytes.Equal(trimmed, []byte("null")) {
		return trimmed
	}
	if req.TriggersJSON != nil && strings.TrimSpace(*req.TriggersJSON) != "" {
		return json.RawMessage(strings.TrimSpace(*req.TriggersJSON))
	}
	return json.RawMessage("[]")
}

// toWorkbenchScriptInput maps an HTTP payload to a store input, applying the
// HTTP default scope ("global") when omitted.
func toWorkbenchScriptInput(id string, req workbenchScriptPayload) (store.WorkbenchScriptInput, error) {
	program, err := resolveWorkbenchProgram(req)
	if err != nil {
		return store.WorkbenchScriptInput{}, err
	}
	scope := strings.TrimSpace(req.Scope)
	if scope == "" {
		scope = store.WorkbenchScopeGlobal
	}
	return store.WorkbenchScriptInput{
		ID:              id,
		Name:            req.Name,
		Description:     req.Description,
		Scope:           scope,
		ProjectID:       req.ProjectID,
		Folder:          req.Folder,
		Program:         program,
		Parameters:      resolveWorkbenchParameters(req),
		Triggers:        resolveWorkbenchTriggers(req),
		Origin:          req.Origin,
		ExpectedVersion: req.ExpectedVersion,
		Version:         req.Version,
		CreatedAt:       req.CreatedAt,
		UpdatedAt:       req.UpdatedAt,
	}, nil
}

// writeWorkbenchVersionConflict emits the contractual 409 version_conflict
// envelope including details.currentVersion.
func writeWorkbenchVersionConflict(w http.ResponseWriter, currentVersion int) {
	body, _ := json.Marshal(map[string]any{
		"error": map[string]any{
			"code":      "version_conflict",
			"message":   "the workbench script changed since it was loaded",
			"source":    "database",
			"retryable": false,
			"details": map[string]any{
				"currentVersion": currentVersion,
			},
		},
	})
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusConflict)
	_, _ = w.Write(body)
}

// handleListWorkbenchScripts lists workbench scripts filtered by optional scope,
// projectId, limit, and offset query parameters.
func (a *API) handleListWorkbenchScripts(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	scope := strings.TrimSpace(q.Get("scope"))
	if scope != "" && scope != store.WorkbenchScopeGlobal && scope != store.WorkbenchScopeProject {
		writeError(w, http.StatusBadRequest, "invalid_query", "scope must be global or project")
		return
	}
	var limit, offset int
	if rawLimit := strings.TrimSpace(q.Get("limit")); rawLimit != "" {
		parsed, err := strconv.Atoi(rawLimit)
		if err != nil || parsed < 0 || parsed > store.MaxWorkbenchListLimit {
			writeError(w, http.StatusBadRequest, "invalid_query", fmt.Sprintf("limit must be an integer between 0 and %d", store.MaxWorkbenchListLimit))
			return
		}
		limit = parsed
	}
	if rawOffset := strings.TrimSpace(q.Get("offset")); rawOffset != "" {
		parsed, err := strconv.Atoi(rawOffset)
		if err != nil || parsed < 0 {
			writeError(w, http.StatusBadRequest, "invalid_query", "offset must be a non-negative integer")
			return
		}
		offset = parsed
	}
	scripts, err := a.store.ListWorkbenchScripts(r.Context(), store.WorkbenchScriptFilter{
		Scope:     scope,
		ProjectID: strings.TrimSpace(q.Get("projectId")),
		Limit:     limit,
		Offset:    offset,
	})
	if err != nil {
		if errors.Is(err, store.ErrInvalidWorkbenchScript) {
			writeError(w, http.StatusBadRequest, "invalid_query", err.Error())
			return
		}
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"scripts": scripts})
}

// handleGetWorkbenchScript returns a single stored workbench script by ID.
func (a *API) handleGetWorkbenchScript(w http.ResponseWriter, r *http.Request) {
	script, err := a.store.GetWorkbenchScript(r.Context(), r.PathValue("id"))
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"script": script})
}

// handlePutWorkbenchScript creates or updates one workbench script after
// verifying the internal write credential and optional expectedVersion guard.
func (a *API) handlePutWorkbenchScript(w http.ResponseWriter, r *http.Request) {
	if !a.requireInternalWrite(w, r) {
		return
	}
	var req workbenchScriptPayload
	if err := decodeBody(r, &req); err != nil {
		badJSON(w)
		return
	}
	input, err := toWorkbenchScriptInput(r.PathValue("id"), req)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_script", err.Error())
		return
	}
	script, created, err := a.store.UpsertWorkbenchScript(r.Context(), input)
	if err != nil {
		var conflict *store.VersionConflictError
		if errors.As(err, &conflict) {
			writeWorkbenchVersionConflict(w, conflict.CurrentVersion)
			return
		}
		if errors.Is(err, store.ErrInvalidWorkbenchScript) {
			writeError(w, http.StatusBadRequest, "invalid_script", err.Error())
			return
		}
		writeStoreError(w, err)
		return
	}
	scriptCopy := script
	a.notifyWorkbenchChanged("saved", script.ID, &scriptCopy)
	status := http.StatusOK
	if created {
		status = http.StatusCreated
	}
	writeJSON(w, status, map[string]any{"script": script, "created": created})
}

// handleDeleteWorkbenchScript removes one workbench script by ID after
// verifying the internal write credential.
func (a *API) handleDeleteWorkbenchScript(w http.ResponseWriter, r *http.Request) {
	if !a.requireInternalWrite(w, r) {
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if err := a.store.DeleteWorkbenchScript(r.Context(), id); err != nil {
		writeStoreError(w, err)
		return
	}
	a.notifyWorkbenchChanged("deleted", id, nil)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": true, "id": id})
}

// handleImportWorkbenchScripts imports a batch of workbench scripts
// transactionally and idempotently, emitting a change event when at least one
// script is inserted or upgraded.
func (a *API) handleImportWorkbenchScripts(w http.ResponseWriter, r *http.Request) {
	if !a.requireInternalWrite(w, r) {
		return
	}
	var req importWorkbenchScriptsRequest
	if err := decodeBody(r, &req); err != nil {
		badJSON(w)
		return
	}
	if req.Scripts == nil {
		writeError(w, http.StatusBadRequest, "invalid_script", "scripts array is required")
		return
	}
	if len(req.Scripts) > store.MaxWorkbenchImportBatchSize {
		writeError(w, http.StatusBadRequest, "invalid_script", fmt.Sprintf("import batch exceeds %d scripts", store.MaxWorkbenchImportBatchSize))
		return
	}
	inputs := make([]store.WorkbenchScriptInput, len(req.Scripts))
	for i, item := range req.Scripts {
		input, err := toWorkbenchScriptInput(item.ID, item)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid_script", fmt.Sprintf("scripts[%d]: %v", i, err))
			return
		}
		inputs[i] = input
	}
	result, err := a.store.ImportWorkbenchScripts(r.Context(), inputs)
	if err != nil {
		if errors.Is(err, store.ErrInvalidWorkbenchScript) {
			writeError(w, http.StatusBadRequest, "invalid_script", err.Error())
			return
		}
		writeStoreError(w, err)
		return
	}
	if len(result.Imported) > 0 {
		a.notifyWorkbenchChanged("imported", "", nil)
	}
	writeJSON(w, http.StatusOK, result)
}
