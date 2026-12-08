package cmd

import (
	"testing"
	"time"
)

func TestSearchConsoleCurveBand(t *testing.T) {
	for _, test := range []struct {
		position float64
		want     string
	}{
		{0, "21+"},
		{1, "1"},
		{1.9, "1"},
		{2, "2"},
		{3.9, "3"},
		{4, "4-6"},
		{6.9, "4-6"},
		{7, "7-10"},
		{10.9, "7-10"},
		{11, "11-15"},
		{15.5, "11-15"},
		{16, "16-20"},
		{20.9, "16-20"},
		{21, "21+"},
	} {
		if got := searchConsoleCurveBand(test.position); got != test.want {
			t.Fatalf("band(%.1f) = %q, want %q", test.position, got, test.want)
		}
	}
}

func TestExpectedSearchConsoleCTRAtBandEdges(t *testing.T) {
	if got := expectedSearchConsoleCTR(1, defaultSearchConsoleCTRCurve); got != 0.284 {
		t.Fatalf("position 1 = %v, want 0.284", got)
	}
	if got := expectedSearchConsoleCTR(4, defaultSearchConsoleCTRCurve); got != 0.065 {
		t.Fatalf("position 4 = %v, want 0.065", got)
	}
	if got := expectedSearchConsoleCTR(21, conservativeSearchConsoleCTRCurve); got != 0.004 {
		t.Fatalf("conservative 21+ = %v, want 0.004", got)
	}
}

func TestSearchConsoleClickGap(t *testing.T) {
	if got := searchConsoleClickGap(1000, 0.01, 0.05); got != 40 {
		t.Fatalf("ctr below expected gap = %v, want 40", got)
	}
	if got := searchConsoleClickGap(1000, 0.06, 0.05); got != 0 {
		t.Fatalf("ctr above expected gap = %v, want 0", got)
	}
	if got := searchConsoleClickGap(0, 0, 0.05); got != 0 {
		t.Fatalf("zero impressions gap = %v, want 0", got)
	}
}

func TestResolveSearchConsoleDiagnosticsWindowDefaultLag(t *testing.T) {
	now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	window, err := resolveSearchConsoleDiagnosticsWindow(now, "", "")
	if err != nil {
		t.Fatalf("window: %v", err)
	}
	if window.To != "2026-12-05" || window.From != "2026-11-08" || window.Days != 28 {
		t.Fatalf("unexpected default window: %+v", window)
	}
}

func TestResolveSearchConsoleDiagnosticsWindowExplicit(t *testing.T) {
	window, err := resolveSearchConsoleDiagnosticsWindow(time.Now(), "2026-11-01", "2026-11-28")
	if err != nil {
		t.Fatalf("window: %v", err)
	}
	if window.From != "2026-11-01" || window.To != "2026-11-28" || window.Days != 28 {
		t.Fatalf("unexpected explicit window: %+v", window)
	}
	if _, err := resolveSearchConsoleDiagnosticsWindow(time.Now(), "2026-11-01", ""); err == nil {
		t.Fatal("expected one-sided window to be rejected")
	}
}

func TestPreviousSearchConsoleDiagnosticsWindow(t *testing.T) {
	window := searchConsoleDiagnosticsWindow{From: "2026-11-08", To: "2026-12-05", Days: 28}
	previous, err := previousSearchConsoleDiagnosticsWindow(window, 28)
	if err != nil {
		t.Fatalf("previous window: %v", err)
	}
	if previous.From != "2026-10-11" || previous.To != "2026-11-07" || previous.Days != 28 {
		t.Fatalf("unexpected previous window: %+v", previous)
	}
}

