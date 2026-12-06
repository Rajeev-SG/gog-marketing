// Package bigqueryreport owns the fixed, read-only BigQuery saved reports that
// the CLI and the hosted runner can execute. Templates are code, never caller
// SQL: callers select a report key and typed parameters, and every value is
// bound as a BigQuery query parameter.
//
// Each report reads one owner-curated view created in the granted project, so
// the source and the billing project stay pinned to the same grant. The view
// contract is documented in docs/hosted/bigquery-saved-reports.md.
package bigqueryreport

import (
	"errors"
	"fmt"
	"regexp"
	"time"
)

const (
	// Dataset is the fixed consumer dataset that holds the owner-curated daily
	// views. It lives in the granted project, or is linked there from the
	// owner's project, so the source stays pinned to the same grant as billing.
	Dataset = "google_ads_reporting"

	// MaxBytesBilled is the hard scan/billing cap enforced for one invocation.
	MaxBytesBilled int64 = 1 << 30 // 1 GiB

	// MaxRows is the reported result bound of every saved report. The query
	// asks for one extra row so an over-limit result fails loudly instead of
	// silently truncating.
	MaxRows = 1000
	// FetchRows is the LIMIT sentinel executed by the fixed template.
	FetchRows = MaxRows + 1

	// MaxRangeDays is the largest inclusive report_date window.
	MaxRangeDays = 31
)

var (
	projectID = regexp.MustCompile(`^[a-z][a-z0-9-]{4,61}[a-z0-9]$`)

	ErrUnknownReport  = errors.New("unknown saved report")
	ErrTooManyRows    = errors.New("saved report returned more than 1000 rows")
	ErrInvalidProject = errors.New("invalid or platform-owned BigQuery project")
	ErrInvalidRange   = errors.New("invalid report date range")
)

// Parameter is one named BigQuery query parameter. Type is a supported BigQuery
// scalar type (DATE or STRING); Value is its wire string form.
type Parameter struct{ Name, Type, Value string }

// Definition describes a fixed report without exposing its SQL.
type Definition struct {
	Key        string
	View       string
	Parameters []string
}

var definitions = []Definition{
	{
		Key:        "google_ads_campaign_daily",
		View:       "google_ads_campaign_daily",
		Parameters: []string{"start_date", "end_date"},
	},
}

// Lookup returns the report definition for key.
func Lookup(key string) (Definition, bool) {
	for _, definition := range definitions {
		if definition.Key == key {
			return definition, true
		}
	}

	return Definition{}, false
}

// Build validates the selector and typed parameters and returns the fixed SQL
// plus the exact parameter list the request must carry.
func Build(report, project, startDate, endDate string) (string, []Parameter, error) {
	definition, ok := Lookup(report)
	if !ok {
		return "", nil, ErrUnknownReport
	}

	start, end, err := parseRange(startDate, endDate)
	if err != nil {
		return "", nil, err
	}

	if !ValidProject(project) {
		return "", nil, ErrInvalidProject
	}

	return sqlFor(definition, project), []Parameter{
		{Name: "start_date", Type: "DATE", Value: start.Format("2006-01-02")},
		{Name: "end_date", Type: "DATE", Value: end.Format("2006-01-02")},
	}, nil
}

// SQLFor returns the fixed SQL for an already-validated request. The hosted
// runner recomputes the expected wire body with it, independently of callers.
func SQLFor(report, project string) (string, error) {
	definition, ok := Lookup(report)
	if !ok {
		return "", ErrUnknownReport
	}

	if !ValidProject(project) {
		return "", ErrInvalidProject
	}

	return sqlFor(definition, project), nil
}

// ValidProject reports whether project is an allowed customer project. The
// platform's own project is never billable or readable through saved reports.
func ValidProject(project string) bool {
	return projectID.MatchString(project) && project != "gog-marketing-prod"
}

// ValidateRange checks the inclusive date window without rebuilding SQL.
func ValidateRange(startDate, endDate string) error {
	_, _, err := parseRange(startDate, endDate)
	return err
}

func parseRange(startDate, endDate string) (time.Time, time.Time, error) {
	start, err := time.Parse("2006-01-02", startDate)
	if err != nil {
		return time.Time{}, time.Time{}, ErrInvalidRange
	}

	end, err := time.Parse("2006-01-02", endDate)
	if err != nil || end.Before(start) || end.Sub(start) > (MaxRangeDays-1)*24*time.Hour {
		return time.Time{}, time.Time{}, ErrInvalidRange
	}

	return start, end, nil
}

func sqlFor(definition Definition, project string) string {
	return fmt.Sprintf(`SELECT
  customer_id,
  campaign_id,
  campaign_name,
  campaign_status_latest_snapshot,
  report_date,
  cost_micros,
  cost,
  currency_code,
  conversions,
  conversions_value,
  clicks,
  impressions,
  latest_partition_time,
  latest_report_date
FROM `+"`%s.%s.%s`"+`
WHERE report_date BETWEEN @start_date AND @end_date
ORDER BY report_date, customer_id, campaign_id
LIMIT %d`, project, Dataset, definition.View, FetchRows)
}
