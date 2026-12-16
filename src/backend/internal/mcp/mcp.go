// Embedded Model Context Protocol (MCP 2025-03-26) Streamable HTTP handler,
// extensible tool registry, runtime endpoint discovery file helpers, and stdio
// bridge using the Go standard library only.
package mcp

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptrace"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	// MCPProtocolVersion is the MCP specification version negotiated by initialize.
	MCPProtocolVersion = "2025-03-26"
	// DefaultMCPURL is the fallback Streamable HTTP endpoint used by stdio mode.
	DefaultMCPURL = "http://127.0.0.1:47822/mcp"
	// RuntimeEndpointsFileName is the discovery record written beside redux.db.
	RuntimeEndpointsFileName = "runtime-endpoints.json"

	mcpSessionHeader      = "Mcp-Session-Id"
	mcpServerName         = "rpe-redux"
	mcpStdioMaxResponse   = 64 << 20
	mcpStdioMaxLineBytes  = cellMaxBody
	mcpStdioMaxConcurrent = 32
	defaultMCPSessionTTL  = 30 * time.Minute
	defaultMCPMaxSessions = 256
	mcpMaxBatchSize       = 64

	jsonRPCParseError       = -32700
	jsonRPCInvalidRequest   = -32600
	jsonRPCMethodNotFound   = -32601
	jsonRPCInvalidParams    = -32602
	jsonRPCInternalError    = -32603
	jsonRPCServerError      = -32000
	jsonRPCResourceNotFound = -32002
)

// RuntimeEndpoints describes the active sidecar's bound loopback endpoints.
type RuntimeEndpoints struct {
	Version    int    `json:"version"`
	PID        int    `json:"pid"`
	Port       int    `json:"port"`
	APIPort    int    `json:"apiPort"`
	AIPort     int    `json:"aiPort"`
	CollabPort int    `json:"collabPort,omitempty"`
	APIURL     string `json:"apiUrl"`
	AIURL      string `json:"aiUrl"`
	MCPURL     string `json:"mcpUrl"`
	DB         string `json:"db,omitempty"`
	StartedAt  string `json:"startedAt,omitempty"`
	UpdatedAt  string `json:"updatedAt,omitempty"`
}

// WriteRuntimeEndpoints atomically writes runtime-endpoints.json beside dbPath
// with owner-only permissions and returns its absolute path.
func WriteRuntimeEndpoints(dbPath string, ep RuntimeEndpoints) (string, error) {
	absolute, err := filepath.Abs(dbPath)
	if err != nil {
		return "", err
	}
	dir := filepath.Dir(absolute)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	if ep.Version <= 0 {
		ep.Version = 1
	}
	payload, err := json.MarshalIndent(ep, "", "  ")
	if err != nil {
		return "", err
	}
	payload = append(payload, '\n')
	return writePrivateFileAtomic(dir, ".runtime-endpoints-*.tmp", RuntimeEndpointsFileName, payload)
}

// ReadRuntimeEndpoints loads and decodes one runtime-endpoints.json file.
func ReadRuntimeEndpoints(path string) (RuntimeEndpoints, error) {
	var ep RuntimeEndpoints
	raw, err := os.ReadFile(path)
	if err != nil {
		return ep, err
	}
	if err := json.Unmarshal(raw, &ep); err != nil {
		return ep, err
	}
	return ep, nil
}

// RemoveRuntimeEndpointsIfOwned deletes path only when its recorded PID matches
// pid so a shutting-down sidecar never erases a newer instance's discovery file.
func RemoveRuntimeEndpointsIfOwned(path string, pid int) {
	if strings.TrimSpace(path) == "" || pid <= 0 {
		return
	}
	ep, err := ReadRuntimeEndpoints(path)
	if err != nil || ep.PID != pid {
		return
	}
	_ = os.Remove(path)
}

// MCPContent represents one content block in an MCP tools/call response.
type MCPContent struct {
	Type     string `json:"type"`
	Text     string `json:"text,omitempty"`
	Data     string `json:"data,omitempty"`
	MimeType string `json:"mimeType,omitempty"`
}

// MCPToolResult is the MCP 2025-03-26 result returned by a tools/call handler.
type MCPToolResult struct {
	Content []MCPContent `json:"content"`
	IsError bool         `json:"isError,omitempty"`
}

// MCPToolHandler executes one MCP tools/call invocation.
type MCPToolHandler func(ctx context.Context, args map[string]any) (*MCPToolResult, error)

// MCPTool declares one callable MCP tool and its handler.
type MCPTool struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	InputSchema map[string]any `json:"inputSchema"`
	// Group names an optional toolset. Tools with an empty group are always listed.
	Group   string         `json:"-"`
	Handler MCPToolHandler `json:"-"`
}

// mcpToolGroupDefinition describes one optional toolset exposed through redux_tools.
type mcpToolGroupDefinition struct {
	name        string
	description string
}

// mcpToolGroupDefinitions is the fixed vocabulary of optional MCP tool groups.
var mcpToolGroupDefinitions = []mcpToolGroupDefinition{
	{name: "preview", description: "Preview and media: render frames, sample frame data, and queue media jobs."},
	{name: "inspect", description: "Run the editor's built-in chart issue scan."},
	{name: "extensions", description: "List enabled Extension scripts and preview one without writing the chart."},
	{name: "workbench", description: "List, read, compile, preview, and save declarative Workbench scripts."},
}

// mcpToolGroupDefinitionByName resolves one optional group name.
func mcpToolGroupDefinitionByName(name string) (mcpToolGroupDefinition, bool) {
	for _, definition := range mcpToolGroupDefinitions {
		if definition.name == name {
			return definition, true
		}
	}
	return mcpToolGroupDefinition{}, false
}

// mcpSessionContextKey carries the active MCP session to tool handlers that
// change that session's optional tool groups.
type mcpSessionContextKey struct{}

type mcpInflightEntry struct {
	seq       uint64
	sessionID string
	idKey     string
	cancel    context.CancelFunc
}

type mcpSession struct {
	id        string
	createdAt time.Time
	lastSeen  time.Time
	inflight  map[uint64]*mcpInflightEntry
	// toolsets holds optional tool groups enabled for this session.
	toolsets map[string]bool
	// subscribers receive server-initiated JSON-RPC notifications over HTTP SSE.
	subscribers map[uint64]chan []byte
}

type jsonRPCRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type jsonRPCError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
	Data    any    `json:"data,omitempty"`
}

func (e *jsonRPCError) Error() string { return e.Message }

type jsonRPCResponse struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  any             `json:"result,omitempty"`
	Error   *jsonRPCError   `json:"error,omitempty"`
}

// RegisterMCPTool registers or replaces a tool on the server's MCP surface.
// Tool list ordering stays deterministic in first-registration order.
func (s *Server) RegisterMCPTool(tool MCPTool) {
	name := strings.TrimSpace(tool.Name)
	if name == "" || tool.Handler == nil {
		return
	}
	tool.Name = name
	if tool.InputSchema == nil {
		tool.InputSchema = map[string]any{"type": "object", "properties": map[string]any{}}
	}
	s.mcpMu.Lock()
	if _, exists := s.mcpTools[name]; !exists {
		s.mcpToolOrder = append(s.mcpToolOrder, name)
	}
	s.mcpTools[name] = tool
	s.mcpMu.Unlock()
}

// mcpToolsForSession returns the visible tools for one session in stable registration order.
func (s *Server) mcpToolsForSession(sessionID string) []MCPTool {
	s.mcpMu.Lock()
	defer s.mcpMu.Unlock()
	var enabledToolsets map[string]bool
	if session := s.mcpSessions[sessionID]; session != nil {
		enabledToolsets = session.toolsets
	}
	tools := make([]MCPTool, 0, len(s.mcpToolOrder))
	for _, name := range s.mcpToolOrder {
		tool := s.mcpTools[name]
		if tool.Group != "" && (enabledToolsets == nil || !enabledToolsets[tool.Group]) {
			continue
		}
		tools = append(tools, tool)
	}
	return tools
}

