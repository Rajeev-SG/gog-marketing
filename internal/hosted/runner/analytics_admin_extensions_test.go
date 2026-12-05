package runner

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"

	analyticsadminalpha "google.golang.org/api/analyticsadmin/v1alpha"
	analyticsadmin "google.golang.org/api/analyticsadmin/v1beta"
	"google.golang.org/api/option"

	"github.com/openclaw/gogcli/internal/googleapi"
)

func analyticsExtensionFixture(t *testing.T, seen *[]string) func(*Engine) {
	t.Helper()

	return func(engine *Engine) {
		respond := func(r *http.Request, value any) (*http.Response, error) {
			*seen = append(*seen, r.Method+" "+r.URL.Path)

			data, err := json.Marshal(value)
			if err != nil {
				return nil, fmt.Errorf("encode fixture: %w", err)
			}

			return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(strings.NewReader(string(data))), Request: r}, nil
		}
		engine.NativeServices.AnalyticsAdminAlpha = func(ctx context.Context, _ string) (*analyticsadminalpha.Service, error) {
			transport := nativeFixtureTransport(func(r *http.Request) (*http.Response, error) {
				switch {
				case r.URL.Path == "/v1alpha/properties/123/audiences" && r.Method == http.MethodGet:
					return respond(r, map[string]any{"audiences": []map[string]any{{"name": "properties/123/audiences/9", "displayName": "Buyers"}}})
				case r.URL.Path == "/v1alpha/properties/123/channelGroups":
					return respond(r, map[string]any{"channelGroups": []map[string]any{{"name": "properties/123/channelGroups/4"}}})
				case r.URL.Path == "/v1alpha/properties/123/channelGroups/4":
					return respond(r, map[string]any{"name": "properties/123/channelGroups/4"})
				case r.URL.Path == "/v1alpha/properties/123/bigQueryLinks/abc567":
					return respond(r, map[string]any{"name": "properties/123/bigQueryLinks/abc567", "project": "projects/42"})
				case r.URL.Path == "/v1alpha/properties/123/dataStreams/456/eventCreateRules":
					return respond(r, map[string]any{"eventCreateRules": []map[string]any{{"name": "properties/123/dataStreams/456/eventCreateRules/7", "destinationEvent": "purchase_alt"}}})
				case strings.HasPrefix(r.URL.Path, "/v1alpha/properties/123/dataStreams/456/eventCreateRules/"):
					return respond(r, map[string]any{"name": strings.TrimPrefix(r.URL.Path, "/v1alpha/"), "destinationEvent": "purchase_alt"})
				case strings.HasSuffix(r.URL.Path, ":archive"):
					if r.URL.Path != "/v1alpha/properties/123/audiences/9:archive" || r.Method != http.MethodPost {
						t.Errorf("unexpected archive request %s %s", r.Method, r.URL)
					}

					return respond(r, map[string]any{})
				case strings.HasPrefix(r.URL.Path, "/v1alpha/properties/123/audiences"):
					var body map[string]any
					if r.Body != nil {
						_ = json.NewDecoder(r.Body).Decode(&body)
					}

					if body == nil {
						body = map[string]any{}
					}

					if r.Method == http.MethodPost {
						body["name"] = "properties/123/audiences/9"
					}

					return respond(r, body)
				default:
					t.Errorf("unexpected request %s %s", r.Method, r.URL)
					return respond(r, map[string]any{})
				}
			})

			return analyticsadminalpha.NewService(ctx, option.WithHTTPClient(&http.Client{Transport: googleapi.GuardedTransport(ctx, transport)}))
		}
		engine.NativeServices.AnalyticsAdmin = func(ctx context.Context, _ string) (*analyticsadmin.Service, error) {
			transport := nativeFixtureTransport(func(r *http.Request) (*http.Response, error) {
				if r.Method != http.MethodPatch || r.URL.Path != "/v1beta/properties/123" {
					t.Errorf("unexpected request %s %s", r.Method, r.URL)
				}

				return respond(r, map[string]any{"name": "properties/123", "displayName": "Renamed"})
			})

			return analyticsadmin.NewService(ctx, option.WithHTTPClient(&http.Client{Transport: googleapi.GuardedTransport(ctx, transport)}))
		}
	}
}

