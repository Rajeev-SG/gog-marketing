package runner

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestAnalyticsRemainingReadBindings(t *testing.T) {
	cases := []struct {
		name   string
		args   map[string]any
		method string
		path   string
	}{
		{"analytics_account-resources_list", nil, http.MethodGet, "/v1alpha/accounts"},
		{"analytics_account-resources_get", map[string]any{"account": "accounts/987"}, http.MethodGet, "/v1alpha/accounts/987"},
		{"analytics_quotas_get", map[string]any{"property": "properties/123"}, http.MethodGet, "/v1alpha/properties/123/propertyQuotasSnapshot"},
		{"analytics_report-tasks_list", map[string]any{"property": "properties/123"}, http.MethodGet, "/v1alpha/properties/123/reportTasks"},
		{"analytics_report-tasks_get", map[string]any{"property": "properties/123", "resource_id": "7"}, http.MethodGet, "/v1alpha/properties/123/reportTasks/7"},
		{"analytics_report-tasks_query", map[string]any{"property": "properties/123", "resource_id": "7"}, http.MethodPost, "/v1alpha/properties/123/reportTasks/7:query"},
		{"analytics_report-tasks_create", map[string]any{"property": "properties/123"}, http.MethodPost, "/v1alpha/properties/123/reportTasks"},
		{"analytics_audience-lists_list", map[string]any{"property": "properties/123"}, http.MethodGet, "/v1alpha/properties/123/audienceLists"},
		{"analytics_audience-lists_get", map[string]any{"property": "properties/123", "resource_id": "abc"}, http.MethodGet, "/v1alpha/properties/123/audienceLists/abc"},
		{"analytics_audience-lists_create", map[string]any{"property": "properties/123"}, http.MethodPost, "/v1alpha/properties/123/audienceLists"},
		{"analytics_recurring-audience-lists_list", map[string]any{"property": "properties/123"}, http.MethodGet, "/v1alpha/properties/123/recurringAudienceLists"},
		{"analytics_recurring-audience-lists_get", map[string]any{"property": "properties/123", "resource_id": "9"}, http.MethodGet, "/v1alpha/properties/123/recurringAudienceLists/9"},
		{"analytics_recurring-audience-lists_create", map[string]any{"property": "properties/123"}, http.MethodPost, "/v1alpha/properties/123/recurringAudienceLists"},
	}

	for _, testCase := range cases {
		binding, ok := nativeBinding(testCase.name)
		if !ok {
			t.Fatalf("%s has no binding", testCase.name)
		}

		if len(binding.methods) != 1 || binding.methods[0] != testCase.method {
			t.Fatalf("%s methods = %v", testCase.name, binding.methods)
		}

		if strings.HasSuffix(testCase.name, "_create") != binding.Write {
			t.Fatalf("%s write = %v", testCase.name, binding.Write)
		}

		paths, err := binding.argumentPaths(testCase.args)
		if err != nil || len(paths) != 1 || paths[0] != testCase.path {
			t.Fatalf("%s path = %v, err = %v", testCase.name, paths, err)
		}
	}

	for _, name := range []string{"analytics_report-tasks_get", "analytics_quotas_get"} {
		binding, _ := nativeBinding(name)

		args := map[string]any{"property": "properties/123", "resource_id": "../7"}
		if name == "analytics_quotas_get" {
			args = map[string]any{"property": "accounts/123"}
		}

		if _, err := binding.argumentPaths(args); err == nil {
			t.Fatalf("%s accepted a malformed selector", name)
		}
	}
}

