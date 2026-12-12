// Comprehensive Code Cell HTTP transport, multi-window bridge pool, heartbeat,
// cancellation propagation, guide sectioning, and security contract tests.
package codecell

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

const testGuideMarkdown = `# RPE Redux code-cell guide

Intro text.

## Before you start

Open a chart first.

` + "```markdown\n## Fake Heading Inside Code Block\n```" + `

## HTTP access

Use GET /api/cell/guide and POST /api/cell/run.

## Result envelope

Returns structured JSON.
`

const testPNGBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="

type testBridgeClient struct {
	conn             net.Conn
	reader           *bufio.Reader
	writeMu          sync.Mutex
	handshakeHeaders string
	autoPong         bool
	pings            chan []byte
}

func dialBridgeRaw(serverURL, pathAndQuery string, extraHeaders map[string]string) (int, string, string, net.Conn, *bufio.Reader, error) {
	addr := strings.TrimPrefix(serverURL, "http://")
	conn, err := net.DialTimeout("tcp", addr, 2*time.Second)
	if err != nil {
		return 0, "", "", nil, nil, err
	}
	var req strings.Builder
	fmt.Fprintf(&req, "GET %s HTTP/1.1\r\n", pathAndQuery)
	host := addr
	if h, ok := extraHeaders["Host"]; ok {
		host = h
	}
	fmt.Fprintf(&req, "Host: %s\r\n", host)
	req.WriteString("Upgrade: websocket\r\n")
	req.WriteString("Connection: Upgrade\r\n")
	req.WriteString("Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n")
	req.WriteString("Sec-WebSocket-Version: 13\r\n")
	for k, v := range extraHeaders {
		if strings.EqualFold(k, "Host") {
			continue
		}
		fmt.Fprintf(&req, "%s: %s\r\n", k, v)
	}
	req.WriteString("\r\n")
	if _, err := io.WriteString(conn, req.String()); err != nil {
		_ = conn.Close()
		return 0, "", "", nil, nil, err
	}
	reader := bufio.NewReader(conn)
	statusLine, err := reader.ReadString('\n')
	if err != nil {
		_ = conn.Close()
		return 0, "", "", nil, nil, err
	}
	var statusCode int
	_, _ = fmt.Sscanf(statusLine, "HTTP/1.1 %d", &statusCode)
	var headerBuf strings.Builder
	headerBuf.WriteString(statusLine)
	contentLen := 0
	for {
		line, err := reader.ReadString('\n')
		if err != nil {
			_ = conn.Close()
			return 0, "", "", nil, nil, err
		}
		headerBuf.WriteString(line)
		if strings.HasPrefix(strings.ToLower(line), "content-length:") {
			_, _ = fmt.Sscanf(strings.TrimSpace(line[len("content-length:"):]), "%d", &contentLen)
		}
		if line == "\r\n" {
			break
		}
	}
	if statusCode != http.StatusSwitchingProtocols {
		body := ""
		if contentLen > 0 {
			buf := make([]byte, contentLen)
			_, _ = io.ReadFull(reader, buf)
			body = string(buf)
		}
		_ = conn.Close()
		return statusCode, headerBuf.String(), body, nil, nil, nil
	}
	return statusCode, headerBuf.String(), "", conn, reader, nil
}

func dialBridge(t *testing.T, serverURL, instanceID string, autoPong bool) *testBridgeClient {
	t.Helper()
	token, err := bridgeToken()
	if err != nil {
		t.Fatal(err)
	}
	target := BridgePath
	if instanceID != "" {
		target += "?instanceId=" + instanceID
	}
	status, headers, body, conn, reader, err := dialBridgeRaw(serverURL, target, map[string]string{
		"Sec-WebSocket-Protocol": "redux-bridge.v1, redux-auth." + token,
	})
	if err != nil {
		t.Fatalf("dial bridge: %v", err)
	}
	if status != http.StatusSwitchingProtocols {
		t.Fatalf("bridge upgrade status = %d, body = %s", status, body)
	}
	client := &testBridgeClient{
		conn:             conn,
		reader:           reader,
		handshakeHeaders: headers,
		autoPong:         autoPong,
		pings:            make(chan []byte, 16),
	}
	t.Cleanup(func() { client.close() })
	return client
}

func (c *testBridgeClient) close() {
	_ = c.conn.Close()
}

func (c *testBridgeClient) writeMaskedFrame(opcode byte, payload []byte) error {
	c.writeMu.Lock()
	defer c.writeMu.Unlock()
	var header []byte
	header = append(header, 0x80|opcode)
	length := len(payload)
	switch {
	case length < 126:
		header = append(header, 0x80|byte(length))
	case length < 65536:
		header = append(header, 0x80|126, 0, 0)
		binary.BigEndian.PutUint16(header[len(header)-2:], uint16(length))
	default:
		header = append(header, 0x80|127, 0, 0, 0, 0, 0, 0, 0, 0)
		binary.BigEndian.PutUint64(header[len(header)-8:], uint64(length))
	}
	header = append(header, 0, 0, 0, 0)
	if _, err := c.conn.Write(header); err != nil {
		return err
	}
	if len(payload) > 0 {
		if _, err := c.conn.Write(payload); err != nil {
			return err
		}
	}
	return nil
}

func (c *testBridgeClient) sendJSON(t *testing.T, payload any) {
	t.Helper()
	raw, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	if err := c.writeMaskedFrame(0x1, raw); err != nil {
		t.Fatalf("send bridge frame: %v", err)
	}
}

func (c *testBridgeClient) readFrame(timeout time.Duration) (byte, []byte, error) {
	_ = c.conn.SetReadDeadline(time.Now().Add(timeout))
	header := make([]byte, 2)
	if _, err := io.ReadFull(c.reader, header); err != nil {
		return 0, nil, err
	}
	opcode := header[0] & 0x0f
	length := uint64(header[1] & 0x7f)
	switch length {
	case 126:
		ext := make([]byte, 2)
		if _, err := io.ReadFull(c.reader, ext); err != nil {
			return 0, nil, err
		}
		length = uint64(binary.BigEndian.Uint16(ext))
	case 127:
		ext := make([]byte, 8)
		if _, err := io.ReadFull(c.reader, ext); err != nil {
			return 0, nil, err
		}
		length = binary.BigEndian.Uint64(ext)
	}
	payload := make([]byte, int(length))
	if _, err := io.ReadFull(c.reader, payload); err != nil {
		return 0, nil, err
	}
	return opcode, payload, nil
}

func (c *testBridgeClient) readJSON(t *testing.T, timeout time.Duration) map[string]any {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for {
		remaining := time.Until(deadline)
		if remaining <= 0 {
			t.Fatal("timed out waiting for bridge text frame")
		}
		opcode, payload, err := c.readFrame(remaining)
		if err != nil {
			t.Fatalf("read bridge frame: %v", err)
		}
		if opcode == 0x9 {
			select {
			case c.pings <- payload:
			default:
			}
			if c.autoPong {
				_ = c.writeMaskedFrame(0xa, payload)
			}
			continue
		}
		if opcode != 0x1 {
			continue
		}
		var msg map[string]any
		if err := json.Unmarshal(payload, &msg); err != nil {
			t.Fatalf("decode bridge json: %v: %s", err, payload)
		}
		return msg
	}
}

