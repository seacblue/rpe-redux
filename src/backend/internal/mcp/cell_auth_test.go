// Verify MCP client-token authentication across HTTP and stdio entry points.
package mcp

import (
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func postMCPInitialize(server *Server, target, authorization string) *httptest.ResponseRecorder {
	body := `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"auth-test","version":"1"}}}`
	request := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:47822"+target, strings.NewReader(body))
	request.RemoteAddr = "127.0.0.1:53123"
	request.Host = "127.0.0.1:47822"
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Accept", "application/json")
	if authorization != "" {
		request.Header.Set("Authorization", authorization)
	}
	handler := server.HandlerForListener(&net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: 47822})
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	return recorder
}

// TestMCPClientTokenAuth verifies /mcp requires the persistent Bearer token,
// rejects query-string credentials, and keeps the token across process restarts.
func TestMCPClientTokenAuth(t *testing.T) {
	directory := t.TempDir()
	dbPath := filepath.Join(directory, "redux.db")
	server := NewServer(dbPath)
	if server.clientToken == "" {
		t.Fatal("NewServer must load a client token")
	}
	endpointPath, err := EnsureEndpoint(dbPath)
	if err != nil {
		t.Fatalf("EnsureEndpoint: %v", err)
	}
	if _, err := os.Stat(filepath.Join(directory, clientTokenFileName)); err != nil {
		t.Fatalf("client token file: %v", err)
	}
	rawEndpoint, err := os.ReadFile(endpointPath)
	if err != nil {
		t.Fatalf("read endpoint: %v", err)
	}
	var endpoint endpointFile
	if err := json.Unmarshal(rawEndpoint, &endpoint); err != nil {
		t.Fatalf("decode endpoint: %v", err)
	}
	if endpoint.ClientToken != server.clientToken {
		t.Fatalf("endpoint clientToken does not match the server token")
	}
	if endpoint.Token == endpoint.ClientToken {
		t.Fatal("editor bridge token and MCP client token must be distinct")
	}

	cases := []struct {
		name          string
		authorization string
		wantStatus    int
	}{
		{name: "missing", authorization: "", wantStatus: http.StatusUnauthorized},
		{name: "wrong token", authorization: "Bearer not-the-token", wantStatus: http.StatusUnauthorized},
		{name: "wrong scheme", authorization: "Basic " + server.clientToken, wantStatus: http.StatusUnauthorized},
		{name: "empty bearer", authorization: "Bearer ", wantStatus: http.StatusUnauthorized},
		{name: "valid bearer", authorization: "Bearer " + server.clientToken, wantStatus: http.StatusOK},
		{name: "case-insensitive scheme", authorization: "bearer " + server.clientToken, wantStatus: http.StatusOK},
	}
	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			recorder := postMCPInitialize(server, "/mcp", testCase.authorization)
			if recorder.Code != testCase.wantStatus {
				t.Fatalf("status = %d, want %d; body=%s", recorder.Code, testCase.wantStatus, recorder.Body.String())
			}
			if testCase.wantStatus == http.StatusUnauthorized {
				if !strings.Contains(recorder.Header().Get("WWW-Authenticate"), "Bearer") {
					t.Errorf("missing Bearer challenge: %q", recorder.Header().Get("WWW-Authenticate"))
				}
				if !strings.Contains(recorder.Body.String(), `"code":"unauthorized"`) {
					t.Errorf("401 body = %s", recorder.Body.String())
				}
				return
			}
			if recorder.Header().Get(mcpSessionHeader) == "" {
				t.Errorf("authorized initialize did not return %s", mcpSessionHeader)
			}
		})
	}

	queryOnly := postMCPInitialize(server, "/mcp?token="+server.clientToken, "")
	if queryOnly.Code != http.StatusUnauthorized {
		t.Fatalf("query-string token status = %d, want 401", queryOnly.Code)
	}
	deleteUnauthorized := httptest.NewRecorder()
	deleteRequest := httptest.NewRequest(http.MethodDelete, "http://127.0.0.1:47822/mcp", nil)
	deleteRequest.RemoteAddr = "127.0.0.1:53123"
	deleteRequest.Host = "127.0.0.1:47822"
	server.HandlerForListener(&net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: 47822}).ServeHTTP(deleteUnauthorized, deleteRequest)
	if deleteUnauthorized.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated DELETE status = %d, want 401", deleteUnauthorized.Code)
	}

	restarted := NewServer(dbPath)
	if restarted.clientToken != server.clientToken {
		t.Fatal("client token changed across NewServer restarts")
	}
	if recorder := postMCPInitialize(restarted, "/mcp", "Bearer "+server.clientToken); recorder.Code != http.StatusOK {
		t.Fatalf("persisted token after restart status = %d, want 200", recorder.Code)
	}
}

// TestResolveMCPClientToken pins stdio discovery precedence for the client token.
func TestResolveMCPClientToken(t *testing.T) {
	t.Setenv("REDUX_MCP_CLIENT_TOKEN", "")
	directory := t.TempDir()
	dbPath := filepath.Join(directory, "redux.db")
	token, err := EnsureClientToken(dbPath)
	if err != nil {
		t.Fatalf("EnsureClientToken: %v", err)
	}
	if _, err := EnsureEndpoint(dbPath); err != nil {
		t.Fatalf("EnsureEndpoint: %v", err)
	}
	if got := resolveMCPClientToken(MCPStdioConfig{DataDir: directory}); got != token {
		t.Fatalf("DataDir token = %q, want persisted token", got)
	}
	if got := resolveMCPClientToken(MCPStdioConfig{EndpointsFile: filepath.Join(directory, RuntimeEndpointsFileName)}); got != token {
		t.Fatalf("EndpointsFile token = %q, want persisted token", got)
	}
	if got := resolveMCPClientToken(MCPStdioConfig{DataDir: directory, ClientToken: "explicit-token"}); got != "explicit-token" {
		t.Fatalf("explicit token = %q, want explicit-token", got)
	}
	t.Setenv("REDUX_MCP_CLIENT_TOKEN", "env-token")
	if got := resolveMCPClientToken(MCPStdioConfig{DataDir: directory}); got != "env-token" {
		t.Fatalf("env token = %q, want env-token", got)
	}
	if got := resolveMCPClientToken(MCPStdioConfig{}); got != "env-token" {
		t.Fatalf("env token without data dir = %q, want env-token", got)
	}
}
