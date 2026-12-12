// HTTP contract tests for the preference write credential, section allowlist,
// and per-section JSON shapes.

package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"rperedux/server/internal/config"
	"rperedux/server/internal/instances"
	"rperedux/server/internal/librarybackup"
	"rperedux/server/internal/preferences"
	"rperedux/server/internal/store"
)

// preferencePut sends one PUT /api/preferences request with the client header
// and an optional write token.
func preferencePut(t *testing.T, url, token, body string) *http.Response {
	t.Helper()
	request, err := http.NewRequest(http.MethodPut, url+"/api/preferences", bytes.NewBufferString(body))
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set(ClientHeader, "1")
	if token != "" {
		request.Header.Set(preferences.TokenHeader, token)
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = response.Body.Close() })
	return response
}

// errorCode returns the service error code from a failed response.
func errorCode(t *testing.T, response *http.Response) string {
	t.Helper()
	body, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	var payload struct {
		Error struct {
			Code string `json:"code"`
		} `json:"error"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		t.Fatalf("decode error envelope: %v: %s", err, body)
	}
	return payload.Error.Code
}

func TestPreferencesWriteRequiresTheProcessToken(t *testing.T) {
	store := testStore(t)
	server := httptest.NewServer(NewAPI(store))
	defer server.Close()

	token, err := preferences.Token()
	if err != nil {
		t.Fatal(err)
	}
	body := `{"values":{"language":"en"}}`
	response := preferencePut(t, server.URL, "", body)
	if response.StatusCode != http.StatusUnauthorized {
		t.Fatalf("tokenless write status = %d, want 401", response.StatusCode)
	}
	if code := errorCode(t, response); code != "preference_token_required" {
		t.Fatalf("tokenless write code = %q", code)
	}
	if response := preferencePut(t, server.URL, "not-the-token", body); response.StatusCode != http.StatusUnauthorized {
		t.Fatalf("wrong-token write status = %d, want 401", response.StatusCode)
	}
	if response := preferencePut(t, server.URL, token, body); response.StatusCode != http.StatusOK {
		t.Fatalf("authorized write status = %d, want 200", response.StatusCode)
	}
}

func TestPreferencesWriteRejectsUnknownAndMalformedSections(t *testing.T) {
	store := testStore(t)
	server := httptest.NewServer(NewAPI(store))
	defer server.Close()

	token, err := preferences.Token()
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name string
		body string
	}{
		{"unknown section", `{"values":{"language":"en","shellCommand":"rm -rf"}}`},
		{"settings is not an object", `{"values":{"settings":"enabled"}}`},
		{"language is not a string", `{"values":{"language":1}}`},
		{"consent switch is not boolean", `{"values":{"settings":{"code-execution-enabled":"yes"}}}`},
		{"script write consent switch is not boolean", `{"values":{"settings":{"code-cell-allow-script-write":"yes"}}}`},
	}
	for _, test := range cases {
		response := preferencePut(t, server.URL, token, test.body)
		if response.StatusCode != http.StatusBadRequest {
			t.Fatalf("%s status = %d, want 400", test.name, response.StatusCode)
		}
		if code := errorCode(t, response); code != "invalid_values" {
			t.Fatalf("%s code = %q, want invalid_values", test.name, code)
		}
	}
	stored, err := store.GetPreferences(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if string(stored) != "{}" {
		t.Fatalf("rejected writes changed preferences: %s", stored)
	}
}

func TestPreferencesWriteAcceptsKnownSectionsAndTokenFile(t *testing.T) {
	store := testStore(t)
	server := httptest.NewServer(NewAPI(store))
	defer server.Close()

	path, err := preferences.EnsureEndpoint(store.Path)
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS != "windows" {
		info, err := os.Stat(path)
		if err != nil {
			t.Fatal(err)
		}
		if info.Mode().Perm() != 0o600 {
			t.Fatalf("endpoint mode = %o, want 600", info.Mode().Perm())
		}
	}
	var endpoint preferences.Endpoint
	if err := json.Unmarshal(data, &endpoint); err != nil {
		t.Fatalf("decode endpoint file: %v: %s", err, data)
	}
	token, err := preferences.Token()
	if err != nil {
		t.Fatal(err)
	}
	if endpoint.Version != preferences.EndpointVersion || endpoint.Token != token ||
		endpoint.Header != preferences.TokenHeader || endpoint.Preferences != "/api/preferences" {
		t.Fatalf("endpoint file = %#v", endpoint)
	}

	body := `{"values":{"language":"en","clipboard":[],"valueMeta":{"version":0,"modified":{}},"settings":{"code-execution-enabled":true,"code-cell-allow-script-write":true,"autosave-limit":"4"}}}`
	if response := preferencePut(t, server.URL, token, body); response.StatusCode != http.StatusOK {
		t.Fatalf("valid write status = %d, want 200", response.StatusCode)
	}
	objectClipboard := `{"values":{"language":"en","clipboard":{"version":1,"entries":[],"current":{"notes":[],"events":[]},"activeId":null},"settings":{"code-execution-enabled":true,"code-cell-allow-script-write":true,"autosave-limit":"4"}}}`
	if response := preferencePut(t, server.URL, token, objectClipboard); response.StatusCode != http.StatusOK {
		t.Fatalf("versioned clipboard write status = %d, want 200", response.StatusCode)
	}

	response, err := http.Get(server.URL + "/api/preferences")
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	var payload struct {
		Values map[string]json.RawMessage `json:"values"`
	}
	if err := json.NewDecoder(response.Body).Decode(&payload); err != nil {
		t.Fatal(err)
	}
	var settings map[string]any
	if err := json.Unmarshal(payload.Values["settings"], &settings); err != nil {
		t.Fatal(err)
	}
	if settings["code-execution-enabled"] != true || settings["code-cell-allow-script-write"] != true || settings["autosave-limit"] != "4" {
		t.Fatalf("stored settings = %#v", settings)
	}
}

func TestPreferencesEndpointRouteReportsTheCredentialFile(t *testing.T) {
	store := testStore(t)
	server := httptest.NewServer(NewAPI(store))
	defer server.Close()

	response, err := http.Get(server.URL + "/api/preferences/endpoint")
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Fatalf("endpoint route status = %d", response.StatusCode)
	}
	var body map[string]any
	if err := json.NewDecoder(response.Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	path, _ := body["path"].(string)
	if path == "" || body["header"] != preferences.TokenHeader {
		t.Fatalf("endpoint route = %#v", body)
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatalf("endpoint file was not written: %v", err)
	}
}

func TestPreferencesWriteRejectsQueryTokenAndAcceptsBearerHeader(t *testing.T) {
	store := testStore(t)
	server := httptest.NewServer(NewAPI(store))
	defer server.Close()

	token := testInternalToken(t)
	body := `{"values":{"language":"en"}}`

	queryReq, err := http.NewRequest(http.MethodPut, server.URL+"/api/preferences?token="+token, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	queryReq.Header.Set("Content-Type", "application/json")
	queryReq.Header.Set(ClientHeader, "1")
	queryResp, err := http.DefaultClient.Do(queryReq)
	if err != nil {
		t.Fatal(err)
	}
	defer queryResp.Body.Close()
	if queryResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("query token status = %d, want 401", queryResp.StatusCode)
	}
	if code := errorCode(t, queryResp); code != "preference_token_required" {
		t.Fatalf("query token code = %q, want preference_token_required", code)
	}

	bearerReq, err := http.NewRequest(http.MethodPut, server.URL+"/api/preferences", strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	bearerReq.Header.Set("Content-Type", "application/json")
	bearerReq.Header.Set(ClientHeader, "1")
	bearerReq.Header.Set("Authorization", "Bearer "+token)
	bearerResp, err := http.DefaultClient.Do(bearerReq)
	if err != nil {
		t.Fatal(err)
	}
	defer bearerResp.Body.Close()
	if bearerResp.StatusCode != http.StatusOK {
		t.Fatalf("bearer token status = %d, want 200", bearerResp.StatusCode)
	}
}

func TestDestructiveRoutesRequireInternalWriteToken(t *testing.T) {
	data := testStore(t)
	ctx := context.Background()
	project, err := data.CreateProject(ctx, store.CreateProjectInput{
		Name:  "guarded",
		Chart: json.RawMessage(`{"META":{"name":"guarded"},"BPMList":[],"judgeLineList":[]}`),
	})
	if err != nil {
		t.Fatal(err)
	}
	rev, err := data.CreateRevision(ctx, store.CreateRevisionInput{
		ProjectID: project.ID,
		Chart:     project.Chart,
		Label:     "v1",
	})
	if err != nil {
		t.Fatal(err)
	}
	snap, err := data.CreateChartSnapshot(ctx, store.CreateChartSnapshotInput{
		ProjectID:   project.ID,
		Chart:       project.Chart,
		Reason:      store.SnapshotReasonManual,
		AdvanceHead: true,
		Retain:      5,
	})
	if err != nil {
		t.Fatal(err)
	}

	shutdownCalled := false
	server := httptest.NewServer(NewAPIWithRuntime(
		data,
		instances.NewHub(),
		CollabHealth{},
		func() { shutdownCalled = true },
	))
	defer server.Close()

	routes := []struct {
		method string
		path   string
		body   string
	}{
		{http.MethodPost, "/api/shutdown", ""},
		{http.MethodPost, "/api/projects", `{"name":"unauth","chart":{"META":{},"judgeLineList":[]}}`},
		{http.MethodPatch, "/api/projects/" + project.ID, `{"name":"x"}`},
		{http.MethodDelete, "/api/projects/" + project.ID, ""},
		{http.MethodPost, "/api/projects/" + project.ID + "/duplicate", `{"name":"copy"}`},
		{http.MethodPost, "/api/projects/" + project.ID + "/commit", `{"chart":{"META":{},"judgeLineList":[]}}`},
		{http.MethodPost, "/api/projects/" + project.ID + "/commit/begin", `{}`},
		{http.MethodPut, "/api/projects/" + project.ID + "/commit/missing/chart", `{}`},
		{http.MethodPost, "/api/projects/" + project.ID + "/commit/missing/finish", ""},
		{http.MethodPost, "/api/projects/" + project.ID + "/assets?name=a.bin", "abc"},
		{http.MethodPost, "/api/projects/" + project.ID + "/revisions", `{"chart":{"META":{},"judgeLineList":[]},"label":"r2"}`},
		{http.MethodDelete, "/api/revisions/" + rev.ID, ""},
		{http.MethodPost, "/api/projects/" + project.ID + "/snapshots", `{"chart":{"META":{},"judgeLineList":[]}}`},
		{http.MethodDelete, "/api/snapshots/" + snap.ID, ""},
		{http.MethodPost, "/api/snapshots/" + snap.ID + "/restore", ""},
		{http.MethodPost, "/api/occupancy/acquire", `{"documentKey":"doc","instanceId":"inst"}`},
		{http.MethodPost, "/api/occupancy/clear-backend", `{"documentKey":"doc"}`},
		{http.MethodPost, "/api/instances/clear", `{"id":"inst"}`},
		{http.MethodPost, "/api/intake/classify", `{"paths":[]}`},
		{http.MethodPost, "/api/maintenance/checkpoint", ""},
	}

	for _, route := range routes {
		req, err := http.NewRequest(route.method, server.URL+route.path, strings.NewReader(route.body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set(ClientHeader, "1")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		if resp.StatusCode != http.StatusUnauthorized {
			raw, _ := io.ReadAll(resp.Body)
			resp.Body.Close()
			t.Fatalf("%s %s without token = %d, want 401: %s", route.method, route.path, resp.StatusCode, raw)
		}
		if code := errorCode(t, resp); code != "token_required" {
			resp.Body.Close()
			t.Fatalf("%s %s code = %q, want token_required", route.method, route.path, code)
		}
		resp.Body.Close()
	}
	if shutdownCalled {
		t.Fatal("unauthorized shutdown reached callback")
	}

	// Verify backup restore and compact also require the internal write token.
	backupDir := t.TempDir()
	dbPath := filepath.Join(backupDir, "redux.db")
	live, err := store.Open(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	_ = live.Close()
	backupSvc, err := librarybackup.Open(dbPath, filepath.Join(backupDir, "history"), "test", "go")
	if err != nil {
		t.Fatal(err)
	}
	defer backupSvc.Close()
	backupServer := httptest.NewServer(NewBackupHandler(backupSvc))
	defer backupServer.Close()

	for _, path := range []string{"/snapshots", "/restore", "/compact"} {
		req, err := http.NewRequest(http.MethodPost, backupServer.URL+path, strings.NewReader(`{}`))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set(ClientHeader, "1")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		if resp.StatusCode != http.StatusUnauthorized {
			raw, _ := io.ReadAll(resp.Body)
			resp.Body.Close()
			t.Fatalf("backup POST %s without token = %d, want 401: %s", path, resp.StatusCode, raw)
		}
		if code := errorCode(t, resp); code != "token_required" {
			resp.Body.Close()
			t.Fatalf("backup POST %s code = %q, want token_required", path, code)
		}
		resp.Body.Close()
	}

	// Verify a configured dev Vite origin is allowed without token.
	devServer := httptest.NewServer(NewAPI(data, config.DevOrigins...))
	defer devServer.Close()
	devReq, err := http.NewRequest(http.MethodPost, devServer.URL+"/api/intake/classify", strings.NewReader(`{"paths":[]}`))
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
	defer devResp.Body.Close()
	if devResp.StatusCode != http.StatusOK {
		raw, _ := io.ReadAll(devResp.Body)
		t.Fatalf("dev origin classify status = %d, want 200: %s", devResp.StatusCode, raw)
	}
}
