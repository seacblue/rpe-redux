// Consolidate the public MCP read and edit tools over the internal handlers.
package mcp

import (
	"context"
	"encoding/json"
	"strings"
)

// mcpToolResultPayload decodes the JSON text payload of a nested tool result so
// merged tools can compose existing results without changing their shapes.
func mcpToolResultPayload(result *MCPToolResult) any {
	if result == nil || len(result.Content) == 0 {
		return nil
	}
	var value any
	if json.Unmarshal([]byte(result.Content[0].Text), &value) == nil {
		return value
	}
	return result.Content[0].Text
}

// mcpAddResultFields adds gateway metadata to a successful JSON tool payload.
func mcpAddResultFields(result *MCPToolResult, fields map[string]any) *MCPToolResult {
	if result == nil || len(result.Content) == 0 || result.IsError {
		return result
	}
	payload, ok := mcpToolResultPayload(result).(map[string]any)
	if !ok {
		return result
	}
	for key, value := range fields {
		payload[key] = value
	}
	return mcpJSONToolResult(payload, false)
}

// mcpToolContext serves the orientation snapshot. The context view merges
// status, active document state, editor context, and the proposal review state.
func (s *Server) mcpToolContext(ctx context.Context, args map[string]any) (*MCPToolResult, error) {
	view, err := extractOptionalString(args, "view")
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	if view == "" {
		view = "all"
	}
	switch view {
	case "status":
		return s.mcpToolStatus(ctx, args)
	case "document":
		return s.mcpToolDocumentState(ctx, args)
	case "editor":
		return s.mcpToolEditorContext(ctx, args)
	case "all":
	default:
		return mcpToolErrorResult("invalid_request", "context view must be all, status, document, or editor", nil), nil
	}
	params := cloneMap(args)
	delete(params, "view")
	payload := map[string]any{}
	documentResult, err := s.mcpToolDocumentState(ctx, params)
	if err != nil {
		return nil, err
	}
	if documentResult.IsError {
		payload["documentError"] = mcpToolResultPayload(documentResult)
		return mcpJSONToolResult(payload, false), nil
	}
	documentValue := mcpToolResultPayload(documentResult)
	if documentRecord, ok := documentValue.(map[string]any); ok {
		if review, ok := documentRecord["review"]; ok {
			payload["review"] = review
			delete(documentRecord, "review")
		}
	}
	payload["document"] = documentValue
	editorResult, err := s.mcpToolEditorContext(ctx, params)
	if err != nil {
		return nil, err
	}
	editorValue := mcpToolResultPayload(editorResult)
	if editorResult.IsError {
		payload["editorError"] = editorValue
	} else {
		payload["editor"] = editorValue
	}
	return mcpJSONToolResult(payload, false), nil
}

// mcpToolRead dispatches the read-only views. The default context view folds in
// status, document state, review/pending proposals, and editor selection data.
func (s *Server) mcpToolRead(ctx context.Context, args map[string]any) (*MCPToolResult, error) {
	view, err := extractOptionalString(args, "view")
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	if view == "" {
		view = "context"
	}
	params := cloneMap(args)
	delete(params, "view")
	switch view {
	case "context":
		return s.mcpToolContext(ctx, params)
	case "summary":
		return s.mcpToolChartSummary(ctx, params)
	case "page":
		return s.mcpToolChartRead(ctx, params)
	case "inspect":
		return s.mcpToolChartInspect(ctx, params)
	case "frame":
		return s.mcpToolPreviewFrameData(ctx, params)
	default:
		return mcpToolErrorResult("invalid_request", "view must be one of: context, summary, page, inspect, frame", nil), nil
	}
}