func startTestCellServer(t *testing.T) (*Server, *httptest.Server) {
	t.Helper()
	srv := NewServer(t.TempDir() + "/redux.db")
	ts := httptest.NewServer(nil)
	ts.Config.Handler = srv.HandlerForListener(ts.Listener.Addr())
	port := ts.Listener.Addr().(*net.TCPAddr).Port
	srv.SetRuntimeEndpoints(47821, port, fmt.Sprintf("http://127.0.0.1:%d/mcp", port))
	t.Cleanup(func() {
		srv.CloseAll()
		ts.Close()
	})
	return srv, ts
}

func decodeCellErrorEnvelope(t *testing.T, resp *http.Response) (string, map[string]any) {
	t.Helper()
	if ct := resp.Header.Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		t.Fatalf("expected JSON error content-type, got %q", ct)
	}
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	var payload map[string]any
	if err := json.Unmarshal(raw, &payload); err != nil {
		t.Fatalf("invalid JSON error envelope: %v: %s", err, raw)
	}
	if payload["ok"] != false {
		t.Fatalf("error envelope ok = %#v, want false: %s", payload["ok"], raw)
	}
	errObj, _ := payload["error"].(map[string]any)
	code, _ := errObj["code"].(string)
	return code, payload
}

func TestLoopbackHostAllowed(t *testing.T) {
	allowed := []string{
		"localhost",
		"LOCALHOST",
		"localhost:47822",
		"127.0.0.1",
		"127.0.0.1:47822",
		"::1",
		"[::1]",
		"[::1]:47822",
	}
	for _, host := range allowed {
		if !LoopbackHostAllowed(host) {
			t.Fatalf("LoopbackHostAllowed(%q) = false, want true", host)
		}
	}
	denied := []string{
		"",
		"example.com",
		"example.com:47822",
		"localhost.evil.com",
		"evil.localhost:47822",
		"127.0.0.2:47822",
		"0.0.0.0:47822",
		"127.0.0.1:0",
		"127.0.0.1:70000",
		"127.0.0.1:+80",
		"127.0.0.1:abc",
		"localhost/path",
	}
	for _, host := range denied {
		if LoopbackHostAllowed(host) {
			t.Fatalf("LoopbackHostAllowed(%q) = true, want false", host)
		}
	}
}

func TestCellCORSAllowsTauriOrigin(t *testing.T) {
	request := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:47822/api/cell/endpoint", nil)
	request.RemoteAddr = "127.0.0.1:12345"
	request.Header.Set("Origin", "http://tauri.localhost")
	response := httptest.NewRecorder()

	server := NewServer(t.TempDir() + "/redux.db")
	server.ServeHTTP(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("Tauri endpoint status = %d, want %d: %s", response.Code, http.StatusOK, response.Body)
	}
	if got := response.Header().Get("Access-Control-Allow-Origin"); got != "http://tauri.localhost" {
		t.Fatalf("allow-origin = %q", got)
	}
}

func TestCellCORSRejectsForeignOriginAndAllowsConfiguredDevOrigin(t *testing.T) {
	server := NewServer(t.TempDir() + "/redux.db")
	server.SetAllowedOrigins("http://127.0.0.1:5173")

	foreign := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:47822/api/cell/endpoint", nil)
	foreign.RemoteAddr = "127.0.0.1:12345"
	foreign.Header.Set("Origin", "https://example.com")
	foreignRec := httptest.NewRecorder()
	server.ServeHTTP(foreignRec, foreign)
	if foreignRec.Code != http.StatusForbidden {
		t.Fatalf("foreign endpoint status = %d, want 403", foreignRec.Code)
	}
	if got := foreignRec.Header().Get("Access-Control-Allow-Origin"); got != "" {
		t.Fatalf("foreign allow-origin = %q", got)
	}
	code, _ := decodeCellErrorEnvelope(t, foreignRec.Result())
	if code != "origin_denied" {
		t.Fatalf("foreign error code = %q, want origin_denied", code)
	}

	dev := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:47822/api/cell/endpoint", nil)
	dev.RemoteAddr = "127.0.0.1:12345"
	dev.Header.Set("Origin", "http://127.0.0.1:5173")
	devRec := httptest.NewRecorder()
	server.ServeHTTP(devRec, dev)
	if devRec.Code != http.StatusOK {
		t.Fatalf("dev origin endpoint status = %d, want 200: %s", devRec.Code, devRec.Body)
	}
	if got := devRec.Header().Get("Access-Control-Allow-Origin"); got != "http://127.0.0.1:5173" {
		t.Fatalf("dev allow-origin = %q", got)
	}
}

func TestCellCORSPreflightIsHandledForTauriOriginAndRejectsDisallowedAsJSON(t *testing.T) {
	server := NewServer(t.TempDir() + "/redux.db")

	request := httptest.NewRequest(http.MethodOptions, "http://127.0.0.1:47822/api/cell/run", nil)
	request.RemoteAddr = "127.0.0.1:12345"
	request.Header.Set("Origin", "https://tauri.localhost")
	request.Header.Set("Access-Control-Request-Method", http.MethodPost)
	response := httptest.NewRecorder()
	server.ServeHTTP(response, request)

	if response.Code != http.StatusNoContent {
		t.Fatalf("preflight status = %d, want 204", response.Code)
	}
	if got := response.Header().Get("Access-Control-Allow-Origin"); got != "https://tauri.localhost" {
		t.Fatalf("preflight allow-origin = %q", got)
	}

	bad := httptest.NewRequest(http.MethodOptions, "http://127.0.0.1:47822/api/cell/run", nil)
	bad.RemoteAddr = "127.0.0.1:12345"
	bad.Header.Set("Origin", "https://evil.example")
	badRec := httptest.NewRecorder()
	server.ServeHTTP(badRec, bad)
	if badRec.Code != http.StatusForbidden {
		t.Fatalf("rejected preflight status = %d, want 403", badRec.Code)
	}
	code, _ := decodeCellErrorEnvelope(t, badRec.Result())
	if code != "origin_denied" {
		t.Fatalf("rejected preflight code = %q, want origin_denied", code)
	}
}

func TestCellRoutesRejectDNSRebindingHostAsJSON(t *testing.T) {
	server := NewServer(t.TempDir() + "/redux.db")
	handler := server.HandlerForListener(&net.TCPAddr{IP: net.ParseIP("127.0.0.1"), Port: 47822})

	for _, path := range []string{"/api/cell/status", "/api/cell/instances", "/api/cell/guide", "/api/cell/run", "/api/cell/frame", "/api/cell/frame-data", "/mcp"} {
		req := httptest.NewRequest(http.MethodGet, "http://evil.example:47822"+path, nil)
		req.RemoteAddr = "127.0.0.1:50000"
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("%s evil Host status = %d, want 403", path, rec.Code)
		}
		code, _ := decodeCellErrorEnvelope(t, rec.Result())
		if code != "host_denied" {
			t.Fatalf("%s evil Host code = %q, want host_denied", path, code)
		}
	}
}