func (s *Server) registerDefaultMCPTools() {
	s.RegisterMCPTool(MCPTool{
		Name:        "redux_status",
		Description: "Return the local RPE Redux service status, ports, MCP URL, and connected editor instances with the active instance ID.",
		InputSchema: map[string]any{
			"type":                 "object",
			"properties":           map[string]any{},
			"additionalProperties": false,
		},
		Handler: s.mcpToolStatus,
	})
	s.RegisterMCPTool(MCPTool{
		Name:        "redux_guide",
		Description: "Read the MCP guide on demand: full markdown, section index ('index'/'toc'), or one ## section by slug. Request only the sections you need.",
		InputSchema: map[string]any{
			"type": "object",
			"properties": map[string]any{
				"section": map[string]any{
					"type":        "string",
					"description": "Optional section slug, or 'index'/'toc' to list available sections.",
				},
				"instanceId": map[string]any{
					"type":        "string",
					"description": "Optional target editor instance ID.",
				},
			},
			"additionalProperties": false,
		},
		Handler: s.mcpToolGuide,
	})
	s.RegisterMCPTool(MCPTool{
		Name:        "redux_tools",
		Description: "Manage optional MCP tool groups for this session. Core chart tools are always available; preview, inspect, extensions, and workbench stay out of tools/list until enabled. action=list describes them; action=enable/disable with group changes the next tools/list result and notifies supported transports.",
		InputSchema: mcpSchemaObject(map[string]any{
			"action": map[string]any{
				"type":        "string",
				"enum":        []string{"list", "enable", "disable"},
				"description": "list returns optional groups and enabled state; enable/disable changes one group for this session.",
			},
			"group": map[string]any{
				"type":        "string",
				"description": "Group for enable/disable: preview, inspect, extensions, or workbench.",
			},
		}, "action"),
		Handler: s.mcpToolTools,
	})
	s.RegisterMCPTool(MCPTool{
		Name:        "redux_document_state",
		Description: "Read the active document's identity, lifecycle, dirty state, format, and revisions {chartFingerprint, diskSnapshot, generation}. Call before validate/apply and after a conflict.",
		InputSchema: mcpSchemaObject(map[string]any{
			"instanceId": map[string]any{"type": "string", "description": "Optional target editor instance ID."},
		}),
		Handler: s.mcpToolDocumentState,
	})
	s.RegisterMCPTool(MCPTool{
		Name:        "redux_editor_context",
		Description: "Read the user's current editor context without changing it: selection (active line, focus, selected note/event IDs), playback (beat, chartSeconds, playing, rate, active line), viewport (visible startBeat/endBeat), and recent edits (undo/redo entries with labels, affected counts and optional beatRange, plus lastEditBeatRange). Read-only; no seek, select, undo, or edit operations.",
		InputSchema: mcpSchemaObject(map[string]any{
			"instanceId": map[string]any{"type": "string", "description": "Optional target editor instance ID."},
		}),
		Handler: s.mcpToolEditorContext,
	})
	s.RegisterMCPTool(MCPTool{
		Name:        "redux_chart_summary",
		Description: "Read a compact overview of the chart: metadata, content range, line groups, lightweight line summaries (IDs, counts, startBeat/endBeat, startSeconds/endSeconds, flags), resource references, and revisions.",
		InputSchema: mcpSchemaObject(map[string]any{
			"instanceId": map[string]any{"type": "string", "description": "Optional target editor instance ID."},
		}),
		Handler: s.mcpToolChartSummary,
	})
	s.RegisterMCPTool(MCPTool{
		Name:        "redux_chart_read",
		Description: "Read one page of chart data: metadata, timing (BPMList), lines, notes, or events. Notes/events accept lineId/lineIndex or lineIds/lineIndices, fromBeat/toBeat or fromSeconds/toSeconds, eventType, layer, and noteType filters. Filtered notes/events are sorted by authored beat. Pass chartFingerprint to pin the revision; page with cursor/nextCursor.",
		InputSchema: mcpChartReadInputSchema(),
		Handler:     s.mcpToolChartRead,
	})
	s.RegisterMCPTool(MCPTool{
		Name:        "redux_chart_validate",
		Description: "Dry-run a chart transaction without committing it. Request schema: redux://schema/transaction. Returns status, affectedObjectIds, and issues.",
		InputSchema: mcpChartValidateInputSchema(),
		Handler:     s.mcpToolChartValidate,
	})
	s.RegisterMCPTool(MCPTool{
		Name:        "redux_chart_apply",
		Description: "Commit one atomic chart transaction to the active document. Request schema: redux://schema/transaction. Requires expectedChartFingerprint from redux_document_state; stale writes are rejected. Does not save the file.",
		InputSchema: mcpChartApplyInputSchema(),
		Handler:     s.mcpToolChartApply,
	})
	s.RegisterMCPTool(MCPTool{
		Name:        "redux_undo_ai",
		Description: "Undo AI/MCP-authored edits without touching human edits. Pass requestId for one AI transaction, clientId for the newest edit from that client/session, entryId for a history entry, or omit all to undo the newest AI edit. Returns changed, status, entryId, and current revisions.",
		InputSchema: mcpSchemaObject(map[string]any{
			"entryId":    map[string]any{"type": "integer", "minimum": 1, "description": "Specific undoable AI history entry id."},
			"requestId":  map[string]any{"type": "string", "description": "Undo the newest AI transaction with this requestId."},
			"clientId":   map[string]any{"type": "string", "description": "Undo the newest AI transaction from this client/session."},
			"instanceId": map[string]any{"type": "string", "description": "Optional target editor instance ID."},
		}),
		Handler: s.mcpToolUndoAi,
	})
	s.RegisterMCPTool(MCPTool{
		Name:        "redux_chart_propose",
		Description: "Create a reviewable chart transaction proposal without changing the chart. Validates the request, retains a preview plan with a structured diff, and shows an Accept/Reject bar in the editor. Request schema: redux://schema/transaction. Requires expectedChartFingerprint from redux_document_state. Settle it with redux_proposal_accept or redux_proposal_reject.",
		InputSchema: mcpSchemaObject(map[string]any{
			"request": map[string]any{
				"type":                 "object",
				"additionalProperties": true,
				"description":          "One atomic chart transaction; read redux://schema/transaction for the full request schema.",
			},
			"expectedChartFingerprint": map[string]any{
				"type":        "string",
				"description": "Base revisions.chartFingerprint from redux_document_state; a stale base is rejected as conflict.",
			},
			"label": map[string]any{
				"type":        "string",
				"description": "Short human-readable title shown in the editor review bar.",
			},
			"origin": map[string]any{
				"type":                 "object",
				"additionalProperties": false,
				"description":          "Optional audit origin { clientId, requestId } attached to the history entry when accepted.",
				"properties": map[string]any{
					"clientId":  map[string]any{"type": "string"},
					"requestId": map[string]any{"type": "string"},
				},
			},
			"instanceId": map[string]any{"type": "string", "description": "Optional target editor instance ID."},
		}, "request", "expectedChartFingerprint"),
		Handler: s.mcpToolChartPropose,
	})
	s.RegisterMCPTool(MCPTool{
		Name:        "redux_chart_transform",
		Description: "Create a reviewable high-level chart proposal from the current snapshot. Actions: mirror notes in a beat range around x=0; quantize notes/events to grid; shift notes/events by deltaBeat; repeat notes/events by count × deltaBeat. Returns the normal proposal result (proposalId, diff, issues) and opens the review flow; nothing is committed until acceptance.",
		InputSchema: mcpSchemaObject(map[string]any{
			"action":                   map[string]any{"type": "string", "enum": []string{"mirror", "quantize", "shift", "repeat"}},
			"expectedChartFingerprint": map[string]any{"type": "string", "description": "Required current base fingerprint from redux_document_state."},
			"fromBeat":                 map[string]any{"anyOf": []map[string]any{{"type": "number"}, {"type": "array", "items": map[string]any{"type": "number"}}}, "description": "Inclusive source start beat as a number or beat triple."},
			"toBeat":                   map[string]any{"anyOf": []map[string]any{{"type": "number"}, {"type": "array", "items": map[string]any{"type": "number"}}}, "description": "Inclusive source end beat as a number or beat triple."},
			"grid":                     map[string]any{"anyOf": []map[string]any{{"type": "number"}, {"type": "array", "items": map[string]any{"type": "number"}}}, "description": "Quantize grid in beats (positive)."},
			"deltaBeat":                map[string]any{"anyOf": []map[string]any{{"type": "number"}, {"type": "array", "items": map[string]any{"type": "number"}}}, "description": "Shift or repeat offset in beats (non-zero)."},
			"count":                    map[string]any{"type": "integer", "minimum": 1, "maximum": 64, "description": "Repeat count; defaults to 1."},
			"lineIndices":              map[string]any{"type": "array", "items": map[string]any{"type": "integer", "minimum": 0}, "description": "Optional judge-line indices to transform; omitted means all lines."},
			"label":                    map[string]any{"type": "string", "description": "Optional proposal label."},
			"origin":                   map[string]any{"type": "object", "description": "Optional audit origin { clientId, requestId }."},
			"instanceId":               map[string]any{"type": "string", "description": "Optional target editor instance ID."},
		}, "action", "expectedChartFingerprint", "fromBeat", "toBeat"),
		Handler: s.mcpToolChartTransform,
	})
	s.RegisterMCPTool(MCPTool{
		Name:        "redux_proposal_accept",
		Description: "Apply the pending chart proposal after the user accepted it. Pass the proposalId returned by redux_chart_propose; an optional expectedChartFingerprint rechecks the proposal base. Pass sections to accept only chosen top-level transaction sections (partial acceptance); omit to accept all. Commits atomically through the normal MCP history origin and does not save the file.",
		InputSchema: mcpSchemaObject(map[string]any{
			"proposalId": map[string]any{"type": "string", "description": "Proposal/preview id returned by redux_chart_propose."},
			"expectedChartFingerprint": map[string]any{
				"type":        "string",
				"description": "Optional base fingerprint recheck; defaults to the fingerprint captured when the proposal was created.",
			},
			"sections": map[string]any{
				"type":        "array",
				"description": "Optional subset of top-level transaction sections to accept, such as metadata, timing, lines, lineGroups, notes, events, shaderEvents, effects, blockAreas, markers, curveNotes, or workspaceShaders. Omit to accept the whole proposal.",
				"items":       map[string]any{"type": "string"},
			},
			"origin": map[string]any{
				"type":        "object",
				"description": "Optional audit origin { clientId, requestId }; defaults to the proposal origin.",
			},
			"instanceId": map[string]any{"type": "string", "description": "Optional target editor instance ID."},
		}, "proposalId"),
		Handler: s.mcpToolProposalAccept,
	})
	s.RegisterMCPTool(MCPTool{
		Name:        "redux_proposal_reject",
		Description: "Discard the pending chart proposal without changing the chart. Pass the proposalId returned by redux_chart_propose.",
		InputSchema: mcpSchemaObject(map[string]any{
			"proposalId": map[string]any{"type": "string", "description": "Proposal/preview id returned by redux_chart_propose."},
			"instanceId": map[string]any{"type": "string", "description": "Optional target editor instance ID."},
		}, "proposalId"),
		Handler: s.mcpToolProposalReject,
	})
	s.RegisterMCPTool(MCPTool{
		Name:        "preview_frame",
		Description: "Render one chart preview frame at a given time or beat and return the encoded image and frame metadata.",
		InputSchema: map[string]any{
			"type": "object",
			"properties": map[string]any{
				"seconds": map[string]any{
					"type":        "number",
					"description": "Timestamp in seconds.",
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
					"description": "Beat triple [measure, numerator, denominator] or numeric beat.",
				},
				"width": map[string]any{
					"type":        "integer",
					"description": "Frame width in pixels.",
				},
				"height": map[string]any{
					"type":        "integer",
					"description": "Frame height in pixels.",
				},
				"format": map[string]any{
					"type":        "string",
					"enum":        []string{"png", "jpeg", "webp"},
					"description": "Image format (defaults to 'png').",
				},
				"quality": map[string]any{
					"type":        "number",
					"description": "Encoding quality between 0 and 1 for jpeg/webp.",
				},
				"instanceId": map[string]any{
					"type":        "string",
					"description": "Optional target editor instance ID.",
				},
			},
		},
		Group:   "preview",
		Handler: s.mcpToolPreviewFrame,
	})
	beatOrTripleSchema := func(description string) map[string]any {
		return map[string]any{
			"anyOf": []map[string]any{
				{"type": "number"},
				{
					"type":     "array",
					"items":    map[string]any{"type": "number"},
					"minItems": 3,
					"maxItems": 3,
				},
			},
			"description": description,
		}
	}
	s.RegisterMCPTool(MCPTool{
		Name:        "preview_frame_data",
		Description: "Sample structured chart frame data (lines, notes, events, timing) at a single time/beat or across a range and return JSON.",
		InputSchema: map[string]any{
			"type": "object",
			"properties": map[string]any{
				"seconds": map[string]any{
					"type":        "number",
					"description": "Single-frame timestamp in seconds.",
				},
				"beat": beatOrTripleSchema("Single-frame beat triple [measure, numerator, denominator] or numeric beat."),
				"fromSeconds": map[string]any{
					"type":        "number",
					"description": "Range start timestamp in seconds.",
				},
				"toSeconds": map[string]any{
					"type":        "number",
					"description": "Range end timestamp in seconds.",
				},
				"fromBeat": beatOrTripleSchema("Range start beat triple [measure, numerator, denominator] or numeric beat."),
				"toBeat":   beatOrTripleSchema("Range end beat triple [measure, numerator, denominator] or numeric beat."),
				"fps": map[string]any{
					"type":        "number",
					"description": "Sampling rate in frames per second for range queries.",
				},
				"stepSeconds": map[string]any{
					"type":        "number",
					"description": "Fixed sampling step in seconds for range queries.",
				},
				"stepBeats": beatOrTripleSchema("Fixed sampling step in beats as a beat triple [measure, numerator, denominator] or positive number."),
				"maxFrames": map[string]any{
					"type":        "integer",
					"description": "Maximum number of frames to sample.",
				},
				"visibleOnly": map[string]any{
					"type":        "boolean",
					"description": "When true, include only visible judge lines and notes.",
				},
				"lineIndices": map[string]any{
					"type":        "array",
					"items":       map[string]any{"type": "integer"},
					"description": "Optional zero-based judge line indices to include.",
				},
				"lineIds": map[string]any{
					"type":        "array",
					"items":       map[string]any{"type": "string"},
					"description": "Optional judge line identifiers to include.",
				},
				"include": map[string]any{
					"type": "array",
					"items": map[string]any{
						"type": "string",
						"enum": []string{"lines", "notes", "events", "timing"},
					},
					"description": "Optional data sections to include: lines, notes, events, timing.",
				},
				"previewId": map[string]any{
					"type":        "string",
					"description": "Optional script preview session ID to sample instead of the committed chart.",
				},
				"instanceId": map[string]any{
					"type":        "string",
					"description": "Optional target editor instance ID.",
				},
			},
		},
		Group:   "preview",
		Handler: s.mcpToolPreviewFrameData,
	})
	s.RegisterMCPTool(MCPTool{
		Name:        "media",
		Description: "One asynchronous media pipeline for frames, structured frame data, video clips, and audio files. action=render queues a job; action=job/cancel/artifact addresses it by id. Frames/data use the preview runtime; clips/audio use the desktop recorder.",
		InputSchema: map[string]any{
			"type":     "object",
			"required": []string{"action"},
			"properties": map[string]any{
				"action": map[string]any{
					"type":        "string",
					"enum":        []string{"render", "job", "cancel", "artifact"},
					"description": "render queues a job; job/cancel/artifact address an existing job or artifact.",
				},
				"kind": map[string]any{
					"type":        "string",
					"enum":        []string{"frame", "data", "clip", "audio"},
					"description": "Render kind for action=render: one frame image, structured frame data, a video clip, or an audio file.",
				},
				"request": map[string]any{
					"type":        "object",
					"description": "The preview.frame or preview.frameData request for action=render.",
				},
				"jobId": map[string]any{
					"type":        "string",
					"description": "Job id returned by action=render.",
				},
				"artifactId": map[string]any{
					"type":        "string",
					"description": "Artifact id reported by a completed job.",
				},
				"instanceId": map[string]any{
					"type":        "string",
					"description": "Optional target editor instance ID.",
				},
			},
		},
		Group:   "preview",
		Handler: s.mcpToolMedia,
	})
	s.RegisterMCPTool(MCPTool{
		Name:        "chart_inspect",
		Description: "Run the editor's built-in chart issue scan: overlaps, invalid ranges, negative beats, density, and missing resources. Returns located issues with line/object ids and beat ranges.",
		InputSchema: map[string]any{
			"type": "object",
			"properties": map[string]any{
				"checks": map[string]any{
					"type":        "object",
					"description": "Optional per-kind switches: missing-resource, overlap, invalid-range, negative-beat, density.",
				},
				"density": map[string]any{
					"type":        "object",
					"description": "Optional density model overrides such as caution, radius, bucketSeconds, holdWeight, includeFake, maxLookbackSeconds, maxIssues.",
				},
				"instanceId": map[string]any{
					"type":        "string",
					"description": "Optional target editor instance ID.",
				},
			},
		},
		Group:   "inspect",
		Handler: s.mcpToolChartInspect,
	})
	s.RegisterMCPTool(MCPTool{
		Name:        "extension_scripts",
		Description: "List enabled Extension declarative scripts or preview one as a reusable operation. Preview is detached and never writes the chart.",
		InputSchema: map[string]any{
			"type":     "object",
			"required": []string{"action"},
			"properties": map[string]any{
				"action": map[string]any{
					"type":        "string",
					"enum":        []string{"list", "preview"},
					"description": "list returns enabled Extension scripts; preview runs one detached with optional values.",
				},
				"key": map[string]any{
					"type":        "string",
					"description": "Owner-qualified script key from action=list, such as owner:scriptId.",
				},
				"values": map[string]any{
					"type":        "object",
					"description": "Optional parameter values for action=preview.",
				},
				"instanceId": map[string]any{
					"type":        "string",
					"description": "Optional target editor instance ID.",
				},
			},
		},
		Group:   "extensions",
		Handler: s.mcpToolExtensionScripts,
	})
	s.registerWorkbenchMCPTools()
}