func TestNativeAnalyticsAdminExtensionsBindExactPaths(t *testing.T) {
	var seen []string
	harness := newHarness(t, func(engine *Engine, _ *recordedDiscoverer) { analyticsExtensionFixture(t, &seen)(engine) })

	call := func(name string, scope string, destructive bool, args map[string]any) capturedResponse {
		body := nativeToolBody(t, func(req *Request) {
			req.Tool = &ToolInvocation{Name: name, Arguments: args, Authorization: ToolAuthorization{
				Service: "analytics", AllowedTools: []string{name}, Scopes: []string{"https://www.googleapis.com/auth/" + scope}, AllowWrite: true, AllowDestructive: destructive,
				Resource: &ResourceGrantInput{Service: "analytics", ResourceType: "property", ResourceID: "properties/123", Enabled: true},
			}}
		})

		return postExecute(t, harness.server, signInvocation(t, body, func(claims map[string]any) { claims["operation"] = OperationToolCall }), body)
	}

	for _, tc := range []struct {
		name string
		args map[string]any
		want string
	}{
		{"analytics_properties_update", map[string]any{"property": "properties/123", "display_name": "Renamed"}, "PATCH /v1beta/properties/123"},
		{"analytics_audiences_list", map[string]any{"property": "properties/123"}, "GET /v1alpha/properties/123/audiences"},
		{"analytics_audiences_get", map[string]any{"property": "properties/123", "resource_id": "9"}, "GET /v1alpha/properties/123/audiences/9"},
		{"analytics_audiences_create", map[string]any{"property": "properties/123", "body_json": `{"displayName":"Buyers","description":"d","membershipDurationDays":30,"filterClauses":[{}]}`}, "POST /v1alpha/properties/123/audiences"},
		{"analytics_audiences_update", map[string]any{"property": "properties/123", "resource_id": "9", "body_json": `{"displayName":"Buyers"}`, "update_mask": "display_name"}, "PATCH /v1alpha/properties/123/audiences/9"},
		{"analytics_audiences_archive", map[string]any{"property": "properties/123", "resource_id": "9"}, "POST /v1alpha/properties/123/audiences/9:archive"},
		{"analytics_channel-groups_list", map[string]any{"property": "properties/123"}, "GET /v1alpha/properties/123/channelGroups"},
		{"analytics_bigquery-links_get", map[string]any{"property": "properties/123", "resource_id": "abc567"}, "GET /v1alpha/properties/123/bigQueryLinks/abc567"},
		{"analytics_event-rules_list", map[string]any{"property": "properties/123", "data_stream": "properties/123/dataStreams/456"}, "GET /v1alpha/properties/123/dataStreams/456/eventCreateRules"},
		{"analytics_event-rules_get", map[string]any{"property": "properties/123", "data_stream": "properties/123/dataStreams/456", "resource_id": "7"}, "GET /v1alpha/properties/123/dataStreams/456/eventCreateRules/7"},
	} {
		response := call(tc.name, "analytics.edit", true, tc.args)
		if !response.OK {
			t.Fatalf("%s failed: %s", tc.name, response.Body)
		}

		if len(seen) == 0 || seen[len(seen)-1] != tc.want {
			t.Fatalf("%s saw %v, want %s", tc.name, seen, tc.want)
		}
	}
}