func TestHandlerForListenerKeepsAILoopbackActiveWhenMainListenerIsWildcard(t *testing.T) {
	server := NewServer(t.TempDir() + "/redux.db")
	server.SetRuntimeEndpoints(47821, 47822, "http://127.0.0.1:47822/mcp")
	wildcardAddr := &net.TCPAddr{IP: net.ParseIP("0.0.0.0"), Port: 47821}
	aiAddr := &net.TCPAddr{IP: net.ParseIP("127.0.0.1"), Port: 47822}

	server.RestrictCellsToListener(wildcardAddr)
	mainHandler := server.HandlerForListener(wildcardAddr)
	aiHandler := server.HandlerForListener(aiAddr)

	mainReq := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:47821/api/cell/status", nil)
	mainReq.RemoteAddr = "127.0.0.1:50000"
	mainRec := httptest.NewRecorder()
	mainHandler.ServeHTTP(mainRec, mainReq)
	if mainRec.Code != http.StatusForbidden {
		t.Fatalf("main wildcard status = %d, want 403", mainRec.Code)
	}
	if code, _ := decodeCellErrorEnvelope(t, mainRec.Result()); code != "loopback_required" {
		t.Fatalf("main wildcard code = %q", code)
	}

	aiReq := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:47822/api/cell/status", nil)
	aiReq.RemoteAddr = "127.0.0.1:50000"
	aiRec := httptest.NewRecorder()
	aiHandler.ServeHTTP(aiRec, aiReq)
	if aiRec.Code != http.StatusOK {
		t.Fatalf("AI loopback status = %d, want 200: %s", aiRec.Code, aiRec.Body)
	}
}

func TestBridgeAuthRejectsQueryTokenAndAcceptsHeadersAndSubprotocol(t *testing.T) {
	_, ts := startTestCellServer(t)
	token, err := bridgeToken()
	if err != nil {
		t.Fatal(err)
	}

	// Query token must be rejected with 401 JSON.
	status, _, body, _, _, err := dialBridgeRaw(ts.URL, BridgePath+"?token="+token, nil)
	if err != nil {
		t.Fatal(err)
	}
	if status != http.StatusUnauthorized || !strings.Contains(body, `"unauthorized"`) {
		t.Fatalf("query token status = %d body = %s", status, body)
	}

	// Authorization: Bearer succeeds.
	status, _, body, conn1, _, err := dialBridgeRaw(ts.URL, BridgePath+"?instanceId=bearer", map[string]string{
		"Authorization": "Bearer " + token,
	})
	if err != nil || status != http.StatusSwitchingProtocols {
		t.Fatalf("bearer upgrade = %d err=%v body=%s", status, err, body)
	}
	_ = conn1.Close()

	// X-Redux-Bridge-Token succeeds.
	status, _, body, conn2, _, err := dialBridgeRaw(ts.URL, BridgePath+"?instanceId=header", map[string]string{
		BridgeTokenHeader: token,
	})
	if err != nil || status != http.StatusSwitchingProtocols {
		t.Fatalf("header upgrade = %d err=%v body=%s", status, err, body)
	}
	_ = conn2.Close()

	// Sec-WebSocket-Protocol succeeds and only echoes redux-bridge.v1 (never the token).
	client := dialBridge(t, ts.URL, "proto", true)
	if !strings.Contains(client.handshakeHeaders, "Sec-WebSocket-Protocol: redux-bridge.v1\r\n") {
		t.Fatalf("missing negotiated subprotocol: %q", client.handshakeHeaders)
	}
	if strings.Contains(client.handshakeHeaders, token) || strings.Contains(client.handshakeHeaders, BridgeAuthProtocolPrefix) {
		t.Fatalf("subprotocol response leaked auth token: %q", client.handshakeHeaders)
	}
}

func TestMultiWindowPoolFocusRoutingInstanceOverrideAndFallback(t *testing.T) {
	_, ts := startTestCellServer(t)

	// Disconnected status & instances still return 200 JSON.
	statusResp, err := http.Get(ts.URL + "/api/cell/status")
	if err != nil {
		t.Fatal(err)
	}
	var statusBody map[string]any
	if err := json.NewDecoder(statusResp.Body).Decode(&statusBody); err != nil {
		t.Fatal(err)
	}
	statusResp.Body.Close()
	if statusBody["ok"] != true || statusBody["connected"] != false || statusBody["instanceCount"] != float64(0) {
		t.Fatalf("disconnected status = %#v", statusBody)
	}

	winA := dialBridge(t, ts.URL, "win-a", true)
	winA.sendJSON(t, map[string]any{
		"type":        "hello",
		"label":       "Window A",
		"chartName":   "Song A",
		"projectId":   "proj-a",
		"hasDocument": true,
		"codeEnabled": true,
		"focused":     true,
	})
	winB := dialBridge(t, ts.URL, "win-b", true)
	winB.sendJSON(t, map[string]any{
		"type":        "hello",
		"label":       "Window B",
		"chartName":   "Song B",
		"projectId":   "proj-b",
		"hasDocument": true,
		"codeEnabled": true,
		"focused":     false,
	})

	// Wait until both windows are registered.
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		resp, err := http.Get(ts.URL + "/api/cell/instances")
		if err != nil {
			t.Fatal(err)
		}
		var body map[string]any
		_ = json.NewDecoder(resp.Body).Decode(&body)
		resp.Body.Close()
		instances, _ := body["instances"].([]any)
		if len(instances) == 2 && body["activeInstanceId"] == "win-a" {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}

	// Switch focus to win-b; default routing must target win-b.
	winB.sendJSON(t, map[string]any{"type": "focus", "focused": true})
	deadline = time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		resp, err := http.Get(ts.URL + "/api/cell/instances")
		if err != nil {
			t.Fatal(err)
		}
		var body map[string]any
		_ = json.NewDecoder(resp.Body).Decode(&body)
		resp.Body.Close()
		if body["activeInstanceId"] == "win-b" {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}

	// Default POST /api/cell/run goes to win-b.
	go func() {
		req := winB.readJSON(t, 2*time.Second)
		winB.sendJSON(t, map[string]any{
			"type":     "response",
			"id":       req["id"],
			"response": map[string]any{"ok": true, "value": map[string]any{"ok": true, "value": "from-b"}},
		})
	}()
	runResp, err := http.Post(ts.URL+"/api/cell/run", "application/json", strings.NewReader(`{"source":"return 1"}`))
	if err != nil {
		t.Fatal(err)
	}
	var runBody map[string]any
	_ = json.NewDecoder(runResp.Body).Decode(&runBody)
	runResp.Body.Close()
	if runResp.StatusCode != http.StatusOK || runBody["value"] != "from-b" {
		t.Fatalf("default active run = %d %#v", runResp.StatusCode, runBody)
	}

	// Explicit body instanceId targets win-a AND strips instanceId before forwarding.
	forwardedParams := make(chan map[string]any, 1)
	go func() {
		req := winA.readJSON(t, 2*time.Second)
		inner, _ := req["request"].(map[string]any)
		params, _ := inner["params"].(map[string]any)
		forwardedParams <- params
		winA.sendJSON(t, map[string]any{
			"type":     "response",
			"id":       req["id"],
			"response": map[string]any{"ok": true, "value": map[string]any{"ok": true, "value": "from-a"}},
		})
	}()
	targetResp, err := http.Post(ts.URL+"/api/cell/run", "application/json", strings.NewReader(`{"source":"return 2","instanceId":"win-a"}`))
	if err != nil {
		t.Fatal(err)
	}
	var targetBody map[string]any
	_ = json.NewDecoder(targetResp.Body).Decode(&targetBody)
	targetResp.Body.Close()
	if targetResp.StatusCode != http.StatusOK || targetBody["value"] != "from-a" {
		t.Fatalf("targeted run = %d %#v", targetResp.StatusCode, targetBody)
	}
	params := <-forwardedParams
	if _, leaked := params["instanceId"]; leaked {
		t.Fatalf("instanceId was not stripped from forwarded params: %#v", params)
	}

	// Unknown instanceId returns 404 unknown_instance JSON.
	unknownReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/cell/run", strings.NewReader(`{"source":"return 3"}`))
	unknownReq.Header.Set("Content-Type", "application/json")
	unknownReq.Header.Set(InstanceIDHeader, "missing-win")
	unknownResp, err := http.DefaultClient.Do(unknownReq)
	if err != nil {
		t.Fatal(err)
	}
	if unknownResp.StatusCode != http.StatusNotFound {
		t.Fatalf("unknown instance status = %d, want 404", unknownResp.StatusCode)
	}
	code, _ := decodeCellErrorEnvelope(t, unknownResp)
	unknownResp.Body.Close()
	if code != "unknown_instance" {
		t.Fatalf("unknown instance code = %q, want unknown_instance", code)
	}

	// Disconnecting active win-b falls back to win-a automatically.
	winB.close()
	deadline = time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		resp, err := http.Get(ts.URL + "/api/cell/status")
		if err != nil {
			t.Fatal(err)
		}
		var body map[string]any
		_ = json.NewDecoder(resp.Body).Decode(&body)
		resp.Body.Close()
		if body["instanceCount"] == float64(1) && body["activeInstanceId"] == "win-a" {
			return
		}
		time.Sleep(15 * time.Millisecond)
	}
	t.Fatal("disconnecting active window did not fall back to win-a")
}

