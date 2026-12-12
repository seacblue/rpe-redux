// Loopback Code Cell HTTP routes, multi-window authenticated editor bridge,
// and shared transport primitives used by the embedded MCP server.
package codecell

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	"rperedux/server/internal/store"
	"rperedux/server/internal/ws"
)

const (
	cellMaxBody               = 4 << 20
	cellRequestTTL            = 30 * time.Second
	defaultBridgePingInterval = 15 * time.Second
	defaultBridgeReadTimeout  = 35 * time.Second
	broadcastWriteTimeout     = 250 * time.Millisecond
	broadcastMaxConcurrent    = 64
	endpointName              = "codecell-endpoint.json"
	endpointVersion           = 1

	// BridgePath is the WebSocket path the editor connects to.
	BridgePath = "/api/cell/bridge"
	// BridgeTokenHeader carries the bridge credential as an HTTP request header.
	BridgeTokenHeader = "X-Redux-Bridge-Token"
	// InstanceIDHeader targets one connected editor window for a Code Cell call.
	InstanceIDHeader = "X-Redux-Instance-Id"
	// BridgeAuthProtocolPrefix carries the bridge token inside Sec-WebSocket-Protocol.
	BridgeAuthProtocolPrefix = "redux-auth."
)

// Version is reported by the sidecar health contract and injected at build time.
var Version = "dev"

type endpointFile struct {
	Version int    `json:"version"`
	Token   string `json:"token"`
	Bridge  string `json:"bridge"`
}

var bridgeCredential struct {
	once  sync.Once
	token string
	err   error
}

// bridgeToken returns the current process's editor-bridge token.
func bridgeToken() (string, error) {
	bridgeCredential.once.Do(func() {
		raw := make([]byte, 32)
		if _, err := rand.Read(raw); err != nil {
			bridgeCredential.err = err
			return
		}
		bridgeCredential.token = base64.RawURLEncoding.EncodeToString(raw)
	})
	return bridgeCredential.token, bridgeCredential.err
}

// writePrivateFileAtomic writes payload with owner-only permissions via a
// same-directory temp file and rename so concurrent readers never observe
// partial credentials or discovery metadata.
func writePrivateFileAtomic(directory, tempPattern, fileName string, payload []byte) (string, error) {
	if err := os.MkdirAll(directory, 0o700); err != nil {
		return "", err
	}
	tmp, err := os.CreateTemp(directory, tempPattern)
	if err != nil {
		return "", err
	}
	tmpPath := tmp.Name()
	cleanupTmp := true
	defer func() {
		if cleanupTmp {
			_ = os.Remove(tmpPath)
		}
	}()

	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		return "", err
	}
	if _, err := tmp.Write(payload); err != nil {
		_ = tmp.Close()
		return "", err
	}
	if err := tmp.Close(); err != nil {
		return "", err
	}

	target := filepath.Join(directory, fileName)
	if err := os.Rename(tmpPath, target); err != nil {
		return "", err
	}
	cleanupTmp = false
	_ = os.Chmod(target, 0o600)
	return target, nil
}

// EnsureEndpoint atomically writes the authenticated Code Cell bridge record beside the database.
func EnsureEndpoint(dbPath string) (string, error) {
	token, err := bridgeToken()
	if err != nil {
		return "", fmt.Errorf("generate code-cell bridge token: %w", err)
	}
	absolute, err := filepath.Abs(dbPath)
	if err != nil {
		return "", err
	}
	directory := filepath.Dir(absolute)
	payload, err := json.Marshal(endpointFile{
		Version: endpointVersion,
		Token:   token,
		Bridge:  BridgePath,
	})
	if err != nil {
		return "", err
	}
	return writePrivateFileAtomic(directory, ".codecell-endpoint-*.tmp", endpointName, append(payload, '\n'))
}

// BridgeInstance describes one connected editor bridge window.
type BridgeInstance struct {
	InstanceID     string     `json:"instanceId"`
	Label          string     `json:"label,omitempty"`
	ChartName      string     `json:"chartName,omitempty"`
	ProjectID      string     `json:"projectId,omitempty"`
	HasDocument    bool       `json:"hasDocument"`
	CodeEnabled    bool       `json:"codeEnabled"`
	Focused        bool       `json:"focused"`
	Active         bool       `json:"active"`
	FocusedAt      *time.Time `json:"focusedAt,omitempty"`
	ConnectedAt    time.Time  `json:"connectedAt"`
	LastActivityAt time.Time  `json:"lastActivityAt"`
}

// GuideSection describes one top-level `##` section extracted from the guide.
type GuideSection struct {
	Slug    string `json:"slug"`
	Title   string `json:"title"`
	Content string `json:"-"`
}

type bridgeConn struct {
	id             string
	socket         *ws.Conn
	pending        map[string]chan map[string]any
	label          string
	chartName      string
	projectID      string
	hasDocument    bool
	codeEnabled    bool
	focused        bool
	focusedAt      time.Time
	connectedAt    time.Time
	lastActivityAt time.Time
}

func (b *bridgeConn) drainPendingLocked() []chan map[string]any {
	if len(b.pending) == 0 {
		return nil
	}
	waiters := make([]chan map[string]any, 0, len(b.pending))
	for id, waiter := range b.pending {
		delete(b.pending, id)
		waiters = append(waiters, waiter)
	}
	return waiters
}

func (b *bridgeConn) snapshotLocked(activeID string) BridgeInstance {
	var focusedAt *time.Time
	if !b.focusedAt.IsZero() {
		ts := b.focusedAt.UTC()
		focusedAt = &ts
	}
	return BridgeInstance{
		InstanceID:     b.id,
		Label:          b.label,
		ChartName:      b.chartName,
		ProjectID:      b.projectID,
		HasDocument:    b.hasDocument,
		CodeEnabled:    b.codeEnabled,
		Focused:        b.focused,
		Active:         b.id == activeID,
		FocusedAt:      focusedAt,
		ConnectedAt:    b.connectedAt.UTC(),
		LastActivityAt: b.lastActivityAt.UTC(),
	}
}

// forwardError preserves machine-readable transport status and code across HTTP and MCP callers.
type forwardError struct {
	status  int
	code    string
	message string
}

func (e *forwardError) Error() string { return e.message }

// WorkbenchStore defines the SQLite persistence operations exposed to the
// embedded MCP workbench script tools. *store.Store implements this interface.
type WorkbenchStore interface {
	ListWorkbenchScripts(ctx context.Context, filter store.WorkbenchScriptFilter) ([]store.WorkbenchScript, error)
	GetWorkbenchScript(ctx context.Context, id string) (store.WorkbenchScript, error)
	UpsertWorkbenchScript(ctx context.Context, input store.WorkbenchScriptInput) (store.WorkbenchScript, bool, error)
	DeleteWorkbenchScript(ctx context.Context, id string) error
	GetPreferences(ctx context.Context) (json.RawMessage, error)
}