func (s *Server) mcpToolDocumentState(ctx context.Context, args map[string]any) (*MCPToolResult, error) {
	instanceID, err := resolveRequestInstanceID(nil, cloneMap(args))
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	return s.mcpForwardTool(ctx, instanceID, "document.state", nil)
}

func (s *Server) mcpToolEditorContext(ctx context.Context, args map[string]any) (*MCPToolResult, error) {
	instanceID, err := resolveRequestInstanceID(nil, cloneMap(args))
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	return s.mcpForwardTool(ctx, instanceID, "editor.context", nil)
}

func (s *Server) mcpToolChartSummary(ctx context.Context, args map[string]any) (*MCPToolResult, error) {
	instanceID, err := resolveRequestInstanceID(nil, cloneMap(args))
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	return s.mcpForwardTool(ctx, instanceID, "chart.summary", nil)
}

func (s *Server) mcpToolChartRead(ctx context.Context, args map[string]any) (*MCPToolResult, error) {
	params := cloneMap(args)
	instanceID, err := resolveRequestInstanceID(nil, params)
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	return s.mcpForwardTool(ctx, instanceID, "chart.read", params)
}

func (s *Server) mcpToolChartValidate(ctx context.Context, args map[string]any) (*MCPToolResult, error) {
	params := cloneMap(args)
	instanceID, err := resolveRequestInstanceID(nil, params)
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	return s.mcpForwardTool(ctx, instanceID, "chart.validate", params)
}

func (s *Server) mcpToolChartApply(ctx context.Context, args map[string]any) (*MCPToolResult, error) {
	params := cloneMap(args)
	instanceID, err := resolveRequestInstanceID(nil, params)
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	return s.mcpForwardTool(ctx, instanceID, "chart.apply", params)
}

func (s *Server) mcpToolUndoAi(ctx context.Context, args map[string]any) (*MCPToolResult, error) {
	params := cloneMap(args)
	instanceID, err := resolveRequestInstanceID(nil, params)
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	return s.mcpForwardTool(ctx, instanceID, "history.undoSelf", params)
}

func (s *Server) mcpToolChartPropose(ctx context.Context, args map[string]any) (*MCPToolResult, error) {
	params := cloneMap(args)
	instanceID, err := resolveRequestInstanceID(nil, params)
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	return s.mcpForwardTool(ctx, instanceID, "proposal.create", params)
}

func (s *Server) mcpToolChartTransform(ctx context.Context, args map[string]any) (*MCPToolResult, error) {
	params := cloneMap(args)
	instanceID, err := resolveRequestInstanceID(nil, params)
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	return s.mcpForwardTool(ctx, instanceID, "chart.transform", params)
}

func (s *Server) mcpToolProposalAccept(ctx context.Context, args map[string]any) (*MCPToolResult, error) {
	params := cloneMap(args)
	instanceID, err := resolveRequestInstanceID(nil, params)
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	return s.mcpForwardTool(ctx, instanceID, "proposal.accept", params)
}

func (s *Server) mcpToolProposalReject(ctx context.Context, args map[string]any) (*MCPToolResult, error) {
	params := cloneMap(args)
	instanceID, err := resolveRequestInstanceID(nil, params)
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	return s.mcpForwardTool(ctx, instanceID, "proposal.reject", params)
}

func (s *Server) mcpForwardTool(ctx context.Context, instanceID, method string, params map[string]any) (*MCPToolResult, error) {
	request := map[string]any{"method": method}
	if params != nil {
		request["params"] = params
	}
	response, err := s.forward(ctx, instanceID, request)
	if err != nil {
		if ctx.Err() != nil {
			return nil, &jsonRPCError{Code: jsonRPCServerError, Message: err.Error()}
		}
		return mcpForwardErrorResult(err), nil
	}
	if ok, _ := response["ok"].(bool); !ok {
		return mcpBridgeFailureResult(response, "The editor rejected the MCP request"), nil
	}
	encoded, err := json.Marshal(response["value"])
	if err != nil {
		return mcpToolErrorResult("runtime", "Failed to encode the MCP response", nil), nil
	}
	return &MCPToolResult{Content: []MCPContent{{Type: "text", Text: string(encoded)}}}, nil
}
func (s *Server) mcpToolStatus(_ context.Context, _ map[string]any) (*MCPToolResult, error) {
	payload := s.statusPayload()
	encoded, _ := json.Marshal(payload)
	return &MCPToolResult{
		Content: []MCPContent{{Type: "text", Text: string(encoded)}},
	}, nil
}

func (s *Server) mcpToolGuide(ctx context.Context, args map[string]any) (*MCPToolResult, error) {
	instanceID, err := extractOptionalString(args, "instanceId")
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	sectionQuery, err := extractOptionalString(args, "section")
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	text, err := s.fetchGuide(ctx, instanceID)
	if err != nil {
		if ctx.Err() != nil {
			return nil, &jsonRPCError{Code: jsonRPCServerError, Message: err.Error()}
		}
		return mcpForwardErrorResult(err), nil
	}
	if sectionQuery == "" {
		return &MCPToolResult{
			Content: []MCPContent{{Type: "text", Text: text}},
		}, nil
	}
	sections := ParseGuideSections(text)
	if strings.EqualFold(sectionQuery, "index") || strings.EqualFold(sectionQuery, "toc") {
		payload := map[string]any{"sections": sections}
		encoded, _ := json.Marshal(payload)
		return &MCPToolResult{
			Content: []MCPContent{{Type: "text", Text: string(encoded)}},
		}, nil
	}
	section, found := findGuideSection(sections, sectionQuery)
	if !found {
		return mcpToolErrorResult("not_found", fmt.Sprintf("Unknown guide section %q", sectionQuery), map[string]any{
			"sections": sections,
		}), nil
	}
	return &MCPToolResult{
		Content: []MCPContent{{Type: "text", Text: section.Content}},
	}, nil
}

func (s *Server) mcpToolPreviewFrame(ctx context.Context, args map[string]any) (*MCPToolResult, error) {
	params := cloneMap(args)
	instanceID, err := resolveRequestInstanceID(nil, params)
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	response, err := s.forward(ctx, instanceID, map[string]any{"method": "preview.frame", "params": params})
	if err != nil {
		if ctx.Err() != nil {
			return nil, &jsonRPCError{Code: jsonRPCServerError, Message: err.Error()}
		}
		return mcpForwardErrorResult(err), nil
	}
	if ok, _ := response["ok"].(bool); !ok {
		return mcpBridgeFailureResult(response, "The editor rejected the frame request"), nil
	}
	value, _ := response["value"].(map[string]any)
	if value == nil {
		return mcpToolErrorResult("runtime", "The editor returned an invalid frame response", nil), nil
	}
	_, mimeType, err := decodeFrameImage(value)
	if err != nil {
		return mcpToolErrorResult("runtime", err.Error(), nil), nil
	}
	dataURL, _ := value["dataUrl"].(string)
	comma := strings.IndexByte(dataURL, ',')
	b64Data := strings.TrimSpace(dataURL[comma+1:])

	metadata := make(map[string]any, len(value))
	for k, v := range value {
		if k == "dataUrl" {
			continue
		}
		metadata[k] = v
	}
	metaJSON, _ := json.Marshal(metadata)
	return &MCPToolResult{
		Content: []MCPContent{
			{Type: "image", Data: b64Data, MimeType: mimeType},
			{Type: "text", Text: string(metaJSON)},
		},
	}, nil
}