func TestBridgeHeartbeatReapsSilentHalfOpenAndKeepsPongClientAlive(t *testing.T) {
	srv, ts := startTestCellServer(t)
	srv.bridgePingInterval = 25 * time.Millisecond
	srv.bridgeReadTimeout = 90 * time.Millisecond

	healthy := dialBridge(t, ts.URL, "healthy", true)
	silent := dialBridge(t, ts.URL, "silent", false)
	defer silent.close()

	// Pump healthy client's reader so it replies to pings with pongs.
	doneHealthy := make(chan struct{})
	go func() {
		defer close(doneHealthy)
		for {
			opcode, payload, err := healthy.readFrame(300 * time.Millisecond)
			if err != nil {
				return
			}
			if opcode == 0x9 {
				_ = healthy.writeMaskedFrame(0xa, payload)
			}
		}
	}()

	// Wait longer than 2.5x bridgeReadTimeout: silent must be reaped while healthy stays connected.
	deadline := time.Now().Add(1500 * time.Millisecond)
	for time.Now().Before(deadline) {
		resp, err := http.Get(ts.URL + "/api/cell/instances")
		if err != nil {
			t.Fatal(err)
		}
		var body map[string]any
		_ = json.NewDecoder(resp.Body).Decode(&body)
		resp.Body.Close()
		instances, _ := body["instances"].([]any)
		if len(instances) == 1 && body["activeInstanceId"] == "healthy" {
			// Verify healthy still survives another readTimeout window.
			time.Sleep(120 * time.Millisecond)
			resp2, err := http.Get(ts.URL + "/api/cell/instances")
			if err != nil {
				t.Fatal(err)
			}
			var body2 map[string]any
			_ = json.NewDecoder(resp2.Body).Decode(&body2)
			resp2.Body.Close()
			instances2, _ := body2["instances"].([]any)
			if len(instances2) != 1 || body2["activeInstanceId"] != "healthy" {
				t.Fatalf("healthy pong peer was dropped: %#v", body2)
			}
			healthy.close()
			<-doneHealthy
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("silent half-open bridge was not reaped")
}

func TestForwardPropagatesCancelAndTimeoutFramesToBridge(t *testing.T) {
	srv, ts := startTestCellServer(t)
	srv.requestTTL = 120 * time.Millisecond
	bridge := dialBridge(t, ts.URL, "win-cancel", true)

	// 1. Client context cancel immediately sends {"type":"cancel","id":...}.
	ctx, cancel := context.WithCancel(context.Background())
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, ts.URL+"/api/cell/run", strings.NewReader(`{"source":"sleep"}`))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	httpDone := make(chan error, 1)
	go func() {
		resp, err := http.DefaultClient.Do(req)
		if resp != nil {
			resp.Body.Close()
		}
		httpDone <- err
	}()

	firstReq := bridge.readJSON(t, 2*time.Second)
	if firstReq["type"] != "request" {
		t.Fatalf("first message = %#v, want request", firstReq)
	}
	cancel()
	cancelFrame := bridge.readJSON(t, 2*time.Second)
	if cancelFrame["type"] != "cancel" || cancelFrame["id"] != firstReq["id"] {
		t.Fatalf("cancel frame = %#v, want cancel for id %v", cancelFrame, firstReq["id"])
	}
	<-httpDone

	// 2. Request TTL timeout returns 504 JSON and sends cancel frame.
	timeoutDone := make(chan *http.Response, 1)
	go func() {
		resp, err := http.Post(ts.URL+"/api/cell/run", "application/json", strings.NewReader(`{"source":"hang"}`))
		if err != nil {
			timeoutDone <- nil
			return
		}
		timeoutDone <- resp
	}()
	secondReq := bridge.readJSON(t, 2*time.Second)
	timeoutCancel := bridge.readJSON(t, 2*time.Second)
	if timeoutCancel["type"] != "cancel" || timeoutCancel["id"] != secondReq["id"] {
		t.Fatalf("timeout cancel frame = %#v, want cancel for id %v", timeoutCancel, secondReq["id"])
	}
	timeoutResp := <-timeoutDone
	if timeoutResp == nil {
		t.Fatal("timeout HTTP request failed unexpectedly")
	}
	defer timeoutResp.Body.Close()
	if timeoutResp.StatusCode != http.StatusGatewayTimeout {
		t.Fatalf("timeout status = %d, want 504", timeoutResp.StatusCode)
	}
	if code, _ := decodeCellErrorEnvelope(t, timeoutResp); code != "timeout" {
		t.Fatalf("timeout code = %q, want timeout", code)
	}
}

func TestCellUnifiedJSONEnvelopesAndStatusMapping(t *testing.T) {
	_, ts := startTestCellServer(t)

	// Unknown route -> 404 JSON (no plain text http.NotFound).
	notFoundResp, err := http.Get(ts.URL + "/api/cell/does-not-exist")
	if err != nil {
		t.Fatal(err)
	}
	if notFoundResp.StatusCode != http.StatusNotFound {
		t.Fatalf("unknown route status = %d, want 404", notFoundResp.StatusCode)
	}
	code, _ := decodeCellErrorEnvelope(t, notFoundResp)
	notFoundResp.Body.Close()
	if code != "not_found" {
		t.Fatalf("unknown route code = %q", code)
	}

	// Wrong method -> 405 JSON (no plain text http.Error).
	methodResp, err := http.Get(ts.URL + "/api/cell/run")
	if err != nil {
		t.Fatal(err)
	}
	if methodResp.StatusCode != http.StatusMethodNotAllowed {
		t.Fatalf("wrong method status = %d, want 405", methodResp.StatusCode)
	}
	code, _ = decodeCellErrorEnvelope(t, methodResp)
	methodResp.Body.Close()
	if code != "method_not_allowed" {
		t.Fatalf("wrong method code = %q", code)
	}

	// Oversized request body -> 413 too_large JSON.
	oversized := bytes.Repeat([]byte("a"), cellMaxBody+16)
	tooLargeResp, err := http.Post(ts.URL+"/api/cell/run", "application/json", bytes.NewReader(oversized))
	if err != nil {
		t.Fatal(err)
	}
	if tooLargeResp.StatusCode != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversized status = %d, want 413", tooLargeResp.StatusCode)
	}
	code, _ = decodeCellErrorEnvelope(t, tooLargeResp)
	tooLargeResp.Body.Close()
	if code != "too_large" {
		t.Fatalf("oversized code = %q, want too_large", code)
	}

	// Bridge-returned transport errors map cleanly to HTTP status codes (including failed -> 500 and too_large -> 413).
	bridge := dialBridge(t, ts.URL, "win-errors", true)
	cases := []struct {
		code       string
		wantStatus int
	}{
		{"disabled", http.StatusForbidden},
		{"invalid_request", http.StatusBadRequest},
		{"stale_read", http.StatusConflict},
		{"busy", http.StatusConflict},
		{"too_large", http.StatusRequestEntityTooLarge},
		{"unavailable", http.StatusServiceUnavailable},
		{"not_found", http.StatusNotFound},
		{"failed", http.StatusInternalServerError},
		{"internal_error", http.StatusInternalServerError},
		{"timeout", http.StatusGatewayTimeout},
	}
	for _, tc := range cases {
		go func(errCode string) {
			req := bridge.readJSON(t, 2*time.Second)
			bridge.sendJSON(t, map[string]any{
				"type": "response",
				"id":   req["id"],
				"response": map[string]any{
					"ok":    false,
					"error": map[string]any{"code": errCode, "message": "err " + errCode},
				},
			})
		}(tc.code)
		resp, err := http.Post(ts.URL+"/api/cell/run", "application/json", strings.NewReader(`{"source":"x"}`))
		if err != nil {
			t.Fatal(err)
		}
		if resp.StatusCode != tc.wantStatus {
			t.Fatalf("error %q status = %d, want %d", tc.code, resp.StatusCode, tc.wantStatus)
		}
		gotCode, _ := decodeCellErrorEnvelope(t, resp)
		resp.Body.Close()
		if gotCode != tc.code {
			t.Fatalf("error %q code = %q", tc.code, gotCode)
		}
	}

	// Script error returned inside ok: true value preserves HTTP 200 and logs.
	go func() {
		req := bridge.readJSON(t, 2*time.Second)
		bridge.sendJSON(t, map[string]any{
			"type": "response",
			"id":   req["id"],
			"response": map[string]any{
				"ok": true,
				"value": map[string]any{
					"ok":    false,
					"logs":  []any{map[string]any{"level": "log", "text": "before-throw", "atMs": 1}},
					"error": map[string]any{"code": "exception", "message": "boom"},
				},
			},
		})
	}()
	scriptResp, err := http.Post(ts.URL+"/api/cell/run", "application/json", strings.NewReader(`{"source":"throw new Error('boom')"}`))
	if err != nil {
		t.Fatal(err)
	}
	defer scriptResp.Body.Close()
	if scriptResp.StatusCode != http.StatusOK {
		t.Fatalf("script error status = %d, want 200", scriptResp.StatusCode)
	}
	var scriptBody map[string]any
	if err := json.NewDecoder(scriptResp.Body).Decode(&scriptBody); err != nil {
		t.Fatal(err)
	}
	if scriptBody["ok"] != false {
		t.Fatalf("script body ok = %#v, want false", scriptBody["ok"])
	}
	if logs, _ := scriptBody["logs"].([]any); len(logs) != 1 {
		t.Fatalf("script body lost logs: %#v", scriptBody)
	}
}

