package runner

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestAnalyticsConfigWriteBindings(t *testing.T) {
	cases := []struct {
		name   string
		args   map[string]any
		method string
		path   string
	}{
		{"analytics_account-resources_update", map[string]any{"account": "accounts/987"}, http.MethodPatch, "/v1alpha/accounts/987"},
		{"analytics_expanded-datasets_create", map[string]any{"property": "properties/123"}, http.MethodPost, "/v1alpha/properties/123/expandedDataSets"},
		{"analytics_expanded-datasets_update", map[string]any{"property": "properties/123", "resource_id": "7"}, http.MethodPatch, "/v1alpha/properties/123/expandedDataSets/7"},
		{"analytics_calculated-metrics_create", map[string]any{"property": "properties/123"}, http.MethodPost, "/v1alpha/properties/123/calculatedMetrics"},
		{"analytics_calculated-metrics_update", map[string]any{"property": "properties/123", "resource_id": "7"}, http.MethodPatch, "/v1alpha/properties/123/calculatedMetrics/7"},
		{"analytics_conversion-events_create", map[string]any{"property": "properties/123"}, http.MethodPost, "/v1alpha/properties/123/conversionEvents"},
		{"analytics_conversion-events_update", map[string]any{"property": "properties/123", "resource_id": "7"}, http.MethodPatch, "/v1alpha/properties/123/conversionEvents/7"},
		{"analytics_subproperty-sync_update", map[string]any{"property": "properties/123", "resource_id": "7"}, http.MethodPatch, "/v1alpha/properties/123/subpropertySyncConfigs/7"},
		{"analytics_datastreams_enhanced-measurement_update", map[string]any{"property": "properties/123", "resource_id": "456"}, http.MethodPatch, "/v1alpha/properties/123/dataStreams/456/enhancedMeasurementSettings"},
		{"analytics_datastreams_data-redaction_update", map[string]any{"property": "properties/123", "resource_id": "456"}, http.MethodPatch, "/v1alpha/properties/123/dataStreams/456/dataRedactionSettings"},
	}

	for _, testCase := range cases {
		binding, ok := nativeBinding(testCase.name)
		if !ok || !binding.Write || binding.destructive {
			t.Fatalf("%s binding = %+v", testCase.name, binding)
		}

		if len(binding.methods) != 1 || binding.methods[0] != testCase.method {
			t.Fatalf("%s methods = %v", testCase.name, binding.methods)
		}

		paths, err := binding.argumentPaths(testCase.args)
		if err != nil || paths[0] != testCase.path {
			t.Fatalf("%s path = %v, err = %v", testCase.name, paths, err)
		}
	}

	for _, name := range []string{"analytics_expanded-datasets_update", "analytics_datastreams_enhanced-measurement_update"} {
		binding, _ := nativeBinding(name)
		if _, err := binding.argumentPaths(map[string]any{"property": "properties/123", "resource_id": "../7"}); err == nil {
			t.Fatalf("%s accepted a malformed child selector", name)
		}
	}
}

func TestAdmitAnalyticsCalculatedMetricCreate(t *testing.T) {
	invocation := &ToolInvocation{
		Name: "analytics_calculated-metrics_create",
		Arguments: map[string]any{
			"property": "properties/123", "calculated_metric_id": "revenue_per_user",
			"display_name": "Revenue per user", "formula": "totalRevenue/activeUsers", "metric_unit": "CURRENCY",
		},
	}

	valid := `{"calculatedMetricId":"revenue_per_user","displayName":"Revenue per user","formula":"totalRevenue/activeUsers","metricUnit":"CURRENCY"}`
	if err := admitAnalyticsCalculatedMetricCreate(invocation, httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/", strings.NewReader(valid))); err != nil {
		t.Fatalf("valid calculated metric rejected: %v", err)
	}

	for _, body := range []string{
		`{"calculatedMetricId":"other_id","displayName":"Revenue per user","formula":"totalRevenue/activeUsers","metricUnit":"CURRENCY"}`,
		`{"calculatedMetricId":"revenue_per_user","displayName":"Other","formula":"totalRevenue/activeUsers","metricUnit":"CURRENCY"}`,
		`{"calculatedMetricId":"revenue_per_user","displayName":"Revenue per user","formula":"totalRevenue/activeUsers","metricUnit":"CURRENCY","name":"properties/123/calculatedMetrics/x"}`,
	} {
		if err := admitAnalyticsCalculatedMetricCreate(invocation, httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/", strings.NewReader(body))); err == nil {
			t.Fatalf("unapproved calculated metric accepted: %s", body)
		}
	}
}

func TestAnalyticsDualPropertyWritesStayDormant(t *testing.T) {
	for _, name := range []string{
		"analytics_rollup-source-links_create",
		"analytics_subproperty-filters_create",
		"analytics_subproperty-filters_update",
	} {
		if _, ok := nativeBinding(name); ok {
			t.Fatalf("%s must not have an agent binding until both properties are authorized", name)
		}
	}
}
