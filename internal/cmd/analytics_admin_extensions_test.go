package cmd

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	analyticsadminalpha "google.golang.org/api/analyticsadmin/v1alpha"
	"google.golang.org/api/option"

	"github.com/openclaw/gogcli/internal/app"
	"github.com/openclaw/gogcli/internal/googleapi"
)

func newAnalyticsAdminAlphaTestService(t *testing.T, handler http.Handler) *analyticsadminalpha.Service {
	t.Helper()
	svc, closeServer := newGoogleTestService(t, handler, analyticsadminalpha.NewService)
	t.Cleanup(closeServer)
	return svc
}

func executeWithAnalyticsAdminAlphaTestService(t *testing.T, args []string, svc *analyticsadminalpha.Service) executeTestResult {
	t.Helper()
	return executeWithTestRuntime(t, args, &app.Runtime{Services: app.Services{
		AnalyticsAdminAlpha: func(context.Context, string) (*analyticsadminalpha.Service, error) {
			return svc, nil
		},
	}})
}

func TestAnalyticsAdminExtensionReadsUseExactPaths(t *testing.T) {
	var requests []string
	svc := newAnalyticsAdminAlphaTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests = append(requests, r.Method+" "+r.URL.Path)
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/v1alpha/properties/123/audiences":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"audiences": []map[string]any{{"name": "properties/123/audiences/9", "displayName": "Buyers", "membershipDurationDays": 30}},
			})
		case "/v1alpha/properties/123/audiences/9":
			_ = json.NewEncoder(w).Encode(map[string]any{"name": "properties/123/audiences/9", "displayName": "Buyers"})
		case "/v1alpha/properties/123/channelGroups":
			_ = json.NewEncoder(w).Encode(map[string]any{"channelGroups": []map[string]any{{"name": "properties/123/channelGroups/4", "displayName": "Paid"}}})
		case "/v1alpha/properties/123/channelGroups/4":
			_ = json.NewEncoder(w).Encode(map[string]any{"name": "properties/123/channelGroups/4", "displayName": "Paid"})
		case "/v1alpha/properties/123/bigQueryLinks":
			_ = json.NewEncoder(w).Encode(map[string]any{"bigqueryLinks": []map[string]any{{"name": "properties/123/bigQueryLinks/abc567", "project": "projects/42"}}})
		case "/v1alpha/properties/123/bigQueryLinks/abc567":
			_ = json.NewEncoder(w).Encode(map[string]any{"name": "properties/123/bigQueryLinks/abc567", "project": "projects/42"})
		case "/v1alpha/properties/123/dataStreams/456/eventCreateRules":
			_ = json.NewEncoder(w).Encode(map[string]any{"eventCreateRules": []map[string]any{{"name": "properties/123/dataStreams/456/eventCreateRules/7", "destinationEvent": "purchase_alt"}}})
		case "/v1alpha/properties/123/dataStreams/456/eventCreateRules/7":
			_ = json.NewEncoder(w).Encode(map[string]any{"name": "properties/123/dataStreams/456/eventCreateRules/7", "destinationEvent": "purchase_alt"})
		default:
			t.Errorf("unexpected request %s %s", r.Method, r.URL)
			http.NotFound(w, r)
		}
	}))

	for _, tc := range []struct {
		args []string
		want string
	}{
		{[]string{"analytics", "audiences", "list", "123"}, "Buyers"},
		{[]string{"analytics", "audiences", "get", "properties/123/audiences/9"}, "audiences/9"},
		{[]string{"analytics", "channel-groups", "list", "properties/123"}, "Paid"},
		{[]string{"analytics", "channel-groups", "get", "123/channelGroups/4"}, "channelGroups/4"},
		{[]string{"analytics", "bigquery-links", "list", "123"}, "projects/42"},
		{[]string{"analytics", "bigquery-links", "get", "123/bigQueryLinks/abc567"}, "bigQueryLinks/abc567"},
		{[]string{"analytics", "event-rules", "list", "123/dataStreams/456"}, "purchase_alt"},
		{[]string{"analytics", "event-rules", "get", "properties/123/dataStreams/456", "7"}, "eventCreateRules/7"},
	} {
		result := executeWithAnalyticsAdminAlphaTestService(t, append([]string{"--account=a@b.com", "--json"}, tc.args...), svc)
		if result.err != nil || !strings.Contains(result.stdout, tc.want) {
			t.Fatalf("%v: err=%v stdout=%s", tc.args, result.err, result.stdout)
		}
	}
	if len(requests) != 8 {
		t.Fatalf("requests = %v", requests)
	}
}

