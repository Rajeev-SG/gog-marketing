package cmd

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func newAnalyticsDataAlphaTestClient(t *testing.T, handler http.Handler) *analyticsDataAlphaClient {
	t.Helper()
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	return &analyticsDataAlphaClient{client: server.Client(), endpoint: server.URL}
}

func TestAnalyticsDataAlphaExactPaths(t *testing.T) {
	var requests []string
	client := newAnalyticsDataAlphaTestClient(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests = append(requests, r.Method+" "+r.URL.Path)
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/v1alpha/properties/123/propertyQuotasSnapshot":
			_ = json.NewEncoder(w).Encode(map[string]any{"name": "properties/123/propertyQuotasSnapshot"})
		case "/v1alpha/properties/123/reportTasks":
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			definition, _ := body["reportDefinition"].(map[string]any)
			if definition["limit"] != "10000" {
				t.Fatalf("report task body = %v", body)
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"name": "operations/1", "done": false})
		case "/v1alpha/properties/123/reportTasks/7:query":
			_ = json.NewEncoder(w).Encode(map[string]any{"rows": []any{}, "rowCount": 0})
		case "/v1alpha/properties/123/audienceLists":
			_ = json.NewEncoder(w).Encode(map[string]any{"name": "operations/2"})
		case "/v1alpha/properties/123/recurringAudienceLists":
			_ = json.NewEncoder(w).Encode(map[string]any{"name": "properties/123/recurringAudienceLists/9"})
		default:
			t.Errorf("unexpected request %s %s", r.Method, r.URL)
			http.NotFound(w, r)
		}
	}))

	ctx := context.Background()
	if _, err := client.do(ctx, http.MethodGet, "properties/123/propertyQuotasSnapshot", nil); err != nil {
		t.Fatal(err)
	}
	reportTask := AnalyticsReportTaskRequest{ReportDefinition: &AnalyticsReportDefinition{
		Dimensions: []AnalyticsReportDimension{{Name: "date"}},
		Metrics:    []AnalyticsReportMetric{{Name: "sessions"}},
		DateRanges: []AnalyticsReportDateRange{{StartDate: "7daysAgo", EndDate: "today"}},
		Limit:      10000,
	}}
	if _, err := client.do(ctx, http.MethodPost, "properties/123/reportTasks", reportTask); err != nil {
		t.Fatal(err)
	}
	if _, err := client.do(ctx, http.MethodPost, "properties/123/reportTasks/7:query", map[string]any{"limit": "10", "offset": "0"}); err != nil {
		t.Fatal(err)
	}
	audienceBody := AnalyticsAudienceListRequest{Audience: "properties/123/audiences/9", Dimensions: []AnalyticsAudienceDimension{{DimensionName: "deviceId"}}}
	if _, err := client.do(ctx, http.MethodPost, "properties/123/audienceLists", audienceBody); err != nil {
		t.Fatal(err)
	}
	recurringBody := AnalyticsRecurringAudienceListRequest{Audience: "properties/123/audiences/9", Dimensions: []AnalyticsAudienceDimension{{DimensionName: "deviceId"}}}
	if _, err := client.do(ctx, http.MethodPost, "properties/123/recurringAudienceLists", recurringBody); err != nil {
		t.Fatal(err)
	}
	if len(requests) != 5 {
		t.Fatalf("requests = %v", requests)
	}
}

func TestAnalyticsDataAlphaSelectors(t *testing.T) {
	for _, raw := range []string{"properties/123/reportTasks/../7", "properties/123/audienceLists/7", "properties/abc/reportTasks/7"} {
		if _, err := analyticsDataAlphaChild(raw, "reportTasks"); err == nil {
			t.Fatalf("invalid report task accepted: %s", raw)
		}
	}
	for _, raw := range []string{"accounts/123", "properties/abc"} {
		if _, err := analyticsDataAlphaProperty(raw); err == nil {
			t.Fatalf("invalid property accepted: %s", raw)
		}
	}
}

func TestAnalyticsDataAlphaCreatesHonourReadOnlyAndDryRun(t *testing.T) {
	for _, args := range [][]string{
		{"--read-only", "analytics", "report-tasks", "create", "123", "--dimensions=date", "--metrics=sessions"},
		{"--read-only", "analytics", "audience-lists", "create", "123", "--audience=123/audiences/9", "--dimensions=deviceId"},
		{"--read-only", "analytics", "recurring-audience-lists", "create", "123", "--audience=123/audiences/9", "--dimensions=deviceId"},
	} {
		result := executeWithTestRuntime(t, append([]string{"--account=a@b.com", "--json"}, args...), nil)
		if result.err == nil {
			t.Fatalf("read-only create executed: %v", args)
		}
	}

	for _, args := range [][]string{
		{"--dry-run", "analytics", "report-tasks", "create", "123", "--dimensions=date", "--metrics=sessions"},
		{"--dry-run", "analytics", "audience-lists", "create", "123", "--audience=123/audiences/9", "--dimensions=deviceId"},
		{"--dry-run", "analytics", "recurring-audience-lists", "create", "123", "--audience=123/audiences/9", "--dimensions=deviceId"},
	} {
		result := executeWithTestRuntime(t, append([]string{"--account=a@b.com", "--json"}, args...), nil)
		if result.err != nil {
			t.Fatalf("dry run failed: %v (%s)", args, result.stderr)
		}
		if !strings.Contains(result.stdout, "\"dry_run\": true") {
			t.Fatalf("dry run plan = %s", result.stdout)
		}
	}
}
