package cmd

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

func TestAnalyticsAudienceExportReadsUseExactPaths(t *testing.T) {
	var requests []string
	svc := newAnalyticsDataTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests = append(requests, r.Method+" "+r.URL.Path)
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/v1beta/properties/123/audienceExports":
			if r.Method != http.MethodGet {
				t.Fatalf("list method = %s", r.Method)
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"audienceExports": []map[string]any{{"name": "properties/123/audienceExports/abc", "audienceDisplayName": "Buyers", "state": "ACTIVE"}}})
		case "/v1beta/properties/123/audienceExports/abc":
			_ = json.NewEncoder(w).Encode(map[string]any{"name": "properties/123/audienceExports/abc", "audienceDisplayName": "Buyers", "state": "ACTIVE"})
		case "/v1beta/properties/123/audienceExports/abc:query":
			if r.Method != http.MethodPost {
				t.Fatalf("query method = %s", r.Method)
			}
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			if body["limit"] != "5" || body["offset"] != "2" {
				t.Fatalf("query body = %v", body)
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"rowCount": 1, "audienceRows": []map[string]any{{"dimensionValues": []map[string]any{{"value": "user-1"}}}}})
		default:
			t.Errorf("unexpected request %s %s", r.Method, r.URL)
			http.NotFound(w, r)
		}
	}))

	for _, tc := range []struct {
		args []string
		want string
	}{
		{[]string{"analytics", "audience-exports", "list", "123"}, "Buyers"},
		{[]string{"analytics", "audience-exports", "get", "properties/123/audienceExports/abc"}, "audienceExports/abc"},
		{[]string{"analytics", "audience-exports", "query", "123/audienceExports/abc", "--limit=5", "--offset=2", "--user-level"}, "user-1"},
	} {
		result := executeWithAnalyticsDataTestService(t, append([]string{"--account=a@b.com", "--json"}, tc.args...), svc)
		if result.err != nil || !strings.Contains(result.stdout, tc.want) {
			t.Fatalf("%v: err=%v stdout=%s stderr=%s", tc.args, result.err, result.stdout, result.stderr)
		}
	}
	if len(requests) != 3 {
		t.Fatalf("requests = %v", requests)
	}

	denied := executeWithAnalyticsDataTestService(t, []string{"--account=a@b.com", "--json", "analytics", "audience-exports", "query", "123/audienceExports/abc"}, svc)
	if denied.err == nil || len(requests) != 3 {
		t.Fatalf("query without --user-level reached Google: %v", denied.err)
	}
}

func TestAnalyticsAudienceExportCreatePinsBodyAndGuards(t *testing.T) {
	var wire map[string]any
	calls := 0
	svc := newAnalyticsDataTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/v1beta/properties/123/audienceExports" {
			t.Fatalf("unexpected request %s %s", r.Method, r.URL)
		}
		calls++
		if err := json.NewDecoder(r.Body).Decode(&wire); err != nil {
			t.Fatal(err)
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"name": "properties/123/audienceExports/abc", "state": "CREATING"})
	}))

	result := executeWithAnalyticsDataTestService(t, []string{
		"--account=a@b.com", "--json",
		"analytics", "audience-exports", "create", "properties/123",
		"--audience=123/audiences/9", "--dimensions=deviceId,userId",
	}, svc)
	if result.err != nil || calls != 1 {
		t.Fatalf("create: %v calls=%d (%s)", result.err, calls, result.stderr)
	}
	if wire["audience"] != "properties/123/audiences/9" {
		t.Fatalf("audience wire = %v", wire)
	}
	dimensions, _ := wire["dimensions"].([]any)
	if len(dimensions) != 2 {
		t.Fatalf("dimensions wire = %v", wire)
	}

	for _, args := range [][]string{
		{"--read-only", "analytics", "audience-exports", "create", "123", "--audience=123/audiences/9", "--dimensions=deviceId"},
		{"analytics", "audience-exports", "create", "123", "--audience=999/audiences/9", "--dimensions=deviceId"},
		{"analytics", "audience-exports", "create", "123", "--audience=123/audiences/9", "--dimensions=deviceId,deviceId"},
	} {
		denied := executeWithAnalyticsDataTestService(t, append([]string{"--account=a@b.com", "--json"}, args...), svc)
		if denied.err == nil || calls != 1 {
			t.Fatalf("unsafe create reached Google: %v (err=%v)", args, denied.err)
		}
	}

	dry := executeWithAnalyticsDataTestService(t, []string{
		"--account=a@b.com", "--json", "--dry-run",
		"analytics", "audience-exports", "create", "123",
		"--audience=123/audiences/9", "--dimensions=deviceId",
	}, svc)
	if dry.err != nil || calls != 1 {
		t.Fatalf("dry run executed or failed: %v calls=%d", dry.err, calls)
	}
}
