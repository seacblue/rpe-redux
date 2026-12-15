// Contract tests for the embedded MCP 2025-03-26 Streamable HTTP endpoint,
// tool registry, cancellation propagation, discovery file helpers, and stdio
// bridge mode.
package codecell

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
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
			case "chart.schema":
				params, _ := inner["params"].(map[string]any)
				kind, _ := params["kind"].(string)
				if kind == "" {
					kind = "chart"
				}
				bridge.sendJSON(t, map[string]any{
					"type": "response",
					"id":   msg["id"],
					"response": map[string]any{
						"ok": true,
						"value": map[string]any{
							"id":         kind,
							"version":    kind + "@1",
							"jsonSchema": map[string]any{"required": []any{}},
							"examples":   []any{},
							"notes":      []any{},
						},
					},
				})
			case "chart.inspect":
				bridge.sendJSON(t, map[string]any{
					"type": "response",
					"id":   msg["id"],
					"response": map[string]any{
						"ok": true,
						"value": map[string]any{
							"chartFingerprint": "chart-mcp",
							"issues":           []any{},
							"peak":             0.0,
							"counts":           map[string]any{},
						},
					},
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
			case "media.render":
				bridge.sendJSON(t, map[string]any{
					"type": "response",
					"id":   msg["id"],
					"response": map[string]any{
						"ok": true,
						"value": map[string]any{
							"id":       "media-1",
							"kind":     "frame",
							"status":   "queued",
							"progress": 0.0,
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

	// 6. resources/list and resources/templates/list conform strictly to 2025-03-26 (no 2025-06-18 title).
	_, resListBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":31,"method":"resources/list"}`)
	if strings.Contains(string(resListBody), `"title"`) {
		t.Fatalf("resources/list leaked 2025-06-18 title field: %s", resListBody)
	}
	_, tplBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":3,"method":"resources/templates/list"}`)
	if !strings.Contains(string(tplBody), "redux://guide/{section}") || strings.Contains(string(tplBody), `"title"`) {
		t.Fatalf("templates = %s", tplBody)
	}
	for _, uri := range []string{"redux://status", "redux://instances", "redux://guide", "redux://guide/index", "redux://guide/http-access", "redux://schema/chart", "redux://schema/transaction", "redux://schema/script"} {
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

	// 7. tools/list contains the 6 built-in tools + custom_echo,
	//    and every property defines an explicit type or anyOf JSON Schema.
	_, listBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":6,"method":"tools/list"}`)
	for _, toolName := range []string{"codecell_status", "codecell_instances", "codecell_guide", "codecell_run", "preview_frame", "preview_frame_data", "media", "chart_inspect", "extension_scripts", "custom_echo"} {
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
	for _, tool := range listRPC.Result.Tools {
		props, _ := tool.InputSchema["properties"].(map[string]any)
		for propName, rawProp := range props {
			propSchema, _ := rawProp.(map[string]any)
			_, hasType := propSchema["type"]
			_, hasAnyOf := propSchema["anyOf"]
			if !hasType && !hasAnyOf {
				t.Fatalf("tool %q property %q lacks explicit type/anyOf: %#v", tool.Name, propName, propSchema)
			}
		}
	}

	// 8. tools/call for built-in tools & custom tool (no 2025-06-18 structuredContent).
	_, statusToolBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"codecell_status","arguments":{}}}`)
	var statusToolRPC struct {
		Result MCPToolResult `json:"result"`
	}
	if err := json.Unmarshal(statusToolBody, &statusToolRPC); err != nil {
		t.Fatalf("decode codecell_status: %v: %s", err, statusToolBody)
	}
	if len(statusToolRPC.Result.Content) != 1 || !strings.Contains(statusToolRPC.Result.Content[0].Text, `"mcp-win"`) || strings.Contains(string(statusToolBody), `"structuredContent"`) {
		t.Fatalf("codecell_status = %s", statusToolBody)
	}
	_, instToolBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"codecell_instances","arguments":{}}}`)
	var instToolRPC struct {
		Result MCPToolResult `json:"result"`
	}
	if err := json.Unmarshal(instToolBody, &instToolRPC); err != nil {
		t.Fatalf("decode codecell_instances: %v: %s", err, instToolBody)
	}
	if len(instToolRPC.Result.Content) != 1 || !strings.Contains(instToolRPC.Result.Content[0].Text, `"activeInstanceId"`) || strings.Contains(string(instToolBody), `"structuredContent"`) {
		t.Fatalf("codecell_instances = %s", instToolBody)
	}
	_, guideToolBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"codecell_guide","arguments":{"section":"result-envelope"}}}`)
	if !strings.Contains(string(guideToolBody), `Returns structured JSON.`) {
		t.Fatalf("codecell_guide = %s", guideToolBody)
	}
	_, runToolBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":10,"method":"tools/call","params":{"name":"codecell_run","arguments":{"source":"return 42;","instanceId":"mcp-win"}}}`)
	if !strings.Contains(string(runToolBody), `return 42;`) || strings.Contains(string(runToolBody), `"structuredContent"`) {
		t.Fatalf("codecell_run = %s", runToolBody)
	}
	_, customBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":11,"method":"tools/call","params":{"name":"custom_echo","arguments":{"msg":"hi"}}}`)
	if !strings.Contains(string(customBody), `echo:hi`) {
		t.Fatalf("custom_echo = %s", customBody)
	}

	// 9. preview_frame returns image block + text metadata block without dataUrl or structuredContent.
	_, frameBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":12,"method":"tools/call","params":{"name":"preview_frame","arguments":{"seconds":2}}}`)
	if strings.Contains(string(frameBody), `"structuredContent"`) {
		t.Fatalf("preview_frame leaked structuredContent: %s", frameBody)
	}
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

	// 9b. preview_frame_data returns JSON text without 2025-06-18 structuredContent and strips instanceId.
	_, frameDataBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":13,"method":"tools/call","params":{"name":"preview_frame_data","arguments":{"fromSeconds":1,"toSeconds":2,"fps":10,"previewId":"pv-1","instanceId":"mcp-win"}}}`)
	if strings.Contains(string(frameDataBody), `"structuredContent"`) {
		t.Fatalf("preview_frame_data leaked structuredContent: %s", frameDataBody)
	}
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
		t.Fatalf("parse preview_frame_data text: %v", err)
	}
	if parsedFrameData["chartFingerprint"] != "chart-mcp" {
		t.Fatalf("preview_frame_data payload = %#v", parsedFrameData)
	}
	echoParams, _ := parsedFrameData["echoParams"].(map[string]any)
	if _, leaked := echoParams["instanceId"]; leaked {
		t.Fatalf("preview_frame_data leaked instanceId into cell.frameData: %#v", echoParams)
	}
	if echoParams["previewId"] != "pv-1" || echoParams["fps"] != float64(10) {
		t.Fatalf("preview_frame_data forwarded params = %#v", echoParams)
	}

	// 9c. media routes the render action through the shared job bridge.
	_, mediaBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":13,"method":"tools/call","params":{"name":"media","arguments":{"action":"render","kind":"frame","request":{"seconds":1},"instanceId":"mcp-win"}}}`)
	if !strings.Contains(string(mediaBody), "queued") || !strings.Contains(string(mediaBody), "media-1") {
		t.Fatalf("media render = %s", mediaBody)
	}
	_, inspectBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":13,"method":"tools/call","params":{"name":"chart_inspect","arguments":{"checks":{"overlap":true},"instanceId":"mcp-win"}}}`)
	if !strings.Contains(string(inspectBody), "chart-mcp") {
		t.Fatalf("chart_inspect = %s", inspectBody)
	}

	// 9d. preview_frame_data accepts omitted arguments and forwards an empty object.
	_, emptyArgsBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":14,"method":"tools/call","params":{"name":"preview_frame_data"}}`)
	var emptyArgsRPC struct {
		Result MCPToolResult `json:"result"`
	}
	if err := json.Unmarshal(emptyArgsBody, &emptyArgsRPC); err != nil {
		t.Fatalf("decode omitted-args preview_frame_data: %v: %s", err, emptyArgsBody)
	}
	if emptyArgsRPC.Result.IsError || len(emptyArgsRPC.Result.Content) != 1 {
		t.Fatalf("omitted-args preview_frame_data failed: %#v", emptyArgsRPC.Result)
	}
	var parsedEmpty map[string]any
	if err := json.Unmarshal([]byte(emptyArgsRPC.Result.Content[0].Text), &parsedEmpty); err != nil {
		t.Fatalf("parse omitted-args preview_frame_data text: %v", err)
	}
	if emptyEcho, ok := parsedEmpty["echoParams"].(map[string]any); !ok || len(emptyEcho) != 0 {
		t.Fatalf("omitted-args preview_frame_data echoParams = %#v", parsedEmpty["echoParams"])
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

func TestMCPCancelIsSessionScopedAndSessionlessInflightKeysDoNotCollide(t *testing.T) {
	srv, ts := startTestCellServer(t)
	bridge := dialBridge(t, ts.URL, "mcp-iso-win", true)

	initA, _ := postMCP(t, ts.URL, "", `{"jsonrpc":"2.0","id":1,"method":"initialize"}`)
	sessionA := initA.Header.Get(mcpSessionHeader)
	initB, _ := postMCP(t, ts.URL, "", `{"jsonrpc":"2.0","id":1,"method":"initialize"}`)
	sessionB := initB.Header.Get(mcpSessionHeader)
	if sessionA == "" || sessionB == "" || sessionA == sessionB {
		t.Fatalf("expected distinct session IDs, got %q and %q", sessionA, sessionB)
	}

	// Start request id=1 on session A.
	callADone := make(chan []byte, 1)
	go func() {
		_, body := postMCP(t, ts.URL, sessionA, `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"codecell_run","arguments":{"source":"a()"}}}`)
		callADone <- body
	}()
	reqA := bridge.readJSON(t, 2*time.Second)

	// Session B cancelling id=1 and a sessionless cancel of id=1 must NOT cancel session A.
	postMCP(t, ts.URL, sessionB, `{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":1}}`)
	postMCP(t, ts.URL, "", `{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":1}}`)

	select {
	case body := <-callADone:
		t.Fatalf("session A request was killed by another session's cancel: %s", body)
	case <-time.After(120 * time.Millisecond):
	}

	// Session A can still finish cleanly.
	bridge.sendJSON(t, map[string]any{
		"type":     "response",
		"id":       reqA["id"],
		"response": map[string]any{"ok": true, "value": map[string]any{"ok": true, "value": "a-survived"}},
	})
	bodyA := <-callADone
	if !strings.Contains(string(bodyA), "a-survived") {
		t.Fatalf("session A result = %s", bodyA)
	}

	// Two concurrent sessionless calls sharing id=1 must receive unique inflight keys
	// so neither overwrites nor prematurely removes the other's tracking entry.
	ctx1, cancel1 := context.WithCancel(context.Background())
	ctx2, cancel2 := context.WithCancel(context.Background())
	defer cancel1()
	defer cancel2()
	cleanup1 := srv.trackMCPInflight("", json.RawMessage("1"), cancel1)
	cleanup2 := srv.trackMCPInflight("", json.RawMessage("1"), cancel2)

	srv.mcpMu.Lock()
	inflightCount := len(srv.mcpInflight)
	srv.mcpMu.Unlock()
	if inflightCount != 2 {
		t.Fatalf("sessionless inflight count = %d, want 2", inflightCount)
	}

	cleanup1()
	srv.mcpMu.Lock()
	afterFirst := len(srv.mcpInflight)
	srv.mcpMu.Unlock()
	if afterFirst != 1 {
		t.Fatalf("inflight count after first cleanup = %d, want 1", afterFirst)
	}

	// CloseAll cancels the remaining sessionless call cleanly.
	srv.cancelAllMCPInflight()
	if ctx1.Err() != nil {
		t.Fatal("cleaned-up request 1 should not have been cancelled")
	}
	if ctx2.Err() == nil {
		t.Fatal("remaining sessionless request 2 was not cancelled by cancelAllMCPInflight")
	}
	cleanup2()
}

func TestMCPSessionTTLEvictionMaxCapacityAndBatchLimit(t *testing.T) {
	srv, ts := startTestCellServer(t)

	current := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	srv.mcpMu.Lock()
	srv.nowFunc = func() time.Time { return current }
	srv.mcpSessionTTL = 10 * time.Second
	srv.mcpMaxSessions = 3
	srv.mcpMu.Unlock()

	// Create 4 sessions -> capacity cap evicts the oldest so at most 3 remain.
	var ids []string
	for i := 0; i < 4; i++ {
		current = current.Add(1 * time.Second)
		resp, _ := postMCP(t, ts.URL, "", `{"jsonrpc":"2.0","id":1,"method":"initialize"}`)
		ids = append(ids, resp.Header.Get(mcpSessionHeader))
	}
	srv.mcpMu.Lock()
	count := len(srv.mcpSessions)
	_, firstPresent := srv.mcpSessions[ids[0]]
	srv.mcpMu.Unlock()
	if count != 3 || firstPresent {
		t.Fatalf("after capacity cap: count=%d firstPresent=%v, want 3 and false", count, firstPresent)
	}

	// Advance past TTL and send a request -> expired idle sessions are pruned.
	current = current.Add(30 * time.Second)
	postMCP(t, ts.URL, "", `{"jsonrpc":"2.0","id":2,"method":"ping"}`)
	srv.mcpMu.Lock()
	remaining := len(srv.mcpSessions)
	srv.mcpMu.Unlock()
	if remaining != 0 {
		t.Fatalf("expired sessions remaining = %d, want 0", remaining)
	}

	// Oversized JSON-RPC batch (> mcpMaxBatchSize) is rejected with 400 invalid_request.
	items := make([]string, mcpMaxBatchSize+1)
	for i := range items {
		items[i] = fmt.Sprintf(`{"jsonrpc":"2.0","id":%d,"method":"ping"}`, i+1)
	}
	batchResp, batchBody := postMCP(t, ts.URL, "", "["+strings.Join(items, ",")+"]")
	if batchResp.StatusCode != http.StatusBadRequest || !strings.Contains(string(batchBody), `-32600`) {
		t.Fatalf("oversized batch = %d %s, want 400 -32600", batchResp.StatusCode, batchBody)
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

	// 1. A >4 MiB codecell_run response round-trips cleanly without 4 MiB truncation.
	largeBlob := strings.Repeat("A", 4_500_000)
	go func() {
		req := bridge.readJSON(t, 3*time.Second)
		bridge.sendJSON(t, map[string]any{
			"type": "response",
			"id":   req["id"],
			"response": map[string]any{
				"ok": true,
				"value": map[string]any{
					"ok":    true,
					"value": map[string]any{"blob": largeBlob},
					"logs":  []any{},
				},
			},
		})
	}()

	var largeOut bytes.Buffer
	largeInput := strings.NewReader(
		`{"jsonrpc":"2.0","id":101,"method":"tools/call","params":{"name":"codecell_run","arguments":{"source":"return big;"}}}` + "\n",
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
	var parsedEnvelope map[string]any
	if err := json.Unmarshal([]byte(largeResp.Result.Content[0].Text), &parsedEnvelope); err != nil {
		t.Fatalf("large response text is not valid JSON: %v", err)
	}
	parsedVal, _ := parsedEnvelope["value"].(map[string]any)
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
				"value": map[string]any{"ok": true, "value": map[string]any{"blob": strings.Repeat("B", 4096)}, "logs": []any{}},
			},
		})
	}()

	var capOut bytes.Buffer
	capInput := strings.NewReader(
		`{"jsonrpc":"2.0","id":102,"method":"tools/call","params":{"name":"codecell_run","arguments":{"source":"return medium;"}}}` + "\n",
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

func TestMCPStdioExitsOnContextCancelCapsLineAndConcurrencyAndDoesNotRetryNonIdempotentRun(t *testing.T) {
	// 1. Context cancellation exits promptly even when stdin stays open and blocked.
	stdinR, stdinW := io.Pipe()
	defer stdinW.Close()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		done <- RunMCPStdio(ctx, MCPStdioConfig{MCPURL: "http://127.0.0.1:1/mcp"}, stdinR, io.Discard)
	}()
	time.Sleep(30 * time.Millisecond)
	cancel()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("RunMCPStdio cancel returned error: %v", err)
		}
	case <-time.After(1 * time.Second):
		t.Fatal("RunMCPStdio hung on blocked stdin after context cancellation")
	}

	// 2. Oversized stdin line returns -32600 without aborting subsequent valid requests.
	_, ts := startTestCellServer(t)
	var lineOut bytes.Buffer
	lineInput := strings.NewReader(
		strings.Repeat("x", 200) + "\n" +
			`{"jsonrpc":"2.0","id":7,"method":"ping"}` + "\n",
	)
	if err := RunMCPStdio(context.Background(), MCPStdioConfig{
		MCPURL:       ts.URL + "/mcp",
		MaxLineBytes: 128,
	}, lineInput, &lineOut); err != nil {
		t.Fatalf("RunMCPStdio MaxLineBytes error: %v", err)
	}
	outLines := strings.Split(strings.TrimSpace(lineOut.String()), "\n")
	if len(outLines) != 2 {
		t.Fatalf("expected 2 output lines, got %d: %q", len(outLines), lineOut.String())
	}
	if !strings.Contains(outLines[0], `-32600`) || !strings.Contains(outLines[0], "exceeded 128 bytes") {
		t.Fatalf("oversized line output = %q", outLines[0])
	}
	if !strings.Contains(outLines[1], `"id":7`) || !strings.Contains(outLines[1], `"result":{}`) {
		t.Fatalf("following ping output = %q", outLines[1])
	}

	// 3. Concurrency limit caps active in-flight HTTP calls while allowing notifications/cancelled through.
	bridge := dialBridge(t, ts.URL, "stdio-cap-win", true)
	capInR, capInW := io.Pipe()
	capOutR, capOutW := io.Pipe()
	capDone := make(chan error, 1)
	go func() {
		capDone <- RunMCPStdio(context.Background(), MCPStdioConfig{
			MCPURL:        ts.URL + "/mcp",
			MaxConcurrent: 1,
		}, capInR, capOutW)
		_ = capOutW.Close()
	}()
	capReader := bufio.NewReader(capOutR)
	_, _ = io.WriteString(capInW, `{"jsonrpc":"2.0","id":1,"method":"initialize"}`+"\n")
	if _, err := capReader.ReadBytes('\n'); err != nil {
		t.Fatal(err)
	}
	// Occupy the single worker slot with a slow call, then cancel it while queue is full.
	_, _ = io.WriteString(capInW, `{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"codecell_run","arguments":{"source":"slow()"}}}`+"\n")
	slowReq := bridge.readJSON(t, 2*time.Second)
	_, _ = io.WriteString(capInW, `{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":2}}`+"\n")
	cancelFrame := bridge.readJSON(t, 2*time.Second)
	if cancelFrame["type"] != "cancel" || cancelFrame["id"] != slowReq["id"] {
		t.Fatalf("expected cancel frame while worker pool full, got %#v", cancelFrame)
	}
	if _, err := capReader.ReadBytes('\n'); err != nil {
		t.Fatal(err)
	}
	_ = capInW.Close()
	if err := <-capDone; err != nil {
		t.Fatalf("bounded concurrency stdio returned error: %v", err)
	}

	// 4. Mid-flight disconnect on a transmitted non-idempotent codecell_run must NOT retry.
	var runAttempts int32
	dropServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&runAttempts, 1)
		hj, ok := w.(http.Hijacker)
		if !ok {
			http.Error(w, "no hijack", http.StatusInternalServerError)
			return
		}
		conn, _, err := hj.Hijack()
		if err == nil {
			_ = conn.Close()
		}
	}))
	defer dropServer.Close()

	var noRetryOut bytes.Buffer
	if err := RunMCPStdio(context.Background(), MCPStdioConfig{
		MCPURL: dropServer.URL + "/mcp",
	}, strings.NewReader(`{"jsonrpc":"2.0","id":55,"method":"tools/call","params":{"name":"codecell_run","arguments":{"source":"mutate()"}}}`+"\n"), &noRetryOut); err != nil {
		t.Fatalf("no-retry stdio error: %v", err)
	}
	if got := atomic.LoadInt32(&runAttempts); got != 1 {
		t.Fatalf("transmitted codecell_run attempts = %d, want 1 (must not blindly retry)", got)
	}
	if !strings.Contains(noRetryOut.String(), `"id":55`) || !strings.Contains(noRetryOut.String(), `-32000`) {
		t.Fatalf("no-retry output = %q", noRetryOut.String())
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
