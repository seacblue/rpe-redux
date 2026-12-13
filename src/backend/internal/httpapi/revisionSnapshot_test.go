// Revision pagination must stay on the first response's materialized snapshot.

package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"rperedux/server/internal/store"
)

func TestRevisionSnapshotKeepsPagesConsistent(t *testing.T) {
	data := testStore(t)
	project, err := data.CreateProject(context.Background(), store.CreateProjectInput{
		Name:  "snapshot",
		Chart: json.RawMessage(`{"META":{"name":"snapshot"},"BPMList":[],"judgeLineList":[]}`),
	})
	if err != nil {
		t.Fatalf("create project: %v", err)
	}
	for _, label := range []string{"one", "two", "three"} {
		if _, err := data.CreateRevision(context.Background(), store.CreateRevisionInput{
			ProjectID: project.ID,
			Chart:     json.RawMessage(`{"META":{"name":"revision"},"BPMList":[],"judgeLineList":[]}`),
			Label:     label,
		}); err != nil {
			t.Fatalf("create revision: %v", err)
		}
	}
	server := httptest.NewServer(NewAPI(data))
	defer server.Close()

	var first struct {
		Revisions     []store.RevisionSummary `json:"revisions"`
		Total         int                     `json:"total"`
		SnapshotToken string                  `json:"snapshotToken"`
	}
	response, err := http.Get(server.URL + "/api/projects/" + project.ID + "/revisions?limit=2")
	if err != nil {
		t.Fatal(err)
	}
	if err := json.NewDecoder(response.Body).Decode(&first); err != nil {
		t.Fatal(err)
	}
	_ = response.Body.Close()
	if first.Total != 3 || len(first.Revisions) != 2 || first.SnapshotToken == "" {
		t.Fatalf("first page = %+v", first)
	}

	if _, err := data.CreateRevision(context.Background(), store.CreateRevisionInput{
		ProjectID: project.ID,
		Chart:     json.RawMessage(`{"META":{"name":"new"},"BPMList":[],"judgeLineList":[]}`),
		Label:     "four",
	}); err != nil {
		t.Fatalf("create later revision: %v", err)
	}

	var second struct {
		Revisions     []store.RevisionSummary `json:"revisions"`
		Total         int                     `json:"total"`
		SnapshotToken string                  `json:"snapshotToken"`
	}
	response, err = http.Get(server.URL + "/api/projects/" + project.ID +
		"/revisions?limit=2&offset=2&snapshotToken=" + first.SnapshotToken)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.NewDecoder(response.Body).Decode(&second); err != nil {
		t.Fatal(err)
	}
	_ = response.Body.Close()
	if second.Total != 3 || len(second.Revisions) != 1 || second.SnapshotToken != first.SnapshotToken {
		t.Fatalf("second page = %+v", second)
	}
	if second.Revisions[0].ID == "" {
		t.Fatal("second page lost the original tail")
	}

	response, err = http.Get(server.URL + "/api/projects/" + project.ID + "/revisions?snapshotToken=missing")
	if err != nil {
		t.Fatal(err)
	}
	_ = response.Body.Close()
	if response.StatusCode != http.StatusGone {
		t.Fatalf("missing token status = %d, want 410", response.StatusCode)
	}
}

func TestRevisionSnapshotPageQueriesStoreOutsideLock(t *testing.T) {
	data := testStore(t)
	project, err := data.CreateProject(context.Background(), store.CreateProjectInput{
		Name:  "concurrent",
		Chart: json.RawMessage(`{"META":{"name":"concurrent"},"BPMList":[],"judgeLineList":[]}`),
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, label := range []string{"a", "b", "c"} {
		if _, err := data.CreateRevision(context.Background(), store.CreateRevisionInput{
			ProjectID: project.ID,
			Chart:     project.Chart,
			Label:     label,
		}); err != nil {
			t.Fatal(err)
		}
	}

	cache := newRevisionSnapshotCache()
	// Hold the cache mutex while calling page() with a cancelled context. If
	// page() erroneously acquired c.mu before querying SQLite, this would
	// deadlock; querying outside the lock returns context.Canceled immediately.
	cache.mu.Lock()
	cancelledCtx, cancel := context.WithCancel(context.Background())
	cancel()
	_, _, _, err = cache.page(cancelledCtx, data, project.ID, "", 10, 0)
	cache.mu.Unlock()
	if err == nil {
		t.Fatal("expected error from cancelled context query")
	}

	// Verify concurrent snapshot creation and pagination stay race-free.
	var wg sync.WaitGroup
	errs := make(chan error, 8)
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			items, total, tok, err := cache.page(context.Background(), data, project.ID, "", 2, 0)
			if err != nil {
				errs <- err
				return
			}
			if total != 3 || len(items) != 2 || tok == "" {
				errs <- context.DeadlineExceeded
				return
			}
			nextItems, nextTotal, _, err := cache.page(context.Background(), data, project.ID, tok, 2, 2)
			if err != nil {
				errs <- err
				return
			}
			if nextTotal != 3 || len(nextItems) != 1 {
				errs <- context.DeadlineExceeded
			}
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatalf("concurrent snapshot paging failed: %v", err)
	}
}
