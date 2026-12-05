package cmd

import (
	"strings"
	"testing"

	searchconsoleapi "google.golang.org/api/searchconsole/v1"
)

func TestSearchConsoleQueryCmd_Plan(t *testing.T) {
	t.Parallel()

	cmd := &SearchConsoleQueryCmd{
		SiteURL:    " sc-domain:example.com ",
		From:       "2026-02-01",
		To:         "2026-02-28",
		Dimensions: "query,page",
		Type:       "web",
		Max:        250,
		Offset:     10,
	}
	plan, err := cmd.plan(strings.NewReader(""))
	if err != nil {
		t.Fatalf("plan: %v", err)
	}
	if plan.SiteURL != "sc-domain:example.com" {
		t.Fatalf("unexpected site URL: %q", plan.SiteURL)
	}
	if plan.Request == nil || plan.Request.RowLimit != 250 || plan.Request.StartRow != 10 {
		t.Fatalf("unexpected request: %#v", plan.Request)
	}
	if plan.queryType() != "WEB" {
		t.Fatalf("unexpected query type: %q", plan.queryType())
	}
}

func TestSearchConsoleQueryCmd_PlanValidatesSiteURL(t *testing.T) {
	t.Parallel()

	_, err := (&SearchConsoleQueryCmd{}).plan(strings.NewReader(""))
	if err == nil || !strings.Contains(err.Error(), "empty siteUrl") {
		t.Fatalf("plan() error = %v, want empty siteUrl", err)
	}
}

func TestSearchConsoleQueryPlan_QueryTypeFallback(t *testing.T) {
	t.Parallel()

	testCases := []struct {
		name    string
		request *searchconsoleapi.SearchAnalyticsQueryRequest
		want    string
	}{
		{name: "nil"},
		{
			name:    "search type",
			request: &searchconsoleapi.SearchAnalyticsQueryRequest{SearchType: "IMAGE"},
			want:    "IMAGE",
		},
		{
			name:    "type precedence",
			request: &searchconsoleapi.SearchAnalyticsQueryRequest{Type: "WEB", SearchType: "IMAGE"},
			want:    "WEB",
		},
	}

	for _, testCase := range testCases {
		testCase := testCase
		t.Run(testCase.name, func(t *testing.T) {
			t.Parallel()
			plan := searchConsoleQueryPlan{Request: testCase.request}
			if got := plan.queryType(); got != testCase.want {
				t.Fatalf("queryType() = %q, want %q", got, testCase.want)
			}
		})
	}
}

func TestSearchConsoleQueryCmd_CurrentEnums(t *testing.T) {
	t.Parallel()

	for raw, want := range map[string]string{
		"webmultimodal":          "webMultimodal",
		"web-multimodal":         "webMultimodal",
		"WEB_MULTIMODAL":         "webMultimodal",
		"brandedclassification":  "brandedClassification",
		"branded-classification": "brandedClassification",
		"BRANDED_CLASSIFICATION": "brandedClassification",
	} {
		got, err := normalizeSearchConsoleType(raw)
		if err != nil {
			got, err = normalizeSearchConsoleDimension(raw)
		}
		if err != nil || got != want {
			t.Fatalf("normalize(%q) = %q, %v; want %q", raw, got, err, want)
		}
	}
}

func TestSearchConsoleQueryCmd_HourSelectsHourlyData(t *testing.T) {
	t.Parallel()

	cmd := &SearchConsoleQueryCmd{
		From: "2026-02-01", To: "2026-02-02", Dimensions: "hour", Type: "web", Max: 100,
	}
	req, err := cmd.buildRequest(strings.NewReader(""))
	if err != nil {
		t.Fatalf("buildRequest: %v", err)
	}
	if req.DataState != "HOURLY_ALL" {
		t.Fatalf("dataState = %q, want HOURLY_ALL", req.DataState)
	}

	cmd.DataState = "final"
	if _, err := cmd.buildRequest(strings.NewReader("")); err == nil || !strings.Contains(err.Error(), "HOURLY_ALL") {
		t.Fatalf("err = %v, want HOUR/HOURLY_ALL conflict", err)
	}
}

func TestSearchConsoleQueryCmd_RejectsDocumentedIllegalCombinations(t *testing.T) {
	t.Parallel()

	base := func() *SearchConsoleQueryCmd {
		return &SearchConsoleQueryCmd{From: "2026-02-01", To: "2026-02-02", Dimensions: "query", Type: "web", Max: 100}
	}

	byPropertyPage := base()
	byPropertyPage.Dimensions = "date,page"
	byPropertyPage.Aggregation = "by_property"
	if _, err := byPropertyPage.buildRequest(strings.NewReader("")); err == nil {
		t.Fatal("BY_PROPERTY with PAGE was accepted")
	}

	discoverByProperty := base()
	discoverByProperty.Type = "discover"
	discoverByProperty.Aggregation = "by_property"
	if _, err := discoverByProperty.buildRequest(strings.NewReader("")); err == nil {
		t.Fatal("BY_PROPERTY with DISCOVER was accepted")
	}

	newsShowcaseWeb := base()
	newsShowcaseWeb.Aggregation = "by_news_showcase_panel"
	if _, err := newsShowcaseWeb.buildRequest(strings.NewReader("")); err == nil {
		t.Fatal("BY_NEWS_SHOWCASE_PANEL with WEB was accepted")
	}

	brandedNotEquals := base()
	brandedNotEquals.Filter = []string{"branded_classification:contains:BRANDED"}
	if _, err := brandedNotEquals.buildRequest(strings.NewReader("")); err == nil {
		t.Fatal("brandedClassification with contains was accepted")
	}

	brandedWithQuery := base()
	brandedWithQuery.Filter = []string{"branded_classification:equals:BRANDED", "query:contains:shoes"}
	if _, err := brandedWithQuery.buildRequest(strings.NewReader("")); err == nil {
		t.Fatal("brandedClassification with a query filter was accepted")
	}

	valid := base()
	valid.Filter = []string{"branded_classification:equals:branded"}
	valid.Dimensions = "branded_classification"
	if _, err := valid.buildRequest(strings.NewReader("")); err != nil {
		t.Fatalf("valid brandedClassification query rejected: %v", err)
	}
}
