package cmd

import (
	"encoding/json"
	"net/http"
	"testing"
)

func TestAnalyticsAdminConfigWritesUseFixedPathsAndMasks(t *testing.T) {
	var requests []string
	svc := newAnalyticsAdminAlphaTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests = append(requests, r.Method+" "+r.URL.Path+"?"+r.URL.Query().Get("updateMask"))
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{})
	}))

	cases := []struct {
		args []string
		want string
	}{
		{[]string{"analytics", "account-resources", "update", "987", "--display-name=Renamed"}, "PATCH /v1alpha/accounts/987?display_name"},
		{[]string{"analytics", "expanded-datasets", "create", "123", "--display-name=Ads", "--dimensions=sessionDefaultChannelGroup", "--metrics=sessions"}, "POST /v1alpha/properties/123/expandedDataSets?"},
		{[]string{"analytics", "expanded-datasets", "update", "123/expandedDataSets/7", "--description=Updated"}, "PATCH /v1alpha/properties/123/expandedDataSets/7?description"},
		{[]string{"analytics", "rollup-source-links", "create", "123", "--source-property=456"}, "POST /v1alpha/properties/123/rollupPropertySourceLinks?"},
		{[]string{"analytics", "calculated-metrics", "create", "123", "--calculated-metric-id=revenue_per_user", "--display-name=Revenue per user", "--formula=totalRevenue/activeUsers", "--metric-unit=CURRENCY"}, "POST /v1alpha/properties/123/calculatedMetrics?"},
		{[]string{"analytics", "calculated-metrics", "update", "123/calculatedMetrics/7", "--formula=totalRevenue/totalUsers"}, "PATCH /v1alpha/properties/123/calculatedMetrics/7?formula"},
		{[]string{"analytics", "conversion-events", "create", "123", "--event-name=purchase", "--counting-method=ONCE_PER_SESSION"}, "POST /v1alpha/properties/123/conversionEvents?"},
		{[]string{"analytics", "conversion-events", "update", "123/conversionEvents/7", "--counting-method=ONCE_PER_EVENT"}, "PATCH /v1alpha/properties/123/conversionEvents/7?counting_method"},
		{[]string{"analytics", "subproperty-sync", "update", "123/subpropertySyncConfigs/7", "--sync-mode=ALL"}, "PATCH /v1alpha/properties/123/subpropertySyncConfigs/7?custom_dimension_and_metric_sync_mode"},
		{[]string{"analytics", "datastreams", "enhanced-measurement", "update", "123/dataStreams/456", "--scrolls-enabled=true"}, "PATCH /v1alpha/properties/123/dataStreams/456/enhancedMeasurementSettings?scrolls_enabled"},
		{[]string{"analytics", "datastreams", "data-redaction", "update", "123/dataStreams/456", "--email-redaction-enabled=false"}, "PATCH /v1alpha/properties/123/dataStreams/456/dataRedactionSettings?email_redaction_enabled"},
	}

	for _, testCase := range cases {
		result := executeWithAnalyticsAdminAlphaTestService(t, append([]string{"--account=a@b.com", "--json"}, testCase.args...), svc)
		if result.err != nil {
			t.Fatalf("%v: %v (%s)", testCase.args, result.err, result.stderr)
		}
		if requests[len(requests)-1] != testCase.want {
			t.Fatalf("%v: request = %q, want %q", testCase.args, requests[len(requests)-1], testCase.want)
		}
	}
}

func TestAnalyticsAdminConfigWritesRejectUnsafeInputs(t *testing.T) {
	svc := newAnalyticsAdminAlphaTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Fatalf("unsafe config write reached Google: %s %s", r.Method, r.URL)
	}))
	for _, args := range [][]string{
		{"--read-only", "analytics", "account-resources", "update", "987", "--display-name=Renamed"},
		{"--read-only", "analytics", "conversion-events", "create", "123", "--event-name=purchase"},
		{"analytics", "account-resources", "update", "properties/123", "--display-name=Renamed"},
		{"analytics", "expanded-datasets", "create", "123", "--display-name=Ads", "--dimensions=", "--metrics=sessions"},
		{"analytics", "rollup-source-links", "create", "123", "--source-property=123"},
		{"analytics", "calculated-metrics", "create", "123", "--calculated-metric-id=x", "--display-name=X", "--formula=X", "--metric-unit=MADE_UP"},
		{"analytics", "conversion-events", "update", "123/conversionEvents/7", "--counting-method=MADE_UP"},
		{"analytics", "subproperty-sync", "update", "123/subpropertySyncConfigs/7", "--sync-mode=MADE_UP"},
		{"analytics", "datastreams", "enhanced-measurement", "update", "123/dataStreams/456", "--scrolls-enabled=maybe"},
		{"analytics", "datastreams", "data-redaction", "update", "123/dataStreams/456"},
	} {
		result := executeWithAnalyticsAdminAlphaTestService(t, append([]string{"--account=a@b.com", "--json"}, args...), svc)
		if result.err == nil {
			t.Fatalf("unsafe config write accepted: %v", args)
		}
	}

	dry := executeWithAnalyticsAdminAlphaTestService(t, []string{"--account=a@b.com", "--json", "--dry-run", "analytics", "conversion-events", "create", "123", "--event-name=purchase"}, svc)
	if dry.err != nil {
		t.Fatalf("dry run failed: %v (%s)", dry.err, dry.stderr)
	}
}
