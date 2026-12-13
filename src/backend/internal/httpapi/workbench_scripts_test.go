// HTTP contract tests for workbench script CRUD, scope/project filtering,
// write-token enforcement, optimistic version conflicts, change hooks, and
// idempotent batch import.

package httpapi

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"sync"
	"testing"

	"rperedux/server/internal/config"
	"rperedux/server/internal/store"
)

func workbenchRequest(t *testing.T, method, url, body string, withToken bool) *http.Response {
	t.Helper()
	var reader io.Reader
	if body != "" {
		reader = bytes.NewBufferString(body)
	}
	req, err := http.NewRequest(method, url, reader)
	if err != nil {
		t.Fatal(err)
	}
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if method != http.MethodGet && method != http.MethodHead {
		req.Header.Set(ClientHeader, "1")
	}
	if withToken {
		attachInternalWriteToken(t, req)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = resp.Body.Close() })
	return resp
}

func TestWorkbenchScriptsHTTPAuthAndValidation(t *testing.T) {
	data := testStore(t)
	srv := httptest.NewServer(NewAPI(data))
	defer srv.Close()

	// All mutating routes require the internal write token (401 token_required).
	unauthCases := []struct {
		method string
		path   string
		body   string
	}{
		{http.MethodPut, "/api/workbench-scripts/s1", `{"name":"A","steps":[]}`},
		{http.MethodDelete, "/api/workbench-scripts/s1", ""},
		{http.MethodPost, "/api/workbench-scripts/import", `{"scripts":[]}`},
	}
	for _, tc := range unauthCases {
		resp := workbenchRequest(t, tc.method, srv.URL+tc.path, tc.body, false)
		if resp.StatusCode != http.StatusUnauthorized {
			t.Fatalf("%s %s without token = %d, want 401", tc.method, tc.path, resp.StatusCode)
		}
		if code := errorCode(t, resp); code != "token_required" {
			t.Fatalf("%s %s code = %q, want token_required", tc.method, tc.path, code)
		}
	}

	// Dev Vite origin is accepted without token when configured.
	devSrv := httptest.NewServer(NewAPI(data, config.DevOrigins...))
	defer devSrv.Close()
	devReq, err := http.NewRequest(http.MethodPut, devSrv.URL+"/api/workbench-scripts/dev-1", bytes.NewBufferString(`{"name":"Dev Script","steps":[]}`))
	if err != nil {
		t.Fatal(err)
	}
	devReq.Header.Set("Content-Type", "application/json")
	devReq.Header.Set(ClientHeader, "1")
	devReq.Header.Set("Origin", config.DevOrigins[0])
	devResp, err := http.DefaultClient.Do(devReq)
	if err != nil {
		t.Fatal(err)
	}
	devResp.Body.Close()
	if devResp.StatusCode != http.StatusCreated {
		t.Fatalf("dev origin PUT status = %d, want 201", devResp.StatusCode)
	}

	// Invalid payloads return 400.
	badPayloads := []struct {
		name string
		body string
	}{
		{"malformed json", `{bad`},
		{"missing name", `{"program":{"steps":[]}}`},
		{"missing program and steps", `{"name":"No Body"}`},
		{"invalid scope", `{"name":"Bad Scope","scope":"local","steps":[]}`},
		{"project scope without projectId", `{"name":"Missing Project","scope":"project","steps":[]}`},
		{"invalid programJson", `{"name":"Bad ProgramJson","programJson":"{bad"}`},
		{"non-array steps", `{"name":"Bad Steps","steps":{"not":"array"}}`},
		{"invalid parametersJson", `{"name":"Bad Params","steps":[],"parametersJson":"123"}`},
		{"invalid triggersJson", `{"name":"Bad Triggers","steps":[],"triggersJson":"{}"}`},
		{"invalid origin", `{"name":"Bad Origin","steps":[],"origin":"robot"}`},
	}
	for _, tc := range badPayloads {
		resp := workbenchRequest(t, http.MethodPut, srv.URL+"/api/workbench-scripts/bad-1", tc.body, true)
		if resp.StatusCode != http.StatusBadRequest {
			t.Fatalf("%s status = %d, want 400", tc.name, resp.StatusCode)
		}
	}

	// Invalid list scope returns 400.
	resp := workbenchRequest(t, http.MethodGet, srv.URL+"/api/workbench-scripts?scope=unknown", "", false)
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("invalid query scope status = %d, want 400", resp.StatusCode)
	}

	// Missing GET/DELETE return 404 not_found.
	getMissing := workbenchRequest(t, http.MethodGet, srv.URL+"/api/workbench-scripts/does-not-exist", "", false)
	if getMissing.StatusCode != http.StatusNotFound || errorCode(t, getMissing) != "not_found" {
		t.Fatalf("get missing status = %d, want 404 not_found", getMissing.StatusCode)
	}
	delMissing := workbenchRequest(t, http.MethodDelete, srv.URL+"/api/workbench-scripts/does-not-exist", "", true)
	if delMissing.StatusCode != http.StatusNotFound || errorCode(t, delMissing) != "not_found" {
		t.Fatalf("delete missing status = %d, want 404 not_found", delMissing.StatusCode)
	}
}

