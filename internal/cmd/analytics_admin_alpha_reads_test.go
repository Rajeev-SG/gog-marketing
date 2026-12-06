package cmd

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

func TestAnalyticsAdminAlphaReadPaths(t *testing.T) {
	responses := map[string]map[string]any{
		"/v1alpha/properties/123/calculatedMetrics":                                   {"calculatedMetrics": []map[string]any{{"name": "properties/123/calculatedMetrics/1", "displayName": "Sessions per user"}}},
		"/v1alpha/properties/123/calculatedMetrics/1":                                 {"name": "properties/123/calculatedMetrics/1", "displayName": "Sessions per user"},
		"/v1alpha/properties/123/conversionEvents":                                    {"conversionEvents": []map[string]any{{"name": "properties/123/conversionEvents/2", "eventName": "purchase"}}},
		"/v1alpha/properties/123/conversionEvents/2":                                  {"name": "properties/123/conversionEvents/2", "eventName": "purchase"},
		"/v1alpha/properties/123/adSenseLinks":                                        {"adsenseLinks": []map[string]any{{"name": "properties/123/adSenseLinks/3"}}},
		"/v1alpha/properties/123/adSenseLinks/3":                                      {"name": "properties/123/adSenseLinks/3"},
		"/v1alpha/properties/123/displayVideo360AdvertiserLinks":                      {"displayVideo360AdvertiserLinks": []map[string]any{{"name": "properties/123/displayVideo360AdvertiserLinks/4"}}},
		"/v1alpha/properties/123/displayVideo360AdvertiserLinks/4":                    {"name": "properties/123/displayVideo360AdvertiserLinks/4"},
		"/v1alpha/properties/123/displayVideo360AdvertiserLinkProposals":              {"displayVideo360AdvertiserLinkProposals": []map[string]any{{"name": "properties/123/displayVideo360AdvertiserLinkProposals/5"}}},
		"/v1alpha/properties/123/displayVideo360AdvertiserLinkProposals/5":            {"name": "properties/123/displayVideo360AdvertiserLinkProposals/5"},
		"/v1alpha/properties/123/expandedDataSets":                                    {"expandedDataSets": []map[string]any{{"name": "properties/123/expandedDataSets/6", "displayName": "Marketing"}}},
		"/v1alpha/properties/123/expandedDataSets/6":                                  {"name": "properties/123/expandedDataSets/6", "displayName": "Marketing"},
		"/v1alpha/properties/123/reportingDataAnnotations":                            {"reportingDataAnnotations": []map[string]any{{"name": "properties/123/reportingDataAnnotations/7"}}},
		"/v1alpha/properties/123/reportingDataAnnotations/7":                          {"name": "properties/123/reportingDataAnnotations/7"},
		"/v1alpha/properties/123/rollupPropertySourceLinks":                           {"rollupPropertySourceLinks": []map[string]any{{"name": "properties/123/rollupPropertySourceLinks/8"}}},
		"/v1alpha/properties/123/rollupPropertySourceLinks/8":                         {"name": "properties/123/rollupPropertySourceLinks/8"},
		"/v1alpha/properties/123/searchAds360Links":                                   {"searchAds360Links": []map[string]any{{"name": "properties/123/searchAds360Links/9"}}},
		"/v1alpha/properties/123/searchAds360Links/9":                                 {"name": "properties/123/searchAds360Links/9"},
		"/v1alpha/properties/123/subpropertyEventFilters":                             {"subpropertyEventFilters": []map[string]any{{"name": "properties/123/subpropertyEventFilters/10"}}},
		"/v1alpha/properties/123/subpropertyEventFilters/10":                          {"name": "properties/123/subpropertyEventFilters/10"},
		"/v1alpha/properties/123/subpropertySyncConfigs":                              {"subpropertySyncConfigs": []map[string]any{{"name": "properties/123/subpropertySyncConfigs/11"}}},
		"/v1alpha/properties/123/subpropertySyncConfigs/11":                           {"name": "properties/123/subpropertySyncConfigs/11"},
		"/v1alpha/properties/123/firebaseLinks":                                       {"firebaseLinks": []map[string]any{{"name": "properties/123/firebaseLinks/12"}}},
		"/v1alpha/properties/123/dataStreams/456/eventEditRules":                      {"eventEditRules": []map[string]any{{"name": "properties/123/dataStreams/456/eventEditRules/13"}}},
		"/v1alpha/properties/123/dataStreams/456/eventEditRules/13":                   {"name": "properties/123/dataStreams/456/eventEditRules/13"},
		"/v1alpha/properties/123/dataStreams/456/measurementProtocolSecrets":          {"measurementProtocolSecrets": []map[string]any{{"name": "properties/123/dataStreams/456/measurementProtocolSecrets/14"}}},
		"/v1alpha/properties/123/dataStreams/456/measurementProtocolSecrets/14":       {"name": "properties/123/dataStreams/456/measurementProtocolSecrets/14"},
		"/v1alpha/properties/123/dataStreams/456/sKAdNetworkConversionValueSchema":    {"skadnetworkConversionValueSchemas": []map[string]any{{"name": "properties/123/dataStreams/456/sKAdNetworkConversionValueSchema/15"}}},
		"/v1alpha/properties/123/dataStreams/456/sKAdNetworkConversionValueSchema/15": {"name": "properties/123/dataStreams/456/sKAdNetworkConversionValueSchema/15"},
		"/v1alpha/properties/123/attributionSettings":                                 {"name": "properties/123/attributionSettings", "acquisitionConversionEventLookbackWindow": "ACQUISITION_CONVERSION_EVENT_LOOKBACK_WINDOW_30_DAYS"},
		"/v1alpha/properties/123/googleSignalsSettings":                               {"name": "properties/123/googleSignalsSettings", "state": "ON"},
		"/v1alpha/properties/123/reportingIdentitySettings":                           {"name": "properties/123/reportingIdentitySettings"},
		"/v1alpha/properties/123/userProvidedDataSettings":                            {"name": "properties/123/userProvidedDataSettings"},
		"/v1alpha/accounts/987/dataSharingSettings":                                   {"name": "accounts/987/dataSharingSettings"},
		"/v1alpha/properties/123/dataStreams/456/globalSiteTag":                       {"name": "properties/123/dataStreams/456/globalSiteTag", "snippet": "<script></script>"},
		"/v1alpha/properties/123/dataStreams/456/enhancedMeasurementSettings":         {"name": "properties/123/dataStreams/456/enhancedMeasurementSettings"},
		"/v1alpha/properties/123/dataStreams/456/dataRedactionSettings":               {"name": "properties/123/dataStreams/456/dataRedactionSettings"},
	}

	var requests []string
	svc := newAnalyticsAdminAlphaTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests = append(requests, r.Method+" "+r.URL.Path)
		body, ok := responses[r.URL.Path]
		if !ok {
			t.Errorf("unexpected request %s %s", r.Method, r.URL)
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(body)
	}))

	for _, tc := range []struct {
		args []string
		want string
	}{
		{[]string{"analytics", "calculated-metrics", "list", "123"}, "Sessions per user"},
		{[]string{"analytics", "calculated-metrics", "get", "properties/123/calculatedMetrics/1"}, "calculatedMetrics/1"},
		{[]string{"analytics", "conversion-events", "list", "properties/123"}, "purchase"},
		{[]string{"analytics", "conversion-events", "get", "123/conversionEvents/2"}, "conversionEvents/2"},
		{[]string{"analytics", "adsense-links", "get", "123/adSenseLinks/3"}, "adSenseLinks/3"},
		{[]string{"analytics", "dv360-links", "list", "123"}, "displayVideo360AdvertiserLinks/4"},
		{[]string{"analytics", "dv360-link-proposals", "get", "123/displayVideo360AdvertiserLinkProposals/5"}, "LinkProposals/5"},
		{[]string{"analytics", "expanded-datasets", "list", "123"}, "Marketing"},
		{[]string{"analytics", "annotations", "get", "123/reportingDataAnnotations/7"}, "reportingDataAnnotations/7"},
		{[]string{"analytics", "rollup-source-links", "list", "123"}, "rollupPropertySourceLinks/8"},
		{[]string{"analytics", "searchads-links", "get", "123/searchAds360Links/9"}, "searchAds360Links/9"},
		{[]string{"analytics", "subproperty-filters", "list", "123"}, "subpropertyEventFilters/10"},
		{[]string{"analytics", "subproperty-sync", "get", "123/subpropertySyncConfigs/11"}, "subpropertySyncConfigs/11"},
		{[]string{"analytics", "firebase-links", "list", "123"}, "firebaseLinks/12"},
		{[]string{"analytics", "event-edit-rules", "list", "123/dataStreams/456"}, "eventEditRules/13"},
		{[]string{"analytics", "event-edit-rules", "get", "properties/123/dataStreams/456", "13"}, "eventEditRules/13"},
		{[]string{"analytics", "measurement-protocol-secrets", "list", "123/dataStreams/456"}, "measurementProtocolSecrets/14"},
		{[]string{"analytics", "skadnetwork-schema", "get", "123/dataStreams/456", "15"}, "sKAdNetworkConversionValueSchema/15"},
		{[]string{"analytics", "attribution", "get", "123"}, "LOOKBACK_WINDOW_30_DAYS"},
		{[]string{"analytics", "google-signals", "get", "properties/123"}, "ON"},
		{[]string{"analytics", "reporting-identity", "get", "123"}, "reportingIdentitySettings"},
		{[]string{"analytics", "user-data-settings", "get", "123"}, "userProvidedDataSettings"},
		{[]string{"analytics", "data-sharing", "get", "987"}, "dataSharingSettings"},
		{[]string{"analytics", "datastreams", "global-site-tag", "get", "123/dataStreams/456"}, "script"},
		{[]string{"analytics", "datastreams", "enhanced-measurement", "get", "123/dataStreams/456"}, "enhancedMeasurementSettings"},
		{[]string{"analytics", "datastreams", "data-redaction", "get", "123/dataStreams/456"}, "dataRedactionSettings"},
	} {
		result := executeWithAnalyticsAdminAlphaTestService(t, append([]string{"--account=a@b.com", "--json"}, tc.args...), svc)
		if result.err != nil || !strings.Contains(result.stdout, tc.want) {
			t.Fatalf("%v: err=%v stdout=%s", tc.args, result.err, result.stdout)
		}
	}

	for _, request := range requests {
		if !strings.HasPrefix(request, "GET /v1alpha/") {
			t.Fatalf("non-read request reached the API: %s", request)
		}
	}
}