func TestAnalyticsAudienceCreateSanitizesBody(t *testing.T) {
	var wire map[string]any
	var mask string
	svc := newAnalyticsAdminAlphaTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/v1alpha/properties/123/audiences" {
			t.Fatalf("unexpected request %s %s", r.Method, r.URL)
		}
		if err := json.NewDecoder(r.Body).Decode(&wire); err != nil {
			t.Fatal(err)
		}
		mask = r.URL.Query().Get("updateMask")
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"name": "properties/123/audiences/9", "displayName": "Buyers"})
	}))

	body := `{"displayName":"Buyers","description":"High intent","membershipDurationDays":30,"adsPersonalizationEnabled":true,"createTime":"2020-01-01T00:00:00Z","bogusField":"x","filterClauses":[{"scope":"ACROSS_ALL_SESSIONS","simpleFilter":{"scope":"ACROSS_ALL_SESSIONS"}}]}`
	result := executeWithAnalyticsAdminAlphaTestService(t, []string{"--account=a@b.com", "--json", "analytics", "audiences", "create", "properties/123", "--json-file=" + body}, svc)
	if result.err != nil {
		t.Fatalf("create: %v (%s)", result.err, result.stderr)
	}
	if mask != "" {
		t.Fatalf("create must not send an update mask: %q", mask)
	}
	if _, present := wire["bogusField"]; present {
		t.Fatalf("unknown field reached the wire: %v", wire)
	}
	for _, field := range []string{"adsPersonalizationEnabled", "createTime"} {
		if _, present := wire[field]; present {
			t.Fatalf("output-only field %s reached the wire: %v", field, wire)
		}
	}
	if wire["displayName"] != "Buyers" || wire["membershipDurationDays"] != float64(30) {
		t.Fatalf("allowlisted fields lost: %v", wire)
	}

	for _, bad := range []string{
		`{"displayName":"Buyers","description":"d","membershipDurationDays":30,"filterClauses":[{}],"name":"properties/999/audiences/1"}`,
		`{"displayName":"Buyers","description":"d","membershipDurationDays":0,"filterClauses":[{}]}`,
		`{"displayName":"Buyers","description":"d","membershipDurationDays":600,"filterClauses":[{}]}`,
		`{"displayName":"Buyers","membershipDurationDays":30,"filterClauses":[{}]}`,
	} {
		denied := executeWithAnalyticsAdminAlphaTestService(t, []string{"--account=a@b.com", "--json", "analytics", "audiences", "create", "123", "--json-file=" + bad}, svc)
		if denied.err == nil {
			t.Fatalf("invalid audience body accepted: %s", bad)
		}
	}
}

func TestAnalyticsAudienceCreateDoesNotRetryUncertainOutput(t *testing.T) {
	var attempts atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		attempts.Add(1)
		w.WriteHeader(http.StatusInternalServerError)
	}))
	t.Cleanup(server.Close)
	client := &http.Client{Transport: googleapi.NewRetryTransport(server.Client().Transport)}
	service, err := analyticsadminalpha.NewService(t.Context(), option.WithEndpoint(server.URL+"/"), option.WithHTTPClient(client))
	if err != nil {
		t.Fatal(err)
	}

	body := `{"displayName":"Buyers","description":"High intent","membershipDurationDays":30,"filterClauses":[{"scope":"ACROSS_ALL_SESSIONS","simpleFilter":{"scope":"ACROSS_ALL_SESSIONS"}}]}`
	args := []string{"--account=user@example.test", "--json", "analytics", "audiences", "create", "properties/123", "--json-file=" + body}
	result := executeWithAnalyticsAdminAlphaTestService(t, args, service)
	if result.err == nil || attempts.Load() != 1 {
		t.Fatalf("expected one failed request, got %d requests and error %v", attempts.Load(), result.err)
	}
}