func TestCellGuideFullIndexSectionAndMissingSection(t *testing.T) {
	_, ts := startTestCellServer(t)

	// Disconnected guide stays 503 unavailable.
	discResp, err := http.Get(ts.URL + "/api/cell/guide")
	if err != nil {
		t.Fatal(err)
	}
	if discResp.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("disconnected guide status = %d, want 503", discResp.StatusCode)
	}
	discResp.Body.Close()

	bridge := dialBridge(t, ts.URL, "win-guide", true)
	stopResponder := make(chan struct{})
	responderDone := make(chan struct{})
	go func() {
		defer close(responderDone)
		for {
			select {
			case <-stopResponder:
				return
			default:
			}
			opcode, payload, err := bridge.readFrame(50 * time.Millisecond)
			if err != nil {
				continue
			}
			if opcode == 0x9 {
				_ = bridge.writeMaskedFrame(0xa, payload)
				continue
			}
			if opcode != 0x1 {
				continue
			}
			var msg map[string]any
			if err := json.Unmarshal(payload, &msg); err != nil || msg["type"] != "request" {
				continue
			}
			bridge.sendJSON(t, map[string]any{
				"type": "response",
				"id":   msg["id"],
				"response": map[string]any{
					"ok":    true,
					"value": map[string]any{"text": testGuideMarkdown},
				},
			})
		}
	}()
	defer func() {
		close(stopResponder)
		<-responderDone
	}()

	// Full guide.
	fullResp, err := http.Get(ts.URL + "/api/cell/guide")
	if err != nil {
		t.Fatal(err)
	}
	fullBody, _ := io.ReadAll(fullResp.Body)
	fullResp.Body.Close()
	if fullResp.StatusCode != http.StatusOK || !strings.Contains(string(fullBody), "## HTTP access") {
		t.Fatalf("full guide = %d %q", fullResp.StatusCode, fullBody)
	}

	// Index as Markdown (fenced heading ignored).
	tocResp, err := http.Get(ts.URL + "/api/cell/guide?section=toc")
	if err != nil {
		t.Fatal(err)
	}
	tocBody, _ := io.ReadAll(tocResp.Body)
	tocResp.Body.Close()
	if tocResp.StatusCode != http.StatusOK || !strings.Contains(string(tocBody), "http-access") || strings.Contains(string(tocBody), "fake-heading") {
		t.Fatalf("toc markdown = %d %q", tocResp.StatusCode, tocBody)
	}

	// Index as JSON.
	jsonReq, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/cell/guide?section=index", nil)
	jsonReq.Header.Set("Accept", "application/json")
	jsonResp, err := http.DefaultClient.Do(jsonReq)
	if err != nil {
		t.Fatal(err)
	}
	var indexPayload struct {
		OK       bool           `json:"ok"`
		Sections []GuideSection `json:"sections"`
	}
	_ = json.NewDecoder(jsonResp.Body).Decode(&indexPayload)
	jsonResp.Body.Close()
	if !indexPayload.OK || len(indexPayload.Sections) != 3 || indexPayload.Sections[1].Slug != "http-access" {
		t.Fatalf("index json = %#v", indexPayload)
	}

	// Single section.
	secResp, err := http.Get(ts.URL + "/api/cell/guide?section=http-access")
	if err != nil {
		t.Fatal(err)
	}
	secBody, _ := io.ReadAll(secResp.Body)
	secResp.Body.Close()
	if secResp.StatusCode != http.StatusOK || !strings.Contains(string(secBody), "POST /api/cell/run") || strings.Contains(string(secBody), "Result envelope") {
		t.Fatalf("section body = %d %q", secResp.StatusCode, secBody)
	}

	// Missing section returns 404 not_found with available sections list.
	missResp, err := http.Get(ts.URL + "/api/cell/guide?section=nonexistent")
	if err != nil {
		t.Fatal(err)
	}
	if missResp.StatusCode != http.StatusNotFound {
		t.Fatalf("missing section status = %d, want 404", missResp.StatusCode)
	}
	code, env := decodeCellErrorEnvelope(t, missResp)
	missResp.Body.Close()
	if code != "not_found" {
		t.Fatalf("missing section code = %q", code)
	}
	errObj, _ := env["error"].(map[string]any)
	details, _ := errObj["details"].(map[string]any)
	if sections, _ := details["sections"].([]any); len(sections) != 3 {
		t.Fatalf("missing section did not list available sections: %#v", details)
	}
}