// Server multiplexes the loopback Code Cell routes and embedded MCP surface
// across one or more connected editor bridge windows.
type Server struct {
	mu                 sync.Mutex
	bridges            map[string]*bridgeConn
	activeInstanceID   string
	nextBridgeID       uint64
	nextID             uint64
	cellLoopback       bool
	dbPath             string
	allowedOrigins     map[string]bool
	apiPort            int
	aiPort             int
	mcpURL             string
	bridgePingInterval time.Duration
	bridgeReadTimeout  time.Duration
	requestTTL         time.Duration
	workbenchStore     WorkbenchStore
	broadcastSem       chan struct{}

	mcpMu           sync.Mutex
	mcpTools        map[string]MCPTool
	mcpToolOrder    []string
	mcpSessions     map[string]*mcpSession
	mcpInflight     map[uint64]*mcpInflightEntry
	nextMCPInflight uint64
	mcpSessionTTL   time.Duration
	mcpMaxSessions  int
	nowFunc         func() time.Time
}

// NewServer returns a Code Cell server wired with default Tauri origins and built-in MCP tools.
func NewServer(dbPath string) *Server {
	s := &Server{
		bridges:        make(map[string]*bridgeConn),
		dbPath:         dbPath,
		allowedOrigins: defaultAllowedOriginSet(),
		broadcastSem:   make(chan struct{}, broadcastMaxConcurrent),
		mcpTools:       make(map[string]MCPTool),
		mcpSessions:    make(map[string]*mcpSession),
		mcpInflight:    make(map[uint64]*mcpInflightEntry),
	}
	s.registerDefaultMCPTools()
	return s
}

func defaultAllowedOriginSet() map[string]bool {
	return map[string]bool{
		"http://tauri.localhost":  true,
		"https://tauri.localhost": true,
	}
}

func normalizeCellOrigin(raw string) (string, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", false
	}
	parsed, err := url.Parse(raw)
	if err != nil || parsed.User != nil || parsed.Host == "" {
		return "", false
	}
	if parsed.Path != "" && parsed.Path != "/" {
		return "", false
	}
	if parsed.RawQuery != "" || parsed.Fragment != "" {
		return "", false
	}
	scheme := strings.ToLower(parsed.Scheme)
	if scheme != "http" && scheme != "https" {
		return "", false
	}
	return scheme + "://" + strings.ToLower(parsed.Host), true
}

// SetAllowedOrigins configures extra browser origins (such as local Vite dev
// servers) in addition to the built-in Tauri origins.
func (s *Server) SetAllowedOrigins(origins ...string) {
	allowed := defaultAllowedOriginSet()
	for _, raw := range origins {
		if normalized, ok := normalizeCellOrigin(raw); ok {
			allowed[normalized] = true
		}
	}
	s.mu.Lock()
	s.allowedOrigins = allowed
	s.mu.Unlock()
}

// SetRuntimeEndpoints records the active sidecar ports and MCP URL reported by
// status endpoints and MCP resources.
func (s *Server) SetRuntimeEndpoints(apiPort, aiPort int, mcpURL string) {
	s.mu.Lock()
	s.apiPort = apiPort
	s.aiPort = aiPort
	s.mcpURL = strings.TrimSpace(mcpURL)
	s.mu.Unlock()
}

// SetWorkbenchStore attaches the SQLite store used by embedded MCP workbench
// script tools.
func (s *Server) SetWorkbenchStore(ws WorkbenchStore) {
	s.mu.Lock()
	s.workbenchStore = ws
	s.mu.Unlock()
}

func (s *Server) getWorkbenchStore() WorkbenchStore {
	s.mu.Lock()
	ws := s.workbenchStore
	s.mu.Unlock()
	return ws
}

// BroadcastEvent sends a server-initiated event frame asynchronously to every
// connected editor bridge socket with a bounded per-socket timeout, so slow or
// stalled WebSocket clients never block HTTP or MCP write handlers.
func (s *Server) BroadcastEvent(event string, payload map[string]any) {
	event = strings.TrimSpace(event)
	if event == "" {
		return
	}
	if payload == nil {
		payload = map[string]any{}
	}
	encoded, err := json.Marshal(map[string]any{
		"type":    "event",
		"event":   event,
		"payload": payload,
	})
	if err != nil {
		return
	}

	s.mu.Lock()
	sockets := make([]*ws.Conn, 0, len(s.bridges))
	for _, conn := range s.bridges {
		if conn != nil && conn.socket != nil {
			sockets = append(sockets, conn.socket)
		}
	}
	sem := s.broadcastSem
	if sem == nil {
		sem = make(chan struct{}, broadcastMaxConcurrent)
		s.broadcastSem = sem
	}
	s.mu.Unlock()

	if len(sockets) == 0 {
		return
	}
	for _, socket := range sockets {
		select {
		case sem <- struct{}{}:
			go func(target *ws.Conn) {
				defer func() { <-sem }()
				_ = target.WriteTextTimeout(encoded, broadcastWriteTimeout)
			}(socket)
		default:
			// Drop best-effort refresh notification when broadcast workers are saturated.
		}
	}
}

// RestrictCellsToListener records whether the service listener is loopback-only
// for callers that invoke Server.ServeHTTP directly.
func (s *Server) RestrictCellsToListener(addr net.Addr) bool {
	loopback := addrIsLoopback(addr)
	s.mu.Lock()
	s.cellLoopback = loopback
	s.mu.Unlock()
	return loopback
}

// HandlerForListener returns an http.Handler bound to one listener's loopback
// posture so the dedicated AI loopback listener stays active even if the main
// listener is exposed on a non-loopback interface.
func (s *Server) HandlerForListener(addr net.Addr) http.Handler {
	loopback := addrIsLoopback(addr)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.serveHTTP(w, r, loopback)
	})
}

func (s *Server) isCellLoopback() bool {
	s.mu.Lock()
	loopback := s.cellLoopback
	s.mu.Unlock()
	return loopback
}

func (s *Server) effectiveBridgePingInterval() time.Duration {
	s.mu.Lock()
	d := s.bridgePingInterval
	s.mu.Unlock()
	if d <= 0 {
		return defaultBridgePingInterval
	}
	return d
}