func TestAnalyticsMeasurementProtocolSecretIsNeverExposed(t *testing.T) {
	svc := newAnalyticsAdminAlphaTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/v1alpha/properties/123/dataStreams/456/measurementProtocolSecrets":
			_ = json.NewEncoder(w).Encode(map[string]any{"measurementProtocolSecrets": []map[string]any{{
				"name": "properties/123/dataStreams/456/measurementProtocolSecrets/14", "displayName": "Server", "secretValue": "super-secret-value",
			}}})
		case "/v1alpha/properties/123/dataStreams/456/measurementProtocolSecrets/14":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"name": "properties/123/dataStreams/456/measurementProtocolSecrets/14", "displayName": "Server", "secretValue": "super-secret-value",
			})
		default:
			http.NotFound(w, r)
		}
	}))

	for _, args := range [][]string{
		{"analytics", "measurement-protocol-secrets", "list", "123/dataStreams/456"},
		{"analytics", "measurement-protocol-secrets", "get", "123/dataStreams/456", "14"},
	} {
		result := executeWithAnalyticsAdminAlphaTestService(t, append([]string{"--account=a@b.com", "--json"}, args...), svc)
		if result.err != nil {
			t.Fatalf("%v: %v (%s)", args, result.err, result.stderr)
		}
		if strings.Contains(result.stdout, "super-secret-value") || strings.Contains(result.stderr, "super-secret-value") {
			t.Fatalf("%v exposed the secret: %s %s", args, result.stdout, result.stderr)
		}
		if !strings.Contains(result.stdout, "secret_value_present") {
			t.Fatalf("%v lost the presence marker: %s", args, result.stdout)
		}
	}
}

func TestAnalyticsAdminAlphaReadSelectorsRejectBeforeService(t *testing.T) {
	svc := newAnalyticsAdminAlphaTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Fatalf("invalid selector reached Google: %s %s", r.Method, r.URL)
	}))

	for _, args := range [][]string{
		{"analytics", "calculated-metrics", "list", "accounts/1"},
		{"analytics", "calculated-metrics", "get", "properties/123/customDimensions/1"},
		{"analytics", "calculated-metrics", "get", "properties/123/calculatedMetrics/../1"},
		{"analytics", "conversion-events", "get", "properties/abc/conversionEvents/1"},
		{"analytics", "event-edit-rules", "list", "properties/123"},
		{"analytics", "event-edit-rules", "get", "properties/123/dataStreams/456", "../7"},
		{"analytics", "data-sharing", "get", "properties/123"},
		{"analytics", "data-sharing", "get", "accounts/abc"},
		{"analytics", "datastreams", "global-site-tag", "get", "123"},
	} {
		result := executeWithAnalyticsAdminAlphaTestService(t, append([]string{"--account=a@b.com", "--json"}, args...), svc)
		if result.err == nil {
			t.Fatalf("invalid selector accepted: %v", args)
		}
	}
}