func (s *Server) mcpToolPreviewFrameData(ctx context.Context, args map[string]any) (*MCPToolResult, error) {
	params := cloneMap(args)
	instanceID, err := resolveRequestInstanceID(nil, params)
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	response, err := s.forward(ctx, instanceID, map[string]any{"method": "preview.frameData", "params": params})
	if err != nil {
		if ctx.Err() != nil {
			return nil, &jsonRPCError{Code: jsonRPCServerError, Message: err.Error()}
		}
		return mcpForwardErrorResult(err), nil
	}
	if ok, _ := response["ok"].(bool); !ok {
		return mcpBridgeFailureResult(response, "The editor rejected the frame-data request"), nil
	}
	value, _ := response["value"].(map[string]any)
	if value == nil {
		return mcpToolErrorResult("runtime", "The editor returned an invalid frame-data response", nil), nil
	}
	encoded, err := json.Marshal(value)
	if err != nil {
		return mcpToolErrorResult("runtime", "Failed to encode frame-data response", nil), nil
	}
	return &MCPToolResult{
		Content: []MCPContent{{Type: "text", Text: string(encoded)}},
	}, nil
}

func (s *Server) mcpToolMedia(ctx context.Context, args map[string]any) (*MCPToolResult, error) {
	params := cloneMap(args)
	instanceID, err := resolveRequestInstanceID(nil, params)
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	action, _ := params["action"].(string)
	request := map[string]any{}
	var method string
	switch action {
	case "render":
		kind, _ := params["kind"].(string)
		if kind != "frame" && kind != "data" && kind != "clip" && kind != "audio" {
			return mcpToolErrorResult("invalid_request", "media render kind must be frame, data, clip, or audio", nil), nil
		}
		payload, ok := params["request"]
		if !ok || payload == nil {
			return mcpToolErrorResult("invalid_request", "media render request is required", nil), nil
		}
		if _, ok := payload.(map[string]any); !ok {
			return mcpToolErrorResult("invalid_request", "media render request must be an object", nil), nil
		}
		method = "media.render"
		request["kind"] = kind
		request["request"] = payload
	case "job", "cancel":
		jobID, _ := params["jobId"].(string)
		if strings.TrimSpace(jobID) == "" {
			return mcpToolErrorResult("invalid_request", "jobId is required", nil), nil
		}
		method = "media." + action
		request["jobId"] = jobID
	case "artifact":
		artifactID, _ := params["artifactId"].(string)
		if strings.TrimSpace(artifactID) == "" {
			return mcpToolErrorResult("invalid_request", "artifactId is required", nil), nil
		}
		method = "media.artifact"
		request["artifactId"] = artifactID
	default:
		return mcpToolErrorResult("invalid_request", "media action must be render, job, cancel, or artifact", nil), nil
	}
	response, err := s.forward(ctx, instanceID, map[string]any{"method": method, "params": request})
	if err != nil {
		if ctx.Err() != nil {
			return nil, &jsonRPCError{Code: jsonRPCServerError, Message: err.Error()}
		}
		return mcpForwardErrorResult(err), nil
	}
	if ok, _ := response["ok"].(bool); !ok {
		return mcpBridgeFailureResult(response, "The editor rejected the media request"), nil
	}
	value, _ := response["value"].(map[string]any)
	if value == nil {
		return mcpToolErrorResult("runtime", "The editor returned an invalid media response", nil), nil
	}
	if action == "artifact" {
		if data, mimeType, err := decodeFrameImage(value); err == nil {
			metadata := make(map[string]any, len(value))
			for key, entry := range value {
				if key != "dataUrl" {
					metadata[key] = entry
				}
			}
			metaJSON, _ := json.Marshal(metadata)
			return &MCPToolResult{
				Content: []MCPContent{
					{Type: "image", Data: base64.StdEncoding.EncodeToString(data), MimeType: mimeType},
					{Type: "text", Text: string(metaJSON)},
				},
			}, nil
		}
	}
	encoded, err := json.Marshal(value)
	if err != nil {
		return mcpToolErrorResult("runtime", "Failed to encode media response", nil), nil
	}
	return &MCPToolResult{
		Content: []MCPContent{{Type: "text", Text: string(encoded)}},
	}, nil
}

func (s *Server) mcpToolChartInspect(ctx context.Context, args map[string]any) (*MCPToolResult, error) {
	params := cloneMap(args)
	instanceID, err := resolveRequestInstanceID(nil, params)
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	response, err := s.forward(ctx, instanceID, map[string]any{"method": "chart.inspect", "params": params})
	if err != nil {
		if ctx.Err() != nil {
			return nil, &jsonRPCError{Code: jsonRPCServerError, Message: err.Error()}
		}
		return mcpForwardErrorResult(err), nil
	}
	if ok, _ := response["ok"].(bool); !ok {
		return mcpBridgeFailureResult(response, "The editor rejected the chart inspection request"), nil
	}
	value, _ := response["value"].(map[string]any)
	if value == nil {
		return mcpToolErrorResult("runtime", "The editor returned an invalid chart inspection", nil), nil
	}
	encoded, err := json.Marshal(value)
	if err != nil {
		return mcpToolErrorResult("runtime", "Failed to encode chart inspection", nil), nil
	}
	return &MCPToolResult{Content: []MCPContent{{Type: "text", Text: string(encoded)}}}, nil
}

func (s *Server) mcpToolExtensionScripts(ctx context.Context, args map[string]any) (*MCPToolResult, error) {
	params := cloneMap(args)
	instanceID, err := resolveRequestInstanceID(nil, params)
	if err != nil {
		return mcpToolErrorResult("invalid_request", err.Error(), nil), nil
	}
	action, _ := params["action"].(string)
	request := map[string]any{}
	var method string
	switch action {
	case "list":
		method = "scripts.extensions"
	case "preview":
		key, _ := params["key"].(string)
		if strings.TrimSpace(key) == "" {
			return mcpToolErrorResult("invalid_request", "An Extension script key is required", nil), nil
		}
		method = "scripts.previewExtension"
		request["key"] = key
		if values, ok := params["values"]; ok && values != nil {
			if _, ok := values.(map[string]any); !ok {
				return mcpToolErrorResult("invalid_request", "values must be an object", nil), nil
			}
			request["values"] = values
		}
	default:
		return mcpToolErrorResult("invalid_request", "action must be list or preview", nil), nil
	}
	response, err := s.forward(ctx, instanceID, map[string]any{"method": method, "params": request})
	if err != nil {
		if ctx.Err() != nil {
			return nil, &jsonRPCError{Code: jsonRPCServerError, Message: err.Error()}
		}
		return mcpForwardErrorResult(err), nil
	}
	if ok, _ := response["ok"].(bool); !ok {
		return mcpBridgeFailureResult(response, "The editor rejected the Extension script request"), nil
	}
	value, _ := response["value"].(map[string]any)
	if value == nil {
		return mcpToolErrorResult("runtime", "The editor returned an invalid Extension script response", nil), nil
	}
	encoded, err := json.Marshal(value)
	if err != nil {
		return mcpToolErrorResult("runtime", "Failed to encode Extension script response", nil), nil
	}
	return &MCPToolResult{Content: []MCPContent{{Type: "text", Text: string(encoded)}}}, nil
}

func mcpToolErrorResult(code, message string, details any) *MCPToolResult {
	errObj := map[string]any{"code": code, "message": message}
	if details != nil {
		errObj["details"] = details
	}
	payload := map[string]any{"ok": false, "error": errObj}
	encoded, _ := json.Marshal(payload)
	return &MCPToolResult{
		Content: []MCPContent{{Type: "text", Text: string(encoded)}},
		IsError: true,
	}
}

func mcpForwardErrorResult(err error) *MCPToolResult {
	var fe *forwardError
	if errors.As(err, &fe) {
		return mcpToolErrorResult(fe.code, fe.message, nil)
	}
	return mcpToolErrorResult("unavailable", err.Error(), nil)
}

func mcpBridgeFailureResult(response map[string]any, fallbackMessage string) *MCPToolResult {
	code := "failed"
	message := fallbackMessage
	var details any
	if errorRecord, ok := response["error"].(map[string]any); ok {
		if value, ok := errorRecord["code"].(string); ok && value != "" {
			code = value
		}
		if value, ok := errorRecord["message"].(string); ok && value != "" {
			message = value
		}
		details = errorRecord["details"]
	}
	return mcpToolErrorResult(code, message, details)
}

func extractOptionalString(args map[string]any, key string) (string, error) {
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
	return strings.TrimSpace(str), nil
}

func cloneMap(in map[string]any) map[string]any {
	out := make(map[string]any, len(in))
	for k, v := range in {
		out[k] = v
	}
	return out
}

func newMCPSessionID() string {
	var buf [16]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return strconv.FormatInt(time.Now().UnixNano(), 16)
	}
	return hex.EncodeToString(buf[:])
}

func canonicalRPCID(raw json.RawMessage) string {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return ""
	}
	dec := json.NewDecoder(bytes.NewReader(trimmed))
	dec.UseNumber()
	var value any
	if err := dec.Decode(&value); err != nil {
		return string(trimmed)
	}
	switch typed := value.(type) {
	case string:
		return "s:" + typed
	case json.Number:
		return "n:" + typed.String()
	default:
		return string(trimmed)
	}
}

func (s *Server) serverNow() time.Time {
	s.mcpMu.Lock()
	fn := s.nowFunc
	s.mcpMu.Unlock()
	if fn != nil {
		return fn().UTC()
	}
	return time.Now().UTC()
}

func (s *Server) effectiveMCPSessionTTLLocked() time.Duration {
	if s.mcpSessionTTL > 0 {
		return s.mcpSessionTTL
	}
	return defaultMCPSessionTTL
}

func (s *Server) effectiveMCPMaxSessionsLocked() int {
	if s.mcpMaxSessions > 0 {
		return s.mcpMaxSessions
	}
	return defaultMCPMaxSessions
}

func (s *Server) pruneMCPSessionsLocked(now time.Time) {
	ttl := s.effectiveMCPSessionTTLLocked()
	for id, session := range s.mcpSessions {
		if len(session.inflight) == 0 && now.Sub(session.lastSeen) >= ttl {
			delete(s.mcpSessions, id)
		}
	}
}