func TestCellFrameDecodesImageAndStripsInstanceId(t *testing.T) {
	_, ts := startTestCellServer(t)
	bridge := dialBridge(t, ts.URL, "win-frame", true)

	go func() {
		req := bridge.readJSON(t, 2*time.Second)
		inner, _ := req["request"].(map[string]any)
		params, _ := inner["params"].(map[string]any)
		if _, leaked := params["instanceId"]; leaked {
			t.Errorf("frame params leaked instanceId: %#v", params)
		}
		bridge.sendJSON(t, map[string]any{
			"type": "response",
			"id":   req["id"],
			"response": map[string]any{
				"ok": true,
				"value": map[string]any{
					"seconds":          1.5,
					"beatValue":        3.0,
					"width":            1.0,
					"height":           1.0,
					"format":           "png",
					"dataUrl":          "data:image/png;base64," + testPNGBase64,
					"chartFingerprint": "fp-1",
				},
			},
		})
	}()

	resp, err := http.Post(ts.URL+"/api/cell/frame", "application/json", strings.NewReader(`{"seconds":1.5,"instanceId":"win-frame"}`))
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	wantBytes, _ := base64.StdEncoding.DecodeString(testPNGBase64)
	if resp.StatusCode != http.StatusOK || resp.Header.Get("Content-Type") != "image/png" || !bytes.Equal(raw, wantBytes) {
		t.Fatalf("frame response = %d %q len=%d", resp.StatusCode, resp.Header.Get("Content-Type"), len(raw))
	}
}

func TestSameInstanceReconnectReplacesOnlyMatchingWindow(t *testing.T) {
	_, ts := startTestCellServer(t)

	winAOld := dialBridge(t, ts.URL, "win-a", true)
	winB := dialBridge(t, ts.URL, "win-b", true)

	// Reconnect win-a with a new socket: win-a old must be closed while win-b stays alive.
	winANew := dialBridge(t, ts.URL, "win-a", true)

	// Old win-a should see close/EOF promptly.
	if _, _, err := winAOld.readFrame(time.Second); err == nil {
		// Server may send a Close frame (opcode 0x8) before EOF; read once more to confirm closure.
		if _, _, err2 := winAOld.readFrame(time.Second); err2 == nil {
			t.Fatal("old win-a socket stayed open after reconnect")
		}
	}

	// Both win-a (new) and win-b must answer requests independently.
	go func() {
		req := winANew.readJSON(t, 2*time.Second)
		winANew.sendJSON(t, map[string]any{
			"type":     "response",
			"id":       req["id"],
			"response": map[string]any{"ok": true, "value": map[string]any{"ok": true, "value": "a-new"}},
		})
	}()
	respA, err := http.Post(ts.URL+"/api/cell/run?instanceId=win-a", "application/json", strings.NewReader(`{"source":"1"}`))
	if err != nil {
		t.Fatal(err)
	}
	var bodyA map[string]any
	_ = json.NewDecoder(respA.Body).Decode(&bodyA)
	respA.Body.Close()
	if respA.StatusCode != http.StatusOK || bodyA["value"] != "a-new" {
		t.Fatalf("win-a new run = %d %#v", respA.StatusCode, bodyA)
	}

	go func() {
		req := winB.readJSON(t, 2*time.Second)
		winB.sendJSON(t, map[string]any{
			"type":     "response",
			"id":       req["id"],
			"response": map[string]any{"ok": true, "value": map[string]any{"ok": true, "value": "b-intact"}},
		})
	}()
	respB, err := http.Post(ts.URL+"/api/cell/run?instanceId=win-b", "application/json", strings.NewReader(`{"source":"2"}`))
	if err != nil {
		t.Fatal(err)
	}
	var bodyB map[string]any
	_ = json.NewDecoder(respB.Body).Decode(&bodyB)
	respB.Body.Close()
	if respB.StatusCode != http.StatusOK || bodyB["value"] != "b-intact" {
		t.Fatalf("win-b intact run = %d %#v", respB.StatusCode, bodyB)
	}
}

func TestCellBlurSwitchesDeterministicallyByBridgePreference(t *testing.T) {
	server := NewServer(t.TempDir() + "/redux.db")
	base := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)

	server.bridges["win-old"] = &bridgeConn{
		id:          "win-old",
		focused:     true,
		focusedAt:   base.Add(1 * time.Second),
		connectedAt: base,
	}
	server.bridges["win-recent"] = &bridgeConn{
		id:          "win-recent",
		focused:     true,
		focusedAt:   base.Add(5 * time.Second),
		connectedAt: base.Add(2 * time.Second),
	}
	server.bridges["win-active"] = &bridgeConn{
		id:          "win-active",
		focused:     true,
		focusedAt:   base.Add(10 * time.Second),
		connectedAt: base.Add(3 * time.Second),
	}
	server.activeInstanceID = "win-active"

	// Repeat across multiple runs to ensure Go map iteration order never alters the winner.
	for i := 0; i < 32; i++ {
		server.bridges["win-active"].focused = true
		server.activeInstanceID = "win-active"
		server.applyControlFrameLocked(server.bridges["win-active"], map[string]any{"focused": false}, base.Add(15*time.Second))
		if server.activeInstanceID != "win-recent" {
			t.Fatalf("iteration %d: activeInstanceID = %q, want %q", i, server.activeInstanceID, "win-recent")
		}
	}
}

func TestCellAndMCPContentTypeRules(t *testing.T) {
	_, ts := startTestCellServer(t)

	// Omitted Content-Type is accepted consistently on /api/cell/run, /api/cell/frame, /api/cell/frame-data, and /mcp.
	for _, tc := range []struct {
		path       string
		body       string
		wantStatus int
	}{
		{"/api/cell/run", `{"source":"return 1;"}`, http.StatusServiceUnavailable},
		{"/api/cell/frame", `{"seconds":1}`, http.StatusServiceUnavailable},
		{"/api/cell/frame-data", `{"seconds":1}`, http.StatusServiceUnavailable},
		{"/mcp", `{"jsonrpc":"2.0","id":1,"method":"ping"}`, http.StatusOK},
	} {
		req, _ := http.NewRequest(http.MethodPost, ts.URL+tc.path, strings.NewReader(tc.body))
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != tc.wantStatus {
			t.Fatalf("POST %s without Content-Type = %d, want %d", tc.path, resp.StatusCode, tc.wantStatus)
		}

		badReq, _ := http.NewRequest(http.MethodPost, ts.URL+tc.path, strings.NewReader(tc.body))
		badReq.Header.Set("Content-Type", "text/plain")
		badResp, err := http.DefaultClient.Do(badReq)
		if err != nil {
			t.Fatal(err)
		}
		if badResp.StatusCode != http.StatusUnsupportedMediaType {
			t.Fatalf("POST %s with text/plain = %d, want 415", tc.path, badResp.StatusCode)
		}
		badResp.Body.Close()
	}
}

