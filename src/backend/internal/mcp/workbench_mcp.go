// Embedded MCP tools for declarative workbench scripts: direct offline SQLite
// reads, compiler/preview forwarding over the editor bridge, and
// editor-authorized saves that broadcast live change events to all windows.

package mcp

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"

	"rperedux/server/internal/store"
)

// workbenchChangedEvent is the bridge event emitted whenever a workbench script
// is saved, deleted, or imported.
const workbenchChangedEvent = "workbench_scripts.changed"

func (s *Server) registerWorkbenchMCPTools() {
	s.RegisterMCPTool(MCPTool{
		Name:        "workbench_scripts_list",
		Description: "List stored declarative workbench scripts from SQLite (works even when no editor window is connected).",
		InputSchema: map[string]any{
			"type": "object",
			"properties": map[string]any{
				"scope": map[string]any{
					"type":        "string",
					"enum":        []string{store.WorkbenchScopeGlobal, store.WorkbenchScopeProject},
					"description": "Optional scope filter: 'global' or 'project'.",
				},
				"projectId": map[string]any{
					"type":        "string",
					"description": "Optional project ID filter.",
				},
				"limit": map[string]any{
					"type":        "integer",
					"description": "Optional maximum number of scripts to return.",
				},
				"offset": map[string]any{
					"type":        "integer",
					"description": "Optional pagination offset.",
				},
			},
			"additionalProperties": false,
		},
		Group:   "workbench",
		Handler: s.mcpToolWorkbenchScriptsList,
	})

	s.RegisterMCPTool(MCPTool{
		Name:        "workbench_script_get",
		Description: "Load one declarative workbench script by ID directly from SQLite.",
		InputSchema: map[string]any{
			"type":     "object",
			"required": []string{"id"},
			"properties": map[string]any{
				"id": map[string]any{
					"type":        "string",
					"description": "Workbench script ID.",
				},
			},
			"additionalProperties": false,
		},
		Group:   "workbench",
		Handler: s.mcpToolWorkbenchScriptGet,
	})

	s.RegisterMCPTool(MCPTool{
		Name:        "workbench_script_compile",
		Description: "Compile a declarative workbench script through a connected editor window and return diagnostics and capabilities.",
		InputSchema: map[string]any{
			"type": "object",
			"properties": map[string]any{
				"id": map[string]any{
					"type":        "string",
					"description": "Optional stored script ID to load when neither program nor steps is supplied.",
				},
				"name": map[string]any{
					"type":        "string",
					"description": "Optional script display name.",
				},
				"steps": map[string]any{
					"type":        "array",
					"description": "Optional declarative step array.",
				},
				"program": map[string]any{
					"type":        "object",
					"description": "Optional declarative program object.",
				},
				"parameters": map[string]any{
					"anyOf": []map[string]any{
						{"type": "array"},
						{"type": "object"},
					},
					"description": "Optional script parameter schema definitions (JSON array or ExtensionParameterSchema object).",
				},
				"instanceId": map[string]any{
					"type":        "string",
					"description": "Optional target editor instance ID.",
				},
			},
		},
		Group:   "workbench",
		Handler: s.mcpToolWorkbenchScriptCompile,
	})

	s.RegisterMCPTool(MCPTool{
		Name:        "workbench_script_save",
		Description: "Request editor authorization to save a declarative workbench script, persist it to SQLite when authorized, and broadcast a change event.",
		InputSchema: map[string]any{
			"type":     "object",
			"required": []string{"name"},
			"properties": map[string]any{
				"id": map[string]any{
					"type":        "string",
					"description": "Optional script ID; generated automatically when omitted.",
				},
				"name": map[string]any{
					"type":        "string",
					"description": "Non-empty script name.",
				},
				"description": map[string]any{
					"type":        "string",
					"description": "Optional script description.",
				},
				"scope": map[string]any{
					"type":        "string",
					"enum":        []string{store.WorkbenchScopeGlobal, store.WorkbenchScopeProject},
					"description": "Storage scope ('global' or 'project'; defaults to 'global').",
				},
				"projectId": map[string]any{
					"type":        "string",
					"description": "Project ID required when scope is 'project'.",
				},
				"folder": map[string]any{
					"type":        "string",
					"description": "Optional workbench folder path.",
				},
				"steps": map[string]any{
					"type":        "array",
					"description": "Declarative step array (wrapped into {\"steps\": [...]} when program is omitted).",
				},
				"program": map[string]any{
					"type":        "object",
					"description": "Declarative program JSON object.",
				},
				"parameters": map[string]any{
					"anyOf": []map[string]any{
						{"type": "array"},
						{"type": "object"},
					},
					"description": "Optional parameter definitions (JSON array or ExtensionParameterSchema object; defaults to []).",
				},
				"triggers": map[string]any{
					"type":        "array",
					"description": "Optional declarative trigger definitions array (defaults to []).",
				},
				"expectedVersion": map[string]any{
					"type":        "integer",
					"description": "Optional optimistic-concurrency version check for updates.",
				},
				"instanceId": map[string]any{
					"type":        "string",
					"description": "Optional target editor instance ID.",
				},
			},
		},
		Group:   "workbench",
		Handler: s.mcpToolWorkbenchScriptSave,
	})

	s.RegisterMCPTool(MCPTool{
		Name:        "workbench_script_preview",
		Description: "Preview a declarative workbench script against the connected editor chart, returning structured diff metadata and an optional rendered preview frame.",
		InputSchema: map[string]any{
			"type": "object",
			"properties": map[string]any{
				"id": map[string]any{
					"type":        "string",
					"description": "Optional stored script ID to load when neither program nor steps is supplied.",
				},
				"name": map[string]any{
					"type":        "string",
					"description": "Optional script display name.",
				},
				"steps": map[string]any{
					"type":        "array",
					"description": "Optional declarative step array.",
				},
				"program": map[string]any{
					"type":        "object",
					"description": "Optional declarative program object.",
				},
				"parameters": map[string]any{
					"anyOf": []map[string]any{
						{"type": "array"},
						{"type": "object"},
					},
					"description": "Optional script parameter definitions (JSON array or ExtensionParameterSchema object).",
				},
				"values": map[string]any{
					"type":        "object",
					"description": "Optional parameter values for preview execution.",
				},
				"includeFrame": map[string]any{
					"type":        "boolean",
					"description": "When true, render an offscreen preview frame image.",
				},
				"seconds": map[string]any{
					"type":        "number",
					"description": "Optional preview frame timestamp in seconds.",
				},
				"beat": map[string]any{
					"anyOf": []map[string]any{
						{"type": "number"},
						{
							"type":     "array",
							"items":    map[string]any{"type": "number"},
							"minItems": 3,
							"maxItems": 3,
						},
					},
					"description": "Optional preview frame beat triple [measure, numerator, denominator] or numeric beat.",
				},
				"width": map[string]any{
					"type":        "integer",
					"description": "Optional preview frame width in pixels.",
				},
				"height": map[string]any{
					"type":        "integer",
					"description": "Optional preview frame height in pixels.",
				},
				"format": map[string]any{
					"type":        "string",
					"enum":        []string{"png", "jpeg", "webp"},
					"description": "Optional preview frame image format.",
				},
				"instanceId": map[string]any{
					"type":        "string",
					"description": "Optional target editor instance ID.",
				},
			},
		},
		Group:   "workbench",
		Handler: s.mcpToolWorkbenchScriptPreview,
	})
}

