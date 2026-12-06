package cmd

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"

	"github.com/openclaw/gogcli/internal/googleapi"
)

func TestAnalyticsCrossPartyWritesUseExplicitPartnerPaths(t *testing.T) {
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
		{[]string{"analytics", "dv360-links", "create", "123", "--advertiser-id=987", "--campaign-data-sharing=false", "--cost-data-sharing=false", "--ads-personalization=false"}, "POST /v1alpha/properties/123/displayVideo360AdvertiserLinks?"},
		{[]string{"analytics", "dv360-links", "update", "123/displayVideo360AdvertiserLinks/7", "--ads-personalization=false"}, "PATCH /v1alpha/properties/123/displayVideo360AdvertiserLinks/7?ads_personalization_enabled"},
		{[]string{"analytics", "dv360-link-proposals", "create", "123", "--advertiser-id=987", "--validation-email=admin@example.test", "--campaign-data-sharing=true", "--cost-data-sharing=true", "--ads-personalization=false"}, "POST /v1alpha/properties/123/displayVideo360AdvertiserLinkProposals?"},
		{[]string{"analytics", "dv360-link-proposals", "approve", "123/displayVideo360AdvertiserLinkProposals/7"}, "POST /v1alpha/properties/123/displayVideo360AdvertiserLinkProposals/7:approve?"},
		{[]string{"analytics", "dv360-link-proposals", "cancel", "123/displayVideo360AdvertiserLinkProposals/7"}, "POST /v1alpha/properties/123/displayVideo360AdvertiserLinkProposals/7:cancel?"},
		{[]string{"analytics", "searchads-links", "create", "123", "--advertiser-id=987", "--campaign-data-sharing=false", "--cost-data-sharing=false", "--ads-personalization=false", "--site-stats-sharing=false"}, "POST /v1alpha/properties/123/searchAds360Links?"},
		{[]string{"analytics", "searchads-links", "update", "123/searchAds360Links/7", "--site-stats-sharing=false"}, "PATCH /v1alpha/properties/123/searchAds360Links/7?site_stats_sharing_enabled"},
		{[]string{"analytics", "adsense-links", "create", "123", "--ad-client-code=ca-pub-1234567890123456"}, "POST /v1alpha/properties/123/adSenseLinks?"},
		{[]string{"analytics", "firebase-links", "create", "123", "--partner-project=projects/demo"}, "POST /v1alpha/properties/123/firebaseLinks?"},
		{[]string{"analytics", "bigquery-links", "create", "123", "--partner-project=projects/demo", "--dataset-location=EU", "--daily-export=false"}, "POST /v1alpha/properties/123/bigQueryLinks?"},
		{[]string{"analytics", "bigquery-links", "update", "123/bigQueryLinks/abc", "--daily-export=false"}, "PATCH /v1alpha/properties/123/bigQueryLinks/abc?daily_export_enabled"},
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

func TestAnalyticsCrossPartyWritesRejectUnsafeInputs(t *testing.T) {
	svc := newAnalyticsAdminAlphaTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Fatalf("unsafe cross-party write reached Google: %s %s", r.Method, r.URL)
	}))
	for _, args := range [][]string{
		{"--readonly", "analytics", "dv360-links", "create", "123", "--advertiser-id=987", "--campaign-data-sharing=false", "--cost-data-sharing=false", "--ads-personalization=false"},
		{"--readonly", "analytics", "dv360-link-proposals", "approve", "123/displayVideo360AdvertiserLinkProposals/7"},
		{"analytics", "dv360-links", "create", "123"},
		{"analytics", "dv360-links", "create", "123", "--advertiser-id=987", "--cost-data-sharing=false", "--ads-personalization=false"},
		{"analytics", "dv360-links", "create", "123", "--advertiser-id=987", "--campaign-data-sharing=", "--cost-data-sharing=false", "--ads-personalization=false"},
		{"analytics", "dv360-links", "create", "123", "--advertiser-id=987", "--campaign-data-sharing=true", "--cost-data-sharing=   ", "--ads-personalization=false"},
		{"analytics", "dv360-links", "create", "123", "--advertiser-id=987", "--campaign-data-sharing=true", "--cost-data-sharing=true", "--ads-personalization="},
		{"analytics", "dv360-link-proposals", "create", "123", "--advertiser-id=987", "--campaign-data-sharing=true", "--cost-data-sharing=true", "--ads-personalization=false"},
		{"analytics", "adsense-links", "create", "123", "--ad-client-code=pub-1"},
		{"analytics", "firebase-links", "create", "123", "--partner-project=demo"},
		{"analytics", "bigquery-links", "create", "123", "--partner-project=projects/demo"},
		{"analytics", "bigquery-links", "create", "123", "--partner-project=projects/demo", "--dataset-location=bad/location"},
		{"analytics", "dv360-links", "create", "123", "--advertiser-id=987", "--campaign-data-sharing=false", "--cost-data-sharing=true", "--ads-personalization=false"},
		{"analytics", "searchads-links", "create", "123", "--advertiser-id=987", "--campaign-data-sharing=false", "--cost-data-sharing=true", "--ads-personalization=false", "--site-stats-sharing=false"},
		{"analytics", "searchads-links", "update", "123/searchAds360Links/7"},
	} {
		result := executeWithAnalyticsAdminAlphaTestService(t, append([]string{"--account=a@b.com", "--json"}, args...), svc)
		if result.err == nil {
			t.Fatalf("unsafe cross-party write accepted: %v", args)
		}
		if strings.Contains(strings.Join(args, " "), "--readonly") && !errors.Is(result.err, googleapi.ErrReadOnly) {
			t.Fatalf("read-only did not fail with ErrReadOnly: %v (%v)", args, result.err)
		}
	}

	dry := executeWithAnalyticsAdminAlphaTestService(t, []string{"--account=a@b.com", "--json", "--dry-run", "analytics", "dv360-links", "create", "123", "--advertiser-id=987", "--campaign-data-sharing=false", "--cost-data-sharing=false", "--ads-personalization=false"}, svc)
	if dry.err != nil {
		t.Fatalf("dry run failed: %v (%s)", dry.err, dry.stderr)
	}
}

