// Contract tests for the embedded MCP workbench script tools and bridge event
// broadcasting over /mcp and /api/cell/bridge.

package codecell

import (
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"rperedux/server/internal/store"
)

func openTestWorkbenchStore(t *testing.T) *store.Store {
	t.Helper()
	s, err := store.Open(filepath.Join(t.TempDir(), "workbench.db"))
	if err != nil {
		t.Fatalf("open test store: %v", err)
	}
	t.Cleanup(func() { _ = s.Close() })
	return s
}

func callMCPTool(t *testing.T, baseURL, sessionID, name string, arguments map[string]any) MCPToolResult {
	t.Helper()
	payload, err := json.Marshal(map[string]any{
		"jsonrpc": "2.0",
		"id":      name,
		"method":  "tools/call",
		"params": map[string]any{
			"name":      name,
			"arguments": arguments,
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	resp, body := postMCP(t, baseURL, sessionID, string(payload))
	if resp.StatusCode != 200 {
		t.Fatalf("tools/call %s status = %d: %s", name, resp.StatusCode, body)
	}
	var rpc struct {
		Result MCPToolResult `json:"result"`
		Error  *jsonRPCError `json:"error"`
	}
	if err := json.Unmarshal(body, &rpc); err != nil {
		t.Fatalf("decode tools/call %s: %v: %s", name, err, body)
	}
	if rpc.Error != nil {
		t.Fatalf("unexpected json-rpc error for %s: %#v", name, rpc.Error)
	}
	return rpc.Result
}

func TestWorkbenchMCPOfflineReadsAndRegistration(t *testing.T) {
	srv, ts := startTestCellServer(t)
	ws := openTestWorkbenchStore(t)
	srv.SetWorkbenchStore(ws)

	ctx := context.Background()
	if _, _, err := ws.UpsertWorkbenchScript(ctx, store.WorkbenchScriptInput{
		ID:          "wb-global",
		Name:        "Global Pulse",
		Description: "Global helper",
		Scope:       store.WorkbenchScopeGlobal,
		Program:     json.RawMessage(`{"steps":[{"kind":"notice","message":"ok"}]}`),
		Parameters:  json.RawMessage(`[{"name":"rate","type":"number"}]`),
	}); err != nil {
		t.Fatal(err)
	}
	if _, _, err := ws.UpsertWorkbenchScript(ctx, store.WorkbenchScriptInput{
		ID:        "wb-proj",
		Name:      "Project Only",
		Scope:     store.WorkbenchScopeProject,
		ProjectID: "proj-42",
		Program:   json.RawMessage(`{"steps":[]}`),
	}); err != nil {
		t.Fatal(err)
	}

	initResp, _ := postMCP(t, ts.URL, "", `{"jsonrpc":"2.0","id":1,"method":"initialize"}`)
	sessionID := initResp.Header.Get(mcpSessionHeader)

	// Verify all 5 workbench tools are advertised by tools/list.
	_, listBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":2,"method":"tools/list"}`)
	for _, toolName := range []string{
		"workbench_scripts_list",
		"workbench_script_get",
		"workbench_script_compile",
		"workbench_script_save",
		"workbench_script_preview",
	} {
		if !strings.Contains(string(listBody), `"`+toolName+`"`) {
			t.Fatalf("tools/list missing %q: %s", toolName, listBody)
		}
	}

	// Offline reads must be blocked when code-execution-enabled is unset or false.
	disabledList := callMCPTool(t, ts.URL, sessionID, "workbench_scripts_list", map[string]any{"projectId": "proj-42"})
	if !disabledList.IsError || !strings.Contains(disabledList.Content[0].Text, `"disabled"`) {
		t.Fatalf("disabled offline list = %#v, want disabled error", disabledList)
	}
	disabledGet := callMCPTool(t, ts.URL, sessionID, "workbench_script_get", map[string]any{"id": "wb-global"})
	if !disabledGet.IsError || !strings.Contains(disabledGet.Content[0].Text, `"disabled"`) {
		t.Fatalf("disabled offline get = %#v, want disabled error", disabledGet)
	}
	if _, err := ws.PutPreferences(ctx, json.RawMessage(`{"settings":{"code-execution-enabled":false}}`)); err != nil {
		t.Fatal(err)
	}
	explicitlyDisabledList := callMCPTool(t, ts.URL, sessionID, "workbench_scripts_list", map[string]any{})
	if !explicitlyDisabledList.IsError || !strings.Contains(explicitlyDisabledList.Content[0].Text, `"disabled"`) {
		t.Fatalf("explicitly disabled offline list = %#v, want disabled error", explicitlyDisabledList)
	}

	// Enable code-execution-enabled in read mode: offline SQLite reads succeed,
	// while save is rejected by read-only mode even if allowScriptWrite is true.
	if _, err := ws.PutPreferences(ctx, json.RawMessage(`{"settings":{"code-execution-enabled":true,"code-cell-access-mode":"read","code-cell-allow-script-write":true}}`)); err != nil {
		t.Fatal(err)
	}

	// Zero editor bridges connected: list and get now read SQLite directly.
	listRes := callMCPTool(t, ts.URL, sessionID, "workbench_scripts_list", map[string]any{"projectId": "proj-42"})
	if listRes.IsError || len(listRes.Content) != 1 || !strings.Contains(listRes.Content[0].Text, `"wb-global"`) || !strings.Contains(listRes.Content[0].Text, `"wb-proj"`) {
		t.Fatalf("offline list result = %#v", listRes)
	}

	pagedList := callMCPTool(t, ts.URL, sessionID, "workbench_scripts_list", map[string]any{"limit": 1, "offset": 0})
	var pagedPayload struct {
		OK      bool                    `json:"ok"`
		Scripts []store.WorkbenchScript `json:"scripts"`
	}
	if pagedList.IsError || json.Unmarshal([]byte(pagedList.Content[0].Text), &pagedPayload) != nil || !pagedPayload.OK || len(pagedPayload.Scripts) != 1 {
		t.Fatalf("paged offline list result = %#v", pagedList)
	}

	globalOnly := callMCPTool(t, ts.URL, sessionID, "workbench_scripts_list", map[string]any{"scope": "global"})
	if globalOnly.IsError || strings.Contains(globalOnly.Content[0].Text, `"wb-proj"`) || !strings.Contains(globalOnly.Content[0].Text, `"wb-global"`) {
		t.Fatalf("global-only list result = %#v", globalOnly)
	}

	getRes := callMCPTool(t, ts.URL, sessionID, "workbench_script_get", map[string]any{"id": "wb-global"})
	if getRes.IsError || !strings.Contains(getRes.Content[0].Text, `"Global Pulse"`) {
		t.Fatalf("offline get result = %#v", getRes)
	}

	missingRes := callMCPTool(t, ts.URL, sessionID, "workbench_script_get", map[string]any{"id": "missing"})
	if !missingRes.IsError || !strings.Contains(missingRes.Content[0].Text, `"not_found"`) {
		t.Fatalf("missing get result = %#v, want isError + not_found", missingRes)
	}

	// Read mode blocks workbench_script_save even when code-cell-allow-script-write is true.
	readBlockedSave := callMCPTool(t, ts.URL, sessionID, "workbench_script_save", map[string]any{
		"id":    "should-not-exist",
		"name":  "Read Mode Save",
		"steps": []any{},
	})
	if !readBlockedSave.IsError || !strings.Contains(readBlockedSave.Content[0].Text, `"capabilityDenied"`) {
		t.Fatalf("read-mode save = %#v, want capabilityDenied", readBlockedSave)
	}

	// In write mode with allowScriptWrite=true, saving while offline still fails with unavailable and must NOT write SQLite.
	if _, err := ws.PutPreferences(ctx, json.RawMessage(`{"settings":{"code-execution-enabled":true,"code-cell-access-mode":"write","code-cell-allow-script-write":true}}`)); err != nil {
		t.Fatal(err)
	}
	offlineSave := callMCPTool(t, ts.URL, sessionID, "workbench_script_save", map[string]any{
		"id":    "should-not-exist",
		"name":  "Offline Save",
		"steps": []any{},
	})
	if !offlineSave.IsError || !strings.Contains(offlineSave.Content[0].Text, `"unavailable"`) {
		t.Fatalf("offline save = %#v, want unavailable error", offlineSave)
	}
	if _, err := ws.GetWorkbenchScript(ctx, "should-not-exist"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("offline save unexpectedly persisted script: %v", err)
	}
}

func TestWorkbenchMCPSaveAuthorizationBroadcastCompileAndPreview(t *testing.T) {
	srv, ts := startTestCellServer(t)
	ws := openTestWorkbenchStore(t)
	srv.SetWorkbenchStore(ws)
	if _, err := ws.PutPreferences(context.Background(), json.RawMessage(`{"settings":{"code-execution-enabled":true,"code-cell-access-mode":"write","code-cell-allow-script-write":true}}`)); err != nil {
		t.Fatal(err)
	}

	initResp, _ := postMCP(t, ts.URL, "", `{"jsonrpc":"2.0","id":1,"method":"initialize"}`)
	sessionID := initResp.Header.Get(mcpSessionHeader)

	// Connect primary editor bridge + secondary observer bridge to verify broadcast reaches all sockets.
	primary := dialBridge(t, ts.URL, "editor-main", true)
	observer := dialBridge(t, ts.URL, "editor-observer", true)
	primary.sendJSON(t, map[string]any{
		"type":        "hello",
		"label":       "Main Editor",
		"hasDocument": true,
		"codeEnabled": true,
		"focused":     true,
	})
	observer.sendJSON(t, map[string]any{
		"type":        "hello",
		"label":       "Observer Editor",
		"hasDocument": true,
		"codeEnabled": true,
		"focused":     false,
	})

	// Wait until primary is active.
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if srv.statusPayload()["activeInstanceId"] == "editor-main" && srv.statusPayload()["instanceCount"] == 2 {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}

	eventsOnPrimary := make(chan map[string]any, 8)
	eventsOnObserver := make(chan map[string]any, 8)
	stopBridges := make(chan struct{})
	primaryDone := make(chan struct{})
	observerDone := make(chan struct{})

	go func() {
		defer close(observerDone)
		for {
			select {
			case <-stopBridges:
				return
			default:
			}
			opcode, payload, err := observer.readFrame(50 * time.Millisecond)
			if err != nil || opcode != 0x1 {
				continue
			}
			var msg map[string]any
			if err := json.Unmarshal(payload, &msg); err != nil {
				continue
			}
			if msg["type"] == "event" {
				eventsOnObserver <- msg
			}
		}
	}()

	go func() {
		defer close(primaryDone)
		for {
			select {
			case <-stopBridges:
				return
			default:
			}
			opcode, payload, err := primary.readFrame(50 * time.Millisecond)
			if err != nil {
				continue
			}
			if opcode == 0x9 {
				_ = primary.writeMaskedFrame(0xa, payload)
				continue
			}
			if opcode != 0x1 {
				continue
			}
			var msg map[string]any
			if err := json.Unmarshal(payload, &msg); err != nil {
				continue
			}
			if msg["type"] == "event" {
				eventsOnPrimary <- msg
				continue
			}
			if msg["type"] != "request" {
				continue
			}
			inner, _ := msg["request"].(map[string]any)
			method, _ := inner["method"].(string)
			params, _ := inner["params"].(map[string]any)

			switch method {
			case "workbench.authorizeSave":
				name, _ := params["name"].(string)
				if name == "Denied Script" {
					primary.sendJSON(t, map[string]any{
						"type": "response",
						"id":   msg["id"],
						"response": map[string]any{
							"ok": false,
							"error": map[string]any{
								"code":    "capabilityDenied",
								"message": "AI workbench script writes are disabled",
							},
						},
					})
					continue
				}
				if name == "Compile Failed" {
					primary.sendJSON(t, map[string]any{
						"type": "response",
						"id":   msg["id"],
						"response": map[string]any{
							"ok": true,
							"value": map[string]any{
								"ok":         false,
								"authorized": false,
								"canExecute": false,
								"diagnostics": []any{
									map[string]any{"severity": "error", "message": "invalid step"},
								},
								"error": map[string]any{
									"code":    "compile_error",
									"message": "Script did not compile cleanly",
								},
							},
						},
					})
					continue
				}
				if name == "Missing CanExecute" {
					primary.sendJSON(t, map[string]any{
						"type": "response",
						"id":   msg["id"],
						"response": map[string]any{
							"ok": true,
							"value": map[string]any{
								"authorized": true,
							},
						},
					})
					continue
				}
				primary.sendJSON(t, map[string]any{
					"type": "response",
					"id":   msg["id"],
					"response": map[string]any{
						"ok": true,
						"value": map[string]any{
							"ok":         true,
							"authorized": true,
							"canExecute": true,
							"diagnostics": []any{
								map[string]any{"severity": "info", "message": "validated"},
							},
						},
					},
				})
			case "workbench.compile":
				primary.sendJSON(t, map[string]any{
					"type": "response",
					"id":   msg["id"],
					"response": map[string]any{
						"ok": true,
						"value": map[string]any{
							"ok":           true,
							"canExecute":   true,
							"receivedName": params["name"],
							"hasProgram":   params["program"] != nil,
							"diagnostics":  []any{},
							"capabilities": []string{"chart.read", "transaction.commit"},
						},
					},
				})
			case "workbench.preview":
				includeFrame, _ := params["includeFrame"].(bool)
				value := map[string]any{
					"ok":           true,
					"receivedName": params["name"],
					"diff": map[string]any{
						"notesAdded":  4,
						"eventsAdded": 2,
					},
				}
				if includeFrame {
					value["frame"] = map[string]any{
						"seconds":  1.5,
						"width":    320.0,
						"height":   180.0,
						"format":   "png",
						"mimeType": "image/png",
						"dataUrl":  "data:image/png;base64," + testPNGBase64,
					}
				}
				primary.sendJSON(t, map[string]any{
					"type": "response",
					"id":   msg["id"],
					"response": map[string]any{
						"ok":    true,
						"value": value,
					},
				})
			}
		}
	}()
	defer func() {
		close(stopBridges)
		<-primaryDone
		<-observerDone
	}()

	ctx := context.Background()

	// 1. Denied save returns capabilityDenied and MUST NOT touch SQLite.
	deniedRes := callMCPTool(t, ts.URL, sessionID, "workbench_script_save", map[string]any{
		"id":    "denied-id",
		"name":  "Denied Script",
		"steps": []any{map[string]any{"kind": "notice"}},
	})
	if !deniedRes.IsError || !strings.Contains(deniedRes.Content[0].Text, `"capabilityDenied"`) {
		t.Fatalf("denied save = %#v, want isError + capabilityDenied", deniedRes)
	}
	if _, err := ws.GetWorkbenchScript(ctx, "denied-id"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("denied save unexpectedly wrote SQLite: %v", err)
	}

	// 1b. Compile failure or missing canExecute MUST NOT persist to SQLite.
	for _, tc := range []struct {
		id   string
		name string
	}{
		{"compile-failed-id", "Compile Failed"},
		{"missing-can-exec-id", "Missing CanExecute"},
	} {
		failRes := callMCPTool(t, ts.URL, sessionID, "workbench_script_save", map[string]any{
			"id":    tc.id,
			"name":  tc.name,
			"steps": []any{map[string]any{"kind": "notice"}},
		})
		if !failRes.IsError || !strings.Contains(failRes.Content[0].Text, `"compile_error"`) {
			t.Fatalf("%s save = %#v, want isError + compile_error", tc.name, failRes)
		}
		if _, err := ws.GetWorkbenchScript(ctx, tc.id); !errors.Is(err, store.ErrNotFound) {
			t.Fatalf("%s unexpectedly wrote SQLite: %v", tc.name, err)
		}
	}

	// 2. Authorized save (omitting id -> auto-generated) persists to SQLite with origin="ai"
	// and broadcasts workbench_scripts.changed to BOTH bridges.
	saveRes := callMCPTool(t, ts.URL, sessionID, "workbench_script_save", map[string]any{
		"name":        "Arc Sweep",
		"description": "Generates arc notes",
		"scope":       "global",
		"folder":      "Generators",
		"steps":       []any{map[string]any{"kind": "notice", "message": "arc"}},
		"parameters":  map[string]any{"type": "object", "properties": map[string]any{"count": map[string]any{"type": "number"}}},
		"triggers":    []any{map[string]any{"kind": "manual"}},
	})
	if saveRes.IsError || len(saveRes.Content) != 1 {
		t.Fatalf("authorized save = %#v", saveRes)
	}
	var savePayload struct {
		OK          bool                  `json:"ok"`
		Created     bool                  `json:"created"`
		Script      store.WorkbenchScript `json:"script"`
		Diagnostics []map[string]any      `json:"diagnostics"`
	}
	if err := json.Unmarshal([]byte(saveRes.Content[0].Text), &savePayload); err != nil {
		t.Fatalf("decode save payload: %v", err)
	}
	if !savePayload.OK || !savePayload.Created || savePayload.Script.ID == "" || savePayload.Script.Version != 1 || len(savePayload.Diagnostics) != 1 {
		t.Fatalf("save payload = %#v", savePayload)
	}
	savedID := savePayload.Script.ID

	// Verify stored in SQLite with AI origin, object parameters, and triggers.
	stored, err := ws.GetWorkbenchScript(ctx, savedID)
	if err != nil || stored.Name != "Arc Sweep" || stored.Origin != store.WorkbenchOriginAI ||
		string(stored.Triggers) != `[{"kind":"manual"}]` {
		t.Fatalf("stored script = %#v, err = %v", stored, err)
	}

	// Verify BOTH connected bridges received {"type":"event","event":"workbench_scripts.changed",...}.
	for label, ch := range map[string]chan map[string]any{"primary": eventsOnPrimary, "observer": eventsOnObserver} {
		select {
		case evt := <-ch:
			if evt["type"] != "event" || evt["event"] != "workbench_scripts.changed" {
				t.Fatalf("%s event = %#v", label, evt)
			}
			payload, _ := evt["payload"].(map[string]any)
			if payload["action"] != "saved" || payload["id"] != savedID || payload["script"] == nil {
				t.Fatalf("%s event payload = %#v", label, payload)
			}
		case <-time.After(2 * time.Second):
			t.Fatalf("timed out waiting for workbench_scripts.changed event on %s", label)
		}
	}

	// 3. Version conflict on save returns version_conflict error even after authorization.
	conflictRes := callMCPTool(t, ts.URL, sessionID, "workbench_script_save", map[string]any{
		"id":              savedID,
		"name":            "Arc Sweep Stale",
		"program":         map[string]any{"steps": []any{}},
		"expectedVersion": 99,
	})
	if !conflictRes.IsError || !strings.Contains(conflictRes.Content[0].Text, `"version_conflict"`) || !strings.Contains(conflictRes.Content[0].Text, `"currentVersion":1`) {
		t.Fatalf("conflict save = %#v", conflictRes)
	}

	// 4. workbench_script_compile loads by ID from SQLite and forwards to workbench.compile.
	compileRes := callMCPTool(t, ts.URL, sessionID, "workbench_script_compile", map[string]any{
		"id": savedID,
	})
	if compileRes.IsError || !strings.Contains(compileRes.Content[0].Text, `"canExecute":true`) || !strings.Contains(compileRes.Content[0].Text, `"Arc Sweep"`) || !strings.Contains(compileRes.Content[0].Text, `"hasProgram":true`) {
		t.Fatalf("compile by id = %#v", compileRes)
	}

	// 5. workbench_script_preview without frame returns structured diff text block only.
	previewNoFrame := callMCPTool(t, ts.URL, sessionID, "workbench_script_preview", map[string]any{
		"id":           savedID,
		"includeFrame": false,
	})
	if previewNoFrame.IsError || len(previewNoFrame.Content) != 1 || previewNoFrame.Content[0].Type != "text" || !strings.Contains(previewNoFrame.Content[0].Text, `"notesAdded":4`) {
		t.Fatalf("preview without frame = %#v", previewNoFrame)
	}

	// 6. workbench_script_preview with frame.dataUrl returns MCP image block + sanitized text metadata.
	previewWithFrame := callMCPTool(t, ts.URL, sessionID, "workbench_script_preview", map[string]any{
		"id":           savedID,
		"includeFrame": true,
		"seconds":      1.5,
		"width":        320,
		"height":       180,
		"format":       "png",
	})
	if previewWithFrame.IsError || len(previewWithFrame.Content) != 2 {
		t.Fatalf("preview with frame = %#v", previewWithFrame)
	}
	if previewWithFrame.Content[0].Type != "image" || previewWithFrame.Content[0].MimeType != "image/png" || previewWithFrame.Content[0].Data != testPNGBase64 {
		t.Fatalf("preview image block = %#v", previewWithFrame.Content[0])
	}
	if previewWithFrame.Content[1].Type != "text" || !strings.Contains(previewWithFrame.Content[1].Text, `"notesAdded":4`) || strings.Contains(previewWithFrame.Content[1].Text, "dataUrl") {
		t.Fatalf("preview metadata block = %#v", previewWithFrame.Content[1])
	}

	// 7. In read mode with connected bridge: compile/preview succeed while save is denied before SQLite mutation.
	if _, err := ws.PutPreferences(ctx, json.RawMessage(`{"settings":{"code-execution-enabled":true,"code-cell-access-mode":"read","code-cell-allow-script-write":true}}`)); err != nil {
		t.Fatal(err)
	}
	readCompile := callMCPTool(t, ts.URL, sessionID, "workbench_script_compile", map[string]any{"id": savedID})
	if readCompile.IsError {
		t.Fatalf("compile in read mode = %#v, want ok", readCompile)
	}
	readPreview := callMCPTool(t, ts.URL, sessionID, "workbench_script_preview", map[string]any{"id": savedID})
	if readPreview.IsError {
		t.Fatalf("preview in read mode = %#v, want ok", readPreview)
	}
	readSave := callMCPTool(t, ts.URL, sessionID, "workbench_script_save", map[string]any{
		"id":    "read-mode-blocked-connected",
		"name":  "Blocked In Read",
		"steps": []any{map[string]any{"kind": "notice"}},
	})
	if !readSave.IsError || !strings.Contains(readSave.Content[0].Text, `"capabilityDenied"`) {
		t.Fatalf("save in read mode = %#v, want capabilityDenied", readSave)
	}
	if _, err := ws.GetWorkbenchScript(ctx, "read-mode-blocked-connected"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("read-mode save unexpectedly wrote SQLite: %v", err)
	}

	// 8. In off mode: compile/preview/save are all rejected with disabled.
	if _, err := ws.PutPreferences(ctx, json.RawMessage(`{"settings":{"code-execution-enabled":true,"code-cell-access-mode":"off","code-cell-allow-script-write":true}}`)); err != nil {
		t.Fatal(err)
	}
	for _, tool := range []struct {
		name string
		args map[string]any
	}{
		{"workbench_script_compile", map[string]any{"steps": []any{}}},
		{"workbench_script_preview", map[string]any{"steps": []any{}}},
		{"workbench_script_save", map[string]any{"name": "Off Mode", "steps": []any{}}},
	} {
		res := callMCPTool(t, ts.URL, sessionID, tool.name, tool.args)
		if !res.IsError || !strings.Contains(res.Content[0].Text, `"disabled"`) {
			t.Fatalf("%s in off mode = %#v, want disabled", tool.name, res)
		}
	}
}

func TestWorkbenchMCPIdempotencyAnd20250326Compliance(t *testing.T) {
	idempotentTools := []string{
		"workbench_scripts_list",
		"workbench_script_get",
		"workbench_script_compile",
		"workbench_script_preview",
	}
	for _, tool := range idempotentTools {
		raw := json.RawMessage(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"` + tool + `","arguments":{}}}`)
		if isNonIdempotentMCPMessage(raw) {
			t.Fatalf("%s should be treated as idempotent", tool)
		}
	}
	saveRaw := json.RawMessage(`{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"workbench_script_save","arguments":{}}}`)
	if !isNonIdempotentMCPMessage(saveRaw) {
		t.Fatal("workbench_script_save must be treated as non-idempotent")
	}

	srv, ts := startTestCellServer(t)
	ws := openTestWorkbenchStore(t)
	srv.SetWorkbenchStore(ws)
	if _, err := ws.PutPreferences(context.Background(), json.RawMessage(`{"settings":{"code-execution-enabled":true}}`)); err != nil {
		t.Fatal(err)
	}
	initResp, _ := postMCP(t, ts.URL, "", `{"jsonrpc":"2.0","id":1,"method":"initialize"}`)
	sessionID := initResp.Header.Get(mcpSessionHeader)
	_, rawBody := postMCP(t, ts.URL, sessionID, `{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"workbench_scripts_list","arguments":{}}}`)
	if strings.Contains(string(rawBody), `"structuredContent"`) {
		t.Fatalf("workbench_scripts_list leaked structuredContent: %s", rawBody)
	}
}

func TestBroadcastEventIsAsyncAndDoesNotBlockCaller(t *testing.T) {
	srv, ts := startTestCellServer(t)

	// Connect one bridge that never reads frames (simulating a stalled client)
	// and one healthy observer bridge.
	stalled := dialBridge(t, ts.URL, "editor-stalled", true)
	healthy := dialBridge(t, ts.URL, "editor-healthy", true)
	stalled.sendJSON(t, map[string]any{"type": "hello", "label": "Stalled", "hasDocument": true, "codeEnabled": true})
	healthy.sendJSON(t, map[string]any{"type": "hello", "label": "Healthy", "hasDocument": true, "codeEnabled": true})

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if srv.statusPayload()["instanceCount"] == 2 {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}

	// BroadcastEvent must return promptly without blocking on socket I/O.
	start := time.Now()
	srv.BroadcastEvent("workbench_scripts.changed", map[string]any{
		"action": "saved",
		"id":     "async-test",
	})
	if elapsed := time.Since(start); elapsed > 100*time.Millisecond {
		t.Fatalf("BroadcastEvent blocked caller for %v", elapsed)
	}

	// Healthy bridge still receives the event.
	opcode, payload, err := healthy.readFrame(2 * time.Second)
	if err != nil || opcode != 0x1 || !strings.Contains(string(payload), `"async-test"`) {
		t.Fatalf("healthy bridge did not receive broadcast: opcode=%d err=%v payload=%s", opcode, err, payload)
	}
}
