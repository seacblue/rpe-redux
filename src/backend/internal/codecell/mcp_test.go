// Contract tests for the embedded MCP 2025-03-26 Streamable HTTP endpoint,
// tool registry, cancellation propagation, discovery file helpers, and stdio
// bridge mode.
package codecell

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func postMCP(t *testing.T, baseURL, sessionID, payload string) (*http.Response, []byte) {
	t.Helper()
	req, err := http.NewRequest(http.MethodPost, baseURL+"/mcp", strings.NewReader(payload))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	if sessionID != "" {
		req.Header.Set(mcpSessionHeader, sessionID)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	body, err := io.ReadAll(resp.Body)
	resp.Body.Close()
	if err != nil {
		t.Fatal(err)
	}
	return resp, body
}

func TestMCPLifecycleResourcesToolsAndCustomRegistration(t *testing.T) {
	srv, ts := startTestCellServer(t)

	// Register an extension tool to verify PR-3/PR-5 extensibility contract.
	srv.RegisterMCPTool(MCPTool{
		Name:        "custom_echo",
		Description: "Echoes a test string.",
		InputSchema: map[string]any{"type": "object", "properties": map[string]any{"msg": map[string]any{"type": "string"}}},
		Handler: func(_ context.Context, args map[string]any) (*MCPToolResult, error) {
			msg, _ := args["msg"].(string)
			return &MCPToolResult{Content: []MCPContent{{Type: "text", Text: "echo:" + msg}}}, nil
		},
	})

	// 1. initialize returns MCP 2025-03-26 capabilities and mints Mcp-Session-Id.
	initResp, initBody := postMCP(t, ts.URL, "", `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","clientInfo":{"name":"test","version":"1.0"}}}`)
	if initResp.StatusCode != http.StatusOK {
		t.Fatalf("initialize status = %d: %s", initResp.StatusCode, initBody)
	}
	sessionID := initResp.Header.Get(mcpSessionHeader)
	if sessionID == "" {
		t.Fatal("initialize did not return Mcp-Session-Id header")
	}
	var initRPC map[string]any
	if err := json.Unmarshal(initBody, &initRPC); err != nil {
		t.Fatal(err)
	}
	result, _ := initRPC["result"].(map[string]any)
	if result["protocolVersion"] != MCPProtocolVersion {
		t.Fatalf("protocolVersion = %#v, want %q", result["protocolVersion"], MCPProtocolVersion)
	}
	serverInfo, _ := result["serverInfo"].(map[string]any)
	if serverInfo["name"] != "rpe-redux" || serverInfo["version"] != Version {
		t.Fatalf("serverInfo = %#v", serverInfo)
	}

	// 2. notifications/initialized returns 202 Accepted with empty body.
	notifResp, notifBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","method":"notifications/initialized"}`)
	if notifResp.StatusCode != http.StatusAccepted || len(bytes.TrimSpace(notifBody)) != 0 {
		t.Fatalf("notifications/initialized = %d %q", notifResp.StatusCode, notifBody)
	}

	// 3. ping returns empty result object and preserves Mcp-Session-Id.
	pingResp, pingBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":"p1","method":"ping"}`)
	if pingResp.StatusCode != http.StatusOK || pingResp.Header.Get(mcpSessionHeader) != sessionID {
		t.Fatalf("ping status = %d session = %q", pingResp.StatusCode, pingResp.Header.Get(mcpSessionHeader))
	}
	if !strings.Contains(string(pingBody), `"result":{}`) {
		t.Fatalf("ping body = %s", pingBody)
	}

	// 4. Batch JSON-RPC request works.
	batchResp, batchBody := postMCP(t, ts.URL, sessionID, `[
		{"jsonrpc":"2.0","id":10,"method":"ping"},
		{"jsonrpc":"2.0","method":"notifications/initialized"},
		{"jsonrpc":"2.0","id":11,"method":"resources/list"}
	]`)
	if batchResp.StatusCode != http.StatusOK {
		t.Fatalf("batch status = %d: %s", batchResp.StatusCode, batchBody)
	}
	var batchResults []map[string]any
	if err := json.Unmarshal(batchBody, &batchResults); err != nil {
		t.Fatalf("decode batch: %v: %s", err, batchBody)
	}
	if len(batchResults) != 2 {
		t.Fatalf("batch responses = %d, want 2 (notification omitted): %s", len(batchResults), batchBody)
	}

	// 5. Connect an editor bridge responding to guide, run, and frame.
	bridge := dialBridge(t, ts.URL, "mcp-win", true)
	bridge.sendJSON(t, map[string]any{
		"type":        "hello",
		"label":       "MCP Window",
		"chartName":   "Test Chart",
		"hasDocument": true,
		"codeEnabled": true,
		"focused":     true,
	})
	stopBridge := make(chan struct{})
	bridgeDone := make(chan struct{})
	go func() {
		defer close(bridgeDone)
		for {
			select {
			case <-stopBridge:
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
			inner, _ := msg["request"].(map[string]any)
			method, _ := inner["method"].(string)
			switch method {
			case "cell.guide":
				bridge.sendJSON(t, map[string]any{
					"type":     "response",
					"id":       msg["id"],
					"response": map[string]any{"ok": true, "value": map[string]any{"text": testGuideMarkdown}},
				})
			case "cell.run":
				params, _ := inner["params"].(map[string]any)
				bridge.sendJSON(t, map[string]any{
					"type": "response",
					"id":   msg["id"],
					"response": map[string]any{
						"ok": true,
						"value": map[string]any{
							"ok":    true,
							"value": map[string]any{"ran": params["source"]},
							"logs":  []any{},
						},
					},
				})
			case "cell.frame":
				bridge.sendJSON(t, map[string]any{
					"type": "response",
					"id":   msg["id"],
					"response": map[string]any{
						"ok": true,
						"value": map[string]any{
							"seconds":          2.0,
							"beatValue":        4.0,
							"width":            320.0,
							"height":           180.0,
							"format":           "png",
							"mimeType":         "image/png",
							"dataUrl":          "data:image/png;base64," + testPNGBase64,
							"chartFingerprint": "chart-mcp",
						},
					},
				})
			case "cell.frameData":
				params, _ := inner["params"].(map[string]any)
				bridge.sendJSON(t, map[string]any{
					"type": "response",
					"id":   msg["id"],
					"response": map[string]any{
						"ok": true,
						"value": map[string]any{
							"chartFingerprint": "chart-mcp",
							"echoParams":       params,
							"frames": []any{
								map[string]any{"seconds": 2.0, "lines": []any{}, "notes": []any{}},
							},
						},
					},
				})
			}
		}
	}()
	defer func() {
		close(stopBridge)
		<-bridgeDone
	}()

	// Wait for hello frame to register and assert parsed status contents.
	ready := false
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		_, body := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":2,"method":"resources/read","params":{"uri":"redux://status"}}`)
		var rpc struct {
			Result struct {
				Contents []struct {
					Text string `json:"text"`
				} `json:"contents"`
			} `json:"result"`
		}
		if err := json.Unmarshal(body, &rpc); err == nil && len(rpc.Result.Contents) == 1 {
			text := rpc.Result.Contents[0].Text
			if strings.Contains(text, `"mcp-win"`) && strings.Contains(text, `"Test Chart"`) {
				ready = true
				break
			}
		}
		time.Sleep(15 * time.Millisecond)
	}
	if !ready {
		t.Fatal("redux://status did not observe bridge hello metadata")
	}

	// 6. resources/templates/list and resources/read across all URIs.
	_, tplBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":3,"method":"resources/templates/list"}`)
	if !strings.Contains(string(tplBody), "redux://guide/{section}") {
		t.Fatalf("templates = %s", tplBody)
	}
	for _, uri := range []string{"redux://status", "redux://instances", "redux://guide", "redux://guide/index", "redux://guide/http-access"} {
		resp, body := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":4,"method":"resources/read","params":{"uri":"`+uri+`"}}`)
		if resp.StatusCode != http.StatusOK || !strings.Contains(string(body), `"contents"`) {
			t.Fatalf("resources/read %s failed: %d %s", uri, resp.StatusCode, body)
		}
	}
	// Missing guide section returns JSON-RPC -32002.
	_, missBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":5,"method":"resources/read","params":{"uri":"redux://guide/missing"}}`)
	if !strings.Contains(string(missBody), `-32002`) {
		t.Fatalf("missing guide section = %s, want -32002", missBody)
	}

	// 7. tools/list contains all 6 built-in tools + custom_echo, with preview_frame_data schema.
	_, listBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":6,"method":"tools/list"}`)
	for _, toolName := range []string{"codecell_status", "codecell_instances", "codecell_guide", "codecell_run", "preview_frame", "preview_frame_data", "custom_echo"} {
		if !strings.Contains(string(listBody), `"`+toolName+`"`) {
			t.Fatalf("tools/list missing %q: %s", toolName, listBody)
		}
	}
	var listRPC struct {
		Result struct {
			Tools []MCPTool `json:"tools"`
		} `json:"result"`
	}
	if err := json.Unmarshal(listBody, &listRPC); err != nil {
		t.Fatalf("decode tools/list: %v", err)
	}
	var frameDataTool *MCPTool
	for i := range listRPC.Result.Tools {
		if listRPC.Result.Tools[i].Name == "preview_frame_data" {
			frameDataTool = &listRPC.Result.Tools[i]
			break
		}
	}
	if frameDataTool == nil {
		t.Fatal("preview_frame_data missing from parsed tools/list")
	}
	props, _ := frameDataTool.InputSchema["properties"].(map[string]any)
	for _, argName := range []string{
		"seconds", "beat", "fromSeconds", "toSeconds", "fromBeat", "toBeat",
		"fps", "stepSeconds", "stepBeats", "maxFrames", "visibleOnly",
		"lineIndices", "lineIds", "include", "previewId", "instanceId",
	} {
		if _, ok := props[argName]; !ok {
			t.Fatalf("preview_frame_data schema missing property %q: %#v", argName, props)
		}
	}
	includeSchema, _ := props["include"].(map[string]any)
	includeItems, _ := includeSchema["items"].(map[string]any)
	includeEnum, _ := includeItems["enum"].([]any)
	wantInclude := []string{"lines", "notes", "events", "timing"}
	if len(includeEnum) != len(wantInclude) {
		t.Fatalf("preview_frame_data include enum = %#v, want %v", includeEnum, wantInclude)
	}
	for i, want := range wantInclude {
		if includeEnum[i] != want {
			t.Fatalf("preview_frame_data include enum[%d] = %#v, want %q", i, includeEnum[i], want)
		}
	}

	// 8. tools/call for built-in tools & custom tool.
	_, statusToolBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"codecell_status","arguments":{}}}`)
	if !strings.Contains(string(statusToolBody), `"mcp-win"`) {
		t.Fatalf("codecell_status = %s", statusToolBody)
	}
	_, instToolBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"codecell_instances","arguments":{}}}`)
	if !strings.Contains(string(instToolBody), `"activeInstanceId"`) {
		t.Fatalf("codecell_instances = %s", instToolBody)
	}
	_, guideToolBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"codecell_guide","arguments":{"section":"result-envelope"}}}`)
	if !strings.Contains(string(guideToolBody), `Returns structured JSON.`) {
		t.Fatalf("codecell_guide = %s", guideToolBody)
	}
	_, runToolBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":10,"method":"tools/call","params":{"name":"codecell_run","arguments":{"source":"return 42;","instanceId":"mcp-win"}}}`)
	if !strings.Contains(string(runToolBody), `return 42;`) {
		t.Fatalf("codecell_run = %s", runToolBody)
	}
	_, customBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":11,"method":"tools/call","params":{"name":"custom_echo","arguments":{"msg":"hi"}}}`)
	if !strings.Contains(string(customBody), `echo:hi`) {
		t.Fatalf("custom_echo = %s", customBody)
	}

	// 9. preview_frame returns image block + text metadata block without dataUrl.
	_, frameBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":12,"method":"tools/call","params":{"name":"preview_frame","arguments":{"seconds":2}}}`)
	var frameRPC struct {
		Result MCPToolResult `json:"result"`
	}
	if err := json.Unmarshal(frameBody, &frameRPC); err != nil {
		t.Fatalf("decode preview_frame: %v: %s", err, frameBody)
	}
	if frameRPC.Result.IsError || len(frameRPC.Result.Content) != 2 {
		t.Fatalf("preview_frame result = %#v", frameRPC.Result)
	}
	if frameRPC.Result.Content[0].Type != "image" || frameRPC.Result.Content[0].MimeType != "image/png" || frameRPC.Result.Content[0].Data != testPNGBase64 {
		t.Fatalf("preview_frame image block = %#v", frameRPC.Result.Content[0])
	}
	if frameRPC.Result.Content[1].Type != "text" || !strings.Contains(frameRPC.Result.Content[1].Text, `"chart-mcp"`) || strings.Contains(frameRPC.Result.Content[1].Text, "dataUrl") {
		t.Fatalf("preview_frame text metadata block = %#v", frameRPC.Result.Content[1])
	}

	// 9b. preview_frame_data strips instanceId and returns structured JSON text content + structuredContent.
	_, frameDataBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":13,"method":"tools/call","params":{"name":"preview_frame_data","arguments":{"fromSeconds":1,"toSeconds":3,"fps":10,"visibleOnly":true,"lineIndices":[0,1],"include":["lines","notes","events","timing"],"previewId":"pv-1","instanceId":"mcp-win"}}}`)
	var frameDataRPC struct {
		Result MCPToolResult `json:"result"`
	}
	if err := json.Unmarshal(frameDataBody, &frameDataRPC); err != nil {
		t.Fatalf("decode preview_frame_data: %v: %s", err, frameDataBody)
	}
	if frameDataRPC.Result.IsError || len(frameDataRPC.Result.Content) != 1 || frameDataRPC.Result.Content[0].Type != "text" {
		t.Fatalf("preview_frame_data result = %#v", frameDataRPC.Result)
	}
	var parsedFrameData map[string]any
	if err := json.Unmarshal([]byte(frameDataRPC.Result.Content[0].Text), &parsedFrameData); err != nil {
		t.Fatalf("preview_frame_data text is not valid JSON: %v: %s", err, frameDataRPC.Result.Content[0].Text)
	}
	if parsedFrameData["chartFingerprint"] != "chart-mcp" {
		t.Fatalf("preview_frame_data parsed = %#v", parsedFrameData)
	}
	echoParams, _ := parsedFrameData["echoParams"].(map[string]any)
	if _, leaked := echoParams["instanceId"]; leaked {
		t.Fatalf("preview_frame_data leaked instanceId into cell.frameData: %#v", echoParams)
	}
	if echoParams["previewId"] != "pv-1" || echoParams["fps"] != float64(10) {
		t.Fatalf("preview_frame_data forwarded params = %#v", echoParams)
	}
	structured, _ := frameDataRPC.Result.StructuredContent.(map[string]any)
	if structured["chartFingerprint"] != "chart-mcp" {
		t.Fatalf("preview_frame_data structuredContent = %#v", frameDataRPC.Result.StructuredContent)
	}

	// 9c. preview_frame_data accepts omitted arguments and forwards an empty object.
	_, emptyArgsBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":14,"method":"tools/call","params":{"name":"preview_frame_data"}}`)
	var emptyArgsRPC struct {
		Result MCPToolResult `json:"result"`
	}
	if err := json.Unmarshal(emptyArgsBody, &emptyArgsRPC); err != nil {
		t.Fatalf("decode omitted-args preview_frame_data: %v: %s", err, emptyArgsBody)
	}
	if emptyArgsRPC.Result.IsError {
		t.Fatalf("omitted-args preview_frame_data failed: %#v", emptyArgsRPC.Result)
	}
	emptyStructured, _ := emptyArgsRPC.Result.StructuredContent.(map[string]any)
	if emptyEcho, ok := emptyStructured["echoParams"].(map[string]any); !ok || len(emptyEcho) != 0 {
		t.Fatalf("omitted-args echoParams = %#v, want empty object", emptyStructured["echoParams"])
	}

	// 10. DELETE /mcp returns 204 No Content.
	delReq, _ := http.NewRequest(http.MethodDelete, ts.URL+"/mcp", nil)
	delReq.Header.Set(mcpSessionHeader, sessionID)
	delResp, err := http.DefaultClient.Do(delReq)
	if err != nil {
		t.Fatal(err)
	}
	delResp.Body.Close()
	if delResp.StatusCode != http.StatusNoContent {
		t.Fatalf("DELETE /mcp status = %d, want 204", delResp.StatusCode)
	}
}