func TestWorkbenchScriptsHTTPCRUDFilteringConflictAndHook(t *testing.T) {
	data := testStore(t)
	api := NewAPI(data)

	type hookEvent struct {
		action string
		id     string
		hasObj bool
	}
	var (
		hookMu sync.Mutex
		events []hookEvent
	)
	SetWorkbenchChangeHook(api, func(action, id string, script *store.WorkbenchScript) {
		hookMu.Lock()
		events = append(events, hookEvent{action: action, id: id, hasObj: script != nil})
		hookMu.Unlock()
	})

	srv := httptest.NewServer(api)
	defer srv.Close()

	// 1. Create using `steps` shorthand + default scope ("global") + default parameters ([]).
	createResp := workbenchRequest(t, http.MethodPut, srv.URL+"/api/workbench-scripts/g-1", `{
		"name": "Mirror X",
		"description": "Mirrors notes",
		"folder": "Transforms",
		"steps": [{"kind":"notice","message":"hi"}]
	}`, true)
	if createResp.StatusCode != http.StatusCreated {
		raw, _ := io.ReadAll(createResp.Body)
		t.Fatalf("create status = %d, want 201: %s", createResp.StatusCode, raw)
	}
	var createBody struct {
		Script  store.WorkbenchScript `json:"script"`
		Created bool                  `json:"created"`
	}
	if err := json.NewDecoder(createResp.Body).Decode(&createBody); err != nil {
		t.Fatal(err)
	}
	if !createBody.Created || createBody.Script.Version != 1 || createBody.Script.Scope != "global" {
		t.Fatalf("create body = %#v", createBody)
	}
	if string(createBody.Script.Program) != `{"steps":[{"kind":"notice","message":"hi"}]}` {
		t.Fatalf("wrapped steps program = %s", createBody.Script.Program)
	}
	if string(createBody.Script.Parameters) != "[]" {
		t.Fatalf("default parameters = %s", createBody.Script.Parameters)
	}

	// 2. Create project-scoped script using programJson & parametersJson.
	projResp := workbenchRequest(t, http.MethodPut, srv.URL+"/api/workbench-scripts/p-1", `{
		"name": "Chart Accent",
		"scope": "project",
		"projectId": "proj-alpha",
		"programJson": "{\"source\":\"\",\"statements\":[]}",
		"parametersJson": "[{\"name\":\"beat\",\"type\":\"number\"}]"
	}`, true)
	if projResp.StatusCode != http.StatusCreated {
		raw, _ := io.ReadAll(projResp.Body)
		t.Fatalf("create project script status = %d, want 201: %s", projResp.StatusCode, raw)
	}

	// 3. Filter listing by scope & projectId.
	listIDs := func(query string) []string {
		t.Helper()
		resp := workbenchRequest(t, http.MethodGet, srv.URL+"/api/workbench-scripts"+query, "", false)
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("list %q status = %d", query, resp.StatusCode)
		}
		var payload struct {
			Scripts []store.WorkbenchScript `json:"scripts"`
		}
		if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
			t.Fatal(err)
		}
		out := make([]string, len(payload.Scripts))
		for i, s := range payload.Scripts {
			out[i] = s.ID
		}
		return out
	}
	if got := listIDs("?scope=global"); !reflect.DeepEqual(got, []string{"g-1"}) {
		t.Fatalf("global list = %#v", got)
	}
	if got := listIDs("?scope=project&projectId=proj-alpha"); !reflect.DeepEqual(got, []string{"p-1"}) {
		t.Fatalf("project proj-alpha list = %#v", got)
	}
	if got := listIDs("?projectId=proj-other"); !reflect.DeepEqual(got, []string{"g-1"}) {
		t.Fatalf("projectId proj-other list = %#v, want global only", got)
	}

	// 4. Stale expectedVersion returns 409 version_conflict with details.currentVersion.
	conflictResp := workbenchRequest(t, http.MethodPut, srv.URL+"/api/workbench-scripts/g-1", `{
		"name": "Stale",
		"program": {"steps": []},
		"expectedVersion": 99
	}`, true)
	if conflictResp.StatusCode != http.StatusConflict {
		t.Fatalf("conflict status = %d, want 409", conflictResp.StatusCode)
	}
	var conflictBody struct {
		Error struct {
			Code    string         `json:"code"`
			Details map[string]any `json:"details"`
		} `json:"error"`
	}
	if err := json.NewDecoder(conflictResp.Body).Decode(&conflictBody); err != nil {
		t.Fatal(err)
	}
	if conflictBody.Error.Code != "version_conflict" || conflictBody.Error.Details["currentVersion"] != float64(1) {
		t.Fatalf("conflict envelope = %#v", conflictBody)
	}

	// 5. Valid update with expectedVersion=1 returns 200 with created=false and version=2.
	updateResp := workbenchRequest(t, http.MethodPut, srv.URL+"/api/workbench-scripts/g-1", `{
		"name": "Mirror X v2",
		"program": {"steps": [{"kind":"define"}]},
		"expectedVersion": 1
	}`, true)
	if updateResp.StatusCode != http.StatusOK {
		raw, _ := io.ReadAll(updateResp.Body)
		t.Fatalf("update status = %d, want 200: %s", updateResp.StatusCode, raw)
	}
	var updateBody struct {
		Script  store.WorkbenchScript `json:"script"`
		Created bool                  `json:"created"`
	}
	if err := json.NewDecoder(updateResp.Body).Decode(&updateBody); err != nil {
		t.Fatal(err)
	}
	if updateBody.Created || updateBody.Script.Version != 2 || updateBody.Script.Name != "Mirror X v2" {
		t.Fatalf("update body = %#v", updateBody)
	}

	// 6. GET by ID returns the updated script.
	getResp := workbenchRequest(t, http.MethodGet, srv.URL+"/api/workbench-scripts/g-1", "", false)
	if getResp.StatusCode != http.StatusOK {
		t.Fatalf("get status = %d, want 200", getResp.StatusCode)
	}
	var getBody struct {
		Script store.WorkbenchScript `json:"script"`
	}
	if err := json.NewDecoder(getResp.Body).Decode(&getBody); err != nil {
		t.Fatal(err)
	}
	if getBody.Script.Version != 2 || getBody.Script.Name != "Mirror X v2" {
		t.Fatalf("get body = %#v", getBody)
	}

	// 7. DELETE returns {deleted:true, id:"g-1"}.
	delResp := workbenchRequest(t, http.MethodDelete, srv.URL+"/api/workbench-scripts/g-1", "", true)
	if delResp.StatusCode != http.StatusOK {
		t.Fatalf("delete status = %d, want 200", delResp.StatusCode)
	}
	var delBody struct {
		Deleted bool   `json:"deleted"`
		ID      string `json:"id"`
	}
	if err := json.NewDecoder(delResp.Body).Decode(&delBody); err != nil {
		t.Fatal(err)
	}
	if !delBody.Deleted || delBody.ID != "g-1" {
		t.Fatalf("delete body = %#v", delBody)
	}

	// Verify hook received saved (create g-1), saved (create p-1), saved (update g-1), deleted (g-1).
	hookMu.Lock()
	gotEvents := append([]hookEvent(nil), events...)
	hookMu.Unlock()
	wantEvents := []hookEvent{
		{action: "saved", id: "g-1", hasObj: true},
		{action: "saved", id: "p-1", hasObj: true},
		{action: "saved", id: "g-1", hasObj: true},
		{action: "deleted", id: "g-1", hasObj: false},
	}
	if !reflect.DeepEqual(gotEvents, wantEvents) {
		t.Fatalf("hook events = %#v, want %#v", gotEvents, wantEvents)
	}
}