func (s *Server) evictOneMCPSessionLocked() []context.CancelFunc {
	var victim *mcpSession
	for _, session := range s.mcpSessions {
		if victim == nil {
			victim = session
			continue
		}
		// Prefer evicting idle sessions over sessions with active in-flight calls.
		sessionIdle := len(session.inflight) == 0
		victimIdle := len(victim.inflight) == 0
		if sessionIdle != victimIdle {
			if sessionIdle {
				victim = session
			}
			continue
		}
		if session.lastSeen.Before(victim.lastSeen) ||
			(session.lastSeen.Equal(victim.lastSeen) && session.id < victim.id) {
			victim = session
		}
	}
	if victim == nil {
		return nil
	}
	delete(s.mcpSessions, victim.id)
	var cancels []context.CancelFunc
	for seq, entry := range victim.inflight {
		cancels = append(cancels, entry.cancel)
		delete(s.mcpInflight, seq)
	}
	return cancels
}

func (s *Server) ensureMCPSessionLocked(sessionID string, now time.Time) (*mcpSession, []context.CancelFunc) {
	s.pruneMCPSessionsLocked(now)
	if session := s.mcpSessions[sessionID]; session != nil {
		session.lastSeen = now
		return session, nil
	}
	maxSessions := s.effectiveMCPMaxSessionsLocked()
	var cancels []context.CancelFunc
	for len(s.mcpSessions) >= maxSessions {
		evicted := s.evictOneMCPSessionLocked()
		if len(evicted) > 0 {
			cancels = append(cancels, evicted...)
		}
		if len(s.mcpSessions) < maxSessions {
			break
		}
	}
	session := &mcpSession{
		id:          sessionID,
		createdAt:   now,
		lastSeen:    now,
		inflight:    make(map[uint64]*mcpInflightEntry),
		toolsets:    make(map[string]bool),
		subscribers: make(map[uint64]chan []byte),
	}
	s.mcpSessions[sessionID] = session
	return session, cancels
}

func (s *Server) ensureMCPSession(sessionID string) *mcpSession {
	if sessionID == "" {
		return nil
	}
	now := s.serverNow()
	s.mcpMu.Lock()
	session, cancels := s.ensureMCPSessionLocked(sessionID, now)
	s.mcpMu.Unlock()
	for _, cancel := range cancels {
		cancel()
	}
	return session
}

func (s *Server) touchMCPSession(sessionID string) {
	now := s.serverNow()
	s.mcpMu.Lock()
	s.pruneMCPSessionsLocked(now)
	if sessionID != "" {
		if session := s.mcpSessions[sessionID]; session != nil {
			session.lastSeen = now
		}
	}
	s.mcpMu.Unlock()
}

func (s *Server) deleteMCPSession(sessionID string) {
	if sessionID == "" {
		return
	}
	s.mcpMu.Lock()
	session := s.mcpSessions[sessionID]
	delete(s.mcpSessions, sessionID)
	var cancels []context.CancelFunc
	if session != nil {
		for seq, entry := range session.inflight {
			cancels = append(cancels, entry.cancel)
			delete(s.mcpInflight, seq)
		}
	}
	s.mcpMu.Unlock()
	for _, cancel := range cancels {
		cancel()
	}
}

func (s *Server) trackMCPInflight(sessionID string, reqID json.RawMessage, cancel context.CancelFunc) func() {
	idKey := canonicalRPCID(reqID)
	now := s.serverNow()

	s.mcpMu.Lock()
	s.nextMCPInflight++
	seq := s.nextMCPInflight
	entry := &mcpInflightEntry{
		seq:       seq,
		sessionID: sessionID,
		idKey:     idKey,
		cancel:    cancel,
	}
	s.mcpInflight[seq] = entry
	var evictedCancels []context.CancelFunc
	if sessionID != "" {
		var session *mcpSession
		session, evictedCancels = s.ensureMCPSessionLocked(sessionID, now)
		session.inflight[seq] = entry
	}
	s.mcpMu.Unlock()

	for _, evicted := range evictedCancels {
		evicted()
	}

	return func() {
		s.mcpMu.Lock()
		delete(s.mcpInflight, seq)
		if sessionID != "" {
			if session := s.mcpSessions[sessionID]; session != nil {
				delete(session.inflight, seq)
			}
		}
		s.mcpMu.Unlock()
	}
}

func (s *Server) cancelMCPRequest(sessionID string, reqID json.RawMessage) {
	idKey := canonicalRPCID(reqID)
	if sessionID == "" || idKey == "" {
		return
	}
	now := s.serverNow()
	s.mcpMu.Lock()
	var cancels []context.CancelFunc
	if session := s.mcpSessions[sessionID]; session != nil {
		session.lastSeen = now
		for _, entry := range session.inflight {
			if entry.idKey == idKey {
				cancels = append(cancels, entry.cancel)
			}
		}
	}
	s.mcpMu.Unlock()
	for _, cancel := range cancels {
		cancel()
	}
}

func (s *Server) cancelAllMCPInflight() {
	s.mcpMu.Lock()
	cancels := make([]context.CancelFunc, 0, len(s.mcpInflight))
	for seq, entry := range s.mcpInflight {
		cancels = append(cancels, entry.cancel)
		delete(s.mcpInflight, seq)
	}
	for _, session := range s.mcpSessions {
		session.inflight = make(map[uint64]*mcpInflightEntry)
	}
	s.mcpMu.Unlock()
	for _, cancel := range cancels {
		cancel()
	}
}

func (s *Server) handleMCP(w http.ResponseWriter, r *http.Request, listenerLoopback bool) {
	if !s.checkCellAccess(w, r, listenerLoopback) {
		return
	}
	switch r.Method {
	case http.MethodGet:
		s.handleMCPNotificationStream(w, r)
		return
	case http.MethodDelete:
		sessionID := strings.TrimSpace(r.Header.Get(mcpSessionHeader))
		s.deleteMCPSession(sessionID)
		w.WriteHeader(http.StatusNoContent)
		return
	case http.MethodPost:
		// Handled below.
	default:
		w.Header().Set("Allow", "GET, POST, DELETE, OPTIONS")
		writeCellHTTPError(w, http.StatusMethodNotAllowed, "method_not_allowed",
			"Method "+r.Method+" is not allowed", nil, nil)
		return
	}

	if !acceptsJSONContentType(r.Header.Get("Content-Type")) {
		writeCellHTTPError(w, http.StatusUnsupportedMediaType, "invalid_request",
			"MCP requests require application/json", nil, nil)
		return
	}

	rawBody, err := io.ReadAll(io.LimitReader(r.Body, cellMaxBody+1))
	if err != nil {
		writeCellHTTPError(w, http.StatusBadRequest, "invalid_request",
			"MCP request body could not be read", nil, nil)
		return
	}
	if len(rawBody) > cellMaxBody {
		writeCellHTTPError(w, http.StatusRequestEntityTooLarge, "too_large",
			"MCP request body is too large", nil, nil)
		return
	}

	trimmed := bytes.TrimSpace(rawBody)
	if len(trimmed) == 0 {
		writeMCPJSON(w, http.StatusBadRequest, "", jsonRPCResponse{
			JSONRPC: "2.0",
			ID:      json.RawMessage("null"),
			Error:   &jsonRPCError{Code: jsonRPCParseError, Message: "Empty JSON-RPC payload"},
		})
		return
	}

	sessionID := strings.TrimSpace(r.Header.Get(mcpSessionHeader))
	s.touchMCPSession(sessionID)

	if trimmed[0] == '[' {
		var batch []json.RawMessage
		if err := json.Unmarshal(trimmed, &batch); err != nil {
			writeMCPJSON(w, http.StatusBadRequest, sessionID, jsonRPCResponse{
				JSONRPC: "2.0",
				ID:      json.RawMessage("null"),
				Error:   &jsonRPCError{Code: jsonRPCParseError, Message: "Invalid JSON-RPC batch"},
			})
			return
		}
		if len(batch) == 0 {
			writeMCPJSON(w, http.StatusBadRequest, sessionID, jsonRPCResponse{
				JSONRPC: "2.0",
				ID:      json.RawMessage("null"),
				Error:   &jsonRPCError{Code: jsonRPCInvalidRequest, Message: "JSON-RPC batch must not be empty"},
			})
			return
		}
		if len(batch) > mcpMaxBatchSize {
			writeMCPJSON(w, http.StatusBadRequest, sessionID, jsonRPCResponse{
				JSONRPC: "2.0",
				ID:      json.RawMessage("null"),
				Error: &jsonRPCError{
					Code:    jsonRPCInvalidRequest,
					Message: fmt.Sprintf("JSON-RPC batch exceeds maximum size of %d", mcpMaxBatchSize),
				},
			})
			return
		}
		responses := make([]jsonRPCResponse, 0, len(batch))
		for _, entry := range batch {
			resp, newSession := s.dispatchMCPMessage(r.Context(), sessionID, entry)
			if newSession != "" {
				sessionID = newSession
			}
			if resp != nil {
				responses = append(responses, *resp)
			}
		}
		if len(responses) == 0 {
			if sessionID != "" {
				w.Header().Set(mcpSessionHeader, sessionID)
			}
			w.WriteHeader(http.StatusAccepted)
			return
		}
		writeMCPJSON(w, http.StatusOK, sessionID, responses)
		return
	}

	resp, newSession := s.dispatchMCPMessage(r.Context(), sessionID, trimmed)
	if newSession != "" {
		sessionID = newSession
	}
	if resp == nil {
		if sessionID != "" {
			w.Header().Set(mcpSessionHeader, sessionID)
		}
		w.WriteHeader(http.StatusAccepted)
		return
	}
	writeMCPJSON(w, http.StatusOK, sessionID, resp)
}

// handleMCPNotificationStream serves the optional MCP Streamable HTTP GET
// stream that carries server-initiated notifications such as tools/list_changed.
func (s *Server) handleMCPNotificationStream(w http.ResponseWriter, r *http.Request) {
	sessionID := strings.TrimSpace(r.Header.Get(mcpSessionHeader))
	if sessionID == "" {
		writeCellHTTPError(w, http.StatusBadRequest, "invalid_request",
			"Mcp-Session-Id header is required for the notification stream", nil, nil)
		return
	}
	subscriber, unsubscribe := s.subscribeMCPNotifications(sessionID)
	if subscriber == nil {
		writeCellHTTPError(w, http.StatusNotFound, "not_found", "Unknown MCP session", nil, nil)
		return
	}
	defer unsubscribe()
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeCellHTTPError(w, http.StatusInternalServerError, "failed",
			"Streaming notifications are unavailable", nil, nil)
		return
	}
	controller := http.NewResponseController(w)
	_ = controller.SetWriteDeadline(time.Time{})
	header := w.Header()
	header.Set("Content-Type", "text/event-stream; charset=utf-8")
	header.Set("Cache-Control", "no-cache")
	header.Set("Connection", "keep-alive")
	header.Set(mcpSessionHeader, sessionID)
	w.WriteHeader(http.StatusOK)
	flusher.Flush()
	keepalive := time.NewTicker(25 * time.Second)
	defer keepalive.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case payload, open := <-subscriber:
			if !open {
				return
			}
			if _, err := fmt.Fprintf(w, "event: message\ndata: %s\n\n", payload); err != nil {
				return
			}
			flusher.Flush()
		case <-keepalive.C:
			if _, err := io.WriteString(w, ": keep-alive\n\n"); err != nil {
				return
			}
			flusher.Flush()
		}
	}
}