func TestMCPCancelledNotificationPropagatesCancelFrameToBridge(t *testing.T) {
	_, ts := startTestCellServer(t)
	bridge := dialBridge(t, ts.URL, "mcp-cancel-win", true)

	initResp, _ := postMCP(t, ts.URL, "", `{"jsonrpc":"2.0","id":1,"method":"initialize"}`)
	sessionID := initResp.Header.Get(mcpSessionHeader)

	callDone := make(chan []byte, 1)
	go func() {
		_, body := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":"slow-42","method":"tools/call","params":{"name":"codecell_run","arguments":{"source":"hang()"}}}`)
		callDone <- body
	}()

	reqFrame := bridge.readJSON(t, 2*time.Second)
	if reqFrame["type"] != "request" {
		t.Fatalf("expected request frame, got %#v", reqFrame)
	}

	// Send notifications/cancelled for requestId "slow-42".
	cancelResp, _ := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":"slow-42","reason":"user aborted"}}`)
	if cancelResp.StatusCode != http.StatusAccepted {
		t.Fatalf("notifications/cancelled status = %d, want 202", cancelResp.StatusCode)
	}

	cancelFrame := bridge.readJSON(t, 2*time.Second)
	if cancelFrame["type"] != "cancel" || cancelFrame["id"] != reqFrame["id"] {
		t.Fatalf("bridge cancel frame = %#v, want cancel for id %v", cancelFrame, reqFrame["id"])
	}

	callBody := <-callDone
	if !strings.Contains(string(callBody), `"error"`) {
		t.Fatalf("cancelled tool call response = %s, want JSON-RPC error", callBody)
	}
}