func TestRankSearchConsoleStrikingDistance(t *testing.T) {
	rows := []searchConsoleDiagnosticsRow{
		{Query: "a", Page: "/a", Impressions: 500, Ctr: 0.02, Position: 5},
		{Query: "b", Page: "/b", Impressions: 500, Ctr: 0.001, Position: 12},
		{Query: "filtered-impressions", Page: "/c", Impressions: 50, Ctr: 0, Position: 8},
		{Query: "filtered-position", Page: "/d", Impressions: 500, Ctr: 0, Position: 25},
	}
	ranked := rankSearchConsoleStrikingDistance(rows, defaultSearchConsoleCTRCurve, searchConsoleStrikingDistanceOptions{
		MinImpressions: 100,
		MinPosition:    4,
		MaxPosition:    20,
		Limit:          50,
	})
	if len(ranked) != 2 {
		t.Fatalf("ranked = %d rows, want 2", len(ranked))
	}
	if ranked[0].Query != "a" || ranked[0].ClickGap != 22.5 {
		t.Fatalf("unexpected top row: %+v", ranked[0])
	}
	if ranked[0].Action != "rewrite-title-meta" || ranked[0].Band != "4-6" {
		t.Fatalf("unexpected top row classification: %+v", ranked[0])
	}
	if ranked[1].Query != "b" {
		t.Fatalf("unexpected second row: %+v", ranked[1])
	}
}

func TestComputeSearchConsoleCTRLeaks(t *testing.T) {
	rows := []searchConsoleDiagnosticsRow{
		{Query: "q1", Page: "/x", Clicks: 1, Impressions: 400, Ctr: 0.0025, Position: 5},
		{Query: "q2", Page: "/x", Clicks: 3, Impressions: 600, Ctr: 0.005, Position: 5},
		{Query: "q3", Page: "/y", Clicks: 60, Impressions: 1000, Ctr: 0.06, Position: 5},
	}
	leaks, totalGap := computeSearchConsoleCTRLeaks(rows, defaultSearchConsoleCTRCurve, searchConsoleCTRLeakOptions{
		MinImpressions:    200,
		Threshold:         0.8,
		TopQueriesPerPage: 5,
		Limit:             50,
	})
	if len(leaks) != 1 || leaks[0].Page != "/x" {
		t.Fatalf("unexpected leaks: %+v", leaks)
	}
	if leaks[0].Impressions != 1000 || leaks[0].Ctr != 0.004 {
		t.Fatalf("unexpected page aggregate: %+v", leaks[0])
	}
	if totalGap != 61 {
		t.Fatalf("total gap = %v, want 61", totalGap)
	}
	if len(leaks[0].TopQueries) != 2 || leaks[0].TopQueries[0].Query != "q2" {
		t.Fatalf("unexpected top queries: %+v", leaks[0].TopQueries)
	}
}

func TestFindSearchConsoleCannibalizationBoundary(t *testing.T) {
	rows := []searchConsoleDiagnosticsRow{
		{Query: "q", Page: "/a", Clicks: 30, Impressions: 600, Ctr: 0.05, Position: 3},
		{Query: "q", Page: "/b", Clicks: 20, Impressions: 400, Ctr: 0.05, Position: 8},
	}
	boundary := findSearchConsoleCannibalization(rows, searchConsoleCannibalizationOptions{
		MinImpressionsPerPage: 20, MinPages: 2, MinShare: 0.6, Limit: 50,
	})
	if len(boundary) != 1 {
		t.Fatalf("rows = %d, want 1", len(boundary))
	}
	if boundary[0].Conflict {
		t.Fatalf("top_share == min_share must not be a conflict: %+v", boundary[0])
	}
	if boundary[0].TopShare != 0.6 || boundary[0].Recommendation != "monitor" {
		t.Fatalf("unexpected boundary row: %+v", boundary[0])
	}

	conflict := findSearchConsoleCannibalization(rows, searchConsoleCannibalizationOptions{
		MinImpressionsPerPage: 20, MinPages: 2, MinShare: 0.61, Limit: 50,
	})
	if len(conflict) != 1 || !conflict[0].Conflict || conflict[0].Recommendation != "consolidate-to:/a" {
		t.Fatalf("expected conflict: %+v", conflict)
	}

	skipped := findSearchConsoleCannibalization(rows[:1], searchConsoleCannibalizationOptions{
		MinImpressionsPerPage: 20, MinPages: 2, MinShare: 0.6, Limit: 50,
	})
	if len(skipped) != 0 {
		t.Fatalf("single page query should be skipped: %+v", skipped)
	}
}