func writeMCPJSON(w http.ResponseWriter, status int, sessionID string, payload any) {
	if sessionID != "" {
		w.Header().Set(mcpSessionHeader, sessionID)
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func (s *Server) dispatchMCPMessage(ctx context.Context, sessionID string, raw json.RawMessage) (*jsonRPCResponse, string) {
	var req jsonRPCRequest
	if err := json.Unmarshal(raw, &req); err != nil {
		return &jsonRPCResponse{
			JSONRPC: "2.0",
			ID:      json.RawMessage("null"),
			Error:   &jsonRPCError{Code: jsonRPCParseError, Message: "Failed to parse JSON-RPC message"},
		}, ""
	}
	isNotification := len(bytes.TrimSpace(req.ID)) == 0
	if req.JSONRPC != "2.0" || strings.TrimSpace(req.Method) == "" {
		if isNotification {
			return nil, ""
		}
		return &jsonRPCResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Error:   &jsonRPCError{Code: jsonRPCInvalidRequest, Message: "Invalid JSON-RPC 2.0 request"},
		}, ""
	}

	switch req.Method {
	case "notifications/initialized":
		if isNotification {
			return nil, ""
		}
		return &jsonRPCResponse{JSONRPC: "2.0", ID: req.ID, Result: map[string]any{}}, ""

	case "notifications/cancelled":
		var params struct {
			RequestID json.RawMessage `json:"requestId"`
			Reason    string          `json:"reason"`
		}
		if len(bytes.TrimSpace(req.Params)) > 0 {
			_ = json.Unmarshal(req.Params, &params)
		}
		s.cancelMCPRequest(sessionID, params.RequestID)
		if isNotification {
			return nil, ""
		}
		return &jsonRPCResponse{JSONRPC: "2.0", ID: req.ID, Result: map[string]any{}}, ""

	case "initialize":
		newSession := sessionID
		if newSession == "" {
			newSession = newMCPSessionID()
		}
		s.ensureMCPSession(newSession)
		if isNotification {
			return nil, newSession
		}
		return &jsonRPCResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result: map[string]any{
				"protocolVersion": MCPProtocolVersion,
				"capabilities": map[string]any{
					"tools":     map[string]any{"listChanged": true},
					"resources": map[string]any{},
				},
				"serverInfo": map[string]any{
					"name":    mcpServerName,
					"version": Version,
				},
			},
		}, newSession

	case "ping":
		if isNotification {
			return nil, ""
		}
		return &jsonRPCResponse{JSONRPC: "2.0", ID: req.ID, Result: map[string]any{}}, ""

	case "resources/list":
		if isNotification {
			return nil, ""
		}
		return &jsonRPCResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result: map[string]any{
				"resources": []map[string]any{
					{
						"uri":         "redux://status",
						"name":        "status",
						"description": "Current sidecar endpoints and connected editor instances.",
						"mimeType":    "application/json",
					},
					{
						"uri":         "redux://instances",
						"name":        "instances",
						"description": "List of connected editor windows and the active instance.",
						"mimeType":    "application/json",
					},
					{
						"uri":         "redux://guide",
						"name":        "guide",
						"description": "Full MCP runtime and API guide from the connected editor.",
						"mimeType":    "text/markdown",
					},
					{
						"uri":         "redux://guide/index",
						"name":        "guide-index",
						"description": "Table of contents of MCP guide sections.",
						"mimeType":    "application/json",
					},
					{
						"uri":         "redux://schema/chart",
						"name":        "chart-schema",
						"description": "Machine-readable RPE chart schema, examples, and authoring notes.",
						"mimeType":    "application/json",
					},
					{
						"uri":         "redux://schema/transaction",
						"name":        "transaction-schema",
						"description": "Machine-readable chart transaction schema and operation families.",
						"mimeType":    "application/json",
					},
					{
						"uri":         "redux://schema/script",
						"name":        "script-schema",
						"description": "Machine-readable declarative Workbench script schema.",
						"mimeType":    "application/json",
					},
				},
			},
		}, ""

	case "resources/templates/list":
		if isNotification {
			return nil, ""
		}
		return &jsonRPCResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result: map[string]any{
				"resourceTemplates": []map[string]any{
					{
						"uriTemplate": "redux://guide/{section}",
						"name":        "guide-section",
						"description": "Read a single ## section of the MCP guide by slug.",
						"mimeType":    "text/markdown",
					},
				},
			},
		}, ""

	case "resources/read":
		reqCtx, cancel := context.WithCancel(ctx)
		cleanup := s.trackMCPInflight(sessionID, req.ID, cancel)
		defer cleanup()
		defer cancel()

		result, rpcErr := s.handleMCPResourceRead(reqCtx, req.Params)
		if isNotification {
			return nil, ""
		}
		if rpcErr != nil {
			return &jsonRPCResponse{JSONRPC: "2.0", ID: req.ID, Error: rpcErr}, ""
		}
		return &jsonRPCResponse{JSONRPC: "2.0", ID: req.ID, Result: result}, ""

	case "tools/list":
		if isNotification {
			return nil, ""
		}
		tools := s.mcpToolsForSession(sessionID)
		return &jsonRPCResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result:  map[string]any{"tools": tools},
		}, ""

	case "tools/call":
		reqCtx, cancel := context.WithCancel(ctx)
		cleanup := s.trackMCPInflight(sessionID, req.ID, cancel)
		defer cleanup()
		defer cancel()
		reqCtx = context.WithValue(reqCtx, mcpSessionContextKey{}, sessionID)

		result, rpcErr := s.handleMCPToolCall(reqCtx, req.Params)
		if isNotification {
			return nil, ""
		}
		if rpcErr != nil {
			return &jsonRPCResponse{JSONRPC: "2.0", ID: req.ID, Error: rpcErr}, ""
		}
		return &jsonRPCResponse{JSONRPC: "2.0", ID: req.ID, Result: result}, ""

	default:
		if isNotification {
			return nil, ""
		}
		return &jsonRPCResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Error: &jsonRPCError{
				Code:    jsonRPCMethodNotFound,
				Message: fmt.Sprintf("Method %q not found", req.Method),
			},
		}, ""
	}
}

func (s *Server) handleMCPResourceRead(ctx context.Context, rawParams json.RawMessage) (map[string]any, *jsonRPCError) {
	var params struct {
		URI string `json:"uri"`
	}
	if err := json.Unmarshal(rawParams, &params); err != nil || strings.TrimSpace(params.URI) == "" {
		return nil, &jsonRPCError{Code: jsonRPCInvalidParams, Message: "uri is required"}
	}
	uri := strings.TrimSpace(params.URI)
	switch {
	case uri == "redux://status":
		encoded, _ := json.Marshal(s.statusPayload())
		return map[string]any{
			"contents": []map[string]any{{
				"uri":      uri,
				"mimeType": "application/json",
				"text":     string(encoded),
			}},
		}, nil

	case uri == "redux://instances":
		encoded, _ := json.Marshal(s.instancesPayload())
		return map[string]any{
			"contents": []map[string]any{{
				"uri":      uri,
				"mimeType": "application/json",
				"text":     string(encoded),
			}},
		}, nil

	case uri == "redux://guide":
		text, err := s.fetchGuide(ctx, "")
		if err != nil {
			return nil, &jsonRPCError{Code: jsonRPCServerError, Message: err.Error()}
		}
		return map[string]any{
			"contents": []map[string]any{{
				"uri":      uri,
				"mimeType": "text/markdown",
				"text":     text,
			}},
		}, nil

	case uri == "redux://guide/index" || uri == "redux://guide/toc":
		text, err := s.fetchGuide(ctx, "")
		if err != nil {
			return nil, &jsonRPCError{Code: jsonRPCServerError, Message: err.Error()}
		}
		sections := ParseGuideSections(text)
		encoded, _ := json.Marshal(map[string]any{"sections": sections})
		return map[string]any{
			"contents": []map[string]any{{
				"uri":      uri,
				"mimeType": "application/json",
				"text":     string(encoded),
			}},
		}, nil

	case strings.HasPrefix(uri, "redux://guide/"):
		rawSection := strings.TrimPrefix(uri, "redux://guide/")
		if unescaped, err := url.PathUnescape(rawSection); err == nil {
			rawSection = unescaped
		}
		text, err := s.fetchGuide(ctx, "")
		if err != nil {
			return nil, &jsonRPCError{Code: jsonRPCServerError, Message: err.Error()}
		}
		sections := ParseGuideSections(text)
		section, found := findGuideSection(sections, rawSection)
		if !found {
			return nil, &jsonRPCError{
				Code:    jsonRPCResourceNotFound,
				Message: fmt.Sprintf("Guide section %q not found", rawSection),
				Data:    map[string]any{"sections": sections},
			}
		}
		return map[string]any{
			"contents": []map[string]any{{
				"uri":      uri,
				"mimeType": "text/markdown",
				"text":     section.Content,
			}},
		}, nil

	case strings.HasPrefix(uri, "redux://schema/"):
		kind := strings.TrimPrefix(uri, "redux://schema/")
		if kind != "chart" && kind != "transaction" && kind != "script" {
			return nil, &jsonRPCError{
				Code:    jsonRPCResourceNotFound,
				Message: fmt.Sprintf("Unknown schema kind %q", kind),
			}
		}
		response, err := s.forward(ctx, "", map[string]any{
			"method": "chart.schema",
			"params": map[string]any{"kind": kind},
		})
		if err != nil {
			return nil, &jsonRPCError{Code: jsonRPCServerError, Message: err.Error()}
		}
		if ok, _ := response["ok"].(bool); !ok {
			return nil, &jsonRPCError{Code: jsonRPCServerError, Message: "The editor rejected the chart schema request"}
		}
		value, _ := response["value"].(map[string]any)
		if value == nil {
			return nil, &jsonRPCError{Code: jsonRPCServerError, Message: "The editor returned an invalid chart schema"}
		}
		encoded, err := json.Marshal(value)
		if err != nil {
			return nil, &jsonRPCError{Code: jsonRPCServerError, Message: err.Error()}
		}
		return map[string]any{
			"contents": []map[string]any{{
				"uri":      uri,
				"mimeType": "application/json",
				"text":     string(encoded),
			}},
		}, nil

	default:
		return nil, &jsonRPCError{
			Code:    jsonRPCResourceNotFound,
			Message: fmt.Sprintf("Unknown resource URI %q", uri),
		}
	}
}

