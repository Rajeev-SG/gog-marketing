package bigqueryreport

import (
	"errors"
	"strings"
	"testing"
)

func TestBuildReturnsFixedSQLAndTypedParameters(t *testing.T) {
	sql, params, err := Build("google_ads_campaign_daily", "customer-proj", "2026-12-01", "2026-12-07")
	if err != nil {
		t.Fatal(err)
	}

	if !strings.HasPrefix(strings.TrimSpace(sql), "SELECT") || strings.Contains(sql, ";") {
		t.Fatalf("report SQL is not a single read-only statement: %s", sql)
	}

	if !strings.Contains(sql, "`customer-proj."+Dataset+".google_ads_campaign_daily`") {
		t.Fatalf("SQL does not pin the curated view: %s", sql)
	}

	if !strings.Contains(sql, "BETWEEN @start_date AND @end_date") || !strings.Contains(sql, "LIMIT 1001") {
		t.Fatalf("SQL is not bounded: %s", sql)
	}

	for _, column := range []string{"customer_id", "campaign_id", "campaign_name", "campaign_status_latest_snapshot", "report_date", "cost_micros", "cost", "currency_code", "conversions", "conversions_value", "latest_partition_time", "latest_report_date"} {
		if !strings.Contains(sql, column) {
			t.Fatalf("SQL is missing contract column %s", column)
		}
	}

	want := []Parameter{
		{Name: "start_date", Type: "DATE", Value: "2026-12-01"},
		{Name: "end_date", Type: "DATE", Value: "2026-12-07"},
	}
	if len(params) != len(want) {
		t.Fatalf("parameters = %v", params)
	}

	for i := range want {
		if params[i] != want[i] {
			t.Fatalf("parameter %d = %+v, want %+v", i, params[i], want[i])
		}
	}

	pinned, err := SQLFor("google_ads_campaign_daily", "customer-proj")
	if err != nil || pinned != sql {
		t.Fatalf("SQLFor mismatch: %v", err)
	}
}

func TestBuildRejectsOutOfPolicySelectors(t *testing.T) {
	cases := []struct {
		name            string
		report, project string
		start, end      string
		want            error
	}{
		{"unknown report", "arbitrary_sql", "customer-proj", "2026-12-01", "2026-12-07", ErrUnknownReport},
		{"platform project", "google_ads_campaign_daily", "gog-marketing-prod", "2026-12-01", "2026-12-07", ErrInvalidProject},
		{"uppercase project", "google_ads_campaign_daily", "Customer-Proj", "2026-12-01", "2026-12-07", ErrInvalidProject},
		{"reversed range", "google_ads_campaign_daily", "customer-proj", "2026-12-07", "2026-12-01", ErrInvalidRange},
		{"unbounded range", "google_ads_campaign_daily", "customer-proj", "2026-12-01", "2027-12-01", ErrInvalidRange},
		{"bad date", "google_ads_campaign_daily", "customer-proj", "yesterday", "2026-12-07", ErrInvalidRange},
	}

	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			if _, _, err := Build(testCase.report, testCase.project, testCase.start, testCase.end); !errors.Is(err, testCase.want) {
				t.Fatalf("err = %v, want %v", err, testCase.want)
			}
		})
	}
}

func TestBuildAllowsThirtyOneDayWindowOnly(t *testing.T) {
	if err := ValidateRange("2026-12-01", "2026-12-31"); err != nil {
		t.Fatalf("31-day window rejected: %v", err)
	}

	if err := ValidateRange("2026-12-01", "2027-01-01"); !errors.Is(err, ErrInvalidRange) {
		t.Fatalf("32-day window accepted: %v", err)
	}
}

func TestCatalogueEntryIsComplete(t *testing.T) {
	definition, ok := Lookup("google_ads_campaign_daily")
	if !ok {
		t.Fatal("google_ads_campaign_daily missing from catalogue")
	}

	if definition.View == "" || len(definition.Parameters) == 0 {
		t.Fatalf("incomplete definition: %+v", definition)
	}

	if _, ok := Lookup("ga4_daily"); ok {
		t.Fatal("unreviewed report key is exposed")
	}
}