func TestCellFrameDataForwardsPayloadRoutesInstanceCancelsAndMapsErrors(t *testing.T) {
	srv, ts := startTestCellServer(t)

	// 0. Disallowed Origin -> 403 origin_denied.
	badOriginReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/cell/frame-data", strings.NewReader(`{"seconds":1}`))
	badOriginReq.Header.Set("Content-Type", "application/json")
	badOriginReq.Header.Set("Origin", "https://evil.example")
	badOriginResp, err := http.DefaultClient.Do(badOriginReq)
	if err != nil {
		t.Fatal(err)
	}
	if badOriginResp.StatusCode != http.StatusForbidden {
		t.Fatalf("bad origin status = %d, want 403", badOriginResp.StatusCode)
	}
	if code, _ := decodeCellErrorEnvelope(t, badOriginResp); code != "origin_denied" {
		t.Fatalf("bad origin code = %q, want origin_denied", code)
	}
	badOriginResp.Body.Close()

	// 1. Wrong method -> 405 JSON with Allow: POST.
	getResp, err := http.Get(ts.URL + "/api/cell/frame-data")
	if err != nil {
		t.Fatal(err)
	}
	if getResp.StatusCode != http.StatusMethodNotAllowed || getResp.Header.Get("Allow") != http.MethodPost {
		t.Fatalf("GET /api/cell/frame-data = %d Allow=%q", getResp.StatusCode, getResp.Header.Get("Allow"))
	}
	if code, _ := decodeCellErrorEnvelope(t, getResp); code != "method_not_allowed" {
		t.Fatalf("GET code = %q", code)
	}
	getResp.Body.Close()

	// 2. Non-JSON Content-Type -> 415 invalid_request.
	badCTResp, err := http.Post(ts.URL+"/api/cell/frame-data", "text/plain", strings.NewReader(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	if badCTResp.StatusCode != http.StatusUnsupportedMediaType {
		t.Fatalf("bad content-type status = %d, want 415", badCTResp.StatusCode)
	}
	if code, _ := decodeCellErrorEnvelope(t, badCTResp); code != "invalid_request" {
		t.Fatalf("bad content-type code = %q", code)
	}
	badCTResp.Body.Close()

	// 3. Invalid JSON / non-object JSON / non-string instanceId -> 400 invalid_request.
	for _, rawBody := range []string{`[1,2]`, `null`, `{invalid`, `{"seconds":1,"instanceId":42}`} {
		resp, err := http.Post(ts.URL+"/api/cell/frame-data", "application/json", strings.NewReader(rawBody))
		if err != nil {
			t.Fatal(err)
		}
		if resp.StatusCode != http.StatusBadRequest {
			t.Fatalf("body %s status = %d, want 400", rawBody, resp.StatusCode)
		}
		if code, _ := decodeCellErrorEnvelope(t, resp); code != "invalid_request" {
			t.Fatalf("body %s code = %q", rawBody, code)
		}
		resp.Body.Close()
	}

	// 4. Oversized request body -> 413 too_large.
	oversized := bytes.Repeat([]byte("a"), cellMaxBody+16)
	largeResp, err := http.Post(ts.URL+"/api/cell/frame-data", "application/json", bytes.NewReader(oversized))
	if err != nil {
		t.Fatal(err)
	}
	if largeResp.StatusCode != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversized frame-data status = %d, want 413", largeResp.StatusCode)
	}
	if code, _ := decodeCellErrorEnvelope(t, largeResp); code != "too_large" {
		t.Fatalf("oversized frame-data code = %q", code)
	}
	largeResp.Body.Close()

	// 5. No connected editor -> 503 unavailable.
	discResp, err := http.Post(ts.URL+"/api/cell/frame-data", "application/json", strings.NewReader(`{"seconds":1}`))
	if err != nil {
		t.Fatal(err)
	}
	if discResp.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("disconnected frame-data status = %d, want 503", discResp.StatusCode)
	}
	if code, _ := decodeCellErrorEnvelope(t, discResp); code != "unavailable" {
		t.Fatalf("disconnected frame-data code = %q", code)
	}
	discResp.Body.Close()

	// 6. Connect two windows: route explicit instanceId to win-a, strip instanceId, preserve revisions.
	winA := dialBridge(t, ts.URL, "win-fd-a", true)
	winB := dialBridge(t, ts.URL, "win-fd-b", true)
	winB.sendJSON(t, map[string]any{"type": "focus", "focused": true})
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		resp, err := http.Get(ts.URL + "/api/cell/instances")
		if err != nil {
			t.Fatal(err)
		}
		var body map[string]any
		_ = json.NewDecoder(resp.Body).Decode(&body)
		resp.Body.Close()
		if body["activeInstanceId"] == "win-fd-b" {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}

	forwarded := make(chan map[string]any, 1)
	go func() {
		req := winA.readJSON(t, 2*time.Second)
		inner, _ := req["request"].(map[string]any)
		forwarded <- inner
		winA.sendJSON(t, map[string]any{
			"type": "response",
			"id":   req["id"],
			"response": map[string]any{
				"ok": true,
				"value": map[string]any{
					"frames": []any{
						map[string]any{"seconds": 1.25, "lines": []any{}, "notes": []any{}},
					},
					"chartFingerprint": "fp-fd-a",
				},
				"revisions": map[string]any{
					"chartFingerprint": "fp-fd-a",
					"diskSnapshot":     "disk-1",
					"generation":       2,
				},
			},
		})
	}()

	okResp, err := http.Post(
		ts.URL+"/api/cell/frame-data",
		"application/json",
		strings.NewReader(`{"fromSeconds":1.0,"toSeconds":2.0,"fps":10,"visibleOnly":true,"include":["lines","notes"],"instanceId":"win-fd-a"}`),
	)
	if err != nil {
		t.Fatal(err)
	}
	defer okResp.Body.Close()
	if okResp.StatusCode != http.StatusOK {
		t.Fatalf("frame-data status = %d, want 200", okResp.StatusCode)
	}
	if ct := okResp.Header.Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		t.Fatalf("frame-data content-type = %q", ct)
	}
	var okBody map[string]any
	if err := json.NewDecoder(okResp.Body).Decode(&okBody); err != nil {
		t.Fatal(err)
	}
	if okBody["ok"] != true {
		t.Fatalf("frame-data ok = %#v", okBody)
	}
	val, _ := okBody["value"].(map[string]any)
	if val["chartFingerprint"] != "fp-fd-a" {
		t.Fatalf("frame-data value = %#v", val)
	}
	revs, _ := okBody["revisions"].(map[string]any)
	if revs["generation"] != float64(2) {
		t.Fatalf("frame-data revisions = %#v", revs)
	}
	inner := <-forwarded
	if inner["method"] != "cell.frameData" {
		t.Fatalf("forwarded method = %#v, want cell.frameData", inner["method"])
	}
	params, _ := inner["params"].(map[string]any)
	if _, leaked := params["instanceId"]; leaked {
		t.Fatalf("frame-data leaked instanceId: %#v", params)
	}
	if params["fps"] != float64(10) || params["visibleOnly"] != true {
		t.Fatalf("forwarded params = %#v", params)
	}

	// 7. Query and header instanceId route to win-a; unknown instanceId returns 404.
	for _, route := range []struct {
		name   string
		url    string
		header string
	}{
		{name: "query", url: ts.URL + "/api/cell/frame-data?instanceId=win-fd-a"},
		{name: "header", url: ts.URL + "/api/cell/frame-data", header: "win-fd-a"},
	} {
		go func(name string) {
			req := winA.readJSON(t, 2*time.Second)
			winA.sendJSON(t, map[string]any{
				"type": "response",
				"id":   req["id"],
				"response": map[string]any{
					"ok":    true,
					"value": map[string]any{"routedVia": name},
				},
			})
		}(route.name)
		routeReq, _ := http.NewRequest(http.MethodPost, route.url, strings.NewReader(`{"seconds":1}`))
		routeReq.Header.Set("Content-Type", "application/json")
		if route.header != "" {
			routeReq.Header.Set(InstanceIDHeader, route.header)
		}
		routeResp, err := http.DefaultClient.Do(routeReq)
		if err != nil {
			t.Fatal(err)
		}
		var routeBody map[string]any
		if err := json.NewDecoder(routeResp.Body).Decode(&routeBody); err != nil {
			t.Fatal(err)
		}
		routeResp.Body.Close()
		valMap, _ := routeBody["value"].(map[string]any)
		if routeResp.StatusCode != http.StatusOK || valMap["routedVia"] != route.name {
			t.Fatalf("%s routing = %d %#v", route.name, routeResp.StatusCode, routeBody)
		}
	}

	missReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/cell/frame-data", strings.NewReader(`{"seconds":1}`))
	missReq.Header.Set("Content-Type", "application/json")
	missReq.Header.Set(InstanceIDHeader, "no-such-win")
	missResp, err := http.DefaultClient.Do(missReq)
	if err != nil {
		t.Fatal(err)
	}
	if missResp.StatusCode != http.StatusNotFound {
		t.Fatalf("unknown instance status = %d, want 404", missResp.StatusCode)
	}
	if code, _ := decodeCellErrorEnvelope(t, missResp); code != "unknown_instance" {
		t.Fatalf("unknown instance code = %q", code)
	}
	missResp.Body.Close()

	// 8. Bridge error envelope and invalid nil value mapping.
	go func() {
		req := winB.readJSON(t, 2*time.Second)
		winB.sendJSON(t, map[string]any{
			"type": "response",
			"id":   req["id"],
			"response": map[string]any{
				"ok":    false,
				"error": map[string]any{"code": "not_found", "message": "unknown previewId"},
			},
		})
	}()
	errResp, err := http.Post(ts.URL+"/api/cell/frame-data", "application/json", strings.NewReader(`{"seconds":1,"previewId":"missing"}`))
	if err != nil {
		t.Fatal(err)
	}
	if errResp.StatusCode != http.StatusNotFound {
		t.Fatalf("bridge not_found status = %d, want 404", errResp.StatusCode)
	}
	if code, _ := decodeCellErrorEnvelope(t, errResp); code != "not_found" {
		t.Fatalf("bridge not_found code = %q", code)
	}
	errResp.Body.Close()

	go func() {
		req := winB.readJSON(t, 2*time.Second)
		winB.sendJSON(t, map[string]any{
			"type":     "response",
			"id":       req["id"],
			"response": map[string]any{"ok": true, "value": nil},
		})
	}()
	badValResp, err := http.Post(ts.URL+"/api/cell/frame-data", "application/json", strings.NewReader(`{"seconds":1}`))
	if err != nil {
		t.Fatal(err)
	}
	if badValResp.StatusCode != http.StatusBadGateway {
		t.Fatalf("nil value status = %d, want 502", badValResp.StatusCode)
	}
	if code, _ := decodeCellErrorEnvelope(t, badValResp); code != "runtime" {
		t.Fatalf("nil value code = %q", code)
	}
	badValResp.Body.Close()

	// 9. Client cancellation propagates {"type":"cancel","id":...} to the bridge.
	cancelCtx, cancel := context.WithCancel(context.Background())
	cancelReq, _ := http.NewRequestWithContext(cancelCtx, http.MethodPost, ts.URL+"/api/cell/frame-data", strings.NewReader(`{"fromSeconds":0,"toSeconds":10}`))
	cancelReq.Header.Set("Content-Type", "application/json")
	cancelDone := make(chan error, 1)
	go func() {
		resp, err := http.DefaultClient.Do(cancelReq)
		if resp != nil {
			resp.Body.Close()
		}
		cancelDone <- err
	}()
	slowReq := winB.readJSON(t, 2*time.Second)
	cancel()
	cancelFrame := winB.readJSON(t, 2*time.Second)
	if cancelFrame["type"] != "cancel" || cancelFrame["id"] != slowReq["id"] {
		t.Fatalf("frame-data cancel frame = %#v, want cancel for id %v", cancelFrame, slowReq["id"])
	}
	<-cancelDone

	// 10. Request TTL expiry returns 504 timeout and propagates cancel frame.
	srv.mu.Lock()
	srv.requestTTL = 80 * time.Millisecond
	srv.mu.Unlock()
	timeoutDone := make(chan *http.Response, 1)
	go func() {
		resp, err := http.Post(ts.URL+"/api/cell/frame-data", "application/json", strings.NewReader(`{"seconds":1}`))
		if err != nil {
			t.Errorf("timeout POST failed: %v", err)
			timeoutDone <- nil
			return
		}
		timeoutDone <- resp
	}()
	timedOutReq := winB.readJSON(t, 2*time.Second)
	timeoutCancel := winB.readJSON(t, 2*time.Second)
	if timeoutCancel["type"] != "cancel" || timeoutCancel["id"] != timedOutReq["id"] {
		t.Fatalf("timeout cancel frame = %#v, want cancel for id %v", timeoutCancel, timedOutReq["id"])
	}
	timeoutResp := <-timeoutDone
	if timeoutResp == nil {
		t.Fatal("timeout response missing")
	}
	if timeoutResp.StatusCode != http.StatusGatewayTimeout {
		t.Fatalf("timeout status = %d, want 504", timeoutResp.StatusCode)
	}
	if code, _ := decodeCellErrorEnvelope(t, timeoutResp); code != "timeout" {
		t.Fatalf("timeout code = %q, want timeout", code)
	}
	timeoutResp.Body.Close()
}

func TestEnsureEndpointWritesAtomicallyWithoutLeavingTempFiles(t *testing.T) {
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "redux.db")
	path1, err := EnsureEndpoint(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	path2, err := EnsureEndpoint(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	if path1 != path2 {
		t.Fatalf("paths differ: %q vs %q", path1, path2)
	}
	raw, err := os.ReadFile(path2)
	if err != nil {
		t.Fatal(err)
	}
	var ep endpointFile
	if err := json.Unmarshal(raw, &ep); err != nil {
		t.Fatalf("endpoint JSON invalid: %v", err)
	}
	if ep.Token == "" || ep.Bridge != BridgePath {
		t.Fatalf("unexpected endpoint payload: %#v", ep)
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if strings.HasSuffix(entry.Name(), ".tmp") {
			t.Fatalf("leftover temp file %q after EnsureEndpoint", entry.Name())
		}
	}
}