func (s *Server) handleMCPToolCall(ctx context.Context, rawParams json.RawMessage) (*MCPToolResult, *jsonRPCError) {
	var params struct {
		Name      string         `json:"name"`
		Arguments map[string]any `json:"arguments"`
	}
	if err := json.Unmarshal(rawParams, &params); err != nil || strings.TrimSpace(params.Name) == "" {
		return nil, &jsonRPCError{Code: jsonRPCInvalidParams, Message: "tool name is required"}
	}
	s.mcpMu.Lock()
	tool, ok := s.mcpTools[strings.TrimSpace(params.Name)]
	s.mcpMu.Unlock()
	if !ok {
		return nil, &jsonRPCError{
			Code:    jsonRPCInvalidParams,
			Message: fmt.Sprintf("Unknown tool %q", params.Name),
		}
	}
	sessionID, _ := ctx.Value(mcpSessionContextKey{}).(string)
	if tool.Group != "" && !s.mcpToolGroupEnabled(sessionID, tool.Group) {
		return mcpToolErrorResult(
			"disabled",
			fmt.Sprintf("Optional MCP tool group %q is not enabled for this session; call redux_tools action=enable group=%s first", tool.Group, tool.Group),
			map[string]any{"group": tool.Group, "tool": tool.Name},
		), nil
	}
	result, err := tool.Handler(ctx, params.Arguments)
	if err != nil {
		var rpcErr *jsonRPCError
		if errors.As(err, &rpcErr) {
			return nil, rpcErr
		}
		return nil, &jsonRPCError{Code: jsonRPCServerError, Message: err.Error()}
	}
	if result == nil {
		result = &MCPToolResult{Content: []MCPContent{}}
	}
	return result, nil
}

// mcpToolGroupEnabled reports whether the session has enabled an optional group.
func (s *Server) mcpToolGroupEnabled(sessionID, group string) bool {
	if group == "" {
		return true
	}
	s.mcpMu.Lock()
	defer s.mcpMu.Unlock()
	session := s.mcpSessions[sessionID]
	return session != nil && session.toolsets[group]
}

// setMCPToolGroup enables or disables one optional group on a session.
func (s *Server) setMCPToolGroup(sessionID, group string, enabled bool) bool {
	if sessionID == "" {
		return false
	}
	session := s.ensureMCPSession(sessionID)
	if session == nil {
		return false
	}
	s.mcpMu.Lock()
	changed := session.toolsets[group] != enabled
	if changed {
		if enabled {
			session.toolsets[group] = true
		} else {
			delete(session.toolsets, group)
		}
		s.notifyMCPToolsChangedLocked(session)
	}
	s.mcpMu.Unlock()
	return true
}

// mcpToolsListChangedMessage is the server-initiated notification sent after a
// session's optional tool group changes.
var mcpToolsListChangedMessage = []byte(`{"jsonrpc":"2.0","method":"notifications/tools/list_changed"}`)

// notifyMCPToolsChangedLocked queues a tools/list_changed notification for
// every live subscriber of the session. The caller holds mcpMu.
func (s *Server) notifyMCPToolsChangedLocked(session *mcpSession) {
	for _, subscriber := range session.subscribers {
		select {
		case subscriber <- append([]byte(nil), mcpToolsListChangedMessage...):
		default:
			// A slow stream may miss a coalesced change; the next explicit
			// tools/list call still returns the current group state.
		}
	}
}

// subscribeMCPNotifications registers one HTTP SSE stream for a session.
func (s *Server) subscribeMCPNotifications(sessionID string) (chan []byte, func()) {
	if sessionID == "" {
		return nil, func() {}
	}
	s.mcpMu.Lock()
	session := s.mcpSessions[sessionID]
	if session == nil {
		s.mcpMu.Unlock()
		return nil, func() {}
	}
	s.nextMCPSubscriber += 1
	id := s.nextMCPSubscriber
	subscriber := make(chan []byte, 8)
	session.subscribers[id] = subscriber
	s.mcpMu.Unlock()
	var once sync.Once
	return subscriber, func() {
		once.Do(func() {
			s.mcpMu.Lock()
			if current, ok := session.subscribers[id]; ok && current == subscriber {
				delete(session.subscribers, id)
				close(subscriber)
			}
			s.mcpMu.Unlock()
		})
	}
}

// mcpToolGroupSnapshot returns the optional groups, their tools, and their state.
func (s *Server) mcpToolGroupSnapshot(sessionID string) []map[string]any {
	s.mcpMu.Lock()
	defer s.mcpMu.Unlock()
	var enabled map[string]bool
	if session := s.mcpSessions[sessionID]; session != nil {
		enabled = session.toolsets
	}
	groups := make([]map[string]any, 0, len(mcpToolGroupDefinitions))
	for _, definition := range mcpToolGroupDefinitions {
		tools := make([]string, 0)
		for _, name := range s.mcpToolOrder {
			if s.mcpTools[name].Group == definition.name {
				tools = append(tools, name)
			}
		}
		groups = append(groups, map[string]any{
			"name":        definition.name,
			"description": definition.description,
			"tools":       tools,
			"enabled":     enabled != nil && enabled[definition.name],
		})
	}
	return groups
}

// mcpToolGroupNames lists the valid optional group names for error details.
func mcpToolGroupNames() []string {
	names := make([]string, 0, len(mcpToolGroupDefinitions))
	for _, definition := range mcpToolGroupDefinitions {
		names = append(names, definition.name)
	}
	return names
}

// mcpToolTools lists the optional groups and changes one group's session state.
func (s *Server) mcpToolTools(ctx context.Context, args map[string]any) (*MCPToolResult, error) {
	action, _ := args["action"].(string)
	sessionID, _ := ctx.Value(mcpSessionContextKey{}).(string)
	switch action {
	case "list":
		return mcpJSONToolResult(map[string]any{
			"groups": s.mcpToolGroupSnapshot(sessionID),
			"hint":   "Enable a group with redux_tools action=enable group=<name>; tools/list then includes its tools.",
		}, false), nil
	case "enable", "disable":
		group, _ := args["group"].(string)
		if _, ok := mcpToolGroupDefinitionByName(group); !ok {
			return mcpToolErrorResult("invalid_request", fmt.Sprintf("Unknown tool group %q", group), map[string]any{"groups": mcpToolGroupNames()}), nil
		}
		if !s.setMCPToolGroup(sessionID, group, action == "enable") {
			return mcpToolErrorResult("unavailable", "An initialized MCP session is required to change optional tool groups", nil), nil
		}
		return mcpJSONToolResult(map[string]any{
			"ok":      true,
			"group":   group,
			"enabled": action == "enable",
			"groups":  s.mcpToolGroupSnapshot(sessionID),
			"hint":    "Refresh tools/list to see the changed group.",
		}, false), nil
	default:
		return mcpToolErrorResult("invalid_request", "action must be list, enable, or disable", nil), nil
	}
}

// MCPStdioConfig configures the stdio-to-HTTP MCP bridge process mode.
type MCPStdioConfig struct {
	MCPURL           string
	EndpointsFile    string
	DataDir          string
	DefaultURL       string
	HTTPClient       *http.Client
	MaxResponseBytes int64
	MaxLineBytes     int
	MaxConcurrent    int
}

// resolveMCPTargetURL picks the target Streamable HTTP URL by precedence:
// explicit MCPURL > REDUX_MCP_URL > discovery file > DefaultURL > DefaultMCPURL.
func resolveMCPTargetURL(cfg MCPStdioConfig) string {
	if explicit := strings.TrimSpace(cfg.MCPURL); explicit != "" {
		return explicit
	}
	if envURL := strings.TrimSpace(os.Getenv("REDUX_MCP_URL")); envURL != "" {
		return envURL
	}
	endpointsPath := strings.TrimSpace(cfg.EndpointsFile)
	if endpointsPath == "" && strings.TrimSpace(cfg.DataDir) != "" {
		endpointsPath = filepath.Join(strings.TrimSpace(cfg.DataDir), RuntimeEndpointsFileName)
	}
	if endpointsPath != "" {
		if ep, err := ReadRuntimeEndpoints(endpointsPath); err == nil {
			if urlStr := strings.TrimSpace(ep.MCPURL); urlStr != "" {
				return urlStr
			}
			if ep.AIPort > 0 {
				return fmt.Sprintf("http://127.0.0.1:%d/mcp", ep.AIPort)
			}
		}
	}
	if fallback := strings.TrimSpace(cfg.DefaultURL); fallback != "" {
		return fallback
	}
	return DefaultMCPURL
}