type codeCellPreferenceState struct {
	enabled          bool
	accessMode       string
	allowScriptWrite bool
}

// readCodeCellPreferenceState reads the persisted Code Cell consent switches
// from SQLite so MCP tools enforce access tiers consistently with the frontend.
func (s *Server) readCodeCellPreferenceState(ctx context.Context, ws WorkbenchStore) (codeCellPreferenceState, *MCPToolResult) {
	raw, err := ws.GetPreferences(ctx)
	if err != nil {
		return codeCellPreferenceState{}, mcpToolErrorResult("unavailable", "failed to inspect code-execution preference", nil)
	}
	var doc struct {
		Settings map[string]any `json:"settings"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		return codeCellPreferenceState{enabled: false, accessMode: "off"}, nil
	}
	enabled, ok := doc.Settings["code-execution-enabled"].(bool)
	if !ok || !enabled {
		return codeCellPreferenceState{enabled: false, accessMode: "off"}, nil
	}
	mode := "write"
	if rawMode, exists := doc.Settings["code-cell-access-mode"]; exists && rawMode != nil {
		modeStr, ok := rawMode.(string)
		if !ok {
			mode = "off"
		} else {
			switch modeStr {
			case "off", "read", "write":
				mode = modeStr
			default:
				mode = "off"
			}
		}
	}
	allowScriptWrite, _ := doc.Settings["code-cell-allow-script-write"].(bool)
	return codeCellPreferenceState{
		enabled:          mode != "off",
		accessMode:       mode,
		allowScriptWrite: allowScriptWrite,
	}, nil
}

// requireCodeExecutionEnabled verifies that persisted preferences allow AI
// access (`read` or `write`, not `off`) before offline or forwarded workbench
// read/compile/preview operations run.
func (s *Server) requireCodeExecutionEnabled(ctx context.Context, ws WorkbenchStore) *MCPToolResult {
	state, errRes := s.readCodeCellPreferenceState(ctx, ws)
	if errRes != nil {
		return errRes
	}
	if !state.enabled || state.accessMode == "off" {
		return mcpToolErrorResult("disabled", "Code execution is disabled in Settings", nil)
	}
	return nil
}

// requireWorkbenchScriptWritePreference verifies persisted preferences permit
// workbench script writes: code execution enabled, access mode set to `write`
// (rejecting `read` and `off`), and `code-cell-allow-script-write` explicitly true.
func (s *Server) requireWorkbenchScriptWritePreference(ctx context.Context, ws WorkbenchStore) *MCPToolResult {
	state, errRes := s.readCodeCellPreferenceState(ctx, ws)
	if errRes != nil {
		return errRes
	}
	if !state.enabled || state.accessMode == "off" {
		return mcpToolErrorResult("disabled", "Code execution is disabled in Settings", nil)
	}
	if state.accessMode != "write" {
		return mcpToolErrorResult("capabilityDenied", "Code execution is in read-only mode. Switch AI access mode to write in Settings to let agents save scripts.", nil)
	}
	if !state.allowScriptWrite {
		return mcpToolErrorResult("capabilityDenied", "Workbench script writes are disabled. Enable allowScriptWrite in Settings to let agents save scripts.", nil)
	}
	return nil
}

func (s *Server) mcpToolWorkbenchScriptsList(ctx context.Context, args map[string]any) (*MCPToolResult, error) {
	ws := s.getWorkbenchStore()
	if ws == nil {
		return mcpToolErrorResult("unavailable", "workbench script store is not configured", nil), nil
	}
	if errRes := s.requireCodeExecutionEnabled(ctx, ws); errRes != nil {
		return errRes, nil
	}
	scope, err := extractOptionalString(args, "scope")
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	if scope != "" && scope != store.WorkbenchScopeGlobal && scope != store.WorkbenchScopeProject {
		return mcpToolErrorResult("invalid_request", "scope must be global or project", nil), nil
	}
	projectID, err := extractOptionalString(args, "projectId")
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	limitPtr, err := extractOptionalInt(args, "limit")
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	offsetPtr, err := extractOptionalInt(args, "offset")
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	filter := store.WorkbenchScriptFilter{
		Scope:     scope,
		ProjectID: projectID,
	}
	if limitPtr != nil {
		filter.Limit = *limitPtr
	}
	if offsetPtr != nil {
		filter.Offset = *offsetPtr
	}
	scripts, err := ws.ListWorkbenchScripts(ctx, filter)
	if err != nil {
		if errors.Is(err, store.ErrInvalidWorkbenchScript) {
			return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
		}
		return mcpToolErrorResult("database_error", err.Error(), nil), nil
	}
	return mcpJSONToolResult(map[string]any{"ok": true, "scripts": scripts}, false), nil
}

func (s *Server) mcpToolWorkbenchScriptGet(ctx context.Context, args map[string]any) (*MCPToolResult, error) {
	ws := s.getWorkbenchStore()
	if ws == nil {
		return mcpToolErrorResult("unavailable", "workbench script store is not configured", nil), nil
	}
	if errRes := s.requireCodeExecutionEnabled(ctx, ws); errRes != nil {
		return errRes, nil
	}
	id, err := extractOptionalString(args, "id")
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	if id == "" {
		return mcpToolErrorResult("invalid_request", "id must be a non-empty string", nil), nil
	}
	script, err := ws.GetWorkbenchScript(ctx, id)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return mcpToolErrorResult("not_found", fmt.Sprintf("workbench script %q not found", id), nil), nil
		}
		return mcpToolErrorResult("database_error", err.Error(), nil), nil
	}
	return mcpJSONToolResult(map[string]any{"ok": true, "script": script}, false), nil
}

func (s *Server) mcpToolWorkbenchScriptCompile(ctx context.Context, args map[string]any) (*MCPToolResult, error) {
	if ws := s.getWorkbenchStore(); ws != nil {
		if errRes := s.requireCodeExecutionEnabled(ctx, ws); errRes != nil {
			return errRes, nil
		}
	}
	params := cloneMap(args)
	instanceID, err := resolveRequestInstanceID(nil, params)
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	if errResult := s.prepareWorkbenchForwardParams(ctx, params); errResult != nil {
		return errResult, nil
	}
	response, err := s.forward(ctx, instanceID, map[string]any{
		"method": "workbench.compile",
		"params": params,
	})
	if err != nil {
		if ctx.Err() != nil {
			return nil, &jsonRPCError{Code: jsonRPCServerError, Message: err.Error()}
		}
		return mcpForwardErrorResult(err), nil
	}
	if ok, _ := response["ok"].(bool); !ok {
		return mcpBridgeFailureResult(response, "The editor rejected the workbench compile request"), nil
	}
	value := response["value"]
	isErr := false
	if resultMap, ok := value.(map[string]any); ok {
		if innerOK, hasOK := resultMap["ok"].(bool); hasOK && !innerOK {
			isErr = true
		}
	}
	return mcpJSONToolResult(value, isErr), nil
}

func (s *Server) mcpToolWorkbenchScriptSave(ctx context.Context, args map[string]any) (*MCPToolResult, error) {
	ws := s.getWorkbenchStore()
	if ws == nil {
		return mcpToolErrorResult("unavailable", "workbench script store is not configured", nil), nil
	}
	if errRes := s.requireWorkbenchScriptWritePreference(ctx, ws); errRes != nil {
		return errRes, nil
	}
	params := cloneMap(args)
	instanceID, err := resolveRequestInstanceID(nil, params)
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}

	id, err := extractOptionalString(params, "id")
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	name, err := extractOptionalString(params, "name")
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	if name == "" {
		return mcpToolErrorResult("invalid_request", "name must be a non-empty string", nil), nil
	}
	description, err := extractOptionalRawString(params, "description")
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	scope, err := extractOptionalString(params, "scope")
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	if scope == "" {
		scope = store.WorkbenchScopeGlobal
	}
	if scope != store.WorkbenchScopeGlobal && scope != store.WorkbenchScopeProject {
		return mcpToolErrorResult("invalid_request", "scope must be global or project", nil), nil
	}
	projectID, err := extractOptionalString(params, "projectId")
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	if scope == store.WorkbenchScopeGlobal {
		projectID = ""
	} else if projectID == "" {
		return mcpToolErrorResult("invalid_request", "projectId is required when scope is project", nil), nil
	}
	folder, err := extractOptionalString(params, "folder")
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	programRaw, programObj, hasProgram, err := resolveMCPWorkbenchProgram(params)
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	if !hasProgram {
		return mcpToolErrorResult("invalid_request", "program or steps is required", nil), nil
	}
	parametersRaw, parametersVal, _, err := resolveMCPWorkbenchParameters(params)
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	triggersRaw, triggersVal, _, err := resolveMCPWorkbenchTriggers(params)
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	expectedVersion, err := extractOptionalInt(params, "expectedVersion")
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}

	if id == "" {
		generated, genErr := newWorkbenchScriptID()
		if genErr != nil {
			return mcpToolErrorResult("internal_error", "failed to generate workbench script ID", nil), nil
		}
		id = generated
	}

	authParams := map[string]any{
		"id":          id,
		"name":        name,
		"description": description,
		"scope":       scope,
		"projectId":   projectID,
		"folder":      folder,
		"program":     programObj,
		"parameters":  parametersVal,
		"triggers":    triggersVal,
	}
	if steps, hasSteps := params["steps"]; hasSteps && steps != nil {
		authParams["steps"] = steps
	}
	if expectedVersion != nil {
		authParams["expectedVersion"] = *expectedVersion
	}

	// Always authorize with the connected editor before mutating SQLite.
	response, err := s.forward(ctx, instanceID, map[string]any{
		"method": "workbench.authorizeSave",
		"params": authParams,
	})
	if err != nil {
		if ctx.Err() != nil {
			return nil, &jsonRPCError{Code: jsonRPCServerError, Message: err.Error()}
		}
		return mcpForwardErrorResult(err), nil
	}
	if ok, _ := response["ok"].(bool); !ok {
		return mcpBridgeFailureResult(response, "The editor denied saving the workbench script"), nil
	}

	valueMap, ok := response["value"].(map[string]any)
	if !ok || valueMap == nil {
		return mcpToolErrorResult("capabilityDenied", "The editor returned an invalid save authorization payload", nil), nil
	}
	if innerOK, hasOK := valueMap["ok"].(bool); hasOK && !innerOK {
		return mcpBridgeFailureResult(valueMap, "The editor denied saving the workbench script"), nil
	}
	authorized, _ := valueMap["authorized"].(bool)
	if !authorized {
		if _, hasErr := valueMap["error"]; hasErr {
			return mcpBridgeFailureResult(valueMap, "The editor denied saving the workbench script"), nil
		}
		return mcpToolErrorResult("capabilityDenied", "The editor did not explicitly authorize saving the workbench script", nil), nil
	}
	canExecute, _ := valueMap["canExecute"].(bool)
	if !canExecute {
		if _, hasErr := valueMap["error"]; hasErr {
			return mcpBridgeFailureResult(valueMap, "The workbench script failed compilation and cannot be saved"), nil
		}
		return mcpToolErrorResult("compile_error", "The workbench script failed compilation and cannot be saved", map[string]any{
			"canExecute":  false,
			"diagnostics": valueMap["diagnostics"],
		}), nil
	}

	var diagnostics any = []any{}
	if rawDiag, exists := valueMap["diagnostics"]; exists && rawDiag != nil {
		diagnostics = rawDiag
	}

	saved, created, err := ws.UpsertWorkbenchScript(ctx, store.WorkbenchScriptInput{
		ID:              id,
		Name:            name,
		Description:     description,
		Scope:           scope,
		ProjectID:       projectID,
		Folder:          folder,
		Program:         programRaw,
		Parameters:      parametersRaw,
		Triggers:        triggersRaw,
		Origin:          store.WorkbenchOriginAI,
		ExpectedVersion: expectedVersion,
	})
	if err != nil {
		var conflict *store.VersionConflictError
		if errors.As(err, &conflict) {
			return mcpToolErrorResult("version_conflict", conflict.Error(), map[string]any{
				"currentVersion": conflict.CurrentVersion,
			}), nil
		}
		if errors.Is(err, store.ErrInvalidWorkbenchScript) {
			return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
		}
		return mcpToolErrorResult("database_error", err.Error(), nil), nil
	}

	s.BroadcastEvent(workbenchChangedEvent, map[string]any{
		"action": "saved",
		"id":     saved.ID,
		"script": saved,
	})

	return mcpJSONToolResult(map[string]any{
		"ok":          true,
		"created":     created,
		"script":      saved,
		"diagnostics": diagnostics,
	}, false), nil
}

func (s *Server) mcpToolWorkbenchScriptPreview(ctx context.Context, args map[string]any) (*MCPToolResult, error) {
	if ws := s.getWorkbenchStore(); ws != nil {
		if errRes := s.requireCodeExecutionEnabled(ctx, ws); errRes != nil {
			return errRes, nil
		}
	}
	params := cloneMap(args)
	instanceID, err := resolveRequestInstanceID(nil, params)
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	if errResult := s.prepareWorkbenchForwardParams(ctx, params); errResult != nil {
		return errResult, nil
	}
	response, err := s.forward(ctx, instanceID, map[string]any{
		"method": "workbench.preview",
		"params": params,
	})
	if err != nil {
		if ctx.Err() != nil {
			return nil, &jsonRPCError{Code: jsonRPCServerError, Message: err.Error()}
		}
		return mcpForwardErrorResult(err), nil
	}
	if ok, _ := response["ok"].(bool); !ok {
		return mcpBridgeFailureResult(response, "The editor rejected the workbench preview request"), nil
	}

	value := response["value"]
	valueMap, ok := value.(map[string]any)
	if !ok || valueMap == nil {
		return mcpJSONToolResult(value, false), nil
	}
	isErr := false
	if innerOK, hasOK := valueMap["ok"].(bool); hasOK && !innerOK {
		isErr = true
	}

	frame, hasFrame := valueMap["frame"].(map[string]any)
	if hasFrame && frame != nil {
		if dataURL, _ := frame["dataUrl"].(string); strings.TrimSpace(dataURL) != "" {
			_, mimeType, err := decodeFrameImage(frame)
			if err != nil {
				return mcpToolErrorResult("runtime", err.Error(), nil), nil
			}
			comma := strings.IndexByte(dataURL, ',')
			b64Data := strings.TrimSpace(dataURL[comma+1:])

			sanitizedFrame := make(map[string]any, len(frame))
			for k, v := range frame {
				if k == "dataUrl" {
					continue
				}
				sanitizedFrame[k] = v
			}
			metadata := cloneMap(valueMap)
			metadata["frame"] = sanitizedFrame
			metaJSON, _ := json.Marshal(metadata)
			return &MCPToolResult{
				Content: []MCPContent{
					{Type: "image", Data: b64Data, MimeType: mimeType},
					{Type: "text", Text: string(metaJSON)},
				},
				IsError: isErr,
			}, nil
		}
	}

	return mcpJSONToolResult(valueMap, isErr), nil
}

// prepareWorkbenchForwardParams validates inline program/steps/parameters or,
// when only id is supplied, loads the script from SQLite into params.
func (s *Server) prepareWorkbenchForwardParams(ctx context.Context, params map[string]any) *MCPToolResult {
	id, err := extractOptionalString(params, "id")
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil)
	}
	if _, err := extractOptionalString(params, "name"); err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil)
	}

	hasInlineProgram := params["program"] != nil
	hasInlineSteps := params["steps"] != nil
	if hasInlineProgram || hasInlineSteps {
		_, programObj, _, err := resolveMCPWorkbenchProgram(params)
		if err != nil {
			return mcpToolErrorResult("invalid_request", err.Error(), nil)
		}
		if hasInlineProgram {
			params["program"] = programObj
		}
		if params["parameters"] != nil {
			_, parametersArr, _, err := resolveMCPWorkbenchParameters(params)
			if err != nil {
				return mcpToolErrorResult("invalid_request", err.Error(), nil)
			}
			params["parameters"] = parametersArr
		}
		return nil
	}

	if id == "" {
		return mcpToolErrorResult("invalid_request", "either id, program, or steps is required", nil)
	}
	ws := s.getWorkbenchStore()
	if ws == nil {
		return mcpToolErrorResult("unavailable", "workbench script store is not configured", nil)
	}
	if errRes := s.requireCodeExecutionEnabled(ctx, ws); errRes != nil {
		return errRes
	}
	script, err := ws.GetWorkbenchScript(ctx, id)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return mcpToolErrorResult("not_found", fmt.Sprintf("workbench script %q not found", id), nil)
		}
		return mcpToolErrorResult("database_error", err.Error(), nil)
	}

	var programObj any
	if err := json.Unmarshal(script.Program, &programObj); err != nil {
		return mcpToolErrorResult("database_error", "stored workbench program is invalid JSON", nil)
	}
	params["program"] = programObj

	if params["parameters"] == nil {
		var parametersArr any
		if err := json.Unmarshal(script.Parameters, &parametersArr); err == nil {
			params["parameters"] = parametersArr
		} else {
			params["parameters"] = []any{}
		}
	} else {
		_, parametersArr, _, err := resolveMCPWorkbenchParameters(params)
		if err != nil {
			return mcpToolErrorResult("invalid_request", err.Error(), nil)
		}
		params["parameters"] = parametersArr
	}

	if existingName, _ := params["name"].(string); strings.TrimSpace(existingName) == "" {
		params["name"] = script.Name
	}
	return nil
}

func mcpJSONToolResult(payload any, isError bool) *MCPToolResult {
	encoded, _ := json.Marshal(payload)
	return &MCPToolResult{
		Content: []MCPContent{{Type: "text", Text: string(encoded)}},
		IsError: isError,
	}
}

func extractOptionalRawString(args map[string]any, key string) (string, error) {
	if args == nil {
		return "", nil
	}
	raw, exists := args[key]
	if !exists || raw == nil {
		return "", nil
	}
	str, ok := raw.(string)
	if !ok {
		return "", fmt.Errorf("%s must be a string", key)
	}
	return str, nil
}

func extractOptionalInt(args map[string]any, key string) (*int, error) {
	if args == nil {
		return nil, nil
	}
	raw, exists := args[key]
	if !exists || raw == nil {
		return nil, nil
	}
	switch v := raw.(type) {
	case int:
		val := v
		return &val, nil
	case int64:
		val := int(v)
		return &val, nil
	case float64:
		if math.IsNaN(v) || math.IsInf(v, 0) || math.Trunc(v) != v {
			return nil, fmt.Errorf("%s must be an integer", key)
		}
		val := int(v)
		return &val, nil
	case json.Number:
		i, err := v.Int64()
		if err != nil {
			return nil, fmt.Errorf("%s must be an integer", key)
		}
		val := int(i)
		return &val, nil
	default:
		return nil, fmt.Errorf("%s must be an integer", key)
	}
}

func resolveMCPWorkbenchProgram(args map[string]any) (json.RawMessage, any, bool, error) {
	if rawProgram, exists := args["program"]; exists && rawProgram != nil {
		var rawBytes []byte
		if str, ok := rawProgram.(string); ok {
			rawBytes = []byte(strings.TrimSpace(str))
		} else {
			encoded, err := json.Marshal(rawProgram)
			if err != nil {
				return nil, nil, false, errors.New("program must be valid JSON")
			}
			rawBytes = encoded
		}
		rawBytes = bytes.TrimSpace(rawBytes)
		if len(rawBytes) == 0 || !json.Valid(rawBytes) {
			return nil, nil, false, errors.New("program must be valid JSON")
		}
		var obj map[string]any
		if err := json.Unmarshal(rawBytes, &obj); err != nil || obj == nil {
			return nil, nil, false, errors.New("program must be a JSON object")
		}
		var compacted bytes.Buffer
		if err := json.Compact(&compacted, rawBytes); err != nil {
			return nil, nil, false, errors.New("program could not be encoded")
		}
		return json.RawMessage(compacted.Bytes()), obj, true, nil
	}

	if rawSteps, exists := args["steps"]; exists && rawSteps != nil {
		var rawBytes []byte
		if str, ok := rawSteps.(string); ok {
			rawBytes = []byte(strings.TrimSpace(str))
		} else {
			encoded, err := json.Marshal(rawSteps)
			if err != nil {
				return nil, nil, false, errors.New("steps must be valid JSON")
			}
			rawBytes = encoded
		}
		rawBytes = bytes.TrimSpace(rawBytes)
		if len(rawBytes) == 0 || !json.Valid(rawBytes) {
			return nil, nil, false, errors.New("steps must be valid JSON")
		}
		var list []any
		if err := json.Unmarshal(rawBytes, &list); err != nil || list == nil {
			return nil, nil, false, errors.New("steps must be a JSON array")
		}
		wrappedObj := map[string]any{"steps": list}
		wrappedBytes, err := json.Marshal(wrappedObj)
		if err != nil {
			return nil, nil, false, errors.New("steps could not be wrapped into program")
		}
		return json.RawMessage(wrappedBytes), wrappedObj, true, nil
	}

	return nil, nil, false, nil
}

func resolveMCPWorkbenchParameters(args map[string]any) (json.RawMessage, any, bool, error) {
	rawParams, exists := args["parameters"]
	if !exists || rawParams == nil {
		return json.RawMessage("[]"), []any{}, false, nil
	}
	var rawBytes []byte
	if str, ok := rawParams.(string); ok {
		rawBytes = []byte(strings.TrimSpace(str))
	} else {
		encoded, err := json.Marshal(rawParams)
		if err != nil {
			return nil, nil, false, errors.New("parameters must be valid JSON")
		}
		rawBytes = encoded
	}
	rawBytes = bytes.TrimSpace(rawBytes)
	if len(rawBytes) == 0 || !json.Valid(rawBytes) {
		return nil, nil, false, errors.New("parameters must be valid JSON")
	}
	var decoded any
	switch rawBytes[0] {
	case '[':
		var list []any
		if err := json.Unmarshal(rawBytes, &list); err != nil || list == nil {
			return nil, nil, false, errors.New("parameters must be a JSON array or object")
		}
		decoded = list
	case '{':
		var obj map[string]any
		if err := json.Unmarshal(rawBytes, &obj); err != nil || obj == nil {
			return nil, nil, false, errors.New("parameters must be a JSON array or object")
		}
		decoded = obj
	default:
		return nil, nil, false, errors.New("parameters must be a JSON array or object")
	}
	var compacted bytes.Buffer
	if err := json.Compact(&compacted, rawBytes); err != nil {
		return nil, nil, false, errors.New("parameters could not be encoded")
	}
	return json.RawMessage(compacted.Bytes()), decoded, true, nil
}

func resolveMCPWorkbenchTriggers(args map[string]any) (json.RawMessage, any, bool, error) {
	rawTriggers, exists := args["triggers"]
	if !exists || rawTriggers == nil {
		return json.RawMessage("[]"), []any{}, false, nil
	}
	var rawBytes []byte
	if str, ok := rawTriggers.(string); ok {
		rawBytes = []byte(strings.TrimSpace(str))
	} else {
		encoded, err := json.Marshal(rawTriggers)
		if err != nil {
			return nil, nil, false, errors.New("triggers must be valid JSON")
		}
		rawBytes = encoded
	}
	rawBytes = bytes.TrimSpace(rawBytes)
	if len(rawBytes) == 0 || !json.Valid(rawBytes) {
		return nil, nil, false, errors.New("triggers must be valid JSON")
	}
	var list []any
	if err := json.Unmarshal(rawBytes, &list); err != nil || list == nil {
		return nil, nil, false, errors.New("triggers must be a JSON array")
	}
	var compacted bytes.Buffer
	if err := json.Compact(&compacted, rawBytes); err != nil {
		return nil, nil, false, errors.New("triggers could not be encoded")
	}
	return json.RawMessage(compacted.Bytes()), list, true, nil
}

// newWorkbenchScriptID returns a random UUID v4 identifier for newly saved
// workbench scripts when the caller omits an explicit ID.
func newWorkbenchScriptID() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	buf := make([]byte, 36)
	hex.Encode(buf[0:8], b[0:4])
	buf[8] = '-'
	hex.Encode(buf[9:13], b[4:6])
	buf[13] = '-'
	hex.Encode(buf[14:18], b[6:8])
	buf[18] = '-'
	hex.Encode(buf[19:23], b[8:10])
	buf[23] = '-'
	hex.Encode(buf[24:36], b[10:16])
	return string(buf), nil
}