func (s *Server) effectiveBridgeReadTimeout() time.Duration {
	s.mu.Lock()
	d := s.bridgeReadTimeout
	s.mu.Unlock()
	if d <= 0 {
		return defaultBridgeReadTimeout
	}
	return d
}

func (s *Server) effectiveRequestTTL() time.Duration {
	s.mu.Lock()
	d := s.requestTTL
	s.mu.Unlock()
	if d <= 0 {
		return cellRequestTTL
	}
	return d
}

// ServeHTTP routes the Code Cell HTTP endpoints, editor bridge, and MCP route.
func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.serveHTTP(w, r, s.isCellLoopback())
}

func (s *Server) serveHTTP(w http.ResponseWriter, r *http.Request, listenerLoopback bool) {
	if !LoopbackHostAllowed(r.Host) {
		writeCellHTTPError(w, http.StatusForbidden, "host_denied",
			"Host header must target a loopback address", nil, nil)
		return
	}
	if s.handleCellCORS(w, r) {
		return
	}
	switch r.URL.Path {
	case "/api/cell/endpoint":
		s.handleEndpoint(w, r)
	case "/api/cell/bridge":
		s.handleBridge(w, r)
	case "/api/cell/status":
		s.handleCellStatus(w, r, listenerLoopback)
	case "/api/cell/instances":
		s.handleCellInstances(w, r, listenerLoopback)
	case "/api/cell/guide":
		s.handleCellGuide(w, r, listenerLoopback)
	case "/api/cell/run":
		s.handleCellRun(w, r, listenerLoopback)
	case "/api/cell/frame":
		s.handleCellFrame(w, r, listenerLoopback)
	case "/api/cell/frame-data":
		s.handleCellFrameData(w, r, listenerLoopback)
	case "/mcp":
		s.handleMCP(w, r, listenerLoopback)
	default:
		writeCellHTTPError(w, http.StatusNotFound, "not_found",
			"No such Code Cell route", nil, nil)
	}
}

// handleCellCORS supplies browser CORS headers for allowed origins and answers
// preflight requests with JSON errors when rejected.
func (s *Server) handleCellCORS(w http.ResponseWriter, r *http.Request) bool {
	origin := strings.TrimSpace(r.Header.Get("Origin"))
	if origin != "" {
		if !s.originAllowed(r) {
			if r.Method == http.MethodOptions {
				writeCellHTTPError(w, http.StatusForbidden, "origin_denied",
					"Origin is not allowed", nil, nil)
				return true
			}
			return false
		}
		w.Header().Set("Access-Control-Allow-Origin", origin)
		w.Header().Set("Vary", "Origin")
		w.Header().Set("Access-Control-Allow-Methods", "GET, HEAD, POST, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers",
			"Content-Type, Accept, Authorization, "+BridgeTokenHeader+", "+InstanceIDHeader+", "+mcpSessionHeader)
		w.Header().Set("Access-Control-Expose-Headers",
			mcpSessionHeader+", X-Redux-Frame-Seconds, X-Redux-Frame-Beat, X-Redux-Frame-Width, X-Redux-Frame-Height, X-Redux-Frame-Format, X-Redux-Chart-Fingerprint")
		w.Header().Set("Access-Control-Max-Age", "600")
	}
	if r.Method == http.MethodOptions {
		if origin == "" || !s.originAllowed(r) {
			writeCellHTTPError(w, http.StatusForbidden, "origin_denied",
				"Origin is not allowed", nil, nil)
			return true
		}
		w.WriteHeader(http.StatusNoContent)
		return true
	}
	return false
}

// LoopbackHostAllowed reports whether a Host header names a loopback address
// (localhost, 127.0.0.1, ::1, or [::1], optionally with a numeric port). This
// blocks DNS rebinding attempts against loopback listeners.
func LoopbackHostAllowed(raw string) bool {
	host := strings.TrimSpace(raw)
	if host == "" {
		return false
	}
	if strings.ContainsAny(host, " \t\r\n/@\\") {
		return false
	}
	if strings.EqualFold(host, "localhost") || host == "127.0.0.1" || host == "::1" || host == "[::1]" {
		return true
	}
	name, port, err := net.SplitHostPort(host)
	if err != nil || port == "" {
		return false
	}
	for _, r := range port {
		if r < '0' || r > '9' {
			return false
		}
	}
	portNum, err := strconv.Atoi(port)
	if err != nil || portNum < 1 || portNum > 65535 {
		return false
	}
	return strings.EqualFold(name, "localhost") || name == "127.0.0.1" || name == "::1"
}