func TestMCPPreviewFrameDataErrorsAndCancellation(t *testing.T) {
	_, ts := startTestCellServer(t)
	bridge := dialBridge(t, ts.URL, "mcp-fd-win", true)

	initResp, _ := postMCP(t, ts.URL, "", `{"jsonrpc":"2.0","id":1,"method":"initialize"}`)
	sessionID := initResp.Header.Get(mcpSessionHeader)

	// 1. Non-string instanceId returns isError=true invalid_request without touching bridge.
	_, badInstBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"preview_frame_data","arguments":{"seconds":1,"instanceId":123}}}`)
	var badInstRPC struct {
		Result MCPToolResult `json:"result"`
	}
	if err := json.Unmarshal(badInstBody, &badInstRPC); err != nil {
		t.Fatal(err)
	}
	if !badInstRPC.Result.IsError || !strings.Contains(badInstRPC.Result.Content[0].Text, `"invalid_request"`) {
		t.Fatalf("bad instanceId result = %#v", badInstRPC.Result)
	}

	// 2. Bridge error returns isError=true with error code preserved.
	go func() {
		req := bridge.readJSON(t, 2*time.Second)
		bridge.sendJSON(t, map[string]any{
			"type": "response",
			"id":   req["id"],
			"response": map[string]any{
				"ok":    false,
				"error": map[string]any{"code": "unavailable", "message": "No chart document is open"},
			},
		})
	}()
	_, errBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"preview_frame_data","arguments":{"seconds":1}}}`)
	var errRPC struct {
		Result MCPToolResult `json:"result"`
	}
	if err := json.Unmarshal(errBody, &errRPC); err != nil {
		t.Fatal(err)
	}
	if !errRPC.Result.IsError || !strings.Contains(errRPC.Result.Content[0].Text, `"unavailable"`) {
		t.Fatalf("bridge error result = %#v", errRPC.Result)
	}

	// 3. Invalid nil value from bridge returns isError=true runtime.
	go func() {
		req := bridge.readJSON(t, 2*time.Second)
		bridge.sendJSON(t, map[string]any{
			"type":     "response",
			"id":       req["id"],
			"response": map[string]any{"ok": true, "value": nil},
		})
	}()
	_, nilBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"preview_frame_data","arguments":{"seconds":1}}}`)
	var nilRPC struct {
		Result MCPToolResult `json:"result"`
	}
	if err := json.Unmarshal(nilBody, &nilRPC); err != nil {
		t.Fatal(err)
	}
	if !nilRPC.Result.IsError || !strings.Contains(nilRPC.Result.Content[0].Text, `"runtime"`) {
		t.Fatalf("nil value result = %#v", nilRPC.Result)
	}

	// 4. notifications/cancelled aborts in-flight preview_frame_data and sends cancel frame to bridge.
	callDone := make(chan []byte, 1)
	go func() {
		_, body := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":"fd-slow","method":"tools/call","params":{"name":"preview_frame_data","arguments":{"fromSeconds":0,"toSeconds":30,"fps":60}}}`)
		callDone <- body
	}()
	reqFrame := bridge.readJSON(t, 2*time.Second)
	inner, _ := reqFrame["request"].(map[string]any)
	if inner["method"] != "cell.frameData" {
		t.Fatalf("forwarded method = %#v, want cell.frameData", inner["method"])
	}
	cancelResp, _ := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":"fd-slow"}}`)
	if cancelResp.StatusCode != http.StatusAccepted {
		t.Fatalf("cancel notification status = %d, want 202", cancelResp.StatusCode)
	}
	cancelFrame := bridge.readJSON(t, 2*time.Second)
	if cancelFrame["type"] != "cancel" || cancelFrame["id"] != reqFrame["id"] {
		t.Fatalf("cancel frame = %#v, want cancel for id %v", cancelFrame, reqFrame["id"])
	}
	callBody := <-callDone
	if !strings.Contains(string(callBody), `"error"`) {
		t.Fatalf("cancelled preview_frame_data response = %s", callBody)
	}
}

