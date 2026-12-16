// Keep bounded MCP call previews for the local editor's activity view.
package mcp

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"
)

const (
	mcpCallLogLimit     = 160
	mcpCallPreviewLimit = 1600
)

// MCPCallRecord is one completed JSON-RPC call seen by /mcp. Request and
// Response are bounded previews so the in-memory log stays cheap to poll.
type MCPCallRecord struct {
	ID         uint64    `json:"id"`
	At         time.Time `json:"at"`
	DurationMs float64   `json:"durationMs"`
	Method     string    `json:"method"`
	Target     string    `json:"target,omitempty"`
	Status     string    `json:"status"`
	Request    string    `json:"request,omitempty"`
	Response   string    `json:"response,omitempty"`
}

func truncateMCPPreview(text string, limit int) string {
	runes := []rune(text)
	if len(runes) <= limit {
		return text
	}
	return string(runes[:limit]) + fmt.Sprintf("… truncated (%d chars)", len(runes))
}

func mcpRequestTarget(method string, params json.RawMessage) string {
	switch method {
	case "tools/call":
		var payload struct {
			Name string `json:"name"`
		}
		if json.Unmarshal(params, &payload) == nil {
			return strings.TrimSpace(payload.Name)
		}
	case "resources/read":
		var payload struct {
			URI string `json:"uri"`
		}
		if json.Unmarshal(params, &payload) == nil {
			return strings.TrimSpace(payload.URI)
		}
	}
	return ""
}

// beginMCPCall appends a pending record before dispatch so the UI can show a
// call that is currently in flight. Notifications (no JSON-RPC id) are ignored;
// the returned id is zero when the message is not a tracked request.
func (s *Server) beginMCPCall(started time.Time, raw []byte) (uint64, bool) {
	var probe struct {
		Method string          `json:"method"`
		Params json.RawMessage `json:"params"`
		ID     json.RawMessage `json:"id"`
	}
	if json.Unmarshal(raw, &probe) != nil || probe.Method == "" {
		return 0, false
	}
	idText := strings.TrimSpace(string(probe.ID))
	if idText == "" || idText == "null" {
		return 0, false
	}
	s.telemetryMu.Lock()
	s.nextMCPCallID++
	id := s.nextMCPCallID
	s.mcpCallLog = append(s.mcpCallLog, MCPCallRecord{
		ID:      id,
		At:      started.UTC(),
		Method:  probe.Method,
		Target:  mcpRequestTarget(probe.Method, probe.Params),
		Status:  "pending",
		Request: truncateMCPPreview(string(raw), mcpCallPreviewLimit),
	})
	if len(s.mcpCallLog) > mcpCallLogLimit {
		s.mcpCallLog = append([]MCPCallRecord(nil), s.mcpCallLog[len(s.mcpCallLog)-mcpCallLogLimit:]...)
	}
	s.telemetryMu.Unlock()
	return id, true
}

// finishMCPCall records the response, final duration, and error state of one
// pending call. A missing entry means it already fell out of the bounded ring.
func (s *Server) finishMCPCall(id uint64, response *jsonRPCResponse) {
	if id == 0 {
		return
	}
	status := "ok"
	var responsePreview string
	if response == nil {
		status = "error"
	} else {
		if response.Error != nil {
			status = "error"
		} else if result, ok := response.Result.(map[string]any); ok {
			if failed, _ := result["isError"].(bool); failed {
				status = "error"
			}
		}
		responseJSON, _ := json.Marshal(response)
		responsePreview = truncateMCPPreview(string(responseJSON), mcpCallPreviewLimit)
	}
	s.telemetryMu.Lock()
	defer s.telemetryMu.Unlock()
	for index := len(s.mcpCallLog) - 1; index >= 0; index-- {
		record := &s.mcpCallLog[index]
		if record.ID != id {
			continue
		}
		record.Status = status
		record.DurationMs = float64(time.Since(record.At).Microseconds()) / 1000
		record.Response = responsePreview
		return
	}
}

func (s *Server) mcpCallSnapshot() []MCPCallRecord {
	s.telemetryMu.Lock()
	defer s.telemetryMu.Unlock()
	return append([]MCPCallRecord{}, s.mcpCallLog...)
}

// handleMCPCalls returns the recent call log to the local editor UI. It uses the
// same loopback + allowed-origin checks as the endpoint handshake; external MCP
// clients do not need this route.
func (s *Server) handleMCPCalls(w http.ResponseWriter, r *http.Request) {
	if !LoopbackRequest(r) {
		writeCellHTTPError(w, http.StatusForbidden, "loopback_required",
			"MCP call log is only available on loopback", nil, nil)
		return
	}
	if !s.originAllowed(r) {
		writeCellHTTPError(w, http.StatusForbidden, "origin_denied",
			"Origin is not allowed", nil, nil)
		return
	}
	if r.Method != http.MethodGet {
		w.Header().Set("Allow", http.MethodGet)
		writeCellHTTPError(w, http.StatusMethodNotAllowed, "method_not_allowed",
			"Method "+r.Method+" is not allowed", nil, nil)
		return
	}
	calls := s.mcpCallSnapshot()
	if calls == nil {
		calls = []MCPCallRecord{}
	}
	writeCellJSON(w, http.StatusOK, map[string]any{"calls": calls})
}