// LoopbackRequest keeps local-only routes local even when rooms use a LAN listener.
func LoopbackRequest(r *http.Request) bool {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return false
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// OriginAllowed accepts native clients and the Tauri shell, but not web pages.
func OriginAllowed(r *http.Request) bool {
	origin := strings.TrimSpace(r.Header.Get("Origin"))
	if origin == "" {
		return true
	}
	normalized, ok := normalizeCellOrigin(origin)
	if !ok {
		return false
	}
	return normalized == "http://tauri.localhost" || normalized == "https://tauri.localhost"
}

func (s *Server) originAllowed(r *http.Request) bool {
	origin := strings.TrimSpace(r.Header.Get("Origin"))
	if origin == "" {
		return true
	}
	normalized, ok := normalizeCellOrigin(origin)
	if !ok {
		return false
	}
	s.mu.Lock()
	allowed := s.allowedOrigins[normalized]
	s.mu.Unlock()
	return allowed
}

func addrIsLoopback(addr net.Addr) bool {
	tcp, ok := addr.(*net.TCPAddr)
	return ok && tcp.IP.IsLoopback()
}

func (s *Server) checkCellAccess(w http.ResponseWriter, r *http.Request, listenerLoopback bool) bool {
	if !listenerLoopback || !LoopbackRequest(r) {
		writeCellHTTPError(w, http.StatusForbidden, "loopback_required",
			"Code Cell API is loopback-only; bind the service to 127.0.0.1", nil, nil)
		return false
	}
	if !s.originAllowed(r) {
		writeCellHTTPError(w, http.StatusForbidden, "origin_denied",
			"Origin is not allowed", nil, nil)
		return false
	}
	return true
}

func cellHTTPStatus(code string) int {
	switch code {
	case "disabled", "loopback_required", "origin_denied", "host_denied":
		return http.StatusForbidden
	case "invalid_request":
		return http.StatusBadRequest
	case "stale_read", "busy", "cancelled":
		return http.StatusConflict
	case "too_large":
		return http.StatusRequestEntityTooLarge
	case "unavailable", "runtime":
		return http.StatusServiceUnavailable
	case "not_found", "unknown_instance":
		return http.StatusNotFound
	case "method_not_allowed":
		return http.StatusMethodNotAllowed
	case "unauthorized":
		return http.StatusUnauthorized
	case "timeout":
		return http.StatusGatewayTimeout
	case "failed", "internal_error":
		return http.StatusInternalServerError
	default:
		return http.StatusInternalServerError
	}
}

func writeCellHTTPError(w http.ResponseWriter, status int, code, message string, details, revisions any) {
	errorRecord := map[string]any{"code": code, "message": message}
	if details != nil {
		errorRecord["details"] = details
	}
	payload := map[string]any{"ok": false, "error": errorRecord}
	if revisions != nil {
		payload["revisions"] = revisions
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeForwardError(w http.ResponseWriter, err error) {
	var fe *forwardError
	if errors.As(err, &fe) {
		writeCellHTTPError(w, fe.status, fe.code, fe.message, nil, nil)
		return
	}
	writeCellHTTPError(w, http.StatusServiceUnavailable, "unavailable", err.Error(), nil, nil)
}

func writeCellJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func (s *Server) handleEndpoint(w http.ResponseWriter, r *http.Request) {
	if !LoopbackRequest(r) {
		writeCellHTTPError(w, http.StatusForbidden, "loopback_required",
			"Code Cell endpoint is only available on loopback", nil, nil)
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
	path, err := EnsureEndpoint(s.dbPath)
	if err != nil {
		writeCellHTTPError(w, http.StatusServiceUnavailable, "codecell_endpoint_unavailable",
			"The Code Cell bridge credential is unavailable", nil, nil)
		return
	}
	writeCellJSON(w, http.StatusOK, map[string]any{"path": path, "bridge": BridgePath})
}

func (s *Server) statusPayload() map[string]any {
	s.mu.Lock()
	apiPort := s.apiPort
	aiPort := s.aiPort
	mcpURL := s.mcpURL
	activeID := s.activeInstanceID
	instances := s.snapshotInstancesLocked()
	s.mu.Unlock()
	return map[string]any{
		"ok":               true,
		"version":          Version,
		"apiPort":          apiPort,
		"aiPort":           aiPort,
		"mcpUrl":           mcpURL,
		"connected":        len(instances) > 0,
		"instanceCount":    len(instances),
		"activeInstanceId": activeID,
		"instances":        instances,
	}
}

func (s *Server) instancesPayload() map[string]any {
	s.mu.Lock()
	activeID := s.activeInstanceID
	instances := s.snapshotInstancesLocked()
	s.mu.Unlock()
	return map[string]any{
		"ok":               true,
		"activeInstanceId": activeID,
		"instances":        instances,
	}
}

func (s *Server) snapshotInstancesLocked() []BridgeInstance {
	list := make([]BridgeInstance, 0, len(s.bridges))
	for _, conn := range s.bridges {
		list = append(list, conn.snapshotLocked(s.activeInstanceID))
	}
	sort.Slice(list, func(i, j int) bool {
		if list[i].Active != list[j].Active {
			return list[i].Active
		}
		if !list[i].ConnectedAt.Equal(list[j].ConnectedAt) {
			return list[i].ConnectedAt.Before(list[j].ConnectedAt)
		}
		return list[i].InstanceID < list[j].InstanceID
	})
	return list
}

func (s *Server) handleCellStatus(w http.ResponseWriter, r *http.Request, listenerLoopback bool) {
	if !s.checkCellAccess(w, r, listenerLoopback) {
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		writeCellHTTPError(w, http.StatusMethodNotAllowed, "method_not_allowed",
			"Method "+r.Method+" is not allowed", nil, nil)
		return
	}
	if r.Method == http.MethodHead {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusOK)
		return
	}
	writeCellJSON(w, http.StatusOK, s.statusPayload())
}

func (s *Server) handleCellInstances(w http.ResponseWriter, r *http.Request, listenerLoopback bool) {
	if !s.checkCellAccess(w, r, listenerLoopback) {
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		writeCellHTTPError(w, http.StatusMethodNotAllowed, "method_not_allowed",
			"Method "+r.Method+" is not allowed", nil, nil)
		return
	}
	if r.Method == http.MethodHead {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusOK)
		return
	}
	writeCellJSON(w, http.StatusOK, s.instancesPayload())
}

func (s *Server) fetchGuide(ctx context.Context, instanceID string) (string, error) {
	response, err := s.forward(ctx, instanceID, map[string]any{"method": "cell.guide"})
	if err != nil {
		return "", err
	}
	value, _ := response["value"].(map[string]any)
	text, _ := value["text"].(string)
	ok, _ := response["ok"].(bool)
	if !ok || strings.TrimSpace(text) == "" {
		return "", &forwardError{
			status:  http.StatusServiceUnavailable,
			code:    "unavailable",
			message: "The editor did not provide the Code Cell guide",
		}
	}
	return text, nil
}

// ParseGuideSections extracts all top-level `##` sections from a Markdown guide,
// ignoring headings inside fenced code blocks.
func ParseGuideSections(markdown string) []GuideSection {
	normalized := strings.ReplaceAll(markdown, "\r\n", "\n")
	lines := strings.Split(normalized, "\n")

	type headingStart struct {
		slug  string
		title string
		line  int
	}

	var starts []headingStart
	slugCounts := make(map[string]int)
	var fenceChar byte
	var fenceLen int

	for idx, line := range lines {
		trimmed := strings.TrimLeft(line, " \t")
		if fenceLen > 0 {
			if isClosingFence(trimmed, fenceChar, fenceLen) {
				fenceLen = 0
				fenceChar = 0
			}
			continue
		}
		if ch, n := openingFence(trimmed); n > 0 {
			fenceChar = ch
			fenceLen = n
			continue
		}
		if strings.HasPrefix(line, "## ") {
			title := strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(line[3:]), "#"))
			title = strings.TrimSpace(title)
			if title == "" {
				continue
			}
			base := slugifyHeading(title)
			slugCounts[base]++
			slug := base
			if slugCounts[base] > 1 {
				slug = fmt.Sprintf("%s-%d", base, slugCounts[base])
			}
			starts = append(starts, headingStart{slug: slug, title: title, line: idx})
		}
	}

	sections := make([]GuideSection, 0, len(starts))
	for i, start := range starts {
		end := len(lines)
		if i+1 < len(starts) {
			end = starts[i+1].line
		}
		chunk := strings.TrimRight(strings.Join(lines[start.line:end], "\n"), "\n") + "\n"
		sections = append(sections, GuideSection{
			Slug:    start.slug,
			Title:   start.title,
			Content: chunk,
		})
	}
	return sections
}