func TestWorkbenchScriptsHTTPImportIdempotencyAndHook(t *testing.T) {
	data := testStore(t)
	api := NewAPI(data)

	importHookCount := 0
	SetWorkbenchChangeHook(api, func(action, id string, script *store.WorkbenchScript) {
		if action == "imported" {
			importHookCount++
		}
	})

	srv := httptest.NewServer(api)
	defer srv.Close()

	payload := `{
		"scripts": [
			{"id": "mig-1", "name": "Legacy 1", "steps": [{"kind":"notice"}]},
			{"id": "mig-2", "name": "Legacy 2", "scope": "project", "projectId": "p-9", "program": {"steps": []}}
		]
	}`

	firstResp := workbenchRequest(t, http.MethodPost, srv.URL+"/api/workbench-scripts/import", payload, true)
	if firstResp.StatusCode != http.StatusOK {
		raw, _ := io.ReadAll(firstResp.Body)
		t.Fatalf("first import status = %d: %s", firstResp.StatusCode, raw)
	}
	var first store.WorkbenchImportResult
	if err := json.NewDecoder(firstResp.Body).Decode(&first); err != nil {
		t.Fatal(err)
	}
	if first.Total != 2 || len(first.Imported) != 2 || len(first.Skipped) != 0 {
		t.Fatalf("first import = %#v", first)
	}
	if importHookCount != 1 {
		t.Fatalf("importHookCount after first import = %d, want 1", importHookCount)
	}

	// Second identical import skips all and does not trigger an extra hook event.
	secondResp := workbenchRequest(t, http.MethodPost, srv.URL+"/api/workbench-scripts/import", payload, true)
	if secondResp.StatusCode != http.StatusOK {
		t.Fatalf("second import status = %d", secondResp.StatusCode)
	}
	var second store.WorkbenchImportResult
	if err := json.NewDecoder(secondResp.Body).Decode(&second); err != nil {
		t.Fatal(err)
	}
	if second.Total != 2 || len(second.Imported) != 0 || !reflect.DeepEqual(second.Skipped, []string{"mig-1", "mig-2"}) {
		t.Fatalf("second import = %#v", second)
	}
	if importHookCount != 1 {
		t.Fatalf("importHookCount after idempotent skip = %d, want 1", importHookCount)
	}

	// Missing scripts key returns 400.
	badImport := workbenchRequest(t, http.MethodPost, srv.URL+"/api/workbench-scripts/import", `{}`, true)
	if badImport.StatusCode != http.StatusBadRequest {
		t.Fatalf("missing scripts array status = %d, want 400", badImport.StatusCode)
	}
}