func TestAnalyticsAudienceUpdateMaskAllowlist(t *testing.T) {
	var wire map[string]any
	var mask string
	svc := newAnalyticsAdminAlphaTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPatch || r.URL.Path != "/v1alpha/properties/123/audiences/9" {
			t.Fatalf("unexpected request %s %s", r.Method, r.URL)
		}
		if err := json.NewDecoder(r.Body).Decode(&wire); err != nil {
			t.Fatal(err)
		}
		mask = r.URL.Query().Get("updateMask")
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(wire)
	}))

	result := executeWithAnalyticsAdminAlphaTestService(t, []string{"--account=a@b.com", "--json", "analytics", "audiences", "update", "properties/123/audiences/9", "--json-file={\"displayName\":\"Repeat buyers\"}", "--update-mask=display_name"}, svc)
	if result.err != nil {
		t.Fatalf("update: %v (%s)", result.err, result.stderr)
	}
	if mask != "display_name" || wire["name"] != "properties/123/audiences/9" || wire["displayName"] != "Repeat buyers" {
		t.Fatalf("update wire = %v mask = %q", wire, mask)
	}

	for _, bad := range []struct {
		name, body, mask string
	}{
		{"wildcard", `{"displayName":"x"}`, "*"},
		{"immutable", `{"membershipDurationDays":30}`, "membership_duration_days"},
		{"absent", `{"displayName":"x"}`, "description"},
		{"foreign name", `{"name":"properties/999/audiences/9","displayName":"x"}`, "display_name"},
		{"empty mask", `{"displayName":"x"}`, ""},
	} {
		before := mask
		denied := executeWithAnalyticsAdminAlphaTestService(t, []string{"--account=a@b.com", "--json", "analytics", "audiences", "update", "properties/123/audiences/9", "--json-file=" + bad.body, "--update-mask=" + bad.mask}, svc)
		if denied.err == nil || mask != before {
			t.Fatalf("%s: invalid update accepted (err=%v)", bad.name, denied.err)
		}
	}
}

func TestAnalyticsAudienceArchiveRequiresForce(t *testing.T) {
	calls := 0
	svc := newAnalyticsAdminAlphaTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.Method != http.MethodPost || r.URL.Path != "/v1alpha/properties/123/audiences/9:archive" {
			t.Fatalf("unexpected request %s %s", r.Method, r.URL)
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{})
	}))
	if result := executeWithAnalyticsAdminAlphaTestService(t, []string{"--account=a@b.com", "--no-input", "analytics", "audiences", "archive", "123/audiences/9"}, svc); result.err == nil || calls != 0 {
		t.Fatalf("archive without --force reached Google: %v", result.err)
	}
	if result := executeWithAnalyticsAdminAlphaTestService(t, []string{"--account=a@b.com", "--json", "analytics", "audiences", "archive", "123/audiences/9", "--force"}, svc); result.err != nil || calls != 1 {
		t.Fatalf("archive failed: %v %s", result.err, result.stderr)
	}
}

func TestAnalyticsAdminExtensionSelectorsRejectBeforeService(t *testing.T) {
	svc := newAnalyticsAdminAlphaTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Fatalf("invalid selector reached Google: %s %s", r.Method, r.URL)
	}))
	for _, args := range [][]string{
		{"analytics", "audiences", "list", "accounts/1"},
		{"analytics", "audiences", "get", "properties/123/audiences/not-numeric"},
		{"analytics", "audiences", "get", "properties/abc/audiences/1"},
		{"analytics", "channel-groups", "get", "properties/123/channelGroups/x"},
		{"analytics", "bigquery-links", "get", "properties/123/bigQueryLinks/../1"},
		{"analytics", "event-rules", "list", "properties/123"},
		{"analytics", "event-rules", "get", "properties/123/dataStreams/456", "seven"},
	} {
		result := executeWithAnalyticsAdminAlphaTestService(t, append([]string{"--account=a@b.com", "--json"}, args...), svc)
		if result.err == nil {
			t.Fatalf("invalid selector accepted: %v", args)
		}
	}
}

func TestAnalyticsAdminExtensionWriteSafety(t *testing.T) {
	svc := newAnalyticsAdminAlphaTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Fatalf("blocked write reached Google: %s %s", r.Method, r.URL)
	}))
	body := `{"displayName":"Buyers","description":"d","membershipDurationDays":30,"filterClauses":[{}]}`
	for _, args := range [][]string{
		{"--read-only", "analytics", "audiences", "create", "123", "--json-file=" + body},
		{"--read-only", "analytics", "audiences", "archive", "123/audiences/9", "--force"},
		{"--read-only", "analytics", "audiences", "update", "123/audiences/9", "--json-file={\"displayName\":\"x\"}", "--update-mask=display_name"},
	} {
		result := executeWithAnalyticsAdminAlphaTestService(t, append([]string{"--account=a@b.com", "--json"}, args...), svc)
		if result.err == nil {
			t.Fatalf("unsafe write was not blocked: %v", args)
		}
	}
	if result := executeWithAnalyticsAdminAlphaTestService(t, []string{"--account=a@b.com", "--json", "--dry-run", "analytics", "audiences", "create", "123", "--json-file=" + body}, svc); result.err != nil {
		t.Fatalf("dry run failed: %v", result.err)
	}
}