func openingFence(trimmed string) (byte, int) {
	if len(trimmed) < 3 {
		return 0, 0
	}
	ch := trimmed[0]
	if ch != '`' && ch != '~' {
		return 0, 0
	}
	count := 0
	for count < len(trimmed) && trimmed[count] == ch {
		count++
	}
	if count < 3 {
		return 0, 0
	}
	return ch, count
}

func isClosingFence(trimmed string, ch byte, minLen int) bool {
	count := 0
	for count < len(trimmed) && trimmed[count] == ch {
		count++
	}
	if count < minLen {
		return false
	}
	return strings.TrimSpace(trimmed[count:]) == ""
}

func slugifyHeading(title string) string {
	var builder strings.Builder
	lastDash := false
	for _, r := range strings.ToLower(strings.TrimSpace(title)) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			builder.WriteRune(r)
			lastDash = false
		} else if !lastDash && builder.Len() > 0 {
			builder.WriteByte('-')
			lastDash = true
		}
	}
	slug := strings.Trim(builder.String(), "-")
	if slug == "" {
		return "section"
	}
	return slug
}

func findGuideSection(sections []GuideSection, query string) (GuideSection, bool) {
	want := strings.ToLower(strings.TrimSpace(query))
	wantSlug := slugifyHeading(want)
	for _, section := range sections {
		if strings.ToLower(section.Slug) == want || section.Slug == wantSlug {
			return section, true
		}
	}
	return GuideSection{}, false
}

func formatGuideIndexMarkdown(sections []GuideSection) string {
	var builder strings.Builder
	builder.WriteString("# Code Cell Guide Sections\n\n")
	for _, section := range sections {
		fmt.Fprintf(&builder, "- `%s`: %s\n", section.Slug, section.Title)
	}
	return builder.String()
}

func (s *Server) handleCellGuide(w http.ResponseWriter, r *http.Request, listenerLoopback bool) {
	if !s.checkCellAccess(w, r, listenerLoopback) {
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		writeCellHTTPError(w, http.StatusMethodNotAllowed, "method_not_allowed",
			"Method "+r.Method+" is not allowed", nil, nil)
		return
	}
	instanceID, _ := resolveRequestInstanceID(r, nil)
	text, err := s.fetchGuide(r.Context(), instanceID)
	if err != nil {
		writeForwardError(w, err)
		return
	}

	sectionParam := strings.TrimSpace(r.URL.Query().Get("section"))
	if sectionParam == "" {
		w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		if r.Method == http.MethodHead {
			w.WriteHeader(http.StatusOK)
			return
		}
		_, _ = io.WriteString(w, text)
		return
	}

	sections := ParseGuideSections(text)
	if strings.EqualFold(sectionParam, "index") || strings.EqualFold(sectionParam, "toc") {
		if strings.Contains(strings.ToLower(r.Header.Get("Accept")), "application/json") {
			if r.Method == http.MethodHead {
				w.Header().Set("Content-Type", "application/json; charset=utf-8")
				w.Header().Set("Cache-Control", "no-store")
				w.WriteHeader(http.StatusOK)
				return
			}
			writeCellJSON(w, http.StatusOK, map[string]any{"ok": true, "sections": sections})
			return
		}
		w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		if r.Method == http.MethodHead {
			w.WriteHeader(http.StatusOK)
			return
		}
		_, _ = io.WriteString(w, formatGuideIndexMarkdown(sections))
		return
	}

	section, found := findGuideSection(sections, sectionParam)
	if !found {
		writeCellHTTPError(w, http.StatusNotFound, "not_found",
			fmt.Sprintf("Unknown guide section %q", sectionParam),
			map[string]any{"sections": sections}, nil)
		return
	}
	w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	if r.Method == http.MethodHead {
		w.WriteHeader(http.StatusOK)
		return
	}
	_, _ = io.WriteString(w, section.Content)
}

func resolveRequestInstanceID(r *http.Request, params map[string]any) (string, error) {
	instanceID := ""
	if r != nil {
		instanceID = strings.TrimSpace(r.URL.Query().Get("instanceId"))
		if instanceID == "" {
			instanceID = strings.TrimSpace(r.Header.Get(InstanceIDHeader))
		}
	}
	if params != nil {
		if raw, exists := params["instanceId"]; exists {
			delete(params, "instanceId")
			if raw != nil {
				bodyID, ok := raw.(string)
				if !ok {
					return "", errors.New("instanceId must be a string")
				}
				if instanceID == "" {
					instanceID = strings.TrimSpace(bodyID)
				}
			}
		}
	}
	return instanceID, nil
}

// acceptsJSONContentType reports whether an optional Content-Type header is
// omitted or parses to application/json.
func acceptsJSONContentType(raw string) bool {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return true
	}
	mediaType, _, err := mime.ParseMediaType(trimmed)
	return err == nil && mediaType == "application/json"
}

func (s *Server) handleCellRun(w http.ResponseWriter, r *http.Request, listenerLoopback bool) {
	if !s.checkCellAccess(w, r, listenerLoopback) {
		return
	}
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", http.MethodPost)
		writeCellHTTPError(w, http.StatusMethodNotAllowed, "method_not_allowed",
			"Method "+r.Method+" is not allowed", nil, nil)
		return
	}
	if !acceptsJSONContentType(r.Header.Get("Content-Type")) {
		writeCellHTTPError(w, http.StatusUnsupportedMediaType, "invalid_request",
			"Code Cell requests require JSON", nil, nil)
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, cellMaxBody+1))
	if err != nil {
		writeCellHTTPError(w, http.StatusBadRequest, "invalid_request",
			"Code Cell request could not be read", nil, nil)
		return
	}
	if len(body) > cellMaxBody {
		writeCellHTTPError(w, http.StatusRequestEntityTooLarge, "too_large",
			"Code Cell request is too large", nil, nil)
		return
	}
	var params map[string]any
	if err := json.Unmarshal(body, &params); err != nil || params == nil {
		writeCellHTTPError(w, http.StatusBadRequest, "invalid_request",
			"Code Cell request must be a JSON object", nil, nil)
		return
	}
	instanceID, err := resolveRequestInstanceID(r, params)
	if err != nil {
		writeCellHTTPError(w, http.StatusBadRequest, "invalid_request", err.Error(), nil, nil)
		return
	}
	response, err := s.forward(r.Context(), instanceID, map[string]any{"method": "cell.run", "params": params})
	if err != nil {
		writeForwardError(w, err)
		return
	}
	if ok, _ := response["ok"].(bool); !ok {
		code := "failed"
		message := "The editor rejected the Code Cell"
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
		writeCellHTTPError(w, cellHTTPStatus(code), code, message, details, response["revisions"])
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(response["value"])
}