func TestNativeAnalyticsAdminExtensionsDenialsNeverReachGoogle(t *testing.T) {
	var seen []string
	harness := newHarness(t, func(engine *Engine, _ *recordedDiscoverer) { analyticsExtensionFixture(t, &seen)(engine) })

	call := func(name, scope string, destructive bool, args map[string]any) capturedResponse {
		body := nativeToolBody(t, func(req *Request) {
			req.Tool = &ToolInvocation{Name: name, Arguments: args, Authorization: ToolAuthorization{
				Service: "analytics", AllowedTools: []string{name}, Scopes: []string{"https://www.googleapis.com/auth/" + scope}, AllowWrite: true, AllowDestructive: destructive,
				Resource: &ResourceGrantInput{Service: "analytics", ResourceType: "property", ResourceID: "properties/123", Enabled: true},
			}}
		})

		return postExecute(t, harness.server, signInvocation(t, body, func(claims map[string]any) { claims["operation"] = OperationToolCall }), body)
	}

	audience := map[string]any{"property": "properties/123", "resource_id": "9"}
	for _, tc := range []struct {
		name        string
		scope       string
		destructive bool
		args        map[string]any
	}{
		{"analytics_audiences_create", "analytics.readonly", true, map[string]any{"property": "properties/123", "body_json": `{"displayName":"Buyers","description":"d","membershipDurationDays":30,"filterClauses":[{}]}`}},
		{"analytics_audiences_update", "analytics.readonly", true, map[string]any{"property": "properties/123", "resource_id": "9", "body_json": `{"displayName":"Buyers"}`, "update_mask": "display_name"}},
		{"analytics_audiences_archive", "analytics.readonly", true, audience},
		{"analytics_audiences_archive", "analytics.edit", false, audience},
		{"analytics_properties_update", "analytics.readonly", true, map[string]any{"property": "properties/123", "display_name": "Renamed"}},
		{"analytics_audiences_update", "analytics.edit", true, map[string]any{"property": "properties/123", "resource_id": "9", "body_json": `{"displayName":"Buyers"}`, "update_mask": "*"}},
		{"analytics_audiences_list", "analytics.edit", false, map[string]any{"property": "properties/999"}},
		{"analytics_event-rules_list", "analytics.edit", false, map[string]any{"property": "properties/999", "data_stream": "properties/999/dataStreams/456"}},
		{"analytics_audiences_get", "analytics.edit", false, map[string]any{"property": "properties/123", "resource_id": "not-a-number"}},
		{"analytics_audiences_create", "analytics.edit", true, map[string]any{"property": "properties/123", "body_json": "@/etc/passwd"}},
		{"analytics_audiences_create", "analytics.edit", true, map[string]any{"property": "properties/123", "body_json": `{"displayName":"x","description":"d","membershipDurationDays":30,"filterClauses":[{}],"name":"properties/999/audiences/1"}`}},
	} {
		before := len(seen)

		response := call(tc.name, tc.scope, tc.destructive, tc.args)
		if response.OK || len(seen) != before {
			t.Fatalf("%s was not denied locally: %s (seen %v)", tc.name, response.Body, seen[before:])
		}
	}

	denied := call("analytics_event-rules_list", "analytics.edit", false, map[string]any{"property": "properties/123", "data_stream": "properties/999/dataStreams/456"})
	if denied.OK || len(seen) != 0 {
		t.Fatalf("cross-property stream reached Google: %s %v", denied.Body, seen)
	}
}

func TestNativeAnalyticsAdminExtensionsAudienceUpdateMask(t *testing.T) {
	var mask atomic.Value
	harness := newHarness(t, func(engine *Engine, _ *recordedDiscoverer) {
		engine.NativeServices.AnalyticsAdminAlpha = func(ctx context.Context, _ string) (*analyticsadminalpha.Service, error) {
			transport := nativeFixtureTransport(func(r *http.Request) (*http.Response, error) {
				mask.Store(r.URL.Query().Get("updateMask"))
				return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(strings.NewReader(`{"name":"properties/123/audiences/9"}`)), Request: r}, nil
			})

			return analyticsadminalpha.NewService(ctx, option.WithHTTPClient(&http.Client{Transport: googleapi.GuardedTransport(ctx, transport)}))
		}
	})
	body := nativeToolBody(t, func(req *Request) {
		req.Tool = &ToolInvocation{Name: "analytics_audiences_update", Arguments: map[string]any{"property": "properties/123", "resource_id": "9", "body_json": `{"description":"Updated"}`, "update_mask": "description"}, Authorization: ToolAuthorization{
			Service: "analytics", AllowedTools: []string{"analytics_audiences_update"}, Scopes: []string{"https://www.googleapis.com/auth/analytics.edit"}, AllowWrite: true,
			Resource: &ResourceGrantInput{Service: "analytics", ResourceType: "property", ResourceID: "properties/123", Enabled: true},
		}}
	})

	response := postExecute(t, harness.server, signInvocation(t, body, func(claims map[string]any) { claims["operation"] = OperationToolCall }), body)
	if !response.OK || mask.Load() != "description" {
		t.Fatalf("mask lost: %s mask=%v", response.Body, mask.Load())
	}
}
