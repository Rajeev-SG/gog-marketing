package runner

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestAnalyticsAlphaReadBindingsMatchReviewedSurface(t *testing.T) {
	for _, spec := range analyticsAlphaReadBindingSpecs {
		name := analyticsAlphaToolNameForBinding(spec.Command)
		if spec.List {
			binding, ok := nativeBinding(name + "_list")
			assertAnalyticsAlphaBinding(t, ok, binding, spec, false)
		}

		if spec.Get {
			binding, ok := nativeBinding(name + "_get")
			assertAnalyticsAlphaBinding(t, ok, binding, spec, true)
		}
	}
}

func assertAnalyticsAlphaBinding(t *testing.T, ok bool, binding NativeToolBinding, spec analyticsAlphaReadBindingSpec, item bool) {
	t.Helper()

	operation := "list"
	if item {
		operation = "get"
	}
	name := analyticsAlphaToolNameForBinding(spec.Command) + "_" + operation

	if !ok {
		t.Fatalf("%s has no runner binding", name)
	}

	if binding.Write || binding.destructive || len(binding.methods) != 1 || binding.methods[0] != http.MethodGet {
		t.Fatalf("%s is not a safe read: %+v", name, binding)
	}

	if len(binding.hosts) != 1 || binding.hosts[0] != analyticsAlphaAdminHost {
		t.Fatalf("%s host = %v", name, binding.hosts)
	}

	if strings.Join(binding.scopes, ",") != "analytics.edit,analytics.readonly" {
		t.Fatalf("%s scopes = %v", name, binding.scopes)
	}

	args := map[string]any{"property": "properties/123", "data_stream": "properties/123/dataStreams/456", "account": "accounts/987", "resource_id": "abc123"}

	paths, err := binding.argumentPaths(args)
	if err != nil || len(paths) != 1 {
		t.Fatalf("%s valid path: %v %v", name, paths, err)
	}
	var want string

	switch spec.Parent {
	case "account":
		if binding.ResourceType != "account" || binding.ResourceArgument != "account" {
			t.Fatalf("%s account resource binding = %s/%s", name, binding.ResourceType, binding.ResourceArgument)
		}
		want = "/v1alpha/accounts/987/" + spec.API
	case "stream":
		if binding.ResourceType != ResourceTypeProperty {
			t.Fatalf("%s stream resource type = %s", name, binding.ResourceType)
		}
		want = "/v1alpha/properties/123/dataStreams/456/" + spec.API
	default:
		if binding.ResourceType != ResourceTypeProperty || binding.ResourceArgument != ResourceTypeProperty {
			t.Fatalf("%s property resource binding = %s/%s", name, binding.ResourceType, binding.ResourceArgument)
		}
		want = "/v1alpha/properties/123/" + spec.API
	}

	if item && spec.List {
		want += "/abc123"
	}

	if paths[0] != want {
		t.Fatalf("%s path = %q, want %q", name, paths[0], want)
	}

	var badArgs []map[string]any

	switch spec.Parent {
	case "account":
		badArgs = []map[string]any{
			{"property": "properties/123", "account": "properties/1"},
			{"property": "properties/123", "account": "accounts/abc"},
		}
	case "stream":
		badArgs = []map[string]any{
			{"property": "accounts/1", "data_stream": "properties/123/dataStreams/456"},
			{"property": "properties/123", "data_stream": "properties/999/dataStreams/456"},
			{"property": "properties/123", "data_stream": "properties/123/dataStreams/../456"},
		}
	default:
		badArgs = []map[string]any{
			{"property": "accounts/1"},
			{"property": "properties/abc"},
		}
	}

	if item && spec.List {
		badArgs = append(badArgs, map[string]any{"property": "properties/123", "data_stream": "properties/123/dataStreams/456", "account": "accounts/987", "resource_id": "../1"})
	}

	for _, bad := range badArgs {
		if _, denied := binding.argumentPaths(bad); denied == nil {
			t.Fatalf("%s accepted a malformed or foreign selector: %v", name, bad)
		}
	}
}

func TestAnalyticsAudienceExportBindings(t *testing.T) {
	scopes := "analytics.readonly"

	list, ok := nativeBinding("analytics_audience-exports_list")
	if !ok || list.Write || list.methods[0] != http.MethodGet || strings.Join(list.scopes, ",") != scopes {
		t.Fatalf("list binding = %+v", list)
	}

	paths, err := list.argumentPaths(map[string]any{"property": "properties/123"})
	if err != nil || strings.Join(paths, ",") != "/v1beta/properties/123/audienceExports" {
		t.Fatalf("list path = %v %v", paths, err)
	}

	get, _ := nativeBinding("analytics_audience-exports_get")

	paths, err = get.argumentPaths(map[string]any{"property": "properties/123", "audience_export": "properties/123/audienceExports/abc"})
	if err != nil || strings.Join(paths, ",") != "/v1beta/properties/123/audienceExports/abc" {
		t.Fatalf("get path = %v %v", paths, err)
	}
}

func TestAnalyticsUserLevelReadsStayDormant(t *testing.T) {
	for _, name := range []string{
		"analytics_audience-exports_query",
		"analytics_audience-lists_query",
		"analytics_change-history",
		"analytics_access-report_account",
		"analytics_access-report_property",
	} {
		if _, ok := nativeBinding(name); ok {
			t.Fatalf("%s must not have an agent runner binding until a distinct exposure permission exists", name)
		}
	}
}

func TestAdmitAnalyticsAudienceExportCreate(t *testing.T) {
	invocation := &ToolInvocation{
		Name: "analytics_audience-exports_create",
		Arguments: map[string]any{
			"property":   "properties/123",
			"audience":   "properties/123/audiences/9",
			"dimensions": "deviceId,userId",
		},
	}

	valid := `{"audience":"properties/123/audiences/9","dimensions":[{"dimensionName":"deviceId"},{"dimensionName":"userId"}]}`
	if err := admitAnalyticsAudienceExportCreate(invocation, httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/", strings.NewReader(valid))); err != nil {
		t.Fatalf("valid body rejected: %v", err)
	}

	for _, body := range []string{
		`{"audience":"properties/999/audiences/9","dimensions":[{"dimensionName":"deviceId"},{"dimensionName":"userId"}]}`,
		`{"audience":"properties/123/audiences/9","dimensions":[{"dimensionName":"deviceId"}]}`,
		`{"audience":"properties/123/audiences/9","dimensions":[{"dimensionName":"deviceId"},{"dimensionName":"city"}]}`,
		`{"audience":"properties/123/audiences/9","dimensions":[{"dimensionName":"deviceId"},{"dimensionName":"userId"}],"name":"properties/123/audienceExports/x"}`,
		`{"audience":"properties/123/audiences/9","dimensions":[{"dimensionName":"deviceId","extra":true},{"dimensionName":"userId"}]}`,
	} {
		if err := admitAnalyticsAudienceExportCreate(invocation, httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/", strings.NewReader(body))); err == nil {
			t.Fatalf("unapproved body accepted: %s", body)
		}
	}
}