// RunMCPStdio bridges newline-delimited JSON-RPC 2.0 frames on stdin/stdout to
// the running sidecar's Streamable HTTP /mcp endpoint. Requests run concurrently
// up to a bounded limit so notifications/cancelled can interrupt an in-flight
// call without starving on full queues. Stdin is read in a dedicated goroutine
// so context cancellation exits promptly even when stdin stays open, and
// retries only happen for dial/connect errors or idempotent calls after a
// discovery-file endpoint switch.
func RunMCPStdio(ctx context.Context, cfg MCPStdioConfig, stdin io.Reader, stdout io.Writer) error {
	if ctx == nil {
		ctx = context.Background()
	}
	client := cfg.HTTPClient
	if client == nil {
		client = &http.Client{
			Transport: &http.Transport{
				DialContext: (&net.Dialer{Timeout: 5 * time.Second}).DialContext,
			},
		}
	}

	maxResponseBytes := cfg.MaxResponseBytes
	if maxResponseBytes <= 0 {
		maxResponseBytes = mcpStdioMaxResponse
	}
	maxLineBytes := cfg.MaxLineBytes
	if maxLineBytes <= 0 {
		maxLineBytes = mcpStdioMaxLineBytes
	}
	maxConcurrent := cfg.MaxConcurrent
	if maxConcurrent <= 0 {
		maxConcurrent = mcpStdioMaxConcurrent
	}

	var (
		stateMu   sync.Mutex
		writeMu   sync.Mutex
		targetURL = resolveMCPTargetURL(cfg)
		sessionID string
		wg        sync.WaitGroup
	)
	sem := make(chan struct{}, maxConcurrent)
	cancelSem := make(chan struct{}, maxConcurrent)

	writeLine := func(payload []byte) {
		trimmed := bytes.TrimSpace(payload)
		if len(trimmed) == 0 {
			return
		}
		var compacted bytes.Buffer
		if err := json.Compact(&compacted, trimmed); err != nil {
			compacted.Write(bytes.ReplaceAll(trimmed, []byte("\n"), []byte(" ")))
		}
		compacted.WriteByte('\n')
		writeMu.Lock()
		_, _ = stdout.Write(compacted.Bytes())
		writeMu.Unlock()
	}

	forwardLine := func(line []byte) {
		stateMu.Lock()
		urlNow := targetURL
		sessNow := sessionID
		stateMu.Unlock()

		postOnce := func(endpoint, sess string) (*http.Response, bool, error) {
			wroteRequest := false
			trace := &httptrace.ClientTrace{
				WroteHeaders: func() { wroteRequest = true },
				WroteRequest: func(httptrace.WroteRequestInfo) { wroteRequest = true },
			}
			reqCtx := httptrace.WithClientTrace(ctx, trace)
			req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, endpoint, bytes.NewReader(line))
			if err != nil {
				return nil, false, err
			}
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Accept", "application/json")
			if sess != "" {
				req.Header.Set(mcpSessionHeader, sess)
			}
			resp, err := client.Do(req)
			return resp, wroteRequest, err
		}

		resp, wroteRequest, err := postOnce(urlNow, sessNow)
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			refreshed := resolveMCPTargetURL(cfg)
			if refreshed != urlNow {
				stateMu.Lock()
				targetURL = refreshed
				sessionID = ""
				stateMu.Unlock()
			}
			if shouldRetryStdioRequest(line, err, urlNow, refreshed, wroteRequest) {
				retrySession := sessNow
				if refreshed != urlNow {
					retrySession = ""
				}
				resp, _, err = postOnce(refreshed, retrySession)
			}
		}
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			emitStdioUnreachableError(line, err, writeLine)
			return
		}
		defer resp.Body.Close()

		if returnedSession := strings.TrimSpace(resp.Header.Get(mcpSessionHeader)); returnedSession != "" {
			stateMu.Lock()
			sessionID = returnedSession
			stateMu.Unlock()
		}

		body, readErr := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes+1))
		if readErr != nil {
			if ctx.Err() != nil {
				return
			}
			emitStdioUnreachableError(line, readErr, writeLine)
			return
		}
		if int64(len(body)) > maxResponseBytes {
			emitStdioError(line, fmt.Sprintf("RPE Redux MCP response exceeded %d bytes", maxResponseBytes), writeLine)
			return
		}
		if resp.StatusCode == http.StatusAccepted || resp.StatusCode == http.StatusNoContent || len(bytes.TrimSpace(body)) == 0 {
			return
		}
		if resp.StatusCode >= 400 && !looksLikeJSONRPC(body) {
			emitStdioUnreachableError(line, fmt.Errorf("HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(body))), writeLine)
			return
		}
		writeLine(body)
		if isMCPToolsGroupMutation(line) && mcpResponseSucceeded(body) {
			// MCP stdio clients receive server notifications as independent
			// JSON-RPC lines. Emit the same change signal HTTP SSE delivers.
			writeLine(mcpToolsListChangedMessage)
		}
	}

	type stdioReadItem struct {
		line    []byte
		tooLong bool
		err     error
	}
	lineCh := make(chan stdioReadItem, 1)
	readStop := make(chan struct{})
	defer close(readStop)

	go func() {
		defer close(lineCh)
		reader := bufio.NewReaderSize(stdin, 64*1024)
		for {
			line, tooLong, err := readBoundedLine(reader, maxLineBytes)
			item := stdioReadItem{line: line, tooLong: tooLong, err: err}
			select {
			case lineCh <- item:
			case <-readStop:
				return
			}
			if err != nil {
				return
			}
		}
	}()

	var readErr error
loop:
	for {
		select {
		case <-ctx.Done():
			break loop
		case item, ok := <-lineCh:
			if !ok {
				break loop
			}
			if item.tooLong {
				encoded, _ := json.Marshal(jsonRPCResponse{
					JSONRPC: "2.0",
					ID:      json.RawMessage("null"),
					Error: &jsonRPCError{
						Code:    jsonRPCInvalidRequest,
						Message: fmt.Sprintf("MCP stdio request line exceeded %d bytes", maxLineBytes),
					},
				})
				writeLine(encoded)
			} else if trimmed := bytes.TrimSpace(item.line); len(trimmed) > 0 {
				payload := append([]byte(nil), trimmed...)
				switch {
				case isInitializeLine(payload):
					forwardLine(payload)
				case isCancelNotificationLine(payload):
					select {
					case cancelSem <- struct{}{}:
						wg.Add(1)
						go func() {
							defer wg.Done()
							defer func() { <-cancelSem }()
							forwardLine(payload)
						}()
					case <-ctx.Done():
						break loop
					}
				default:
					select {
					case sem <- struct{}{}:
						wg.Add(1)
						go func() {
							defer wg.Done()
							defer func() { <-sem }()
							forwardLine(payload)
						}()
					case <-ctx.Done():
						break loop
					}
				}
			}
			if item.err != nil {
				if !errors.Is(item.err, io.EOF) {
					readErr = item.err
				}
				break loop
			}
		}
	}
	wg.Wait()
	return readErr
}

// readBoundedLine reads one newline-delimited frame from reader without
// allocating beyond maxBytes. Oversized lines are drained to the next newline
// and flagged with tooLong=true.
func readBoundedLine(reader *bufio.Reader, maxBytes int) ([]byte, bool, error) {
	var buf []byte
	tooLong := false
	for {
		fragment, err := reader.ReadSlice('\n')
		if !tooLong {
			if len(buf)+len(fragment) > maxBytes {
				tooLong = true
				buf = nil
			} else if len(fragment) > 0 {
				buf = append(buf, fragment...)
			}
		}
		if errors.Is(err, bufio.ErrBufferFull) {
			continue
		}
		return buf, tooLong, err
	}
}

func isDialOrConnectError(err error) bool {
	if err == nil {
		return false
	}
	var opErr *net.OpError
	if errors.As(err, &opErr) && opErr.Op == "dial" {
		return true
	}
	var dnsErr *net.DNSError
	return errors.As(err, &dnsErr)
}

// isMCPToolsGroupMutation recognizes a tools/call that may change the session's
// optional tool groups, so the stdio bridge can emit a list_changed notification.
func isMCPToolsGroupMutation(line []byte) bool {
	var req struct {
		Method string `json:"method"`
		Params struct {
			Name      string         `json:"name"`
			Arguments map[string]any `json:"arguments"`
		} `json:"params"`
	}
	if err := json.Unmarshal(line, &req); err != nil || req.Method != "tools/call" || strings.TrimSpace(req.Params.Name) != "redux_tools" {
		return false
	}
	action, _ := req.Params.Arguments["action"].(string)
	group, _ := req.Params.Arguments["group"].(string)
	return (action == "enable" || action == "disable") && strings.TrimSpace(group) != ""
}

// mcpResponseSucceeded reports whether one tools/call response completed without
// a JSON-RPC error or an isError tool result.
func mcpResponseSucceeded(body []byte) bool {
	var response struct {
		Result struct {
			IsError bool `json:"isError"`
		} `json:"result"`
		Error json.RawMessage `json:"error"`
	}
	if err := json.Unmarshal(body, &response); err != nil {
		return false
	}
	return len(bytes.TrimSpace(response.Error)) == 0 && !response.Result.IsError
}

func isNonIdempotentMCPMessage(raw json.RawMessage) bool {
	var req struct {
		Method string          `json:"method"`
		Params json.RawMessage `json:"params"`
	}
	if err := json.Unmarshal(raw, &req); err != nil {
		return false
	}
	if req.Method != "tools/call" {
		return false
	}
	var params struct {
		Name string `json:"name"`
	}
	if err := json.Unmarshal(req.Params, &params); err != nil {
		return true
	}
	switch strings.TrimSpace(params.Name) {
	case "redux_status",
		"redux_guide",
		"redux_tools",
		"redux_document_state",
		"redux_editor_context",
		"redux_chart_summary",
		"redux_chart_read",
		"redux_chart_validate",
		"preview_frame",
		"preview_frame_data",
		"chart_inspect",
		"extension_scripts",
		"workbench_scripts_list",
		"workbench_script_get",
		"workbench_script_compile",
		"workbench_script_preview":
		return false
	default:
		return true
	}
}

func isNonIdempotentMCPPayload(line []byte) bool {
	trimmed := bytes.TrimSpace(line)
	if len(trimmed) == 0 {
		return false
	}
	if trimmed[0] == '[' {
		var batch []json.RawMessage
		if err := json.Unmarshal(trimmed, &batch); err != nil {
			return false
		}
		for _, item := range batch {
			if isNonIdempotentMCPMessage(item) {
				return true
			}
		}
		return false
	}
	return isNonIdempotentMCPMessage(trimmed)
}

// shouldRetryStdioRequest permits a single retry only when the first request
// failed before connecting (dial error) or when an idempotent request hit a
// transport error and the discovery file now points to a different endpoint.
// Non-idempotent calls such as redux_chart_apply are never retried once transmitted.
func shouldRetryStdioRequest(line []byte, reqErr error, oldURL, newURL string, wroteRequest bool) bool {
	if wroteRequest {
		return false
	}
	if isDialOrConnectError(reqErr) {
		return true
	}
	if newURL != oldURL && !isNonIdempotentMCPPayload(line) {
		return true
	}
	return false
}

func isCancelNotificationLine(line []byte) bool {
	if len(line) == 0 || line[0] != '{' {
		return false
	}
	var probe struct {
		Method string `json:"method"`
	}
	if err := json.Unmarshal(line, &probe); err != nil {
		return false
	}
	return probe.Method == "notifications/cancelled"
}

func isInitializeLine(line []byte) bool {
	if len(line) == 0 || line[0] != '{' {
		return false
	}
	var probe struct {
		Method string `json:"method"`
	}
	if err := json.Unmarshal(line, &probe); err != nil {
		return false
	}
	return probe.Method == "initialize"
}

func looksLikeJSONRPC(body []byte) bool {
	trimmed := bytes.TrimSpace(body)
	if len(trimmed) == 0 {
		return false
	}
	if trimmed[0] == '[' {
		var items []map[string]any
		if err := json.Unmarshal(trimmed, &items); err != nil || len(items) == 0 {
			return false
		}
		_, ok := items[0]["jsonrpc"]
		return ok
	}
	var obj map[string]any
	if err := json.Unmarshal(trimmed, &obj); err != nil {
		return false
	}
	_, ok := obj["jsonrpc"]
	return ok
}

func emitStdioUnreachableError(line []byte, cause error, writeLine func([]byte)) {
	emitStdioError(line, fmt.Sprintf("RPE Redux MCP server is unreachable: %v", cause), writeLine)
}

func emitStdioError(line []byte, message string, writeLine func([]byte)) {
	trimmed := bytes.TrimSpace(line)
	if len(trimmed) == 0 {
		return
	}
	if trimmed[0] == '[' {
		var batch []json.RawMessage
		if err := json.Unmarshal(trimmed, &batch); err != nil {
			return
		}
		responses := make([]jsonRPCResponse, 0, len(batch))
		for _, item := range batch {
			var probe struct {
				ID json.RawMessage `json:"id,omitempty"`
			}
			if err := json.Unmarshal(item, &probe); err != nil || len(bytes.TrimSpace(probe.ID)) == 0 {
				continue
			}
			responses = append(responses, jsonRPCResponse{
				JSONRPC: "2.0",
				ID:      probe.ID,
				Error:   &jsonRPCError{Code: jsonRPCServerError, Message: message},
			})
		}
		if len(responses) == 0 {
			return
		}
		encoded, _ := json.Marshal(responses)
		writeLine(encoded)
		return
	}
	var probe struct {
		ID json.RawMessage `json:"id,omitempty"`
	}
	if err := json.Unmarshal(trimmed, &probe); err != nil || len(bytes.TrimSpace(probe.ID)) == 0 {
		return
	}
	encoded, _ := json.Marshal(jsonRPCResponse{
		JSONRPC: "2.0",
		ID:      probe.ID,
		Error:   &jsonRPCError{Code: jsonRPCServerError, Message: message},
	})
	writeLine(encoded)
}