// handleCellFrame renders one chart frame and returns the encoded image.
// The editor owns sampling and encoding; this route only validates the request,
// forwards it over the authenticated bridge, and streams the decoded bytes.
func (s *Server) handleCellFrame(w http.ResponseWriter, r *http.Request, listenerLoopback bool) {
	if !s.checkCellAccess(w, r, listenerLoopback) {
		return
	}
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", http.MethodPost)
		writeCellHTTPError(w, http.StatusMethodNotAllowed, "method_not_allowed",
			"Method "+r.Method+" is not allowed", nil, nil)
		return
	}
	if !acceptsJSONContentType(r.Header.Get("Content-Type")) {
		writeCellHTTPError(w, http.StatusUnsupportedMediaType, "invalid_request",
			"Code Cell frame requests require JSON", nil, nil)
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, cellMaxBody+1))
	if err != nil {
		writeCellHTTPError(w, http.StatusBadRequest, "invalid_request",
			"Code Cell frame request could not be read", nil, nil)
		return
	}
	if len(body) > cellMaxBody {
		writeCellHTTPError(w, http.StatusRequestEntityTooLarge, "too_large",
			"Code Cell frame request is too large", nil, nil)
		return
	}
	var params map[string]any
	if err := json.Unmarshal(body, &params); err != nil || params == nil {
		writeCellHTTPError(w, http.StatusBadRequest, "invalid_request",
			"Code Cell frame request must be a JSON object", nil, nil)
		return
	}
	instanceID, err := resolveRequestInstanceID(r, params)
	if err != nil {
		writeCellHTTPError(w, http.StatusBadRequest, "invalid_request", err.Error(), nil, nil)
		return
	}
	response, err := s.forward(r.Context(), instanceID, map[string]any{"method": "cell.frame", "params": params})
	if err != nil {
		writeForwardError(w, err)
		return
	}
	if ok, _ := response["ok"].(bool); !ok {
		code := "failed"
		message := "The editor rejected the frame request"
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
		writeCellHTTPError(w, cellHTTPStatus(code), code, message, details, response["revisions"])
		return
	}
	value, _ := response["value"].(map[string]any)
	if value == nil {
		writeCellHTTPError(w, http.StatusBadGateway, "runtime",
			"The editor returned an invalid frame response", nil, nil)
		return
	}
	if strings.Contains(strings.ToLower(r.Header.Get("Accept")), "application/json") {
		writeCellJSON(w, http.StatusOK, map[string]any{"ok": true, "value": value})
		return
	}
	data, mimeType, err := decodeFrameImage(value)
	if err != nil {
		writeCellHTTPError(w, http.StatusBadGateway, "runtime", err.Error(), nil, nil)
		return
	}
	w.Header().Set("Content-Type", mimeType)
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Disposition",
		fmt.Sprintf("inline; filename=%q", frameFilename(value)))
	writeFrameMetadata(w, value)
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}

// handleCellFrameData samples structured chart frame data over the authenticated
// editor bridge and returns the JSON payload with unified error envelopes.
func (s *Server) handleCellFrameData(w http.ResponseWriter, r *http.Request, listenerLoopback bool) {
	if !s.checkCellAccess(w, r, listenerLoopback) {
		return
	}
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", http.MethodPost)
		writeCellHTTPError(w, http.StatusMethodNotAllowed, "method_not_allowed",
			"Method "+r.Method+" is not allowed", nil, nil)
		return
	}
	if !acceptsJSONContentType(r.Header.Get("Content-Type")) {
		writeCellHTTPError(w, http.StatusUnsupportedMediaType, "invalid_request",
			"Code Cell frame-data requests require JSON", nil, nil)
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, cellMaxBody+1))
	if err != nil {
		writeCellHTTPError(w, http.StatusBadRequest, "invalid_request",
			"Code Cell frame-data request could not be read", nil, nil)
		return
	}
	if len(body) > cellMaxBody {
		writeCellHTTPError(w, http.StatusRequestEntityTooLarge, "too_large",
			"Code Cell frame-data request is too large", nil, nil)
		return
	}
	var params map[string]any
	if err := json.Unmarshal(body, &params); err != nil || params == nil {
		writeCellHTTPError(w, http.StatusBadRequest, "invalid_request",
			"Code Cell frame-data request must be a JSON object", nil, nil)
		return
	}
	instanceID, err := resolveRequestInstanceID(r, params)
	if err != nil {
		writeCellHTTPError(w, http.StatusBadRequest, "invalid_request", err.Error(), nil, nil)
		return
	}
	response, err := s.forward(r.Context(), instanceID, map[string]any{"method": "cell.frameData", "params": params})
	if err != nil {
		writeForwardError(w, err)
		return
	}
	if ok, _ := response["ok"].(bool); !ok {
		code := "failed"
		message := "The editor rejected the frame-data request"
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
		writeCellHTTPError(w, cellHTTPStatus(code), code, message, details, response["revisions"])
		return
	}
	value, _ := response["value"].(map[string]any)
	if value == nil {
		writeCellHTTPError(w, http.StatusBadGateway, "runtime",
			"The editor returned an invalid frame-data response", nil, nil)
		return
	}
	payload := map[string]any{"ok": true, "value": value}
	if revisions := response["revisions"]; revisions != nil {
		payload["revisions"] = revisions
	}
	writeCellJSON(w, http.StatusOK, payload)
}

func decodeFrameImage(value map[string]any) ([]byte, string, error) {
	dataURL, _ := value["dataUrl"].(string)
	comma := strings.IndexByte(dataURL, ',')
	if comma < 0 || !strings.HasPrefix(dataURL, "data:image/") {
		return nil, "", errors.New("The editor returned an invalid frame image")
	}
	data, err := base64.StdEncoding.DecodeString(dataURL[comma+1:])
	if err != nil {
		return nil, "", errors.New("The editor returned an unreadable frame image")
	}
	mimeType := "image/png"
	switch format, _ := value["format"].(string); format {
	case "jpeg":
		mimeType = "image/jpeg"
	case "webp":
		mimeType = "image/webp"
	case "png":
		mimeType = "image/png"
	default:
		switch declared, _ := value["mimeType"].(string); declared {
		case "image/jpeg", "image/webp", "image/png":
			mimeType = declared
		default:
			switch {
			case strings.HasPrefix(dataURL, "data:image/jpeg;"):
				mimeType = "image/jpeg"
			case strings.HasPrefix(dataURL, "data:image/webp;"):
				mimeType = "image/webp"
			}
		}
	}
	return data, mimeType, nil
}