// mcpToolEdit dispatches apply/undo/accept/reject. apply auto-validates through
// the apply pipeline; a read-only access gate falls through to a proposal.
func (s *Server) mcpToolEdit(ctx context.Context, args map[string]any) (*MCPToolResult, error) {
	action, err := extractOptionalString(args, "action")
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	if action == "" {
		return mcpToolErrorResult("invalid_request", "action is required: apply, undo, accept, reject", nil), nil
	}
	params := cloneMap(args)
	delete(params, "action")
	switch action {
	case "apply":
		result, err := s.mcpToolChartApply(ctx, params)
		if err != nil || result == nil || !result.IsError {
			return result, nil
		}
		if mcpApplyNeedsProposal(result) {
			fallback, fallbackErr := s.mcpToolChartPropose(ctx, params)
			if fallbackErr != nil {
				return nil, fallbackErr
			}
			if fallback != nil && !fallback.IsError {
				return mcpAddResultFields(fallback, map[string]any{
					"fallback": "proposal",
					"applied":  false,
				}), nil
			}
			if fallback != nil {
				return fallback, nil
			}
		}
		return result, nil
	case "undo":
		return s.mcpToolUndo(ctx, params)
	case "accept":
		return s.mcpToolProposalAccept(ctx, params)
	case "reject":
		return s.mcpToolProposalReject(ctx, params)
	default:
		return mcpToolErrorResult("invalid_request", "action must be one of: apply, undo, accept, reject", nil), nil
	}
}

// mcpApplyNeedsProposal reports whether apply failed only because the saved
// access mode is read-only (so a reviewable proposal is the allowed fallback).
func mcpApplyNeedsProposal(result *MCPToolResult) bool {
	payload, ok := mcpToolResultPayload(result).(map[string]any)
	if !ok {
		return false
	}
	errorRecord, ok := payload["error"].(map[string]any)
	if !ok {
		return false
	}
	code, _ := errorRecord["code"].(string)
	message, _ := errorRecord["message"].(string)
	return code == "disabled" && strings.Contains(message, "MCP access is read-only")
}

// mcpPendingProposalID returns the newest pending proposal id from a document
// state payload, or an empty string when none is queued.
func mcpPendingProposalID(payload any) string {
	root, ok := payload.(map[string]any)
	if !ok {
		return ""
	}
	review, ok := root["review"].(map[string]any)
	if !ok {
		return ""
	}
	pending, _ := review["pendingProposals"].([]any)
	for _, entry := range pending {
		record, ok := entry.(map[string]any)
		if !ok {
			continue
		}
		if id, _ := record["id"].(string); id != "" {
			return id
		}
	}
	return ""
}

// mcpToolUndo cancels the newest pending proposal when no explicit history
// selector is supplied; otherwise it rolls back applied AI edits through the
// existing selective-undo handler.
func (s *Server) mcpToolUndo(ctx context.Context, params map[string]any) (*MCPToolResult, error) {
	hasSelector := false
	for _, key := range []string{"entryId", "requestId", "clientId"} {
		value, exists := params[key]
		if !exists || value == nil {
			continue
		}
		if text, ok := value.(string); ok && strings.TrimSpace(text) == "" {
			continue
		}
		hasSelector = true
		break
	}
	if !hasSelector {
		stateResult, err := s.mcpToolDocumentState(ctx, params)
		if err == nil && stateResult != nil && !stateResult.IsError {
			if proposalID := mcpPendingProposalID(mcpToolResultPayload(stateResult)); proposalID != "" {
				rejectParams := map[string]any{"proposalId": proposalID}
				if instance, exists := params["instanceId"]; exists {
					rejectParams["instanceId"] = instance
				}
				rejected, rejectErr := s.mcpToolProposalReject(ctx, rejectParams)
				if rejectErr != nil {
					return nil, rejectErr
				}
				if rejected == nil || rejected.IsError {
					return rejected, nil
				}
				return mcpAddResultFields(rejected, map[string]any{"undoTarget": "proposal"}), nil
			}
		}
	}
	result, err := s.mcpToolUndoAi(ctx, params)
	if err != nil || result == nil || result.IsError {
		return result, err
	}
	return mcpAddResultFields(result, map[string]any{"undoTarget": "edit"}), nil
}