func TestFindSearchConsoleDroppedPages(t *testing.T) {
	current := []searchConsoleDiagnosticsRow{{Page: "/keep", Impressions: 10}}
	previous := []searchConsoleDiagnosticsRow{
		{Page: "/keep", Impressions: 5},
		{Page: "/dropped", Impressions: 7},
	}
	dropped := findSearchConsoleDroppedPages(current, previous)
	if len(dropped) != 1 || dropped[0] != "/dropped" {
		t.Fatalf("dropped = %v, want [/dropped]", dropped)
	}
}

func TestClassifySearchConsoleQueryIntent(t *testing.T) {
	for _, test := range []struct {
		query string
		want  string
	}{
		{"best aircon service singapore", searchConsoleDiagnosticsIntentCommercial},
		{"aircon servicing near me", searchConsoleDiagnosticsIntentCommercial},
		{"how much does aircon cost", searchConsoleDiagnosticsIntentCommercial},
		{"how to clean aircon", searchConsoleDiagnosticsIntentQuestion},
		{"aircon vs fan", searchConsoleDiagnosticsIntentComparison},
		{"carrier better than daikin", searchConsoleDiagnosticsIntentComparison},
		{"aircon servicing", searchConsoleDiagnosticsIntentInformational},
	} {
		if got := classifySearchConsoleQueryIntent(test.query); got != test.want {
			t.Fatalf("intent(%q) = %q, want %q", test.query, got, test.want)
		}
	}
}

func TestBuildSearchConsoleQuestionClusters(t *testing.T) {
	rows := []searchConsoleDiagnosticsRow{
		{Query: "how to clean aircon", Page: "/a", Clicks: 2, Impressions: 60, Ctr: 0.033, Position: 8},
		{Query: "how to clean aircon", Page: "/b", Clicks: 1, Impressions: 40, Ctr: 0.025, Position: 12},
		{Query: "what is aircon", Page: "/a", Clicks: 1, Impressions: 50, Ctr: 0.02, Position: 9},
		{Query: "why aircon leaks", Page: "/a", Clicks: 0, Impressions: 50, Ctr: 0, Position: 7},
		{Query: "aircon brand a", Page: "/a", Impressions: 20, Position: 30},
		{Query: "aircon brand b", Page: "/a", Impressions: 20, Position: 30},
	}
	clusters := buildSearchConsoleQuestionClusters(rows, searchConsoleQuestionClusterOptions{
		MinImpressions: 10,
		MinClusterSize: 3,
		AEO:            true,
		Limit:          50,
	})
	if len(clusters) != 1 {
		t.Fatalf("clusters = %d, want 1 (informational has only 2 queries)", len(clusters))
	}
	question := clusters[0]
	if question.Intent != searchConsoleDiagnosticsIntentQuestion || question.Impressions != 200 {
		t.Fatalf("unexpected cluster: %+v", question)
	}
	if !question.AEOLikely || !question.HasTargetPage {
		t.Fatalf("expected AEO-eligible cluster with a target page: %+v", question)
	}
	if len(question.Queries) != 3 {
		t.Fatalf("queries = %v, want 3", question.Queries)
	}

	noAEO := buildSearchConsoleQuestionClusters(rows, searchConsoleQuestionClusterOptions{
		MinImpressions: 10, MinClusterSize: 3, AEO: false, Limit: 50,
	})
	if len(noAEO) != 1 || noAEO[0].AEOLikely {
		t.Fatalf("AEO flag must be off without --aeo: %+v", noAEO)
	}
}

func TestParseSearchConsoleCTRCurve(t *testing.T) {
	curve, err := parseSearchConsoleCTRCurve([]byte(`{"name":"mine","bands":{"1":0.5}}`))
	if err != nil {
		t.Fatalf("parse curve: %v", err)
	}
	if curve.Name != "mine" || curve.Bands["1"] != 0.5 {
		t.Fatalf("unexpected curve: %+v", curve)
	}
	if curve.Bands["2"] != defaultSearchConsoleCTRCurve.Bands["2"] {
		t.Fatalf("missing band should fall back to default: %+v", curve.Bands)
	}
	if _, err := parseSearchConsoleCTRCurve([]byte(`{}`)); err == nil {
		t.Fatal("empty curve bands should be rejected")
	}
}