func TestWorkbenchScriptsHTTPPaginationSchemaCompatAndMissingExpectedVersion(t *testing.T) {
	data := testStore(t)
	srv := httptest.NewServer(NewAPI(data))
	defer srv.Close()

	// Object parameters (ExtensionParameterSchema), triggers, and origin round-trip.
	putResp := workbenchRequest(t, http.MethodPut, srv.URL+"/api/workbench-scripts/s-obj", `{
		"name": "Object Params Script",
		"steps": [{"kind":"notice"}],
		"parameters": {"type":"object","properties":{"density":{"type":"number"}}},
		"triggers": [{"kind":"manual"}],
		"origin": "ai"
	}`, true)
	if putResp.StatusCode != http.StatusCreated {
		raw, _ := io.ReadAll(putResp.Body)
		t.Fatalf("create object-param script status = %d: %s", putResp.StatusCode, raw)
	}
	var putBody struct {
		Script store.WorkbenchScript `json:"script"`
	}
	if err := json.NewDecoder(putResp.Body).Decode(&putBody); err != nil {
		t.Fatal(err)
	}
	if string(putBody.Script.Parameters) != `{"type":"object","properties":{"density":{"type":"number"}}}` ||
		string(putBody.Script.Triggers) != `[{"kind":"manual"}]` ||
		putBody.Script.Origin != store.WorkbenchOriginAI {
		t.Fatalf("unexpected script payload = %#v", putBody.Script)
	}

	// Second script for pagination.
	secondResp := workbenchRequest(t, http.MethodPut, srv.URL+"/api/workbench-scripts/s-2", `{
		"name": "Second",
		"steps": []
	}`, true)
	if secondResp.StatusCode != http.StatusCreated {
		t.Fatalf("create s-2 status = %d", secondResp.StatusCode)
	}

	pageResp := workbenchRequest(t, http.MethodGet, srv.URL+"/api/workbench-scripts?limit=1&offset=1", "", false)
	if pageResp.StatusCode != http.StatusOK {
		t.Fatalf("paged list status = %d, want 200", pageResp.StatusCode)
	}
	var pageBody struct {
		Scripts []store.WorkbenchScript `json:"scripts"`
	}
	if err := json.NewDecoder(pageResp.Body).Decode(&pageBody); err != nil {
		t.Fatal(err)
	}
	if len(pageBody.Scripts) != 1 {
		t.Fatalf("paged scripts count = %d, want 1", len(pageBody.Scripts))
	}

	// Invalid pagination query parameters return 400.
	for _, query := range []string{"?limit=-1", "?limit=abc", "?offset=-2", "?offset=xyz"} {
		badPage := workbenchRequest(t, http.MethodGet, srv.URL+"/api/workbench-scripts"+query, "", false)
		if badPage.StatusCode != http.StatusBadRequest {
			t.Fatalf("list %s status = %d, want 400", query, badPage.StatusCode)
		}
	}

	// expectedVersion > 0 on a non-existent row returns 409 version_conflict with currentVersion=0.
	missingConflict := workbenchRequest(t, http.MethodPut, srv.URL+"/api/workbench-scripts/ghost-id", `{
		"name": "Ghost",
		"steps": [],
		"expectedVersion": 1
	}`, true)
	if missingConflict.StatusCode != http.StatusConflict {
		t.Fatalf("ghost expectedVersion status = %d, want 409", missingConflict.StatusCode)
	}
	var conflictBody struct {
		Error struct {
			Code    string         `json:"code"`
			Details map[string]any `json:"details"`
		} `json:"error"`
	}
	if err := json.NewDecoder(missingConflict.Body).Decode(&conflictBody); err != nil {
		t.Fatal(err)
	}
	if conflictBody.Error.Code != "version_conflict" || conflictBody.Error.Details["currentVersion"] != float64(0) {
		t.Fatalf("ghost conflict envelope = %#v", conflictBody)
	}
}