// writeFrameMetadata copies the resolved frame identity into response headers.
func writeFrameMetadata(w http.ResponseWriter, value map[string]any) {
	for header, key := range map[string]string{
		"X-Redux-Frame-Seconds": "seconds",
		"X-Redux-Frame-Beat":    "beatValue",
		"X-Redux-Frame-Width":   "width",
		"X-Redux-Frame-Height":  "height",
	} {
		if number, ok := value[key].(float64); ok {
			w.Header().Set(header, strconv.FormatFloat(number, 'f', -1, 64))
		}
	}
	if format, ok := value["format"].(string); ok {
		w.Header().Set("X-Redux-Frame-Format", format)
	}
	if fingerprint, ok := value["chartFingerprint"].(string); ok {
		w.Header().Set("X-Redux-Chart-Fingerprint", fingerprint)
	}
}

// frameFilename names the image from the validated format, falling back to PNG.
func frameFilename(value map[string]any) string {
	format, _ := value["format"].(string)
	switch format {
	case "jpeg":
		return "frame.jpg"
	case "webp":
		return "frame.webp"
	default:
		return "frame.png"
	}
}

// bridgeTokenValid verifies the per-process bridge credential from HTTP headers
// or the Sec-WebSocket-Protocol handshake. URL query tokens are rejected.
func (s *Server) bridgeTokenValid(r *http.Request) bool {
	expected, err := bridgeToken()
	if err != nil || expected == "" {
		return false
	}
	if r.URL != nil && r.URL.Query().Has("token") {
		return false
	}
	supplied := strings.TrimSpace(r.Header.Get(BridgeTokenHeader))
	if supplied == "" {
		const bearer = "Bearer "
		if authorization := strings.TrimSpace(r.Header.Get("Authorization")); len(authorization) > len(bearer) &&
			strings.EqualFold(authorization[:len(bearer)], bearer) {
			supplied = strings.TrimSpace(authorization[len(bearer):])
		}
	}
	if supplied == "" {
		for _, header := range r.Header.Values("Sec-WebSocket-Protocol") {
			for _, candidate := range strings.Split(header, ",") {
				trimmed := strings.TrimSpace(candidate)
				if strings.HasPrefix(trimmed, BridgeAuthProtocolPrefix) {
					supplied = strings.TrimPrefix(trimmed, BridgeAuthProtocolPrefix)
					break
				}
			}
			if supplied != "" {
				break
			}
		}
	}
	return subtle.ConstantTimeCompare([]byte(supplied), []byte(expected)) == 1
}

func (s *Server) handleBridge(w http.ResponseWriter, r *http.Request) {
	if !LoopbackRequest(r) {
		writeCellHTTPError(w, http.StatusForbidden, "loopback_required",
			"Code Cell bridge is only available on loopback", nil, nil)
		return
	}
	if !s.originAllowed(r) {
		writeCellHTTPError(w, http.StatusForbidden, "origin_denied",
			"Origin is not allowed", nil, nil)
		return
	}
	if !s.bridgeTokenValid(r) {
		writeCellHTTPError(w, http.StatusUnauthorized, "unauthorized",
			"Valid bridge credential is required", nil, nil)
		return
	}
	if r.Header.Get("Sec-WebSocket-Key") == "" || r.Header.Get("Sec-WebSocket-Version") != "13" {
		writeCellHTTPError(w, http.StatusUpgradeRequired, "invalid_request",
			"WebSocket upgrade required", nil, nil)
		return
	}
	socket, err := ws.Upgrade(w, r)
	if err != nil {
		return
	}
	socket.SetReadTimeout(s.effectiveBridgeReadTimeout())

	now := time.Now().UTC()
	instanceID := strings.TrimSpace(r.URL.Query().Get("instanceId"))

	s.mu.Lock()
	if instanceID == "" {
		s.nextBridgeID++
		instanceID = fmt.Sprintf("bridge-%d", s.nextBridgeID)
	}
	conn := &bridgeConn{
		id:             instanceID,
		socket:         socket,
		pending:        make(map[string]chan map[string]any),
		connectedAt:    now,
		lastActivityAt: now,
	}
	previous := s.bridges[instanceID]
	s.bridges[instanceID] = conn
	if s.activeInstanceID == "" || s.bridges[s.activeInstanceID] == nil {
		s.activeInstanceID = instanceID
	}
	var previousWaiters []chan map[string]any
	if previous != nil {
		previousWaiters = previous.drainPendingLocked()
	}
	s.mu.Unlock()

	if previous != nil {
		previous.socket.Close()
		failWaiters(previousWaiters)
	}

	stopPing := make(chan struct{})
	pingInterval := s.effectiveBridgePingInterval()
	go func() {
		ticker := time.NewTicker(pingInterval)
		defer ticker.Stop()
		for {
			select {
			case <-stopPing:
				return
			case <-ticker.C:
				if err := socket.WritePing([]byte("redux-ping")); err != nil {
					socket.Close()
					return
				}
			}
		}
	}()

	defer func() {
		close(stopPing)
		s.mu.Lock()
		waiters := conn.drainPendingLocked()
		if s.bridges[instanceID] == conn {
			delete(s.bridges, instanceID)
			if s.activeInstanceID == instanceID {
				s.selectFallbackActiveLocked()
			}
		}
		s.mu.Unlock()
		failWaiters(waiters)
		socket.Close()
	}()

	for {
		payload, err := socket.ReadMessage()
		if err != nil {
			return
		}
		var message map[string]any
		if err := json.Unmarshal(payload, &message); err != nil {
			continue
		}
		msgType := stringField(message, "type")
		switch msgType {
		case "hello", "focus", "state":
			s.mu.Lock()
			if s.bridges[instanceID] == conn {
				s.applyControlFrameLocked(conn, message, time.Now().UTC())
			}
			s.mu.Unlock()
		case "response":
			id := stringField(message, "id")
			s.mu.Lock()
			conn.lastActivityAt = time.Now().UTC()
			waiter := conn.pending[id]
			delete(conn.pending, id)
			s.mu.Unlock()
			if waiter != nil {
				select {
				case waiter <- message:
				default:
				}
			}
		}
	}
}