func TestAnalyticsCrossPartyExplicitFalseReachesWire(t *testing.T) {
	var bodies []map[string]any
	svc := newAnalyticsAdminAlphaTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatalf("decode body: %v", err)
		}
		bodies = append(bodies, body)
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(body)
	}))

	cases := [][]string{
		{"analytics", "dv360-links", "create", "123", "--advertiser-id=987", "--campaign-data-sharing=false", "--cost-data-sharing=false", "--ads-personalization=false"},
		{"analytics", "dv360-links", "update", "123/displayVideo360AdvertiserLinks/7", "--ads-personalization=false"},
		{"analytics", "searchads-links", "create", "123", "--advertiser-id=987", "--campaign-data-sharing=false", "--cost-data-sharing=false", "--ads-personalization=false", "--site-stats-sharing=false"},
		{"analytics", "bigquery-links", "create", "123", "--partner-project=projects/demo", "--dataset-location=EU", "--daily-export=false"},
		{"analytics", "bigquery-links", "update", "123/bigQueryLinks/abc", "--daily-export=false"},
	}
	for _, args := range cases {
		result := executeWithAnalyticsAdminAlphaTestService(t, append([]string{"--account=a@b.com", "--json"}, args...), svc)
		if result.err != nil {
			t.Fatalf("%v: %v (%s)", args, result.err, result.stderr)
		}
	}

	for i, field := range []string{"campaignDataSharingEnabled", "adsPersonalizationEnabled", "siteStatsSharingEnabled", "dailyExportEnabled", "dailyExportEnabled"} {
		if value, present := bodies[i][field]; !present || value != false {
			t.Fatalf("body %d missing explicit false %s: %v", i, field, bodies[i])
		}
	}
	if bodies[0]["costDataSharingEnabled"] != false || bodies[2]["campaignDataSharingEnabled"] != false || bodies[2]["costDataSharingEnabled"] != false {
		t.Fatalf("create bodies lost explicit false: %v", bodies)
	}
	if _, present := bodies[4]["streamingExportEnabled"]; present {
		t.Fatalf("omitted BigQuery flag changed: %v", bodies[4])
	}
}

func TestAnalyticsCrossPartyToolsAbsentFromMCPSurfaces(t *testing.T) {
	names := map[string]bool{}
	for _, tool := range mcpAllTools() {
		names[tool.Name] = true
	}
	for _, tool := range HostedExistingToolCatalog() {
		names[tool.Tool.Name] = true
	}
	for _, name := range []string{
		"analytics_dv360-links_create", "analytics_dv360-links_update",
		"analytics_dv360-link-proposals_create", "analytics_dv360-link-proposals_approve",
		"analytics_dv360-link-proposals_cancel", "analytics_searchads-links_create",
		"analytics_searchads-links_update", "analytics_adsense-links_create",
		"analytics_firebase-links_create", "analytics_bigquery-links_create",
		"analytics_bigquery-links_update",
	} {
		if names[name] {
			t.Fatalf("%s must be CLI-only until a verified partner grant exists", name)
		}
	}
}
