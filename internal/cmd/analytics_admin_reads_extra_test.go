package cmd

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/mark3labs/mcp-go/mcp"
)

func TestAnalyticsAccountsAndAuditReads(t *testing.T) {
	var requests []string
	var accessBody map[string]any
	svc := newAnalyticsAdminAlphaTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests = append(requests, r.Method+" "+r.URL.Path)
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/v1alpha/accounts":
			_ = json.NewEncoder(w).Encode(map[string]any{"accounts": []map[string]any{{"name": "accounts/987", "displayName": "Personal"}}})
		case "/v1alpha/accounts/987":
			_ = json.NewEncoder(w).Encode(map[string]any{"name": "accounts/987", "displayName": "Personal"})
		case "/v1alpha/accounts/987:searchChangeHistoryEvents":
			_ = json.NewEncoder(w).Encode(map[string]any{"changeHistoryEvents": []map[string]any{{
				"id": "1", "changeTime": "2026-12-01T00:00:00Z", "userActorEmail": "owner@example.test",
				"changes": []map[string]any{{"action": "UPDATED", "resource": "properties/123"}},
			}}})
		case "/v1alpha/accounts/987:runAccessReport":
			if err := json.NewDecoder(r.Body).Decode(&accessBody); err != nil {
				t.Fatal(err)
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"rowCount": 1, "rows": []map[string]any{{"dimensionValues": []map[string]any{{"value": "owner@example.test"}}}}})
		case "/v1alpha/properties/123:runAccessReport":
			_ = json.NewEncoder(w).Encode(map[string]any{"rowCount": 0, "rows": []map[string]any{}})
		default:
			t.Errorf("unexpected request %s %s", r.Method, r.URL)
			http.NotFound(w, r)
		}
	}))

	commands := [][]string{
		{"analytics", "account-resources", "list"},
		{"analytics", "account-resources", "get", "987"},
		{"analytics", "change-history", "987", "--user-level", "--from=2026-12-01T00:00:00Z", "--to=2026-12-02T00:00:00Z"},
		{"analytics", "access-report", "account", "987", "--dimensions=userEmail", "--user-level"},
		{"analytics", "access-report", "property", "123", "--dimensions=userEmail", "--user-level"},
	}
	for _, args := range commands {
		result := executeWithAnalyticsAdminAlphaTestService(t, append([]string{"--account=a@b.com", "--json"}, args...), svc)
		if result.err != nil {
			t.Fatalf("%v: err=%v stdout=%s stderr=%s", args, result.err, result.stdout, result.stderr)
		}
	}
	if accessBody["limit"] != "100" {
		t.Fatalf("access report body = %v", accessBody)
	}
	if len(requests) != 5 {
		t.Fatalf("requests = %v", requests)
	}
}

func TestAnalyticsAuditReadsRequireUserAcknowledgementAndKnownFields(t *testing.T) {
	svc := newAnalyticsAdminAlphaTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Fatalf("unsafe audit read reached Google: %s %s", r.Method, r.URL)
	}))
	for _, args := range [][]string{
		{"analytics", "access-report", "account", "987", "--dimensions=userEmail"},
		{"analytics", "access-report", "property", "123", "--dimensions=userEmail"},
		{"analytics", "access-report", "account", "987", "--dimensions=madeUpDimension", "--user-level"},
		{"analytics", "access-report", "account", "987", "--dimensions=userEmail", "--metrics=madeUpMetric", "--user-level"},
		{"analytics", "access-report", "account", "properties/123", "--dimensions=userEmail", "--user-level"},
		{"analytics", "change-history", "properties/123", "--user-level"},
		{"analytics", "change-history", "987"},
		{"analytics", "account-resources", "get", "properties/123"},
	} {
		result := executeWithAnalyticsAdminAlphaTestService(t, append([]string{"--account=a@b.com", "--json"}, args...), svc)
		if result.err == nil {
			t.Fatalf("invalid audit read accepted: %v", args)
		}
	}
}

func TestHostedChangeHistoryIsSinglePageBounded(t *testing.T) {
	tool := findAnalyticsTool(t, "analytics_change-history")
	schema := mcp.NewTool(tool.Name, tool.Options...).InputSchema.Properties
	if _, ok := schema["all"]; ok {
		t.Fatal("hosted change history must not expose unbounded --all")
	}
	limit, ok := schema["max"].(map[string]any)
	if !ok || limit["maximum"] != 200 {
		t.Fatalf("hosted change history max = %v", schema["max"])
	}
}