func (s *Server) applyControlFrameLocked(conn *bridgeConn, message map[string]any, now time.Time) {
	conn.lastActivityAt = now
	if value, exists := message["label"]; exists {
		if str, ok := value.(string); ok {
			conn.label = strings.TrimSpace(str)
		} else if value == nil {
			conn.label = ""
		}
	}
	if value, exists := message["chartName"]; exists {
		if str, ok := value.(string); ok {
			conn.chartName = strings.TrimSpace(str)
		} else if value == nil {
			conn.chartName = ""
		}
	}
	if value, exists := message["projectId"]; exists {
		if str, ok := value.(string); ok {
			conn.projectID = strings.TrimSpace(str)
		} else if value == nil {
			conn.projectID = ""
		}
	}
	if value, ok := message["hasDocument"].(bool); ok {
		conn.hasDocument = value
	}
	if value, ok := message["codeEnabled"].(bool); ok {
		conn.codeEnabled = value
	}
	if focused, ok := message["focused"].(bool); ok {
		conn.focused = focused
		if focused {
			conn.focusedAt = now
			s.activeInstanceID = conn.id
		} else if s.activeInstanceID == conn.id {
			var best *bridgeConn
			for _, other := range s.bridges {
				if other == conn || !other.focused {
					continue
				}
				if best == nil || bridgePreferredOver(other, best) {
					best = other
				}
			}
			if best != nil {
				s.activeInstanceID = best.id
			}
		}
	}
}

func (s *Server) selectFallbackActiveLocked() {
	var best *bridgeConn
	for _, candidate := range s.bridges {
		if best == nil || bridgePreferredOver(candidate, best) {
			best = candidate
		}
	}
	if best == nil {
		s.activeInstanceID = ""
		return
	}
	s.activeInstanceID = best.id
}

func bridgePreferredOver(a, b *bridgeConn) bool {
	if a.focused != b.focused {
		return a.focused
	}
	if !a.focusedAt.Equal(b.focusedAt) {
		return a.focusedAt.After(b.focusedAt)
	}
	if !a.connectedAt.Equal(b.connectedAt) {
		return a.connectedAt.After(b.connectedAt)
	}
	return a.id < b.id
}

func failWaiters(waiters []chan map[string]any) {
	for _, waiter := range waiters {
		select {
		case waiter <- nil:
		default:
		}
	}
}

func stringField(message map[string]any, key string) string {
	value, _ := message[key].(string)
	return value
}

func (s *Server) resolveBridgeLocked(instanceID string) (*bridgeConn, error) {
	if instanceID != "" {
		conn := s.bridges[instanceID]
		if conn == nil {
			return nil, &forwardError{
				status:  http.StatusNotFound,
				code:    "unknown_instance",
				message: fmt.Sprintf("editor instance %q is not connected", instanceID),
			}
		}
		return conn, nil
	}
	if s.activeInstanceID != "" {
		if conn := s.bridges[s.activeInstanceID]; conn != nil {
			return conn, nil
		}
	}
	s.selectFallbackActiveLocked()
	if s.activeInstanceID != "" {
		if conn := s.bridges[s.activeInstanceID]; conn != nil {
			return conn, nil
		}
	}
	return nil, &forwardError{
		status:  http.StatusServiceUnavailable,
		code:    "unavailable",
		message: "no editor is connected; open a chart and enable Code Cells in Settings",
	}
}

func cancelForwardError(err error) *forwardError {
	if errors.Is(err, context.DeadlineExceeded) {
		return &forwardError{
			status:  http.StatusGatewayTimeout,
			code:    "timeout",
			message: "Code Cell request timed out",
		}
	}
	return &forwardError{
		status:  http.StatusConflict,
		code:    "cancelled",
		message: "Code Cell request was cancelled",
	}
}

func (s *Server) sendCancel(conn *bridgeConn, id string) {
	payload, err := json.Marshal(map[string]any{"type": "cancel", "id": id})
	if err != nil {
		return
	}
	_ = conn.socket.WriteText(payload)
}

func (s *Server) forward(ctx context.Context, instanceID string, request map[string]any) (map[string]any, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return nil, cancelForwardError(err)
	}
	s.mu.Lock()
	conn, err := s.resolveBridgeLocked(instanceID)
	if err != nil {
		s.mu.Unlock()
		return nil, err
	}
	s.nextID++
	id := strconv.FormatUint(s.nextID, 10)
	waiter := make(chan map[string]any, 1)
	conn.pending[id] = waiter
	s.mu.Unlock()

	payload, err := json.Marshal(map[string]any{"type": "request", "id": id, "request": request})
	if err != nil {
		s.removePending(conn, id)
		return nil, &forwardError{
			status:  http.StatusInternalServerError,
			code:    "internal_error",
			message: err.Error(),
		}
	}
	if err := conn.socket.WriteText(payload); err != nil {
		s.removePending(conn, id)
		return nil, &forwardError{
			status:  http.StatusServiceUnavailable,
			code:    "unavailable",
			message: "Code Cell editor bridge is unavailable",
		}
	}

	ttl := s.effectiveRequestTTL()
	timer := time.NewTimer(ttl)
	defer timer.Stop()

	select {
	case message := <-waiter:
		if message == nil {
			return nil, &forwardError{
				status:  http.StatusServiceUnavailable,
				code:    "unavailable",
				message: "Code Cell editor bridge closed",
			}
		}
		response, _ := message["response"].(map[string]any)
		if response == nil {
			return nil, &forwardError{
				status:  http.StatusBadGateway,
				code:    "runtime",
				message: "editor returned an invalid Code Cell response",
			}
		}
		return response, nil
	case <-ctx.Done():
		s.removePending(conn, id)
		s.sendCancel(conn, id)
		return nil, cancelForwardError(ctx.Err())
	case <-timer.C:
		s.removePending(conn, id)
		s.sendCancel(conn, id)
		return nil, &forwardError{
			status:  http.StatusGatewayTimeout,
			code:    "timeout",
			message: fmt.Sprintf("editor did not answer within %s", ttl),
		}
	}
}

func (s *Server) removePending(conn *bridgeConn, id string) {
	s.mu.Lock()
	delete(conn.pending, id)
	s.mu.Unlock()
}

// CloseAll closes every connected editor bridge, cancels in-flight MCP calls,
// and releases all pending requests.
func (s *Server) CloseAll() {
	s.mu.Lock()
	bridges := s.bridges
	s.bridges = make(map[string]*bridgeConn)
	s.activeInstanceID = ""
	var waiters []chan map[string]any
	for _, conn := range bridges {
		waiters = append(waiters, conn.drainPendingLocked()...)
	}
	s.mu.Unlock()

	s.cancelAllMCPInflight()

	for _, conn := range bridges {
		conn.socket.Close()
	}
	failWaiters(waiters)
}