func TestAdmitAnalyticsDataAlphaCreate(t *testing.T) {
	reportInvocation := &ToolInvocation{
		Name: "analytics_report-tasks_create",
		Arguments: map[string]any{
			"property": "properties/123", "dimensions": "date", "metrics": "sessions",
		},
	}
	defaultReport := `{"reportDefinition":{"dimensions":[{"name":"date"}],"metrics":[{"name":"sessions"}],"dateRanges":[{"startDate":"28daysAgo","endDate":"today"}],"limit":"10000"}}`

	if err := admitAnalyticsDataAlphaRequest(reportInvocation, httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/", strings.NewReader(defaultReport))); err != nil {
		t.Fatalf("default report task rejected: %v", err)
	}

	explicit := &ToolInvocation{
		Name: "analytics_report-tasks_create",
		Arguments: map[string]any{
			"property": "properties/123", "dimensions": "date", "metrics": "sessions",
			"from": "7daysAgo", "to": "yesterday", "limit": 500,
		},
	}
	explicitReport := `{"reportDefinition":{"dimensions":[{"name":"date"}],"metrics":[{"name":"sessions"}],"dateRanges":[{"startDate":"7daysAgo","endDate":"yesterday"}],"limit":"500"}}`

	if err := admitAnalyticsDataAlphaRequest(explicit, httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/", strings.NewReader(explicitReport))); err != nil {
		t.Fatalf("explicit report task rejected: %v", err)
	}

	for _, mismatch := range []string{
		`{"reportDefinition":{"dimensions":[{"name":"date"}],"metrics":[{"name":"sessions"}],"dateRanges":[{"startDate":"30daysAgo","endDate":"today"}],"limit":"10000"}}`,
		`{"reportDefinition":{"dimensions":[{"name":"date"}],"metrics":[{"name":"sessions"}],"dateRanges":[{"startDate":"28daysAgo","endDate":"today"}],"limit":"5"}}`,
	} {
		if err := admitAnalyticsDataAlphaRequest(reportInvocation, httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/", strings.NewReader(mismatch))); err == nil {
			t.Fatalf("mismatched report task accepted: %s", mismatch)
		}
	}

	for _, body := range []string{
		`{"reportDefinition":{"dimensions":[{"name":"date"}],"metrics":[{"name":"sessions"}],"webhookNotification":{"uri":"https://evil.test"}}}`,
		`{"reportDefinition":{"dimensions":[{"name":"date"}]},"extra":true}`,
		`{"reportDefinition":{}}`,
	} {
		if err := admitAnalyticsDataAlphaRequest(reportInvocation, httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/", strings.NewReader(body))); err == nil {
			t.Fatalf("unapproved report task accepted: %s", body)
		}
	}

	audienceInvocation := &ToolInvocation{
		Name: "analytics_audience-lists_create",
		Arguments: map[string]any{
			"property": "properties/123", "audience": "properties/123/audiences/9", "dimensions": "deviceId",
		},
	}
	validAudience := `{"audience":"properties/123/audiences/9","dimensions":[{"dimensionName":"deviceId"}]}`

	if err := admitAnalyticsDataAlphaRequest(audienceInvocation, httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/", strings.NewReader(validAudience))); err != nil {
		t.Fatalf("valid audience list rejected: %v", err)
	}

	for _, body := range []string{
		`{"audience":"properties/999/audiences/9","dimensions":[{"dimensionName":"deviceId"}]}`,
		`{"audience":"properties/123/audiences/9","dimensions":[{"dimensionName":"deviceId"}],"webhookNotification":{"uri":"https://evil.test"}}`,
	} {
		if err := admitAnalyticsDataAlphaRequest(audienceInvocation, httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/", strings.NewReader(body))); err == nil {
			t.Fatalf("unapproved audience list accepted: %s", body)
		}
	}
}

func TestAnalyticsSettingsWriteBindings(t *testing.T) {
	for _, name := range []string{
		"analytics_attribution_update",
		"analytics_google-signals_update",
		"analytics_reporting-identity_update",
	} {
		binding, ok := nativeBinding(name)
		if !ok || !binding.Write || binding.destructive {
			t.Fatalf("%s binding = %+v", name, binding)
		}

		if len(binding.methods) != 1 || binding.methods[0] != http.MethodPatch {
			t.Fatalf("%s methods = %v", name, binding.methods)
		}

		paths, err := binding.argumentPaths(map[string]any{"property": "properties/123"})
		if err != nil || !strings.HasPrefix(paths[0], "/v1alpha/properties/123/") {
			t.Fatalf("%s path = %v, err = %v", name, paths, err)
		}

		if _, err := binding.argumentPaths(map[string]any{"property": "accounts/1"}); err == nil {
			t.Fatalf("%s accepted a non-property selector", name)
		}
	}
}