func TestMCPStdioDiscoveryLargePayloadConcurrentCancelAndRetry(t *testing.T) {
	_, ts := startTestCellServer(t)
	bridge := dialBridge(t, ts.URL, "stdio-win", true)

	dataDir := t.TempDir()
	dbPath := filepath.Join(dataDir, "redux.db")
	port := ts.Listener.Addr().(*net.TCPAddr).Port
	endpointsPath, err := WriteRuntimeEndpoints(dbPath, RuntimeEndpoints{
		Version: 1,
		PID:     os.Getpid(),
		Port:    47821,
		AIPort:  port,
		APIURL:  "http://127.0.0.1:47821",
		AIURL:   ts.URL,
		MCPURL:  ts.URL + "/mcp",
	})
	if err != nil {
		t.Fatal(err)
	}

	// Ownership guard: a different PID must NOT remove the discovery file.
	RemoveRuntimeEndpointsIfOwned(endpointsPath, os.Getpid()+99999)
	if _, err := os.Stat(endpointsPath); err != nil {
		t.Fatalf("file removed by non-owner PID: %v", err)
	}

	// Pipe live stdio requests including a >64KB payload and concurrent cancel.
	stdinR, stdinW := io.Pipe()
	stdoutR, stdoutW := io.Pipe()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	stdioDone := make(chan error, 1)
	go func() {
		stdioDone <- RunMCPStdio(ctx, MCPStdioConfig{DataDir: dataDir}, stdinR, stdoutW)
		_ = stdoutW.Close()
	}()

	outReader := bufio.NewReader(stdoutR)
	readOut := func() map[string]any {
		t.Helper()
		line, err := outReader.ReadBytes('\n')
		if err != nil {
			t.Fatalf("read stdio output: %v", err)
		}
		var obj map[string]any
		if err := json.Unmarshal(line, &obj); err != nil {
			t.Fatalf("decode stdio json: %v: %s", err, line)
		}
		return obj
	}

	// 1. initialize over discovery file.
	_, _ = io.WriteString(stdinW, `{"jsonrpc":"2.0","id":1,"method":"initialize"}`+"\n")
	initOut := readOut()
	if initOut["id"] != float64(1) {
		t.Fatalf("stdio init = %#v", initOut)
	}

	// 2. Large (>64KB) codecell_run request proves no bufio.Scanner 64KB truncation.
	largeSource := "return " + `"` + strings.Repeat("x", 90*1024) + `";`
	largeReq, _ := json.Marshal(map[string]any{
		"jsonrpc": "2.0",
		"id":      2,
		"method":  "tools/call",
		"params": map[string]any{
			"name":      "codecell_run",
			"arguments": map[string]any{"source": largeSource},
		},
	})
	go func() {
		req := bridge.readJSON(t, 3*time.Second)
		bridge.sendJSON(t, map[string]any{
			"type":     "response",
			"id":       req["id"],
			"response": map[string]any{"ok": true, "value": map[string]any{"ok": true, "value": "large-ok"}},
		})
	}()
	_, _ = stdinW.Write(append(largeReq, '\n'))
	largeOut := readOut()
	if largeOut["id"] != float64(2) || !strings.Contains(mustJSON(largeOut), "large-ok") {
		t.Fatalf("stdio large output = %#v", largeOut)
	}

	// 3. Slow call interrupted concurrently by notifications/cancelled on stdin.
	_, _ = io.WriteString(stdinW, `{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"codecell_run","arguments":{"source":"slow()"}}}`+"\n")
	slowBridgeReq := bridge.readJSON(t, 2*time.Second)
	_, _ = io.WriteString(stdinW, `{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":3}}`+"\n")
	cancelFrame := bridge.readJSON(t, 2*time.Second)
	if cancelFrame["type"] != "cancel" || cancelFrame["id"] != slowBridgeReq["id"] {
		t.Fatalf("stdio concurrent cancel frame = %#v", cancelFrame)
	}
	slowOut := readOut()
	if slowOut["id"] != float64(3) || slowOut["error"] == nil {
		t.Fatalf("stdio cancelled call output = %#v", slowOut)
	}

	_ = stdinW.Close()
	if err := <-stdioDone; err != nil {
		t.Fatalf("RunMCPStdio returned error: %v", err)
	}

	// 4. Unreachable endpoint returns -32000 for requests and nothing for notifications.
	closedListener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	deadAddr := closedListener.Addr().String()
	_ = closedListener.Close()

	var unreachableOut bytes.Buffer
	unreachableInput := strings.NewReader(
		`{"jsonrpc":"2.0","method":"notifications/initialized"}` + "\n" +
			`{"jsonrpc":"2.0","id":99,"method":"ping"}` + "\n",
	)
	if err := RunMCPStdio(context.Background(), MCPStdioConfig{
		MCPURL: "http://" + deadAddr + "/mcp",
	}, unreachableInput, &unreachableOut); err != nil {
		t.Fatalf("unreachable RunMCPStdio error: %v", err)
	}
	lines := strings.Split(strings.TrimSpace(unreachableOut.String()), "\n")
	if len(lines) != 1 || !strings.Contains(lines[0], `-32000`) || !strings.Contains(lines[0], `"id":99`) {
		t.Fatalf("unreachable output = %q", unreachableOut.String())
	}

	// 5. Re-read discovery file on disconnect and retry once.
	retryDir := t.TempDir()
	retryDB := filepath.Join(retryDir, "redux.db")
	retryEndpoints, err := WriteRuntimeEndpoints(retryDB, RuntimeEndpoints{
		Version: 1,
		PID:     os.Getpid(),
		AIPort:  1,
		MCPURL:  "http://" + deadAddr + "/mcp",
	})
	if err != nil {
		t.Fatal(err)
	}
	// First request hits deadAddr, fails, re-reads retryEndpoints? Write live URL right before request runs via custom client hook!
	switched := false
	retryClient := &http.Client{
		Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
			if !switched && strings.Contains(req.URL.Host, deadAddr) {
				switched = true
				_, _ = WriteRuntimeEndpoints(retryDB, RuntimeEndpoints{
					Version: 1,
					PID:     os.Getpid(),
					AIPort:  port,
					MCPURL:  ts.URL + "/mcp",
				})
				return nil, io.ErrUnexpectedEOF
			}
			return http.DefaultTransport.RoundTrip(req)
		}),
	}
	var retryOut bytes.Buffer
	if err := RunMCPStdio(context.Background(), MCPStdioConfig{
		EndpointsFile: retryEndpoints,
		HTTPClient:    retryClient,
	}, strings.NewReader(`{"jsonrpc":"2.0","id":7,"method":"ping"}`+"\n"), &retryOut); err != nil {
		t.Fatalf("retry RunMCPStdio error: %v", err)
	}
	if !strings.Contains(retryOut.String(), `"result":{}`) {
		t.Fatalf("retry stdio output = %q, want ping result", retryOut.String())
	}

	// Owner PID removes discovery file cleanly.
	RemoveRuntimeEndpointsIfOwned(endpointsPath, os.Getpid())
	if _, err := os.Stat(endpointsPath); !os.IsNotExist(err) {
		t.Fatalf("owner did not remove discovery file: %v", err)
	}
}

func TestMCPStdioHandlesResponsesAbove4MiBAndRejectsOversizedCleanly(t *testing.T) {
	_, ts := startTestCellServer(t)
	bridge := dialBridge(t, ts.URL, "stdio-big-win", true)

	// 1. A 2.5 MiB frame-data payload expands to >5 MiB in the MCP JSON-RPC envelope
	//    (text + structuredContent) and must round-trip cleanly without 4 MiB truncation.
	largeBlob := strings.Repeat("A", 2_500_000)
	go func() {
		req := bridge.readJSON(t, 3*time.Second)
		bridge.sendJSON(t, map[string]any{
			"type": "response",
			"id":   req["id"],
			"response": map[string]any{
				"ok": true,
				"value": map[string]any{
					"chartFingerprint": "fp-large",
					"blob":             largeBlob,
				},
			},
		})
	}()

	var largeOut bytes.Buffer
	largeInput := strings.NewReader(
		`{"jsonrpc":"2.0","id":101,"method":"tools/call","params":{"name":"preview_frame_data","arguments":{"fromSeconds":0,"toSeconds":30,"fps":60}}}` + "\n",
	)
	if err := RunMCPStdio(context.Background(), MCPStdioConfig{
		MCPURL: ts.URL + "/mcp",
	}, largeInput, &largeOut); err != nil {
		t.Fatalf("RunMCPStdio >4MiB failed: %v", err)
	}
	if largeOut.Len() <= cellMaxBody {
		t.Fatalf("expected MCP response > %d bytes, got %d", cellMaxBody, largeOut.Len())
	}
	var largeResp struct {
		ID     int           `json:"id"`
		Result MCPToolResult `json:"result"`
	}
	if err := json.Unmarshal(bytes.TrimSpace(largeOut.Bytes()), &largeResp); err != nil {
		t.Fatalf("RunMCPStdio >4MiB produced invalid JSON: %v", err)
	}
	if largeResp.ID != 101 || largeResp.Result.IsError {
		t.Fatalf("unexpected large response: id=%d isError=%v", largeResp.ID, largeResp.Result.IsError)
	}
	var parsedVal map[string]any
	if err := json.Unmarshal([]byte(largeResp.Result.Content[0].Text), &parsedVal); err != nil {
		t.Fatalf("large response text is not valid JSON: %v", err)
	}
	if parsedVal["blob"] != largeBlob {
		t.Fatalf("large response blob length = %d, want %d", len(stringField(parsedVal, "blob")), len(largeBlob))
	}

	// 2. A response exceeding MaxResponseBytes emits a valid JSON-RPC error instead of truncated JSON.
	go func() {
		req := bridge.readJSON(t, 3*time.Second)
		bridge.sendJSON(t, map[string]any{
			"type": "response",
			"id":   req["id"],
			"response": map[string]any{
				"ok":    true,
				"value": map[string]any{"blob": strings.Repeat("B", 4096)},
			},
		})
	}()

	var capOut bytes.Buffer
	capInput := strings.NewReader(
		`{"jsonrpc":"2.0","id":102,"method":"tools/call","params":{"name":"preview_frame_data","arguments":{"seconds":1}}}` + "\n",
	)
	if err := RunMCPStdio(context.Background(), MCPStdioConfig{
		MCPURL:           ts.URL + "/mcp",
		MaxResponseBytes: 512,
	}, capInput, &capOut); err != nil {
		t.Fatalf("RunMCPStdio cap test failed: %v", err)
	}
	var capResp struct {
		JSONRPC string        `json:"jsonrpc"`
		ID      int           `json:"id"`
		Error   *jsonRPCError `json:"error"`
	}
	if err := json.Unmarshal(bytes.TrimSpace(capOut.Bytes()), &capResp); err != nil {
		t.Fatalf("oversized stdio response wrote invalid JSON: %v: %q", err, capOut.String())
	}
	if capResp.ID != 102 || capResp.Error == nil || capResp.Error.Code != jsonRPCServerError {
		t.Fatalf("oversized stdio response = %#v, want -32000 error for id 102", capResp)
	}
	if !strings.Contains(capResp.Error.Message, "exceeded 512 bytes") {
		t.Fatalf("oversized stdio error message = %q", capResp.Error.Message)
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}

func mustJSON(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}
